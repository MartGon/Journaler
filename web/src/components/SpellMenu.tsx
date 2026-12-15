import type { Editor } from "@tiptap/react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { SpellChecker } from "../lib/spell/checker";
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
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: target.x, top: target.y });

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

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(target.x, window.innerWidth - width - 8)),
      top: target.y + height + 8 > window.innerHeight ? Math.max(8, target.y - height - 4) : target.y + 4,
    });
  }, [target, suggestions]);

  useEffect(() => {
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event.type === "pointerdown" && ref.current?.contains(event.target as Node)) return;
      onClose();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [suggestions]);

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
