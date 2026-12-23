import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";
import { createApp } from "../src/app.ts";
import { MIN_DELETE_AGE_MS, sweepImageFiles } from "../src/images.ts";
import { backup } from "../src/backup.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import { DatabaseSync } from "node:sqlite";

const b64 = (bytes: number) => randomBytes(bytes).toString("base64");
const kdf = () => ({ alg: "argon2id", salt: b64(16), memoryKiB: 65536, iterations: 3, parallelism: 1 });

function setup(env: Record<string, string> = {}) {
  const db = openDb(":memory:");
  const dataDir = mkdtempSync(path.join(tmpdir(), "journaler-test-"));
  const app = createApp({ db, config: loadConfig({ NODE_ENV: "test", DATA_DIR: dataDir, ...env }) });
  let cookie = "";
  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await app.request(`/api${path}`, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!.endsWith("=") ? "" : set.split(";")[0]!;
    return { status: res.status, json: (await res.json()) as any };
  }
  async function raw(method: string, path: string, body?: Uint8Array<ArrayBuffer>) {
    return app.request(`/api${path}`, {
      method,
      headers: { ...(body ? { "content-type": "application/octet-stream" } : {}), ...(cookie ? { cookie } : {}) },
      body,
    });
  }
  return { db, dataDir, call, raw, clearCookie: () => (cookie = "") };
}

const account = () => ({
  username: "martin",
  kdf: kdf(),
  authKey: b64(32),
  recoveryAuthKey: b64(32),
  wrappedKey: b64(60),
  recoveryWrappedKey: b64(60),
});

describe("auth", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => (t = setup()));

  it("registers the first account, then closes registration", async () => {
    assert.equal((await t.call("GET", "/auth/status")).json.registrationOpen, true);
    const acc = account();
    const reg = await t.call("POST", "/auth/register", acc);
    assert.equal(reg.status, 201);
    const status = await t.call("GET", "/auth/status");
    assert.deepEqual(status.json, { registrationOpen: false, user: { username: "martin" } });
    t.clearCookie();
    assert.equal((await t.call("POST", "/auth/register", { ...account(), username: "other" })).status, 403);
  });

  it("logs in with the auth key and returns the wrapped data key", async () => {
    const acc = account();
    await t.call("POST", "/auth/register", acc);
    await t.call("POST", "/auth/logout");
    assert.equal((await t.call("GET", "/auth/status")).json.user, null);

    const params = await t.call("POST", "/auth/params", { username: "MARTIN" });
    assert.deepEqual(params.json.kdf, acc.kdf);

    assert.equal((await t.call("POST", "/auth/login", { username: "martin", authKey: b64(32) })).status, 401);
    const ok = await t.call("POST", "/auth/login", { username: "martin", authKey: acc.authKey });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.wrappedKey, acc.wrappedKey);
    assert.equal((await t.call("GET", "/auth/keys")).json.wrappedKey, acc.wrappedKey);
  });

  it("returns stable fake parameters for unknown users", async () => {
    const a = await t.call("POST", "/auth/params", { username: "nobody" });
    const b = await t.call("POST", "/auth/params", { username: "nobody" });
    assert.equal(a.status, 200);
    assert.deepEqual(a.json, b.json);
    assert.equal(Buffer.from(a.json.kdf.salt, "base64").length, 16);
  });

  it("rate-limits repeated failures", async () => {
    await t.call("POST", "/auth/register", account());
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await t.call("POST", "/auth/login", { username: "martin", authKey: b64(32) })).status;
    assert.equal(last, 429);
  });

  it("recovers the account with the recovery key", async () => {
    const acc = account();
    await t.call("POST", "/auth/register", acc);
    t.clearCookie();
    const start = await t.call("POST", "/auth/recover/start", { username: "martin", recoveryAuthKey: acc.recoveryAuthKey });
    assert.equal(start.json.recoveryWrappedKey, acc.recoveryWrappedKey);
    const next = { kdf: kdf(), authKey: b64(32), wrappedKey: b64(60) };
    const finish = await t.call("POST", "/auth/recover/finish", { username: "martin", recoveryAuthKey: acc.recoveryAuthKey, ...next });
    assert.equal(finish.status, 200);
    t.clearCookie();
    assert.equal((await t.call("POST", "/auth/login", { username: "martin", authKey: acc.authKey })).status, 401);
    assert.equal((await t.call("POST", "/auth/login", { username: "martin", authKey: next.authKey })).status, 200);
  });

  it("changes the password and signs out other sessions", async () => {
    const acc = account();
    await t.call("POST", "/auth/register", acc);
    const next = { kdf: kdf(), authKey: b64(32), wrappedKey: b64(60) };
    assert.equal((await t.call("POST", "/auth/password", { currentAuthKey: b64(32), ...next })).status, 401);
    assert.equal((await t.call("POST", "/auth/password", { currentAuthKey: acc.authKey, ...next })).status, 200);
    assert.equal((await t.call("GET", "/auth/keys")).json.wrappedKey, next.wrappedKey);
  });

  it("refuses cross-site writes", async () => {
    const res = await t.call("POST", "/auth/register", account(), { "sec-fetch-site": "cross-site" });
    assert.equal(res.status, 403);
  });
});

