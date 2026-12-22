import { strToU8, zipSync, type Zippable } from "fflate";
import { api } from "./api";
import { decryptImage } from "./crypto";
import { IMAGE_SCHEME, parseImageSrc } from "./images";
import { comparePages, isGoalPage, pageKind } from "./pages";

/*
 * Export to plain Markdown: one file per day (`2026/2026-12-14.md`) with the date in
 * YAML front matter, goal pages in `goals/` (`goals/2026-W51.md`), and images decrypted next to them so the files open in any
 * Markdown editor. The export is decrypted: it's the readable copy of your journal.
 */

export interface ExportEntry {
  date: string;
  markdown: string;
}

export type ImageLoader = (id: string) => Promise<{ mime: string; bytes: Uint8Array }>;

export interface MarkdownExport {
  blob: Blob;
  filename: string;
  /** Images that couldn't be downloaded; their references are left as they were. */
  failedImages: number;
}

const IMAGE_REF = /!\[([^\]]*)\]\((journal-image:[^)\s]+)\)/g;
const EXTENSIONS: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif" };

export const imageIds = (markdown: string) =>
  [...new Set([...markdown.matchAll(IMAGE_REF)].map((m) => parseImageSrc(m[2])?.id).filter((id): id is string => !!id))];

export function serverImageLoader(dataKey: CryptoKey): ImageLoader {
  return async (id) => decryptImage(dataKey, id, await api.fetchImage(id));
}

export async function exportMarkdown(
  entries: ExportEntry[],
  name: string,
  options: { images: ImageLoader | null; onProgress?: (done: number, total: number) => void },
): Promise<MarkdownExport> {
  const ordered = [...entries].sort((a, b) => comparePages(a.date, b.date));
  const ids = options.images ? [...new Set(ordered.flatMap((e) => imageIds(e.markdown)))] : [];
  const files: Zippable = {};
  const saved = new Map<string, string>(); // image id -> path inside the archive
  let failedImages = 0;
  let done = 0;
  options.onProgress?.(0, ids.length);

  for (const id of ids) {
    try {
      const { mime, bytes } = await options.images!(id);
      const path = `images/${id}.${EXTENSIONS[mime] ?? "bin"}`;
      files[path] = [bytes, { level: 0 }]; // already compressed
      saved.set(id, path);
    } catch {
      failedImages++;
    }
    options.onProgress?.(++done, ids.length);
  }

  const document = (entry: ExportEntry, imagePrefix: string) => {
    const body = entry.markdown.replace(IMAGE_REF, (whole, alt: string, src: string) => {
      const path = saved.get(parseImageSrc(src)?.id ?? "");
      return path ? `![${alt}](${imagePrefix}${path})` : whole;
    });
    return `---\n${isGoalPage(entry.date) ? pageKind(entry.date) : "date"}: ${entry.date}\n---\n\n${body.trim()}\n`;
  };

  // A single day without images needs no archive.
  if (ordered.length === 1 && saved.size === 0) {
    const entry = ordered[0]!;
    return { blob: new Blob([document(entry, "")], { type: "text/markdown;charset=utf-8" }), filename: `${name}.md`, failedImages };
  }

  for (const entry of ordered) files[`${isGoalPage(entry.date) ? "goals" : entry.date.slice(0, 4)}/${entry.date}.md`] = strToU8(document(entry, "../"));
  const zip = zipSync({ [name]: files }, { level: 6 });
  return { blob: new Blob([zip], { type: "application/zip" }), filename: `${name}.zip`, failedImages };
}

/** Offers a file to the user as a download. */
export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const isJournalImage = (src: string | null) => !!src?.startsWith(IMAGE_SCHEME);
