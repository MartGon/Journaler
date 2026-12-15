import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { findAll, fold } from "../lib/search";

/*
 * Highlights search terms in the open entry (after opening a search result). Matching
 * uses the same accent- and case-insensitive folding as the search itself.
 */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    searchHighlight: {
      /** Folded terms to highlight; an empty list clears the highlights. */
      setSearchTerms: (terms: string[]) => ReturnType;
    };
  }
}

interface State {
  terms: string[];
  decorations: DecorationSet;
}

export const searchKey = new PluginKey<State>("searchHighlight");

function build(doc: PMNode, terms: string[]): DecorationSet {
  if (terms.length === 0) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // One placeholder per inline leaf keeps text offsets aligned with positions.
    let text = "";
    node.forEach((child) => (text += child.isText ? child.text : "￼".repeat(child.nodeSize)));
    const { folded, map } = fold(text);
    for (const [s, e] of findAll(folded, terms)) {
      decorations.push(Decoration.inline(pos + 1 + map[s]!, pos + 1 + map[e]!, { class: "search-hit" }));
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

export const SearchHighlight = Extension.create({
  name: "searchHighlight",

  addCommands() {
    return {
      setSearchTerms:
        (terms) =>
        ({ tr, dispatch }) => {
          if (dispatch) dispatch(tr.setMeta(searchKey, terms));
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<State>({
        key: searchKey,
        state: {
          init: () => ({ terms: [], decorations: DecorationSet.empty }),
          apply(tr, value, _old, state) {
            const terms = tr.getMeta(searchKey) as string[] | undefined;
            if (terms) return { terms, decorations: build(state.doc, terms) };
            if (tr.docChanged && value.terms.length) return { terms: value.terms, decorations: build(state.doc, value.terms) };
            return value;
          },
        },
        props: {
          decorations: (state) => searchKey.getState(state)?.decorations,
        },
      }),
    ];
  },
});
