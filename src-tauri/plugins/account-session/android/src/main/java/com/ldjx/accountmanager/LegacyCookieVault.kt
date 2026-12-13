package com.ldjx.accountmanager

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * How account WebViews are isolated on this device.
 *
 * Preferred: AndroidX WebKit MULTI_PROFILE (one profile per account UUID).
 * Some WebView providers do not implement it at all — notably the Android
 * container used by HarmonyOS/Zhuoyitong — where
 * [WebViewFeature.isFeatureSupported] returns false for MULTI_PROFILE and
 * there is no user-updatable System WebView to fix that.
 *
 * For those devices [LegacyCookieVault] provides the fallback isolation,
 * mirroring the iOS 16 legacy path: only one account's cookies live in the
 * shared default profile at a time, they are snapshotted into a per-account
 * encrypted vault on switch/close, and the default profile (cookies, web
 * storage origins, cache) is wiped before another account's cookies are
 * restored into it.
 */
internal object WebViewIsolation {
    val multiProfileSupported: Boolean by lazy {
        runCatching {
            WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
        }.getOrDefault(false)
    }

    val legacyMode: Boolean
        get() = !multiProfileSupported

    /** "multiProfile" when native profiles work, otherwise "legacyVault". */
    val isolationMode: String
        get() = if (multiProfileSupported) "multiProfile" else "legacyVault"

    /** Profile name bound to [view], or null in legacy mode / on error. */
    fun profileName(view: WebView): String? {
        if (!multiProfileSupported) return null
        return runCatching { WebViewCompat.getProfile(view).name }.getOrNull()
    }

    /** Cookie manager that actually backs [view] on this device. */
    fun cookieManager(view: WebView?): CookieManager {
        if (multiProfileSupported && view != null) {
            runCatching { return WebViewCompat.getProfile(view).cookieManager }
        }
        return CookieManager.getInstance()
    }

    /** Cookie manager for an account profile, or null if it does not exist. */
    fun profileCookieManager(uuid: String, create: Boolean): CookieManager? {
        if (!multiProfileSupported) return CookieManager.getInstance()
        val store = ProfileStore.getInstance()
        return if (create) {
            store.getOrCreateProfile(uuid).cookieManager
        } else {
            store.getProfile(uuid)?.cookieManager
        }
    }
}

internal data class VaultCookie(
    val name: String,
    val value: String,
    /** Leading dot = domain cookie, no dot = host-only cookie. */
    val domain: String,
    val path: String = "/",
    val secure: Boolean = true,
    val httpOnly: Boolean = false,
    val sameSite: String? = null,
    val maxAgeSecs: Long? = null,
) {
    val host: String get() = domain.trimStart('.').lowercase()

    fun toSetCookieHeader(): String {
        val sb = StringBuilder()
        sb.append(name).append('=').append(value)
        if (!name.startsWith("__Host-") && domain.startsWith(".")) {
            sb.append("; Domain=").append(domain)
        }
        sb.append("; Path=").append(path.ifBlank { "/" })
        sb.append("; Max-Age=").append((maxAgeSecs ?: DEFAULT_MAX_AGE_SECS).coerceIn(60L, 365L * 86400L))
        if (secure || name.startsWith("__Host-") || name.startsWith("__Secure-")) {
            sb.append("; Secure")
        }
        if (httpOnly) sb.append("; HttpOnly")
        when (sameSite?.trim()?.lowercase()) {
            "lax" -> sb.append("; SameSite=Lax")
            "strict" -> sb.append("; SameSite=Strict")
            "none", "no_restriction" -> sb.append("; SameSite=None")
        }
        return sb.toString()
    }

    companion object {
        const val DEFAULT_MAX_AGE_SECS: Long = 180L * 86400L
    }
}

internal object LegacyCookieVault {
    private const val DIR_NAME = "maam_legacy_profiles"
    private const val KEY_ALIAS = "maam_legacy_cookie_vault"
    private val UUID_REGEX = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
    private val HOST_REGEX = Regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$")
    private val lock = Any()

    /**
     * UUID whose cookies currently live in the shared default profile, or
     * null when unknown (fresh process) / after the container was wiped.
     * Guards against snapshotting account A's live cookies into B's vault.
     */
    @Volatile
    var liveOwnerUuid: String? = null
        private set

    // ------------------------------------------------------------------ files

    private fun normalizeUuid(uuid: String): String? {
        val clean = uuid.trim().lowercase()
        return if (UUID_REGEX.matches(clean)) clean else null
    }

    private fun baseDir(context: Context): File =
        File(context.applicationContext.filesDir, DIR_NAME)

