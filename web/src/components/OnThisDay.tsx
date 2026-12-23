import { useState } from "react";
import type { EarlierDay } from "../lib/onThisDay";
import { readFlag, writeFlag } from "../lib/flags";
import { Icon } from "./Icon";

/** Whether the list was left open: a preference of this device. */
const OPEN = "journaler:on-this-day";

/** Under a day's date: what was written on it in earlier years. */
export function OnThisDay({ days, onOpen }: { days: EarlierDay[]; onOpen: (date: string) => void }) {
  const [open, setOpen] = useState(() => readFlag(OPEN));
  if (days.length === 0) return null;
  const toggle = () => {
    setOpen(!open);
    writeFlag(OPEN, !open);
  };
  return (
    <section className="on-this-day" aria-label="On this day">
      <button type="button" className="on-this-day-toggle" aria-expanded={open} onClick={toggle}>
        <Icon name="history" size={15} />
        <span>On this day</span>
        <span className="on-this-day-years">{days.map((d) => d.date.slice(0, 4)).join(", ")}</span>
        <Icon name="right" size={15} />
      </button>
      {open && (
        <ul>
          {days.map(({ date, years, title, excerpt }) => (
            <li key={date}>
              <button type="button" className="on-this-day-item" onClick={() => onOpen(date)}>
                <span className="on-this-day-when">
                  {date.slice(0, 4)} · {years === 1 ? "1 year ago" : `${years} years ago`}
                </span>
                <span className="on-this-day-title">{title || "Pictures"}</span>
                {excerpt && <span className="on-this-day-text">{excerpt}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
