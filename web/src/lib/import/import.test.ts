// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { importDays, SEPARATOR, type ImportDeps } from "./run";
import { readOdt } from "./odt";
import { readDocx, readMarkdown, readText, splitDays, type SplitOptions } from "./parse";

const options: SplitOptions = { mode: "dates", date: "2025-06-01", fallbackYear: 2025, order: "dmy" };
const fixture = (name = "journal.docx") => {
  const bytes = readFileSync(path.join(import.meta.dirname, "fixtures", name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};

describe("reading documents", () => {
  it.each([
    ["Word", () => readDocx(fixture())],
    ["OpenDocument", async () => readOdt(fixture("journal.odt"))],
  ])("splits a file at date headings in any language (%s)", async (_format, read) => {
    const source = await read();
    expect(source.images.size).toBe(1);
    const { days, unassignedWords } = splitDays(source, options);
    expect(unassignedWords).toBe(6); // "My 2025 journal, started in January."
    expect(days.map((d) => d.date)).toEqual(["2025-01-01", "2025-01-02", "2025-01-03"]);

    const [first, second, third] = days;
    // Formatting and structure survive; the same date twice is merged in order.
    expect(first!.markdown).toContain("A **bold** start and an *italic* thought.");
    expect(first!.markdown).toContain("- first thing\n- second thing");
    expect(first!.markdown).toContain("## Evening");
    expect(first!.markdown).toMatch(/!\[\]\(journal-image:[0-9a-f-]{36}\)/);
    expect(first!.markdown.trim().endsWith("Later note on the same day.")).toBe(true);
    expect(first!.images).toEqual([...source.images.keys()]);
    // A title after the date becomes the day's heading.
    expect(second!.markdown).toBe("## Retour à Paris\n\nIl a fait très beau.");
    expect(third!.markdown).toBe("Fuimos al mercado.");
    expect(third!.words).toBe(3);
  });

  it("leaves month headings out of the days and uses their year", () => {
    const md = "# January 2026\n\nNew resolutions\n\n## 01/01 Thu - Hangover\n\nSlept.\n\n# December 2025\n\n## 31/12 Wed - Party, late\n\nDanced.\n\n# November\n\n## 30/11 Sun\n\nRain.";
    const { days, unassignedWords } = splitDays(readMarkdown(md), { ...options, fallbackYear: 2020 });
    expect(days.map((d) => [d.date, d.markdown])).toEqual([
      ["2025-11-30", "Rain."],
      ["2025-12-31", "## Party, late\n\nDanced."],
      ["2026-01-01", "## Hangover\n\nSlept."],
    ]);
    expect(unassignedWords).toBe(2);
  });

  it("puts everything on one day when asked", async () => {
    const { days, unassignedWords } = splitDays(await readDocx(fixture()), { ...options, mode: "single" });
    expect(unassignedWords).toBe(0);
    expect(days.map((d) => d.date)).toEqual(["2025-06-01"]);
    expect(days[0]!.markdown).toContain("# Wednesday, 1 January 2025");
  });

  it("reads Google Docs' Markdown export with embedded images", () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const md = [
      "# **14 décembre 2026**",
      "Une *belle* journée\\.",
      "![][image1]",
      "![remote](https://example.com/x.png)",
      "# **15 décembre 2026**",
      "Encore.",
      "",
      `[image1]: <data:image/png;base64,${png}>`,
    ].join("\n\n");
    const source = readMarkdown(md);
    expect(source.images.size).toBe(1);
    expect(source.warnings).toEqual(["1 linked image (not embedded in the file) was left out."]);
    const { days } = splitDays(source, options);
    expect(days.map((d) => [d.date, d.images.length])).toEqual([
      ["2026-12-14", 1],
      ["2026-12-15", 0],
    ]);
    expect(days[0]!.markdown).toContain("Une *belle* journée.");
  });

  it("reads plain text line by line", () => {
    const { days } = splitDays(readText("14/12/2026\nFirst line\n\nSecond <line>\n15/12/2026\nNext"), options);
    expect(days.map((d) => [d.date, d.markdown])).toEqual([
      // The editor's Markdown escapes "<" (it reads back as "<").
      ["2026-12-14", "First line\n\nSecond &lt;line&gt;"],
      ["2026-12-15", "Next"],
    ]);
  });
});

describe("importing days", () => {
  const setup = (existingText: Record<string, string>, failing = new Set<string>()) => {
    const written = new Map<string, string>();
    const uploads: string[] = [];
    let n = 0;
    const deps: ImportDeps = {
      outbox: { write: async (date: string, markdown: string) => void written.set(date, markdown) } as unknown as ImportDeps["outbox"],
      existing: async (date) => existingText[date] ?? "",
      upload: async (blob) => {
        const label = await blob.text();
        uploads.push(label);
        if (failing.has(label)) throw new Error("bad image");
        return { id: `00000000-0000-4000-8000-00000000000${n++}`, width: 4, height: 3 };
      },
    };
    return { deps, written, uploads };
  };
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const images = new Map([
    [A, new Blob(["a"])],
    [B, new Blob(["b"])],
  ]);
  const days = [
    { date: "2026-01-01", markdown: `One\n\n![](journal-image:${A})\n\n![](journal-image:${B})\n\nEnd`, words: 2, images: [A, B] },
    { date: "2026-01-02", markdown: `Two ![](journal-image:${A})`, words: 1, images: [A] },
  ];

  it("uploads each image once and swaps in the real references", async () => {
    const { deps, written, uploads } = setup({}, new Set(["b"]));
    const result = await importDays(days, images, "append", deps);
    expect(result).toEqual({ imported: 2, skipped: 0, failedImages: 1 });
    expect(uploads).toEqual(["a", "b"]);
    const src = "journal-image:00000000-0000-4000-8000-000000000000?w=4&h=3";
    expect(written.get("2026-01-01")).toBe(`One\n\n![](${src})\n\nEnd`);
    expect(written.get("2026-01-02")).toBe(`Two ![](${src})`);
  });

  it("adds below existing text, or skips those days", async () => {
    const appended = setup({ "2026-01-02": "Already here" });
    await importDays(days.slice(1), images, "append", appended.deps);
    expect(appended.written.get("2026-01-02")).toMatch(new RegExp(`^Already here${SEPARATOR.replace(/\n/g, "\\n")}Two`));

    const skipped = setup({ "2026-01-02": "Already here" });
    const result = await importDays(days, images, "skip", skipped.deps);
    expect(result).toMatchObject({ imported: 1, skipped: 1 });
    expect([...skipped.written.keys()]).toEqual(["2026-01-01"]);
  });
});
