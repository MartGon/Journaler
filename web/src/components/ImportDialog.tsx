import { useEffect, useMemo, useState } from "react";
import type { Archive } from "../lib/archive";
import { fromIsoDate, locale, today } from "../lib/dates";
import type { DateOrder } from "../lib/import/dates";
import { looksLikeGoals, readDocument, splitDays, SUPPORTED, type SourceDocument, type SplitOptions } from "../lib/import/parse";
import { importDays, journalImportDeps, type ExistingDays, type ImportResult } from "../lib/import/run";
import type { Outbox } from "../lib/outbox";
import { countGoals } from "../lib/goals";
import { firstDay, isGoalPage, lastDay, pageKind, pageTitle, periodTitle } from "../lib/pages";
import { Dialog } from "./Dialog";

interface Props {
  archive: Archive;
  outbox: Outbox;
  dataKey: CryptoKey;
  /** Called after importing, with the pages written. */
  onImported: (dates: string[]) => void;
  onOpenDay: (date: string) => void;
  onClose: () => void;
}

type Step = { name: "choose" } | { name: "importing"; message: string } | { name: "done"; result: ImportResult; first: string | null };

const yearInName = (name: string) => Number(name.match(/(?:^|\D)((?:19|20)\d\d)(?:\D|$)/)?.[1]) || null;

