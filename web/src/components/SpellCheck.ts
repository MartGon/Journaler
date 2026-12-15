import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { SpellChecker } from "../lib/spell/checker";
import { tokenize } from "../lib/spell/tokenize";

export interface Misspelling {
  word: string;
  from: number;
  to: number;
}

export const spellKey = new PluginKey<DecorationSet>("spellcheck");

/** Marks whose text is not prose and shouldn't be spell-checked. */
const SKIP_MARKS = new Set(["code", "link"]);

/**
 * Underlines words that no enabled dictionary accepts. The word under the cursor is
 * left alone while you're typing it, so half-written words don't flash red.
 */
function buildDecorations(state: EditorState, checker: SpellChecker): DecorationSet {
  if (!checker.enabled) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  const cursor = state.selection.empty ? state.selection.from : -1;

  state.doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") return false;
    if (!node.isTextblock) return true;
    const { text, skip } = flatten(node);
    const start = pos + 1;
    for (const token of tokenize(text)) {
      const from = start + token.start;
      const to = start + token.end;
      if (cursor >= from && cursor <= to) continue;
      if (skip.some(([a, b]) => token.start < b && token.end > a)) continue;
      if (checker.isCorrect(token.word) === false) {
        decorations.push(Decoration.inline(from, to, { class: "misspelled" }, { word: token.word } satisfies Pick<Misspelling, "word">));
      }
    }
    return false;
  });
  return DecorationSet.create(state.doc, decorations);
}

/** A textblock's text with one placeholder character per inline leaf, so offsets map 1:1 to positions. */
function flatten(block: PMNode): { text: string; skip: [number, number][] } {
  let text = "";
  const skip: [number, number][] = [];
  block.forEach((child) => {
    if (child.isText) {
      if (child.marks.some((m) => SKIP_MARKS.has(m.type.name))) skip.push([text.length, text.length + child.text!.length]);
      text += child.text;
    } else {
      text += "\uFFFC".repeat(child.nodeSize);
    }
  });
  return { text, skip };
}

/** The misspelling at a document position, if any. */
export function misspellingAt(view: EditorView, pos: number): Misspelling | null {
  const set = spellKey.getState(view.state);
  const found = set?.find(pos, pos)[0];
  if (!found) return null;
  return { word: (found.spec as { word: string }).word, from: found.from, to: found.to };
}

export const SpellCheck = Extension.create<{ checker: SpellChecker | null }>({
  name: "spellCheck",
  addOptions() {
    return { checker: null };
  },
  addProseMirrorPlugins() {
    const checker = this.options.checker;
    if (!checker) return [];
    return [
      new Plugin<DecorationSet>({
        key: spellKey,
        state: {
          init: (_, state) => buildDecorations(state, checker),
          apply: (tr, old, _oldState, newState) =>
            tr.docChanged || tr.selectionSet || tr.getMeta(spellKey) ? buildDecorations(newState, checker) : old.map(tr.mapping, tr.doc),
        },
        props: {
          decorations: (state) => spellKey.getState(state),
        },
        // Redraw when the worker answers, or when settings or the dictionary change.
        view: (view) => {
          let frame = 0;
          const unsubscribe = checker.subscribe(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
              if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(spellKey, true).setMeta("addToHistory", false));
            });
          });
          return {
            destroy: () => {
              cancelAnimationFrame(frame);
              unsubscribe();
            },
          };
        },
      }),
    ];
  },
});
