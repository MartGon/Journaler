// @vitest-environment happy-dom
import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { journalExtensions } from "./EntryEditor";
import { renderEntriesHtml } from "./PrintView";
import { searchKey } from "./SearchHighlight";
import { parseQuery } from "../lib/search";

describe("printing and highlighting", () => {
  it("renders entries to HTML with the editor's schema", () => {
    const [day] = renderEntriesHtml([
      { date: "2026-12-14", markdown: "# Title\n\nSome **bold** text.\n\n![](journal-image:0b6d3c1e-7a0e-4f3e-9d43-1a2b3c4d5e6f?w=4&h=3)" },
    ]);
    expect(day!.html).toContain("<h1>Title</h1>");
    expect(day!.html).toContain("<strong>bold</strong>");
    // The reference isn't a src the browser would try to load.
    expect(day!.html).toContain('data-journal-src="journal-image:0b6d3c1e-7a0e-4f3e-9d43-1a2b3c4d5e6f?w=4&amp;h=3"');
    expect(day!.html).not.toMatch(/\ssrc=/);
  });

  it("reads image references back from both attributes", () => {
    const editor = new Editor({ extensions: journalExtensions(null), content: "" });
    const id = "0b6d3c1e-7a0e-4f3e-9d43-1a2b3c4d5e6f";
    editor.commands.setContent(`<img data-journal-src="journal-image:${id}"><img src="journal-image:${id}?w=4&amp;h=3"><img src="https://example.com/x.png">`);
    expect(editor.getMarkdown().match(/!\[[^\]]*\]\([^)]+\)/g)).toEqual([`![](journal-image:${id})`, `![](journal-image:${id}?w=4&h=3)`]);
    editor.destroy();
  });

  it("highlights search terms in the editor, ignoring accents", () => {
    const editor = new Editor({ extensions: journalExtensions(null), content: "Un café **très** bon. Cafe!", contentType: "markdown" });
    editor.commands.setSearchTerms(parseQuery("cafe tres"));
    const found = searchKey
      .getState(editor.state)!
      .decorations.find()
      .map((d) => editor.state.doc.textBetween(d.from, d.to));
    expect(found).toEqual(["café", "très", "Cafe"]);
    editor.commands.setSearchTerms([]);
    expect(searchKey.getState(editor.state)!.decorations.find()).toEqual([]);
    editor.destroy();
  });
});