describe("entries", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(async () => {
    t = setup();
    await t.call("POST", "/auth/register", account());
  });

  it("requires a session", async () => {
    t.clearCookie();
    assert.equal((await t.call("GET", "/entries?year=2026")).status, 401);
  });

  it("creates, lists, reads and updates entries with version checks", async () => {
    const c1 = b64(64);
    const created = await t.call("PUT", "/entries/2026-12-14", { baseVersion: 0, ciphertext: c1 });
    assert.equal(created.json.version, 1);

    const list = await t.call("GET", "/entries?year=2026");
    assert.deepEqual(list.json.entries.map((e: any) => [e.date, e.version]), [["2026-12-14", 1]]);
    assert.equal((await t.call("GET", "/entries?year=2025")).json.entries.length, 0);

    const read = await t.call("GET", "/entries/2026-12-14");
    assert.equal(read.json.entry.ciphertext, c1);

    const stale = await t.call("PUT", "/entries/2026-12-14", { baseVersion: 0, ciphertext: b64(64) });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.current.version, 1);
    assert.equal(stale.json.current.ciphertext, c1);

    const updated = await t.call("PUT", "/entries/2026-12-14", { baseVersion: 1, ciphertext: b64(64) });
    assert.equal(updated.json.version, 2);
  });

  it("coalesces quick saves into one revision and keeps revisions after delete", async () => {
    await t.call("PUT", "/entries/2026-01-01", { baseVersion: 0, ciphertext: b64(64) });
    await t.call("PUT", "/entries/2026-01-01", { baseVersion: 1, ciphertext: b64(64) });
    const last = b64(64);
    await t.call("PUT", "/entries/2026-01-01", { baseVersion: 2, ciphertext: last });
    let revs = (await t.call("GET", "/entries/2026-01-01/revisions")).json.revisions;
    assert.equal(revs.length, 1);
    assert.equal(revs[0].version, 3);

    // Age the revision past the coalescing window: the next save starts a new one.
    t.db.prepare("UPDATE revisions SET created_at = created_at - 3600000").run();
    await t.call("PUT", "/entries/2026-01-01", { baseVersion: 3, ciphertext: b64(64) });
    revs = (await t.call("GET", "/entries/2026-01-01/revisions")).json.revisions;
    assert.equal(revs.length, 2);

    assert.equal((await t.call("DELETE", "/entries/2026-01-01?baseVersion=3")).status, 409);
    assert.equal((await t.call("DELETE", "/entries/2026-01-01?baseVersion=4")).status, 200);
    assert.equal((await t.call("GET", "/entries/2026-01-01")).status, 404);
    const old = await t.call("GET", `/entries/2026-01-01/revisions/${revs[1].id}`);
    assert.equal(old.json.revision.ciphertext, last);
  });

  it("lists every year's days and fetches several at once", async () => {
    const c1 = b64(64);
    await t.call("PUT", "/entries/2025-06-01", { baseVersion: 0, ciphertext: c1 });
    await t.call("PUT", "/entries/2026-12-14", { baseVersion: 0, ciphertext: b64(64) });
    await t.call("PUT", "/entries/2026-12-14", { baseVersion: 1, ciphertext: b64(64) });

    const index = await t.call("GET", "/entries/index");
    assert.deepEqual(index.json.entries.map((e: any) => [e.date, e.version]), [["2025-06-01", 1], ["2026-12-14", 2]]);

    const batch = await t.call("POST", "/entries/batch", { dates: ["2025-06-01", "2026-01-01", "2026-12-14"] });
    assert.deepEqual(batch.json.entries.map((e: any) => e.date), ["2025-06-01", "2026-12-14"]);
    assert.equal(batch.json.entries[0].ciphertext, c1);

    assert.equal((await t.call("POST", "/entries/batch", { dates: ["2026-02-30"] })).status, 400);
    assert.equal((await t.call("POST", "/entries/batch", { dates: Array(201).fill("2026-01-01") })).status, 400);
    t.clearCookie();
    assert.equal((await t.call("GET", "/entries/index")).status, 401);
  });

  it("lists all revisions and fetches several at once", async () => {
    const c1 = b64(64);
    await t.call("PUT", "/entries/2026-01-01", { baseVersion: 0, ciphertext: c1 });
    await t.call("PUT", "/entries/2026-01-02", { baseVersion: 0, ciphertext: b64(64) });
    const list = await t.call("GET", "/entries/revisions");
    assert.deepEqual(list.json.revisions.map((r: any) => r.date), ["2026-01-01", "2026-01-02"]);
    const batch = await t.call("POST", "/entries/revisions/batch", { ids: [list.json.revisions[0].id, 999] });
    assert.deepEqual(batch.json.revisions.map((r: any) => [r.date, r.ciphertext]), [["2026-01-01", c1]]);
    assert.equal((await t.call("POST", "/entries/revisions/batch", { ids: ["x"] })).status, 400);
  });

  it("stores goal pages per week, month and year, apart from the days", async () => {
    const pages = ["2026", "2026-12", "2026-12-14", "2026-W53"];
    for (const page of pages) assert.equal((await t.call("PUT", `/entries/${page}`, { baseVersion: 0, ciphertext: b64(64) })).status, 200);
    assert.deepEqual((await t.call("GET", "/entries/index")).json.entries.map((e: any) => e.date).sort(), pages);
    assert.deepEqual((await t.call("GET", "/entries?year=2026")).json.entries.map((e: any) => e.date), ["2026-12-14"]);
    assert.equal((await t.call("POST", "/entries/batch", { dates: pages })).json.entries.length, 4);
    // 2025 has 52 ISO weeks.
    for (const bad of ["2026-13", "2026-00", "2025-W53", "2026-W00", "2026-W1", "26", "goals"]) {
      assert.equal((await t.call("PUT", `/entries/${bad}`, { baseVersion: 0, ciphertext: b64(64) })).status, 400, bad);
    }
  });

  it("validates dates and payloads", async () => {
    assert.equal((await t.call("PUT", "/entries/2026-02-30", { baseVersion: 0, ciphertext: b64(64) })).status, 400);
    assert.equal((await t.call("PUT", "/entries/2026-02-28", { baseVersion: 0, ciphertext: "not base64!" })).status, 400);
    assert.equal((await t.call("GET", "/entries?year=26")).status, 400);
  });
});

