import { strFromU8, unzipSync } from "fflate";
import { IMAGE_SCHEME } from "../images";
import type { SourceDocument } from "./parse";

/*
 * Reads an OpenDocument text file (.odt, from LibreOffice or Google Docs) into HTML.
 *
 * An .odt is a zip: content.xml has the text, styles.xml the named styles, Pictures/
 * the images. Only what the journal supports is read: headings, bold, italic,
 * strikethrough, lists, links, images and line breaks. Unknown elements contribute their text.
 */

interface Style {
  parent: string | null;
  displayName: string;
  outlineLevel: number | null;
  bold: boolean | null;
  italic: boolean | null;
  struck: boolean | null;
}

const PLAIN: Marks = { bold: false, italic: false, struck: false };

interface Marks {
  bold: boolean;
  italic: boolean;
  struck: boolean;
}

/** Elements whose text isn't part of the document's flow. */
const SKIP = new Set([
  "text:tracked-changes", // deleted text
  "office:annotation", // comments
  "office:forms",
  "text:sequence-decls",
  "text:table-of-content", // repeats every heading, dates included
  "text:alphabetical-index",
  "text:note-citation",
  "text:number", // cached list and heading numbers
  "text:ruby-text",
  "svg:title",
  "svg:desc",
]);

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
};

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function readOdt(bytes: ArrayBuffer): SourceDocument {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(bytes));
  } catch {
    throw new Error("This file isn't a valid .odt document.");
  }
  const manifest = files["META-INF/manifest.xml"];
  if (files["encrypted-package"] || (manifest && strFromU8(manifest).includes("encryption-data"))) {
    throw new Error("This document is protected with a password. Save a copy without one and import that.");
  }
  const content = files["content.xml"] && parseXml(files["content.xml"]);
  const body = content && content.getElementsByTagName("office:text")[0];
  if (!body) throw new Error("This file isn't a valid .odt document.");

  const reader = new OdtReader(files, [files["styles.xml"] && parseXml(files["styles.xml"]), content].filter((d) => !!d));
  const html = reader.blocks(body);
  const missing = reader.missingImages;
  return {
    html,
    images: reader.images,
    warnings: missing
      ? [`${missing === 1 ? "1 linked image" : `${missing} linked images`} (not embedded in the file) ${missing === 1 ? "was" : "were"} left out.`]
      : [],
  };
}

const parseXml = (bytes: Uint8Array) => new DOMParser().parseFromString(strFromU8(bytes), "application/xml");

class OdtReader {
  readonly images = new Map<string, Blob>();
  missingImages = 0;
  /** "family:name" -> style. */
  private styles = new Map<string, Style>();
  /** List style name -> levels that are numbered. */
  private numbered = new Map<string, Set<number>>();
  /** Path in the zip -> placeholder id, so an image used twice is stored once. */
  private imageIds = new Map<string, string>();

  constructor(
    private files: Record<string, Uint8Array>,
    documents: Document[],
  ) {
    for (const doc of documents) this.readStyles(doc);
  }

  private readStyles(doc: Document) {
    for (const el of [...doc.getElementsByTagName("style:style")]) {
      const name = el.getAttribute("style:name");
      const text = [...el.children].find((c) => c.tagName === "style:text-properties");
      const weight = text?.getAttribute("fo:font-weight");
      const slant = text?.getAttribute("fo:font-style");
      const line = text?.getAttribute("style:text-line-through-style");
      this.styles.set(`${el.getAttribute("style:family")}:${name}`, {
        parent: el.getAttribute("style:parent-style-name"),
        displayName: el.getAttribute("style:display-name") ?? (name ?? "").replace(/_20_/g, " "),
        outlineLevel: Number(el.getAttribute("style:default-outline-level")) || null,
        bold: weight ? weight === "bold" || Number(weight) >= 600 : null,
        italic: slant ? slant !== "normal" : null,
        struck: line ? line !== "none" : null,
      });
    }
    for (const el of [...doc.getElementsByTagName("text:list-style")]) {
      const levels = [...el.children]
        .filter((c) => c.tagName === "text:list-level-style-number" && c.getAttribute("style:num-format"))
        .map((c) => Number(c.getAttribute("text:level")));
      this.numbered.set(el.getAttribute("style:name") ?? "", new Set(levels));
    }
  }

  /** A style followed by its ancestors. */
  private chain(family: string, name: string | null): Style[] {
    const result: Style[] = [];
    for (let style = this.styles.get(`${family}:${name}`); style && !result.includes(style); style = this.styles.get(`${family}:${style.parent}`)) {
      result.push(style);
    }
    return result;
  }

  private marks(family: string, name: string | null, inherited: Marks): Marks {
    const chain = this.chain(family, name);
    return {
      bold: chain.find((s) => s.bold !== null)?.bold ?? inherited.bold,
      italic: chain.find((s) => s.italic !== null)?.italic ?? inherited.italic,
      struck: chain.find((s) => s.struck !== null)?.struck ?? inherited.struck,
    };
  }

  /** Headings are `text:h`, or paragraphs whose style descends from a heading style. */
  private headingLevel(el: Element): number | null {
    if (el.tagName === "text:h") return Math.min(Number(el.getAttribute("text:outline-level")) || 1, 6);
    for (const { displayName, outlineLevel } of this.chain("paragraph", el.getAttribute("text:style-name"))) {
      const level = outlineLevel ?? Number(displayName.match(/^Heading (\d+)$/i)?.[1]);
      if (level) return Math.min(level, 6);
      if (/^title$/i.test(displayName)) return 1;
      if (/^subtitle$/i.test(displayName)) return 2;
    }
    return null;
  }

