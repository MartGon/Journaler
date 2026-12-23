import { readFileSync } from "node:fs";
import path from "node:path";

/*
 * When the journal was last backed up. deploy/backup.sh leaves these files (seconds since
 * 1970) in the data folder: one after each copy that passed its check, one for when another
 * machine last fetched the copies. Null: that kind of backup was never set up.
 */

export interface BackupStatus {
  madeAt: number | null;
  pulledAt: number | null;
}

function read(file: string): number | null {
  try {
    const seconds = Number(readFileSync(file, "utf8").trim());
    return Number.isInteger(seconds) && seconds > 0 ? seconds * 1000 : null;
  } catch {
    return null;
  }
}

export const backupStatus = (dataDir: string): BackupStatus => ({
  madeAt: read(path.join(dataDir, ".backup-made")),
  pulledAt: read(path.join(dataDir, ".backup-pulled")),
});
