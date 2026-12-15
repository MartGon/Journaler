import { useEffect, useState } from "react";
import { fromIsoDate, monthGrid, monthName, today, weekdayLabels } from "../lib/dates";
import { Icon } from "./Icon";

interface Props {
  selected: string;
  /** Dates that have an entry. */
  written: Set<string>;
  onSelect: (date: string) => void;
  /** Called with the year on screen, so the caller can load which days are written. */
  onViewYear: (year: number) => void;
}

export function Calendar({ selected, written, onSelect, onViewYear }: Props) {
  const sel = fromIsoDate(selected);
  const [view, setView] = useState({ year: sel.getFullYear(), month: sel.getMonth() });

  // Follow the selection when it moves to another month (e.g. via prev/next day).
  useEffect(() => {
    setView({ year: sel.getFullYear(), month: sel.getMonth() });
  }, [selected]);

  useEffect(() => onViewYear(view.year), [view.year, onViewYear]);

  const shift = (delta: number) =>
    setView(({ year, month }) => {
      const m = month + delta;
      return { year: year + Math.floor(m / 12), month: ((m % 12) + 12) % 12 };
    });

  const now = today();
  const cells = monthGrid(view.year, view.month);
  const count = cells.filter((d) => d && written.has(d)).length;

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
              data-today={date === now || undefined}
              data-future={date > now || undefined}
              aria-current={date === selected ? "date" : undefined}
              aria-label={fromIsoDate(date).toLocaleDateString(undefined, { dateStyle: "full" }) + (written.has(date) ? ", written" : "")}
              onClick={() => onSelect(date)}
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
      </p>
    </section>
  );
}
