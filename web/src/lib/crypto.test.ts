import { describe, expect, it } from "vitest";
import {
  createAccount,
  decryptEntry,
  encryptEntry,
  formatRecoveryKey,
  fromBase64,
  parseRecoveryKey,
  passwordKeys,
  recoveryKeys,
  rewrapForPassword,
  unwrapDataKey,
} from "./crypto";

describe("recovery keys", () => {
  it("round-trips and tolerates formatting mistakes", () => {
    const bytes = crypto.getRandomValues(new Uint8Array(20));
    const text = formatRecoveryKey(bytes);
    expect(text).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(parseRecoveryKey(text)).toEqual(bytes);
    expect(parseRecoveryKey(` ${text.toLowerCase().replace(/-/g, " ")} `)).toEqual(bytes);
    expect(parseRecoveryKey("too-short")).toBeNull();
  });
});

describe("accounts and entries", () => {
  it("creates an account whose data key opens with the password and the recovery key", { timeout: 30_000 }, async () => {
    const account = await createAccount("martin", "correct horse battery");
    const { registration } = account;
    expect(fromBase64(registration.authKey)).toHaveLength(32);

    const encrypted = await encryptEntry(account.dataKey, "2026-12-14", { markdown: "# Hola\n\nC'était une **bonne** journée." });

    const pw = await passwordKeys("correct horse battery", registration.kdf);
    expect(pw.authKey).toBe(registration.authKey);
    const viaPassword = await unwrapDataKey(registration.wrappedKey, pw.wrapKey);
    expect((await decryptEntry(viaPassword, "2026-12-14", encrypted)).markdown).toContain("bonne");

    const rec = await recoveryKeys(parseRecoveryKey(account.recoveryKey)!);
    expect(rec.authKey).toBe(registration.recoveryAuthKey);
    const viaRecovery = await unwrapDataKey(registration.recoveryWrappedKey, rec.wrapKey);
    expect((await decryptEntry(viaRecovery, "2026-12-14", encrypted)).markdown).toContain("Hola");

    const wrong = await passwordKeys("wrong password!!", registration.kdf);
    expect(wrong.authKey).not.toBe(registration.authKey);
    await expect(unwrapDataKey(registration.wrappedKey, wrong.wrapKey)).rejects.toThrow();
  });

  it("binds entries to their date", { timeout: 30_000 }, async () => {
    const { dataKey } = await createAccount("martin", "correct horse battery");
    const encrypted = await encryptEntry(dataKey, "2026-12-14", { markdown: "secret" });
    await expect(decryptEntry(dataKey, "2026-12-15", encrypted)).rejects.toThrow("could not be decrypted");
  });

  it("re-wraps the data key for a new password", { timeout: 30_000 }, async () => {
    const account = await createAccount("martin", "old password here");
    const old = await passwordKeys("old password here", account.registration.kdf);
    const extractable = await unwrapDataKey(account.registration.wrappedKey, old.wrapKey, true);
    const { update } = await rewrapForPassword(extractable, "new password here");

    const encrypted = await encryptEntry(account.dataKey, "2026-01-01", { markdown: "still readable" });
    const fresh = await passwordKeys("new password here", update.kdf);
    const key = await unwrapDataKey(update.wrappedKey, fresh.wrapKey);
    expect((await decryptEntry(key, "2026-01-01", encrypted)).markdown).toBe("still readable");
  });
});
