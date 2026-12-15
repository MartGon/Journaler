import type { Context } from "hono";

/** Parses a JSON object body, yielding {} for anything else so callers validate fields uniformly. */
export async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await c.req.json();
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
