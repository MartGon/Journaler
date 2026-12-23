import { getMarkRange, type Editor } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import { TextSelection } from "@tiptap/pm/state";

/** A piece of the page that is, or is about to become, a link. */
export interface LinkRange {
  from: number;
  to: number;
  /** Null when it isn't a link yet. */
  href: string | null;
  text: string;
  /** Whether the text can be edited as one plain string (not when it spans paragraphs). */
  plain: boolean;
}

const SCHEMES = new Set(["http:", "https:", "mailto:", "tel:"]);

/** What to open for a link, or null for addresses that shouldn't be opened (scripts, broken ones). */
export function openableHref(href: string): string | null {
  try {
    const url = new URL(href);
    return SCHEMES.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/** Turns what was typed ("example.com", "me@example.com") into a link's address, or null if it can't be one. */
export function normalizeAddress(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  let href = text;
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(text)?.[0].toLowerCase();
  if (scheme && (SCHEMES.has(scheme) || text.includes("://"))) {
    if (!openableHref(text)) return null;
  } else if (/^[^@/:]+@[^@/:]+\.[^@/:]+$/.test(text)) {
    href = `mailto:${text}`;
  } else {
    href = `https://${text}`;
    try {
      const { hostname } = new URL(href);
      if (!hostname.includes(".") && hostname !== "localhost") return null;
    } catch {
      return null;
    }
  }
  // Brackets would end the address early in Markdown.
  return href.replace(/[()<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Text that Markdown makes a link of without being told, so removing the link wouldn't last. */
export const linksItself = (text: string) => /^((https?:\/\/|www\.)\S+|\S+@\S+\.\S+)$/i.test(text.trim());

/** The whole link at a position. */
export function linkAt(state: EditorState, pos: number): LinkRange | null {
  const range = getMarkRange(state.doc.resolve(pos), state.schema.marks.link!);
  if (!range) return null;
  const mark = state.doc.nodeAt(range.from)?.marks.find((m) => m.type.name === "link");
  if (!mark) return null;
  return { ...range, href: String(mark.attrs.href ?? ""), text: state.doc.textBetween(range.from, range.to), plain: true };
}

/** What the link button acts on: the link the cursor is in, else the selected text, else a new link here. */
export function linkTarget(state: EditorState): LinkRange {
  const { from, to, $from, $to } = state.selection;
  const link = linkAt(state, from);
  if (link && to <= link.to) return link;
  const plain = $from.sameParent($to) && $from.parent.isTextblock;
  return { from, to, href: null, text: state.doc.textBetween(from, to, " "), plain };
}

/** Whether links can go here (not in code). */
export const canLink = (editor: Editor) => !editor.isActive("codeBlock") && !editor.isActive("code");

export function applyLink(editor: Editor, range: LinkRange, href: string, text: string) {
  const { state } = editor;
  const type = state.schema.marks.link!;
  const link = type.create({ href });
  const tr = state.tr.setMeta("preventAutolink", true);
  let end = range.to;
  if (!range.plain || text === range.text) {
    tr.removeMark(range.from, range.to, type).addMark(range.from, range.to, link);
  } else {
    const marks = (state.doc.nodeAt(range.from)?.marks ?? []).filter((m) => m.type !== type && range.to > range.from);
    tr.replaceWith(range.from, range.to, state.schema.text(text, link.addToSet(marks)));
    end = range.from + text.length;
  }
  tr.setSelection(TextSelection.create(tr.doc, end));
  // What's typed next isn't part of the link.
  tr.setStoredMarks((tr.selection.$from.marks() ?? []).filter((m) => m.type !== type));
  editor.view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
}

export function removeLink(editor: Editor, range: LinkRange) {
  editor.view.dispatch(editor.state.tr.setMeta("preventAutolink", true).removeMark(range.from, range.to, editor.state.schema.marks.link!));
}

const EDIT_LINK = "journal-edit-link";

/** Asks the page's editor to show its link form; for the toolbar, which lives elsewhere. */
export const requestLinkForm = (editor: Editor) => void editor.view.dom.dispatchEvent(new Event(EDIT_LINK));

export function onLinkFormRequest(editor: Editor, listener: () => void): () => void {
  const { dom } = editor.view;
  dom.addEventListener(EDIT_LINK, listener);
  return () => dom.removeEventListener(EDIT_LINK, listener);
}
