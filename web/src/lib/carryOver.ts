import { Editor, type JSONContent } from "@tiptap/core";
import { journalExtensions } from "../components/EntryEditor";
import { rateOn } from "./goals";
import { comparePages, pageKind } from "./pages";

/*
 * Starting a goal page from the previous one. Goals are checkboxes; everything else on
 * a page is either structure (headings and labels that group goals), which is kept, or
 * notes about how that period went ("Monday: 15 min"), which stay behind. Goals that
 * repeat ("Pull ups (3x week)") always come along, starting again from zero.
 */

export type CarryMode =
  /** Goals not ticked yet, and those that repeat. */
  | "unfinished"
  /** Every goal, unticked: for goals that repeat. */
  | "all";

export interface CarriedPage {
  markdown: string;
  goals: number;
  /** How many of them repeat. */
  repeating: number;
}

/** `page` is the one the Markdown is from. */
export function carryOver(markdown: string, page: string, mode: CarryMode): CarriedPage {
  const editor = new Editor({ extensions: journalExtensions(null), content: markdown, contentType: "markdown" });
  try {
    let goals = 0;
    let repeating = 0;

    const keepItem = (item: JSONContent): JSONContent | null => {
      const [label, ...rest] = item.content ?? [];
      const nested = () => rest.map(keepList).filter((n) => n !== null);
      if (item.type === "taskItem") {
        if (rateOn(page, textOf(label))) {
          goals++;
          repeating++;
          return { ...item, attrs: { ...item.attrs, checked: false }, content: [label!] }; // its sessions stay behind
        }
        // A finished goal takes its sub-goals with it.
        if (mode === "unfinished" && item.attrs?.checked) return null;
        if (!hasText(label)) return null;
        goals++;
        return { ...item, attrs: { ...item.attrs, checked: false }, content: [label!, ...nested()] };
      }
      // A plain item survives only to hold the goals beneath it.
      const kept = nested();
      return kept.length > 0 ? { ...item, content: [label!, ...kept] } : null;
    };
    const keepList = (node: JSONContent): JSONContent | null => {
      if (!isList(node)) return null;
      const items = (node.content ?? []).map(keepItem).filter((n) => n !== null);
      return items.length > 0 ? { ...node, content: items } : null;
    };

    const blocks = editor.getJSON().content ?? [];
    const lists = blocks.map(keepList);
    const content = blocks.flatMap((block, i) => {
      if (lists[i]) return [lists[i]];
      if (block.type === "heading") return [block];
      // A paragraph right above a list of goals is its label.
      return block.type === "paragraph" && hasText(block) && lists[i + 1] ? [block] : [];
    });
    if (goals === 0) return { markdown: "", goals: 0, repeating: 0 };
    editor.commands.setContent({ type: "doc", content });
    return { markdown: editor.getMarkdown().trim(), goals, repeating };
  } finally {
    editor.destroy();
  }
}

const isList = (node: JSONContent) => node.type === "taskList" || node.type === "bulletList" || node.type === "orderedList";
const textOf = (node: JSONContent | undefined): string => (node ? (node.text ?? "") + (node.content ?? []).map(textOf).join("") : "");
const hasText = (node: JSONContent | undefined): boolean => !!node && (!!node.text?.trim() || (node.content ?? []).some(hasText));

/** The latest page of the same kind before this one: a skipped week doesn't break the chain. */
export function previousPage<T extends { date: string }>(page: string, entries: T[]): T | null {
  const earlier = entries.filter((e) => pageKind(e.date) === pageKind(page) && comparePages(e.date, page) < 0);
  return earlier.sort((a, b) => comparePages(b.date, a.date))[0] ?? null;
}
