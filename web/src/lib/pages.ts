import { addDays, fromIsoDate, isIsoDate, locale, longDate, monthName, toIsoDate, today } from "./dates";

/*
 * A page is identified by the period it covers:
 *
 *   2026-12-14   a journal day
 *   2026-W51     goals for a week (ISO: weeks start on Monday)
 *   2026-12      goals for a month
 *   2026         goals for a year
 *
 * All of them are entries like any other: encrypted, synced, searchable, with history.
 */

export type PageKind = "day" | "week" | "month" | "year";
export type GoalKind = Exclude<PageKind, "day">;

export function pageKind(page: string): PageKind {
  if (page.length === 10) return "day";
  if (page.includes("W")) return "week";
  return page.length === 4 ? "year" : "month";
}

export const isGoalPage = (page: string) => pageKind(page) !== "day";

export function isPage(value: string): boolean {
  if (/^\d{4}$/.test(value)) return true;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return true;
  if (/^\d{4}-W\d{2}$/.test(value)) return pageFor("week", firstDay(value)) === value;
  return isIsoDate(value);
}

/** The Monday on or before a day. */
const monday = (day: string) => addDays(day, -((fromIsoDate(day).getDay() + 6) % 7));

/** The page of a kind that covers a day. */
export function pageFor(kind: PageKind, day: string): string {
  if (kind === "day") return day;
  if (kind === "month") return day.slice(0, 7);
  if (kind === "year") return day.slice(0, 4);
  // An ISO week belongs to the year its Thursday falls in.
  const thursday = addDays(monday(day), 3);
  const year = thursday.slice(0, 4);
  const dayOfYear = Math.round((fromIsoDate(thursday).getTime() - fromIsoDate(`${year}-01-01`).getTime()) / 86_400_000);
  return `${year}-W${String(Math.floor(dayOfYear / 7) + 1).padStart(2, "0")}`;
}

export function firstDay(page: string): string {
  switch (pageKind(page)) {
    case "day":
      return page;
    case "month":
      return `${page}-01`;
    case "year":
      return `${page}-01-01`;
    case "week":
      // January 4th is always in week 1.
      return addDays(monday(`${page.slice(0, 4)}-01-04`), (Number(page.slice(6)) - 1) * 7);
  }
}

export function lastDay(page: string): string {
  switch (pageKind(page)) {
    case "day":
      return page;
    case "week":
      return addDays(firstDay(page), 6);
    case "month": {
      const [year, month] = page.split("-").map(Number) as [number, number];
      return toIsoDate(new Date(year, month, 0, 12));
    }
    case "year":
      return `${page}-12-31`;
  }
}

/** The next (1) or previous (-1) page of the same kind. */
export function adjacentPage(page: string, direction: 1 | -1): string {
  return pageFor(pageKind(page), direction === 1 ? addDays(lastDay(page), 1) : addDays(firstDay(page), -1));
}

export const covers = (page: string, day: string) => firstDay(page) <= day && day <= lastDay(page);

/** The day to stay on while looking at a page: the current one if the page covers it, else today, else its first. */
export function anchorDay(page: string, current: string): string {
  if (covers(page, current)) return current;
  const now = today();
  return covers(page, now) ? now : firstDay(page);
}

/** Orders pages by time; at the start of a period, wider pages come first (year, month, week, day). */
export function comparePages(a: string, b: string): number {
  const [firstA, firstB] = [firstDay(a), firstDay(b)];
  if (firstA !== firstB) return firstA < firstB ? -1 : 1;
  const width = { year: 0, month: 1, week: 2, day: 3 };
  return width[pageKind(a)] - width[pageKind(b)];
}

/** "Monday, December 14, 2026", "December 14 – 20, 2026", "December 2026" or "2026". */
export function periodTitle(page: string): string {
  switch (pageKind(page)) {
    case "day":
      return longDate(page);
    case "week":
      return new Intl.DateTimeFormat(locale(), { day: "numeric", month: "long", year: "numeric" }).formatRange(
        fromIsoDate(firstDay(page)),
        fromIsoDate(lastDay(page)),
      );
    case "month":
      return capitalize(fromIsoDate(firstDay(page)).toLocaleDateString(locale(), { month: "long", year: "numeric" }));
    case "year":
      return page;
  }
}

/** The title on its own, e.g. in search results: "Goals · December 2026". Days need no prefix. */
export const pageTitle = (page: string) => (isGoalPage(page) ? `Goals · ${periodTitle(page)}` : longDate(page));

/** For tight spaces: "Dec 14 – 20", "December", "2026". */
export function shortTitle(page: string): string {
  switch (pageKind(page)) {
    case "week":
      return new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short" }).formatRange(fromIsoDate(firstDay(page)), fromIsoDate(lastDay(page)));
    case "month":
      return capitalize(monthName(Number(page.slice(0, 4)), Number(page.slice(5)) - 1));
    default:
      return periodTitle(page);
  }
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
