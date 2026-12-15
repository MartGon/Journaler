import { api, type StoredImage } from "./api";
import type { Archive } from "./archive";
import { decryptEntry } from "./crypto";
import { IMAGE_SCHEME } from "./images";

/*
 * Finding images no entry uses any more. The server can't read entries, so the browser
 * decrypts every day (plus unsent drafts, through the archive) and every revision in the
 * history, and collects the images they reference. Anything else that is older than a
 * week is unused: images removed from an entry before a revision captured them, and
 * uploads abandoned before saving. The week protects drafts not yet sent from another
 * device; the server separately refuses to delete anything under a day old.
 *
 * Any failure aborts the scan: deleting is only safe when everything was read.
 */

/**
 * Every image id mentioned anywhere in the text, however it's written. Deliberately
 * broader than the Markdown image syntax: when in doubt, an image counts as used.
 */
const MENTION = new RegExp(`${IMAGE_SCHEME}([0-9a-f-]{36})`, "g");
export const mentionedImages = (markdown: string) => [...markdown.matchAll(MENTION)].map((m) => m[1]!);

export const KEEP_RECENT_MS = 7 * 24 * 60 * 60 * 1000;
const BATCH = 200;

export interface UnusedImages {
  unused: StoredImage[];
  /** Unused, but uploaded within the last week: kept for now. */
  recent: number;
  total: { count: number; bytes: number };
}

export async function findUnusedImages(dataKey: CryptoKey, archive: Archive, onProgress?: (message: string) => void, now = Date.now()): Promise<UnusedImages> {
  const images = await api.listImages();
  const used = new Set<string>();

  onProgress?.("Reading your entries…");
  const snapshot = await archive.refresh();
  if (snapshot.offline) throw new Error("Finding unused images needs a connection to the server.");
  for (const entry of snapshot.entries) for (const id of mentionedImages(entry.markdown)) used.add(id);

  const revisions = await api.allRevisions();
  for (let i = 0; i < revisions.length; i += BATCH) {
    onProgress?.(`Reading history… ${Math.round((i / revisions.length) * 100)}%`);
    for (const revision of await api.revisionBatch(revisions.slice(i, i + BATCH).map((r) => r.id))) {
      const { markdown } = await decryptEntry(dataKey, revision.date, revision.ciphertext);
      for (const id of mentionedImages(markdown)) used.add(id);
    }
  }

  const candidates = images.filter((image) => !used.has(image.id));
  const unused = candidates.filter((image) => now - image.createdAt > KEEP_RECENT_MS);
  return {
    unused,
    recent: candidates.length - unused.length,
    total: { count: images.length, bytes: images.reduce((n, i) => n + i.size, 0) },
  };
}

/** Deletes the given images; returns how many were removed and the space freed. */
export async function deleteImages(images: StoredImage[]): Promise<{ deleted: number; bytes: number }> {
  let deleted = 0;
  let bytes = 0;
  for (let i = 0; i < images.length; i += 1000) {
    const result = await api.deleteImages(images.slice(i, i + 1000).map((image) => image.id));
    deleted += result.deleted;
    bytes += result.bytes;
  }
  return { deleted, bytes };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
