// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api } from "./api";
import { decryptEntry, decryptImage, encryptEntry, encryptImage } from "./crypto";
import { changePassword, login, logout, prepareAccount, recover, register, unlock } from "./session";
import { installTestServer } from "./testing/server";

/*
 * Runs the real client code (key derivation, wrapping, entry encryption, API calls)
 * against the real server app, in-process. Cookies are carried like a browser would.
 */

let server: ReturnType<typeof installTestServer>;

beforeAll(() => {
  server = installTestServer();
});

afterAll(() => server.restore());

describe("client ⇄ server", () => {
  let recoveryKey = "";

  it("registers, writes an encrypted entry, and reads it back", { timeout: 60_000 }, async () => {
    const account = await prepareAccount("martin", "a long journal password");
    recoveryKey = account.recoveryKey;
    const session = await register(account, false);
    expect(session.user.username).toBe("martin");

    const markdown = "# Día\n\nAujourd'hui j'ai écrit *beaucoup*.\n\n- one\n- two";
    const saved = await api.saveEntry("2026-12-14", 0, await encryptEntry(session.dataKey, "2026-12-14", { markdown }));
    expect(saved.version).toBe(1);

    const entry = await api.getEntry("2026-12-14");
    expect(entry).not.toBeNull();
    // The server only ever sees ciphertext.
    expect(atob(entry!.ciphertext)).not.toContain("Aujourd");
    expect((await decryptEntry(session.dataKey, "2026-12-14", entry!.ciphertext)).markdown).toBe(markdown);
  });

  it("uploads an encrypted image and reads it back", { timeout: 60_000 }, async () => {
    const { dataKey } = await unlock({ username: "martin" }, "a long journal password", false);
    const id = crypto.randomUUID();
    const pixels = crypto.getRandomValues(new Uint8Array(20_000));
    await api.uploadImage(id, await encryptImage(dataKey, id, "image/webp", pixels));
    const payload = await api.fetchImage(id);
    const image = await decryptImage(dataKey, id, payload);
    expect(image.mime).toBe("image/webp");
    expect(image.bytes).toEqual(pixels);
    // The ciphertext is bound to its id: served under another id, it won't decrypt.
    await expect(decryptImage(dataKey, crypto.randomUUID(), payload)).rejects.toThrow("could not be decrypted");
  });

  it("unlocks a signed-in session with the password, and rejects a wrong one", { timeout: 60_000 }, async () => {
    const user = { username: "martin" };
    await expect(unlock(user, "not the password", false)).rejects.toThrow("Incorrect password");
    const { dataKey } = await unlock(user, "a long journal password", false);
    const entry = await api.getEntry("2026-12-14");
    expect((await decryptEntry(dataKey, "2026-12-14", entry!.ciphertext)).markdown).toContain("Día");
  });

  it("signs out and back in", { timeout: 60_000 }, async () => {
    await logout();
    expect((await api.status()).user).toBeNull();
    await expect(login("martin", "wrong password here", false)).rejects.toThrow();
    const { dataKey } = await login("martin", "a long journal password", false);
    const entry = await api.getEntry("2026-12-14");
    expect((await decryptEntry(dataKey, "2026-12-14", entry!.ciphertext)).markdown).toContain("beaucoup");
  });

  it("changes the password", { timeout: 60_000 }, async () => {
    await expect(changePassword("wrong current pw", "another long password")).rejects.toThrow("current password");
    await changePassword("a long journal password", "another long password");
    await logout();
    await expect(login("martin", "a long journal password", false)).rejects.toThrow();
    const { dataKey } = await login("martin", "another long password", false);
    const entry = await api.getEntry("2026-12-14");
    expect((await decryptEntry(dataKey, "2026-12-14", entry!.ciphertext)).markdown).toContain("Día");
  });

  it("recovers with the recovery key and keeps every entry readable", { timeout: 60_000 }, async () => {
    await logout();
    await expect(recover("martin", "AAAA-AAAA", "brand new password", false)).rejects.toThrow("recovery key");
    const { dataKey } = await recover("martin", recoveryKey.toLowerCase(), "brand new password", false);
    const entry = await api.getEntry("2026-12-14");
    expect((await decryptEntry(dataKey, "2026-12-14", entry!.ciphertext)).markdown).toContain("Día");
    await logout();
    await login("martin", "brand new password", false);
  });
});
