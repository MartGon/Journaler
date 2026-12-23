import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { savedFolds, saveFolds } from "../lib/folds";

/*
 * Collapsing what's under a heading, or the lists inside a list item. It only changes what
 * is shown: the text, and so the Markdown, search and export, always hold everything.
 */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    folding: {
      /** Collapses or expands the innermost heading or list item the cursor is in. */
      toggleFold: () => ReturnType;
      expandAll: () => ReturnType;
    };
  }
}

/** Something that can be collapsed. */
export interface Foldable {
  /** Where the heading or list item starts. */
  pos: number;
  /** Its own line, which stays visible: positions around the heading or the item's first paragraph. */
  line: { from: number; to: number };
  /** What collapsing hides: whole blocks next to each other. */
  from: number;
  to: number;
  /** Things collapsed together with Alt+click: headings of a level, or items of a list at a depth. */
  group: string;
}

/** Whether there's anything to see, so that blank lines alone don't count. */
const hasContent = (node: PMNode): boolean => node.textContent.trim() !== "" || !(node.isTextblock || node.type.name.endsWith("List") || node.type.name.endsWith("Item"));

export function foldables(doc: PMNode): Foldable[] {
  const found: Foldable[] = [];
  /** `start`: position of the parent's content. `list`: the outermost list around it. */
  const visit = (parent: PMNode, start: number, list: string | null, depth: number) => {
    const blocks: { node: PMNode; pos: number }[] = [];
    parent.forEach((node, offset) => blocks.push({ node, pos: start + offset }));
    blocks.forEach(({ node, pos }, i) => {
      if (node.type.name === "heading") {
        let end = i + 1;
        while (end < blocks.length && !(blocks[end]!.node.type.name === "heading" && blocks[end]!.node.attrs.level <= node.attrs.level)) end++;
        if (blocks.slice(i + 1, end).some((b) => hasContent(b.node))) {
          const last = blocks[end - 1]!;
          const from = pos + node.nodeSize;
          found.push({ pos, line: { from: pos, to: from }, from, to: last.pos + last.node.nodeSize, group: `h${node.attrs.level}` });
        }
      } else if (node.type.name === "listItem" || node.type.name === "taskItem") {
        const first = node.firstChild!;
        const from = pos + 1 + first.nodeSize;
        const rest = node.content.cut(first.nodeSize);
        let content = false;
        rest.forEach((child) => (content ||= hasContent(child)));
        if (first.isTextblock && content) found.push({ pos, line: { from: pos + 1, to: from }, from, to: pos + node.nodeSize - 1, group: `${list}:${depth}` });
        visit(node, pos + 1, list, depth);
      } else if (!node.isTextblock && !node.isLeaf) {
        const isList = node.type.name.endsWith("List");
        visit(node, pos + 1, isList ? (list ?? `list${pos}`) : list, isList ? depth + 1 : depth);
      }
    });
  };
  visit(doc, 0, null, 0);
  return found.sort((a, b) => a.pos - b.pos);
}

interface FoldState {
  all: Foldable[];
  /** Positions of the collapsed ones. */
  folded: ReadonlySet<number>;
  decorations: DecorationSet;
}

/** `save: false` for a change made for the moment, such as showing search results. */
interface FoldChange {
  folded: ReadonlySet<number>;
  save: boolean;
}

export const foldKey = new PluginKey<FoldState>("folding");

