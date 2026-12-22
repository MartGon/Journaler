import { describe, expect, it } from "vitest";
import { addDays } from "./dates";
import { adjacentPage, anchorDay, comparePages, covers, firstDay, isPage, lastDay, pageFor, pageKind, periodTitle } from "./pages";

describe("pages", () => {
  it("numbers weeks the ISO way, across year ends", () => {
    expect(pageFor("week", "2026-12-21")).toBe("2026-W52");
    expect(pageFor("week", "2026-12-27")).toBe("2026-W52");
    expect(pageFor("week", "2027-01-03")).toBe("2026-W53");
    expect(pageFor("week", "2027-01-04")).toBe("2027-W01");
    expect(pageFor("week", "2024-12-30")).toBe("2025-W01");
    expect([firstDay("2026-W52"), lastDay("2026-W52")]).toEqual(["2026-12-21", "2026-12-27"]);
    // Every day of eight years, daylight-saving changes included, lands in the week that covers it.
    for (let day = "2020-01-01"; day < "2028-01-01"; day = addDays(day, 1)) {
      const week = pageFor("week", day);
      if (!covers(week, day) || !isPage(week)) throw new Error(`${day} -> ${week}`);
    }
  });

  it("recognises pages", () => {
    expect(["2026-12-14", "2026-W53", "2026-02", "2026"].map(pageKind)).toEqual(["day", "week", "month", "year"]);
    for (const page of ["2026-12-14", "2026-W53", "2026-02", "2026"]) expect(isPage(page)).toBe(true);
    for (const other of ["", "2026-02-30", "2025-W53", "2026-W00", "2026-W99", "2026-13", "assets"]) expect(isPage(other)).toBe(false);
  });

  it("moves between neighbours", () => {
    expect(adjacentPage("2026-W53", 1)).toBe("2027-W01");
    expect(adjacentPage("2027-W01", -1)).toBe("2026-W53");
    expect(adjacentPage("2026-12", 1)).toBe("2027-01");
    expect(adjacentPage("2026", -1)).toBe("2025");
    expect(adjacentPage("2024-02-28", 1)).toBe("2024-02-29");
    expect(lastDay("2024-02")).toBe("2024-02-29");
  });

  it("stays on the current day while it's covered", () => {
    expect(anchorDay("2020-05", "2020-05-17")).toBe("2020-05-17");
    expect(anchorDay("2020-06", "2020-05-17")).toBe("2020-06-01");
  });

  it("sorts by time, wider periods first", () => {
    const pages = ["2026-12-14", "2027", "2026-12", "2026-W51", "2026", "2026-12-15", "2026-12-01"];
    expect(pages.sort(comparePages)).toEqual(["2026", "2026-12", "2026-12-01", "2026-W51", "2026-12-14", "2026-12-15", "2027"]);
  });

  it("titles weeks by their dates", () => {
    expect(periodTitle("2026-W52")).toMatch(/21.*27/);
    expect(periodTitle("2026")).toBe("2026");
  });
});
