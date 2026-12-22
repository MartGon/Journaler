import { useEffect, useMemo, useState } from "react";
import type { Archive, ArchiveSnapshot } from "../lib/archive";
import { download, exportMarkdown, serverImageLoader, type ExportEntry } from "../lib/exporter";
import { isGoalPage, pageTitle } from "../lib/pages";
import { Dialog } from "./Dialog";

type Scope = "day" | "year" | "all";
type Format = "markdown" | "pdf";

interface Props {
  archive: Archive;
  date: string;
  dataKey: CryptoKey;
  onPrint: (entries: ExportEntry[]) => void;
  onClose: () => void;
}

/** Download a readable (decrypted) copy: Markdown files, or a PDF through the print dialog. */
export function ExportDialog({ archive, date, dataKey, onPrint, onClose }: Props) {
  const [snapshot, setSnapshot] = useState<ArchiveSnapshot | null>(null);
  const [scope, setScope] = useState<Scope>("day");
  const [year, setYear] = useState(Number(date.slice(0, 4)));
  const [format, setFormat] = useState<Format>("markdown");
  const [images, setImages] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>("Loading your journal…");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    archive
      .refresh((done, total) => live && setStatus(`Decrypting your journal… ${Math.round((done / total) * 100)}%`))
      .then((s) => {
        if (!live) return;
        setSnapshot(s);
        setStatus(s.offline ? "Offline: only pages saved on this device can be exported." : null);
      })
      .catch((e: unknown) => {
        if (!live) return;
        setError(e instanceof Error ? e.message : String(e));
        setStatus(null);
      });
    return () => {
      live = false;
    };
  }, [archive]);

  const years = useMemo(() => {
    const set = new Set((snapshot?.entries ?? []).map((e) => Number(e.date.slice(0, 4))));
    set.add(Number(date.slice(0, 4)));
    return [...set].sort((a, b) => b - a);
  }, [snapshot, date]);

  const selected = useMemo(() => {
    const entries = snapshot?.entries ?? [];
    if (scope === "day") return entries.filter((e) => e.date === date);
    if (scope === "year") return entries.filter((e) => e.date.slice(0, 4) === String(year));
    return entries;
  }, [snapshot, scope, year, date]);

  const run = async () => {
    setError(null);
    if (selected.length === 0) {
      setError(scope === "day" ? "Nothing is written on this page yet." : "There are no entries to export.");
      return;
    }
    if (format === "pdf") {
      onPrint(selected);
      return;
    }
    setBusy(true);
    try {
      const name = scope === "day" ? `${isGoalPage(date) ? "goals" : "journal"}-${date}` : scope === "year" ? `journal-${year}` : "journal";
      const result = await exportMarkdown(selected, name, {
        images: images ? serverImageLoader(dataKey) : null,
        onProgress: (done, total) => total > 0 && setStatus(`Decrypting images… ${done} of ${total}`),
      });
      download(result.blob, result.filename);
      setStatus(
        `Downloaded ${result.filename} (${selected.length} ${selected.length === 1 ? "page" : "pages"}).` +
          (result.failedImages ? ` ${result.failedImages} ${result.failedImages === 1 ? "image" : "images"} couldn't be downloaded.` : ""),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Export" onClose={onClose}>
      <div className="form">
        <fieldset className="choice-group">
          <legend>What</legend>
          <label className="check">
            <input type="radio" name="scope" checked={scope === "day"} onChange={() => setScope("day")} />
            <span>{pageTitle(date)}</span>
          </label>
          <label className="check">
            <input type="radio" name="scope" checked={scope === "year"} onChange={() => setScope("year")} />
            <span>
              The year{" "}
              <select aria-label="Year" value={year} onChange={(e) => (setYear(Number(e.target.value)), setScope("year"))}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label className="check">
            <input type="radio" name="scope" checked={scope === "all"} onChange={() => setScope("all")} />
            <span>Everything</span>
          </label>
        </fieldset>
        <fieldset className="choice-group">
          <legend>Format</legend>
          <label className="check">
            <input type="radio" name="format" checked={format === "markdown"} onChange={() => setFormat("markdown")} />
            <span>
              Markdown
              <span className="muted small block">One file per day or goal page, in a .zip with the images. Opens in any Markdown editor.</span>
            </span>
          </label>
          <label className="check">
            <input type="radio" name="format" checked={format === "pdf"} onChange={() => setFormat("pdf")} />
            <span>
              PDF
              <span className="muted small block">Opens the print dialog: choose “Save as PDF”. Each day or goal page starts on a new sheet.</span>
            </span>
          </label>
        </fieldset>
        {format === "markdown" && (
          <label className="check">
            <input type="checkbox" checked={images} onChange={(e) => setImages(e.target.checked)} />
            <span>Include images</span>
          </label>
        )}
        <p className="muted small">The exported files are not encrypted. Keep them somewhere safe.</p>
        {status && (
          <p className="small" role="status">
            {status}
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          Close
        </button>
        <button type="button" className="button primary" disabled={!snapshot || busy} onClick={() => void run()}>
          {format === "pdf" ? "Print…" : busy ? "Exporting…" : "Download"}
        </button>
      </div>
    </Dialog>
  );
}
