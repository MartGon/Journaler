import { ApiError, api, conflictCurrent, isUnreachable, type EntrySummary } from "./api";
import { decryptEntry, encryptEntry } from "./crypto";
import { dbClear, dbDelete, dbGet, dbList, dbPut } from "./localdb";

/*
 * The outbox: every edit is encrypted and stored locally as a draft first, then sent
 * to the server. Drafts survive going offline, switching days and reloading the page;
 * they are retried when the connection comes back.
 *
 * Each draft remembers the server version it was based on. If another device saved in
 * between, the server rejects it (409) and the draft waits for the user to choose.
 */

export type SaveState = "saved" | "pending" | "saving" | "offline" | "error" | "conflict";

export interface Conflict {
  mine: string;
  /** The other device's version, or null if it deleted the entry. */
  theirs: { markdown: string; version: number; updatedAt: number } | null;
}

export interface DateStatus {
  state: SaveState;
  error?: string;
  conflict?: Conflict;
}

interface Draft {
  date: string;
  /** Server version this edit builds on (0: the day had no entry). */
  baseVersion: number;
  ciphertext: string;
  /** An empty draft deletes the day's entry. */
  empty: boolean;
  /** Increases with every write, to tell whether a draft changed while it was being sent. */
  seq: number;
  writtenAt: number;
}

const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000];
const SAVED: DateStatus = { state: "saved" };

export class Outbox {
  private readonly dataKey: CryptoKey;
  private readonly prefix: string;
  private readonly onSaved: (date: string, summary: EntrySummary | null) => void;
  private readonly onWritten?: (date: string, markdown: string) => void;
  private drafts = new Map<string, Draft>();
  private versions = new Map<string, number>();
  private statuses = new Map<string, DateStatus>();
  private inflight = new Set<string>();
  private chains = new Map<string, Promise<void>>();
  private attempts = new Map<string, number>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private listeners = new Set<() => void>();
  private editors = new Set<() => Promise<void>>();
  private seq = 0;
  private disposed = false;
  /** Bumped on every change, as a cheap snapshot for React. */
  revision = 0;

  constructor(
    dataKey: CryptoKey,
    username: string,
    onSaved: (date: string, summary: EntrySummary | null) => void,
    /** Called with a day's new text as soon as it's queued. */
    onWritten?: (date: string, markdown: string) => void,
  ) {
    this.dataKey = dataKey;
    this.prefix = `${username.toLowerCase()}:`;
    this.onSaved = onSaved;
    this.onWritten = onWritten;
  }

  /** Loads drafts left from earlier sessions and starts sending them. */
  async init(): Promise<void> {
    this.disposed = false;
    for (const draft of await dbList<Draft>("drafts", this.prefix).catch(() => [])) {
      this.drafts.set(draft.date, draft);
      this.seq = Math.max(this.seq, draft.seq);
      this.statuses.set(draft.date, { state: "pending" });
    }
    if (typeof window !== "undefined") window.addEventListener("online", this.pushAll);
    this.emit();
    this.pushAll();
  }

  dispose() {
    this.disposed = true;
    if (typeof window !== "undefined") window.removeEventListener("online", this.pushAll);
    for (const timer of this.timers.values()) clearTimeout(timer);
  }

  status(date: string): DateStatus {
    return this.statuses.get(date) ?? SAVED;
  }

  /** Registers an open editor's way of writing edits it is still holding back. */
  addEditor(flush: () => Promise<void>): () => void {
    this.editors.add(flush);
    return () => {
      this.editors.delete(flush);
    };
  }

  /** Writes what open editors are holding back, so readers see everything typed so far. */
  async flushEditors(): Promise<void> {
    await Promise.all([...this.editors].map((flush) => flush()));
  }

  /** Days with edits the server hasn't accepted yet (non-empty ones show as written). */
  pendingDates(): { date: string; empty: boolean }[] {
    return [...this.drafts.values()].map((d) => ({ date: d.date, empty: d.empty }));
  }

