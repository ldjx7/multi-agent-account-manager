import { t } from "./i18n";

type OrderItem = { id: string };

export function sortPlatforms<T extends OrderItem>(
  items: T[], order: string[], blocked: (id: string) => boolean
) {
  const base = ["group", "muse", "dot", "cue", "hark", "xiaodou", "external"];
  const priority = [...new Set([...order, ...base])];
  const rank = (id: string) => {
    if (id === "all") return -1;
    if (blocked(id)) return priority.length + 1;
    const i = priority.indexOf(id);
    return i < 0 ? priority.length : i;
  };
  return items.slice().sort((a,b) => rank(a.id)-rank(b.id));
}

// Only replace visible slots. Hidden items keep their places in the shared order.
export function movedOrder(full: string[], visible: string[], from: number, to: number) {
  if (from === to || !visible[from] || !visible[to]) return full;
  const next = visible.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  const slots = new Set(visible);
  let i = 0;
  return full.map(id => slots.has(id) ? next[i++] : id);
}

let cancelDrag: (() => void) | undefined;

export function bindPlatformSorting(shell: HTMLElement, commit: (ids: string[], from: number, to: number) => void) {
  cancelDrag?.();
  const rail = shell.querySelector<HTMLElement>(".wx-left-rail .wx-rail-nav");
  const contacts = shell.querySelector<HTMLElement>(".wx-contacts-scroll-body");
  for (const list of [rail, contacts]) {
    if (!list) continue;
    const scroll = list === rail ? list : list.closest<HTMLElement>(".wx-list-scroll")!;
    const items = Array.from(list.querySelectorAll<HTMLElement>("[data-sort-key]"));
    if (items.length < 2) continue;
    const ids = items.map(el => el.dataset.sortKey!);
    items.forEach((item, from) => {
      const grip = item.querySelector<HTMLElement>(".wx-group-head") ?? item;
      grip.classList.add("sort-grip");
      grip.title = [grip.title, t("长按拖动排序")].filter(Boolean).join(" · ");
      grip.addEventListener("dragstart", e => e.preventDefault());
      grip.addEventListener("pointerdown", e => {
        if (!e.isPrimary || e.button !== 0 || e.ctrlKey) return;
        if (grip !== item && (e.target as Element).closest("button, input, .reorder-stack")) return;
        cancelDrag?.();
        const controller = new AbortController();
        const opts = { capture: true, signal: controller.signal };
        const start = grip.getBoundingClientRect();
        let y = e.clientY, x = e.clientX, to = from, frame = 0;
        let ghost: HTMLElement | undefined;
        const marker = document.createElement("div");
        marker.className = "sort-marker";
        const update = () => {
          if (!ghost) return;
          const viewport = scroll.getBoundingClientRect();
          const valid = x >= viewport.left-24 && x <= viewport.right+24 &&
            y >= viewport.top-24 && y <= viewport.bottom+24;
          const top = Math.max(viewport.top, Math.min(y - e.clientY + start.top, viewport.bottom-start.height));
          ghost.style.transform = `translate3d(${start.left}px, ${top}px, 0)`;
          ghost.style.opacity = valid ? "1" : ".5";
          const boxes = items.map(node => node.getBoundingClientRect());
          to = valid ? boxes.filter((box,i) => i !== from && y > (box.top+box.bottom)/2).length : from;
          const dest = boxes[to];
          const line = to < from ? dest.top : dest.bottom;
          marker.hidden = to === from || line < viewport.top || line > viewport.bottom;
          marker.style.transform = `translate3d(${dest.left}px, ${Math.round(line)-1}px, 0)`;
          marker.style.width = dest.width+"px";
          if (valid && Math.abs(y-e.clientY) > 3) {
            const delta = Math.max(-9, Math.min(9, y < viewport.top+30 ? (y-viewport.top-30)/3 :
              y > viewport.bottom-30 ? (y-viewport.bottom+30)/3 : 0));
            const before = scroll.scrollTop;
            if (delta) scroll.scrollTop += delta;
            if (scroll.scrollTop !== before && !frame) frame = requestAnimationFrame(() => {
              frame = 0;
              update();
            });
          }
        };
        const lift = () => {
          if (ghost || !grip.isConnected) return;
          grip.setPointerCapture(e.pointerId);
          ghost = grip.cloneNode(true) as HTMLElement;
          ghost.removeAttribute("data-sort-key");
          ghost.setAttribute("aria-hidden","true");
          ghost.classList.add("sort-ghost");
          ghost.style.width = start.width+"px";
          ghost.style.height = start.height+"px";
          shell.append(ghost, marker);
          item.classList.add("sort-source");
          shell.classList.add("sort-moving");
          update();
        };
        const timer = window.setTimeout(lift, 260);
        function finish(drop: boolean) {
          controller.abort();
          clearTimeout(timer);
          cancelAnimationFrame(frame);
          cancelDrag = undefined;
          if (!ghost) return;
          if (grip.hasPointerCapture(e.pointerId)) grip.releasePointerCapture(e.pointerId);
          shell.classList.remove("sort-moving");
          item.classList.remove("sort-source");
          marker.remove();
          ghost.remove();
          // A released drag must never select an account or fold the group.
          const stop = (ev: MouseEvent) => { ev.preventDefault(); ev.stopImmediatePropagation(); };
          const reset = () => window.removeEventListener("click", stop, true);
          window.addEventListener("click", stop, {capture:true,once:true});
          window.addEventListener("pointerdown", reset, {capture:true,once:true});
          window.setTimeout(reset,350);
          if (drop && from !== to) commit(ids,from,to);
        }
        cancelDrag = () => finish(false);
        window.addEventListener("pointermove", ev => {
          if (ev.pointerId !== e.pointerId) return;
          x = ev.clientX; y = ev.clientY;
          if (!ghost && Math.hypot(x-e.clientX, y-e.clientY) > 6) {
            if (e.pointerType !== "mouse") return finish(false);
            lift();
          }
          if (ghost) { ev.preventDefault(); update(); }
        },opts);
        window.addEventListener("pointerup", ev => {
          if (ev.pointerId !== e.pointerId) return;
          if (ghost) { x=ev.clientX; y=ev.clientY; update(); }
          finish(true);
        },opts);
        window.addEventListener("keydown", ev => {
          if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); finish(false); }
        },opts);
        window.addEventListener("blur",cancelDrag,opts);
        grip.addEventListener("lostpointercapture",cancelDrag,opts);
        window.addEventListener("pointercancel",cancelDrag,opts);
      });
    });
  }
}
