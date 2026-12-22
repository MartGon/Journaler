import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { fromIsoDate, locale } from "../lib/dates";
import { rateOn, type Rate } from "../lib/goals";
import { pageKind } from "../lib/pages";

/** The goal page being edited, and the day a new session is for (null leaves it unnamed). */
export interface RepeatOptions {
  page: string;
  day: () => string | null;
}

const counterKey = new PluginKey<DecorationSet>("repeatCounter");

/** Shows "2/3" after goals like "Pull ups (3x week)", with a button that adds a session beneath. */
export const RepeatCounter = Extension.create<{ repeats: RepeatOptions | null }>({
  name: "repeatCounter",
  addOptions() {
    return { repeats: null };
  },
  addProseMirrorPlugins() {
    const { repeats } = this.options;
    if (!repeats) return [];
    return [
      new Plugin<DecorationSet>({
        key: counterKey,
        state: {
          init: (_, state) => counters(state, repeats),
          apply: (tr, old, _before, state) => (tr.docChanged ? counters(state, repeats) : old),
        },
        props: { decorations: (state) => counterKey.getState(state) },
      }),
    ];
  },
});

function counters(state: EditorState, options: RepeatOptions): DecorationSet {
  const decorations: Decoration[] = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name !== "taskItem") return true;
    const rate = rateOn(options.page, node.firstChild?.textContent ?? "");
    if (!rate) return true;
    const count = sessions(node);
    // The end of the goal's own line.
    const end = pos + node.firstChild!.nodeSize;
    decorations.push(
      Decoration.widget(end, (view, getPos) => counter(view, getPos, rate, count, options), {
        side: 1,
        key: `${rate.name}:${count}/${rate.times}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
    return false; // what's beneath are its sessions
  });
  return DecorationSet.create(state.doc, decorations);
}

function sessions(goal: PMNode): number {
  let count = 0;
  goal.descendants((node) => {
    if (node.type.name === "taskItem" && node.attrs.checked && node.textContent.trim()) count++;
  });
  return count;
}

function counter(view: EditorView, getPos: () => number | undefined, rate: Rate, count: number, options: RepeatOptions): HTMLElement {
  const dom = document.createElement("span");
  dom.className = "repeat-counter";
  dom.contentEditable = "false";
  dom.toggleAttribute("data-met", count >= rate.times);
  const value = document.createElement("span");
  value.textContent = `${count}/${rate.times}`;
  value.title = `${count} of ${rate.times} times this ${rate.per}`;
  const add = document.createElement("button");
  add.type = "button";
  add.textContent = "+";
  add.title = "Log a session";
  add.setAttribute("aria-label", `Log a session of ${rate.name}, ${count} of ${rate.times} done`);
  add.addEventListener("mousedown", (e) => e.preventDefault()); // keep the cursor where it is
  add.addEventListener("click", () => {
    const pos = getPos();
    if (pos !== undefined && view.editable) addSession(view, pos, options);
  });
  dom.append(value, add);
  return dom;
}

/** Adds a ticked item named after the day beneath the goal at `pos`, ready for details to be typed. */
export function addSession(view: EditorView, pos: number, options: RepeatOptions) {
  const { state } = view;
  const { taskItem, taskList, paragraph } = state.schema.nodes;
  const $pos = state.doc.resolve(pos);
  const goal = $pos.node(-1);
  const day = options.day();
  const label = day ? `${dayLabel(day, options.page)}: ` : "";
  const session = taskItem!.create({ checked: true }, paragraph!.create(null, label ? state.schema.text(label) : null));

  // After the last session there is, or as a new list at the end of the goal.
  let at = $pos.end(-1);
  let inList = false;
  goal.forEach((child, offset) => {
    if (child.type !== taskList) return;
    at = $pos.start(-1) + offset + child.nodeSize - 1;
    inList = true;
  });
  const tr = state.tr.insert(at, inList ? session : taskList!.create(null, session));
  const cursor = at + (inList ? 2 : 3) + label.length;
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, cursor)).scrollIntoView());
  view.focus();
}

/** "Tuesday" within a week, "Dec 22" on longer pages. */
function dayLabel(day: string, page: string): string {
  const format: Intl.DateTimeFormatOptions = pageKind(page) === "week" ? { weekday: "long" } : { day: "numeric", month: "short" };
  const label = fromIsoDate(day).toLocaleDateString(locale(), format);
  return label.charAt(0).toUpperCase() + label.slice(1);
}
