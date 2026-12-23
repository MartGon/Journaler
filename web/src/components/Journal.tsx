import type { Editor } from "@tiptap/react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, type EntrySummary } from "../lib/api";
import { recallLock, type AppLock } from "../lib/appLock";
import { Archive } from "../lib/archive";
import { useBackupWarning } from "../lib/backups";
import { DayDetailsStore } from "../lib/dayDetails";
import type { ExportEntry } from "../lib/exporter";
import { fromIsoDate, longDate, relativeTime, today } from "../lib/dates";
import { readFlag, writeFlag } from "../lib/flags";
import { clearFolds } from "../lib/folds";
import { ImageStore } from "../lib/images";
import { dbList } from "../lib/localdb";
import { onThisDay, type EarlierDay } from "../lib/onThisDay";
import { Outbox } from "../lib/outbox";
import { adjacentPage, anchorDay, covers, isGoalPage, pageFor, pageKind, periodTitle, type PageKind } from "../lib/pages";
import { useAutoLock } from "../lib/useAutoLock";
import { useDrawerSwipe } from "../lib/useDrawerSwipe";
import { SpellChecker } from "../lib/spell/checker";
import { useSpellingSettings } from "../lib/spell/settings";
import type { Unlocked } from "../lib/session";
import { useEntry, type SaveState } from "../lib/useEntry";
import { Calendar } from "./Calendar";
import { CarryOver } from "./CarryOver";
import { ConflictDialog } from "./ConflictDialog";
import { EntryEditor, GOALS_PLACEHOLDER } from "./EntryEditor";
import { ExportDialog } from "./ExportDialog";
import { GoalsNav } from "./GoalsNav";
import { GoalsPanel } from "./GoalsPanel";
import { ProgressDialog } from "./ProgressDialog";
import { ImportDialog } from "./ImportDialog";
import { HistoryDialog } from "./HistoryDialog";
import { Icon } from "./Icon";
import { OnThisDay } from "./OnThisDay";
import { Outline } from "./Outline";
import { PrintView } from "./PrintView";
import { SearchDialog } from "./SearchDialog";
import { SettingsDialog } from "./SettingsDialog";
import { Toolbar } from "./Toolbar";

interface Props {
  session: Unlocked;
  /** The open page: a day, or goals for a week, month or year (see lib/pages.ts). */
  date: string;
  onNavigate: (date: string) => void;
  onKeyChanged: (dataKey: CryptoKey) => void;
  onSignOut: () => void;
  /** This device's app lock, if it's on. */
  lock: AppLock | null;
  onLockChange: (lock: AppLock | null) => void;
  onLock: (lock: AppLock) => void;
}

