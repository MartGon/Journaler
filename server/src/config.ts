import path from "node:path";

export interface Config {
  port: number;
  host: string;
  /** Directory holding the SQLite database (and, later, encrypted image blobs). */
  dataDir: string;
  /** Directory with the built web app, served in production. Null disables static serving. */
  webDir: string | null;
  /** Mark cookies as Secure. Must be true whenever the app is served over HTTPS. */
  secureCookies: boolean;
  /** Trust X-Forwarded-For for client IPs (set when running behind a reverse proxy). */
  trustProxy: boolean;
  /**
   * Who may create an account. "first" (default) allows registration only while no
   * account exists, which suits a single-person journal.
   */
  registration: "first" | "open" | "closed";
  sessionDays: number;
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === "production";
  const registration = env.REGISTRATION ?? "first";
  if (!["first", "open", "closed"].includes(registration)) {
    throw new Error(`REGISTRATION must be "first", "open" or "closed", got "${registration}"`);
  }
  return {
    port: Number(env.PORT ?? 8787),
    host: env.HOST ?? (production ? "0.0.0.0" : "127.0.0.1"),
    dataDir: path.resolve(env.DATA_DIR ?? "data"),
    webDir: production ? path.resolve(env.WEB_DIR ?? "../web/dist") : env.WEB_DIR ? path.resolve(env.WEB_DIR) : null,
    secureCookies: bool(env.SECURE_COOKIES, production),
    trustProxy: bool(env.TRUST_PROXY, false),
    registration: registration as Config["registration"],
    sessionDays: Number(env.SESSION_DAYS ?? 30),
  };
}