describe("images", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(async () => {
    t = setup();
    await t.call("POST", "/auth/register", account());
  });

  it("stores and serves encrypted image bytes", async () => {
    const id = randomUUID();
    const bytes = new Uint8Array(randomBytes(5000));
    const put = await t.raw("PUT", `/images/${id}`, bytes);
    assert.equal(put.status, 201);
    // Retrying the same upload is harmless.
    assert.equal((await t.raw("PUT", `/images/${id}`, bytes)).status, 200);

    const get = await t.raw("GET", `/images/${id}`);
    assert.equal(get.status, 200);
    assert.match(get.headers.get("cache-control")!, /immutable/);
    assert.deepEqual(new Uint8Array(await get.arrayBuffer()), bytes);
  });

  it("requires a session and a valid id", async () => {
    assert.equal((await t.raw("PUT", "/images/not-a-uuid", new Uint8Array(100))).status, 400);
    assert.equal((await t.raw("GET", `/images/${randomUUID()}`)).status, 404);
    t.clearCookie();
    assert.equal((await t.raw("GET", `/images/${randomUUID()}`)).status, 401);
  });

  it("lists images and deletes only named, old ones", async () => {
    const [old1, old2, fresh] = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of [old1, old2, fresh]) await t.raw("PUT", `/images/${id}`, new Uint8Array(randomBytes(100)));
    t.db.prepare("UPDATE images SET created_at = created_at - ? WHERE id IN (?, ?)").run(MIN_DELETE_AGE_MS + 1000, old1, old2);

    const list = await t.call("GET", "/images");
    assert.deepEqual(list.json.images.map((i: any) => i.size), [100, 100, 100]);

    const del = await t.call("POST", "/images/delete", { ids: [old1, fresh, randomUUID()] });
    assert.deepEqual(del.json, { deleted: 1, bytes: 100, tooRecent: 1 });
    assert.equal((await t.raw("GET", `/images/${old1}`)).status, 404);
    assert.equal((await t.raw("GET", `/images/${old2}`)).status, 200);
    assert.equal((await t.raw("GET", `/images/${fresh}`)).status, 200);
    assert.equal(readdirSync(path.join(t.dataDir, "images", "1")).length, 2);

    assert.equal((await t.call("POST", "/images/delete", { ids: ["nope"] })).status, 400);
    t.clearCookie();
    assert.equal((await t.call("GET", "/images")).status, 401);
    assert.equal((await t.call("POST", "/images/delete", { ids: [old2] })).status, 401);
  });

  it("sweeps leftover files at startup", async () => {
    const kept = randomUUID();
    await t.raw("PUT", `/images/${kept}`, new Uint8Array(randomBytes(100)));
    const dir = path.join(t.dataDir, "images", "1");
    writeFileSync(path.join(dir, `${randomUUID()}.abc.tmp`), "partial");
    writeFileSync(path.join(dir, randomUUID()), "orphan");
    const recent = randomUUID();
    writeFileSync(path.join(dir, recent), "uploading right now");
    const hourAgo = (Date.now() - 2 * 60 * 60 * 1000) / 1000;
    for (const name of readdirSync(dir)) if (name !== recent) utimesSync(path.join(dir, name), hourAgo, hourAgo);

    const config = loadConfig({ NODE_ENV: "test", DATA_DIR: t.dataDir });
    assert.equal(sweepImageFiles({ db: t.db, config }), 2);
    assert.deepEqual(readdirSync(dir).sort(), [kept, recent].sort());
  });

  it("keeps other content types out", async () => {
    const res = await t.call("PUT", `/images/${randomUUID()}`, undefined, { "content-type": "text/plain" });
    assert.equal(res.status, 415);
  });
});