export function Journal({ session, date, onNavigate, onKeyChanged, onSignOut, lock, onLockChange, onLock }: Props) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const appRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  useDrawerSwipe(appRef, sidebarRef, drawerOpen, setDrawerOpen);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [progressOpen, setProgressOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // Bumped when days change behind the editor's back (an import), to reload the open day.
  const [reloads, setReloads] = useState(0);
  const [printing, setPrinting] = useState<ExportEntry[] | null>(null);
  // The last search, so reopening it picks up where you left off, and the day it opened.
  const [lastQuery, setLastQuery] = useState("");
  const [highlight, setHighlight] = useState<{ date: string; terms: string[] } | null>(null);
  // Which days have entries, per loaded year.
  const [years, setYears] = useState<Map<number, Map<string, EntrySummary>>>(new Map());
  const [notice, setNotice] = useState<string | null>(null);
  const imageStore = useMemo(() => new ImageStore(session.dataKey, session.user.username), [session.dataKey, session.user.username]);

  useEffect(() => {
    void imageStore.init();
    return () => imageStore.dispose();
  }, [imageStore]);

  const spelling = useSpellingSettings(session.dataKey);
  const [spellChecker] = useState(() => new SpellChecker());
  const spellConfig = spelling.settings && JSON.stringify([spelling.settings.enabled, spelling.settings.languages]);
  useEffect(() => () => spellChecker.dispose(), [spellChecker]);
  // Languages or on/off changed: restart the checker. Only the word list changed: update it in place.
  useEffect(() => {
    if (!spelling.settings) return;
    spellChecker.configure(spelling.settings.enabled, spelling.settings.languages, spelling.settings.words);
  }, [spellChecker, spellConfig]);
  const words = spelling.settings?.words;
  useEffect(() => {
    if (words) spellChecker.setPersonal(words);
  }, [spellChecker, words]);
  useEffect(() => {
    const unsubscribe = spellChecker.subscribe(() => spellChecker.error && setNotice(spellChecker.error));
    return () => void unsubscribe();
  }, [spellChecker]);
  const addWord = useCallback((word: string) => spelling.update({ type: "add", word }), [spelling.update]);

  // Don't let the page close on a picture that couldn't be stored on this device.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (imageStore.hasUnstoredUploads()) event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [imageStore]);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(id);
  }, [notice]);

  const loadYear = useCallback(
    (year: number) => {
      api
        .listEntries(year)
        .then(({ entries }) => setYears((prev) => new Map(prev).set(year, new Map(entries.map((e) => [e.date, e])))))
        // Offline: mark the days this device has a copy of.
        .catch(() =>
          dbList<EntrySummary>("cache", `${session.user.username.toLowerCase()}:${year}-`)
            .then((cached) => {
              const days = new Map(cached.map(({ date, version, updatedAt }) => [date, { date, version, updatedAt }]));
              setYears((prev) => (prev.has(year) ? prev : new Map(prev).set(year, days)));
            })
            .catch(() => {}),
        );
    },
    [session.user.username],
  );

  const onSaved = useCallback((day: string, summary: EntrySummary | null) => {
    setYears((prev) => {
      const year = Number(day.slice(0, 4));
      const entries = new Map(prev.get(year) ?? []);
      if (summary) entries.set(day, summary);
      else entries.delete(day);
      return new Map(prev).set(year, entries);
    });
  }, []);

  const dayDetails = useMemo(() => new DayDetailsStore(), [session.user.username]);
  const details = useSyncExternalStore(dayDetails.subscribe, () => dayDetails.current);
  const earlier = useMemo(() => onThisDay(date, details), [date, details]);
  const outbox = useMemo(() => new Outbox(session.dataKey, session.user.username, onSaved, (day, markdown) => dayDetails.set(day, markdown)), [session.dataKey, session.user.username, onSaved, dayDetails]);
  const [outboxReady, setOutboxReady] = useState(false);
  useEffect(() => {
    let live = true;
    void outbox.init().then(() => live && setOutboxReady(true));
    return () => {
      live = false;
      outbox.dispose();
    };
  }, [outbox]);
  useSyncExternalStore(outbox.subscribe, () => outbox.revision);
  const archive = useMemo(() => new Archive(session.dataKey, session.user.username, outbox), [session.dataKey, session.user.username, outbox]);

  // Titles and pictures for the calendar. Without them it still shows which days are written.
  const refreshDetails = useCallback(() => void dayDetails.refresh(archive).catch(() => {}), [dayDetails, archive]);
  useEffect(() => {
    if (outboxReady) refreshDetails();
  }, [outboxReady, refreshDetails]);

  // Back online or back to this tab (another device may have written): refresh the calendar.
  const loadedYears = [...years.keys()].join(",");
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      for (const year of loadedYears.split(",").filter(Boolean)) loadYear(Number(year));
      if (outboxReady) refreshDetails();
    };
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadYear, loadedYears, outboxReady, refreshDetails]);

  // Ctrl/Cmd+K (or Ctrl/Cmd+Shift+F) searches from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && ((e.key.toLowerCase() === "k" && !e.shiftKey) || (e.key.toLowerCase() === "f" && e.shiftKey))) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const written = new Set<string>();
  for (const entries of years.values()) for (const day of entries.keys()) written.add(day);
  // Unsent edits count too, so the calendar matches what you wrote even offline.
  for (const { date: day, empty } of outbox.pendingDates()) {
    if (empty) written.delete(day);
    else written.add(day);
  }

  // Goal pages keep the day you came from, for the calendar and the other goal links.
  const lastDayOpen = useRef(today());
  const day = (lastDayOpen.current = anchorDay(date, lastDayOpen.current));
  const [goalsOpen, setGoalsOpen] = useState(() => readFlag(GOALS_PANEL));
  const toggleGoals = (open: boolean) => {
    setGoalsOpen(open);
    writeFlag(GOALS_PANEL, open);
  };
  const panelOpen = goalsOpen && !isGoalPage(date) && outboxReady;
  const weekPage = pageFor("week", day);

  const lockNow = async () => {
    // Read again: it may have been changed or turned off in another tab.
    const current = await recallLock(session.user.username);
    if (!current) return onLockChange(null);
    // Closing the journal would lose a picture that exists only in memory.
    if (imageStore.hasUnstoredUploads()) return setNotice("Not locked: a picture is still uploading and can't be kept on this device meanwhile.");
    await outbox.flushEditors().catch(() => {});
    onLock(current);
  };
  useAutoLock(lock, lockNow);

  const backups = useBackupWarning();

  const signOut = async () => {
    const pages = outbox.pendingDates().length;
    const pictures = imageStore.pendingCount();
    const unsent = [pages && `changes on ${pages} ${pages === 1 ? "page" : "pages"}`, pictures && `${pictures} ${pictures === 1 ? "picture" : "pictures"}`].filter(Boolean).join(" and ");
    if (unsent && !window.confirm(`Not on the server yet: ${unsent}. Signing out now discards them. Sign out anyway?`)) return;
    clearFolds();
    await Promise.all([outbox.clearLocal(), imageStore.clearLocal()]);
    onSignOut();
  };

  const go = (target: string) => {
    onNavigate(target);
    setDrawerOpen(false);
  };

  // On phones the menu stays open, so the goals below the calendar can be seen following the
  // day and opened from there. Tapping the same day again closes it.
  const pickDay = (target: string) => (target === date ? setDrawerOpen(false) : onNavigate(target));

  return (
    <div ref={appRef} className="app" data-drawer={drawerOpen || undefined} data-goals={panelOpen || undefined}>
      <aside ref={sidebarRef} className="sidebar" aria-label="Journal navigation">
        <div className="sidebar-brand">
          <img src="/icon.svg" alt="" width={26} height={26} />
          <span>Journaler</span>
          <button type="button" className="icon-button drawer-close" aria-label="Close menu" onClick={() => setDrawerOpen(false)}>
            <Icon name="close" />
          </button>
        </div>
        <button type="button" className="sidebar-search" onClick={() => setSearchOpen(true)}>
          <Icon name="search" size={16} />
          <span>Search</span>
          <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"}</kbd>
        </button>
        <Calendar day={day} page={date} written={written} details={details} onSelect={pickDay} onViewYear={loadYear} />
        <GoalsNav page={date} day={day} details={details} onOpen={go} onProgress={() => setProgressOpen(true)} />
        <Outline editor={editor} onNavigate={() => setDrawerOpen(false)} />
        <div className="sidebar-foot">
          <button type="button" className="sidebar-user" onClick={() => setSettingsOpen(true)}>
            <Icon name="settings" size={16} />
            <span>{session.user.username}</span>
          </button>
          {lock && (
            <button type="button" className="icon-button" aria-label="Lock now" title="Lock now" onClick={() => void lockNow()}>
              <Icon name="lock" size={16} />
            </button>
          )}
          <button type="button" className="icon-button" aria-label="Import from Google Docs" title="Import" onClick={() => setImportOpen(true)}>
            <Icon name="upload" size={16} />
          </button>
          <button type="button" className="icon-button" aria-label="Export" title="Export" onClick={() => setExportOpen(true)}>
            <Icon name="download" size={16} />
          </button>
        </div>
      </aside>
      <div className="scrim" onClick={() => setDrawerOpen(false)} />

      {/* Keyed by date: each page gets fresh editor state and its own autosave queue. */}
      {outboxReady ? (
      <EntryView
        key={`${date}:${reloads}`}
        date={date}
        dataKey={session.dataKey}
        username={session.user.username}
        outbox={outbox}
        dayDetails={dayDetails}
        earlier={earlier}
        backups={backups}
        archive={archive}
        goalsOpen={goalsOpen}
        onToggleGoals={toggleGoals}
        imageStore={imageStore}
        spellChecker={spellChecker}
        onAddWord={addWord}
        editor={editor}
        onEditor={setEditor}
        onError={setNotice}
        onMenu={() => setDrawerOpen(true)}
        onNavigate={go}
        highlight={highlight?.date === date ? highlight.terms : undefined}
        onClearHighlight={() => setHighlight(null)}
      />
      ) : (
        <main className="main" aria-busy="true" />
      )}

      {panelOpen && (
        <GoalsPanel
          key={`${weekPage}:${reloads}`}
          page={weekPage}
          day={day}
          dataKey={session.dataKey}
          username={session.user.username}
          outbox={outbox}
          archive={archive}
          dayDetails={dayDetails}
          imageStore={imageStore}
          spellChecker={spellChecker}
          onAddWord={addWord}
          onError={setNotice}
          onOpen={go}
          onClose={() => toggleGoals(false)}
        />
      )}

      {notice && (
        <div className="toast" role="alert">
          <Icon name="alert" size={16} />
          <span>{notice}</span>
          <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => setNotice(null)}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      {searchOpen && (
        <SearchDialog
          archive={archive}
          initialQuery={lastQuery}
          onOpen={(day, query, terms) => {
            setLastQuery(query);
            setHighlight({ date: day, terms });
            setSearchOpen(false);
            go(day);
          }}
          onClose={() => setSearchOpen(false)}
        />
      )}

      {exportOpen && (
        <ExportDialog
          archive={archive}
          date={date}
          dataKey={session.dataKey}
          onPrint={(entries) => {
            setExportOpen(false);
            setPrinting(entries);
          }}
          onClose={() => setExportOpen(false)}
        />
      )}

      {progressOpen && (
        <ProgressDialog
          archive={archive}
          onOpen={(page) => {
            setProgressOpen(false);
            go(page);
          }}
          onClose={() => setProgressOpen(false)}
        />
      )}

      {importOpen && (
        <ImportDialog
          archive={archive}
          outbox={outbox}
          dataKey={session.dataKey}
          onImported={(dates) => {
            if (dates.includes(date) || dates.includes(weekPage)) setReloads((n) => n + 1);
            for (const year of new Set(dates.map((d) => Number(d.slice(0, 4))))) loadYear(year);
          }}
          onOpenDay={(day) => {
            setImportOpen(false);
            go(day);
          }}
          onClose={() => setImportOpen(false)}
        />
      )}

      {printing && (
        <PrintView
          entries={printing}
          imageStore={imageStore}
          onProgress={setNotice}
          onDone={(error) => {
            setPrinting(null);
            setNotice(error ?? null);
          }}
        />
      )}

      {settingsOpen && (
        <SettingsDialog
          username={session.user.username}
          onClose={() => setSettingsOpen(false)}
          onPasswordChanged={onKeyChanged}
          spelling={spelling.settings}
          onSpellingChange={spelling.update}
          dataKey={session.dataKey}
          archive={archive}
          lock={lock}
          onLockChange={onLockChange}
          onSignOut={() => void signOut()}
        />
      )}
    </div>
  );
}

