import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ImageStore } from "../lib/images";
import type { SpellChecker } from "../lib/spell/checker";
import { applyLink, linkAt, linkTarget, onLinkFormRequest, openableHref, removeLink, type LinkRange } from "../lib/links";
import { JournalImage, imageFiles, insertImages } from "./JournalImage";
import { Folding } from "./Folding";
import { LinkDialog, LinkMenu, type LinkMenuTarget } from "./LinkMenu";
import { RepeatCounter, type RepeatOptions } from "./RepeatCounter";
import { SearchHighlight } from "./SearchHighlight";
import { SpellCheck, misspellingAt } from "./SpellCheck";
import { SpellMenu, type SpellMenuTarget } from "./SpellMenu";

export const GOALS_PLACEHOLDER = "Write your goals. Type [ ] and a space for a checkbox.";

export interface Heading {
  level: number;
  text: string;
  /** Document position of the heading node, for jumping to it. */
  pos: number;
}

export function readHeadings(editor: Editor): Heading[] {
  const headings: Heading[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      headings.push({ level: node.attrs.level as number, text: node.textContent, pos });
      return false;
    }
    // Headings only live at the top level (or inside blockquotes); skip into nothing else.
    return node.type.name === "doc" || node.type.name === "blockquote";
  });
  return headings;
}

/** Everything an entry document can contain. Shared with tests, so Markdown round-trips are checked against the real schema. */
export function journalExtensions(imageStore: ImageStore | null, spellChecker: SpellChecker | null = null, placeholder = "Start writing…", repeats: RepeatOptions | null = null, page: string | null = null) {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
      // Markdown has no underline; keep formatting to what round-trips.
      underline: false,
      link: { openOnClick: false, autolink: true, defaultProtocol: "https", markdownLinks: true },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    JournalImage.configure({ store: imageStore }),
    Markdown.configure({ indentation: { style: "space", size: 2 } }),
    Placeholder.configure({ placeholder }),
    SpellCheck.configure({ checker: spellChecker }),
    SearchHighlight,
    RepeatCounter.configure({ repeats }),
    Folding.configure({ page }),
  ];
}

interface Props {
  /** The page being written, for remembering what is collapsed on it. Read once. */
  page: string;
  initialMarkdown: string;
  imageStore: ImageStore;
  spellChecker: SpellChecker;
  onAddWord: (word: string) => void;
  onChange: (markdown: string) => void;
  onEditor: (editor: Editor | null) => void;
  onError: (message: string) => void;
  /** Search terms to highlight (folded), e.g. after opening a search result. */
  highlight?: string[];
  /** Shown while the page is empty. */
  placeholder?: string;
  /** On a goal page: counts repeating goals. Read once, when the editor is created. */
  repeats?: RepeatOptions;
  /** Names the text box for screen readers. */
  label?: string;
}

const touchScreen = () => window.matchMedia("(pointer: coarse)").matches;
const clickedLink = (event: Event) => (event.target instanceof Element ? event.target.closest<HTMLAnchorElement>(".prose a") : null);

