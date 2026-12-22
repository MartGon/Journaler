// @vitest-environment happy-dom
import { Editor } from "@tiptap/core";
import type { Editor as ReactEditor } from "@tiptap/react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { journalExtensions } from "./EntryEditor";
import { Outline } from "./Outline";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const editors: Editor[] = [];
const open = (markdown: string) => {
  const editor = new Editor({ extensions: journalExtensions(null), content: markdown, contentType: "markdown" });
  editors.push(editor);
  return editor as unknown as ReactEditor;
};
afterEach(() => editors.splice(0).forEach((e) => e.destroy()));

describe("outline", () => {
  it("follows the open page, even before anything happens in its editor", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const show = (editor: ReactEditor | null) => act(() => root.render(createElement(Outline, { editor })));
    const items = () => [...container.querySelectorAll("li")].map((li) => li.textContent);

    show(null);
    expect(items()).toEqual([]);
    const first = open("## Monday\n\nText");
    show(first);
    expect(items()).toEqual(["Monday"]);
    // Pages can be swapped directly or with nothing open in between.
    const second = open("## Tuesday\n\n### Evening");
    show(second);
    expect(items()).toEqual(["Tuesday", "Evening"]);
    show(null);
    expect(items()).toEqual([]);
    show(open("No headings"));
    expect(items()).toEqual([]);

    show(second);
    act(() => void second.commands.setContent("## Edited", { contentType: "markdown" }));
    expect(items()).toEqual(["Edited"]);
    act(() => root.unmount());
  });
});
