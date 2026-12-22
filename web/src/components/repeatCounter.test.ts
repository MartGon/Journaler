// @vitest-environment happy-dom
import { Editor } from "@tiptap/core";
import { afterEach, expect, it } from "vitest";
import { journalExtensions } from "./EntryEditor";

let editor: Editor;
afterEach(() => editor.destroy());
const open = (markdown: string, page = "2026-W52", day: string | null = "2026-12-22") => {
  const element = document.body.appendChild(document.createElement("div"));
  editor = new Editor({ element, extensions: journalExtensions(null, null, "", { page, day: () => day }), content: markdown, contentType: "markdown" });
  return editor;
};
const counters = () => [...editor.view.dom.querySelectorAll(".repeat-counter")].map((c) => c.firstChild!.textContent + (c.hasAttribute("data-met") ? " met" : ""));
const add = (i = 0) => editor.view.dom.querySelectorAll<HTMLButtonElement>(".repeat-counter button")[i]!.click();

it("shows how many sessions are ticked, only next to repeating goals", () => {
  open("- [ ] Pull ups (3x week)\n  - [x] Monday\n  - [ ] Friday\n- [ ] Dentist\n- [ ] Read (once a week)\n  - [x] Sunday\n- [ ] Rent (1x month)");
  expect(counters()).toEqual(["1/3", "1/1 met"]);
});

it("adds a ticked session named after the day, with the cursor ready for details", () => {
  open("- [ ] Pull ups (2x week)\n- [ ] Dentist");
  add();
  editor.commands.insertContent("3x8");
  expect(editor.getMarkdown().trim()).toBe("- [ ] Pull ups (2x week)\n  - [x] Tuesday: 3x8\n- [ ] Dentist");
  add();
  expect(editor.getMarkdown().trim()).toMatch(/^- \[ \] Pull ups \(2x week\)\n {2}- \[x\] Tuesday: 3x8\n {2}- \[x\] Tuesday: ?\n- \[ \] Dentist$/);
  expect(counters()).toEqual(["2/2 met"]);
  editor.commands.undo();
  expect(counters()).toEqual(["1/2"]);
});

it("uses the date on longer pages, and no name for another period", () => {
  open("- [ ] Visit (2x month)", "2026-12");
  add();
  expect(editor.getMarkdown()).toContain("- [x] Dec 22:");
  editor.destroy();
  open("- [ ] Run (2x week)", "2026-W40", null);
  add();
  editor.commands.insertContent("5 km");
  expect(editor.getMarkdown()).toContain("  - [x] 5 km");
});