/** A preference of this device, not of the account. */
const GOALS_PANEL = "journaler:goals-panel";

interface EntryViewProps {
  date: string;
  dataKey: CryptoKey;
  username: string;
  outbox: Outbox;
  dayDetails: DayDetailsStore;
  earlier: EarlierDay[];
  backups: ReturnType<typeof useBackupWarning>;
  archive: Archive;
  /** Whether the week's goals show beside the day. */
  goalsOpen: boolean;
  onToggleGoals: (open: boolean) => void;
  imageStore: ImageStore;
  spellChecker: SpellChecker;
  onAddWord: (word: string) => void;
  editor: Editor | null;
  onEditor: (editor: Editor | null) => void;
  onError: (message: string) => void;
  onMenu: () => void;
  onNavigate: (date: string) => void;
  highlight?: string[];
  onClearHighlight: () => void;
}

const PAGE_NAMES: Record<PageKind, { heading: string; previous: string; next: string; current: string }> = {
  day: { heading: "", previous: "Previous day", next: "Next day", current: "Today" },
  week: { heading: "Week goals", previous: "Previous week", next: "Next week", current: "This week" },
  month: { heading: "Month goals", previous: "Previous month", next: "Next month", current: "This month" },
  year: { heading: "Year goals", previous: "Previous year", next: "Next year", current: "This year" },
};

