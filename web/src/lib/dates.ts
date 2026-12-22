/** Journal days are plain calendar dates ("2026-12-14") in the device's local time. */

const pad = (n: number) => String(n).padStart(2, "0");

export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const today = () => toIsoDate(new Date());

/** Parses "YYYY-MM-DD" as a local date at noon (noon avoids DST edge cases when adding days). */
export function fromIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
}

export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && toIsoDate(fromIsoDate(value)) === value;
}

export function addDays(iso: string, days: number): string {
  const date = fromIsoDate(iso);
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

export const yearOf = (iso: string) => Number(iso.slice(0, 4));

export const locale = () => (typeof navigator === "undefined" ? "en" : navigator.language);

export function longDate(iso: string): string {
  return fromIsoDate(iso).toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

export function monthName(year: number, month: number): string {
  return new Date(year, month, 1, 12).toLocaleDateString(locale(), { month: "long" });
}

/** Narrow weekday labels (e.g. "M", "T"), Monday first. */
export function weekdayLabels(): string[] {
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i, 12).toLocaleDateString(locale(), { weekday: "narrow" }));
}

/** Calendar cells for a month in whole weeks (Monday first); days outside the month are null. */
export function monthGrid(year: number, month: number): (string | null)[] {
  const first = new Date(year, month, 1, 12);
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = Array(offset).fill(null);
  for (let d = 1; d <= days; d++) cells.push(`${year}-${pad(month + 1)}-${pad(d)}`);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function relativeTime(timestamp: number): string {
  const seconds = Math.round((timestamp - Date.now()) / 1000);
  const fmt = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });
  if (Math.abs(seconds) < 60) return fmt.format(seconds, "second");
  if (Math.abs(seconds) < 3600) return fmt.format(Math.round(seconds / 60), "minute");
  if (Math.abs(seconds) < 86400) return fmt.format(Math.round(seconds / 3600), "hour");
  return new Date(timestamp).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" });
}
