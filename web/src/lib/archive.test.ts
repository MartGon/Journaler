// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api } from "./api";
import { Archive } from "./archive";
import { encryptEntry } from "./crypto";
import { cachedEntry, Outbox } from "./outbox";
import { prepareAccount, register } from "./session";
import { installTestServer } from "./testing/server";

let server: ReturnType<typeof installTestServer>;
let dataKey: CryptoKey;

const save = async (date: string, markdown: string, baseVersion = 0) =>
  api.saveEntry(date, baseVersion, await encryptEntry(dataKey, date, { markdown }));

beforeAll(async () => {
  server = installTestServer();
  ({ dataKey } = await register(await prepareAccount("ana", "a long journal password"), false));
}, 60_000);

afterAll(() => server.restore());

describe("archive", () => {
  it("downloads and decrypts every day, then only what changed", async () => {
    await save("2025-03-01", "last year");
    await save("2026-12-14", "this year");
    const archive = new Archive(dataKey, "ana", null);
    const progress: number[] = [];
    const first = await archive.refresh((done) => progress.push(done));
    expect(first.offline).toBe(false);
    expect(first.entries.map((e) => [e.date, e.markdown])).toEqual([
      ["2026-12-14", "this year"],
      ["2025-03-01", "last year"],
    ]);
    expect(progress.at(-1)).toBe(4); // 2 fetched + 2 decrypted
    expect((await cachedEntry("ana", "2025-03-01"))?.version).toBe(1);

    await save("2026-12-14", "this year, edited", 1);
    const batches: string[][] = [];
    const realBatch = api.entryBatch;
    api.entryBatch = (dates) => (batches.push(dates), realBatch(dates));
    const second = await archive.refresh();
    api.entryBatch = realBatch;
    expect(batches).toEqual([["2026-12-14"]]);
    expect(second.entries[0]!.markdown).toBe("this year, edited");
  });

  it("drops days deleted elsewhere and includes unsent edits", async () => {
    const archive = new Archive(dataKey, "ana", null);
    await archive.refresh();
    await api.deleteEntry("2025-03-01", 1);

    const outbox = new Outbox(dataKey, "ana", () => {});
    server.state.offline = true;
    await outbox.init();
    await outbox.write("2026-12-15", "unsent");
    server.state.offline = false;

    const withDrafts = new Archive(dataKey, "ana", outbox);
    const snapshot = await withDrafts.refresh();
    expect(snapshot.entries.map((e) => e.date)).toEqual(["2026-12-15", "2026-12-14"]);
    expect(await cachedEntry("ana", "2025-03-01")).toBeUndefined();
    outbox.dispose();
  });

  it("collects what an open editor hasn't written yet", async () => {
    const outbox = new Outbox(dataKey, "ana", () => {});
    server.state.offline = true;
    await outbox.init();
    // Stands in for an editor still inside its typing pause.
    let held: string | null = "typed a moment ago";
    const remove = outbox.addEditor(async () => {
      if (held === null) return;
      const markdown = held;
      held = null;
      await outbox.write("2026-12-16", markdown);
    });
    server.state.offline = false;

    const snapshot = await new Archive(dataKey, "ana", outbox).refresh();
    expect(snapshot.entries.find((e) => e.date === "2026-12-16")?.markdown).toBe("typed a moment ago");
    remove();
    outbox.dispose();
  });

  it("searches the device's copy when offline", async () => {
    const archive = new Archive(dataKey, "ana", null);
    server.state.offline = true;
    try {
      const snapshot = await archive.refresh();
      expect(snapshot.offline).toBe(true);
      expect(snapshot.entries.map((e) => e.markdown)).toContain("this year, edited");
    } finally {
      server.state.offline = false;
    }
  });
});
