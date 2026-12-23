const GEMINI_APP_URL = "https://gemini.google.com/app";
const GEMINI_STREAM_URL =
  "https://gemini.google.com/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate";
const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36";
const SNLM0E_TTL_MS = 25 * 60 * 1000;

const MODEL_HEADERS = {
  "gemini-2.5-flash": '[1,null,null,null,"71c2d248d3b102ff",null,null,0,[4],null,null,2]',
  "gemini-2.5-pro": '[1,null,null,null,"4af6c7f5da75d65d",null,null,0,[4],null,null,2]',
  "gemini-3.0-pro": '[1,null,null,null,"9d8ca3786ebdfbea",null,null,0,[4],null,null,2]'
};

function firstMatch(text, re) {
  if (!text) return "";
  const m = re.exec(text);
  return m && m[1] ? String(m[1]) : "";
}

function unescapeJsString(raw) {
  if (!raw) return "";
  return raw
    .replace(/\\u003d/gi, "=")
    .replace(/\\u0026/gi, "&")
    .replace(/\\u002f/gi, "/")
    .replace(/\\\//g, "/")
    .replace(/\\"/g, '"');
}

function isLoginRedirect(finalUrl, html) {
  const url = String(finalUrl || "").toLowerCase();
  if (
    url.indexOf("accounts.google.com") >= 0 ||
    url.indexOf("servicelogin") >= 0 ||
    url.indexOf("/signin") >= 0
  ) {
    return true;
  }
  const head = String(html || "").slice(0, 4096).toLowerCase();
  if (head.indexOf("accounts.google.com/servicelogin") >= 0 && html.indexOf("SNlM0e") < 0) {
    return true;
  }
  return false;
}

function buildCheckAuthRequest(ctx) {
  const lang = (ctx && ctx.settings && ctx.settings.language) || "zh-CN";
  return {
    method: "GET",
    url: GEMINI_APP_URL,
    headers: {
      "User-Agent": CHROME_UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": lang + ",en;q=0.9"
    },
    authStatusCodes: [401, 403]
  };
}

function parseCheckAuthResponse(resp) {
  const html = (resp && resp.text) || "";
  const finalUrl = (resp && resp.finalUrl) || "";
  if (isLoginRedirect(finalUrl, html)) {
    return {
      authenticated: false,
      needsAuth: "Gemini 登录态已失效，请在网页或指纹浏览器中重新登录"
    };
  }
  const snlm0e = firstMatch(html, /"SNlM0e"\s*:\s*"([^"]+)"/);
  if (!snlm0e) {
    return {
      authenticated: false,
      needsAuth: "未提取到 Gemini 会话令牌 (SNlM0e)，请重新登录"
    };
  }
  const bl = firstMatch(html, /"cfb2h"\s*:\s*"([^"]+)"/);
  const fsid = firstMatch(html, /"FdrFJe"\s*:\s*"([^"]+)"/);
  const email =
    firstMatch(html, /"oPEP7c"\s*:\s*"([^"]+@[^"]+)"/) ||
    firstMatch(html, /data-email="([^"]+@[^"]+)"/i);
  const rawAvatar =
    firstMatch(html, /(https:\/\/lh3\.googleusercontent\.com\/a\/[^"\\<\s]+)/) ||
    firstMatch(html, /(https:\\\/\\\/lh3\.googleusercontent\.com\\\/a\\\/[^"<\s]+)/);
  const avatarUrl = unescapeJsString(rawAvatar);

  const kvSet = {
    snlm0e: snlm0e,
    snlm0eUpdatedAt: String(codec.nowMs())
  };
  if (bl) kvSet.bl = bl;
  if (fsid) kvSet.fsid = fsid;

  const out = {
    authenticated: true,
    kvSet: kvSet
  };
  if (email) out.displayName = email;
  if (avatarUrl && avatarUrl.indexOf("https://") === 0) out.avatarUrl = avatarUrl;
  return out;
}

function extractThreadHex(threadId) {
  const raw = String(threadId || "").trim();
  if (!raw) return "";
  const m = /\/app\/([a-zA-Z0-9_-]+)/.exec(raw);
  if (m && m[1]) return m[1];
  if (raw.indexOf("c_") === 0) return raw.slice(2);
  if (/^[a-zA-Z0-9_-]{6,64}$/.test(raw)) return raw;
  return "";
}

function resolveThreadTuple(ctx) {
  const tid = String((ctx && ctx.threadId) || "").trim();
  if (!tid) return ["", "", ""];
  if (tid.indexOf("|") >= 0) {
    const parts = tid.split("|");
    return [parts[0] || "", parts[1] || "", parts[2] || ""];
  }
  const hex = extractThreadHex(tid);
  if (!hex) return ["", "", ""];
  const saved = ctx && ctx.kv && ctx.kv["thr_" + hex];
  if (saved && String(saved).indexOf("|") >= 0) {
    const parts = String(saved).split("|");
    return [parts[0] || "", parts[1] || "", parts[2] || ""];
  }
  return ["c_" + hex, "", ""];
}

function hasFreshSnlm0e(kv) {
  const snlm0e = String((kv && kv.snlm0e) || "").trim();
  const updatedAt = Number((kv && kv.snlm0eUpdatedAt) || 0);
  if (!snlm0e || !updatedAt) return false;
  return codec.nowMs() - updatedAt <= SNLM0E_TTL_MS;
}

function mergeKv(baseKv, patchKv) {
  const out = {};
  if (baseKv && typeof baseKv === "object") {
    const keys = Object.keys(baseKv);
    for (let i = 0; i < keys.length; i++) {
      out[keys[i]] = baseKv[keys[i]];
    }
  }
  if (patchKv && typeof patchKv === "object") {
    const keys = Object.keys(patchKv);
    for (let i = 0; i < keys.length; i++) {
      out[keys[i]] = patchKv[keys[i]];
    }
  }
  return out;
}

function buildGeminiStreamRequest(ctx, kvOverride) {
  const kv = mergeKv((ctx && ctx.kv) || {}, kvOverride);
  const settings = (ctx && ctx.settings) || {};
  const snlm0e = String(kv.snlm0e || "").trim();
  const now = codec.nowMs();

  let reqid = parseInt(kv.reqid || "0", 10);
  if (!reqid || isNaN(reqid)) {
    reqid = 100000 + Math.floor(now % 800000);
  } else {
    reqid += 100000;
  }

  const lang = String(settings.language || "zh-CN").trim() || "zh-CN";
  const queryParts = [];
  if (kv.bl) queryParts.push("bl=" + encodeURIComponent(kv.bl));
  if (kv.fsid) queryParts.push("f.sid=" + encodeURIComponent(kv.fsid));
  queryParts.push("hl=" + encodeURIComponent(lang));
  queryParts.push("_reqid=" + encodeURIComponent(String(reqid)));
  queryParts.push("rt=c");

  const tuple = resolveThreadTuple(ctx);
  const innerPayload = JSON.stringify([[String((ctx && ctx.prompt) || "")], null, tuple]);
  const fReq = JSON.stringify([null, innerPayload]);
  const body =
    "f.req=" + encodeURIComponent(fReq) + "&at=" + encodeURIComponent(snlm0e) + "&";

  const headers = {
    "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    Origin: "https://gemini.google.com",
    Referer: "https://gemini.google.com/",
    "X-Same-Domain": "1",
    "User-Agent": CHROME_UA,
    "Accept-Language": lang + ",en;q=0.9"
  };

  const model = String(settings.model || (ctx && ctx.model) || "default").trim();
  if (model && model !== "default" && MODEL_HEADERS[model]) {
    headers["x-goog-ext-525001261-jspb"] = MODEL_HEADERS[model];
  }

  return {
    method: "POST",
    url: GEMINI_STREAM_URL + "?" + queryParts.join("&"),
    headers: headers,
    body: body,
    stream: true,
    authStatusCodes: [401, 403],
    kvSet: {
      reqid: String(reqid)
    }
  };
}

function buildSendRequest(ctx) {
  const kv = (ctx && ctx.kv) || {};
  if (!hasFreshSnlm0e(kv)) {
    return { refreshAuth: true };
  }
  return buildGeminiStreamRequest(ctx, null);
}

function sendMessage(input) {
  const ctx = (input && input.ctx) || {};
  const state = input && input.state && typeof input.state === "object" ? input.state : {};
  const response = input ? input.response : null;

  if (!state.phase) {
    if (!hasFreshSnlm0e(ctx.kv)) {
      return {
        type: "request",
        request: buildCheckAuthRequest(ctx),
        state: { phase: "refresh_auth", retried: false }
      };
    }
    return {
      type: "stream",
      request: buildGeminiStreamRequest(ctx, null),
      state: { phase: "stream", retried: false }
    };
  }

  if (state.phase === "refresh_auth") {
    const authRes = parseCheckAuthResponse(response || {});
    if (!authRes || !authRes.authenticated) {
      return {
        type: "error",
        code: "NEEDS_AUTH",
        needsAuth: true,
        message: (authRes && authRes.needsAuth) || "Gemini 登录态已失效，请重新登录"
      };
    }
    const kvPatch = authRes.kvSet || {};
    return {
      type: "stream",
      request: buildGeminiStreamRequest(ctx, kvPatch),
      kvSet: kvPatch,
      state: { phase: "stream", retried: Boolean(state.retried) }
    };
  }

  if (state.phase === "stream") {
    const resp = response || {};
    if (resp.needsAuth && !resp.text) {
      return {
        type: "error",
        code: "NEEDS_AUTH",
        needsAuth: true,
        message: String(resp.needsAuth)
      };
    }
    if ((resp.status === 400 || resp.retryAfterRefresh) && !state.retried) {
      return {
        type: "request",
        request: buildCheckAuthRequest(ctx),
        state: { phase: "refresh_auth", retried: true }
      };
    }
    if (resp.status >= 400) {
      return {
        type: "error",
        code: "HTTP_ERROR",
        message: "Gemini 接口返回 HTTP " + resp.status + ": " + String(resp.text || "").slice(0, 180)
      };
    }
    if (resp.error && !resp.text) {
      return {
        type: "error",
        code: "PLUGIN_ERROR",
        message: String(resp.error)
      };
    }
    const result = {
      text: String(resp.text || "")
    };
    if (resp.thinking) result.thinking = String(resp.thinking);
    if (resp.threadId) result.threadId = String(resp.threadId);
    if (Array.isArray(resp.mediaUrls) && resp.mediaUrls.length > 0) {
      result.mediaUrls = resp.mediaUrls;
    }
    return {
      type: "done",
      result: result
    };
  }

  return {
    type: "error",
    code: "INVALID_STATE",
    message: "未知的 Gemini 协议状态: " + String(state.phase)
  };
}

function collectCandidateImages(cand) {
  const urls = [];
  const seen = {};
  function pushUrl(u) {
    if (typeof u !== "string") return;
    const clean = u.trim();
    if (clean.indexOf("https://") !== 0) return;
    if (seen[clean]) return;
    seen[clean] = true;
    urls.push(clean);
  }
  const mediaSlot = cand && Array.isArray(cand[12]) ? cand[12] : null;
  if (mediaSlot) {
    if (Array.isArray(mediaSlot[1])) {
      for (let i = 0; i < mediaSlot[1].length; i++) {
        const entry = mediaSlot[1][i];
        if (Array.isArray(entry) && Array.isArray(entry[0])) {
          pushUrl(entry[0][0]);
        }
      }
    }
    if (Array.isArray(mediaSlot[7]) && Array.isArray(mediaSlot[7][0])) {
      const genList = mediaSlot[7][0];
      for (let i = 0; i < genList.length; i++) {
        const entry = genList[i];
        if (Array.isArray(entry) && Array.isArray(entry[0])) {
          pushUrl(entry[0][0]);
        }
      }
    }
  }
  return urls;
}

function cleanGeminiText(rawText, genImages) {
  let txt = String(rawText || "");
  if (genImages && genImages.length > 0) {
    let idx = 0;
    txt = txt.replace(
      /http:\/\/googleusercontent\.com\/image_generation_content\/\d+/g,
      function () {
        const u = genImages[idx++];
        return u ? "![](" + u + ")" : "";
      }
    );
  }
  return txt.trim();
}

function extractFrameData(parsedArr, showThoughts) {
  let text = null;
  let thought = null;
  let threadId = null;
  let kvSet = null;
  let mediaUrls = [];
  let retryAfterRefresh = false;
  let needsAuth = null;

  if (!Array.isArray(parsedArr)) return null;

  for (let i = 0; i < parsedArr.length; i++) {
    const item = parsedArr[i];
    if (!Array.isArray(item)) continue;
    const tag = item[0];
    if (tag === "wrb.fr") {
      if (item[2] == null && Array.isArray(item[5]) && item[5].length > 0) {
        const errCode = item[5][0];
        if (errCode === 7 || errCode === 2 || errCode === 1037 || errCode === 1052) {
          retryAfterRefresh = true;
        } else if (errCode === 1013) {
          needsAuth = "Gemini 会话权限不足或已过期，请重新登录";
        }
        continue;
      }
      if (typeof item[2] !== "string" || !item[2]) continue;
      let inner = null;
      try {
        inner = JSON.parse(item[2]);
      } catch (e) {
        continue;
      }
      if (!Array.isArray(inner)) continue;

      const meta = Array.isArray(inner[1]) ? inner[1] : null;
      const cid = meta && typeof meta[0] === "string" ? meta[0] : "";
      const rid = meta && typeof meta[1] === "string" ? meta[1] : "";

      const cands = Array.isArray(inner[4]) ? inner[4] : null;
      const cand = cands && Array.isArray(cands[0]) ? cands[0] : null;
      const rcid = cand && typeof cand[0] === "string" ? cand[0] : "";

      if (cid) {
        const hex = cid.indexOf("c_") === 0 ? cid.slice(2) : cid;
        threadId = "https://gemini.google.com/app/" + hex;
        kvSet = kvSet || {};
        kvSet["thr_" + hex] = cid + "|" + rid + "|" + rcid;
      }

      if (cand) {
        const imgs = collectCandidateImages(cand);
        if (imgs.length > 0) {
          mediaUrls = imgs;
        }
        if (Array.isArray(cand[1]) && typeof cand[1][0] === "string") {
          const cleaned = cleanGeminiText(cand[1][0], imgs);
          if (cleaned) text = cleaned;
        }
        if (
          showThoughts &&
          Array.isArray(cand[37]) &&
          Array.isArray(cand[37][0]) &&
          typeof cand[37][0][0] === "string"
        ) {
          thought = cand[37][0][0];
        }
      }
    }
  }

  return {
    text: text,
    thought: thought,
    threadId: threadId,
    kvSet: kvSet,
    mediaUrls: mediaUrls,
    retryAfterRefresh: retryAfterRefresh,
    needsAuth: needsAuth
  };
}

function parseStreamLine(line, state, ctx) {
  const st = state && typeof state === "object" ? state : {};
  const trimmed = String(line || "").trim();
  if (!trimmed || trimmed === ")]}'" || /^\d+$/.test(trimmed)) {
    return null;
  }

  const candidate = st.buf ? st.buf + trimmed : trimmed;
  if (candidate.charAt(0) !== "[") {
    return null;
  }

  let parsed = null;
  try {
    parsed = JSON.parse(candidate);
    st.buf = "";
  } catch (e) {
    if (candidate.length < 256 * 1024) {
      st.buf = candidate;
      return { state: st };
    }
    st.buf = "";
    return { state: st };
  }

  const showThoughts = !(ctx && ctx.settings && ctx.settings.showThoughts === false);
  const extracted = extractFrameData(parsed, showThoughts);
  if (!extracted) return { state: st };

  if (extracted.needsAuth && !st.hasText) {
    return { needsAuth: extracted.needsAuth, state: st };
  }
  if (extracted.retryAfterRefresh && !st.hasText) {
    return { retryAfterRefresh: true, state: st };
  }

  const out = { state: st };
  let hasUpdate = false;

  if (extracted.threadId) {
    out.threadId = extracted.threadId;
    hasUpdate = true;
  }
  if (extracted.kvSet) {
    out.kvSet = extracted.kvSet;
    hasUpdate = true;
  }
  if (extracted.thought) {
    const prevThought = String(st.lastThought || "");
    if (extracted.thought.length > prevThought.length && extracted.thought.indexOf(prevThought) === 0) {
      out.thinking = extracted.thought.slice(prevThought.length);
      st.lastThought = extracted.thought;
      hasUpdate = true;
    } else if (!prevThought) {
      out.thinking = extracted.thought;
      st.lastThought = extracted.thought;
      hasUpdate = true;
    }
  }
  if (extracted.text) {
    out.text = extracted.text;
    st.hasText = true;
    hasUpdate = true;
  }
  if (extracted.mediaUrls && extracted.mediaUrls.length > 0) {
    const sentMedia = st.sentMedia || {};
    for (let i = 0; i < extracted.mediaUrls.length; i++) {
      const u = extracted.mediaUrls[i];
      if (!sentMedia[u]) {
        sentMedia[u] = true;
        out.mediaUrl = u;
        hasUpdate = true;
        break;
      }
    }
    st.sentMedia = sentMedia;
  }

  return hasUpdate ? out : { state: st };
}

function parseResponse(resp, ctx) {
  const raw = String((resp && resp.text) || "");
  const lines = raw.split(/\r?\n/);
  let state = {};
  let finalText = "";
  let finalThinking = "";
  let finalThreadId = null;
  const mediaUrls = [];
  const kvSet = {};
  let retryAfterRefresh = false;
  let needsAuth = null;

  for (let i = 0; i < lines.length; i++) {
    const res = parseStreamLine(lines[i], state, ctx);
    if (!res) continue;
    if (res.state) state = res.state;
    if (res.needsAuth) needsAuth = res.needsAuth;
    if (res.retryAfterRefresh) retryAfterRefresh = true;
    if (res.text) finalText = res.text;
    if (res.thinking) finalThinking += res.thinking;
    if (res.threadId) finalThreadId = res.threadId;
    if (res.mediaUrl && mediaUrls.indexOf(res.mediaUrl) < 0) mediaUrls.push(res.mediaUrl);
    if (res.kvSet) {
      const keys = Object.keys(res.kvSet);
      for (let k = 0; k < keys.length; k++) {
        kvSet[keys[k]] = res.kvSet[keys[k]];
      }
    }
  }

  if (needsAuth && !finalText) return { needsAuth: needsAuth };
  if (retryAfterRefresh && !finalText) return { retryAfterRefresh: true };

  const out = { text: finalText, kvSet: kvSet };
  if (finalThinking) out.thinking = finalThinking;
  if (finalThreadId) out.threadId = finalThreadId;
  if (mediaUrls.length > 0) out.mediaUrls = mediaUrls;
  return out;
}

module.exports = {
  sendMessage: sendMessage,
  buildCheckAuthRequest: buildCheckAuthRequest,
  parseCheckAuthResponse: parseCheckAuthResponse,
  buildSendRequest: buildSendRequest,
  parseStreamLine: parseStreamLine,
  parseResponse: parseResponse
};
