import { Hono } from "hono";
import { transaction } from "./db.ts";
import { body } from "./http.ts";
import { decodeBase64 } from "./security.ts";
import type { AppDeps, AppEnv } from "./types.ts";

/*
 * Journal pages: one encrypted document per day, plus goal pages per week, month and
 * year. Each is identified by its period ("date" below): 2026-12-14, 2026-W51, 2026-12
 * or 2026. The server sees these, versions and timestamps only. Saves use optimistic concurrency: the client sends the version
 * it edited, and a stale version gets 409 with the current one so the client can
 * ask the user which to keep.
 */

const MAX_CIPHERTEXT = 4 * 1024 * 1024;
export const MAX_BATCH = 200;
/** Saves closer together than this update the latest revision instead of adding one. */
export const REVISION_WINDOW_MS = 10 * 60 * 1000;

interface EntryRow {
  date: string;
  version: number;
  ciphertext: Uint8Array;
  created_at: number;
  updated_at: number;
}

/** A day (2026-12-14), ISO week (2026-W51), month (2026-12) or year (2026). */
export function isValidPage(value: string): boolean {
  if (/^\d{4}$/.test(value)) return true;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return true;
  const week = value.match(/^(\d{4})-W(\d{2})$/);
  if (week) return Number(week[2]) >= 1 && Number(week[2]) <= weeksInYear(Number(week[1]));
  return isValidDate(value);
}

