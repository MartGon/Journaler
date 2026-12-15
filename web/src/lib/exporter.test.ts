import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { exportMarkdown, imageIds } from "./exporter";

const A = "0b6d3c1e-7a0e-4f3e-9d43-1a2b3c4d5e6f";
const B = "1c7e4d2f-8b1f-4a4f-8e54-2b3c4d5e6f70";

const entries = [
  { date: "2026-12-14", markdown: `# Today\n\n![](journal-image:${A}?w=10&h=10)\n\nText.` },
  { date: "2025-01-02", markdown: `Old day ![](journal-image:${B})` },
];

const unzip = async (blob: Blob) => unzipSync(new Uint8Array(await blob.arrayBuffer()));

describe("markdown export", () => {
  it("finds image ids", () => {
    expect(imageIds(entries[0]!.markdown + entries[0]!.markdown)).toEqual([A]);
  });

  it("zips one file per day with images next to them", async () => {
    const loaded: string[] = [];
    const result = await exportMarkdown(entries, "journal", {
      images: async (id) => {
        loaded.push(id);
        if (id === B) throw new Error("gone");
        return { mime: "image/webp", bytes: new Uint8Array([1, 2, 3]) };
      },
    });
    expect(result.filename).toBe("journal.zip");
    expect(result.failedImages).toBe(1);
    const files = await unzip(result.blob);
    expect(Object.keys(files).filter((f) => !f.endsWith("/")).sort()).toEqual(["journal/2025/2025-01-02.md", "journal/2026/2026-12-14.md", `journal/images/${A}.webp`]);
    expect(strFromU8(files["journal/2026/2026-12-14.md"]!)).toBe(`---\ndate: 2026-12-14\n---\n\n# Today\n\n![](../images/${A}.webp)\n\nText.\n`);
    // An image that couldn't be fetched keeps its original reference.
    expect(strFromU8(files["journal/2025/2025-01-02.md"]!)).toContain(`journal-image:${B}`);
    expect([...files[`journal/images/${A}.webp`]!]).toEqual([1, 2, 3]);
  });

  it("exports a single day without images as a plain .md file", async () => {
    const result = await exportMarkdown([entries[1]!], "journal-2025-01-02", { images: null });
    expect(result.filename).toBe("journal-2025-01-02.md");
    expect(await result.blob.text()).toBe(`---\ndate: 2025-01-02\n---\n\nOld day ![](journal-image:${B})\n`);
  });
});
