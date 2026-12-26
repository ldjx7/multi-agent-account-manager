import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const source = new URL("../src-tauri/icons/android/", import.meta.url);
const destination = new URL("../src-tauri/gen/android/app/src/main/res/", import.meta.url);
const configPath = new URL("../src-tauri/tauri.conf.json", import.meta.url);
const { productName } = JSON.parse(readFileSync(configPath, "utf8"));
// Clone variant keeps its own launcher name in every locale; this script
// runs as beforeBuildCommand, after patch-android-project.mjs.
const isClone = process.env.APP_VARIANT === "clone";
const zhAppLabel = isClone
  ? "Account Manage (Clone)"
  : (productName || "叠号").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const enAppLabel = isClone ? "Account Manage (Clone)" : "Diehao";

cpSync(source, destination, { recursive: true });

const stringsPath = new URL("values/strings.xml", destination);
const strings = readFileSync(stringsPath, "utf8");
const replaceLabels = (xml, label) =>
  xml.replace(
    /(<string name="(?:app_name|main_activity_title)">)[^<]*(<\/string>)/g,
    (_match, openingTag, closingTag) => `${openingTag}"${label}"${closingTag}`,
  );

const defaultStrings = replaceLabels(strings, enAppLabel);
if (defaultStrings !== strings) {
  writeFileSync(stringsPath, defaultStrings);
}

const zhDir = new URL("values-zh/", destination);
mkdirSync(zhDir, { recursive: true });
const zhStringsPath = new URL("strings.xml", zhDir);
writeFileSync(zhStringsPath, replaceLabels(strings, zhAppLabel));

// Indonesian devices report the legacy "in" language code in Android
// resource qualifiers, so the launcher label lives in values-in.
const idDir = new URL("values-in/", destination);
mkdirSync(idDir, { recursive: true });
const idStringsPath = new URL("strings.xml", idDir);
writeFileSync(idStringsPath, replaceLabels(strings, enAppLabel));