/** 53 when the ISO year starts or ends on a Thursday, otherwise 52. */
function weeksInYear(year: number): number {
  const weekday = (month: number, day: number) => new Date(Date.UTC(year, month, day)).getUTCDay();
  return weekday(0, 1) === 4 || weekday(11, 31) === 4 ? 53 : 52;
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const toJson = (row: EntryRow) => ({
  date: row.date,
  version: row.version,
  ciphertext: Buffer.from(row.ciphertext).toString("base64"),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export function entryRoutes({ db }: AppDeps) {
  const app = new Hono<AppEnv>();

  const listYear = db.prepare(
    "SELECT date, version, updated_at FROM entries WHERE user_id = ? AND date >= ? AND date <= ? AND length(date) = 10 ORDER BY date",
  );
  const getEntry = db.prepare("SELECT * FROM entries WHERE user_id = ? AND date = ?");
  const latestRevision = db.prepare("SELECT id, created_at FROM revisions WHERE user_id = ? AND date = ? ORDER BY id DESC LIMIT 1");

  // The days written in a year (goal pages are left out).
  app.get("/", (c) => {
    const year = c.req.query("year") ?? "";
    if (!/^\d{4}$/.test(year)) return c.json({ error: "Expected ?year=YYYY." }, 400);
    const rows = listYear.all(c.get("userId"), `${year}-01-01`, `${year}-12-31`) as Pick<EntryRow, "date" | "version" | "updated_at">[];
    return c.json({ entries: rows.map((r) => ({ date: r.date, version: r.version, updatedAt: r.updated_at })) });
  });

  // Every revision of every day (no content), to find images still used by history.
  app.get("/revisions", (c) => {
    const rows = db.prepare("SELECT id, date, updated_at FROM revisions WHERE user_id = ? ORDER BY id").all(c.get("userId")) as {
      id: number;
      date: string;
      updated_at: number;
    }[];
    return c.json({ revisions: rows.map((r) => ({ id: r.id, date: r.date, updatedAt: r.updated_at })) });
  });

  app.post("/revisions/batch", async (c) => {
    const input = await body(c);
    const ids = input.ids;
    if (!Array.isArray(ids) || ids.length > MAX_BATCH || !ids.every((id) => Number.isInteger(id))) {
      return c.json({ error: `Expected { ids } with at most ${MAX_BATCH} revision ids.` }, 400);
    }
    const get = db.prepare("SELECT id, date, ciphertext FROM revisions WHERE user_id = ? AND id = ?");
    const userId = c.get("userId");
    const revisions = (ids as number[]).flatMap((id) => {
      const row = get.get(userId, id) as { id: number; date: string; ciphertext: Uint8Array } | undefined;
      return row ? [{ id: row.id, date: row.date, ciphertext: Buffer.from(row.ciphertext).toString("base64") }] : [];
    });
    return c.json({ revisions });
  });

  // Every page with content, all years. Clients compare versions with their local copies.
  app.get("/index", (c) => {
    const rows = db.prepare("SELECT date, version, updated_at FROM entries WHERE user_id = ? ORDER BY date").all(c.get("userId")) as Pick<
      EntryRow,
      "date" | "version" | "updated_at"
    >[];
    return c.json({ entries: rows.map((r) => ({ date: r.date, version: r.version, updatedAt: r.updated_at })) });
  });

  // Several days at once (for search and export). Days without an entry are left out.
  app.post("/batch", async (c) => {
    const input = await body(c);
    const dates = input.dates;
    if (!Array.isArray(dates) || dates.length > MAX_BATCH || !dates.every((d) => typeof d === "string" && isValidPage(d))) {
      return c.json({ error: `Expected { dates } with at most ${MAX_BATCH} valid dates.` }, 400);
    }
    const userId = c.get("userId");
    const entries = (dates as string[]).flatMap((date) => {
      const row = getEntry.get(userId, date) as EntryRow | undefined;
      return row ? [toJson(row)] : [];
    });
    return c.json({ entries });
  });

  app.get("/:date", (c) => {
    const date = c.req.param("date");
    if (!isValidPage(date)) return c.json({ error: "Invalid date." }, 400);
    const row = getEntry.get(c.get("userId"), date) as EntryRow | undefined;
    return row ? c.json({ entry: toJson(row) }) : c.json({ error: "No entry for this day." }, 404);
  });

  app.put("/:date", async (c) => {
    const date = c.req.param("date");
    if (!isValidPage(date)) return c.json({ error: "Invalid date." }, 400);
    const input = await body(c);
    const baseVersion = input.baseVersion;
    const ciphertext = decodeBase64(input.ciphertext, { min: 28, max: MAX_CIPHERTEXT });
    if (!Number.isInteger(baseVersion) || (baseVersion as number) < 0 || !ciphertext) {
      return c.json({ error: "Expected { baseVersion, ciphertext }." }, 400);
    }
    const userId = c.get("userId");

    const result = transaction(db, () => {
      const current = getEntry.get(userId, date) as EntryRow | undefined;
      const currentVersion = current?.version ?? 0;
      if (currentVersion !== baseVersion) return { conflict: current ?? null };

      const now = Date.now();
      const version = currentVersion + 1;
      if (current) {
        db.prepare("UPDATE entries SET version = ?, ciphertext = ?, updated_at = ? WHERE user_id = ? AND date = ?").run(
          version, ciphertext, now, userId, date,
        );
      } else {
        db.prepare("INSERT INTO entries (user_id, date, version, ciphertext, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(
          userId, date, version, ciphertext, now, now,
        );
      }

      const latest = latestRevision.get(userId, date) as { id: number; created_at: number } | undefined;
      if (current && latest && now - latest.created_at < REVISION_WINDOW_MS) {
        db.prepare("UPDATE revisions SET version = ?, ciphertext = ?, updated_at = ? WHERE id = ?").run(version, ciphertext, now, latest.id);
      } else {
        db.prepare("INSERT INTO revisions (user_id, date, version, ciphertext, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(
          userId, date, version, ciphertext, now, now,
        );
      }
      return { saved: { version, updatedAt: now } };
    });

    if ("conflict" in result) {
      return c.json({ error: "This entry was changed on another device.", current: result.conflict ? toJson(result.conflict) : null }, 409);
    }
    return c.json(result.saved);
  });

  app.delete("/:date", (c) => {
    const date = c.req.param("date");
    if (!isValidPage(date)) return c.json({ error: "Invalid date." }, 400);
    const baseVersion = Number(c.req.query("baseVersion"));
    if (!Number.isInteger(baseVersion)) return c.json({ error: "Expected ?baseVersion=N." }, 400);
    const userId = c.get("userId");
    const conflict = transaction(db, () => {
      const current = getEntry.get(userId, date) as EntryRow | undefined;
      if (!current) return null;
      if (current.version !== baseVersion) return current;
      // Revisions are kept, so a deleted day can still be restored from history.
      db.prepare("DELETE FROM entries WHERE user_id = ? AND date = ?").run(userId, date);
      return null;
    });
    if (conflict) return c.json({ error: "This entry was changed on another device.", current: toJson(conflict) }, 409);
    return c.json({ ok: true });
  });

  app.get("/:date/revisions", (c) => {
    const date = c.req.param("date");
    if (!isValidPage(date)) return c.json({ error: "Invalid date." }, 400);
    const rows = db
      .prepare("SELECT id, version, created_at, updated_at FROM revisions WHERE user_id = ? AND date = ? ORDER BY id DESC")
      .all(c.get("userId"), date) as { id: number; version: number; created_at: number; updated_at: number }[];
    return c.json({ revisions: rows.map((r) => ({ id: r.id, version: r.version, createdAt: r.created_at, updatedAt: r.updated_at })) });
  });

  app.get("/:date/revisions/:id", (c) => {
    const date = c.req.param("date");
    const id = Number(c.req.param("id"));
    if (!isValidPage(date) || !Number.isInteger(id)) return c.json({ error: "Invalid revision." }, 400);
    const row = db
      .prepare("SELECT id, version, ciphertext, updated_at FROM revisions WHERE user_id = ? AND date = ? AND id = ?")
      .get(c.get("userId"), date, id) as { id: number; version: number; ciphertext: Uint8Array; updated_at: number } | undefined;
    if (!row) return c.json({ error: "No such revision." }, 404);
    return c.json({ revision: { id: row.id, version: row.version, ciphertext: Buffer.from(row.ciphertext).toString("base64"), updatedAt: row.updated_at } });
  });

  return app;
}
