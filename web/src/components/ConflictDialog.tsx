import { relativeTime } from "../lib/dates";
import type { Conflict } from "../lib/outbox";
import { Dialog } from "./Dialog";

export function ConflictDialog({ conflict, onResolve }: { conflict: Conflict; onResolve: (choice: "mine" | "theirs") => void }) {
  const { theirs } = conflict;
  return (
    <Dialog title="This page was changed on another device" wide>
      <p className="muted">
        {theirs
          ? `Another device saved this entry ${relativeTime(theirs.updatedAt)}, while you were editing here. Choose which version to keep. The other one stays in the revision history.`
          : "Another device deleted this entry while you were editing here. Choose whether to keep your version."}
      </p>
      <div className="conflict-columns">
        <section>
          <h3>Your version (this device)</h3>
          <pre className="conflict-text">{conflict.mine || "(empty)"}</pre>
        </section>
        <section>
          <h3>{theirs ? "Other device" : "Other device (deleted)"}</h3>
          <pre className="conflict-text">{theirs?.markdown || "(empty)"}</pre>
        </section>
      </div>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={() => onResolve("theirs")}>
          {theirs ? "Use the other version" : "Discard mine"}
        </button>
        <button type="button" className="button primary" onClick={() => onResolve("mine")}>
          Keep my version
        </button>
      </div>
    </Dialog>
  );
}
