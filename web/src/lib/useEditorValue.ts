import type { Editor } from "@tiptap/react";
import { useCallback, useRef, useSyncExternalStore } from "react";

/**
 * A value derived from the editor, kept up to date as it changes. The value must be
 * plain data: it's compared as JSON, so the component only re-renders when it differs.
 *
 * Used instead of TipTap's `useEditorState`, which keeps returning the previous editor's
 * value when `editor` is replaced, until something happens in the new one. Here every
 * day has its own editor, so that would show the last page's outline.
 */
export function useEditorValue<T>(editor: Editor | null, read: (editor: Editor) => T): T | null {
  const last = useRef<{ json: string; value: T | null }>({ json: "null", value: null });
  const subscribe = useCallback(
    (onChange: () => void) => {
      editor?.on("transaction", onChange);
      return () => void editor?.off("transaction", onChange);
    },
    [editor],
  );
  return useSyncExternalStore(subscribe, () => {
    const value = editor && read(editor);
    const json = JSON.stringify(value);
    if (json !== last.current.json) last.current = { json, value };
    return last.current.value;
  });
}
