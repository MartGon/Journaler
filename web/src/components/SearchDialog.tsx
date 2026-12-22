import { useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Archive, ArchiveSnapshot } from "../lib/archive";
import { pageTitle } from "../lib/pages";
import { parseQuery, searchEntries, type SearchHit } from "../lib/search";
import { Dialog } from "./Dialog";

interface Props {
  archive: Archive;
  initialQuery: string;
  /** Opens a day with the query's terms highlighted. */
  onOpen: (date: string, query: string, terms: string[]) => void;
  onClose: () => void;
}

const SHOWN = 100;

/** Search across every day. Entries are decrypted on this device; the server never sees the query. */
export function SearchDialog({ archive, initialQuery, onOpen, onClose }: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [snapshot, setSnapshot] = useState<ArchiveSnapshot | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const deferred = useDeferredValue(query);

  useEffect(() => {
    let live = true;
    archive
      .refresh((done, total) => live && setProgress(`Decrypting your journal… ${Math.round((done / total) * 100)}%`))
      .then((s) => live && setSnapshot(s))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => live && setProgress(null));
    return () => {
      live = false;
    };
  }, [archive]);

  const hits = useMemo(() => (snapshot ? searchEntries(snapshot.entries, deferred) : []), [snapshot, deferred]);
  useEffect(() => setActive(0), [hits]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const open = (hit: SearchHit | undefined) => hit && onOpen(hit.date, query, parseQuery(query));

  const onKeyDown = (e: KeyboardEvent) => {
    const shown = Math.min(hits.length, SHOWN);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + shown) % shown);
    } else if (e.key === "Enter") {
      e.preventDefault();
      open(hits[active]);
    }
  };

  const trimmed = deferred.trim();
  const total = hits.reduce((n, h) => n + h.count, 0);

  return (
    <Dialog title="Search" onClose={onClose} wide>
      <div className="search">
        <input
          className="search-input"
          type="search"
          autoFocus
          value={query}
          placeholder="Words or “a phrase”"
          aria-label="Search your journal"
          aria-controls="search-results"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <p className="muted small search-status" role="status">
          {error ??
            progress ??
            (!snapshot
              ? "Loading…"
              : !trimmed
                ? `${snapshot.entries.length} ${snapshot.entries.length === 1 ? "page" : "pages"} written. Accents and case don't matter; quote a phrase to match it exactly.`
                : hits.length === 0
                  ? "No matches."
                  : `${total} ${total === 1 ? "match" : "matches"} in ${hits.length} ${hits.length === 1 ? "page" : "pages"}${hits.length > SHOWN ? `, showing the newest ${SHOWN}` : ""}.`)}
          {snapshot?.offline && " Offline: searching only the pages saved on this device."}
        </p>
        {hits.length > 0 && (
          <ul className="search-results" id="search-results" ref={list} role="listbox" aria-label="Results">
            {hits.slice(0, SHOWN).map((hit, index) => (
              <li key={hit.date} role="option" aria-selected={index === active} data-index={index}>
                <button type="button" className="search-hit-item" tabIndex={-1} onMouseMove={() => setActive(index)} onClick={() => open(hit)}>
                  <span className="search-hit-date">
                    {pageTitle(hit.date)}
                    {hit.count > 1 && <span className="muted small"> · {hit.count} matches</span>}
                  </span>
                  <Snippet hit={hit} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}

function Snippet({ hit }: { hit: SearchHit }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of hit.highlights) {
    if (start < at) continue;
    parts.push(hit.snippet.slice(at, start), <mark key={start}>{hit.snippet.slice(start, end)}</mark>);
    at = end;
  }
  parts.push(hit.snippet.slice(at));
  return <span className="search-snippet">{parts}</span>;
}