function EntryView(props: EntryViewProps) {
  const { date, dataKey, username, outbox, dayDetails, earlier, backups, archive, goalsOpen, onToggleGoals, imageStore, spellChecker, onAddWord, editor, onEditor, onError, onMenu, onNavigate, highlight, onClearHighlight } = props;
  const { load, saveState, saveError, conflict, change, resolveConflict, restore, retry } = useEntry(date, dataKey, username, outbox);
  const [historyOpen, setHistoryOpen] = useState(false);
  // What was just loaded may be newer than what the calendar knows (written on another device).
  const loaded = load.status === "ready" ? load.markdown : null;
  useEffect(() => {
    if (loaded !== null) dayDetails.set(date, loaded);
  }, [dayDetails, date, loaded]);
  const kind = pageKind(date);
  const goals = isGoalPage(date);
  const names = PAGE_NAMES[kind];
  const now = pageFor(kind, today());
  const { kicker, title } = goals ? { kicker: names.heading, title: periodTitle(date) } : dayHeading(date);

  // Alt+↑ / Alt+↓ move between days (or weeks, months, years) without leaving the keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        onNavigate(adjacentPage(date, e.key === "ArrowUp" ? -1 : 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [date, onNavigate]);

  return (
    <main className="main">
      <header className="topbar">
        <button type="button" className="icon-button menu-button" aria-label="Open calendar and outline" onClick={onMenu}>
          <Icon name="menu" />
        </button>
        <div className="day-nav">
          <button type="button" className="icon-button" aria-label={names.previous} title={`${names.previous} (Alt+↑)`} onClick={() => onNavigate(adjacentPage(date, -1))}>
            <Icon name="left" />
          </button>
          <button type="button" className="icon-button" aria-label={names.next} title={`${names.next} (Alt+↓)`} onClick={() => onNavigate(adjacentPage(date, 1))}>
            <Icon name="right" />
          </button>
          <button type="button" className="button small" disabled={date === now} onClick={() => onNavigate(now)}>
            {names.current}
          </button>
        </div>
        <Toolbar editor={load.status === "ready" ? editor : null} imageStore={imageStore} onError={onError} />
        <SaveStatus state={saveState} error={saveError} imageStore={imageStore} onRetry={() => void retry()} />
        {!goals && (
          <button
            type="button"
            className="icon-button goals-toggle"
            aria-label="Week goals beside the page"
            title="Week goals"
            aria-pressed={goalsOpen}
            onClick={() => onToggleGoals(!goalsOpen)}
          >
            <Icon name="goals" />
          </button>
        )}
        <button type="button" className="icon-button" aria-label="History" title="History" onClick={() => setHistoryOpen(true)}>
          <Icon name="history" />
        </button>
      </header>

      <div className="scroller">
        <article className="page">
          {backups.warning && (
            <p className="backup-warning small" role="alert">
              <Icon name="alert" size={16} />
              <span>{backups.warning}</span>
              <button type="button" className="link small" onClick={backups.hide}>
                Hide for today
              </button>
            </p>
          )}
          <header className="page-head">
            <p className="page-weekday">{kicker}</p>
            <h1 className="page-date">{title}</h1>
            {!goals && date > now && <p className="muted small">This day is in the future.</p>}
            {load.status === "ready" && load.offlineCopy && (
              <p className="muted small">You're offline. This is the copy saved on this device; edits will sync when you reconnect.</p>
            )}
          </header>
          <OnThisDay days={earlier} onOpen={onNavigate} />
          {highlight && highlight.length > 0 && (
            <p className="highlight-bar small">
              <Icon name="search" size={14} />
              <span>
                Highlighting {highlight.map((t) => `“${t}”`).join(", ")}
              </span>
              <button type="button" className="link small" onClick={onClearHighlight}>
                Clear
              </button>
            </p>
          )}
          {load.status === "loading" && <p className="muted page-status">Decrypting…</p>}
          {load.status === "error" && (
            <p className="form-error page-status" role="alert">
              {load.message}
            </p>
          )}
          {load.status === "ready" && goals && <CarryOver page={date} editor={editor} archive={archive} />}
          {load.status === "ready" && (
            <EntryEditor
              key={load.generation}
              page={date}
              initialMarkdown={load.markdown}
              imageStore={imageStore}
              spellChecker={spellChecker}
              onAddWord={onAddWord}
              onChange={change}
              onEditor={onEditor}
              onError={onError}
              highlight={highlight}
              placeholder={goals ? GOALS_PLACEHOLDER : undefined}
              repeats={goals ? { page: date, day: () => (covers(date, today()) ? today() : null) } : undefined}
              label={goals ? names.heading : undefined}
            />
          )}
        </article>
      </div>

      {conflict && <ConflictDialog conflict={conflict} onResolve={(choice) => void resolveConflict(choice)} />}
      {historyOpen && <HistoryDialog date={date} dataKey={dataKey} imageStore={imageStore} onRestore={restore} onClose={() => setHistoryOpen(false)} />}
    </main>
  );
}

