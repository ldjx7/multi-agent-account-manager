import { Channel, invoke } from "@tauri-apps/api/core";

interface CdpTabInfo {
  id: string;
  title: string;
  url: string;
  tabType: string;
}

type LayoutMetrics = {
  innerWidth?: number;
  innerHeight?: number;
  scrollWidth?: number;
  minWidth?: number;
  visualScale?: number;
  readyState?: string;
};

type BrowserEvent =
  | { kind: "frame"; data: string; sessionId?: number }
  | { kind: "url"; url: string }
  | { kind: "loaded" }
  | { kind: "layout"; metrics?: LayoutMetrics }
  | { kind: "popup" }
  | { kind: "dialog"; dialog: string; message: string; prompt?: string };

type InputEvent = { kind: string; [name: string]: unknown };

export interface PluginFpMountOptions {
  homeUrl: string;
  preferredTabId?: string;
  onUrlChange?: (url: string) => void;
  onStopped?: () => void;
}

function modifiers(event: MouseEvent | KeyboardEvent): number {
  return (
    Number(event.altKey) |
    (Number(event.ctrlKey) << 1) |
    (Number(event.metaKey) << 2) |
    (Number(event.shiftKey) << 3)
  );
}

function control(viewId: string, input: InputEvent): Promise<void> {
  return invoke("plugin:pro|control_slot_view", { viewId, input });
}

class PluginEmbeddedFpView {
  readonly slotId: string;
  private homeUrl: string;
  private preferredTabId?: string;
  private onUrlChange?: (url: string) => void;
  private onStopped?: () => void;

  private readonly root = document.createElement("div");
  private readonly popupBar = document.createElement("div");
  private readonly popupLabel = document.createElement("span");
  private readonly popupSwitchBtn = document.createElement("button");
  private readonly popupCloseBtn = document.createElement("button");
  private readonly surface = document.createElement("div");
  private readonly image = document.createElement("img");
  private readonly input = document.createElement("textarea");
  private readonly notice = document.createElement("div");

  private readonly observer: ResizeObserver;
  private readonly timer: number;
  private readonly lifetime = new AbortController();

  private list: CdpTabInfo[] = [];
  private primaryTarget = "";
  private target = "";
  private view = "";
  private pollId = 0;
  private ticks = 0;
  private dimensions = { width: 0, height: 0, scale: 1 };
  private resizeTimer = 0;
  private loadTimer = 0;
  private mouseFrame = 0;
  private move: InputEvent | null = null;
  private wheel: InputEvent | null = null;
  private sending = Promise.resolve();
  private composing = false;
  private mountedEl: HTMLElement | null = null;

