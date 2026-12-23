import type { Editor } from "@tiptap/react";
import { useEffect, useState, type KeyboardEvent } from "react";
import type { SpellChecker } from "../lib/spell/checker";
import { useFloatingMenu } from "../lib/useFloatingMenu";
import type { Misspelling } from "./SpellCheck";

export interface SpellMenuTarget extends Misspelling {
  x: number;
  y: number;
}

interface Props {
  editor: Editor;
  checker: SpellChecker;
  target: SpellMenuTarget;
  onAddWord: (word: string) => void;
  onClose: () => void;
}

/** Suggestions for a misspelled word, opened by right-click (or tap on touch screens). */
export function SpellMenu({ editor, checker, target, onAddWord, onClose }: Props) {
  const [suggestions, setSuggestions] = useState<string[] | null>(null);
  const { ref, position } = useFloatingMenu(target, onClose, { content: suggestions });

  useEffect(() => {
    let live = true;
    checker
      .suggest(target.word)
      .then((s) => live && setSuggestions(s))
      .catch(() => live && setSuggestions([]));
    return () => {
      live = false;
    };
  }, [checker, target.word]);

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [ref, suggestions]);

  const replace = (text: string) => {
    // Only replace if the word is still where it was.
    if (editor.state.doc.textBetween(target.from, target.to) === target.word) {
      editor.chain().focus().insertContentAt({ from: target.from, to: target.to }, text).run();
    }
    onClose();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  };

  return (
    <div ref={ref} className="spell-menu" role="menu" aria-label={`Spelling: ${target.word}`} style={position} onKeyDown={onKeyDown}>
      {suggestions === null ? (
        <p className="spell-menu-note">Finding suggestions…</p>
      ) : suggestions.length === 0 ? (
        <p className="spell-menu-note">No suggestions</p>
      ) : (
        suggestions.map((s) => (
          <button key={s} type="button" role="menuitem" className="spell-menu-item suggestion" onClick={() => replace(s)}>
            {s}
          </button>
        ))
      )}
      <hr />
      <button
        type="button"
        role="menuitem"
        className="spell-menu-item"
        onClick={() => {
          onAddWord(target.word);
          onClose();
        }}
      >
        Add “{target.word}” to dictionary
      </button>
      <button
        type="button"
        role="menuitem"
        className="spell-menu-item"
        onClick={() => {
          checker.ignore(target.word);
          onClose();
        }}
      >
        Ignore for now
      </button>
    </div>
  );
}
