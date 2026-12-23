import { useCallback, useEffect, useState } from "react";
import { api, type BackupStatus } from "./api";
import { toIsoDate } from "./dates";

/*
 * Warns when backups stop. They're made outside the app (deploy/backup.sh), so without
 * this nobody would notice until one was needed.
 */

const DAY = 86_400_000;
/** Made every night: this is two missed in a row. */
const MADE_MAX = 3 * DAY;
/** The other machine may be off for a few days. */
const PULLED_MAX = 7 * DAY;

const days = (since: number, now: number) => Math.floor((now - since) / DAY);

/** What's wrong with the backups, if anything. Ones never set up aren't a problem. */
export function backupProblem({ madeAt, pulledAt }: BackupStatus, now = Date.now()): string | null {
  if (madeAt !== null && now - madeAt > MADE_MAX) return `The last good backup of your journal is ${days(madeAt, now)} days old. Check the backup on the server.`;
  if (pulledAt !== null && now - pulledAt > PULLED_MAX) return `Your other computer hasn't fetched the backups for ${days(pulledAt, now)} days. If the server's disk failed, newer writing would be lost.`;
  return null;
}

const HIDDEN = "journaler:backup-warning-hidden";

/** The warning to show now, checked on opening and on return. Hiding it lasts until tomorrow. */
export function useBackupWarning(): { warning: string | null; hide: () => void } {
  const [problem, setProblem] = useState<string | null>(null);
  const [hiddenOn, setHiddenOn] = useState(() => {
    try {
      return localStorage.getItem(HIDDEN);
    } catch {
      return null;
    }
  });

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "hidden") return;
      // Offline says nothing about the backups: keep what's known.
      api.backupStatus().then((status) => setProblem(backupProblem(status)), () => {});
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);

  const today = toIsoDate(new Date());
  const hide = useCallback(() => {
    const day = toIsoDate(new Date());
    setHiddenOn(day);
    try {
      localStorage.setItem(HIDDEN, day);
    } catch {
      // Storage disabled: it's back on the next visit.
    }
  }, []);
  return { warning: hiddenOn === today ? null : problem, hide };
}
