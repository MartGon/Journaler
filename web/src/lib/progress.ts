import { readGoals } from "./goals";
import { adjacentPage, pageKind, type GoalKind } from "./pages";
import { foldText } from "./search";

/* Goals over time: how many were done each week or month, and how often repeating ones were. */

export interface RepeatHistory {
  name: string;
  /** One per period; null where the goal wasn't set. */
  cells: ({ count: number; times: number; done: boolean } | null)[];
}

export interface Progress {
  /** Oldest first. A period without goals has a total of 0. */
  periods: { page: string; done: number; total: number }[];
  /** Those set most recently first. */
  repeats: RepeatHistory[];
}

/** The page `steps` periods later (or earlier, if negative). */
export function shiftPage(page: string, steps: number): string {
  let result = page;
  for (let i = 0; i < Math.abs(steps); i++) result = adjacentPage(result, steps > 0 ? 1 : -1);
  return result;
}

export function progressUntil(last: string, length: number, entries: { date: string; markdown: string }[]): Progress {
  const pages = Array.from({ length }, (_, i) => shiftPage(last, i - length + 1));
  const text = new Map(entries.map((e) => [e.date, e.markdown]));
  const repeats = new Map<string, RepeatHistory>();
  const periods = pages.map((page, i) => {
    const goals = readGoals(text.get(page) ?? "", page);
    for (const { repeat, done } of goals) {
      if (!repeat) continue;
      const key = foldText(repeat.name);
      const history = repeats.get(key) ?? { name: repeat.name, cells: pages.map(() => null) };
      repeats.set(key, history);
      history.name = repeat.name; // the latest spelling
      const before = history.cells[i];
      history.cells[i] = { count: repeat.count + (before?.count ?? 0), times: repeat.times, done: done || !!before?.done };
    }
    return { page, done: goals.filter((g) => g.done).length, total: goals.length };
  });
  const latest = (h: RepeatHistory) => h.cells.findLastIndex((c) => c !== null);
  return { periods, repeats: [...repeats.values()].sort((a, b) => latest(b) - latest(a)) };
}

/** Whether there are goals on an earlier page of the same kind. */
export const hasEarlier = (first: string, kind: GoalKind, entries: { date: string; markdown: string }[]) =>
  entries.some((e) => pageKind(e.date) === kind && e.date < first && readGoals(e.markdown, e.date).length > 0);