function build(state: EditorState, all: Foldable[], folded: ReadonlySet<number>): FoldState {
  const decorations: Decoration[] = [];
  for (const item of all) {
    const closed = folded.has(item.pos);
    decorations.push(
      Decoration.node(item.line.from, item.line.to, { class: closed ? "foldable folded" : "foldable" }),
      Decoration.widget(item.line.to - 1, (view, getPos) => foldButton(view, getPos, closed), {
        side: 2,
        key: closed ? "fold-closed" : "fold-open",
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
    if (!closed) continue;
    const parent = state.doc.resolve(item.from);
    let pos = item.from;
    for (let i = parent.index(); pos < item.to; i++) {
      const size = parent.parent.child(i).nodeSize;
      decorations.push(Decoration.node(pos, pos + size, { class: "fold-hidden" }));
      pos += size;
    }
  }
  return { all, folded, decorations: DecorationSet.create(state.doc, decorations) };
}

function apply(tr: Transaction, old: FoldState, state: EditorState): FoldState {
  const change = tr.getMeta(foldKey) as FoldChange | undefined;
  if (!change && !tr.docChanged && !tr.selectionSet) return old;
  const all = tr.docChanged ? foldables(state.doc) : old.all;
  const folded = new Set<number>();
  if (change) for (const pos of change.folded) folded.add(pos);
  else {
    const existing = new Set(all.map((f) => f.pos));
    for (const pos of old.folded) {
      const { pos: now, deleted } = tr.mapping.mapResult(pos, 1);
      if (!deleted && existing.has(now)) folded.add(now);
    }
  }
  // The cursor is never out of sight: whatever put it there (typing, undo, the outline) opens the place.
  const { empty, head } = state.selection;
  if (empty) for (const f of all) if (folded.has(f.pos) && head >= f.from && head <= f.to) folded.delete(f.pos);
  if (!tr.docChanged && !change && folded.size === old.folded.size) return old;
  return build(state, all, folded);
}

function setFolded(view: EditorView, item: Foldable, closed: boolean, group: boolean) {
  const { all, folded } = foldKey.getState(view.state)!;
  const next = new Set(folded);
  for (const f of group ? all.filter((f) => f.group === item.group) : [item]) {
    if (closed) next.add(f.pos);
    else next.delete(f.pos);
  }
  const { tr } = view.state;
  // A cursor in what's about to be hidden waits at the end of the line that stays.
  const { from, to } = view.state.selection;
  const outermost = all.find((f) => next.has(f.pos) && to >= f.from && from <= f.to);
  if (closed && outermost) tr.setSelection(TextSelection.create(tr.doc, outermost.line.to - 1));
  view.dispatch(tr.setMeta(foldKey, { folded: next, save: true } satisfies FoldChange).setMeta("addToHistory", false));
}

const LONG_PRESS_MS = 500;

function foldButton(view: EditorView, getPos: () => number | undefined, closed: boolean): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "fold-button";
  button.setAttribute("aria-expanded", String(!closed));
  button.setAttribute("aria-label", closed ? "Expand" : "Collapse");
  button.title = `${closed ? "Expand" : "Collapse"} (Alt+click: everything at this level)`;
  const toggle = (group: boolean) => {
    const at = getPos();
    const item = foldKey.getState(view.state)?.all.find((f) => f.line.to - 1 === at);
    if (item) setFolded(view, item, !closed, group);
  };
  // Touch screens have no Alt key: holding the button does the same.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held = false;
  const stop = () => clearTimeout(timer);
  button.addEventListener("pointerdown", (e) => {
    held = false;
    if (e.pointerType === "mouse") return;
    timer = setTimeout(() => {
      held = true;
      toggle(true);
    }, LONG_PRESS_MS);
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) button.addEventListener(type, stop);
  button.addEventListener("mousedown", (e) => e.preventDefault()); // keep the cursor where it is
  button.addEventListener("contextmenu", (e) => e.preventDefault());
  button.addEventListener("click", (e) => {
    stop();
    if (!held) toggle(e.altKey);
  });
  // The wrapper stays in the line, for the "…" after the text of a collapsed one.
  const wrapper = document.createElement("span");
  wrapper.className = "fold";
  wrapper.contentEditable = "false";
  wrapper.append(button);
  return wrapper;
}

/** `page` names what's edited, for remembering what is collapsed. Without one there's no collapsing. */
export const Folding = Extension.create<{ page: string | null }>({
  name: "folding",

  addOptions() {
    return { page: null };
  },

  addCommands() {
    return {
      toggleFold:
        () =>
        ({ state, view, dispatch }) => {
          const fold = foldKey.getState(state);
          const { head } = state.selection;
          // The last that starts before the cursor and reaches it is the innermost.
          const item = fold?.all.filter((f) => f.pos < head && head <= f.to).at(-1);
          if (!fold || !item) return false;
          // After the commands' own transaction, which this one would otherwise be built beside.
          if (dispatch) queueMicrotask(() => !view.isDestroyed && setFolded(view, item, !fold.folded.has(item.pos), false));
          return true;
        },
      expandAll:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) dispatch(tr.setMeta(foldKey, { folded: new Set(), save: false } satisfies FoldChange));
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return { "Mod-Alt-.": () => this.editor.commands.toggleFold() };
  },

  addProseMirrorPlugins() {
    const { page } = this.options;
    if (!page) return [];
    let unsaved = false;
    return [
      new Plugin<FoldState>({
        key: foldKey,
        state: {
          init(_, state) {
            const all = foldables(state.doc);
            const saved = savedFolds(page, all.length);
            return build(state, all, new Set(all.filter((_f, i) => saved.includes(i)).map((f) => f.pos)));
          },
          apply(tr, old, _before, state) {
            const next = apply(tr, old, state);
            const change = tr.getMeta(foldKey) as FoldChange | undefined;
            if (next !== old && change?.save !== false) unsaved = true;
            return next;
          },
        },
        view: () => ({
          update(view) {
            if (!unsaved) return;
            unsaved = false;
            const { all, folded } = foldKey.getState(view.state)!;
            saveFolds(
              page,
              all.length,
              all.flatMap((f, i) => (folded.has(f.pos) ? [i] : [])),
            );
          },
        }),
        props: {
          decorations: (state) => foldKey.getState(state)?.decorations,
          handleKeyDown(view, event) {
            // Deleting forwards from a collapsed line would pull hidden text into it: open it instead.
            if (event.key !== "Delete" || !view.state.selection.empty) return false;
            const { all, folded } = foldKey.getState(view.state)!;
            const item = all.find((f) => folded.has(f.pos) && f.line.to - 1 === view.state.selection.head);
            if (!item) return false;
            setFolded(view, item, false, false);
            return true;
          },
        },
      }),
    ];
  },
});
