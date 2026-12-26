// Patches the Tauri-generated Android project (src-tauri/gen/android) after
// `tauri android init`. The generated project is gitignored and recreated in
// CI, so every release tweak has to be re-applied here, idempotently:
//
// - compileSdk/targetSdk pinned to 36
// - R8 full mode with minify + resource shrinking + optimized ProGuard rules
// - modern JNI packaging (uncompressed, page-aligned native libraries)
// - adjustResize soft-input mode and largeHeap for the multi-WebView app
// - localized launcher labels (English default, zh, Indonesian via values-in)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../src-tauri/gen/android/", import.meta.url).pathname;
// Clone variant: identical app, separate identity so it can be installed
// side by side with the standard build (own data, own WebView profiles).
const isClone = process.env.APP_VARIANT === "clone";
const appDir = join(root, "app");

function read(path) {
  return readFileSync(path, "utf8");
}

function writeIfChanged(path, before, after) {
  if (after !== before) writeFileSync(path, after);
}

// --- app/build.gradle.kts -------------------------------------------------
const gradlePath = join(appDir, "build.gradle.kts");
let gradle = read(gradlePath);
const gradleBefore = gradle;

gradle = gradle.replace(/\bcompileSdk\s*=\s*\d+/, "compileSdk = 36");
gradle = gradle.replace(/\btargetSdk\s*=\s*\d+/, "targetSdk = 36");

if (!gradle.includes("isMinifyEnabled = true")) {
  gradle = gradle.replace(
    'getByName("release") {',
    'getByName("release") {\n            isMinifyEnabled = true\n            isShrinkResources = true',
    1,
  );
} else if (!gradle.includes("isShrinkResources = true")) {
  gradle = gradle.replace(
    "isMinifyEnabled = true",
    "isMinifyEnabled = true\n            isShrinkResources = true",
    1,
  );
}

// Use R8's optimizing default rules instead of the conservative ones.
gradle = gradle.replaceAll(
  "proguard-android.txt",
  "proguard-android-optimize.txt",
);
if (!gradle.includes("proguard-android-optimize.txt")) {
  gradle = gradle.replace(
    'getByName("release") {',
    'getByName("release") {\n            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")',
    1,
  );
}

if (gradle.includes("useLegacyPackaging")) {
  gradle = gradle.replace(/useLegacyPackaging\s*=\s*true/, "useLegacyPackaging = false");
} else if (gradle.includes("    compileOptions {")) {
  gradle = gradle.replace(
    "    compileOptions {",
    "    packaging {\n        jniLibs {\n            useLegacyPackaging = false\n        }\n    }\n    compileOptions {",
    1,
  );
}
if (isClone) {
  if (/\bapplicationId\s*=\s*"[^"]+"/.test(gradle)) {
    gradle = gradle.replace(
      /\bapplicationId\s*=\s*"[^"]+"/,
      'applicationId = "com.ldjx.accountmanager.clone"',
    );
  } else {
    gradle = gradle.replace(
      'getByName("release") {',
      'getByName("release") {\n            applicationIdSuffix = ".clone"',
      1,
    );
  }
}
writeIfChanged(gradlePath, gradleBefore, gradle);

// --- gradle.properties: R8 full mode + faster, cached builds --------------
const propsPath = join(root, "gradle.properties");
const propsBefore = existsSync(propsPath) ? read(propsPath) : "";
let props = propsBefore;
for (const [key, value] of [
  ["android.enableR8.fullMode", "true"],
  ["org.gradle.parallel", "true"],
  ["org.gradle.caching", "true"],
  ["kotlin.incremental", "true"],
]) {
  const line = new RegExp(`^${key.replaceAll(".", "\\.")}=.*$`, "m");
  if (line.test(props)) {
    props = props.replace(line, `${key}=${value}`);
  } else {
    props += `${props.endsWith("\n") || props === "" ? "" : "\n"}${key}=${value}\n`;
  }
}
writeIfChanged(propsPath, propsBefore, props);

// --- AndroidManifest.xml ----------------------------------------------------
const manifestPath = join(appDir, "src/main/AndroidManifest.xml");
let manifest = read(manifestPath);
const manifestBefore = manifest;
if (!manifest.includes("android:windowSoftInputMode")) {
  manifest = manifest.replace(
    /(<activity\b[^>]*android:name="\.MainActivity")/,
    '$1\n            android:windowSoftInputMode="adjustResize"',
  );
}
if (!manifest.includes("android:largeHeap")) {
  manifest = manifest.replace(/(<application\b)/, '$1 android:largeHeap="true"');
}
if (isClone) {
  // Tauri may bake the product name into the manifest as a literal label;
  // the clone must show its own name in the launcher.
  manifest = manifest.replaceAll(
    /android:label="(?!@string\/)[^"]*"/g,
    'android:label="Account Manage (Clone)"',
  );
}
writeIfChanged(manifestPath, manifestBefore, manifest);

// --- Launcher labels ---------------------------------------------------------
const resDir = join(appDir, "src/main/res");
const setLabels = (xml, label) =>
  xml.replace(
    /(<string name="(?:app_name|main_activity_title)">)[^<]*(<\/string>)/g,
    (_match, openingTag, closingTag) => `${openingTag}${label}${closingTag}`,
  );

const defaultStringsPath = join(resDir, "values/strings.xml");
const defaultStrings = read(defaultStringsPath);
writeIfChanged(defaultStringsPath, defaultStrings, setLabels(defaultStrings, isClone ? "Account Manage (Clone)" : "Diehao"));

for (const [dir, label] of [
  ["values-zh", isClone ? "Account Manage (Clone)" : "叠号"],
  // Android resource qualifiers still use the legacy "in" code for Indonesian.
  ["values-in", isClone ? "Account Manage (Clone)" : "Diehao"],
]) {
  const dirPath = join(resDir, dir);
  mkdirSync(dirPath, { recursive: true });
  const stringsPath = join(dirPath, "strings.xml");
  const before = existsSync(stringsPath) ? read(stringsPath) : "";
  writeIfChanged(stringsPath, before, setLabels(defaultStrings, label));
}

console.log(`Android project patched: SDK 36, R8 full minify, launcher labels (en/zh/id)${isClone ? ", clone applicationId" : ""}.`);
