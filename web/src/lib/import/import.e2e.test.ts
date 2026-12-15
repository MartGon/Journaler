// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api } from "../api";
import { decryptEntry, encryptEntry } from "../crypto";
import { Outbox } from "../outbox";
import { prepareAccount, register } from "../session";
import { installTestServer } from "../testing/server";
import { importDays, journalImportDeps, SEPARATOR } from "./run";

let server: ReturnType<typeof installTestServer>;
let dataKey: CryptoKey;

beforeAll(async () => {
  server = installTestServer();
  ({ dataKey } = await register(await prepareAccount("lea", "a long journal password"), false));
}, 60_000);
afterAll(() => server.restore());

const serverText = async (date: string) => {
  const entry = await api.getEntry(date);
  return entry ? (await decryptEntry(dataKey, date, entry.ciphertext)).markdown : null;
};

describe("import into the journal", () => {
  it("appends to existing days and syncs through the outbox", async () => {
    await api.saveEntry("2026-02-01", 0, await encryptEntry(dataKey, "2026-02-01", { markdown: "Written in the app" }));
    const outbox = new Outbox(dataKey, "lea", () => {});
    await outbox.init();
    const days = [
      { date: "2026-02-01", markdown: "From Google Docs", words: 3, images: [] },
      { date: "2026-02-02", markdown: "A new day", words: 3, images: [] },
    ];
    const result = await importDays(days, new Map(), "append", journalImportDeps(dataKey, outbox));
    expect(result).toEqual({ imported: 2, skipped: 0, failedImages: 0 });

    const end = Date.now() + 3000;
    while (outbox.pendingDates().length > 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    expect(await serverText("2026-02-01")).toBe(`Written in the app${SEPARATOR}From Google Docs`);
    expect(await serverText("2026-02-02")).toBe("A new day");
    outbox.dispose();
  });
});