/** Import from Google Docs (or any Word / Markdown / text file), split into days or goal pages. */
export function ImportDialog({ archive, outbox, dataKey, onImported, onOpenDay, onClose }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<SourceDocument | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<SplitOptions["mode"]>("dates");
  const [singleDate, setSingleDate] = useState(today());
  const [fallbackYear, setFallbackYear] = useState(new Date().getFullYear());
  const [order, setOrder] = useState<DateOrder>("dmy");
  const [existingDays, setExistingDays] = useState<ExistingDays>("append");
  const [written, setWritten] = useState<Set<string> | null>(null);
  const [step, setStep] = useState<Step>({ name: "choose" });

  // Which days already have text, to say what will happen to them.
  useEffect(() => {
    let live = true;
    archive
      .refresh()
      .then((s) => live && setWritten(new Set(s.entries.map((e) => e.date))))
      .catch(() => live && setWritten(new Set()));
    return () => {
      live = false;
    };
  }, [archive]);

  const choose = async (chosen: File | undefined) => {
    if (!chosen) return;
    setFile(chosen);
    setSource(null);
    setError(null);
    setReading(true);
    const year = yearInName(chosen.name);
    if (year) setFallbackYear(year);
    try {
      const document = await readDocument(chosen);
      setSource(document);
      setMode(looksLikeGoals(document, { fallbackYear: year ?? fallbackYear, order }) ? "goals" : "dates");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
    }
  };

  const split = useMemo(() => {
    if (!source) return null;
    try {
      return splitDays(source, { mode, date: singleDate, fallbackYear, order });
    } catch (e) {
      return e instanceof Error ? e : new Error(String(e));
    }
  }, [source, mode, singleDate, fallbackYear, order]);

  const days = split instanceof Error || !split ? [] : split.days;
  const clashing = days.filter((d) => written?.has(d.date)).length;
  const imageCount = new Set(days.flatMap((d) => d.images)).size;
  const now = today();
  const [one, many] = mode === "goals" ? ["page", "pages"] : ["day", "days"];
  const count = (n: number) => `${n} ${n === 1 ? one : many}`;

  const run = async () => {
    if (!source || days.length === 0) return;
    setStep({ name: "importing", message: "Starting…" });
    try {
      const deps = journalImportDeps(dataKey, outbox, (message) => setStep({ name: "importing", message }));
      const result = await importDays(days, source.images, existingDays, deps);
      const done = days.filter((d) => existingDays === "append" || !written?.has(d.date)).map((d) => d.date);
      onImported(done);
      setStep({ name: "done", result, first: done[0] ?? null });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStep({ name: "choose" });
    }
  };

  if (step.name === "importing") {
    return (
      <Dialog title="Importing…">
        <p role="status">{step.message}</p>
        <p className="muted small">Keep this tab open until it finishes.</p>
      </Dialog>
    );
  }

  if (step.name === "done") {
    const { imported, skipped, failedImages } = step.result;
    return (
      <Dialog title="Import finished" onClose={onClose}>
        <p>
          Imported {count(imported)}
          {skipped > 0 && `, skipped ${skipped} that already had text`}.
          {failedImages > 0 && ` ${failedImages} ${failedImages === 1 ? "image" : "images"} couldn't be read (unsupported format) and ${failedImages === 1 ? "was" : "were"} left out.`}
        </p>
        <p className="muted small">The {many} are saved on this device and syncing to the server; the {mode === "goals" ? "Goals links in the sidebar open them" : "calendar shows them"} already.</p>
        <div className="dialog-actions">
          {step.first && (
            <button type="button" className="button" onClick={() => onOpenDay(step.first!)}>
              Open {pageTitle(step.first)}
            </button>
          )}
          <button type="button" className="button primary" onClick={onClose}>
            Done
          </button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Import from Google Docs" onClose={onClose} wide>
      <div className="form import">
        <p className="muted small">
          In Google Docs, choose <strong>File → Download → Microsoft Word (.docx)</strong> and pick the file here. OpenDocument (.odt), Markdown
          (.md) and plain text work too. The file is read and encrypted on this device; it is never uploaded as is.
        </p>
        <input type="file" accept={SUPPORTED} aria-label="Document to import" onChange={(e) => void choose(e.target.files?.[0])} />
        {reading && <p className="small" role="status">Reading {file?.name}…</p>}

        {source && (
          <>
            <fieldset className="choice-group">
              <legend>Pages</legend>
              <label className="check">
                <input type="radio" name="mode" checked={mode === "dates"} onChange={() => setMode("dates")} />
                <span>
                  Start a new day at each date
                  <span className="muted small block">At headings or short lines like “Monday, 14 December”, “14/12/2026” or “14/12 Mon - Title”.</span>
                </span>
              </label>
              <label className="check">
                <input type="radio" name="mode" checked={mode === "goals"} onChange={() => setMode("goals")} />
                <span>
                  Goals: start a page at each week, month or year
                  <span className="muted small block">At headings like “Dec 14 - Dec 21” or “Goals 2026”. List items become checkboxes, ticked if crossed out.</span>
                </span>
              </label>
              <label className="check import-single">
                <input type="radio" name="mode" checked={mode === "single"} onChange={() => setMode("single")} />
                <span>
                  Put everything on one day:{" "}
                  <input type="date" aria-label="Day" value={singleDate} onChange={(e) => e.target.value && (setSingleDate(e.target.value), setMode("single"))} />
                </span>
              </label>
            </fieldset>
            {mode !== "single" && (
              <div className="import-options">
                <label>
                  Year for dates without one
                  <input type="number" min={1900} max={2100} value={fallbackYear} onChange={(e) => setFallbackYear(Number(e.target.value) || fallbackYear)} />
                </label>
                <label>
                  Numeric dates
                  <select value={order} onChange={(e) => setOrder(e.target.value as DateOrder)}>
                    <option value="dmy">Day first (14/12)</option>
                    <option value="mdy">Month first (12/14)</option>
                  </select>
                </label>
              </div>
            )}

            {split instanceof Error ? (
              <p className="form-error">{split.message}</p>
            ) : (
              <>
                <p className="small" role="status">
                  {days.length === 0
                    ? `No ${mode === "goals" ? "weeks, months or years" : "dates"} found. Check the options above, or put everything on one day.`
                    : `${count(days.length)}${mode === "dates" && days.length > 1 ? `, ${rowTitle(days[0]!.date)} to ${rowTitle(days.at(-1)!.date)}` : ""}${imageCount ? `, ${imageCount} ${imageCount === 1 ? "image" : "images"}` : ""}.`}
                </p>
                {[
                  ...source.warnings,
                  ...(split && split.unassignedWords > 0 ? [`${split.unassignedWords} ${split.unassignedWords === 1 ? "word isn't" : "words aren't"} under any ${mode === "goals" ? "week, month or year (before the first one)" : "date (before the first one, or right after a month heading)"} and won't be imported.`] : []),
                  ...(split?.unrecognised.length ? [`Not recognised as the start of a page, so kept as text on the page above: ${split.unrecognised.map((h) => `“${h}”`).join(", ")}.`] : []),
                ].map((warning) => (
                  <p key={warning} className="small import-warning">
                    {warning}
                  </p>
                ))}
                {clashing > 0 && (
                  <fieldset className="choice-group">
                    <legend>
                      {count(clashing)} already {clashing === 1 ? "has" : "have"} text
                    </legend>
                    <label className="check">
                      <input type="radio" name="existing" checked={existingDays === "append"} onChange={() => setExistingDays("append")} />
                      <span>Add the imported text below it</span>
                    </label>
                    <label className="check">
                      <input type="radio" name="existing" checked={existingDays === "skip"} onChange={() => setExistingDays("skip")} />
                      <span>Skip {clashing === 1 ? `that ${one}` : `those ${many}`}</span>
                    </label>
                  </fieldset>
                )}
                {days.length > 0 && (
                  <ul className="import-days" aria-label="Pages to import">
                    {days.map((day) => (
                      <li key={day.date}>
                        <span className="import-date">{rowTitle(day.date)}</span>
                        <span className="import-preview muted">{preview(day.markdown)}</span>
                        <span className="muted small">
                          {isGoalPage(day.date) ? goalCount(day.markdown, day.date) : `${day.words} ${day.words === 1 ? "word" : "words"}`}{day.images.length > 0 && ` · ${day.images.length} img`}
                          {written?.has(day.date) && " · has text"}
                          {firstDay(day.date) > now && " · future"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className={source ? "dialog-actions import-actions" : "dialog-actions"}>
        <button type="button" className="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="button primary" disabled={days.length === 0 || written === null} onClick={() => void run()}>
          Import {days.length > 0 && count(days.length)}
        </button>
      </div>
    </Dialog>
  );
}

/** Short enough for one line: "Mon, Dec 14, 2026", "Dec 14 – 20, 2026", "December 2026". */
function rowTitle(page: string): string {
  const start = fromIsoDate(firstDay(page));
  const short = { day: "numeric", month: "short", year: "numeric" } as const;
  if (pageKind(page) === "day") return start.toLocaleDateString(locale(), { ...short, weekday: "short" });
  if (pageKind(page) === "week") return new Intl.DateTimeFormat(locale(), short).formatRange(start, fromIsoDate(lastDay(page)));
  return periodTitle(page);
}

const goalCount = (markdown: string, page: string) => {
  const { done, total } = countGoals(markdown, page);
  return `${done}/${total} goals done`;
};

const preview = (markdown: string) =>
  markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/^[ \t]*[-*+] \[[ x]\]/gm, " ")
    .replace(/[#*_>`~\\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
