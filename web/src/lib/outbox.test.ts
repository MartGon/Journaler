// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api } from "./api";
import { decryptEntry, encryptEntry } from "./crypto";
import { Outbox } from "./outbox";
import { prepareAccount, register } from "./session";
import { installTestServer } from "./testing/server";

/*
 * The outbox against the real server: offline edits, reconnecting, conflicts with
 * another device, edits made while a save is in flight, and drafts surviving a
 * "reload" (a fresh Outbox reading the same local storage).
 */

let server: ReturnType<typeof installTestServer>;
let dataKey: CryptoKey;
const saved: { date: string; version: number | null }[] = [];

const until = async (check: () => boolean | Promise<boolean>, ms = 3000) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("Timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 10));
  }
};

const serverText = async (date: string) => {
  const entry = await api.getEntry(date);
  return entry ? (await decryptEntry(dataKey, date, entry.ciphertext)).markdown : null;
};

const newOutbox = async () => {
  const outbox = new Outbox(dataKey, "martin", (date, summary) => saved.push({ date, version: summary?.version ?? null }));
  await outbox.init();
  return outbox;
};

beforeAll(async () => {
  server = installTestServer();
  ({ dataKey } = await register(await prepareAccount("martin", "a long journal password"), false));
}, 60_000);

afterAll(() => server.restore());

describe("outbox", () => {
  it("saves edits to the server", async () => {
    const outbox = await newOutbox();
    await outbox.write("2026-03-01", "first");
    await until(() => outbox.status("2026-03-01").state === "saved");
    expect(await serverText("2026-03-01")).toBe("first");
    expect(outbox.hasDraft("2026-03-01")).toBe(false);
    outbox.dispose();
  });

  it("keeps offline edits as drafts, across a reload, and sends them on reconnect", async () => {
    let outbox = await newOutbox();
    server.state.offline = true;
    await outbox.write("2026-03-02", "written offline");
    await until(() => outbox.status("2026-03-02").state === "offline");
    expect(outbox.hasDraft("2026-03-02")).toBe(true);
    outbox.dispose();

    // "Reload" while still offline: the draft is still there.
    outbox = await newOutbox();
    expect(await outbox.draftMarkdown("2026-03-02")).toBe("written offline");
    expect(outbox.pendingDates()).toEqual([{ date: "2026-03-02", empty: false }]);

    server.state.offline = false;
    outbox.pushAll();
    await until(() => outbox.status("2026-03-02").state === "saved");
    expect(await serverText("2026-03-02")).toBe("written offline");
    outbox.dispose();
  });

  it("detects a conflicting save from another device and keeps mine on request", async () => {
    const outbox = await newOutbox();
    await outbox.write("2026-03-03", "v1");
    await until(() => outbox.status("2026-03-03").state === "saved");

    // Another device saves version 2.
    await api.saveEntry("2026-03-03", 1, await encryptEntry(dataKey, "2026-03-03", { markdown: "from the laptop" }));

    await outbox.write("2026-03-03", "from the phone");
    await until(() => outbox.status("2026-03-03").state === "conflict");
    const conflict = outbox.status("2026-03-03").conflict!;
    expect(conflict.mine).toBe("from the phone");
    expect(conflict.theirs?.markdown).toBe("from the laptop");

    await outbox.resolve("2026-03-03", "mine");
    await until(() => outbox.status("2026-03-03").state === "saved");
    expect(await serverText("2026-03-03")).toBe("from the phone");
    outbox.dispose();
  });

  it("discards my draft when I choose the other version", async () => {
    const outbox = await newOutbox();
    await api.saveEntry("2026-03-04", 0, await encryptEntry(dataKey, "2026-03-04", { markdown: "theirs" }));
    outbox.setServerVersion("2026-03-04", 0); // this device saw the day empty
    await outbox.write("2026-03-04", "mine");
    await until(() => outbox.status("2026-03-04").state === "conflict");
    await outbox.resolve("2026-03-04", "theirs");
    expect(outbox.hasDraft("2026-03-04")).toBe(false);
    expect(await serverText("2026-03-04")).toBe("theirs");
    // The next edit builds on their version without conflict.
    await outbox.write("2026-03-04", "theirs, then mine");
    await until(() => outbox.status("2026-03-04").state === "saved");
    expect(await serverText("2026-03-04")).toBe("theirs, then mine");
    outbox.dispose();
  });

  it("sends edits made while a save is in flight, in order", async () => {
    const outbox = await newOutbox();
    const writes = ["a", "ab", "abc", "abcd"].map((text) => outbox.write("2026-03-05", text));
    await Promise.all(writes);
    await until(() => outbox.status("2026-03-05").state === "saved" && !outbox.hasDraft("2026-03-05"));
    expect(await serverText("2026-03-05")).toBe("abcd");
    outbox.dispose();
  });

  it("deletes the day when the content is cleared", async () => {
    const outbox = await newOutbox();
    await outbox.write("2026-03-06", "temporary");
    await until(() => outbox.status("2026-03-06").state === "saved");
    await outbox.write("2026-03-06", "  \n");
    await until(() => outbox.status("2026-03-06").state === "saved" && !outbox.hasDraft("2026-03-06"));
    expect(await serverText("2026-03-06")).toBeNull();
    expect(saved.at(-1)).toEqual({ date: "2026-03-06", version: null });
    outbox.dispose();
  });

  it("doesn't ask when the server already has the same text (its answer got lost)", async () => {
    const date = "2026-03-07";
    let outbox = await newOutbox();
    server.state.offline = true;
    await outbox.write(date, "just before closing");
    await until(() => outbox.status(date).state === "offline");
    outbox.dispose();
    server.state.offline = false;
    await api.saveEntry(date, 0, await encryptEntry(dataKey, date, { markdown: "just before closing" }));

    outbox = await newOutbox();
    await until(() => outbox.status(date).state === "saved" && !outbox.hasDraft(date));
    // The next edit builds on the server's version.
    await outbox.write(date, "just before closing, and after");
    await until(() => outbox.status(date).state === "saved" && !outbox.hasDraft(date));
    expect(await serverText(date)).toBe("just before closing, and after");

    // The same for a deletion.
    await api.deleteEntry(date, 2);
    await outbox.write(date, "");
    await until(() => outbox.status(date).state === "saved" && !outbox.hasDraft(date));
    expect(await serverText(date)).toBeNull();
    outbox.dispose();
  });
});
