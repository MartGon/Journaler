import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { DayDetails } from "../lib/dayDetails";
import { fromIsoDate, monthGrid, monthName, today, weekdayLabels } from "../lib/dates";
import { covers, pageKind } from "../lib/pages";
import { Icon } from "./Icon";

interface Props {
  /** The day in focus: its month is shown. */
  day: string;
  /** The open page: a day, or goals for a longer period. */
  page: string;
  /** Dates that have an entry. */
  written: Set<string>;
  /** Titles and pictures, for the days known so far. */
  details: ReadonlyMap<string, DayDetails>;
  onSelect: (date: string) => void;
  /** Called with the year on screen, so the caller can load which days are written. */
  onViewYear: (year: number) => void;
}

const monthOf = (day: string) => ({ year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) - 1 });
const TIP_WIDTH = 272;
const pictureCount = (n: number) => (n === 1 ? "1 picture" : `${n} pictures`);

export function Calendar({ day, page, written, details, onSelect, onViewYear }: Props) {
  const [view, setView] = useState(() => monthOf(day));

  const [tip, setTip] = useState<{ date: string; left: number; top: number } | null>(null);

  // Follow the selection when it moves to another month (e.g. via prev/next day).
  useEffect(() => {
    setView(monthOf(day));
  }, [day]);

  useEffect(() => onViewYear(view.year), [view.year, onViewYear]);

  const shift = (delta: number) =>
    setView(({ year, month }) => {
      const m = month + delta;
      return { year: year + Math.floor(m / 12), month: ((m % 12) + 12) % 12 };
    });

  const now = today();
  const cells = monthGrid(view.year, view.month);
  const count = cells.filter((d) => d && written.has(d)).length;
  const hasPictures = (date: string) => written.has(date) && (details.get(date)?.pictures ?? 0) > 0;
  const illustrated = cells.filter((d) => d && hasPictures(d)).length;

  const label = (date: string) => {
    const parts = [fromIsoDate(date).toLocaleDateString(undefined, { dateStyle: "full" })];
    if (written.has(date)) {
      const known = details.get(date);
      parts.push(known?.title || "written");
      if (known?.pictures) parts.push(pictureCount(known.pictures));
    }
    return parts.join(", ");
  };
  const showTip = (date: string, target: HTMLElement) => {
    const { left, bottom } = target.getBoundingClientRect();
    setTip({ date, left: Math.max(8, Math.min(left, window.innerWidth - TIP_WIDTH - 8)), top: bottom + 6 });
  };
  const hideTip = () => setTip(null);
  // The day under the pointer can go away (another month) or be emptied.
  const tipDetails = tip && cells.includes(tip.date) && written.has(tip.date) ? details.get(tip.date) : undefined;

  return (
    <section className="calendar" aria-label="Calendar">
      <div className="calendar-head">
        <button type="button" className="icon-button" aria-label="Previous month" onClick={() => shift(-1)}>
          <Icon name="left" size={16} />
        </button>
        <div className="calendar-title">
          <span className="calendar-month">{monthName(view.year, view.month)}</span>
          <span className="calendar-year">{view.year}</span>
        </div>
        <button type="button" className="icon-button" aria-label="Next month" onClick={() => shift(1)}>
          <Icon name="right" size={16} />
        </button>
      </div>
      <div className="calendar-grid">
        {weekdayLabels().map((label, i) => (
          <span key={i} className="calendar-weekday" aria-hidden>
            {label}
          </span>
        ))}
        {cells.map((date, i) =>
          date ? (
            <button
              key={date}
              type="button"
              className="calendar-day"
              data-written={written.has(date) || undefined}
              data-pictures={hasPictures(date) || undefined}
              data-today={date === now || undefined}
              data-future={date > now || undefined}
              // The week whose goals are open.
              data-week={(pageKind(page) === "week" && covers(page, date)) || undefined}
              aria-current={date === page ? "date" : undefined}
              aria-label={label(date)}
              // Not on touch, where a tap opens the day anyway.
              onPointerEnter={(e) => e.pointerType !== "touch" && showTip(date, e.currentTarget)}
              onPointerLeave={hideTip}
              onFocus={(e) => e.currentTarget.matches(":focus-visible") && showTip(date, e.currentTarget)}
              onBlur={hideTip}
              onClick={() => {
                hideTip();
                onSelect(date);
              }}
            >
              {Number(date.slice(8))}
            </button>
          ) : (
            <span key={`blank-${i}`} />
          ),
        )}
      </div>
      <p className="calendar-foot">
        {count === 0 ? "No entries this month" : count === 1 ? "1 entry this month" : `${count} entries this month`}
        {illustrated > 0 && (
          <span className="calendar-legend">
            <span className="calendar-swatch" aria-hidden />
            {illustrated} with pictures
          </span>
        )}
      </p>
      {tip &&
        tipDetails &&
        // In <body>, so the scrolling sidebar can't clip it. Hidden from screen readers: the day's label says the same.
        createPortal(
          <div className="calendar-tip" style={{ left: tip.left, top: tip.top, maxWidth: TIP_WIDTH }} aria-hidden>
            <span className="calendar-tip-date">
              {fromIsoDate(tip.date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}
              {tipDetails.pictures > 0 && ` · ${pictureCount(tipDetails.pictures)}`}
            </span>
            {tipDetails.title && <span data-heading={tipDetails.heading || undefined}>{tipDetails.title}</span>}
          </div>,
          document.body,
        )}
    </section>
  );
}