  constructor(slotId: string, options: PluginFpMountOptions) {
    this.slotId = slotId;
    this.homeUrl = options.homeUrl;
    this.preferredTabId = options.preferredTabId;
    this.onUrlChange = options.onUrlChange;
    this.onStopped = options.onStopped;

    this.root.className = "plugin-fp-browser";
    this.popupBar.className = "plugin-fp-popup-bar";
    this.popupBar.hidden = true;
    this.popupLabel.className = "plugin-fp-popup-label";
    this.popupSwitchBtn.type = "button";
    this.popupSwitchBtn.className = "btn mini-test-btn";
    this.popupCloseBtn.type = "button";
    this.popupCloseBtn.className = "btn mini-test-btn danger";
    this.popupBar.append(this.popupLabel, this.popupSwitchBtn, this.popupCloseBtn);

    this.surface.className = "plugin-fp-surface";
    this.image.alt = "";
    this.image.draggable = false;
    this.input.id = "plugin-fp-input";
    this.input.autocomplete = "off";
    this.input.autocapitalize = "off";
    this.input.spellcheck = false;
    this.input.setAttribute("aria-label", "指纹浏览器输入");
    this.notice.className = "plugin-fp-notice";
    this.surface.append(this.image, this.input, this.notice);
    this.root.append(this.popupBar, this.surface);

    this.bindInput();
    this.observer = new ResizeObserver(() => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => this.measure(), 50);
    });
    this.timer = window.setInterval(() => {
      if (document.hidden || !this.root.isConnected) return;
      if (this.view) this.send({ kind: "heartbeat" });
      if (++this.ticks % 2 === 0) void this.refresh();
    }, 1500);

    const listenOpts = { signal: this.lifetime.signal };
    window.addEventListener(
      "resize",
      () => {
        clearTimeout(this.resizeTimer);
        this.resizeTimer = window.setTimeout(() => this.measure(), 50);
      },
      listenOpts
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        if (!this.root.isConnected) return;
        if (document.hidden) this.disconnect(true);
        else void this.refresh();
      },
      listenOpts
    );
  }

  attach(el: HTMLElement, options: PluginFpMountOptions): void {
    this.homeUrl = options.homeUrl;
    this.onUrlChange = options.onUrlChange;
    this.onStopped = options.onStopped;
    if (options.preferredTabId && !this.target) {
      this.preferredTabId = options.preferredTabId;
    }
    if (this.mountedEl !== el || !el.contains(this.root)) {
      el.replaceChildren(this.root);
      this.mountedEl = el;
      this.observer.disconnect();
      this.observer.observe(this.surface);
      this.measure();
      requestAnimationFrame(() => {
        if (this.root.isConnected) this.measure();
      });
    }
    if (!this.target || !this.view) {
      this.loading("正在连接指纹浏览器画面…");
      void this.refresh(this.preferredTabId);
    }
  }

  reload(): void {
    if (this.view) {
      this.send({ kind: "reload" });
    } else {
      void this.refresh();
    }
  }

  navigate(url?: string): void {
    const targetUrl = (url || this.homeUrl || "").trim();
    if (!targetUrl) {
      this.reload();
      return;
    }
    if (this.primaryTarget && this.target !== this.primaryTarget) {
      this.updateTabs(this.list, this.primaryTarget);
    }
    if (this.view) {
      this.send({ kind: "navigate", url: targetUrl });
      this.input.focus();
    } else {
      void this.refresh();
    }
  }

  destroy(): void {
    this.lifetime.abort();
    clearInterval(this.timer);
    clearTimeout(this.resizeTimer);
    clearTimeout(this.loadTimer);
    this.observer.disconnect();
    this.disconnect(false);
    this.root.remove();
    this.mountedEl = null;
  }

  private loading(text = "正在连接指纹浏览器画面…"): void {
    if (this.image.getAttribute("src")) return;
    this.notice.textContent = text;
    this.notice.hidden = false;
  }

  private failed(error: unknown): void {
    if (this.lifetime.signal.aborted) return;
    this.notice.replaceChildren();
    const msg = document.createElement("div");
    msg.textContent = String(error);
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn mini-test-btn";
    retry.textContent = "重新连接";
    retry.onclick = () => {
      this.disconnect(false);
      this.loading();
      void this.refresh();
    };
    this.notice.append(msg, retry);
    this.notice.hidden = false;
  }

  private async requestTabs(action: string, targetId?: string): Promise<CdpTabInfo[]> {
    return invoke<CdpTabInfo[]>("plugin:pro|slot_tabs", {
      slotId: this.slotId,
      action,
      targetId: targetId ?? null,
    });
  }

  private async refresh(preferred?: string): Promise<void> {
    const id = ++this.pollId;
    try {
      const tabs = await this.requestTabs("list");
      if (id !== this.pollId || this.lifetime.signal.aborted) return;
      this.updateTabs(tabs, preferred);
    } catch (err) {
      if (id !== this.pollId || this.lifetime.signal.aborted) return;
      if (String(err).includes("已停止")) {
        this.disconnect(false);
        this.onStopped?.();
      } else if (!this.view) {
        this.failed(err);
      }
    }
  }

  private async closeTab(targetId: string): Promise<void> {
    try {
      const tabs = await this.requestTabs("close", targetId);
      if (this.lifetime.signal.aborted) return;
      this.updateTabs(tabs, this.primaryTarget);
    } catch {
      void this.refresh();
    }
  }

  private updateTabs(tabs: CdpTabInfo[], preferred?: string): void {
    this.list = tabs;
    if (!tabs.length) {
      this.disconnect(false);
      this.popupBar.hidden = true;
      this.failed("页面已关闭");
      return;
    }

    if (!this.primaryTarget || !tabs.some((t) => t.id === this.primaryTarget)) {
      const pref = preferred ? tabs.find((t) => t.id === preferred) : undefined;
      this.primaryTarget = (pref ?? tabs[0]).id;
    }

    const preferredTab = preferred ? tabs.find((t) => t.id === preferred) : undefined;
    const currentTab = this.target ? tabs.find((t) => t.id === this.target) : undefined;
    const primaryTab = tabs.find((t) => t.id === this.primaryTarget) ?? tabs[0];
    const selected = preferredTab ?? currentTab ?? primaryTab;

    const changed = this.target !== selected.id;
    this.target = selected.id;
    this.syncPopupBar();
    if (selected.url) this.onUrlChange?.(selected.url);
    if (changed || !this.view) {
      this.measure();
      this.connect();
    }
  }

  private syncPopupBar(): void {
    const mainTab = this.list.find((t) => t.id === this.primaryTarget) ?? this.list[0];
    const popups = this.list.filter((t) => mainTab && t.id !== mainTab.id);
    if (!mainTab || popups.length === 0) {
      if (!this.popupBar.hidden) {
        this.popupBar.hidden = true;
        this.measure();
      }
      return;
    }
    const viewingPopup = this.target !== mainTab.id;
    const activePopup = popups.find((t) => t.id === this.target) ?? popups[popups.length - 1];
    if (viewingPopup) {
      this.popupLabel.textContent = `临时验证窗口 · ${activePopup.title || activePopup.url || "验证页"}`;
      this.popupSwitchBtn.textContent = "返回登录主页面";
      this.popupSwitchBtn.onclick = () => {
        this.updateTabs(this.list, mainTab.id);
        this.input.focus();
      };
      this.popupCloseBtn.textContent = "关闭弹窗";
      this.popupCloseBtn.onclick = () => void this.closeTab(activePopup.id);
    } else {
      this.popupLabel.textContent = `检测到 ${popups.length} 个登录验证弹窗`;
      this.popupSwitchBtn.textContent = "切到验证弹窗";
      this.popupSwitchBtn.onclick = () => {
        this.updateTabs(this.list, activePopup.id);
        this.input.focus();
      };
      this.popupCloseBtn.textContent = "关闭弹窗";
      this.popupCloseBtn.onclick = () => void this.closeTab(activePopup.id);
    }
    const wasHidden = this.popupBar.hidden;
    this.popupBar.hidden = false;
    if (wasHidden) this.measure();
  }

  private measure(): void {
    const width = Math.round(this.surface.clientWidth);
    const height = Math.round(this.surface.clientHeight);
    if (!width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.max(1, Math.min(dpr, 2, 2560 / width, 1920 / height));
    const changed =
      width !== this.dimensions.width ||
      height !== this.dimensions.height ||
      Math.abs(scale - this.dimensions.scale) > 0.01;
    if (changed) {
      this.dimensions = { width, height, scale };
      if (this.view) this.send({ kind: "resize", ...this.dimensions });
      else if (this.target && !document.hidden) this.connect();
    }
  }

  private disconnect(keepFrame = false): void {
    const id = this.view;
    this.view = "";
    clearTimeout(this.loadTimer);
    cancelAnimationFrame(this.mouseFrame);
    this.mouseFrame = 0;
    this.move = this.wheel = null;
    this.composing = false;
    this.input.value = "";
    if (!keepFrame) this.image.removeAttribute("src");
    if (id) void control(id, { kind: "detach" }).catch(() => {});
  }

  private connect(): void {
    this.disconnect(true);
    if (!this.dimensions.width || !this.target || document.hidden || this.lifetime.signal.aborted) {
      return;
    }
    const viewId = crypto.randomUUID();
    this.view = viewId;
    this.loading();
    this.sending = Promise.resolve();
    this.loadTimer = window.setTimeout(() => {
      if (this.view === viewId) this.failed("网页画面加载超时");
    }, 12000);

    const output = new Channel<BrowserEvent>((event) => {
      if (this.view !== viewId || this.lifetime.signal.aborted) return;
      if (event.kind === "frame") {
        const frame = new Image();
        const ack = () => {
          if (event.sessionId != null && this.view === viewId) {
            this.send({ kind: "ack", sessionId: event.sessionId });
          }
        };
        frame.onload = () => {
          if (this.view !== viewId) return;
          clearTimeout(this.loadTimer);
          this.image.src = frame.src;
          this.notice.hidden = true;
          ack();
        };
        frame.onerror = ack;
        frame.src = "data:image/jpeg;base64," + event.data;
      } else if (event.kind === "url") {
        this.onUrlChange?.(event.url);
      } else if (event.kind === "popup") {
        window.setTimeout(() => void this.refresh(), 250);
      } else if (event.kind === "dialog") {
        const text = event.dialog === "prompt" ? window.prompt(event.message, event.prompt) : "";
        const accept =
          event.dialog === "alert"
            ? (window.alert(event.message), true)
            : event.dialog === "prompt"
              ? text !== null
              : window.confirm(event.message);
        this.send({ kind: "dialog", accept, text: text ?? "" });
      }
    });

    void invoke("plugin:pro|view_slot_tab", {
      slotId: this.slotId,
      targetId: this.target,
      viewId,
      viewport: this.dimensions,
      output,
    }).catch((error) => {
      if (this.view !== viewId || this.lifetime.signal.aborted) return;
      this.disconnect(false);
      this.failed(error);
    });
  }

  private send(input: InputEvent): void {
    const id = this.view;
    if (!id) return;
    this.sending = this.sending
      .then(async () => {
        if (id === this.view) await control(id, input);
      })
      .catch((error) => {
        if (id === this.view) this.failed(error);
      });
  }

  private flushMouse(): void {
    cancelAnimationFrame(this.mouseFrame);
    this.mouseFrame = 0;
    if (this.move) this.send(this.move);
    if (this.wheel) this.send(this.wheel);
    this.move = this.wheel = null;
  }

  private bindInput(): void {
    const mouse = (event: MouseEvent, type: string) => {
      const rect = this.surface.getBoundingClientRect();
      const x = ((event.clientX - rect.left) * this.dimensions.width) / Math.max(1, rect.width);
      const y = ((event.clientY - rect.top) * this.dimensions.height) / Math.max(1, rect.height);
      const button =
        type === "mouseWheel" || (type === "mouseMoved" && !event.buttons)
          ? "none"
          : (["left", "middle", "right"][event.button] ?? "left");
      return {
        kind: "mouse",
        event: type,
        x,
        y,
        button,
        buttons: event.buttons,
        modifiers: modifiers(event),
        clicks: Math.min(3, Math.max(0, event.detail)),
        dx: 0,
        dy: 0,
      };
    };

    this.surface.onpointerdown = (e) => {
      try {
        this.surface.setPointerCapture(e.pointerId);
      } catch {}
    };
    this.surface.onmousedown = (e) => {
      e.preventDefault();
      this.flushMouse();
      const rect = this.surface.getBoundingClientRect();
      const localX = Math.max(0, e.clientX - rect.left - 1);
      const localY = Math.max(0, Math.min(e.clientY - rect.top, Math.max(0, rect.height - 20)));
      this.input.style.left = `${localX}px`;
      this.input.style.top = `${localY}px`;
      this.input.focus({ preventScroll: true });
      this.send(mouse(e, "mousePressed"));
    };
    this.surface.onmouseup = (e) => {
      e.preventDefault();
      this.flushMouse();
      this.send(mouse(e, "mouseReleased"));
    };
    this.surface.onmousemove = (e) => {
      this.move = mouse(e, "mouseMoved");
      this.mouseFrame ||= requestAnimationFrame(() => this.flushMouse());
    };
    this.surface.oncontextmenu = (e) => {
      e.preventDefault();
    };
    this.surface.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = this.surface.getBoundingClientRect();
        const zoomRatio = rect.width > 0 ? this.dimensions.width / rect.width : 1;
        const baseFactor = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.dimensions.height : 1;
        const factor = baseFactor * zoomRatio;
        this.wheel = {
          ...mouse(e, "mouseWheel"),
          clicks: 0,
          dx: Number(this.wheel?.dx || 0) + factor * e.deltaX,
          dy: Number(this.wheel?.dy || 0) + factor * e.deltaY,
        };
        this.mouseFrame ||= requestAnimationFrame(() => this.flushMouse());
      },
      { passive: false }
    );

    this.input.onpaste = (e) => {
      e.stopPropagation();
      e.preventDefault();
      const text = e.clipboardData?.getData("text/plain");
      if (text) this.send({ kind: "text", text });
    };
    this.input.addEventListener("compositionstart", () => {
      this.composing = true;
    });
    this.input.addEventListener("compositionend", (e) => {
      if (this.composing && e.data) this.send({ kind: "text", text: e.data });
      this.composing = false;
      this.input.value = "";
    });
    this.input.oninput = () => {
      if (!this.composing) this.input.value = "";
    };

    const key = (e: KeyboardEvent, down: boolean) => {
      e.stopPropagation();
      if (this.composing || e.isComposing || e.keyCode === 229 || e.key === "Dead") return;
      const shortcut = e.metaKey || e.ctrlKey;
      if (shortcut && e.code === "KeyV") return;
      e.preventDefault();
      if (shortcut && e.code === "KeyR") {
        if (down && !e.repeat) this.reload();
        return;
      }
      const text =
        down && !shortcut ? (e.key === "Enter" ? "\r" : [...e.key].length === 1 ? e.key : "") : "";
      this.send({
        kind: "key",
        down,
        key: e.key,
        code: e.code,
        keyCode: e.keyCode,
        modifiers: modifiers(e),
        repeat: e.repeat,
        text,
      });
    };
    this.input.onkeydown = (e) => key(e, true);
    this.input.onkeyup = (e) => key(e, false);
  }
}

let activeView: PluginEmbeddedFpView | null = null;

export function mountPluginFpView(
  el: HTMLElement | null,
  slotId: string | null,
  options?: PluginFpMountOptions
): void {
  if (!el || !slotId || !options) {
    unmountPluginFpView();
    return;
  }
  if (activeView && activeView.slotId !== slotId) {
    activeView.destroy();
    activeView = null;
  }
  if (!activeView) {
    activeView = new PluginEmbeddedFpView(slotId, options);
  }
  activeView.attach(el, options);
}

export function reloadPluginFpView(): void {
  activeView?.reload();
}

export function navigatePluginFpView(url?: string): void {
  activeView?.navigate(url);
}

export function unmountPluginFpView(): void {
  if (!activeView) return;
  activeView.destroy();
  activeView = null;
}
