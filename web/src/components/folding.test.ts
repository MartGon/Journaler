// @vitest-environment happy-dom
import { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearFolds, savedFolds } from "../lib/folds";
import { journalExtensions } from "./EntryEditor";

let editor: Editor | undefined;
beforeEach(() => localStorage.clear());
afterEach(() => editor?.destroy());
const PAGE = "2026-12-23";
const open = (markdown: string, page: string | null = PAGE) => {
  editor?.destroy();
  const element = document.body.appendChild(document.createElement("div"));
  return (editor = new Editor({ element, extensions: journalExtensions(null, null, "", null, page), content: markdown, contentType: "markdown" }));
};
const line = (text: string) => [...editor!.view.dom.querySelectorAll<HTMLElement>(".foldable")].find((e) => e.textContent!.startsWith(text))!;
const click = (text: string, altKey = false) => line(text).querySelector("button")!.dispatchEvent(new MouseEvent("click", { altKey, bubbles: true }));
/** Text of the blocks that show, in order. */
const shown = () => [...editor!.view.dom.querySelectorAll("p, h1, h2, h3")].filter((e) => !e.closest(".fold-hidden") && e.textContent).map((e) => e.textContent);
const cursorAfter = (text: string) => {
  let at = 0;
  editor!.state.doc.descendants((node, pos) => void (node.isText && node.text === text && (at = pos + text.length)));
  editor!.commands.setTextSelection(at);
};

const HEADINGS = "Intro\n\n# Trip\n\nLeft early\n\n## Lake\n\nSwam\n\n## Dinner\n\nPizza\n\n# Work\n\nMeeting";
const LIST = "- Home\n  - Kitchen\n    - Paint\n  - Garden\n    - Weeds\n- Health\n  - Run\n- Plain";

describe("collapsing", () => {
  it("hides what's under a heading, up to the next of its level", () => {
    const e = open(HEADINGS);
    click("Trip");
    expect(shown()).toEqual(["Intro", "Trip", "Work", "Meeting"]);
    click("Trip");
    click("Lake");
    expect(shown()).toEqual(["Intro", "Trip", "Left early", "Lake", "Dinner", "Pizza", "Work", "Meeting"]);
    expect(e.getMarkdown().trim()).toBe(HEADINGS);
  });

  it("hides the lists inside an item, and all items at the same depth with Alt", () => {
    const e = open(LIST);
    click("Home");
    expect(shown()).toEqual(["Home", "Health", "Run", "Plain"]);
    click("Home");
    click("Kitchen", true);
    expect(shown()).toEqual(["Home", "Kitchen", "Garden", "Health", "Run", "Plain"]);
    click("Home", true);
    expect(shown()).toEqual(["Home", "Health", "Plain"]);
    click("Health", true);
    expect(shown()).toEqual(["Home", "Kitchen", "Garden", "Health", "Run", "Plain"]);
    expect(e.getMarkdown().trim()).toBe(LIST);
  });

  it("works for checklists, and only where there's something to hide", () => {
    open("- [ ] Move\n  - [x] Boxes\n- [ ] Rest\n\n# Empty\n\n# Last\n\nText");
    expect([...editor!.view.dom.querySelectorAll(".foldable")].map((e) => e.textContent)).toEqual(["Move", "Last"]);
    click("Move");
    expect(shown()).toEqual(["Move", "Rest", "Empty", "Last", "Text"]);
  });

  it("never leaves the cursor out of sight", () => {
    const e = open(HEADINGS);
    cursorAfter("Swam");
    click("Trip");
    expect(e.state.selection.$head.parent.textContent).toBe("Trip");
    expect(shown()).not.toContain("Swam");
    cursorAfter("Swam"); // as the outline or undo would
    expect(shown()).toContain("Swam");
  });

  it("opens rather than typing or deleting into hidden text", () => {
    const e = open(HEADINGS);
    click("Work");
    cursorAfter("Work");
    e.commands.splitBlock();
    expect(shown()).toContain("Meeting");
    e.commands.undo();
    click("Work");
    cursorAfter("Work");
    e.view.someProp("handleKeyDown", (f) => f(e.view, new KeyboardEvent("keydown", { key: "Delete" })));
    expect(shown()).toContain("Meeting");
    expect(e.getMarkdown().trim()).toBe(HEADINGS);
  });

  it("stays collapsed while writing elsewhere, and when the page is opened again", () => {
    const e = open(HEADINGS);
    click("Lake");
    e.commands.insertContentAt(1, "New ");
    expect(shown()).not.toContain("Swam");
    const markdown = e.getMarkdown();
    open(markdown);
    expect(shown()).not.toContain("Swam");
    open(markdown, "2026-12-24");
    expect(shown()).toContain("Swam");
  });

  it("starts expanded if the page changed shape elsewhere, and stores no text", () => {
    open(HEADINGS);
    click("Lake");
    expect(localStorage.getItem("journaler:folds")).toBe('{"2026-12-23":{"of":4,"folded":[1]}}');
    open(`# New\n\nText\n\n${HEADINGS}`);
    expect(shown()).toContain("Swam");
    clearFolds();
    expect(savedFolds(PAGE, 4)).toEqual([]);
  });

  it("shows everything for search without forgetting, and toggles from the keyboard", async () => {
    const e = open(HEADINGS);
    cursorAfter("Swam");
    e.commands.toggleFold();
    await Promise.resolve();
    expect(shown()).not.toContain("Swam");
    e.commands.expandAll();
    expect(shown()).toContain("Swam");
    open(HEADINGS);
    expect(shown()).not.toContain("Swam");
  });

  it("isn't there where nothing is edited", () => {
    open(HEADINGS, null);
    expect(editor!.view.dom.querySelector(".fold-button")).toBeNull();
  });
});