    private fun fileFor(context: Context, uuid: String): File? {
        val clean = normalizeUuid(uuid) ?: return null
        return File(baseDir(context), "$clean.json")
    }

    fun listProfileUuids(context: Context): List<String> = synchronized(lock) {
        val entries = baseDir(context).listFiles() ?: return emptyList()
        entries.mapNotNull { file ->
            if (!file.isFile || !file.name.endsWith(".json")) return@mapNotNull null
            normalizeUuid(file.name.removeSuffix(".json"))
        }.sorted()
    }

    fun hasProfile(context: Context, uuid: String): Boolean = synchronized(lock) {
        fileFor(context, uuid)?.isFile == true
    }

    fun deleteProfile(context: Context, uuid: String): Boolean = synchronized(lock) {
        val file = fileFor(context, uuid) ?: return false
        if (liveOwnerUuid == normalizeUuid(uuid)) {
            liveOwnerUuid = null
        }
        !file.exists() || file.delete()
    }

    // ------------------------------------------------------------- vault data

    private data class VaultData(val hosts: Set<String>, val cookies: List<VaultCookie>)

    private fun loadDataLocked(context: Context, uuid: String): VaultData {
        val file = fileFor(context, uuid) ?: return VaultData(emptySet(), emptyList())
        if (!file.isFile) return VaultData(emptySet(), emptyList())
        val raw = runCatching { file.readText(Charsets.UTF_8) }.getOrNull()
            ?: return VaultData(emptySet(), emptyList())
        val jsonText = decodePayload(raw) ?: return VaultData(emptySet(), emptyList())
        return runCatching {
            val root = JSONObject(jsonText)
            val hosts = LinkedHashSet<String>()
            val hostArray = root.optJSONArray("hosts") ?: JSONArray()
            for (i in 0 until hostArray.length()) {
                normalizeHost(hostArray.optString(i))?.let(hosts::add)
            }
            val cookies = ArrayList<VaultCookie>()
            val cookieArray = root.optJSONArray("cookies") ?: JSONArray()
            for (i in 0 until cookieArray.length()) {
                val item = cookieArray.optJSONObject(i) ?: continue
                val name = item.optString("name").trim()
                val domain = item.optString("domain").trim().lowercase()
                if (name.isEmpty() || normalizeHost(domain) == null) continue
                cookies.add(
                    VaultCookie(
                        name = name,
                        value = item.optString("value"),
                        domain = domain,
                        path = item.optString("path", "/").ifBlank { "/" },
                        secure = item.optBoolean("secure", true),
                        httpOnly = item.optBoolean("httpOnly", false),
                        sameSite = item.optString("sameSite").takeIf { it.isNotBlank() },
                        maxAgeSecs = if (item.has("maxAgeSecs")) item.optLong("maxAgeSecs") else null,
                    ),
                )
            }
            VaultData(hosts, cookies)
        }.getOrDefault(VaultData(emptySet(), emptyList()))
    }

    private fun saveDataLocked(context: Context, uuid: String, data: VaultData): Boolean {
        val file = fileFor(context, uuid) ?: return false
        return runCatching {
            val root = JSONObject().apply {
                put("version", 1)
                put("hosts", JSONArray(data.hosts.sorted()))
                val array = JSONArray()
                for (cookie in data.cookies) {
                    array.put(
                        JSONObject().apply {
                            put("name", cookie.name)
                            put("value", cookie.value)
                            put("domain", cookie.domain)
                            put("path", cookie.path)
                            put("secure", cookie.secure)
                            put("httpOnly", cookie.httpOnly)
                            cookie.sameSite?.let { put("sameSite", it) }
                            cookie.maxAgeSecs?.let { put("maxAgeSecs", it) }
                        },
                    )
                }
                put("cookies", array)
            }
            val dir = baseDir(context)
            if (!dir.exists()) dir.mkdirs()
            val tmp = File(dir, file.name + ".tmp")
            tmp.writeText(encodePayload(root.toString()), Charsets.UTF_8)
            if (!tmp.renameTo(file)) {
                tmp.copyTo(file, overwrite = true)
                tmp.delete()
            }
            true
        }.getOrDefault(false)
    }

    fun loadCookies(context: Context, uuid: String): List<VaultCookie> = synchronized(lock) {
        loadDataLocked(context, uuid).cookies
    }

    fun loadHosts(context: Context, uuid: String): Set<String> = synchronized(lock) {
        loadDataLocked(context, uuid).hosts
    }

