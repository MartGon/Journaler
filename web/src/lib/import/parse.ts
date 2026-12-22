import { Editor } from "@tiptap/core";
import { journalExtensions } from "../../components/EntryEditor";
import { IMAGE_SCHEME } from "../images";
import { comparePages } from "../pages";
import { goalList, isGroupLabel, mentionsPeriod, parseGoalHeading, resolveGoalPage } from "./goals";
import { parseDateLine, parsePeriodHeading, type DateOrder } from "./dates";

/*
 * Turns an exported document into journal days, entirely in the browser:
 *
 *   1. The file becomes HTML. Word files (Google Docs: File → Download → .docx) go
 *      through mammoth; OpenDocument files (.odt) through ./odt; Markdown goes through the editor's own parser; plain text
 *      becomes paragraphs. Embedded images are set aside as blobs, referenced by a
 *      placeholder `journal-image:<id>` until they're encrypted and uploaded.
 *   2. The HTML is split wherever a heading or short paragraph is a date. Headings that
 *      only group days ("September 2026") are dropped; their year applies to the dates below.
 *      A document of goals is split at weeks, months and years instead, and its lists
 *      become checkboxes (see ./goals).
 *   3. Each day's HTML is normalised through the editor schema into Markdown, so only
 *      what the journal supports (headings, emphasis, lists, quotes, links, images)
 *      survives.
 */

export interface SourceDocument {
  html: string;
  /** Placeholder id -> image bytes. */
  images: Map<string, Blob>;
  /** Things that couldn't be brought over, for the preview. */
  warnings: string[];
}

export interface SplitOptions {
  mode: "dates" | "goals" | "single";
  /** For mode "single". */
  date: string;
  /** Year for dates written without one. */
  fallbackYear: number;
  order: DateOrder;
}

export interface ImportedDay {
  /** The page to write: a day, or a week, month or year of goals. */
  date: string;
  markdown: string;
  words: number;
  /** Placeholder image ids used by this day. */
  images: string[];
}

export interface SplitResult {
  days: ImportedDay[];
  /** Words before the first date or between a month heading and its first date: they belong to no day. */
  unassignedWords: number;
  /** Headings in a goals document that mention a date but don't start a page. */
  unrecognised: string[];
}

export const SUPPORTED = ".docx,.odt,.md,.markdown,.txt";

export async function readDocument(file: File): Promise<SourceDocument> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".docx")) return readDocx(await file.arrayBuffer());
  if (name.endsWith(".odt")) return (await import("./odt")).readOdt(await file.arrayBuffer());
  if (name.endsWith(".md") || name.endsWith(".markdown")) return readMarkdown(await file.text());
  if (name.endsWith(".txt")) return readText(await file.text());
  throw new Error("Choose a Word (.docx), OpenDocument (.odt), Markdown (.md) or text (.txt) file. In Google Docs: File → Download → Microsoft Word (.docx).");
}

export async function readDocx(bytes: ArrayBuffer): Promise<SourceDocument> {
  const mammoth = (await import("mammoth")).default;
  const images = new Map<string, Blob>();
  const result = await mammoth.convertToHtml(
    // The browser build reads `arrayBuffer`, the Node one (tests) `buffer`.
    { arrayBuffer: bytes, buffer: bytes } as unknown as { arrayBuffer: ArrayBuffer },
    {
      styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h2:fresh"],
      convertImage: mammoth.images.imgElement(async (image) => {
        const id = crypto.randomUUID();
        images.set(id, new Blob([await image.readAsArrayBuffer()], { type: image.contentType }));
        return { src: `${IMAGE_SCHEME}${id}` };
      }),
    },
  );
  const unsupported = result.messages.filter((m) => m.type === "error").length;
  return { html: result.value, images, warnings: unsupported ? [`${unsupported} parts of the document couldn't be read.`] : [] };
}

export function readMarkdown(markdown: string): SourceDocument {
  const images = new Map<string, Blob>();
  let external = 0;
  const keep = (dataUri: string) => {
    const blob = dataUriToBlob(dataUri);
    if (!blob) return null;
    const id = crypto.randomUUID();
    images.set(id, blob);
    return `${IMAGE_SCHEME}${id}`;
  };

  // Google Docs' Markdown export puts images in reference definitions at the end:
  //   ![][image1]   …   [image1]: <data:image/png;base64,…>
  const references = new Map<string, string>();
  let text = markdown.replace(/^[ \t]*\[([^\]]+)\]:[ \t]*<?(data:image\/[^>\s]+)>?[ \t]*$/gm, (_all, label: string, uri: string) => {
    references.set(label.toLowerCase(), uri);
    return "";
  });
  text = text.replace(/!\[([^\]]*)\]\[([^\]]*)\]/g, (all, alt: string, label: string) => {
    const uri = references.get((label || alt).toLowerCase());
    const src = uri && keep(uri);
    return src ? `![](${src})` : all;
  });
  text = text.replace(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g, (all, _alt: string, url: string) => {
    if (url.startsWith(IMAGE_SCHEME)) return all;
    if (url.startsWith("data:image/")) {
      const src = keep(url);
      if (src) return `![](${src})`;
    }
    external++;
    return "";
  });

  const editor = headless();
  try {
    editor.commands.setContent(text, { contentType: "markdown" });
    const warnings = external
      ? [`${external === 1 ? "1 linked image" : `${external} linked images`} (not embedded in the file) ${external === 1 ? "was" : "were"} left out.`]
      : [];
    return { html: editor.getHTML(), images, warnings };
  } finally {
    editor.destroy();
  }
}