/** "14 December 2026" under a "Monday" kicker, whatever order the locale uses. */
function dayHeading(date: string): { kicker: string; title: string } {
  const kicker = fromIsoDate(date).toLocaleDateString(undefined, { weekday: "long" });
  const full = longDate(date);
  return { kicker, title: full.replace(kicker, "").replace(/^[\s,]+|[\s,]+$/g, "") || full };
}

function SaveStatus({ state, error, imageStore, onRetry }: { state: SaveState; error: string | null; imageStore: ImageStore; onRetry: () => void }) {
  // Pictures from any page: "Saved" should mean nothing is left to send.
  const pictures = useSyncExternalStore(imageStore.subscribe, imageStore.pendingCount);
  const waiting = state === "saved" && pictures > 0;
  const [, tick] = useState(0);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  useEffect(() => {
    if (state === "saved") setSavedAt(Date.now());
  }, [state]);
  // Re-render periodically so "saved 2 minutes ago" stays current.
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const label: Record<SaveState, string> = {
    saved: "Saved",
    pending: "Editing…",
    saving: "Saving…",
    offline: "Offline. Will retry",
    error: "Couldn't save. Retrying",
    conflict: "Needs your choice",
  };

  return (
    <div className="save-status" data-state={state} role="status" aria-live="polite" title={error ?? (waiting ? "Your text is saved. Pictures upload by themselves when the server can be reached." : savedAt ? `Saved ${relativeTime(savedAt)}` : undefined)}>
      {state === "saved" && !waiting && <Icon name="check" size={14} />}
      {waiting && <Icon name="upload" size={14} />}
      {state === "offline" && <Icon name="cloudOff" size={14} />}
      {state === "error" && <Icon name="alert" size={14} />}
      <span>{waiting ? `${pictures} ${pictures === 1 ? "picture" : "pictures"} to upload` : label[state]}</span>
      {(state === "offline" || state === "error") && (
        <button type="button" className="link small" onClick={onRetry}>
          Retry now
        </button>
      )}
    </div>
  );
}
