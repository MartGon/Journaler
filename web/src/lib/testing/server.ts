import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "../../../../server/src/app.ts";
import { loadConfig } from "../../../../server/src/config.ts";
import { openDb } from "../../../../server/src/db.ts";

/**
 * Routes the client's fetch calls to a real server app running in-process, carrying the
 * session cookie like a browser. `offline = true` makes requests fail like a dropped connection.
 */
export function installTestServer() {
  const realFetch = globalThis.fetch;
  const db = openDb(":memory:");
  const app = createApp({ db, config: loadConfig({ NODE_ENV: "test", DATA_DIR: mkdtempSync(path.join(tmpdir(), "journaler-web-")) }) });
  const state = { cookie: "", offline: false, db };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (state.offline) throw new TypeError("Failed to fetch");
    const headers = new Headers(init?.headers);
    if (state.cookie) headers.set("cookie", state.cookie);
    const res = await app.request(String(input), { ...init, headers });
    const set = res.headers.get("set-cookie");
    if (set) {
      const pair = set.split(";")[0]!;
      state.cookie = pair.endsWith("=") ? "" : pair;
    }
    return res;
  }) as typeof fetch;

  return { state, restore: () => (globalThis.fetch = realFetch) };
}