    /** Creates/replaces the vault entry. An empty cookie list still creates
     *  the profile marker so cold-start checks behave like MULTI_PROFILE. */
    fun saveCookies(
        context: Context,
        uuid: String,
        cookies: List<VaultCookie>,
        hosts: Collection<String> = emptyList(),
    ): Boolean = synchronized(lock) {
        val existing = loadDataLocked(context, uuid)
        val mergedHosts = existing.hosts + hosts.mapNotNull(::normalizeHost)
        saveDataLocked(context, uuid, VaultData(mergedHosts, dedupe(cookies)))
    }

    fun mergeCookies(context: Context, uuid: String, incoming: List<VaultCookie>): Boolean =
        synchronized(lock) {
            val existing = loadDataLocked(context, uuid)
            val incomingKeys = incoming.map { cookieKey(it) }.toSet()
            val kept = existing.cookies.filter { cookieKey(it) !in incomingKeys }
            val hosts = existing.hosts + incoming.mapNotNull { normalizeHost(it.domain) }
            saveDataLocked(context, uuid, VaultData(hosts, dedupe(kept + incoming)))
        }

    private fun cookieKey(cookie: VaultCookie): String =
        "${cookie.name}|${cookie.domain.lowercase()}|${cookie.path}"

    private fun dedupe(cookies: List<VaultCookie>): List<VaultCookie> {
        val seen = LinkedHashMap<String, VaultCookie>()
        for (cookie in cookies) {
            if (cookie.name.isBlank()) continue
            seen[cookieKey(cookie)] = cookie
        }
        return seen.values.toList()
    }

    // ------------------------------------------------------------ encryption

    private fun secretKey(): SecretKey? = runCatching {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return@runCatching it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        generator.generateKey()
    }.getOrNull()

    private fun encodePayload(json: String): String {
        val key = secretKey()
        if (key != null) {
            val encrypted = runCatching {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, key)
                val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
                val body = Base64.encodeToString(
                    cipher.doFinal(json.toByteArray(Charsets.UTF_8)),
                    Base64.NO_WRAP,
                )
                "v1:keystore:$iv:$body"
            }.getOrNull()
            if (encrypted != null) return encrypted
        }
        // Keystore is unavailable in some containers. The vault still lives
        // in the app-private files dir, same as a WebView profile would.
        return "v1:plain:" + Base64.encodeToString(json.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
    }

