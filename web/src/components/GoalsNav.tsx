import type { DayDetails } from "../lib/dayDetails";
import { pageFor, periodTitle, shortTitle, type GoalKind } from "../lib/pages";

const KINDS: { kind: GoalKind; label: string }[] = [
  { kind: "year", label: "Year" },
  { kind: "month", label: "Month" },
  { kind: "week", label: "Week" },
];

interface Props {
  /** The open page. */
  page: string;
  /** The goal pages covering this day are offered. */
  day: string;
  details: ReadonlyMap<string, DayDetails>;
  onOpen: (page: string) => void;
  onProgress: () => void;
}

/** Links to the year's, month's and week's goals, with how many are done. */
export function GoalsNav({ page, day, details, onOpen, onProgress }: Props) {
  return (
    <nav className="goals-nav" aria-label="Goals">
      <div className="goals-nav-head">
        <h2 className="sidebar-label">Goals</h2>
        <button type="button" className="goals-progress" onClick={onProgress}>
          Progress
        </button>
      </div>
      <ul>
        {KINDS.map(({ kind, label }) => {
          const target = pageFor(kind, day);
          const goals = details.get(target)?.goals;
          const count = goals && goals.total > 0 ? goals : null;
          return (
            <li key={kind}>
              <button
                type="button"
                className="goals-link"
                aria-current={target === page ? "page" : undefined}
                aria-label={`${label} goals, ${periodTitle(target)}${count ? `, ${count.done} of ${count.total} done` : ""}`}
                onClick={() => onOpen(target)}
              >
                <span className="goals-kind">{label}</span>
                <span className="goals-period">{shortTitle(target)}</span>
                {count && (
                  <span className="goals-count" data-complete={count.done === count.total || undefined}>
                    {count.done}/{count.total}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
