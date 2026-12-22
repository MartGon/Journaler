import { addDays, fromIsoDate } from "../dates";
import { firstDay, isPage, pageFor } from "../pages";
import { foldText } from "../search";
import { MONTH_NAMES, MONTHS, validDate, WEEKDAYS, type DateOrder } from "./dates";

/*
 * Reading a document of goals: which headings start a week, month or year, and turning
 * its lists into checkboxes.
 *
 *   Dec 14th - Dec 21st · 14 - 20 décembre · del 14 al 20 de diciembre · 14/12 - 20/12
 *   Week of December 14 · Week 51 · 2026-W51
 *   December Objectives · Objectifs de décembre · Diciembre 2026
 *   Goals 2026 · 2026
 */

export interface GoalHeading {
  /** The page it starts, given the year to use where none is written. Null if there's no such date. */
  page: (year: number) => string | null;
  hasYear: boolean;
  /** Clearly about goals even when it isn't a heading: a week, or a period with the word "goals". */
  explicit: boolean;
  /** Text after the period, e.g. "Dec 14 - Dec 20: exams". */
  rest: string;
}

const GOAL_WORDS = /\b(?:goals?|objectives?|objectifs?|objetivos?|metas?|resolutions?|resoluciones|propositos?)\b/g;
const WEEK_WORDS = /\b(?:weeks?|semaines?|semanas?)\b/g;
const FILLER = /\b(?:the|of|for|my|from|du|des|de|del|le|les|la|los|las|el|mes|mis|pour|para)\b/g;
const SEPARATOR = /\s*[-–—]\s*|\s+(?:to|until|au|al|a|hasta)\s+/g;

const ORDINAL = "(?:st|nd|rd|th|er|º|°|o)?";
const DAY_MONTH = new RegExp(String.raw`^(\d{1,2})${ORDINAL}(?:\s+(${MONTH_NAMES})\.?)?(?:\s+(\d{4}))?$`);
const MONTH_DAY = new RegExp(String.raw`^(${MONTH_NAMES})\.?\s+(\d{1,2})${ORDINAL}(?:\s+(\d{4}))?$`);
const NUMERIC = /^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}|\d{2}))?\.?$/;
const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const MONTH = new RegExp(String.raw`^(${MONTH_NAMES})\.?(?:\s+(\d{4}))?$`);
/** Without "mar" (mardi, martes): before a number it's more likely March. */
const WEEKDAY = new RegExp(String.raw`\b(?:${[...WEEKDAYS].join("|")})\b\.?(?=\s*\d)`, "g");

/** A date with parts possibly missing: the "21" of "Dec 14 - 21". */
interface Loose {
  year: number | null;
  month: number | null;
  day: number;
}

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const fullYear = (y: string | undefined) => (y ? (y.length === 2 ? 2000 + Number(y) : Number(y)) : null);

function looseDate(text: string, order: DateOrder): Loose | null {
  let m = text.match(ISO);
  if (m) return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  m = text.match(NUMERIC);
  if (m) {
    const [day, month] = order === "dmy" ? [m[1], m[2]] : [m[2], m[1]];
    return { year: fullYear(m[3]), month: Number(month), day: Number(day) };
  }
  m = text.match(MONTH_DAY);
  if (m) return { year: fullYear(m[3]), month: MONTHS[m[1]!]!, day: Number(m[2]) };
  m = text.match(DAY_MONTH);
  if (m) return { year: fullYear(m[3]), month: m[2] ? MONTHS[m[2]]! : null, day: Number(m[1]) };
  return null;
}

