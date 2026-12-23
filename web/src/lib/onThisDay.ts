import type { DayDetails } from "./dayDetails";
import { isIsoDate } from "./dates";

export interface EarlierDay {
  date: string;
  years: number;
  title: string;
  excerpt: string;
}

/** What was written on the same date in earlier years, most recent first. */
export function onThisDay(date: string, details: ReadonlyMap<string, DayDetails>): EarlierDay[] {
  if (!isIsoDate(date)) return []; // goal pages
  const found: EarlierDay[] = [];
  for (const [day, { title, excerpt }] of details) {
    if (day < date && isIsoDate(day) && day.slice(5) === date.slice(5)) {
      found.push({ date: day, years: Number(date.slice(0, 4)) - Number(day.slice(0, 4)), title, excerpt });
    }
  }
  return found.sort((a, b) => (a.date < b.date ? 1 : -1));
}
