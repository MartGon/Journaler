import type { Context, MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { serverSecret, transaction } from "./db.ts";
import { body } from "./http.ts";
import { RateLimiter, decodeBase64, hmac, randomToken, safeEqual, sha256 } from "./security.ts";
import { DEFAULT_KDF, type AppDeps, type AppEnv, type KdfParams } from "./types.ts";

/*
 * Authentication for an end-to-end encrypted journal.
 *
 * The browser stretches the password with Argon2id and splits the result into two
 * keys: an auth key, sent here, and a wrapping key that never leaves the browser.
 * The server only stores a hash of the auth key plus the user's data key encrypted
 * ("wrapped") by the wrapping key, so it can authenticate the user without being
 * able to read anything they write. A recovery key works the same way.
 */

interface UserRow {
  id: number;
  username: string;
  kdf: string;
  auth_hash: Uint8Array;
  recovery_auth_hash: Uint8Array;
  wrapped_key: string;
  recovery_wrapped_key: string;
}

const USERNAME = /^[a-zA-Z0-9._-]{1,64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export function authRoutes({ db, config }: AppDeps) {
  const app = new Hono<AppEnv>();
  const secret = serverSecret(db, () => randomToken(32));
  const cookieName = config.secureCookies ? "__Host-journaler_session" : "journaler_session";
  const sessionMs = config.sessionDays * DAY_MS;
  // Failed attempts per client IP and per username.
  const ipLimiter = new RateLimiter(20, 15 * 60 * 1000);
  const userLimiter = new RateLimiter(10, 15 * 60 * 1000);

  const findUser = db.prepare("SELECT * FROM users WHERE username = ?");
  const userById = db.prepare("SELECT id, username FROM users WHERE id = ?");
  const countUsers = db.prepare("SELECT COUNT(*) AS n FROM users");
  const insertSession = db.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)");
  const findSession = db.prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ? AND expires_at > ?");
  const extendSession = db.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?");
  const deleteSession = db.prepare("DELETE FROM sessions WHERE token_hash = ?");
  const deleteUserSessions = db.prepare("DELETE FROM sessions WHERE user_id = ?");
  const purgeSessions = db.prepare("DELETE FROM sessions WHERE expires_at <= ?");

  const registrationOpen = () =>
    config.registration === "open" ||
    (config.registration === "first" && (countUsers.get() as { n: number }).n === 0);

  function startSession(c: Context, userId: number) {
    const token = randomToken();
    const now = Date.now();
    purgeSessions.run(now);
    insertSession.run(sha256(token), userId, now, now + sessionMs);
    setSessionCookie(c, token);
  }

  function setSessionCookie(c: Context, token: string) {
    setCookie(c, cookieName, token, {
      httpOnly: true,
      secure: config.secureCookies,
      sameSite: "Strict",
      path: "/",
      maxAge: Math.floor(sessionMs / 1000),
    });
  }

  /** Resolves the session cookie to a user id, sliding the expiry forward when it is half used. */
  function sessionUser(c: Context): number | null {
    const token = getCookie(c, cookieName);
    if (!token) return null;
    const now = Date.now();
    const hash = sha256(token);
    const row = findSession.get(hash, now) as { user_id: number; expires_at: number } | undefined;
    if (!row) return null;
    if (row.expires_at - now < sessionMs / 2) {
      extendSession.run(now + sessionMs, hash);
      setSessionCookie(c, token);
    }
    return row.user_id;
  }

  function clientIp(c: Context): string {
    if (config.trustProxy) {
      const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
      if (forwarded) return forwarded;
    }
    const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
    return incoming?.socket?.remoteAddress ?? "unknown";
  }

  /** Runs a credential check under both rate limiters. */
  function limited(c: Context, username: string, check: () => Response | null): Response {
    const ipKey = clientIp(c);
    const userKey = username.toLowerCase();
    const wait = Math.max(ipLimiter.blockedFor(ipKey), userLimiter.blockedFor(userKey));
    if (wait > 0) {
      c.header("Retry-After", String(Math.ceil(wait / 1000)));
      return c.json({ error: "Too many attempts. Try again later." }, 429);
    }
    const ok = check();
    if (ok) {
      userLimiter.reset(userKey);
      return ok;
    }
    ipLimiter.fail(ipKey);
    userLimiter.fail(userKey);
    return c.json({ error: "Incorrect username or password." }, 401);
  }

  const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
    const userId = sessionUser(c);
    if (userId === null) return c.json({ error: "Not signed in." }, 401);
    c.set("userId", userId);
    await next();
  };

  app.get("/status", (c) => {
    const userId = sessionUser(c);
    const user = userId === null ? null : (userById.get(userId) as { username: string } | undefined);
    return c.json({ registrationOpen: registrationOpen(), user: user ? { username: user.username } : null });
  });

  // Key-derivation parameters for a username. Unknown usernames get stable fake
  // parameters, so this endpoint does not reveal which accounts exist.
  app.post("/params", async (c) => {
    const { username } = await body(c);
    if (typeof username !== "string" || !USERNAME.test(username)) return c.json({ error: "Invalid username." }, 400);
    const user = findUser.get(username) as UserRow | undefined;
    if (user) return c.json({ kdf: JSON.parse(user.kdf) as KdfParams });
    const salt = hmac(secret, `kdf:${username.toLowerCase()}`).subarray(0, 16).toString("base64");
    return c.json({ kdf: { ...DEFAULT_KDF, salt } satisfies KdfParams });
  });

  app.post("/register", async (c) => {
    if (!registrationOpen()) return c.json({ error: "Registration is closed." }, 403);
    const input = await body(c);
    const username = input.username;
    if (typeof username !== "string" || !USERNAME.test(username)) {
      return c.json({ error: "Usernames may use letters, numbers, dots, dashes and underscores." }, 400);
    }
    const kdf = parseKdf(input.kdf);
    const authKey = decodeBase64(input.authKey, { min: 32, max: 32 });
    const recoveryAuthKey = decodeBase64(input.recoveryAuthKey, { min: 32, max: 32 });
    const wrappedKey = wrapped(input.wrappedKey);
    const recoveryWrappedKey = wrapped(input.recoveryWrappedKey);
    if (!kdf || !authKey || !recoveryAuthKey || !wrappedKey || !recoveryWrappedKey) {
      return c.json({ error: "Malformed registration." }, 400);
    }
    const userId = transaction(db, () => {
      if (!registrationOpen() || findUser.get(username)) return null;
      const now = Date.now();
      const result = db
        .prepare(
          `INSERT INTO users (username, kdf, auth_hash, recovery_auth_hash, wrapped_key, recovery_wrapped_key, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(username, JSON.stringify(kdf), sha256(authKey), sha256(recoveryAuthKey), wrappedKey, recoveryWrappedKey, now, now);
      return Number(result.lastInsertRowid);
    });
    if (userId === null) return c.json({ error: "That username is taken." }, 409);
    startSession(c, userId);
    return c.json({ user: { username } }, 201);
  });

  app.post("/login", async (c) => {
    const { username, authKey } = await body(c);
    if (typeof username !== "string" || !USERNAME.test(username)) return c.json({ error: "Incorrect username or password." }, 401);
    const key = decodeBase64(authKey, { min: 32, max: 32 });
    return limited(c, username, () => {
      const user = findUser.get(username) as UserRow | undefined;
      if (!user || !key || !safeEqual(sha256(key), user.auth_hash)) return null;
      startSession(c, user.id);
      return c.json({ user: { username: user.username }, wrappedKey: user.wrapped_key });
    });
  });

  app.post("/logout", (c) => {
    const token = getCookie(c, cookieName);
    if (token) deleteSession.run(sha256(token));
    deleteCookie(c, cookieName, { path: "/", secure: config.secureCookies });
    return c.json({ ok: true });
  });

  // For a signed-in browser that lost its in-memory key (e.g. after a reload): returns
  // what it needs to unlock with the password. The wrapped key is useless without it.
  app.get("/keys", requireUser, (c) => {
    const user = db.prepare("SELECT kdf, wrapped_key FROM users WHERE id = ?").get(c.get("userId")) as Pick<UserRow, "kdf" | "wrapped_key">;
    return c.json({ kdf: JSON.parse(user.kdf) as KdfParams, wrappedKey: user.wrapped_key });
  });

  // Account recovery, step 1: prove possession of the recovery key, receive the data key wrapped by it.
  app.post("/recover/start", async (c) => {
    const { username, recoveryAuthKey } = await body(c);
    if (typeof username !== "string" || !USERNAME.test(username)) return c.json({ error: "Incorrect username or recovery key." }, 401);
    const key = decodeBase64(recoveryAuthKey, { min: 32, max: 32 });
    return limited(c, username, () => {
      const user = findUser.get(username) as UserRow | undefined;
      if (!user || !key || !safeEqual(sha256(key), user.recovery_auth_hash)) return null;
      return c.json({ recoveryWrappedKey: user.recovery_wrapped_key });
    });
  });

  // Account recovery, step 2: set a new password (re-wrapped data key) and sign out everywhere else.
  app.post("/recover/finish", async (c) => {
    const input = await body(c);
    const { username } = input;
    if (typeof username !== "string" || !USERNAME.test(username)) return c.json({ error: "Incorrect username or recovery key." }, 401);
    const key = decodeBase64(input.recoveryAuthKey, { min: 32, max: 32 });
    const update = parsePasswordUpdate(input);
    if (!update) return c.json({ error: "Malformed request." }, 400);
    return limited(c, username, () => {
      const user = findUser.get(username) as UserRow | undefined;
      if (!user || !key || !safeEqual(sha256(key), user.recovery_auth_hash)) return null;
      setPassword(user.id, update);
      startSession(c, user.id);
      return c.json({ user: { username: user.username } });
    });
  });

  app.post("/password", requireUser, async (c) => {
    const input = await body(c);
    const current = decodeBase64(input.currentAuthKey, { min: 32, max: 32 });
    const update = parsePasswordUpdate(input);
    if (!update) return c.json({ error: "Malformed request." }, 400);
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(c.get("userId")) as unknown as UserRow;
    return limited(c, user.username, () => {
      if (!current || !safeEqual(sha256(current), user.auth_hash)) return null;
      setPassword(user.id, update);
      startSession(c, user.id);
      return c.json({ ok: true });
    });
  });

  function setPassword(userId: number, update: PasswordUpdate) {
    transaction(db, () => {
      db.prepare("UPDATE users SET kdf = ?, auth_hash = ?, wrapped_key = ?, updated_at = ? WHERE id = ?").run(
        JSON.stringify(update.kdf),
        sha256(update.authKey),
        update.wrappedKey,
        Date.now(),
        userId,
      );
      deleteUserSessions.run(userId);
    });
  }

  return { routes: app, requireUser };
}

interface PasswordUpdate {
  kdf: KdfParams;
  authKey: Buffer;
  wrappedKey: string;
}

function parsePasswordUpdate(input: Record<string, unknown>): PasswordUpdate | null {
  const kdf = parseKdf(input.kdf);
  const authKey = decodeBase64(input.authKey, { min: 32, max: 32 });
  const wrappedKey = wrapped(input.wrappedKey);
  return kdf && authKey && wrappedKey ? { kdf, authKey, wrappedKey } : null;
}

function parseKdf(value: unknown): KdfParams | null {
  if (!value || typeof value !== "object") return null;
  const { alg, salt, memoryKiB, iterations, parallelism } = value as Record<string, unknown>;
  const int = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
  if (
    alg !== "argon2id" ||
    !decodeBase64(salt, { min: 16, max: 64 }) ||
    !int(memoryKiB, 19 * 1024, 1024 * 1024) ||
    !int(iterations, 1, 20) ||
    !int(parallelism, 1, 8)
  ) {
    return null;
  }
  return { alg, salt: salt as string, memoryKiB: memoryKiB as number, iterations: iterations as number, parallelism: parallelism as number };
}

/** A wrapped key is opaque to the server; just bound its size and encoding. */
function wrapped(value: unknown): string | null {
  return decodeBase64(value, { min: 28, max: 512 }) ? (value as string) : null;
}
