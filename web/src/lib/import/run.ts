import { api } from "../api";
import { decryptEntry, encryptImage } from "../crypto";
import { IMAGE_SCHEME, imageSrc, processImage, type ImageRef } from "../images";
import type { Outbox } from "../outbox";
import { pageTitle } from "../pages";
import type { ImportedDay } from "./parse";

/*
 * Writes imported days into the journal. Images are resized, stripped of metadata,
 * encrypted and uploaded first (each one only once); then each day goes through the
 * outbox like any edit, so an interrupted import resumes from the local drafts.
 */

export type ExistingDays = "append" | "skip";

export interface ImportDeps {
  outbox: Outbox;
  /** Current text of a day (unsent draft first, then the server's copy). */
  existing: (date: string) => Promise<string>;
  /** Encrypts and uploads an image, resolving once it's stored on the server. */
  upload: (blob: Blob) => Promise<ImageRef>;
  onProgress?: (message: string) => void;
}

export interface ImportResult {
  imported: number;
  skipped: number;
  failedImages: number;
}

/** Separates imported text from what the day already had. */
export const SEPARATOR = "\n\n---\n\n";

export async function importDays(
  days: ImportedDay[],
  images: Map<string, Blob>,
  existingDays: ExistingDays,
  deps: ImportDeps,
): Promise<ImportResult> {
  const uploaded = new Map<string, string | null>(); // placeholder -> final src, null if it failed
  const totalImages = new Set(days.flatMap((d) => d.images)).size;
  const result: ImportResult = { imported: 0, skipped: 0, failedImages: 0 };

  for (const [index, day] of days.entries()) {
    deps.onProgress?.(`Importing ${pageTitle(day.date)} (${index + 1} of ${days.length})…`);
    const before = (await deps.existing(day.date)).trim();
    if (before && existingDays === "skip") {
      result.skipped++;
      continue;
    }

    for (const id of day.images) {
      if (uploaded.has(id)) continue;
      deps.onProgress?.(`Encrypting and uploading images (${uploaded.size + 1} of ${totalImages})…`);
      const blob = images.get(id);
      try {
        if (!blob) throw new Error("missing");
        uploaded.set(id, imageSrc(await deps.upload(blob)));
      } catch {
        uploaded.set(id, null);
        result.failedImages++;
      }
    }

    // Swap placeholders for the uploaded images; drop the ones that failed.
    const markdown = day.markdown
      .replace(new RegExp(String.raw`!\[[^\]]*\]\(${IMAGE_SCHEME}([0-9a-f-]{36})[^)]*\)`, "g"), (_all, id: string) => {
        const src = uploaded.get(id);
        return src ? `![](${src})` : "";
      })
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    await deps.outbox.write(day.date, before ? before + SEPARATOR + markdown : markdown);
    result.imported++;
  }
  return result;
}

/** The real dependencies: the server, this account's key and the open outbox. */
export function journalImportDeps(dataKey: CryptoKey, outbox: Outbox, onProgress?: (message: string) => void): ImportDeps {
  return {
    outbox,
    onProgress,
    existing: async (date) => {
      const draft = await outbox.draftMarkdown(date);
      if (draft !== null) return draft;
      const entry = await api.getEntry(date);
      outbox.setServerVersion(date, entry?.version ?? 0);
      return entry ? (await decryptEntry(dataKey, date, entry.ciphertext)).markdown : "";
    },
    upload: async (blob) => {
      const { blob: processed, width, height } = await processImage(blob);
      const id = crypto.randomUUID();
      await api.uploadImage(id, await encryptImage(dataKey, id, processed.type, new Uint8Array(await processed.arrayBuffer())));
      return { id, width, height };
    },
  };
}