export function readText(text: string): SourceDocument {
  const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${escape(line)}</p>`)
    .join("");
  return { html, images: new Map(), warnings: [] };
}

function dataUriToBlob(uri: string): Blob | null {
  const match = uri.match(/^data:(image\/[\w.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  try {
    const binary = atob(match[2]!.replace(/\s/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: match[1] });
  } catch {
    return null;
  }
}

const headless = () => new Editor({ extensions: journalExtensions(null), content: "" });

const BLOCKS = new Set(["H1", "H2", "H3", "H4", "H5", "H6", "P"]);
const countWords = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const IMAGE_ID = new RegExp(`${IMAGE_SCHEME}([0-9a-f-]{36})`, "g");

export function splitDays(source: SourceDocument, options: SplitOptions): SplitResult {
  const body = new DOMParser().parseFromString(`<body>${source.html}</body>`, "text/html").body;
  const chunks = new Map<string, string[]>();
  const add = (date: string, html: string) => {
    if (!chunks.has(date)) chunks.set(date, []);
    chunks.get(date)!.push(html);
  };

  let current: string | null = options.mode === "single" ? options.date : null;
  let unassignedWords = 0;
  let fallbackYear = options.fallbackYear;
  const unrecognised: string[] = [];
  for (const element of [...body.children]) {
    if (options.mode === "dates" && BLOCKS.has(element.tagName)) {
      const line = parseDateLine(element.textContent ?? "", { fallbackYear, order: options.order });
      if (line) {
        current = line.date;
        if (!chunks.has(current)) chunks.set(current, []);
        if (line.rest) add(current, `<h2>${escapeHtml(line.rest)}</h2>`);
        continue;
      }
      const period = element.tagName === "P" ? null : parsePeriodHeading(element.textContent ?? "");
      if (period) {
        fallbackYear = period.year ?? fallbackYear;
        current = null;
        continue;
      }
    }
    if (options.mode === "goals" && BLOCKS.has(element.tagName)) {
      const text = element.textContent ?? "";
      const page = goalPage(element, options, current);
      if (page) {
        current = page.page;
        if (page.rest) add(current, `<h2>${escapeHtml(page.rest)}</h2>`);
        continue;
      }
      if (element.tagName !== "P" && mentionsPeriod(text)) unrecognised.push(text.trim());
    }
    if (current && options.mode === "goals") add(current, goalHtml(element));
    else if (current) add(current, element.outerHTML);
    else unassignedWords += countWords(element.textContent ?? "");
  }

  const editor = headless();
  try {
    const days: ImportedDay[] = [];
    for (const [date, parts] of chunks) {
      editor.commands.setContent(parts.join(""));
      const markdown = editor.getMarkdown().trim();
      if (!markdown) continue;
      days.push({
        date,
        markdown,
        words: countWords(editor.getText()),
        images: [...new Set([...markdown.matchAll(IMAGE_ID)].map((m) => m[1]!))],
      });
    }
    days.sort((a, b) => comparePages(a.date, b.date));
    return { days, unassignedWords, unrecognised };
  } finally {
    editor.destroy();
  }
}

/** The goal page an element starts, if it's a heading for a week, month or year. */
function goalPage(element: Element, { order, fallbackYear }: Pick<SplitOptions, "order" | "fallbackYear">, previous: string | null) {
  const heading = parseGoalHeading(element.textContent ?? "", order);
  // A line that only says "April" is more likely a note, unless it's styled as a heading.
  if (!heading || (element.tagName === "P" && !heading.explicit)) return null;
  const page = resolveGoalPage(heading, previous, fallbackYear);
  return page && { page, rest: heading.rest };
}

function goalHtml(element: Element): string {
  if (element.tagName === "UL" || element.tagName === "OL") return goalList(element);
  return isGroupLabel(element) ? `<h2>${escapeHtml(element.textContent!.trim())}</h2>` : element.outerHTML;
}

/** Whether a document reads as goals per week, month or year rather than as a journal. */
export function looksLikeGoals(source: SourceDocument, options: Pick<SplitOptions, "order" | "fallbackYear">): boolean {
  const body = new DOMParser().parseFromString(`<body>${source.html}</body>`, "text/html").body;
  let goals = 0;
  let days = 0;
  for (const element of [...body.children].filter((el) => BLOCKS.has(el.tagName))) {
    const text = element.textContent ?? "";
    // Month and year headings also group the days of a journal, so only clear ones count.
    if (parseGoalHeading(text, options.order)?.explicit && goalPage(element, options, null)) goals++;
    else if (parseDateLine(text, options)) days++;
  }
  return goals > days;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