/** The week a range of days stands for, or null if it isn't about a week long. */
function weekOfRange(from: Loose, to: Loose, year: number): string | null {
  const start = { ...from };
  const end = { ...to };
  // "14 - 21 Dec" and "Dec 14 - 21" write the month once; "Dec 29 - 4" runs into the next one.
  if (start.month === null && end.month !== null) start.month = start.day <= end.day ? end.month : ((end.month + 10) % 12) + 1;
  if (end.month === null && start.month !== null) end.month = start.day <= end.day ? start.month : (start.month % 12) + 1;
  if (start.month === null || end.month === null) return null;
  const crosses = end.month < start.month ? 1 : 0;
  const startYear = start.year ?? (end.year === null ? year : end.year - crosses);
  const first = validDate(startYear, start.month, start.day);
  const last = validDate(end.year ?? startYear + crosses, end.month, end.day);
  if (!first || !last) return null;
  const length = Math.round((fromIsoDate(last).getTime() - fromIsoDate(first).getTime()) / 86_400_000);
  if (length < 3 || length > 9) return null;
  // Its middle decides, so Monday to Monday and Sunday to Sunday both land on the week they mean.
  return pageFor("week", addDays(first, 3));
}

export function parseGoalHeading(text: string, order: DateOrder): GoalHeading | null {
  const original = tidy(text);
  if (!original || original.length > 120) return null;
  const whole = parsePeriod(original, order);
  if (whole) return { ...whole, rest: "" };
  // A title can follow: "Dec 14 - Dec 20: exams", "Week 51 (exams)".
  const titled = original.match(/^([^:(]+?)\s*(?::\s*(.+)|\((.+)\))$/);
  const period = titled && parsePeriod(titled[1]!, order);
  return period ? { ...period, rest: (titled[2] ?? titled[3])!.trim() } : null;
}

function parsePeriod(text: string, order: DateOrder): Omit<GoalHeading, "rest"> | null {
  const folded = foldText(text).replace(/,/g, " ");
  const aboutGoals = folded.search(GOAL_WORDS) >= 0;
  const aboutWeek = folded.search(WEEK_WORDS) >= 0;
  const line = tidy(folded.replace(GOAL_WORDS, " ").replace(FILLER, " ").replace(WEEKDAY, " "));
  // What's left once "Goals – 2026" or "Goals: December" loses its first word.
  const bare = tidy(line.replace(WEEK_WORDS, " ").replace(/^[\s:–—-]+|[\s:–—-]+$/g, ""));

  const number = line.match(/^(?:(\d{4})[- ]?)?(?:w|s|week|semaine|semana) ?(\d{1,2})(?: (\d{4}))?$/);
  if (number) {
    const written = number[1] ?? number[3];
    const page = (year: number) => {
      const key = `${written ?? year}-W${number[2]!.padStart(2, "0")}`;
      return isPage(key) ? key : null;
    };
    return { page, hasYear: !!written, explicit: true };
  }

  for (const separator of bare.matchAll(SEPARATOR)) {
    const from = looseDate(bare.slice(0, separator.index), order);
    const to = from && looseDate(bare.slice(separator.index + separator[0].length), order);
    if (from && to) return { page: (year) => weekOfRange(from, to, year), hasYear: from.year !== null || to.year !== null, explicit: true };
  }

  if (aboutWeek) {
    const day = looseDate(bare, order);
    if (!day || day.month === null) return null;
    const page = (year: number) => {
      const date = validDate(day.year ?? year, day.month!, day.day);
      return date && pageFor("week", date);
    };
    return { page, hasYear: day.year !== null, explicit: true };
  }

  const month = bare.match(MONTH);
  if (month) {
    const key = String(MONTHS[month[1]!]!).padStart(2, "0");
    return { page: (year) => `${month[2] ?? year}-${key}`, hasYear: !!month[2], explicit: aboutGoals };
  }
  if (/^(?:19|20)\d\d$/.test(bare)) return { page: () => bare, hasYear: true, explicit: aboutGoals };
  return null;
}

/**
 * The page a heading starts. Where no year is written it's the one that puts the heading
 * closest to the page before it, so a document can run past New Year in either direction.
 */
export function resolveGoalPage(heading: GoalHeading, previous: string | null, fallbackYear: number): string | null {
  if (heading.hasYear || !previous) return heading.page(fallbackYear);
  if (previous.length === 4) return heading.page(Number(previous));
  const time = (page: string) => fromIsoDate(firstDay(page)).getTime();
  const near = Number(previous.slice(0, 4));
  const distance = (page: string) => Math.abs(time(page) - time(previous));
  const pages = [near, near - 1, near + 1].map(heading.page).filter((p) => p !== null);
  return pages.sort((a, b) => distance(a) - distance(b))[0] ?? null;
}

/** A heading that mentions a date the parser couldn't place. */
export const mentionsPeriod = (text: string) =>
  new RegExp(String.raw`\b(?:${MONTH_NAMES})\b|\b(?:19|20)\d\d\b|\b\d{1,2}/\d{1,2}\b`).test(foldText(text));

const STRUCK = "s, del, strike";
const hasLetters = (text: string) => /[\p{L}\p{N}]/u.test(text);

/** Whether all the text in some nodes is inside an element matching a selector. */
function allWithin(nodes: Node[], selector: string): boolean {
  let any = false;
  const check = (node: Node, inside: boolean): boolean => {
    if (node.nodeType === 3) {
      if (!hasLetters(node.textContent ?? "")) return true;
      any = true;
      return inside;
    }
    const within = inside || (node.nodeType === 1 && (node as Element).matches(selector));
    return [...node.childNodes].every((child) => check(child, within));
  };
  return nodes.every((node) => check(node, false)) && any;
}

const isList = (node: Node | null | undefined): node is Element => node?.nodeName === "UL" || node?.nodeName === "OL";

/** A line right above a list, bold or just a few words, names a section of goals: make it a heading, so it shows in the outline. */
export const isGroupLabel = (el: Element) =>
  el.tagName === "P" && isList(el.nextElementSibling) && (allWithin([el], "strong, b") || /^[\p{L}\p{N}][^.:;!?…]{0,30}$/u.test(el.textContent!.trim()));

/**
 * Turns a list into checkboxes, ticked where the text is crossed out. Two kinds of item
 * stay plain: names of groups ("Misc:" with goals beneath) and placeholders ("…").
 */
export function goalList(list: Element): string {
  if (list.getAttribute("data-type") === "taskList") return list.outerHTML;
  const items: { goal: boolean; html: string }[] = [];
  for (const item of [...list.children]) {
    const own = [...item.childNodes].filter((n) => !isList(n));
    const nested = [...item.children].filter(isList);
    const text = own.map((n) => n.textContent ?? "").join("").trim();
    const done = allWithin(own, STRUCK);
    // "Guitar (3x week):" is a goal with a target, unlike "Misc:".
    const group = nested.length > 0 && !done && text.endsWith(":") && !/\d/.test(text);
    const goal = hasLetters(text) && !group;

    const holder = list.ownerDocument.createElement("div");
    holder.append(...own.map((n) => n.cloneNode(true)));
    // A ticked goal is already shown crossed out.
    if (goal && done) for (const el of [...holder.querySelectorAll(STRUCK)]) el.replaceWith(...el.childNodes);
    const label = holder.querySelector("p") ? holder.innerHTML : `<p>${holder.innerHTML}</p>`;
    const html = label + nested.map(goalList).join("");
    items.push({ goal, html: goal ? `<li data-type="taskItem" data-checked="${done}"><div>${html}</div></li>` : `<li>${html}</li>` });
  }
  // The editor's lists hold one kind of item, so neighbours of the same kind share a list.
  let html = "";
  items.forEach((item, i) => {
    if (items[i - 1]?.goal !== item.goal) html += item.goal ? '<ul data-type="taskList">' : "<ul>";
    html += item.html;
    if (items[i + 1]?.goal !== item.goal) html += "</ul>";
  });
  return html;
}
