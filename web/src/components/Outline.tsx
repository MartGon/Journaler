import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import { readHeadings } from "./EntryEditor";

/** Table of contents for the open entry, built from its headings. */
export function Outline({ editor, onNavigate }: { editor: Editor | null; onNavigate?: () => void }) {
  const headings =
    useEditorState({
      editor,
      selector: ({ editor }) => (editor ? readHeadings(editor) : []),
      equalityFn: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    }) ?? [];

  const jump = (pos: number) => {
    if (!editor) return;
    editor.chain().focus().setTextSelection(pos + 1).run();
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ behavior: "smooth", block: "start" });
    onNavigate?.();
  };

  return (
    <nav className="outline" aria-label="Outline">
      <h2 className="sidebar-label">Outline</h2>
      {headings.length === 0 ? (
        <p className="muted small">Headings you add to this entry appear here.</p>
      ) : (
        <ul>
          {headings.map((h) => (
            <li key={h.pos} style={{ paddingInlineStart: `${(h.level - 1) * 0.85}rem` }}>
              <button type="button" className="outline-link" data-level={h.level} onClick={() => jump(h.pos)}>
                {h.text || <span className="muted">Untitled heading</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