/** The writing surface. Content is Markdown in and out; the user edits rich text. */
export function EntryEditor({ page, initialMarkdown, imageStore, spellChecker, onAddWord, onChange, onEditor, onError, highlight, placeholder, repeats, label = "Journal entry" }: Props) {
  // Paste/drop handlers are fixed when the editor is created; route them through a ref.
  const addFiles = useRef<(files: File[], pos?: number) => void>(() => {});
  const [menu, setMenu] = useState<SpellMenuTarget | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [linkMenu, setLinkMenu] = useState<LinkMenuTarget | null>(null);
  const closeLinkMenu = useCallback(() => setLinkMenu(null), []);
  const [linkForm, setLinkForm] = useState<LinkRange | null>(null);

  const editor = useEditor({
    extensions: journalExtensions(imageStore, spellChecker, placeholder, repeats, page),
    content: initialMarkdown,
    contentType: "markdown",
    editorProps: {
      // The browser's own checker handles one language at a time; use it only when ours is off.
      attributes: () => ({ class: "prose", spellcheck: spellChecker.enabled ? "false" : "true", "aria-label": label }),
      handleDOMEvents: {
        // Tapping a link while reading shows its menu, without bringing up the keyboard.
        mousedown: (view, event) => {
          if (view.hasFocus() || !touchScreen() || !clickedLink(event)) return false;
          event.preventDefault();
          return true;
        },
        click: (view, event) => {
          const element = clickedLink(event);
          const link = element && linkAt(view.state, view.posAtDOM(element, 0));
          if (!link?.href) return false;
          const href = openableHref(link.href);
          if ((event.ctrlKey || event.metaKey) && href) {
            event.preventDefault();
            window.open(href, "_blank", "noopener,noreferrer");
            return true;
          }
          // Selecting text by dragging also ends in a click.
          if (event.shiftKey || !view.state.selection.empty) return false;
          event.preventDefault();
          setLinkMenu({ ...link, href: link.href, x: event.clientX, y: event.clientY + 12 });
          return true;
        },
        contextmenu: (view, event) => {
          const pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
          const misspelling = pos && misspellingAt(view, pos.pos);
          if (!misspelling) return false;
          event.preventDefault();
          setMenu({ ...misspelling, x: event.clientX, y: event.clientY });
          return true;
        },
      },
      // Touch screens have no right-click: tapping a flagged word opens the menu.
      handleClick: (view, pos, event) => {
        if (!touchScreen()) return false;
        const misspelling = misspellingAt(view, pos);
        if (!misspelling) return false;
        setMenu({ ...misspelling, x: event.clientX, y: event.clientY + 12 });
        return false;
      },
      handlePaste: (_view, event) => {
        const files = imageFiles(event.clipboardData?.files);
        if (files.length === 0) return false;
        event.preventDefault();
        addFiles.current(files);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = imageFiles(event.dataTransfer?.files);
        if (moved || files.length === 0) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        addFiles.current(files, pos);
        return true;
      },
    },
    onUpdate: ({ editor }) => onChange(editor.getMarkdown()),
  });

  addFiles.current = (files, pos) => {
    if (!editor) return;
    void insertImages(editor, imageStore, files, pos).then((errors) => errors.length && onError(errors.join(" ")));
  };

  useEffect(() => {
    if (!editor) return;
    return onLinkFormRequest(editor, () => setLinkForm(linkTarget(editor.state)));
  }, [editor]);

  const terms = highlight?.join("\n") ?? "";
  useEffect(() => {
    if (!editor) return;
    editor.commands.setSearchTerms(terms ? terms.split("\n") : []);
    if (!terms) return;
    editor.commands.expandAll(); // a match may be in something collapsed
    // Bring the first match into view once the highlights are drawn.
    const id = requestAnimationFrame(() => editor.view.dom.querySelector(".search-hit")?.scrollIntoView({ block: "center" }));
    return () => cancelAnimationFrame(id);
  }, [editor, terms]);

  useEffect(() => {
    onEditor(editor);
    return () => onEditor(null);
  }, [editor, onEditor]);

  return (
    <>
      <EditorContent editor={editor} className="editor" />
      {menu && editor && <SpellMenu editor={editor} checker={spellChecker} target={menu} onAddWord={onAddWord} onClose={closeMenu} />}
      {linkMenu && editor && (
        <LinkMenu
          target={linkMenu}
          onEdit={() => {
            setLinkForm(linkMenu);
            closeLinkMenu();
          }}
          onRemove={() => {
            removeLink(editor, linkMenu);
            closeLinkMenu();
          }}
          onClose={closeLinkMenu}
        />
      )}
      {linkForm && editor && (
        <LinkDialog
          target={linkForm}
          onSave={(href, text) => {
            setLinkForm(null);
            applyLink(editor, linkForm, href, text);
          }}
          onClose={() => setLinkForm(null)}
        />
      )}
    </>
  );
}
