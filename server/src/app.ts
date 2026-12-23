import { readFileSync } from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { secureHeaders } from "hono/secure-headers";
import { authRoutes } from "./auth.ts";
import { backupStatus } from "./backupStatus.ts";
import { entryRoutes } from "./entries.ts";
import { MAX_IMAGE_BYTES, imageRoutes } from "./images.ts";
import { userDataRoutes } from "./userData.ts";
import type { AppDeps, AppEnv } from "./types.ts";

/**
 * Rejects cross-site state-changing requests. Session cookies are SameSite=Strict
 * already; this adds a second layer and forces JSON bodies, which browsers cannot
 * send cross-origin without a CORS preflight (and we answer none). Image uploads
 * use application/octet-stream, which needs a preflight too.
 */
const sameOriginWrites: MiddlewareHandler = async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const site = c.req.header("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") return c.json({ error: "Cross-site request refused." }, 403);
    const type = c.req.header("content-type");
    if (type && !type.startsWith("application/json") && !type.startsWith("application/octet-stream")) {
      return c.json({ error: "Unsupported content type." }, 415);
    }
  }
  await next();
};

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        // hash-wasm (Argon2id) compiles WebAssembly.
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        // The editor sets inline styles on some nodes.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "blob:", "data:"],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        workerSrc: ["'self'", "blob:"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      // Keep the journal out of other sites' referrers entirely.
      referrerPolicy: "no-referrer",
    }),
  );

  const api = new Hono<AppEnv>();
  api.use(sameOriginWrites);
  const limit = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.json({ error: "Request too large." }, 413) });
  api.use("/auth/*", limit(64 * 1024));
  api.use("/entries/*", limit(6 * 1024 * 1024));
  api.use("/images/*", limit(MAX_IMAGE_BYTES + 1024));
  api.use("/data/*", limit(2 * 1024 * 1024));
  api.use(async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
  });

  // For uptime checks and container health checks: the database answers.
  api.get("/health", (c) => {
    deps.db.prepare("SELECT 1").get();
    return c.json({ ok: true });
  });

  const auth = authRoutes(deps);
  api.route("/auth", auth.routes);
  api.use("/entries/*", auth.requireUser);
  api.use("/entries", auth.requireUser);
  api.route("/entries", entryRoutes(deps));
  api.use("/images/*", auth.requireUser);
  api.use("/images", auth.requireUser);
  api.route("/images", imageRoutes(deps));
  api.use("/data/*", auth.requireUser);
  api.route("/data", userDataRoutes(deps));
  api.get("/backup-status", auth.requireUser, (c) => c.json(backupStatus(deps.config.dataDir)));
  api.all("*", (c) => c.json({ error: "Not found." }, 404));
  app.route("/api", api);

  const webDir = deps.config.webDir;
  if (webDir) {
    const indexHtml = readFileSync(path.join(webDir, "index.html"), "utf8");
    // Spell-check dictionaries are multi-megabyte text; compress static assets on the way out.
    app.use("/assets/*", compress());
    app.use("/assets/*", async (c, next) => {
      await next();
      if (c.res.ok) c.header("Cache-Control", "public, max-age=31536000, immutable");
    });
    // These name no version in their URL: browsers must revalidate them, or an
    // installed app would never see an update.
    app.use("*", async (c, next) => {
      await next();
      if (["/", "/sw.js", "/manifest.webmanifest", "/index.html"].includes(c.req.path)) c.header("Cache-Control", "no-cache");
    });
    app.use("*", serveStatic({ root: path.relative(process.cwd(), webDir) || "." }));
    // A missing asset (e.g. an old version's chunk) is a 404, never the app shell:
    // HTML served under an immutable asset URL would be cached for a year.
    app.all("/assets/*", (c) => c.text("Not found.", 404));
    // Client-side routing: any other GET renders the app shell.
    app.get("*", (c) => {
      c.header("Cache-Control", "no-cache");
      return c.html(indexHtml);
    });
  }

  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: "Something went wrong on the server." }, 500);
  });

  return app;
}
