import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { backup as sqliteBackup, DatabaseSync } from "node:sqlite";
import { loadConfig } from "./config.ts";

/*
 * Consistent copy of the data directory, safe to run while the server is up:
 *
 *     node src/backup.ts /path/to/backup-folder
 *     docker exec journaler node src/backup.ts /data/backups/2026-12-15
 *
 * The database is copied with SQLite's online backup API; images are immutable files
 * written by rename, so a plain copy of them is consistent too. Everything is still
 * encrypted: restore by pointing DATA_DIR at the folder.
 */

export async function backup(dataDir: string, dest: string): Promise<{ images: number }> {
  if (existsSync(dest) && readdirSync(dest).length > 0) throw new Error(`${dest} is not empty.`);
  mkdirSync(dest, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, "journal.db"), { readOnly: true });
  try {
    await sqliteBackup(db, path.join(dest, "journal.db"));
  } finally {
    db.close();
  }
  const images = path.join(dataDir, "images");
  let count = 0;
  if (existsSync(images)) {
    cpSync(images, path.join(dest, "images"), {
      recursive: true,
      // Skip uploads still being written (temporary names).
      filter: (src) => !path.basename(src).includes(".tmp"),
    });
    count = readdirSync(path.join(dest, "images"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;
  }
  return { images: count };
}

if (import.meta.main) {
  const dest = process.argv[2];
  if (!dest) {
    console.error("Usage: node src/backup.ts <empty destination folder>");
    process.exit(1);
  }
  const { dataDir } = loadConfig();
  const target = path.resolve(dest);
  const imagesDir = path.join(dataDir, "images");
  if (target === dataDir || target === imagesDir || target.startsWith(imagesDir + path.sep)) {
    console.error("Choose a destination other than the data or images folder.");
    process.exit(1);
  }
  const { images } = await backup(dataDir, target);
  console.log(`Backed up the database and ${images} images to ${target}`);
}
