// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api } from "./api";
import { Archive } from "./archive";
import { encryptEntry, encryptImage } from "./crypto";
import { deleteImages, findUnusedImages, KEEP_RECENT_MS } from "./imageCleanup";
import { imageSrc } from "./images";
import { Outbox } from "./outbox";
import { prepareAccount, register } from "./session";
import { installTestServer } from "./testing/server";

let server: ReturnType<typeof installTestServer>;
let dataKey: CryptoKey;

beforeAll(async () => {
  server = installTestServer();
  ({ dataKey } = await register(await prepareAccount("noa", "a long journal password"), false));
}, 60_000);
afterAll(() => server.restore());

const upload = async () => {
  const id = crypto.randomUUID();
  await api.uploadImage(id, await encryptImage(dataKey, id, "image/webp", new Uint8Array(200)));
  return id;
};
const save = async (date: string, markdown: string, baseVersion: number) =>
  api.saveEntry(date, baseVersion, await encryptEntry(dataKey, date, { markdown }));
const age = (ids: string[], ms: number) => {
  for (const id of ids) server.state.db.prepare("UPDATE images SET created_at = created_at - ? WHERE id = ?").run(ms, id);
};

describe("unused image cleanup", () => {
  it("keeps images used by entries, history and drafts, and recent uploads", async () => {
    const [inEntry, inHistory, inDraft, oddlyWritten, unused, recentUnused] = [await upload(), await upload(), await upload(), await upload(), await upload(), await upload()];
    age([inEntry, inHistory, inDraft, oddlyWritten, unused], KEEP_RECENT_MS + 60_000);

    // A revision that showed an image, then a later revision (after the coalescing window) without it.
    await save("2026-03-01", `![](${imageSrc({ id: inHistory })})`, 0);
    server.state.db.prepare("UPDATE revisions SET created_at = created_at - 3600000").run();
    await save("2026-03-01", `Now only this: ![](${imageSrc({ id: inEntry, width: 10, height: 10 })})`, 1);
    // A reference the Markdown image syntax wouldn't match still counts as used.
    await save("2026-03-02", `[a link to journal-image:${oddlyWritten}]`, 0);

    const outbox = new Outbox(dataKey, "noa", () => {});
    server.state.offline = true;
    await outbox.init();
    await outbox.write("2026-03-03", `![](${imageSrc({ id: inDraft })})`);
    server.state.offline = false;

    const archive = new Archive(dataKey, "noa", outbox);
    const found = await findUnusedImages(dataKey, archive);
    expect(found.unused.map((i) => i.id)).toEqual([unused]);
    expect(found.recent).toBe(1);
    const size = (await api.listImages())[0]!.size; // 200 bytes plus encryption overhead
    expect(found.total).toEqual({ count: 6, bytes: 6 * size });

    expect(await deleteImages(found.unused)).toEqual({ deleted: 1, bytes: size });
    expect((await api.listImages()).map((i) => i.id).sort()).toEqual([inEntry, inHistory, inDraft, oddlyWritten, recentUnused].sort());
    outbox.dispose();
  });

  it("refuses to scan offline rather than guess", async () => {
    const archive = new Archive(dataKey, "noa", null);
    const realList = api.listImages;
    api.listImages = async () => [];
    server.state.offline = true;
    try {
      await expect(findUnusedImages(dataKey, archive)).rejects.toThrow(/needs a connection/);
    } finally {
      server.state.offline = false;
      api.listImages = realList;
    }
  });
});
