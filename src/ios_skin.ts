const IOS_HIG_SKIN_STORAGE_KEY = "maam_ios_hig_skin_v1";
const IOS_HIG_SKIN_STYLE_ID = "maam-ios-hig-skin-style";

let styleLoadPromise: Promise<string> | null = null;
let styleGeneration = 0;

function loadIosHigSkinCss(): Promise<string> {
  if (!styleLoadPromise) {
    styleLoadPromise = Promise.all([
      import("./ios_redesign.css?raw"),
      import("./ios_inbox.css?raw"),
    ]).then(([redesign, inbox]) => `${redesign.default}\n${inbox.default}`);
  }
  return styleLoadPromise;
}

export function loadIosHigSkinEnabled(): boolean {
  try {
    return localStorage.getItem(IOS_HIG_SKIN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveIosHigSkinEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(IOS_HIG_SKIN_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

export function syncIosHigSkin(
  platform: string | undefined,
  enabled = loadIosHigSkinEnabled()
): boolean {
  const active = platform === "ios" && enabled;
  const root = document.documentElement;
  const existing = document.getElementById(IOS_HIG_SKIN_STYLE_ID);

  if (active) {
    root.dataset.iosSkin = "hig";
    if (!existing) {
      const generation = ++styleGeneration;
      void loadIosHigSkinCss()
        .then((css) => {
          if (generation !== styleGeneration) return;
          if (document.documentElement.dataset.iosSkin !== "hig") return;
          if (document.getElementById(IOS_HIG_SKIN_STYLE_ID)) return;
          const styleEl = document.createElement("style");
          styleEl.id = IOS_HIG_SKIN_STYLE_ID;
          styleEl.textContent = css;
          document.head.appendChild(styleEl);
        })
        .catch(() => {
          // optional skin: ignore load failures
        });
    }
  } else {
    styleGeneration++;
    delete root.dataset.iosSkin;
    existing?.remove();
  }

  return active;
}
