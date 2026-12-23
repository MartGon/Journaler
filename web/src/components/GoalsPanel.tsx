import type { Editor } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import type { Archive } from "../lib/archive";
import type { DayDetailsStore } from "../lib/dayDetails";
import type { ImageStore } from "../lib/images";
import type { Outbox } from "../lib/outbox";
import { periodTitle, shortTitle } from "../lib/pages";
import type { SpellChecker } from "../lib/spell/checker";
import { useEntry } from "../lib/useEntry";
import { CarryOver } from "./CarryOver";
import { ConflictDialog } from "./ConflictDialog";
import { EntryEditor, GOALS_PLACEHOLDER } from "./EntryEditor";
import { Icon } from "./Icon";

interface Props {
  /** The week's goal page. Mount with it as `key`. */
  page: string;
  /** The day beside it: sessions logged here are for that day. */
  day: string;
  dataKey: CryptoKey;
  username: string;
  outbox: Outbox;
  archive: Archive;
  dayDetails: DayDetailsStore;
  imageStore: ImageStore;
  spellChecker: SpellChecker;
  onAddWord: (word: string) => void;
  onError: (message: string) => void;
  onOpen: (page: string) => void;
  onClose: () => void;
}

/** The week's goals beside the day being written, editable in place. */
export function GoalsPanel(props: Props) {
  const { page, day, dataKey, username, outbox, archive, dayDetails, imageStore, spellChecker, onAddWord, onError, onOpen, onClose } = props;
  const { load, saveState, conflict, change, resolveConflict } = useEntry(page, dataKey, username, outbox);
  const [editor, setEditor] = useState<Editor | null>(null);
  const dayRef = useRef(day);
  dayRef.current = day;
  const loaded = load.status === "ready" ? load.markdown : null;
  useEffect(() => {
    if (loaded !== null) dayDetails.set(page, loaded);
  }, [dayDetails, page, loaded]);

  return (
    <aside className="goals-panel" aria-label="This week's goals">
      <header className="goals-panel-head">
        <button type="button" className="goals-panel-title" title="Open the week's page" aria-label={`Week goals, ${periodTitle(page)}`} onClick={() => onOpen(page)}>
          <span className="page-weekday">Week goals</span>
          <span>{shortTitle(page)}</span>
        </button>
        {(saveState === "offline" || saveState === "error") && (
          <span className="goals-panel-unsaved" title="Not on the server yet. Will retry.">
            <Icon name="cloudOff" size={14} />
          </span>
        )}
        <button type="button" className="icon-button" aria-label="Hide goals" onClick={onClose}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className="goals-panel-body">
        {load.status === "loading" && <p className="muted small">Decrypting…</p>}
        {load.status === "error" && <p className="form-error">{load.message}</p>}
        {load.status === "ready" && (
          <>
            <CarryOver page={page} editor={editor} archive={archive} />
            <EntryEditor
              key={load.generation}
              page={page}
              initialMarkdown={load.markdown}
              imageStore={imageStore}
              spellChecker={spellChecker}
              onAddWord={onAddWord}
              onChange={change}
              onEditor={setEditor}
              onError={onError}
              placeholder={GOALS_PLACEHOLDER}
              repeats={{ page, day: () => dayRef.current }}
              label="Week goals"
            />
          </>
        )}
      </div>
      {conflict && <ConflictDialog conflict={conflict} onResolve={(choice) => void resolveConflict(choice)} />}
    </aside>
  );
}
