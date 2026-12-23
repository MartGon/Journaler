import type { Editor } from "@tiptap/react";
import { useRef, type ReactNode } from "react";
import type { ImageStore } from "../lib/images";
import { canLink, requestLinkForm } from "../lib/links";
import { useEditorValue } from "../lib/useEditorValue";
import { Icon, type IconName } from "./Icon";
import { imageFiles, insertImages } from "./JournalImage";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl+";

interface ButtonProps {
  label: string;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}

function ToolButton({ label, shortcut, active, disabled, onClick, children }: ButtonProps) {
  return (
    <button
      type="button"
      className="tool"
      aria-label={label}
      aria-pressed={active}
      title={shortcut ? `${label} (${shortcut})` : label}
      disabled={disabled}
      // Keep focus (and the selection) in the editor.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

interface ToolbarProps {
  editor: Editor | null;
  imageStore: ImageStore;
  onError: (message: string) => void;
}

export function Toolbar({ editor, imageStore, onError }: ToolbarProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const state = useEditorValue(editor, (editor) => ({
    h1: editor.isActive("heading", { level: 1 }),
    h2: editor.isActive("heading", { level: 2 }),
    h3: editor.isActive("heading", { level: 3 }),
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    link: editor.isActive("link"),
    canLink: canLink(editor),
    bullet: editor.isActive("bulletList"),
    ordered: editor.isActive("orderedList"),
    tasks: editor.isActive("taskList"),
    quote: editor.isActive("blockquote"),
    canUndo: editor.can().undo(),
    canRedo: editor.can().redo(),
  }));

  if (!editor || !state) return <div className="toolbar" aria-hidden />;
  const chain = () => editor.chain().focus();
  const heading = (level: 1 | 2 | 3, icon: IconName, active: boolean) => (
    <ToolButton label={`Heading ${level}`} shortcut={`${mod}Alt+${level}`} active={active} onClick={() => chain().toggleHeading({ level }).run()}>
      <Icon name={icon} />
    </ToolButton>
  );

  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      {heading(1, "h1", state.h1)}
      {heading(2, "h2", state.h2)}
      {heading(3, "h3", state.h3)}
      <span className="tool-sep" />
      <ToolButton label="Bold" shortcut={`${mod}B`} active={state.bold} onClick={() => chain().toggleBold().run()}>
        <Icon name="bold" />
      </ToolButton>
      <ToolButton label="Italic" shortcut={`${mod}I`} active={state.italic} onClick={() => chain().toggleItalic().run()}>
        <Icon name="italic" />
      </ToolButton>
      <ToolButton label="Link" active={state.link} disabled={!state.canLink} onClick={() => requestLinkForm(editor)}>
        <Icon name="link" />
      </ToolButton>
      <span className="tool-sep" />
      <ToolButton label="Bulleted list" shortcut={`${mod}Shift+8`} active={state.bullet} onClick={() => chain().toggleBulletList().run()}>
        <Icon name="bullets" />
      </ToolButton>
      <ToolButton label="Numbered list" shortcut={`${mod}Shift+7`} active={state.ordered} onClick={() => chain().toggleOrderedList().run()}>
        <Icon name="numbers" />
      </ToolButton>
      <ToolButton label="Checklist" shortcut={`${mod}Shift+9`} active={state.tasks} onClick={() => chain().toggleTaskList().run()}>
        <Icon name="checklist" />
      </ToolButton>
      <ToolButton label="Quote" shortcut={`${mod}Shift+B`} active={state.quote} onClick={() => chain().toggleBlockquote().run()}>
        <Icon name="quote" />
      </ToolButton>
      <ToolButton label="Insert image" onClick={() => fileInput.current?.click()}>
        <Icon name="image" />
      </ToolButton>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = imageFiles(e.target.files);
          e.target.value = "";
          if (files.length) void insertImages(editor, imageStore, files).then((errors) => errors.length && onError(errors.join(" ")));
        }}
      />
      <span className="tool-sep" />
      <ToolButton label="Undo" shortcut={`${mod}Z`} disabled={!state.canUndo} onClick={() => chain().undo().run()}>
        <Icon name="undo" />
      </ToolButton>
      <ToolButton label="Redo" shortcut={isMac ? "⌘⇧Z" : "Ctrl+Y"} disabled={!state.canRedo} onClick={() => chain().redo().run()}>
        <Icon name="redo" />
      </ToolButton>
    </div>
  );
}
