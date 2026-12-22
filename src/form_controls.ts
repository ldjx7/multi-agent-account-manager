import { t } from "./i18n";

// The browser positions the centre of the thumb half a thumb-width from either end.
export function updateRangeFill(slider: HTMLInputElement): void {
  const min = Number(slider.min);
  const fraction = (slider.valueAsNumber - min) / (Number(slider.max) - min);
  slider.style.setProperty("--range-fill", `calc(${fraction * 100}% + ${0.5 - fraction} * var(--thumb-size))`);
}

export function bindSettingsRanges(): void {
  for (const slider of document.querySelectorAll<HTMLInputElement>("input.notify-volume-slider[type=range]")) {
    updateRangeFill(slider);
    slider.addEventListener("input", () => updateRangeFill(slider));
  }
}

function canOpen(target: EventTarget | null): target is HTMLSelectElement {
  return target instanceof HTMLSelectElement && target.isConnected && !!target.closest(".wx-desktop") &&
    !target.multiple && target.size <= 1 && !target.matches(":disabled, .ws-pane-select-native") &&
    !matchMedia("(forced-colors: active)").matches;
}

export function installDesktopSelects(): void {
  document.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || event.ctrlKey || event.defaultPrevented || !canOpen(event.target)) return;
    event.preventDefault();
    openSelect(event.target);
  });
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || !canOpen(event.target)) return;
    if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      openSelect(event.target);
    }
  });
}

function appendText(parent: HTMLElement, className: string, text: string): void {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = text;
  parent.append(span);
}

