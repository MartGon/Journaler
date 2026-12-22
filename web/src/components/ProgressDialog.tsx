import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Archive, ArchiveSnapshot } from "../lib/archive";
import { fromIsoDate, locale, today } from "../lib/dates";
import { firstDay, lastDay, pageFor, periodTitle, shortTitle } from "../lib/pages";
import { hasEarlier, progressUntil, shiftPage, type RepeatHistory } from "../lib/progress";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";

const LENGTH = 12;
const BAR_HEIGHT = 120;
type Kind = "week" | "month";

interface Props {
  archive: Archive;
  onOpen: (page: string) => void;
  onClose: () => void;
}

interface Tip {
  value: string;
  label: string;
  left: number;
  top: number;
}

/** Goals done per week or month, and how often repeating goals were kept up. */
export function ProgressDialog({ archive, onOpen, onClose }: Props) {
  const [snapshot, setSnapshot] = useState<ArchiveSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>("week");
  /** How many screens of periods back from now. */
  const [back, setBack] = useState(0);
  const [tip, setTip] = useState<Tip | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    archive
      .refresh()
      .then((s) => live && setSnapshot(s))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [archive]);

  const now = pageFor(kind, today());
  const last = shiftPage(now, -back * LENGTH);
  const progress = useMemo(() => snapshot && progressUntil(last, LENGTH, snapshot.entries), [snapshot, last]);

  // On a narrow screen the newest periods are the ones to see first.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [progress]);

  const show = (value: string, label: string) => (e: { currentTarget: HTMLElement }) => {
    const box = e.currentTarget.getBoundingClientRect();
    setTip({ value, label, left: box.left + box.width / 2, top: box.top });
  };
  const hide = () => setTip(null);
  const choose = (next: Kind) => {
    setKind(next);
    setBack(0);
    hide();
  };

  const units = kind === "week" ? "weeks" : "months";
  const max = Math.max(1, ...(progress?.periods.map((p) => p.total) ?? []));
  const empty = progress?.periods.every((p) => p.total === 0);
  const first = shiftPage(last, -LENGTH + 1);

  return (
    <Dialog title="Progress" onClose={onClose} wide>
      <div className="progress-filters">
        <div className="segmented" role="group" aria-label="Show">
          <button type="button" aria-pressed={kind === "week"} onClick={() => choose("week")}>
            Weeks
          </button>
          <button type="button" aria-pressed={kind === "month"} onClick={() => choose("month")}>
            Months
          </button>
        </div>
        <button type="button" className="icon-button" aria-label={`Earlier ${units}`} disabled={!snapshot || !hasEarlier(first, kind, snapshot.entries)} onClick={() => setBack(back + 1)}>
          <Icon name="left" />
        </button>
        <span className="small">{range(first, last)}</span>
        <button type="button" className="icon-button" aria-label={`Later ${units}`} disabled={back === 0} onClick={() => setBack(back - 1)}>
          <Icon name="right" />
        </button>
      </div>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!progress && !error && <p className="muted small">Reading your goals…</p>}
      {snapshot?.offline && <p className="small import-warning">Offline: only pages saved on this device are counted.</p>}
      {empty && <p className="muted small">No goals in these {units}.</p>}

      {progress && !empty && (
        <>
          <div className="progress-scroll" ref={scroller} onScroll={hide}>
            <table className="progress-table">
              <thead>
                <tr>
                  <td />
                  {progress.periods.map(({ page }) => (
                    <th key={page} scope="col" aria-label={periodTitle(page)} data-now={page === now || undefined}>
                      {columnLabel(page)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="progress-bars">
                  <th scope="row">
                    Goals done
                    <span className="progress-legend">
                      <i data-done />
                      Done
                    </span>
                    <span className="progress-legend">
                      <i />
                      Not done
                    </span>
                  </th>
                  {progress.periods.map(({ page, done, total }) => {
                    const value = `${done} of ${total} goals done (${Math.round((done / total) * 100)}%)`;
                    const label = periodTitle(page) + (page === now ? ", so far" : "");
                    return (
                      <td key={page}>
                        {total > 0 && (
                          <button
                            type="button"
                            className="progress-column"
                            aria-label={`${label}: ${value}. Open`}
                            onClick={() => onOpen(page)}
                            onPointerEnter={show(value, label)}
                            onFocus={show(value, label)}
                            onPointerLeave={hide}
                            onBlur={hide}
                          >
                            <span className="progress-column-value">
                              {done}/{total}
                            </span>
                            <span className="progress-bar" style={{ height: (total / max) * BAR_HEIGHT }}>
                              {done < total && <i style={{ flexGrow: total - done }} />}
                              {done > 0 && <i data-done style={{ flexGrow: done }} />}
                            </span>
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
                {progress.repeats.length > 0 && (
                  <tr className="progress-section">
                    <th scope="colgroup" colSpan={LENGTH + 1}>
                      Repeating goals
                    </th>
                  </tr>
                )}
                {progress.repeats.map((repeat) => (
                  <tr key={repeat.name}>
                    <th scope="row">
                      {repeat.name}
                      <span className="muted">{summary(repeat, progress.periods.at(-1)!.page === now, units)}</span>
                    </th>
                    {repeat.cells.map((cell, i) => {
                      const { page } = progress.periods[i]!;
                      return (
                        <td key={page}>
                          {cell && (
                            <span
                              className="progress-cell"
                              data-state={cell.done ? "met" : cell.count > 0 ? "some" : "none"}
                              onPointerEnter={show(`${cell.count} of ${cell.times} times${cell.done && cell.count < cell.times ? ", ticked as done" : ""}`, `${repeat.name} · ${shortTitle(page)}`)}
                              onPointerLeave={hide}
                            >
                              {cell.count}/{cell.times}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {progress.repeats.length === 0 && (
            <p className="muted small">
              To follow a repeating goal here, say how often in its text: “Pull ups ({kind === "week" ? "3x week" : "3x month"})”. A counter appears next to it on the page.
            </p>
          )}
        </>
      )}

      {tip && (
        <div className="calendar-tip progress-tip" style={{ left: tip.left, top: tip.top }} aria-hidden>
          <span data-heading>{tip.value}</span>
          <span className="calendar-tip-date">{tip.label}</span>
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}

/** "Dec 21" for a week, "Dec" for a month. */
const columnLabel = (page: string) =>
  fromIsoDate(firstDay(page)).toLocaleDateString(locale(), page.includes("W") ? { day: "numeric", month: "short" } : { month: "short" });

const range = (first: string, last: string) =>
  new Intl.DateTimeFormat(locale(), first.includes("W") ? { day: "numeric", month: "short", year: "numeric" } : { month: "short", year: "numeric" }).formatRange(
    fromIsoDate(firstDay(first)),
    fromIsoDate(lastDay(last)),
  );

/** "Met in 3 of 5 weeks". The current period only counts once it's met. */
function summary({ cells }: RepeatHistory, endsNow: boolean, units: string): string {
  const counted = cells.filter((cell, i) => cell && (cell.done || !endsNow || i < cells.length - 1));
  if (counted.length === 0) return "Just started";
  return `Met in ${counted.filter((c) => c!.done).length} of ${counted.length} ${counted.length === 1 ? units.slice(0, -1) : units}`;
}