  hasDraft(date: string): boolean {
    return this.drafts.has(date);
  }

  async draftMarkdown(date: string): Promise<string | null> {
    const draft = this.drafts.get(date);
    if (!draft) return null;
    return draft.empty ? "" : (await decryptEntry(this.dataKey, date, draft.ciphertext)).markdown;
  }

  /** Resolves once every write queued so far for a day is stored. */
  async settled(date: string): Promise<void> {
    await this.chains.get(date);
  }

  /** The newest server version of a day this device knows of. */
  serverVersion(date: string): number | undefined {
    return this.versions.get(date);
  }

  /** Records the server's current version of a day (used as the base for the next edit). */
  setServerVersion(date: string, version: number) {
    this.versions.set(date, version);
  }

  /** Queues new content for a day. Resolves once it is stored locally. */
  write(date: string, markdown: string): Promise<void> {
    this.onWritten?.(date, markdown);
    return this.serial(date, async () => {
      const empty = markdown.trim() === "";
      const ciphertext = empty ? "" : await encryptEntry(this.dataKey, date, { markdown });
      // Read the base only now: a save may have completed while we were encrypting.
      const previous = this.drafts.get(date);
      const draft: Draft = {
        date,
        baseVersion: previous?.baseVersion ?? this.versions.get(date) ?? 0,
        ciphertext,
        empty,
        seq: ++this.seq,
        writtenAt: Date.now(),
      };
      // Nothing on the server and nothing written: no need to store anything.
      if (empty && draft.baseVersion === 0) {
        await this.dropDraft(date);
        if (previous) this.onSaved(date, null);
        this.setStatus(date, SAVED);
        return;
      }
      this.drafts.set(date, draft);
      await dbPut("drafts", this.key(date), draft).catch(() => {});
      if (this.status(date).state !== "conflict") this.setStatus(date, { state: "pending" });
      void this.push(date);
    });
  }

  /** Resolves a conflict. "theirs" discards the local draft and returns the other device's content. */
  async resolve(date: string, choice: "mine" | "theirs"): Promise<void> {
    const conflict = this.status(date).conflict;
    if (!conflict) return;
    const theirsVersion = conflict.theirs?.version ?? 0;
    this.versions.set(date, theirsVersion);
    if (choice === "theirs") {
      await this.dropDraft(date);
      this.setStatus(date, SAVED);
      return;
    }
    const draft = this.drafts.get(date);
    if (draft) {
      draft.baseVersion = theirsVersion;
      await dbPut("drafts", this.key(date), draft).catch(() => {});
    }
    this.setStatus(date, { state: "pending" });
    void this.push(date);
  }

