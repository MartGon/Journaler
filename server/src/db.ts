import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Ordered schema migrations. Each runs once; PRAGMA user_version records progress.
 * Never edit a migration that has shipped — append a new one instead.
 */
const migrations: string[] = [
  `
  CREATE TABLE meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE users (
    id                   INTEGER PRIMARY KEY,
    username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
    -- Key-derivation parameters (JSON, includes the salt). Needed by the client before login.
    kdf                  TEXT NOT NULL,
    -- SHA-256 of the client-derived auth key. The password itself never reaches the server.
    auth_hash            BLOB NOT NULL,
    recovery_auth_hash   BLOB NOT NULL,
    -- The data key, encrypted ("wrapped") by the password key and by the recovery key.
    wrapped_key          TEXT NOT NULL,
    recovery_wrapped_key TEXT NOT NULL,
    created_at           INTEGER NOT NULL,
    updated_at           INTEGER NOT NULL
  );

  CREATE TABLE sessions (
    token_hash BLOB PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  -- One row per journal day. Only the date and timestamps are visible to the server;
  -- the content is end-to-end encrypted.
  CREATE TABLE entries (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date       TEXT NOT NULL,
    version    INTEGER NOT NULL,
    ciphertext BLOB NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, date)
  ) WITHOUT ROWID;

  -- Snapshots of past entry contents. Autosaves within a short window are coalesced
  -- into one revision, so history stays useful rather than keystroke-by-keystroke.
  CREATE TABLE revisions (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date       TEXT NOT NULL,
    version    INTEGER NOT NULL,
    ciphertext BLOB NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX revisions_entry ON revisions(user_id, date, id);
  `,
  `
  -- Encrypted image blobs live on disk (DATA_DIR/images/<user>/<id>); this indexes them.
  -- Ids are random UUIDs chosen by the client and bound into the ciphertext.
  CREATE TABLE images (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id         TEXT NOT NULL,
    size       INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  ) WITHOUT ROWID;
  `,
  `
  -- Small encrypted per-user documents (e.g. spelling preferences and personal dictionary),
  -- versioned like entries so concurrent edits from two devices are detected.
  CREATE TABLE user_data (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    version    INTEGER NOT NULL,
    ciphertext BLOB NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, name)
  ) WITHOUT ROWID;
  `,
];

export type Db = DatabaseSync;

export function openDb(file: string): Db {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db);
  return db;
}

function migrate(db: Db) {
  const { user_version: current } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let i = current; i < migrations.length; i++) {
    db.exec("BEGIN");
    try {
      db.exec(migrations[i]!);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** A per-installation random secret, created on first use. */
export function serverSecret(db: Db, randomHex: () => string): string {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'secret'").get() as { value: string } | undefined;
  if (row) return row.value;
  const value = randomHex();
  db.prepare("INSERT INTO meta (key, value) VALUES ('secret', ?)").run(value);
  return value;
}
