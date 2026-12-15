import { Hono } from "hono";
import { transaction } from "./db.ts";
import { body } from "./http.ts";
import { decodeBase64 } from "./security.ts";
import type { AppDeps, AppEnv } from "./types.ts";

/*
 * Small encrypted documents per user, such as spelling settings and the personal
 * dictionary. Same optimistic-concurrency rules as entries: a save names the version
 * it was based on, and a stale save gets 409 with the current copy to merge with.
 */

const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const MAX_BYTES = 1024 * 1024;

interface Row {
  version: number;
  ciphertext: Uint8Array;
  updated_at: number;
}

const toJson = (row: Row) => ({ version: row.version, ciphertext: Buffer.from(row.ciphertext).toString("base64"), updatedAt: row.updated_at });

export function userDataRoutes({ db }: AppDeps) {
  const app = new Hono<AppEnv>();
  const get = db.prepare("SELECT version, ciphertext, updated_at FROM user_data WHERE user_id = ? AND name = ?");

  app.get("/:name", (c) => {
    const name = c.req.param("name");
    if (!NAME.test(name)) return c.json({ error: "Invalid name." }, 400);
    const row = get.get(c.get("userId"), name) as Row | undefined;
    return row ? c.json({ document: toJson(row) }) : c.json({ error: "Not found." }, 404);
  });

  app.put("/:name", async (c) => {
    const name = c.req.param("name");
    if (!NAME.test(name)) return c.json({ error: "Invalid name." }, 400);
    const input = await body(c);
    const baseVersion = input.baseVersion;
    const ciphertext = decodeBase64(input.ciphertext, { min: 28, max: MAX_BYTES });
    if (!Number.isInteger(baseVersion) || (baseVersion as number) < 0 || !ciphertext) {
      return c.json({ error: "Expected { baseVersion, ciphertext }." }, 400);
    }
    const userId = c.get("userId");
    const result = transaction(db, () => {
      const current = get.get(userId, name) as Row | undefined;
      if ((current?.version ?? 0) !== baseVersion) return { conflict: current ?? null };
      const now = Date.now();
      const version = (baseVersion as number) + 1;
      db.prepare(
        `INSERT INTO user_data (user_id, name, version, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id, name) DO UPDATE SET version = excluded.version, ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`,
      ).run(userId, name, version, ciphertext, now);
      return { saved: { version, updatedAt: now } };
    });
    if ("conflict" in result) {
      return c.json({ error: "Changed on another device.", current: result.conflict ? toJson(result.conflict) : null }, 409);
    }
    return c.json(result.saved);
  });

  return app;
}
