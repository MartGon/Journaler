import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * A small menu at a point: keeps it inside the window, and closes it on a tap elsewhere,
 * Escape (or any key, so typing goes on), scrolling or resizing.
 */
export function useFloatingMenu({ x, y }: { x: number; y: number }, onClose: () => void, { anyKey = false, content }: { anyKey?: boolean; content?: unknown } = {}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      top: y + height + 8 > window.innerHeight ? Math.max(8, y - height - 4) : y + 4,
    });
  }, [x, y, content]);

  useEffect(() => {
    const close = (event: Event) => {
      const inside = ref.current?.contains(event.target as Node);
      if (event instanceof KeyboardEvent && event.key !== "Escape" && (!anyKey || inside)) return;
      if (event.type === "pointerdown" && inside) return;
      onClose();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose, anyKey]);

  return { ref, position };
}