  /** Forgets local drafts and cached copies for this account (used on sign-out). */
  async clearLocal(): Promise<void> {
    this.drafts.clear();
    await Promise.all([dbClear("drafts", this.prefix), dbClear("cache", this.prefix)]).catch(() => {});
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  pushAll = () => {
    for (const date of this.drafts.keys()) void this.push(date);
  };

  /** Sends a day's draft to the server, if it has one and nothing is blocking it. */
  async push(date: string): Promise<void> {
    if (this.disposed || this.inflight.has(date)) return;
    const draft = this.drafts.get(date);
    if (!draft || this.status(date).state === "conflict") return;
    clearTimeout(this.timers.get(date));
    this.inflight.add(date);
    this.setStatus(date, { state: "saving" });
    try {
      let summary: EntrySummary | null = null;
      if (draft.empty) {
        await api.deleteEntry(date, draft.baseVersion);
      } else {
        const result = await api.saveEntry(date, draft.baseVersion, draft.ciphertext);
        const { version } = result;
        summary = { date, version, updatedAt: result.updatedAt };
        await dbPut("cache", this.key(date), { date, version, ciphertext: draft.ciphertext, updatedAt: result.updatedAt }).catch(() => {});
      }
      if (draft.empty) await dbDelete("cache", this.key(date)).catch(() => {});
      this.accepted(date, draft, summary);
    } catch (error) {
      const current = conflictCurrent(error);
      if (current !== undefined) {
        const read = async (ciphertext: string) => (await decryptEntry(this.dataKey, date, ciphertext)).markdown;
        const [theirs, sent] = await Promise.all([
          current && read(current.ciphertext).then((markdown) => ({ markdown, version: current.version, updatedAt: current.updatedAt })),
          draft.empty ? null : read(draft.ciphertext),
        ]).catch((failure: unknown) => {
          this.inflight.delete(date);
          throw failure;
        });
        // The same text is no conflict: most likely this very draft, saved just before the app closed or
        // the connection dropped, so that the answer never arrived.
        if (sent === (theirs?.markdown ?? null)) {
          if (current) await cacheEntry(this.prefix.slice(0, -1), { date, version: current.version, ciphertext: current.ciphertext, updatedAt: current.updatedAt });
          else await dbDelete("cache", this.key(date)).catch(() => {});
          return this.accepted(date, draft, current ? { date, version: current.version, updatedAt: current.updatedAt } : null);
        }
        this.inflight.delete(date);
        const mine = await this.draftMarkdown(date).catch(() => "");
        this.setStatus(date, { state: "conflict", conflict: { mine: mine ?? "", theirs } });
        return;
      }
      this.inflight.delete(date);
      const offline = isUnreachable(error);
      this.setStatus(date, { state: offline ? "offline" : "error", error: error instanceof Error ? error.message : String(error) });
      // Signed out: the session handler takes over; drafts wait for the next sign-in.
      if (error instanceof ApiError && error.status === 401) return;
      const attempt = this.attempts.get(date) ?? 0;
      this.attempts.set(date, attempt + 1);
      this.timers.set(date, setTimeout(() => void this.push(date), RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]));
    }
  }

  /** The server has this draft. Synchronous, so no write can slip in with a stale base version. */
  private accepted(date: string, draft: Draft, summary: EntrySummary | null) {
    const version = summary?.version ?? 0;
    this.versions.set(date, version);
    this.attempts.delete(date);
    this.inflight.delete(date);
    const latest = this.drafts.get(date);
    if (latest && latest.seq === draft.seq) {
      this.drafts.delete(date);
      void dbDelete("drafts", this.key(date)).catch(() => {});
      this.setStatus(date, SAVED);
    } else if (latest) {
      // Edited again while sending: the newer draft now builds on what we just saved.
      latest.baseVersion = version;
      void dbPut("drafts", this.key(date), latest).catch(() => {});
      void this.push(date);
    }
    this.onSaved(date, summary);
  }

  private key(date: string) {
    return `${this.prefix}${date}`;
  }

  private async dropDraft(date: string) {
    this.drafts.delete(date);
    await dbDelete("drafts", this.key(date)).catch(() => {});
  }

  /** Runs tasks for one day strictly in order (encryption and storage are async). */
  private serial(date: string, task: () => Promise<void>): Promise<void> {
    const next = (this.chains.get(date) ?? Promise.resolve()).then(task, task);
    this.chains.set(date, next.catch(() => {}));
    return next;
  }

  private setStatus(date: string, status: DateStatus) {
    this.statuses.set(date, status);
    this.emit();
  }

  private emit() {
    this.revision++;
    for (const listener of this.listeners) listener();
  }
}

/** The last server copy of a day stored on this device, for reading offline. */
export async function cachedEntry(username: string, date: string) {
  return dbGet<{ date: string; version: number; ciphertext: string; updatedAt: number }>("cache", `${username.toLowerCase()}:${date}`);
}

export async function cacheEntry(username: string, entry: { date: string; version: number; ciphertext: string; updatedAt: number }) {
  await dbPut("cache", `${username.toLowerCase()}:${entry.date}`, entry).catch(() => {});
}

export async function uncacheEntry(username: string, date: string) {
  await dbDelete("cache", `${username.toLowerCase()}:${date}`).catch(() => {});
}
