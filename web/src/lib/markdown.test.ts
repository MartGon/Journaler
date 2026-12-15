// @vitest-environment happy-dom
import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { journalExtensions } from "../components/EntryEditor";
import { imageSrc, parseImageSrc } from "./images";

const roundTrip = (markdown: string) => {
  const editor = new Editor({ extensions: journalExtensions(null), content: markdown, contentType: "markdown" });
  const out = editor.getMarkdown();
  editor.destroy();
  return out;
};

describe("entry markdown", () => {
  it("round-trips headings, emphasis, lists and images", () => {
    const src = imageSrc({ id: "0b6d3c1e-7a0e-4f3e-9d43-1a2b3c4d5e6f", width: 1600, height: 1200 });
    const markdown = [
      "# Morning",
      "A **bold** and *italic* day.",
      `![](${src})`,
      "## Later",
      "- one\n- two",
      "1. first\n2. second",
      "> a quote",
    ].join("\n\n");
    const once = roundTrip(markdown);
    expect(once).toContain(`![](${src})`);
    expect(once).toContain("**bold**");
    expect(once).toContain("*italic*");
    expect(once).toContain("## Later");
    // Stable: saving an unchanged entry produces identical Markdown.
    expect(roundTrip(once)).toBe(once);
  });
});

describe("image references", () => {
  it("encodes and parses ids with dimensions", () => {
    const ref = { id: "0b6d3c1e-7a0e-4f3e-9d43-1a2b3c4d5e6f", width: 800, height: 600 };
    expect(parseImageSrc(imageSrc(ref))).toEqual(ref);
    expect(parseImageSrc("journal-image:0b6d3c1e-7a0e-4f3e-9d43-1a2b3c4d5e6f")).toEqual({ id: ref.id, width: undefined, height: undefined });
    expect(parseImageSrc("https://example.com/cat.png")).toBeNull();
    expect(parseImageSrc("journal-image:../../etc/passwd")).toBeNull();
  });
});
