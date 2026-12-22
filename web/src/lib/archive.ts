import { api, isUnreachable, type EntryPayload, type EntrySummary } from "./api";
import { decryptEntry } from "./crypto";
import { dbList } from "./localdb";
import { comparePages } from "./pages";
import { cacheEntry, uncacheEntry, type Outbox } from "./outbox";

/*
 * The whole journal, decrypted, for search and export. The server can't search
 * ciphertext, so the client fetches every day, keeps the encrypted copies in the local
 * cache (only changed days are downloaded again), and decrypts them in memory.
 * Unsent edits from the outbox take precedence, so results match what you wrote.
 */

export interface ArchivedEntry {
  date: string;
  markdown: string;
  updatedAt: number;
}

export interface ArchiveSnapshot {
  /** Newest first, goal pages included. */
  entries: ArchivedEntry[];
  /** The server couldn't be reached: only days saved on this device are included. */
  offline: boolean;
}

export type Progress = (done: number, total: number) => void;

const BATCH = 200;

export class Archive {
  private readonly dataKey: CryptoKey;
  private readonly username: string;
  private readonly outbox: Outbox | null;
  private decrypted = new Map<string, ArchivedEntry & { version: number }>();
  private refreshing: Promise<ArchiveSnapshot> | null = null;

  constructor(dataKey: CryptoKey, username: string, outbox: Outbox | null) {
    this.dataKey = dataKey;
    this.username = username;
    this.outbox = outbox;
  }

  /** Brings the decrypted copy up to date. Concurrent calls share one refresh. */
  refresh(onProgress?: Progress): Promise<ArchiveSnapshot> {
    this.refreshing ??= this.load(onProgress).finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private async load(onProgress?: Progress): Promise<ArchiveSnapshot> {
    const prefix = `${this.username.toLowerCase()}:`;
    // Include what was typed in the last moment, before the editor's short pause ran out.
    await this.outbox?.flushEditors();
    // Read unsent edits before the index: one sent meanwhile leaves the outbox and might
    // reach the server only after the index was fetched, and would then be in neither.
    const drafts = new Map<string, string>();
    for (const { date } of this.outbox?.pendingDates() ?? []) {
      const markdown = await this.outbox!.draftMarkdown(date);
      if (markdown !== null) drafts.set(date, markdown);
    }
    let index: EntrySummary[] | null = null;
    try {
      index = await api.entryIndex();
    } catch (error) {
      // Offline: fall back to what this device has. Anything else is a real error.
      if (!isUnreachable(error)) throw error;
    }

    const cached = new Map((await dbList<EntryPayload>("cache", prefix).catch(() => [])).map((e) => [e.date, e]));
    const days: EntrySummary[] = index ?? [...cached.values()];
    const wanted = new Set(days.map((d) => d.date));

    // Work out which days need decrypting, and which of those need downloading.
    const toDecrypt: EntryPayload[] = [];
    const toFetch: string[] = [];
    for (const day of days) {
      if (this.decrypted.get(day.date)?.version === day.version) continue;
      const local = cached.get(day.date);
      if (local && local.version === day.version) toDecrypt.push(local);
      else toFetch.push(day.date);
    }

    const total = toFetch.length + toDecrypt.length + toFetch.length;
    let done = 0;
    const tick = (n = 1) => onProgress?.((done += n), total);
    if (total > 0) onProgress?.(0, total);

    for (let i = 0; i < toFetch.length; i += BATCH) {
      const chunk = toFetch.slice(i, i + BATCH);
      const fetched = await api.entryBatch(chunk);
      for (const entry of fetched) {
        toDecrypt.push(entry);
        await cacheEntry(this.username, entry);
      }
      tick(chunk.length);
    }

    for (const entry of toDecrypt) {
      const { markdown } = await decryptEntry(this.dataKey, entry.date, entry.ciphertext);
      this.decrypted.set(entry.date, { date: entry.date, markdown, updatedAt: entry.updatedAt, version: entry.version });
      tick();
    }

    // Forget days deleted on another device.
    for (const date of [...this.decrypted.keys()]) if (!wanted.has(date)) this.decrypted.delete(date);
    if (index) for (const date of cached.keys()) if (!wanted.has(date)) await uncacheEntry(this.username, date);

    const result = new Map<string, ArchivedEntry>(this.decrypted);
    for (const [date, markdown] of drafts) {
      if (markdown.trim() === "") result.delete(date);
      else result.set(date, { date, markdown, updatedAt: Date.now() });
    }

    const entries = [...result.values()]
      .map(({ date, markdown, updatedAt }) => ({ date, markdown, updatedAt }))
      .sort((a, b) => comparePages(b.date, a.date));
    return { entries, offline: index === null };
  }
}