// The select remains the source of truth. Never parse option labels as HTML.
function openSelect(select: HTMLSelectElement): void {
  const controller = new AbortController();
  const { signal } = controller;
  const panel = document.createElement("div");
  panel.id = "dh-picker";
  const list = document.createElement("div");
  list.id = "dh-options";
  list.setAttribute("role", "listbox");
  list.tabIndex = -1;
  list.setAttribute("aria-label", select.labels?.[0]?.textContent?.trim() || select.getAttribute("aria-label") || select.title || t("选项"));
  const nodes = select.id === "modal-proxy-pool-node-select" || select.id === "relay-node-select";
  const pools = select.id === "modal-proxy-pool-select" || select.id === "relay-pool-select";
  const search = nodes || select.options.length > 8 ? document.createElement("input") : null;
  if (search) {
    const field = document.createElement("div");
    field.className = "dh-find";
    search.autocomplete = "off";
    search.spellcheck = false;
    search.placeholder = nodes ? t("搜索节点、地区或协议") : t("搜索选项");
    search.setAttribute("role", "combobox");
    search.setAttribute("aria-label", search.placeholder);
    search.setAttribute("aria-expanded", "true");
    search.setAttribute("aria-controls", list.id);
    search.setAttribute("aria-autocomplete", "list");
    const hint = document.createElement("kbd");
    hint.textContent = "esc";
    field.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>';
    field.append(search, hint);
    panel.append(field);
  }
  panel.append(list);
  document.body.append(panel);
  select.dataset.dhOpen = "";
  const focus = search ?? list;
  const items: { row: HTMLElement; option: HTMLOptionElement }[] = [];
  let active = -1;

  function close(restoreFocus = false): void {
    observer.disconnect();
    controller.abort();
    panel.remove();
    delete select.dataset.dhOpen;
    if (restoreFocus && select.isConnected) select.focus({ preventScroll: true });
  }

  function position(): void {
    // getBoundingClientRect includes the app's CSS zoom, fixed offsets do not.
    const zoom = Number(document.documentElement.style.zoom) || 1;
    const rect = select.getBoundingClientRect();
    const width = innerWidth / zoom;
    const above = rect.top / zoom - 13;
    const below = (innerHeight - rect.bottom) / zoom - 13;
    const minWidth = nodes ? 343 : search ? 260 : 195;
    panel.style.width = Math.min(width - 18, Math.max(rect.width / zoom, minWidth)) + "px";
    panel.style.left = Math.max(9, Math.min(rect.left / zoom, width - panel.offsetWidth - 9)) + "px";
    panel.style.maxHeight = "350px";
    const up = below < panel.offsetHeight && above > below;
    panel.style.maxHeight = Math.min(350, Math.max(0, up ? above : below)) + "px";
    panel.style.top = (up ? rect.top / zoom - 6 - panel.offsetHeight : rect.bottom / zoom + 6) + "px";
  }

  function highlight(index: number, scroll = true): void {
    items[active]?.row.classList.remove("dh-over");
    active = index;
    const row = items[index]?.row;
    focus.removeAttribute("aria-activedescendant");
    if (!row) return;
    row.classList.add("dh-over");
    focus.setAttribute("aria-activedescendant", row.id);
    if (scroll) row.scrollIntoView({ block: "nearest" });
  }

  function choose(index: number): void {
    const option = items[index]?.option;
    if (!option || !select.contains(option) || option.matches(":disabled") || !canOpen(select)) return;
    close(true);
    if (select.selectedIndex === option.index) return;
    select.selectedIndex = option.index;
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function renderOptions(): void {
    const query = search?.value.trim().toLowerCase() ?? "";
    items.length = 0;
    active = -1;
    list.replaceChildren();
    let selected = 0;
    let group: HTMLOptGroupElement | null = null;
    for (const option of select.options) {
      const parent = option.parentElement;
      if (option.hidden || parent?.hidden || !option.label.toLowerCase().includes(query)) continue;
      if (parent instanceof HTMLOptGroupElement && group !== parent) {
        group = parent;
        appendText(list, "dh-group", group.label);
      }
      const row = document.createElement("div");
      row.id = "dh-choice-" + option.index;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(option.selected));
      const protocol = nodes && option.value ? option.label.match(/^\[([^\]]+)\]\s*/) : null;
      if ((nodes || pools) && !option.value) {
        row.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h3c5 0 7 12 12 12h3m-4-4 4 4-4 4M3 18h3c1.7 0 2.8-1 4-3M14 9c1-2 2-3 4-3h3m-4-4 4 4-4 4"/></svg>';
      } else if (pools) {
        row.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/></svg>';
      }
      const title = option.label.slice(protocol?.[0].length ?? 0);
      const flag = nodes && option.value ? title.match(/\p{Regional_Indicator}{2}/u)?.[0] : null;
      if (flag) appendText(row, "dh-flag", flag);
      appendText(row, "dh-word", flag ? title.replace(flag, "").trim() : title);
      if (protocol) appendText(row, "dh-proto", protocol[1]);
      if (option.matches(":disabled")) {
        row.setAttribute("aria-disabled", "true");
      } else {
        const index = items.length;
        if (option.selected) selected = index;
        items.push({ row, option });
        row.addEventListener("pointermove", () => highlight(index, false));
        row.addEventListener("click", () => choose(index));
      }
      list.append(row);
    }
    if (!list.childElementCount) appendText(list, "dh-empty", t("没有匹配的选项"));
    list.scrollTop = 0;
    position();
    highlight(query ? 0 : selected);
  }

  // A snapshot render may replace the whole form while this popup is open.
  const observer = new MutationObserver(() => {
    if (!canOpen(select)) close();
    else renderOptions();
  });
  observer.observe(document.getElementById("app")!, { childList: true });
  observer.observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden"] });
  document.addEventListener("pointerdown", (event) => {
    if (panel.contains(event.target as Node)) return;
    if (event.target === select) {
      event.preventDefault();
      close(true);
    } else close();
  }, { capture: true, signal });
  document.addEventListener("scroll", (event) => {
    if (!panel.contains(event.target as Node)) close();
  }, { capture: true, signal });
  document.addEventListener("focusin", (event) => {
    if (!panel.contains(event.target as Node)) close();
  }, { signal });
  window.addEventListener("resize", position, { signal });
  window.addEventListener("blur", () => close(), { signal });
  list.addEventListener("mousedown", (event) => event.preventDefault());
  search?.addEventListener("input", renderOptions);
  panel.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const count = items.length;
    switch (event.key) {
      case "Escape": close(true); break;
      case "Tab": close(true); return;
      case "Enter": choose(active); break;
      case "ArrowDown": if (count) highlight((active + 1) % count); break;
      case "ArrowUp": if (count) highlight((active + count - 1) % count); break;
      case "Home": if (search) return; highlight(0); break;
      case "End": if (search) return; highlight(count - 1); break;
      default: {
        if (search || event.key.length !== 1 || event.metaKey || event.ctrlKey) return;
        const index = items.findIndex(({ option }) => option.label.toLowerCase().startsWith(event.key.toLowerCase()));
        if (index >= 0) highlight(index);
        break;
      }
    }
    event.preventDefault();
    event.stopPropagation();
  });
  renderOptions();
  focus.focus({ preventScroll: true });
}
