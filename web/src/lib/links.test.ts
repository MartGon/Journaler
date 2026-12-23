// @vitest-environment happy-dom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { journalExtensions } from "../components/EntryEditor";
import { applyLink, linkAt, linksItself, linkTarget, normalizeAddress, openableHref, removeLink } from "./links";

let editor: Editor | undefined;
afterEach(() => editor?.destroy());
const open = (markdown: string) => (editor = new Editor({ element: document.body.appendChild(document.createElement("div")), extensions: journalExtensions(null, null, ""), content: markdown, contentType: "markdown" }));
const reopened = (e: Editor) => {
  const markdown = e.getMarkdown();
  e.destroy();
  return open(markdown).getHTML();
};

describe("addresses", () => {
  it("completes what people type", () => {
    expect(normalizeAddress(" example.com/a?b=c ")).toBe("https://example.com/a?b=c");
    expect(normalizeAddress("http://example.com")).toBe("http://example.com");
    expect(normalizeAddress("example.com:8080")).toBe("https://example.com:8080");
    expect(normalizeAddress("me@example.com")).toBe("mailto:me@example.com");
    expect(normalizeAddress("https://en.wikipedia.org/wiki/Mercury_(planet)")).toBe("https://en.wikipedia.org/wiki/Mercury_%28planet%29");
  });

  it("refuses what can't or shouldn't be opened", () => {
    for (const bad of ["", "hello", "two words.com", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,x"]) expect(normalizeAddress(bad), bad).toBeNull();
    expect(openableHref("javascript:alert(1)")).toBeNull();
    expect(openableHref("/relative")).toBeNull();
    expect(openableHref("https://example.com/")).toBe("https://example.com/");
  });
});

describe("links in the editor", () => {
  it("turns selected words into a link that survives saving, keeping bold", () => {
    const e = open("See **the lake** today");
    e.commands.setTextSelection({ from: 5, to: 13 });
    const target = linkTarget(e.state);
    expect(target).toMatchObject({ href: null, text: "the lake", plain: true });
    applyLink(e, target, "https://example.com/lake", "the lake");
    e.commands.insertContent("!");
    expect(e.getText()).toBe("See the lake! today");
    const html = reopened(e);
    expect(html).toContain('href="https://example.com/lake"');
    expect(html).toMatch(/<strong>the lake|<strong><a|<a[^>]*><strong>the lake/);
    expect(html).not.toMatch(/!<\/a>/);
  });

  it("adds a new link at the cursor, and changes its text and address", () => {
    const e = open("Before after");
    e.commands.setTextSelection(8);
    applyLink(e, linkTarget(e.state), "https://example.com", "here ");
    expect(e.getText()).toBe("Before here after");
    const link = linkAt(e.state, 9)!;
    expect(link).toMatchObject({ text: "here ", href: "https://example.com" });
    applyLink(e, link, "https://example.org", "there");
    expect(e.getMarkdown()).toContain("[there](https://example.org)");
    expect(e.getMarkdown()).not.toContain("example.com");
  });

  it("finds the whole link from the cursor, and removes only the link", () => {
    const e = open("A [good **book** here](https://example.com) to read");
    e.commands.setTextSelection(10);
    const link = linkTarget(e.state);
    expect(link).toMatchObject({ text: "good book here", href: "https://example.com" });
    removeLink(e, link);
    expect(e.getMarkdown().trim()).toBe("A good **book** here to read");
  });

  it("links a selection across paragraphs without touching its text", () => {
    const e = open("One\n\nTwo");
    e.commands.selectAll();
    const target = linkTarget(e.state);
    expect(target.plain).toBe(false);
    applyLink(e, target, "https://example.com", target.text);
    expect(e.getMarkdown().trim()).toBe("[One](https://example.com)\n\n[Two](https://example.com)");
  });

  it("knows which text is a link by itself, whatever is removed", () => {
    for (const text of ["https://example.com/x", "www.example.com", "me@example.com"]) {
      expect(linksItself(text), text).toBe(true);
      expect(open(text).getHTML(), text).toContain("<a ");
      editor!.destroy();
    }
    expect(linksItself("example.com")).toBe(false);
    expect(open("example.com").getHTML()).not.toContain("<a ");
  });
});
