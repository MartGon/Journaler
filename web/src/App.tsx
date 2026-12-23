import { useCallback, useEffect, useState } from "react";
import { AuthScreen } from "./components/AuthScreen";
import { Journal } from "./components/Journal";
import { LockScreen } from "./components/LockScreen";
import { useSyncExternalStore } from "react";
import { api, isUnreachable, setSessionLostHandler, type User } from "./lib/api";
import { recallLock, type AppLock } from "./lib/appLock";
import { today } from "./lib/dates";
import { recallKey, rememberedAccount } from "./lib/keystore";
import { isPage } from "./lib/pages";
import { applyUpdate, subscribeUpdate, updateAvailable } from "./lib/pwa";
import { logout, type Unlocked } from "./lib/session";

type Phase =
  | { name: "starting" }
  | { name: "unreachable"; message: string }
  | { name: "signedOut"; registrationOpen: boolean }
  | { name: "locked"; user: User }
  /** The app lock is on: PIN, Face ID or password. */
  | { name: "appLocked"; user: User; lock: AppLock }
  | { name: "ready"; session: Unlocked; lock: AppLock | null };

/** The open page lives in the URL path, e.g. /2026-12-14 or /2026-W51 (a week's goals), so reloads and back/forward work. */
function dateFromPath(): string | null {
  const segment = window.location.pathname.slice(1);
  return isPage(segment) ? segment : null;
}

function useRouteDate(): [string, (date: string) => void] {
  const [date, setDate] = useState(() => dateFromPath() ?? today());

  useEffect(() => {
    if (window.location.pathname !== `/${date}`) window.history.replaceState(null, "", `/${date}`);
    const onPop = () => setDate(dateFromPath() ?? today());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // Only normalise the URL once, on first load.
  }, []);

  const navigate = useCallback((next: string) => {
    if (window.location.pathname !== `/${next}`) window.history.pushState(null, "", `/${next}`);
    setDate(next);
  }, []);

  return [date, navigate];
}

export function App() {
  return (
    <>
      <Screens />
      <UpdateBanner />
    </>
  );
}

/** Shown when a new version has been downloaded and is waiting for a reload. */
function UpdateBanner() {
  const available = useSyncExternalStore(subscribeUpdate, updateAvailable);
  if (!available) return null;
  return (
    <div className="update-banner" role="status">
      <span>A new version of Journaler is ready.</span>
      <button type="button" className="button small primary" onClick={applyUpdate}>
        Reload
      </button>
    </div>
  );
}

function Screens() {
  const [phase, setPhase] = useState<Phase>({ name: "starting" });
  const [date, navigate] = useRouteDate();

  const start = useCallback(async () => {
    try {
      const status = await api.status();
      if (!status.user) return setPhase({ name: "signedOut", registrationOpen: status.registrationOpen });
      const lock = await recallLock(status.user.username);
      if (lock) return setPhase({ name: "appLocked", user: status.user, lock });
      const dataKey = await recallKey(status.user.username);
      setPhase(dataKey ? { name: "ready", session: { user: status.user, dataKey }, lock: null } : { name: "locked", user: status.user });
    } catch (error) {
      if (isUnreachable(error)) {
        // Offline: a device that stays unlocked can open the journal from its local copy.
        // The server checks the session again once the connection is back.
        const lock = await recallLock();
        if (lock) return setPhase({ name: "appLocked", user: { username: lock.username }, lock });
        const account = await rememberedAccount();
        if (account) return setPhase({ name: "ready", session: { user: { username: account.username }, dataKey: account.key }, lock: null });
        return setPhase({
          name: "unreachable",
          message: "You're offline. The journal opens without a connection only on devices where you chose to stay unlocked.",
        });
      }
      setPhase({ name: "unreachable", message: error instanceof Error ? error.message : String(error) });
    }
  }, []);

  useEffect(() => {
    void start();
    setSessionLostHandler(() => void start());
  }, [start]);

  const signOut = useCallback(async () => {
    await logout();
    setPhase({ name: "starting" });
    void start();
  }, [start]);

  /** The lock stays on after signing in with the password, so look it up each time. */
  const open = useCallback(async (session: Unlocked) => {
    setPhase({ name: "ready", session, lock: await recallLock(session.user.username) });
  }, []);

  switch (phase.name) {
    case "starting":
      return <div className="splash" aria-busy="true" />;
    case "unreachable":
      return (
        <main className="auth">
          <div className="auth-card">
            <h1>Can't reach your journal</h1>
            <p className="muted">{phase.message}</p>
            <button type="button" className="button primary" onClick={() => void start()}>
              Try again
            </button>
          </div>
        </main>
      );
    case "signedOut":
    case "locked":
      return (
        <AuthScreen
          key={phase.name}
          registrationOpen={phase.name === "signedOut" && phase.registrationOpen}
          lockedUser={phase.name === "locked" ? phase.user : null}
          onUnlocked={open}
          onSignOut={signOut}
        />
      );
    case "appLocked":
      return <LockScreen user={phase.user} lock={phase.lock} onUnlocked={open} onSignOut={signOut} />;
    case "ready":
      return (
        <Journal
          session={phase.session}
          date={date}
          onNavigate={navigate}
          onKeyChanged={(dataKey) => setPhase({ ...phase, session: { ...phase.session, dataKey } })}
          lock={phase.lock}
          onLockChange={(lock) => setPhase((now) => (now.name === "ready" ? { ...now, lock } : now))}
          onLock={(lock) => setPhase({ name: "appLocked", user: phase.session.user, lock })}
          onSignOut={signOut}
        />
      );
  }
}
