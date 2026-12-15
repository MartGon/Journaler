import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const sha256 = (data: Uint8Array | string): Buffer => createHash("sha256").update(data).digest();

export const hmac = (key: string, data: string): Buffer => createHmac("sha256", key).update(data).digest();

export const randomToken = (bytes = 32): string => randomBytes(bytes).toString("base64url");

export function safeEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Decodes standard base64, returning null for anything malformed. */
export function decodeBase64(value: unknown, { min = 0, max = Infinity } = {}): Buffer | null {
  if (typeof value !== "string" || value.length % 4 !== 0 || !BASE64.test(value)) return null;
  const bytes = Buffer.from(value, "base64");
  return bytes.length >= min && bytes.length <= max ? bytes : null;
}

/**
 * Fixed-window counter of failed attempts, kept in memory. Good enough for a
 * single-process, single-person server; resets on restart.
 */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  /** Milliseconds until `key` may try again, or 0 if it is not blocked. */
  blockedFor(key: string, now = Date.now()): number {
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) return 0;
    return entry.count >= this.limit ? entry.resetAt - now : 0;
  }

  fail(key: string, now = Date.now()) {
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      if (this.hits.size > 10_000) this.prune(now);
    } else {
      entry.count++;
    }
  }

  reset(key: string) {
    this.hits.delete(key);
  }

  private prune(now: number) {
    for (const [key, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(key);
  }
}
