/*
 * Service worker registration (production builds only) and update handling. A new
 * version installs in the background; the page offers to reload into it, rather than
 * swapping code under an open editor.
 */

type Listener = () => void;
let waiting: ServiceWorker | null = null;
const listeners = new Set<Listener>();

const setWaiting = (worker: ServiceWorker | null) => {
  waiting = worker;
  for (const listener of listeners) listener();
};

export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  let controlled = navigator.serviceWorker.controller !== null;
  window.addEventListener("load", async () => {
    let registration: ServiceWorkerRegistration;
    try {
      registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    } catch (error) {
      console.warn("Service worker registration failed", error);
      return;
    }
    // Only an update (not the first install) needs a reload.
    const watch = (worker: ServiceWorker | null) => {
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) setWaiting(worker);
      });
    };
    if (registration.waiting && navigator.serviceWorker.controller) setWaiting(registration.waiting);
    watch(registration.installing);
    registration.addEventListener("updatefound", () => watch(registration.installing));

    // Long-lived tabs check for new versions now and then, and when brought back.
    const check = () => void registration.update().catch(() => {});
    setInterval(check, 60 * 60 * 1000);
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && check());

    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // The first install takes over a page that is already current, perhaps mid-sign-up.
      const first = !controlled;
      controlled = true;
      if (reloading || first) return;
      reloading = true;
      window.location.reload();
    });
  });
}

export const updateAvailable = () => waiting !== null;

export function subscribeUpdate(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Activates the waiting version; the page reloads when it takes over. */
export function applyUpdate() {
  waiting?.postMessage("skipWaiting");
}

/** Drops cached (encrypted) images, e.g. on sign-out. */
export async function clearCachedImages() {
  try {
    await caches?.delete("journaler-images");
  } catch {
    // No Cache Storage (insecure context or tests).
  }
}
