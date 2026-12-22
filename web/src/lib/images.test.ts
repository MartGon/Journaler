// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { decryptImage } from "./crypto";
import { ImageStore } from "./images";
import { dbList } from "./localdb";
import { prepareAccount, register } from "./session";
import { installTestServer } from "./testing/server";

/* Picture uploads against the real server: offline, across a "reload", refused, and signing out. */

let server: ReturnType<typeof installTestServer>;
let dataKey: CryptoKey;
let store: ImageStore;

const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 10));
  }
};
const picture = (text: string) => new Blob([text.padEnd(64)], { type: "image/webp" });
const onServer = async () => (await api.listImages()).map((i) => i.id);
const stored = () => dbList<{ id: string }>("uploads", "nora:");
const open = async () => {
  store = new ImageStore(dataKey, "Nora");
  await store.init();
};

beforeAll(async () => {
  server = installTestServer();
  ({ dataKey } = await register(await prepareAccount("nora", "a long journal password"), false));
}, 60_000);
afterAll(() => server.restore());
beforeEach(async () => {
  server.state.offline = false;
  await store?.clearLocal();
  await open();
});

describe("picture uploads", () => {
  it("sends a new picture and keeps nothing behind", async () => {
    const id = await store.queue(picture("online"));
    await until(() => store.pendingCount() === 0);
    expect(await onServer()).toContain(id);
    expect(store.uploadState(id)).toBeNull();
    expect(await stored()).toEqual([]);
  });

  it("keeps pictures added offline across a reload, shows them, and sends them later", async () => {
    server.state.offline = true;
    const ids = [await store.queue(picture("one")), await store.queue(picture("two"))];
    await until(() => ids.every((id) => store.uploadState(id)?.status === "waiting"));
    store.dispose();

    await open();
    expect(store.pendingCount()).toBe(2);
    expect(await store.url(ids[1]!)).toMatch(/^blob:/); // without the server
    server.state.offline = false;
    store.sendNow();
    await until(() => store.pendingCount() === 0);
    expect(await onServer()).toEqual(expect.arrayContaining(ids));
    const { mime, bytes } = await decryptImage(dataKey, ids[0]!, await api.fetchImage(ids[0]!));
    expect([mime, new TextDecoder().decode(bytes).trim()]).toEqual(["image/webp", "one"]);
    expect(await stored()).toEqual([]);
  });

  it("retries by itself", async () => {
    server.state.offline = true;
    const id = await store.queue(picture("retry"));
    await until(() => store.uploadState(id)?.status === "waiting");
    server.state.offline = false;
    await until(() => store.pendingCount() === 0, 4000);
    expect(await onServer()).toContain(id);
  });

  it("isn't held up by a picture the server refuses, which can be removed", async () => {
    const huge = await store.queue(new Blob([new Uint8Array(16 * 1024 * 1024 + 1)], { type: "image/webp" }));
    const fine = await store.queue(picture("fine"));
    await until(() => store.pendingCount() === 1);
    expect(await onServer()).toContain(fine);
    expect(store.uploadState(huge)?.status).toBe("failed");
    store.discard(huge);
    await until(() => store.pendingCount() === 0);
    expect(await stored()).toEqual([]);
  });

  it("waits while signed out instead of giving up", async () => {
    const cookie = server.state.cookie;
    server.state.cookie = "";
    const id = await store.queue(picture("signed out"));
    await until(() => store.uploadState(id)?.status === "waiting");
    server.state.cookie = cookie;
    await open();
    await until(() => store.pendingCount() === 0);
    expect(await onServer()).toContain(id);
  });

  it("forgets waiting pictures when signing out, even one being sent", async () => {
    const upload = vi.spyOn(api, "uploadImage");
    let finish = () => {};
    upload.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    await store.queue(picture("sending"));
    await store.queue(picture("next"));
    await store.clearLocal();
    finish();
    await new Promise((r) => setTimeout(r, 50));
    expect(await stored()).toEqual([]);
    expect(upload).toHaveBeenCalledTimes(1);
    upload.mockRestore();
  });

  it("explains a picture that only exists on another device", async () => {
    await expect(store.url(crypto.randomUUID())).rejects.toThrow("isn't on the server yet");
  });
});
