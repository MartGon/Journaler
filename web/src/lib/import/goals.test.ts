// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { carryOver } from "../carryOver";
import { countGoals } from "../goals";
import { parseGoalHeading, resolveGoalPage } from "./goals";
import { looksLikeGoals, readMarkdown, splitDays, type SourceDocument, type SplitOptions } from "./parse";

const options: SplitOptions = { mode: "goals", date: "2026-01-01", fallbackYear: 2026, order: "dmy" };
const page = (text: string, order: "dmy" | "mdy" = "dmy") => parseGoalHeading(text, order)?.page(2026) ?? null;
const source = (html: string): SourceDocument => ({ html, images: new Map(), warnings: [] });

describe("goal headings", () => {
  it.each([
    ["Dec 14th - Dec 21st", "2026-W51"], // Monday to Monday
    ["Dec 21st - Dec 28st", "2026-W52"],
    ["Dec 13 - Dec 20", "2026-W51"], // Sunday to Sunday
    ["December 14 – 20, 2026", "2026-W51"],
    ["14 - 20 décembre", "2026-W51"],
    ["Semaine du 14 au 20 décembre", "2026-W51"],
    ["Del lunes 14 al domingo 20 de diciembre", "2026-W51"],
    ["Mar 2 - Mar 8", "2026-W10"],
    ["14/12 - 20/12", "2026-W51"],
    ["2026-12-14 - 2026-12-20", "2026-W51"],
    ["Dec 28 - Jan 3", "2026-W53"],
    ["Dec 29 - 4", "2026-W53"],
    ["29 - 4 Jan 2026", "2026-W01"],
    ["29 Dec - 4 Jan 2026", "2026-W01"],
    ["Week of December 14", "2026-W51"],
    ["Week 51", "2026-W51"],
    ["2025-W07", "2025-W07"],
    ["December Objectives", "2026-12"],
    ["Objectifs de décembre 2025", "2025-12"],
    ["Goals: December", "2026-12"],
    ["Goals 2025", "2025"],
    ["Metas para 2027", "2027"],
  ])("%s", (text, expected) => expect(page(text)).toBe(expected));

  it.each(["Objectives - Before 30", "Go to Lyon (June)", "Dec 1 - Dec 20", "Feb 28 - Feb 31", "3 - 5", "Week 60", "Dec 14", "This month"])(
    "not a period: %s",
    (text) => expect(page(text)).toBeNull(),
  );

  it("reads month-first dates and a title after the period", () => {
    expect(page("12/14 - 12/20", "mdy")).toBe("2026-W51");
    expect(parseGoalHeading("Dec 14 - Dec 20: Exams, part 1", "dmy")!.rest).toBe("Exams, part 1");
  });

  it("follows the document across New Year, whichever way it runs", () => {
    const run = (texts: string[]) => {
      let previous: string | null = null;
      return texts.map((t) => (previous = resolveGoalPage(parseGoalHeading(t, "dmy")!, previous, 2026)));
    };
    expect(run(["Goals 2026", "December goals", "Jan 5 - Jan 11"])).toEqual(["2026", "2026-12", "2027-W01"]);
    expect(run(["Feb 2 - Feb 8", "January goals", "Dec 15 - Dec 21", "November goals"])).toEqual(["2026-W06", "2026-01", "2025-W51", "2025-11"]);
  });
});

describe("goals documents", () => {
  const html = `
    <p>Stray</p><h2>Goals 2026</h2><p>Before moving</p>
    <p><strong>Health</strong></p>
    <ul><li><p><s><strong>Run: </strong></s><s>10 km</s></p><ul><li><p>Half marathon</p></li></ul></li><li><p>Sleep (~8 h)</p></li></ul>
    <h1>December Objectives</h1>
    <p><strong>Misc</strong></p>
    <ul><li>Phone:<ul><li><s>Change plan</s></li><li>New <s>red</s> case</li></ul></li><li>Piano (3x week):<ul><li>Scales</li></ul></li></ul>
    <p>People</p><ul><li>…</li></ul>
    <p>A closing thought</p>
    <h2>Dec 21st - Dec 28st</h2><p>Trips I would like to make this winter:</p><ul><li><p>April</p></li></ul>
    <h2>Dec 14th - Dec 21st</h2><ul><li><p>Read</p></li></ul>
    <h3>Notes from 3/12</h3>`;

  it("splits into year, month and week pages with ticked checkboxes", () => {
    const { days, unassignedWords, unrecognised } = splitDays(source(html), options);
    expect(Object.fromEntries(days.map((d) => [d.date, d.markdown]))).toEqual({
      "2026": "Before moving\n\n## Health\n\n- [x] **Run:** 10 km\n  - [ ] Half marathon\n- [ ] Sleep (\\~8 h)",
      "2026-12":
        "## Misc\n\n- Phone:\n  - [x] Change plan\n  - [ ] New ~~red~~ case\n\n- [ ] Piano (3x week):\n  - [ ] Scales\n\n## People\n\n- …\n\nA closing thought",
      "2026-W51": "- [ ] Read\n\n### Notes from 3/12",
      "2026-W52": "Trips I would like to make this winter:\n\n- [ ] April",
    });
    expect(days.map((d) => d.date)).toEqual(["2026", "2026-12", "2026-W51", "2026-W52"]);
    expect(unassignedWords).toBe(1);
    expect(unrecognised).toEqual(["Notes from 3/12"]);
  });

  it("gives pages that count and carry over like ones written in the app", () => {
    const december = splitDays(source(html), options).days[1]!.markdown;
    expect(countGoals(december, "2026-12")).toEqual({ done: 1, total: 4 });
    expect(carryOver(december, "2026-12", "unfinished").markdown).toBe("## Misc\n\n- Phone:\n  - [ ] New ~~red~~ case\n\n- [ ] Piano (3x week):\n  - [ ] Scales\n\n## People");
  });

  it("keeps checklists that already have checkboxes", () => {
    const md = "# Week 51\n\n- [x] Done\n- [ ] Not yet\n  - [x] Part of it\n\n- ~~Crossed~~";
    expect(splitDays(readMarkdown(md), options).days[0]!.markdown).toBe("- [x] Done\n- [ ] Not yet\n  - [x] Part of it\n\n- [x] Crossed");
  });

  it("tells goals from a journal", () => {
    expect(looksLikeGoals(source(html), options)).toBe(true);
    expect(looksLikeGoals(source("<h1>December</h1><h2>14/12 Mon</h2><p>Goals for 2026</p><p>Rain</p><h2>15/12 Tue - Trip</h2>"), options)).toBe(false);
    expect(looksLikeGoals(source("<p>Nothing</p>"), options)).toBe(false);
  });
});
