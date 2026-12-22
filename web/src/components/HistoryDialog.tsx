import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { decryptEntry } from "../lib/crypto";
import { relativeTime } from "../lib/dates";
import type { ImageStore } from "../lib/images";
import { pageTitle } from "../lib/pages";
import { Dialog } from "./Dialog";
import { journalExtensions } from "./EntryEditor";

interface Revision {
  id: number;
  version: number;
  createdAt: number;
  updatedAt: number;
}

interface Props {
  date: string;
  dataKey: CryptoKey;
  imageStore: ImageStore;
  onRestore: (markdown: string) => void;
  onClose: () => void;
}

const timeRange = (r: Revision) => {
  const fmt = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const day = new Date(r.updatedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return r.updatedAt - r.createdAt < 60_000 ? `${day}, ${fmt(r.updatedAt)}` : `${day}, ${fmt(r.createdAt)}–${fmt(r.updatedAt)}`;
};

/**
 * Past versions of a page. Saves within ten minutes of each other share one revision,
 * so each item is roughly one writing session.
 */
export function HistoryDialog({ date, dataKey, imageStore, onRestore, onClose }: Props) {
  const [revisions, setRevisions] = useState<Revision[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [preview, setPreview] = useState<{ id: number; markdown: string } | null>(null);

  useEffect(() => {
    api
      .listRevisions(date)
      .then((list) => {
        setRevisions(list);
        setSelected(list[0]?.id ?? null);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [date]);

  useEffect(() => {
    if (selected === null) return;
    let live = true;
    setPreview(null);
    api
      .getRevision(date, selected)
      .then((r) => decryptEntry(dataKey, date, r.ciphertext))
      .then((c) => live && setPreview({ id: selected, markdown: c.markdown }))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [date, dataKey, selected]);

  const latestId = revisions?.[0]?.id;

  return (
    <Dialog title={`History · ${pageTitle(date)}`} onClose={onClose} wide>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {revisions === null && !error && <p className="muted">Loading history…</p>}
      {revisions?.length === 0 && <p className="muted">No saved versions of this page yet.</p>}
      {revisions && revisions.length > 0 && (
        <div className="history">
          <ul className="history-list" aria-label="Versions">
            {revisions.map((r) => (
              <li key={r.id}>
                <button type="button" className="history-item" aria-current={r.id === selected || undefined} onClick={() => setSelected(r.id)}>
                  <span className="history-when">{relativeTime(r.updatedAt)}</span>
                  <span className="muted small">
                    {timeRange(r)}
                    {r.id === latestId && " · latest"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="history-preview">
            {preview && preview.id === selected ? <Preview markdown={preview.markdown} imageStore={imageStore} /> : <p className="muted">Decrypting…</p>}
          </div>
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="button primary"
          disabled={!preview || preview.id !== selected}
          onClick={() => {
            if (preview) onRestore(preview.markdown);
            onClose();
          }}
        >
          Restore this version
        </button>
      </div>
    </Dialog>
  );
}

function Preview({ markdown, imageStore }: { markdown: string; imageStore: ImageStore }) {
  const editor = useEditor(
    {
      extensions: journalExtensions(imageStore),
      content: markdown,
      contentType: "markdown",
      editable: false,
      editorProps: { attributes: { class: "prose prose-preview" } },
    },
    [markdown],
  );
  return markdown.trim() ? <EditorContent editor={editor} className="editor" /> : <p className="muted">This version was empty.</p>;
}
