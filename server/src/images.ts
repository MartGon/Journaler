import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { randomToken } from "./security.ts";
import type { AppDeps, AppEnv } from "./types.ts";

/*
 * Encrypted images. The browser resizes, re-encodes (which strips EXIF/GPS metadata)
 * and encrypts each image before upload, so the server stores opaque bytes under a
 * random client-chosen id. Images are immutable: an id is written once and never changes.
 */

export const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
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
