import { pageKind, type GoalKind } from "./pages";
import { foldText, plainText } from "./search";

/*
 * Reading goals from a page's Markdown. A goal is a checkbox. One that says how often
 * ("Pull ups (3x week)") repeats: the ticked items beneath it are its sessions, not
 * goals of their own, and it's reached when there are enough of them.
 */

export interface Rate {
  times: number;
  per: GoalKind;
  /** The goal without the rate: "Pull ups". */
  name: string;
}

const PER: Record<string, GoalKind> = {
  week: "week", weekly: "week", semaine: "week", semana: "week",
  month: "month", monthly: "month", mois: "month", mes: "month",
  year: "year", yearly: "year", an: "year", ano: "year",
}; // prettier-ignore

/** "3x week", "at least 5x/week", "2-3 times a week", "twice a month", "3 fois par semaine", "una vez a la semana". */
const RATE = new RegExp(
  String.raw`(?:\b(?:at least|au moins|al menos)\s+|~\s*)?` +
    String.raw`(?:\b(once|twice|one time|une fois|una vez)|(?<![\d/.,x])(?:x\s?)?(\d{1,3})(?:\s?[-–]\s?\d{1,3})?\s?(?:x|times?|days?|sessions?|fois|seances?|jours?|veces|vez|dias?|sesion|sesiones)?)` +
    String.raw`\s*(?:\/\s*|(?:a|an|per|each|every|par|por|a la|al|cada)\s+)?` +
    String.raw`\b(${Object.keys(PER).join("|")})\b`,
);

/** How often a goal is to be done, if it says so. */
export function parseRate(text: string): Rate | null {
  const folded = foldText(text);
  const m = folded.match(RATE);
  if (!m) return null;
  // "2026 week 3" or "10 weeks" don't say how often: a number needs an "x", a unit or a "per".
  const times = m[1] ? (m[1] === "twice" ? 2 : 1) : Number(m[2]);
  if (times < 1) return null;
  if (!m[1] && /^\D*\d+(?:\s?[-–]\s?\d+)?\s+[a-z]+$/.test(m[0])) return null;
  // Folding keeps length for Latin text, so positions match the original.
  const original = folded.length === text.length ? text : folded;
  const name = (original.slice(0, m.index) + original.slice(m.index! + m[0].length))
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s:,;–-]+|[\s:,;–-]+$/g, "");
  return { times, per: PER[m[3]!]!, name: name || text.trim() };
}

/** The rate of a goal on a page: only one that matches the page's period can be counted there. */
export function rateOn(page: string, text: string): Rate | null {
  const rate = parseRate(text);
  return rate?.per === pageKind(page) ? rate : null;
}

export interface Goal {
  /** The checkbox itself. */
  ticked: boolean;
  /** Ticked, or repeated often enough. */
  done: boolean;
  repeat: { name: string; times: number; count: number } | null;
}

/** A page's goals, in order. */
export function readGoals(markdown: string, page: string): Goal[] {
  const goals: Goal[] = [];
  /** The repeating goal whose sessions are being read. */
  let open: { goal: Goal; indent: number } | null = null;
  for (const line of markdown.split("\n")) {
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    if (open && indent <= open.indent) open = null;
    const box = line.match(/^\s*[-*+][ \t]+\[([ xX])\][ \t]+(\S.*)$/);
    if (!box) continue;
    const ticked = box[1] !== " ";
    if (open) {
      const repeat = open.goal.repeat!;
      if (ticked) repeat.count++;
      open.goal.done ||= repeat.count >= repeat.times;
      continue;
    }
    const rate = rateOn(page, plainText(box[2]!));
    const goal: Goal = { ticked, done: ticked, repeat: rate && { name: rate.name, times: rate.times, count: 0 } };
    goals.push(goal);
    if (rate) open = { goal, indent };
  }
  return goals;
}

/** How many of a page's goals are done. */
export function countGoals(markdown: string, page: string): { done: number; total: number } {
  const goals = readGoals(markdown, page);
  return { done: goals.filter((g) => g.done).length, total: goals.length };
}