  blocks(parent: Element): string {
    return [...parent.children].map((el) => this.block(el)).join("");
  }

  private block(el: Element): string {
    if (SKIP.has(el.tagName)) return "";
    switch (el.tagName) {
      case "text:p":
      case "text:h": {
        const level = this.headingLevel(el);
        // A heading's own style is usually bold; that's its look, not emphasis.
        const html = this.inline(el, level ? PLAIN : this.marks("paragraph", el.getAttribute("text:style-name"), PLAIN));
        if (!html.trim()) return "";
        const tag = level ? `h${level}` : "p";
        return `<${tag}>${html}</${tag}>`;
      }
      case "text:list":
        return this.list(el, 1, null);
      case "table:table":
        return `<table>${this.rows(el)}</table>`;
      case "draw:frame": {
        const html = this.inline(el, PLAIN);
        return html.trim() ? `<p>${html}</p>` : "";
      }
      default:
        return this.blocks(el); // sections, indexes and other wrappers
    }
  }

  private rows(table: Element): string {
    return [...table.getElementsByTagName("table:table-row")]
      .map((row) => {
        const cells = [...row.children].filter((c) => c.tagName === "table:table-cell");
        return `<tr>${cells.map((c) => `<td>${this.blocks(c)}</td>`).join("")}</tr>`;
      })
      .join("");
  }

  private list(el: Element, level: number, inheritedStyle: string | null): string {
    // LibreOffice wraps numbered headings in lists; those are headings, not items.
    if (this.hasHeading(el)) return [...el.children].map((item) => this.blocks(item)).join("");

    const style = el.getAttribute("text:style-name") ?? inheritedStyle;
    const items: string[] = [];
    for (const item of [...el.children]) {
      if (item.tagName !== "text:list-item" && item.tagName !== "text:list-header") continue;
      let own = "";
      for (const child of [...item.children]) {
        if (child.tagName !== "text:list") own += this.block(child);
        else {
          const nested = this.list(child, level + 1, style);
          // Deeper levels often sit in an item of their own; attach them to the item above.
          if (own || items.length === 0) own += nested;
          else items[items.length - 1] += nested;
        }
      }
      if (own) items.push(own);
    }
    if (items.length === 0) return "";
    // Nothing at this level but a deeper list: use that list itself.
    if (items.length === 1 && /^<[ou]l>/.test(items[0]!)) return items[0]!;
    const tag = this.numbered.get(style ?? "")?.has(level) ? "ol" : "ul";
    return `<${tag}>${items.map((html) => `<li>${html}</li>`).join("")}</${tag}>`;
  }

  private hasHeading(list: Element): boolean {
    return (
      list.getElementsByTagName("text:h").length > 0 ||
      [...list.getElementsByTagName("text:p")].some((p) => this.headingLevel(p) !== null)
    );
  }

  private inline(parent: Element, marks: Marks): string {
    let html = "";
    for (const node of [...parent.childNodes]) {
      if (node.nodeType === 3 || node.nodeType === 4) html += this.text(node.textContent ?? "", marks);
      else if (node.nodeType === 1) html += this.inlineElement(node as Element, marks);
    }
    return html;
  }

  private inlineElement(el: Element, marks: Marks): string {
    if (SKIP.has(el.tagName)) return "";
    switch (el.tagName) {
      case "text:span":
        return this.inline(el, this.marks("text", el.getAttribute("text:style-name"), marks));
      case "text:s":
      case "text:tab":
        return " ";
      case "text:line-break":
        return "<br>";
      case "text:a": {
        const href = el.getAttribute("xlink:href") ?? "";
        const html = this.inline(el, marks);
        return /^(https?|mailto):/i.test(href) && html ? `<a href="${escape(href)}">${html}</a>` : html;
      }
      case "text:note": {
        // Footnotes have no equivalent in the journal; keep the text where it's cited.
        const body = [...el.children].find((c) => c.tagName === "text:note-body");
        const note = body ? this.inlineBlocks(body, marks) : "";
        return note ? ` (${note})` : "";
      }
      case "draw:frame": {
        const image = [...el.children].find((c) => c.tagName === "draw:image");
        return image ? this.image(image) : this.inline(el, marks);
      }
      case "draw:text-box":
        return this.inlineBlocks(el, marks); // e.g. an image with its caption
      default:
        return this.inline(el, marks);
    }
  }

  /** Paragraphs inside an inline element, one per line. */
  private inlineBlocks(parent: Element, marks: Marks): string {
    return [...parent.children]
      .map((el) => this.inline(el, marks).trim())
      .filter(Boolean)
      .join("<br>");
  }

  private text(text: string, { bold, italic, struck }: Marks): string {
    let html = escape(text);
    if (!text.trim()) return html;
    if (struck) html = `<s>${html}</s>`;
    if (italic) html = `<em>${html}</em>`;
    if (bold) html = `<strong>${html}</strong>`;
    return html;
  }

  private image(el: Element): string {
    const path = (el.getAttribute("xlink:href") ?? "").replace(/^\.\//, "");
    const data = this.files[path];
    if (!data) {
      this.missingImages++;
      return "";
    }
    let id = this.imageIds.get(path);
    if (!id) {
      id = crypto.randomUUID();
      this.imageIds.set(path, id);
      const type =
        el.getAttribute("draw:mime-type") ?? el.getAttribute("loext:mime-type") ?? IMAGE_TYPES[path.split(".").pop()!.toLowerCase()] ?? "";
      this.images.set(id, new Blob([data as Uint8Array<ArrayBuffer>], { type }));
    }
    return `<img src="${IMAGE_SCHEME}${id}">`;
  }
}
