import { describe, expect, it } from "vitest";
import type { Archive, ArchiveSnapshot } from "./archive";
import { DayDetailsStore, describeDay } from "./dayDetails";

const image = (n: number) => `![](journal-image:0000000${n}-0000-4000-8000-000000000000?w=4&h=3)`;

describe("day details", () => {
  it("uses the first line as the title", () => {
    expect(describeDay("## Ana’s *last* lunch\n\nI got up.", "2026-01-01")).toMatchObject({ title: "Ana’s last lunch", heading: true, pictures: 0 });
    expect(describeDay("Got up early.\n\n## Evening\n\nDinner", "2026-01-01")).toMatchObject({ title: "Got up early.", heading: false, pictures: 0 });
  });

  it("looks past pictures and counts each once", () => {
    expect(describeDay(`${image(1)}\n\n# Lake\n\n${image(2)} ${image(1)}`, "2026-01-01")).toMatchObject({ title: "Lake", heading: true, pictures: 2 });
    expect(describeDay(image(1), "2026-01-01")).toMatchObject({ title: "", heading: false, pictures: 1 });
  });

  it("reads goals, without the checkbox in the title", () => {
    expect(describeDay("- [x] Dentist\n- [ ] Poster", "2026-01-01")).toEqual({ title: "Dentist", excerpt: "Poster", heading: false, pictures: 0, goals: { done: 1, total: 2 } });
  });

  it("shortens long first lines at a word", () => {
    const { title } = describeDay("I got up feeling a bit sleepy, then had breakfast and had some time left to meditate before the daily meeting.", "2026-01-01");
    expect(title.length).toBeLessThanOrEqual(91);
    expect(title).toMatch(/\w…$/);
  });
});

describe("day details store", () => {
  it("keeps edits made while the archive was loading", async () => {
    let finish!: (snapshot: ArchiveSnapshot) => void;
    const archive = { refresh: () => new Promise<ArchiveSnapshot>((resolve) => (finish = resolve)) } as unknown as Archive;
    const store = new DayDetailsStore();
    let changes = 0;
    store.subscribe(() => changes++);
    const refreshing = store.refresh(archive);
    store.set("2026-01-02", "# New title");
    store.set("2026-01-03", "");
    finish({
      offline: false,
      entries: ["2026-01-03", "2026-01-02", "2026-01-01"].map((date) => ({ date, markdown: "# Old title", updatedAt: 0 })),
    });
    await refreshing;
    expect([...store.current].map(([date, d]) => [date, d.title]).sort()).toEqual([
      ["2026-01-01", "Old title"],
      ["2026-01-02", "New title"],
    ]);

    changes = 0;
    store.set("2026-01-02", "# **New** title\n"); // nothing the calendar or "On this day" shows changed
    expect(changes).toBe(0);
    store.set("2026-01-02", "");
    expect(store.current.has("2026-01-02")).toBe(false);
  });
});
