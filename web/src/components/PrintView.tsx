import { Editor } from "@tiptap/core";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ExportEntry } from "../lib/exporter";
import { parseImageSrc, type ImageStore } from "../lib/images";
import { comparePages, pageTitle } from "../lib/pages";
import { journalExtensions } from "./EntryEditor";
import { SRC_ATTRIBUTE } from "./JournalImage";

/**
 * Renders entries to HTML with the editor's own schema, so the printout matches what
 * the editor shows. One headless editor is reused for every day.
 */
export function renderEntriesHtml(entries: ExportEntry[]): { date: string; html: string }[] {
  const editor = new Editor({ extensions: journalExtensions(null), content: "", contentType: "markdown" });
  try {
    return entries.map((entry) => {
      editor.commands.setContent(entry.markdown, { contentType: "markdown" });
      return { date: entry.date, html: editor.getHTML() };
    });
  } finally {
    editor.destroy();
  }
}

interface Props {
  entries: ExportEntry[];
  imageStore: ImageStore;
  onProgress: (message: string) => void;
  onDone: (error?: string) => void;
}

/**
 * A print-only copy of the selected days. The browser's print dialog does the PDF
 * ("Save as PDF"): no PDF library, and text stays selectable and searchable.
 */
export function PrintView({ entries, imageStore, onProgress, onDone }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [pages] = useState(() => renderEntriesHtml([...entries].sort((a, b) => comparePages(a.date, b.date))));

  useEffect(() => {
    let live = true;
    const finish = () => {
      window.removeEventListener("afterprint", finish);
      if (live) onDone();
    };
    (async () => {
      const images = [...(root.current?.querySelectorAll<HTMLImageElement>("img") ?? [])];
      let loaded = 0;
      for (const img of images) {
        // Keep the original reference: in development effects run twice over the same DOM.
        img.dataset.ref ??= img.getAttribute(SRC_ATTRIBUTE) ?? "";
        const ref = parseImageSrc(img.dataset.ref);
        if (!ref) {
          img.remove();
          continue;
        }
        onProgress(`Preparing images (${++loaded} of ${images.length})…`);
        if (ref.width && ref.height) {
          img.width = ref.width;
          img.height = ref.height;
        }
        try {
          img.src = await imageStore.url(ref.id);
          await img.decode();
        } catch {
          img.replaceWith(Object.assign(document.createElement("p"), { className: "muted", textContent: "[Image unavailable]" }));
        }
        if (!live) return;
      }
      window.addEventListener("afterprint", finish);
      onProgress("Opening the print dialog…");
      window.print();
    })().catch((error: unknown) => live && onDone(error instanceof Error ? error.message : String(error)));
    return () => {
      live = false;
      window.removeEventListener("afterprint", finish);
    };
  }, []);

  return createPortal(
    <div className="print-root" ref={root}>
      {pages.map(({ date, html }) => (
        <section key={date} className="print-day">
          <header className="page-head">
            <h1 className="page-date">{pageTitle(date)}</h1>
          </header>
          {/* HTML produced by the editor's schema serializer from our own entries. */}
          <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />
        </section>
      ))}
    </div>,
    document.body,
  );
}
