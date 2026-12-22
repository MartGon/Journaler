import { useEffect, type RefObject } from "react";

/** Finger travel before deciding between a swipe and a scroll. */
const SLOP = 10;
/** Slower than this before moving is a long press (selecting text), not a swipe. */
const PRESS_MS = 400;
/** px per ms: a flick this fast counts however short it is. */
const FLICK = 0.4;

/**
 * Opens and closes the side menu by sliding a finger, on screens where it's a drawer.
 *
 * Phones keep the very edge for their own "back" gesture, so opening works from anywhere
 * in the left half. While sliding, `data-dragging` and `--drawer` (0 closed, 1 open) on
 * `app` let the styles follow the finger.
 */
export function useDrawerSwipe(app: RefObject<HTMLElement | null>, sidebar: RefObject<HTMLElement | null>, open: boolean, setOpen: (open: boolean) => void) {
  useEffect(() => {
    const root = app.current;
    const drawer = sidebar.current;
    if (!root || !drawer) return;
    let touch: { id: number; x: number; y: number; at: number; sliding: boolean } | null = null;
    let last = { x: 0, at: 0, speed: 0 };
    let position = 0;

    const reset = () => {
      touch = null;
      delete root.dataset.dragging;
      root.style.removeProperty("--drawer");
    };
    const start = (e: TouchEvent) => {
      if (touch) return reset(); // a second finger: zooming
      const t = e.touches[0]!;
      if (e.touches.length > 1 || getComputedStyle(drawer).position !== "fixed") return;
      const target = e.target as Element;
      if (target.closest("dialog") || (!open && (t.clientX > window.innerWidth / 2 || scrollsSideways(target, root)))) return;
      touch = { id: t.identifier, x: t.clientX, y: t.clientY, at: e.timeStamp, sliding: false };
      last = { x: t.clientX, at: e.timeStamp, speed: 0 };
    };
    const move = (e: TouchEvent) => {
      const t = touch && [...e.touches].find((x) => x.identifier === touch!.id);
      if (!touch || !t) return;
      const dx = t.clientX - touch.x;
      if (!touch.sliding) {
        const dy = t.clientY - touch.y;
        if (Math.hypot(dx, dy) < SLOP) return;
        const towards = open ? dx < 0 : dx > 0;
        if (!towards || Math.abs(dx) < Math.abs(dy) * 1.5 || e.timeStamp - touch.at > PRESS_MS) return reset();
        touch.sliding = true;
        root.dataset.dragging = "";
      }
      if (e.cancelable) e.preventDefault(); // no scrolling, and no tap at the end
      position = Math.min(1, Math.max(0, (open ? 1 : 0) + dx / drawer.offsetWidth));
      root.style.setProperty("--drawer", String(position));
      const elapsed = e.timeStamp - last.at;
      if (elapsed > 0) last = { x: t.clientX, at: e.timeStamp, speed: (t.clientX - last.x) / elapsed };
    };
    const end = (e: TouchEvent) => {
      if (!touch || [...e.touches].some((t) => t.identifier === touch!.id)) return;
      const slid = touch.sliding;
      // Holding still before letting go isn't a flick.
      const speed = e.timeStamp - last.at > 100 ? 0 : last.speed;
      reset();
      if (slid) setOpen(Math.abs(speed) > FLICK ? speed > 0 : position > 0.5);
    };

    root.addEventListener("touchstart", start, { passive: true });
    root.addEventListener("touchmove", move, { passive: false });
    root.addEventListener("touchend", end);
    root.addEventListener("touchcancel", reset);
    return () => {
      reset();
      root.removeEventListener("touchstart", start);
      root.removeEventListener("touchmove", move);
      root.removeEventListener("touchend", end);
      root.removeEventListener("touchcancel", reset);
    };
  }, [app, sidebar, open, setOpen]);
}

/** Whether something under the finger scrolls sideways itself, like the toolbar. */
function scrollsSideways(target: Element, root: Element): boolean {
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}
