import { describe, expect, it } from "vitest";
import { countGoals, parseRate, rateOn, readGoals } from "./goals";
import { hasEarlier, progressUntil } from "./progress";

describe("how often a goal repeats", () => {
  it.each([
    ["Calisthenics: Pull ups (3x week)", 3, "week", "Calisthenics: Pull ups"],
    ["Guitar (3x week):", 3, "week", "Guitar"],
    ["Mindfulness session (at least 5x week)", 5, "week", "Mindfulness session"],
    ["Leetcode: Once per week", 1, "week", "Leetcode"],
    ["Run twice a week", 2, "week", "Run"],
    ["Swim 2-3 times a week", 2, "week", "Swim"],
    ["Read 4/week", 4, "week", "Read"],
    ["Piano x3 per week", 3, "week", "Piano"],
    ["Sleep: 20 days of 2 sessions (~5 days per week)", 5, "week", "Sleep: 20 days of 2 sessions"],
    ["Visit Grandma, 2 times a month", 2, "month", "Visit Grandma"],
    ["Séance d’étirements (3 fois par semaine)", 3, "week", "Séance d’étirements"],
    ["Courir une fois par mois", 1, "month", "Courir"],
    ["Correr 3 veces a la semana", 3, "week", "Correr"],
    ["Nadar (al menos 10x año)", 10, "year", "Nadar"],
    ["3x week", 3, "week", "3x week"],
  ])("%s", (text, times, per, name) => expect(parseRate(text)).toEqual({ times, per, name }));

  it.each(["Monday: 3x8 pull ups", "Pull ups 3x8 per week", "Finish in 2 weeks", "Plan 2026 week 3", "Trips (at least x3)", "15 min per week", "0x week"])(
    "not a rate: %s",
    (text) => expect(parseRate(text)).toBeNull(),
  );

  it("only counts on a page for the same period", () => {
    expect(rateOn("2026-W51", "Run (3x week)")?.times).toBe(3);
    expect(rateOn("2026-12", "Run (3x week)")).toBeNull();
    expect(rateOn("2026-12-14", "Run (3x week)")).toBeNull();
  });
});

const week = `## Health

- [ ] **Pull ups** *(3x week)*
  - [x] Monday: 3x8
  - [ ] Saturday
- [ ] Mindfulness (2x week)
  - [x] Monday
  - [x] Tuesday

    More about Tuesday
- [ ] Trip
  - [x] Book
  - [ ] Pack

- Misc:
  - [x] Guitar (3x week)
- plain
- [ ] `;

describe("reading a page's goals", () => {
  it("counts sessions towards their goal rather than as goals", () => {
    expect(readGoals(week, "2026-W51")).toEqual([
      { ticked: false, done: false, repeat: { name: "Pull ups", times: 3, count: 1 } },
      { ticked: false, done: true, repeat: { name: "Mindfulness", times: 2, count: 2 } },
      { ticked: false, done: false, repeat: null },
      { ticked: true, done: true, repeat: null },
      { ticked: false, done: false, repeat: null },
      { ticked: true, done: true, repeat: { name: "Guitar", times: 3, count: 0 } },
    ]);
    expect(countGoals(week, "2026-W51")).toEqual({ done: 3, total: 6 });
    // Elsewhere they're ordinary checkboxes.
    expect(countGoals(week, "2026-12")).toEqual({ done: 5, total: 10 });
  });
});

describe("progress over time", () => {
  const entries = [
    { date: "2026-W53", markdown: "- [ ] pull ups (4x week)\n  - [x] Monday" },
    { date: "2026-W51", markdown: week },
    { date: "2026-12", markdown: "- [x] Month goal" },
    { date: "2026-12-14", markdown: "- [x] On a day" },
  ];

  it("lines up periods and repeating goals, across New Year and gaps", () => {
    const { periods, repeats } = progressUntil("2027-W01", 4, entries);
    expect(periods).toEqual([
      { page: "2026-W51", done: 3, total: 6 },
      { page: "2026-W52", done: 0, total: 0 },
      { page: "2026-W53", done: 0, total: 1 },
      { page: "2027-W01", done: 0, total: 0 },
    ]);
    expect(repeats[0]).toEqual({
      name: "pull ups",
      cells: [{ count: 1, times: 3, done: false }, null, { count: 1, times: 4, done: false }, null],
    });
    expect(repeats.map((r) => r.name)).toEqual(["pull ups", "Mindfulness", "Guitar"]);
  });

  it("knows whether there's anything earlier", () => {
    expect(hasEarlier("2026-W52", "week", entries)).toBe(true);
    expect(hasEarlier("2026-W51", "week", entries)).toBe(false);
    expect(hasEarlier("2026-12", "month", entries)).toBe(false);
  });
});
