import { describe, expect, it } from "vitest";
import { describeDay } from "./dayDetails";
import { onThisDay } from "./onThisDay";

const journal = (pages: Record<string, string>) => new Map(Object.entries(pages).map(([page, text]) => [page, describeDay(text, page)]));

describe("on this day", () => {
  const details = journal({
    "2023-12-23": "# Snow\n\nWe built a fort.",
    "2025-12-23": "Slept in.\n\nThen a long walk.",
    "2025-12-22": "Another day",
    "2026-12-23": "Today",
    "2027-12-23": "Later",
    "2025-12": "- [ ] A month's goal",
    "2025": "- [ ] A year's goal",
  });

  it("finds the same date in earlier years, most recent first", () => {
    expect(onThisDay("2026-12-23", details)).toEqual([
      { date: "2025-12-23", years: 1, title: "Slept in.", excerpt: "Then a long walk." },
      { date: "2023-12-23", years: 3, title: "Snow", excerpt: "We built a fort." },
    ]);
  });

  it("has nothing for the first year or for goal pages", () => {
    expect(onThisDay("2023-12-23", details)).toEqual([]);
    expect(onThisDay("2026-12", details)).toEqual([]);
    expect(onThisDay("2026", details)).toEqual([]);
  });

  it("only matches 29 February with itself", () => {
    const leap = journal({ "2024-02-29": "Leap day" });
    expect(onThisDay("2028-02-29", leap)).toHaveLength(1);
    expect(onThisDay("2026-02-28", leap)).toEqual([]);
    expect(onThisDay("2026-03-01", leap)).toEqual([]);
  });

  it("shortens long text at a word", () => {
    const { excerpt } = describeDay(`Title\n\n${"word ".repeat(200)}`, "2025-12-23");
    expect(excerpt.length).toBeLessThanOrEqual(281);
    expect(excerpt).toMatch(/word…$/);
  });
});
