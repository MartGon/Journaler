import { describe, expect, it } from "vitest";
import { fold, parseQuery, plainText, searchEntries } from "./search";

const entries = [
  { date: "2026-12-14", markdown: "# Mañana\n\nFuimos al **mercado**. Il a fait *très* beau, an early start." },
  { date: "2026-12-10", markdown: "Café with Ana.\n\n- buy bread\n- call mum\n\n![](journal-image:0b6d3c1e-7a0e-4f3e-9d43-1a2b3c4d5e6f?w=10&h=10)" },
  { date: "2025-07-01", markdown: "L'été dernier: [a link](https://example.com) and the market in summer." },
];

describe("search", () => {
  it("folds accents and case, keeping a map back to the original", () => {
    const { folded, map } = fold("Été à Ñandú");
    expect(folded).toBe("ete a nandu");
    expect(map[4]).toBe(4);
    // Decomposed input (e + combining accent) folds the same way.
    expect(fold("éte").folded).toBe("ete");
  });

  it("parses words and quoted phrases", () => {
    expect(parseQuery('  Café  "early   start" ')).toEqual(["cafe", "early start"]);
    expect(parseQuery("mar mardi")).toEqual(["mardi"]);
    expect(parseQuery('""')).toEqual([]);
  });

  it("strips Markdown to readable text", () => {
    expect(plainText("a &lt;b&gt; &amp;lt;")).toBe("a <b> &lt;");
    expect(plainText("# Title\n\n- **bold** item\n\n![](journal-image:x)\n\n[text](https://x.y) 1. no")).toBe("Title\nbold item\ntext 1. no");
  });

  it("matches every term regardless of accents, newest first as given", () => {
    expect(searchEntries(entries, "manana").map((h) => h.date)).toEqual(["2026-12-14"]);
    expect(searchEntries(entries, "ete").map((h) => h.date)).toEqual(["2025-07-01"]);
    expect(searchEntries(entries, "cafe ana").map((h) => h.date)).toEqual(["2026-12-10"]);
    expect(searchEntries(entries, "cafe market")).toEqual([]);
    expect(searchEntries(entries, '"early start"').map((h) => h.date)).toEqual(["2026-12-14"]);
    expect(searchEntries(entries, '"start early"')).toEqual([]);
    expect(searchEntries(entries, "   ")).toEqual([]);
  });

  it("doesn't match Markdown syntax or image references", () => {
    expect(searchEntries(entries, "journal-image")).toEqual([]);
    expect(searchEntries(entries, "example.com")).toEqual([]);
    expect(searchEntries(entries, "link").map((h) => h.date)).toEqual(["2025-07-01"]);
  });

  it("builds snippets with highlights on the original text", () => {
    const [hit] = searchEntries(entries, "tres mercado");
    expect(hit!.count).toBe(2);
    const marked = hit!.highlights.map(([s, e]) => hit!.snippet.slice(s, e));
    expect(marked).toEqual(["mercado", "très"]);
    expect(hit!.snippet).toContain("Mañana · Fuimos");

    const long = { date: "2026-01-01", markdown: `${"word ".repeat(100)}needle ${"word ".repeat(100)}` };
    const [far] = searchEntries([long], "needle");
    expect(far!.snippet.startsWith("…")).toBe(true);
    expect(far!.snippet.endsWith("…")).toBe(true);
    expect(far!.snippet.slice(...far!.highlights[0]!)).toBe("needle");
  });
});
