import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, isUnreachable, type EntryPayload } from "./api";
import { decryptEntry } from "./crypto";
import { cacheEntry, cachedEntry, uncacheEntry, type Outbox, type SaveState } from "./outbox";

/*
 * Loads one day's entry and feeds edits into the outbox.
 *
 * Loading prefers, in order: an unsent local draft (newest), the server's copy, and
 * when offline the copy cached on this device. Edits are handed to the outbox after
 * a short pause, which stores them locally and sends them when it can.
 */

export type { Conflict, SaveState } from "./outbox";

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; markdown: string; generation: number; offlineCopy: boolean };

const WRITE_DELAY_MS = 800;

export function useEntry(date: string, dataKey: CryptoKey, username: string, outbox: Outbox) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [typing, setTyping] = useState(false);

  const latest = useRef("");
  const written = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const generation = useRef(0);

  const status = useSyncExternalStore(outbox.subscribe, () => outbox.status(date));

  const decrypt = useCallback(async (entry: Pick<EntryPayload, "ciphertext">) => (await decryptEntry(dataKey, date, entry.ciphertext)).markdown, [dataKey, date]);

  /** Shows content in the editor (remounting it) and treats it as already written. */
  const adopt = useCallback((markdown: string, offlineCopy = false) => {
    latest.current = markdown;
    written.current = markdown;
    generation.current++;
    setLoad({ status: "ready", markdown, generation: generation.current, offlineCopy });
  }, []);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    setTyping(false);
    if (latest.current === written.current) return Promise.resolve();
    written.current = latest.current;
    return outbox.write(date, latest.current);
  }, [date, outbox]);

  // Search, export and image cleanup read through the outbox: let them collect edits still waiting here.
  useEffect(() => outbox.addEditor(flush), [outbox, flush]);

  const change = useCallback(
    (markdown: string) => {
      latest.current = markdown;
      clearTimeout(timer.current);
      if (markdown === written.current) return setTyping(false);
      setTyping(true);
      timer.current = setTimeout(() => void flush(), WRITE_DELAY_MS);
    },
    [flush],
  );

  // Initial load.
  useEffect(() => {
    let cancelled = false;
    setLoad({ status: "loading" });
    (async () => {
      // An unsent edit is the newest text there is. It may still be on its way into the
      // outbox when the same page was open elsewhere a moment ago (goals beside a day).
      await outbox.settled(date);
      const unsent = await outbox.draftMarkdown(date);
      if (unsent !== null) {
        if (!cancelled) adopt(unsent);
        void outbox.push(date);
        return;
      }
      let markdown = "";
      let offlineCopy = false;
      try {
        const entry = await api.getEntry(date);
        outbox.setServerVersion(date, entry?.version ?? 0);
        if (entry) {
          void cacheEntry(username, entry);
          markdown = await decrypt(entry);
        } else {
          void uncacheEntry(username, date);
        }
      } catch (error) {
        if (!isUnreachable(error)) throw error;
        // Offline: fall back to this device's copy.
        const cached = await cachedEntry(username, date);
        if (!cached) throw new Error("You're offline and this page hasn't been stored on this device before.");
        outbox.setServerVersion(date, cached.version);
        markdown = await decrypt(cached);
        offlineCopy = true;
      }
      if (!cancelled) adopt(markdown, offlineCopy);
    })().catch((error: unknown) => {
      if (!cancelled) setLoad({ status: "error", message: error instanceof Error ? error.message : String(error) });
    });
    return () => {
      cancelled = true;
    };
  }, [date, decrypt, adopt, outbox, username]);

  // Hand edits over right away when leaving the day or hiding the tab; pick up other devices' edits on return.
  useEffect(() => {
    const refresh = async () => {
      if (latest.current !== written.current || outbox.hasDraft(date)) return;
      try {
        const entry = await api.getEntry(date);
        const remote = entry?.version ?? 0;
        if (remote === outbox.serverVersion(date) || latest.current !== written.current || outbox.hasDraft(date)) return;
        outbox.setServerVersion(date, remote);
        if (entry) void cacheEntry(username, entry);
        adopt(entry ? await decrypt(entry) : "");
      } catch {
        // Offline or transient: try again next time.
      }
    };
    const onVisibility = () => (document.visibilityState === "hidden" ? void flush() : void refresh());
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      // Writing the draft is asynchronous, so ask the browser to wait if a change is still in memory.
      if (latest.current !== written.current) {
        void flush();
        event.preventDefault();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", refresh);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("beforeunload", onBeforeUnload);
      void flush();
    };
  }, [date, flush, adopt, decrypt, outbox, username]);

  // The outbox saved over the version we loaded: remember the new one.
  useEffect(() => {
    if (status.state === "saved" && !outbox.hasDraft(date)) setLoad((l) => (l.status === "ready" && l.offlineCopy ? { ...l, offlineCopy: false } : l));
  }, [status.state, outbox, date]);

  const resolveConflict = useCallback(
    async (choice: "mine" | "theirs") => {
      const theirs = status.conflict?.theirs;
      await outbox.resolve(date, choice);
      if (choice === "theirs") adopt(theirs?.markdown ?? "");
    },
    [status.conflict, outbox, date, adopt],
  );

  /** Replaces the content with an older version, saved as a new edit (the current one stays in history). */
  const restore = useCallback(
    (markdown: string) => {
      generation.current++;
      latest.current = markdown;
      setLoad({ status: "ready", markdown, generation: generation.current, offlineCopy: false });
      void flush();
    },
    [flush],
  );

  const saveState: SaveState = status.state === "saved" && typing ? "pending" : status.state;
  return { load, saveState, saveError: status.error ?? null, conflict: status.conflict ?? null, change, resolveConflict, restore, retry: () => outbox.pushAll() };
}
