import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { body } from "./http.ts";
import { randomToken } from "./security.ts";
import type { AppDeps, AppEnv } from "./types.ts";

/*
 * Encrypted images. The browser resizes, re-encodes (which strips EXIF/GPS metadata)
 * and encrypts each image before upload, so the server stores opaque bytes under a
 * random client-chosen id. Images are immutable: an id is written once and never changes.
 */

export const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
/**
 * Images younger than this are never deleted, whatever the client asks: another device
 * may have an unsent draft that uses them.
 */
export const MIN_DELETE_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_DELETE = 1000;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function imageRoutes({ db, config }: AppDeps) {
  const app = new Hono<AppEnv>();
  const root = path.join(config.dataDir, "images");
  const fileFor = (userId: number, id: string) => path.join(root, String(userId), id);

  const find = db.prepare("SELECT size FROM images WHERE user_id = ? AND id = ?");
  const insert = db.prepare("INSERT INTO images (user_id, id, size, created_at) VALUES (?, ?, ?, ?)");

  app.put("/:id", async (c) => {
    const id = c.req.param("id");
    if (!ID.test(id)) return c.json({ error: "Invalid image id." }, 400);
    const userId = c.get("userId");
    // Already stored (e.g. a retry after a lost response): ids are random and immutable.
    if (find.get(userId, id)) return c.json({ id, existed: true });

    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length < 29 || bytes.length > MAX_IMAGE_BYTES) return c.json({ error: "Image is empty or too large." }, 413);

    const file = fileFor(userId, id);
    mkdirSync(path.dirname(file), { recursive: true });
    // Write then rename, so a crash never leaves a half-written image under its real name.
    const temp = `${file}.${randomToken(6)}.tmp`;
    writeFileSync(temp, bytes);
    try {
      renameSync(temp, file);
      insert.run(userId, id, bytes.length, Date.now());
    } catch (error) {
      rmSync(temp, { force: true });
      if (find.get(userId, id)) return c.json({ id, existed: true });
      throw error;
    }
    return c.json({ id }, 201);
  });

  // Every stored image, for showing storage use and finding unused ones.
  app.get("/", (c) => {
    const rows = db.prepare("SELECT id, size, created_at FROM images WHERE user_id = ? ORDER BY created_at").all(c.get("userId")) as {
      id: string;
      size: number;
      created_at: number;
    }[];
    return c.json({ images: rows.map((r) => ({ id: r.id, size: r.size, createdAt: r.created_at })) });
  });

  /*
   * Deletes images the client found unused. The server can't read entries, so it can't
   * check that itself: it only deletes what it's explicitly told to, and nothing recent.
   */
  app.post("/delete", async (c) => {
    const input = await body(c);
    const ids = input.ids;
    if (!Array.isArray(ids) || ids.length > MAX_DELETE || !ids.every((id) => typeof id === "string" && ID.test(id))) {
      return c.json({ error: `Expected { ids } with at most ${MAX_DELETE} image ids.` }, 400);
    }
    const userId = c.get("userId");
    const cutoff = Date.now() - MIN_DELETE_AGE_MS;
    const get = db.prepare("SELECT size, created_at FROM images WHERE user_id = ? AND id = ?");
    const remove = db.prepare("DELETE FROM images WHERE user_id = ? AND id = ?");
    let deleted = 0;
    let bytes = 0;
    let tooRecent = 0;
    for (const id of new Set(ids as string[])) {
      const row = get.get(userId, id) as { size: number; created_at: number } | undefined;
      if (!row) continue;
      if (row.created_at > cutoff) {
        tooRecent++;
        continue;
      }
      // Row first: a crash between the two leaves an orphan file, which the startup sweep removes.
      remove.run(userId, id);
      rmSync(fileFor(userId, id), { force: true });
      deleted++;
      bytes += row.size;
    }
    return c.json({ deleted, bytes, tooRecent });
  });

  app.get("/:id", (c) => {
    const id = c.req.param("id");
    if (!ID.test(id)) return c.json({ error: "Invalid image id." }, 400);
    const userId = c.get("userId");
    if (!find.get(userId, id)) return c.json({ error: "No such image." }, 404);
    let bytes: Buffer;
    try {
      bytes = readFileSync(fileFor(userId, id));
    } catch {
      return c.json({ error: "Image file is missing on the server." }, 404);
    }
    return c.body(new Uint8Array(bytes), 200, {
      "Content-Type": "application/octet-stream",
      // Content never changes for an id, and it is encrypted: let the browser keep it.
      "Cache-Control": "private, max-age=31536000, immutable",
    });
  });

  return app;
}

/**
 * Removes files no database row points to: uploads interrupted mid-write (temporary
 * files) and images whose deletion was interrupted. Run at startup; anything modified in
 * the last hour is left alone in case an upload is in progress.
 */
export function sweepImageFiles({ db, config }: AppDeps, now = Date.now()): number {
  const root = path.join(config.dataDir, "images");
  if (!existsSync(root)) return 0;
  const known = db.prepare("SELECT 1 FROM images WHERE user_id = ? AND id = ?");
  let removed = 0;
  for (const user of readdirSync(root)) {
    const dir = path.join(root, user);
    if (!/^\d+$/.test(user) || !statSync(dir).isDirectory()) continue;
    for (const name of readdirSync(dir)) {
      const file = path.join(dir, name);
      if (now - statSync(file).mtimeMs < 60 * 60 * 1000) continue;
      if (!name.endsWith(".tmp") && known.get(Number(user), name)) continue;
      rmSync(file, { force: true });
      removed++;
    }
  }
  return removed;
}