    private fun decodePayload(raw: String): String? {
        val trimmed = raw.trim()
        return when {
            trimmed.startsWith("v1:plain:") -> runCatching {
                String(Base64.decode(trimmed.removePrefix("v1:plain:"), Base64.NO_WRAP), Charsets.UTF_8)
            }.getOrNull()

            trimmed.startsWith("v1:keystore:") -> {
                val parts = trimmed.removePrefix("v1:keystore:").split(":", limit = 2)
                if (parts.size != 2) return null
                val key = secretKey() ?: return null
                runCatching {
                    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                    cipher.init(
                        Cipher.DECRYPT_MODE,
                        key,
                        GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)),
                    )
                    String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), Charsets.UTF_8)
                }.getOrNull()
            }

            // Tolerate a bare JSON payload (manual recovery / future formats).
            trimmed.startsWith("{") -> trimmed
            else -> null
        }
    }

    // ----------------------------------------------------------------- hosts

    fun normalizeHost(raw: String?): String? {
        var host = raw?.trim()?.lowercase().orEmpty()
        if (host.isEmpty() || host == "*") return null
        if (host.contains("://")) {
            host = Uri.parse(host).host?.lowercase().orEmpty()
        }
        host = host.substringBefore('/').substringBefore(':')
            .removePrefix("*.").trimStart('.').trimEnd('.')
        if (host == "localhost") return host
        return if (HOST_REGEX.matches(host)) host else null
    }

    private fun isIpHost(host: String): Boolean =
        host.split('.').let { parts ->
            parts.size == 4 && parts.all { part ->
                val value = part.toIntOrNull()
                value != null && value in 0..255
            }
        }

    /** Hosts worth querying for cookies: the host itself, plus its www
     *  variant for two-label hosts (muse.ai -> www.muse.ai). */
    private fun queryHosts(host: String): List<String> {
        val labels = host.split('.')
        return if (labels.size == 2 && !isIpHost(host)) listOf(host, "www.$host") else listOf(host)
    }

    private fun domainForQueryHost(queryHost: String): String {
        if (isIpHost(queryHost)) return queryHost
        val labels = queryHost.split('.')
        val base = if (labels.size == 3 && labels[0] == "www") labels.drop(1).joinToString(".") else queryHost
        return ".$base"
    }

    // -------------------------------------------------------------- snapshot

    /**
     * Reads the live default-profile cookies for [candidateHosts] (plus any
     * hosts previously recorded for this account) into the vault.
     *
     * CookieManager only exposes name=value pairs per URL, so domain is
     * inferred from the queried host and expiry/attributes are not
     * recoverable; restored cookies get a bounded Max-Age instead. This is
     * the same information ceiling the existing cookie export already has.
     *
     * No-op (returns the stored cookies) when the live container is known
     * to belong to a different account.
     */
    fun snapshotFromLive(
        context: Context,
        uuid: String,
        candidateHosts: Collection<String>,
    ): List<VaultCookie> {
        val cleanUuid = normalizeUuid(uuid) ?: return emptyList()
        val owner = liveOwnerUuid
        if (owner != null && owner != cleanUuid) {
            return loadCookies(context, cleanUuid)
        }
        val hosts = LinkedHashSet<String>()
        candidateHosts.mapNotNull(::normalizeHost).forEach(hosts::add)
        loadHosts(context, cleanUuid).forEach(hosts::add)

        val cookieManager = CookieManager.getInstance()
        runCatching { cookieManager.flush() }
        val live = ArrayList<VaultCookie>()
        for (host in hosts) {
            for (queryHost in queryHosts(host)) {
                val header = runCatching {
                    cookieManager.getCookie("https://$queryHost/")
                }.getOrNull() ?: continue
                for (pair in header.split(';')) {
                    val trimmed = pair.trim()
                    val eq = trimmed.indexOf('=')
                    if (eq <= 0) continue
                    val name = trimmed.substring(0, eq).trim()
                    val value = trimmed.substring(eq + 1).trim()
                    if (name.isEmpty()) continue
                    val domain = if (name.startsWith("__Host-")) queryHost else domainForQueryHost(queryHost)
                    live.add(
                        VaultCookie(
                            name = name,
                            value = value,
                            domain = domain,
                            path = "/",
                            secure = true,
                        ),
                    )
                }
            }
        }

        // Keep vault cookies for domains this snapshot did not cover (e.g.
        // imported for a host outside the provider's allowed list); cookies
        // for covered domains are replaced wholesale so logouts stick.
        val existing = loadCookies(context, cleanUuid)
        val kept = existing.filter { cookie ->
            val cookieHost = cookie.host
            hosts.none { host -> cookieHost == host || cookieHost.endsWith(".$host") || host.endsWith(".$cookieHost") }
        }
        val merged = dedupe(kept + live)
        saveCookies(context, cleanUuid, merged, hosts)
        if (owner == null) {
            // First snapshot in this process: the live container now
            // provably belongs to this account until it is wiped/switched.
            liveOwnerUuid = cleanUuid
        }
        return merged
    }

    // --------------------------------------------------------------- prepare

    /**
     * Wipes the shared default profile and restores [uuid]'s vault cookies
     * into it, then calls [onReady] on the main thread. Must be called on
     * the main thread, before the account WebView loads anything.
     */
    fun prepareLiveContainer(context: Context, uuid: String, onReady: () -> Unit) {
        val cleanUuid = normalizeUuid(uuid)
        if (cleanUuid == null) {
            onReady()
            return
        }
        // Preserve the previous owner's session before wiping it.
        val previousOwner = liveOwnerUuid
        if (previousOwner != null && previousOwner != cleanUuid) {
            runCatching {
                snapshotFromLive(context, previousOwner, loadHosts(context, previousOwner))
            }
        }

        val finished = AtomicBoolean(false)
        val handler = Handler(Looper.getMainLooper())
        fun finish() {
            if (finished.compareAndSet(false, true)) {
                liveOwnerUuid = cleanUuid
                onReady()
            }
        }
        // A WebView provider that never fires its callbacks must not hang
        // account opening forever.
        handler.postDelayed({ finish() }, 4_000L)

        val cookieManager = CookieManager.getInstance()
        runCatching { cookieManager.setAcceptCookie(true) }
        clearWebStorageOrigins {
            if (finished.get()) return@clearWebStorageOrigins
            val afterCookiesCleared = {
                if (!finished.get()) {
                    runCatching { cookieManager.flush() }
                    applyCookiesToLive(loadCookies(context, cleanUuid)) { finish() }
                }
            }
            val cleared = runCatching {
                cookieManager.removeAllCookies { afterCookiesCleared() }
                true
            }.getOrDefault(false)
            if (!cleared) afterCookiesCleared()
        }
    }

    /** Wipes the shared default profile without restoring anything. */
    fun clearLiveContainer(onDone: () -> Unit = {}) {
        val finished = AtomicBoolean(false)
        fun finish() {
            if (finished.compareAndSet(false, true)) {
                liveOwnerUuid = null
                onDone()
            }
        }
        Handler(Looper.getMainLooper()).postDelayed({ finish() }, 4_000L)
        val cookieManager = CookieManager.getInstance()
        clearWebStorageOrigins {
            val cleared = runCatching {
                cookieManager.removeAllCookies {
                    runCatching { cookieManager.flush() }
                    finish()
                }
                true
            }.getOrDefault(false)
            if (!cleared) finish()
        }
    }

    private fun clearWebStorageOrigins(onDone: () -> Unit) {
        val done = AtomicBoolean(false)
        fun finish() {
            if (done.compareAndSet(false, true)) onDone()
        }
        val started = runCatching {
            WebStorage.getInstance().getOrigins { origins ->
                runCatching {
                    val storage = WebStorage.getInstance()
                    // getOrigins delivers a raw Map, so keys arrive as Any.
                    origins?.keys?.forEach { key ->
                        val origin = key as? String ?: return@forEach
                        if (!isPreservedOrigin(origin)) {
                            storage.deleteOrigin(origin)
                        }
                    }
                }
                finish()
            }
            true
        }.getOrDefault(false)
        if (!started) finish()
    }

    /** The Tauri shell UI lives on tauri.localhost in the same default
     *  profile; its localStorage (theme/language/unread counts) must not be
     *  wiped when switching accounts. */
    private fun isPreservedOrigin(origin: String): Boolean {
        val host = runCatching { Uri.parse(origin).host?.lowercase() }.getOrNull()
            ?: origin.lowercase()
        return host == "localhost" || host.endsWith(".localhost") || host == "127.0.0.1"
    }

    fun applyCookiesToLive(cookies: List<VaultCookie>, onDone: () -> Unit = {}) {
        if (cookies.isEmpty()) {
            onDone()
            return
        }
        val cookieManager = CookieManager.getInstance()
        runCatching { cookieManager.setAcceptCookie(true) }
        val remaining = AtomicInteger(cookies.size)
        val done = AtomicBoolean(false)
        fun oneDone() {
            if (remaining.decrementAndGet() <= 0 && done.compareAndSet(false, true)) {
                runCatching { cookieManager.flush() }
                onDone()
            }
        }
        for (cookie in cookies) {
            val targetUrl = "https://${cookie.host}/"
            val started = runCatching {
                cookieManager.setCookie(targetUrl, cookie.toSetCookieHeader()) { oneDone() }
                true
            }.getOrDefault(false)
            if (!started) oneDone()
        }
    }

    // ---------------------------------------------------------------- parsing

    /** Parses one Set-Cookie style header into a vault cookie. */
    fun parseCookieHeader(header: String, fallbackHost: String): VaultCookie? {
        val parts = header.split(';')
        if (parts.isEmpty()) return null
        val first = parts[0].trim()
        val eq = first.indexOf('=')
        if (eq <= 0) return null
        val name = first.substring(0, eq).trim()
        val value = first.substring(eq + 1).trim()
        if (name.isEmpty()) return null

        var domain: String? = null
        var path = "/"
        var secure = false
        var httpOnly = false
        var sameSite: String? = null
        var maxAgeSecs: Long? = null
        for (i in 1 until parts.size) {
            val attr = parts[i].trim()
            val attrEq = attr.indexOf('=')
            val attrName = (if (attrEq >= 0) attr.substring(0, attrEq) else attr).trim().lowercase()
            val attrValue = if (attrEq >= 0) attr.substring(attrEq + 1).trim() else ""
            when (attrName) {
                "domain" -> normalizeHost(attrValue)?.let { domain = ".$it" }
                "path" -> if (attrValue.isNotBlank()) path = attrValue
                "secure" -> secure = true
                "httponly" -> httpOnly = true
                "samesite" -> sameSite = attrValue.lowercase().takeIf { it.isNotEmpty() }
                "max-age" -> maxAgeSecs = attrValue.toLongOrNull()
            }
        }
        val host = normalizeHost(fallbackHost) ?: return null
        val resolvedDomain = when {
            name.startsWith("__Host-") -> host
            domain != null -> domain!!
            else -> host
        }
        return VaultCookie(
            name = name,
            value = value,
            domain = resolvedDomain,
            path = if (name.startsWith("__Host-")) "/" else path,
            secure = secure || name.startsWith("__Host-") || name.startsWith("__Secure-"),
            httpOnly = httpOnly,
            sameSite = sameSite,
            maxAgeSecs = maxAgeSecs,
        )
    }
}