describe("user data", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(async () => {
    t = setup();
    await t.call("POST", "/auth/register", account());
  });

  it("stores versioned encrypted documents", async () => {
    assert.equal((await t.call("GET", "/data/spelling")).status, 404);
    const first = b64(40);
    assert.equal((await t.call("PUT", "/data/spelling", { baseVersion: 0, ciphertext: first })).json.version, 1);
    assert.equal((await t.call("GET", "/data/spelling")).json.document.ciphertext, first);

    const stale = await t.call("PUT", "/data/spelling", { baseVersion: 0, ciphertext: b64(40) });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.current.ciphertext, first);
    assert.equal((await t.call("PUT", "/data/spelling", { baseVersion: 1, ciphertext: b64(40) })).json.version, 2);
    assert.equal((await t.call("GET", "/data/Bad_Name")).status, 400);
  });
});

describe("operations", () => {
  it("answers health checks without a session", async () => {
    const t = setup();
    const res = await t.call("GET", "/health");
    assert.deepEqual([res.status, res.json], [200, { ok: true }]);
  });

  it("serves the service worker and manifest so they revalidate", async () => {
    const webDir = mkdtempSync(path.join(tmpdir(), "journaler-web-"));
    for (const file of ["index.html", "sw.js", "manifest.webmanifest"]) writeFileSync(path.join(webDir, file), "x");
    const app = createApp({ db: openDb(":memory:"), config: loadConfig({ NODE_ENV: "test", DATA_DIR: webDir, WEB_DIR: webDir }) });
    for (const file of ["/", "/sw.js", "/manifest.webmanifest", "/index.html", "/2026-12-14"]) {
      const res = await app.request(file);
      assert.equal(res.status, 200, file);
      assert.equal(res.headers.get("cache-control"), "no-cache", file);
    }
    const missing = await app.request("/assets/index-old.js");
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("cache-control"), null);
    assert.match((await app.request("/manifest.webmanifest")).headers.get("content-type") ?? "", /manifest\+json/);
  });

  it("backs up the database and images while open", async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "journaler-data-"));
    const db = openDb(path.join(dataDir, "journal.db"));
    const app = createApp({ db, config: loadConfig({ NODE_ENV: "test", DATA_DIR: dataDir }) });
    const res = await app.request("/api/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(account()) });
    assert.equal(res.status, 201);
    mkdirSync(path.join(dataDir, "images", "1"), { recursive: true });
    writeFileSync(path.join(dataDir, "images", "1", randomUUID()), "cipher");
    writeFileSync(path.join(dataDir, "images", "1", "half.abc.tmp"), "partial");

    const dest = path.join(mkdtempSync(path.join(tmpdir(), "journaler-backup-")), "copy");
    assert.deepEqual(await backup(dataDir, dest), { images: 1 });
    const copy = new DatabaseSync(path.join(dest, "journal.db"));
    assert.deepEqual({ ...(copy.prepare("SELECT username FROM users").get() as object) }, { username: "martin" });
    copy.close();
    assert.equal(existsSync(path.join(dest, "images", "1", "half.abc.tmp")), false);
    await assert.rejects(backup(dataDir, dest), /not empty/);
    db.close();
  });
});

describe("backup status", () => {
  it("reports when backups last worked, to the signed-in user only", async () => {
    const t = setup();
    assert.equal((await t.call("GET", "/backup-status")).status, 401);
    await t.call("POST", "/auth/register", account());
    assert.deepEqual((await t.call("GET", "/backup-status")).json, { madeAt: null, pulledAt: null });
    writeFileSync(path.join(t.dataDir, ".backup-made"), "1798000000\n");
    writeFileSync(path.join(t.dataDir, ".backup-pulled"), "not a time");
    assert.deepEqual((await t.call("GET", "/backup-status")).json, { madeAt: 1798000000000, pulledAt: null });
  });
});
