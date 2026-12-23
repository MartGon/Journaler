import { useEffect, useRef } from "react";
import type { AppLock } from "./appLock";

/**
 * Locks after the app has been in the background for the lock's time. Meanwhile its
 * content is hidden (see [data-covered] in styles.css), so it doesn't show in the app
 * switcher, or for a moment on return before locking.
 */
export function useAutoLock(lock: AppLock | null, onDue: () => Promise<void>) {
  const due = useRef(onDue);
  due.current = onDue;
  const minutes = lock?.minutes;

  useEffect(() => {
    if (minutes === undefined) return;
    const root = document.documentElement;
    let hiddenAt: number | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const away = () => hiddenAt !== null && Date.now() - hiddenAt >= minutes * 60_000;

    const onVisibility = () => {
      clearTimeout(timer);
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        root.dataset.covered = "";
        // Phones suspend the page, and it's checked on return; elsewhere this locks on time.
        timer = setTimeout(() => away() && void due.current(), minutes * 60_000);
        return;
      }
      const lockNow = away();
      hiddenAt = null;
      if (lockNow) void due.current().finally(() => delete root.dataset.covered);
      else delete root.dataset.covered;
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      delete root.dataset.covered;
    };
  }, [minutes]);
}
