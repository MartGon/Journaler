import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { openDb } from "./db.ts";

const config = loadConfig();
const db = openDb(path.join(config.dataDir, "journal.db"));
const app = createApp({ db, config });

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`Journaler listening on http://${info.address}:${info.port}`);
  if (!config.secureCookies) console.log("Cookies are not marked Secure (development mode). Set SECURE_COOKIES=true behind HTTPS.");
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
