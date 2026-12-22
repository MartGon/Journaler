// @vitest-environment happy-dom
import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { journalExtensions } from "../components/EntryEditor";
import { carryOver, countGoals, previousPage } from "./carryOver";

const week = [
  "## Health",
  "- [ ] Dentist: get the tooth checked\n- [x] Mindfulness (5x week)\n  - Monday: 15 min",
  "## Hobbies",
  "- [ ] Pull ups (3x week)\n  - Monday: 3x8\n  - [x] Buy chalk\n  - [ ] Try 12 kg",
  "A note about the week.",
  "**Misc**",
  "- Gaming club\n  - [ ] Make the poster\n- Just a remark",
  "## Relationships",
].join("\n\n");

describe("goal pages", () => {
  it("round-trips checkboxes, with goals and notes nested under them", () => {
    const editor = new Editor({ extensions: journalExtensions(null), content: week, contentType: "markdown" });
    expect(editor.getMarkdown().trim()).toBe(week);
    editor.destroy();
  });

  it("carries unfinished goals, keeping sections and leaving notes behind", () => {
    const { markdown, goals } = carryOver(week, "unfinished");
    expect(markdown).toBe(
      [
        "## Health",
        "- [ ] Dentist: get the tooth checked",
        "## Hobbies",
        "- [ ] Pull ups (3x week)\n  - [ ] Try 12 kg",
        "**Misc**",
        "- Gaming club\n  - [ ] Make the poster",
        "## Relationships",
      ].join("\n\n"),
    );
    expect(goals).toBe(4);
  });

  it("carries every goal unticked for repeating ones", () => {
    const { markdown, goals } = carryOver(week, "all");
    expect(goals).toBe(6);
    expect(markdown).toContain("- [ ] Mindfulness (5x week)");
    expect(markdown).toContain("  - [ ] Buy chalk");
    expect(markdown).not.toMatch(/\[x\]|15 min|3x8|A note|remark/);
  });

  it("has nothing to carry when all is done or there are no checkboxes", () => {
    expect(carryOver("## Health\n\n- [x] Done", "unfinished")).toEqual({ markdown: "", goals: 0 });
    expect(carryOver("## Health\n\n- plain", "all")).toEqual({ markdown: "", goals: 0 });
  });

  it("finds the latest earlier page of the same kind", () => {
    const entries = ["2026-W53", "2026-W50", "2026-W40", "2026-12-14", "2026-11", "2025"].map((date) => ({ date }));
    expect(previousPage("2026-W52", entries)?.date).toBe("2026-W50");
    expect(previousPage("2027-W01", entries)?.date).toBe("2026-W53");
    expect(previousPage("2026-12", entries)?.date).toBe("2026-11");
    expect(previousPage("2025", entries)).toBeNull();
  });

  it("counts goals", () => {
    expect(countGoals(week)).toEqual({ done: 2, total: 6 });
    expect(countGoals("- plain\n- [ ] ")).toEqual({ done: 0, total: 0 });
  });
});
