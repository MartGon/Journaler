import type { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import type { Archive } from "../lib/archive";
import { carryOver, previousPage, type CarriedPage } from "../lib/carryOver";
import { shortTitle } from "../lib/pages";
import { useEditorValue } from "../lib/useEditorValue";

interface Offer {
  from: string;
  unfinished: CarriedPage;
  all: CarriedPage;
}

/** On an empty goal page: offers to start from the previous one. Undo takes it back. */
export function CarryOver({ page, editor, archive }: { page: string; editor: Editor | null; archive: Archive }) {
  const empty = useEditorValue(editor, (e) => e.getMarkdown().trim() === "");
  const [offer, setOffer] = useState<Offer | null>(null);

  useEffect(() => {
    if (!empty) return;
    let live = true;
    archive
      .refresh()
      .then(({ entries }) => {
        const previous = previousPage(page, entries);
        if (!live) return;
        setOffer(previous && { from: previous.date, unfinished: carryOver(previous.markdown, previous.date, "unfinished"), all: carryOver(previous.markdown, previous.date, "all") });
      })
      // Only a convenience: without it the page is simply blank.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [empty, page, archive]);

  if (!empty || !editor || !offer || offer.all.goals === 0) return null;
  const { from, unfinished, all } = offer;
  const insert = ({ markdown }: CarriedPage) => editor.chain().setContent(markdown, { contentType: "markdown" }).focus("end").run();

  return (
    <div className="carry-over">
      <p className="small">
        {unfinished.goals > 0 ? `Start from ${shortTitle(from)}?${unfinished.repeating ? " Repeating goals start again from zero." : ""}` : `Everything from ${shortTitle(from)} is done. Repeat those goals?`}
      </p>
      <div className="carry-over-actions">
        {unfinished.goals > 0 && (
          <button type="button" className="button small primary" onClick={() => insert(unfinished)}>
            Carry over {unfinished.goals} {unfinished.repeating ? "unfinished or repeating" : "unfinished"}
          </button>
        )}
        {all.goals > unfinished.goals && (
          <button type="button" className="button small" title="For goals that repeat: copies every goal, unticked" onClick={() => insert(all)}>
            Copy all {all.goals}, unticked
          </button>
        )}
      </div>
    </div>
  );
}
