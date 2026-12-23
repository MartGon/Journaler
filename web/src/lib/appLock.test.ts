// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addPasskey, createLock, MAX_PIN_TRIES, recallLock, removeLock, setLockMinutes, triesLeft, unlockWithPin, unlockWithSecret } from "./appLock";
import { decryptEntry, encryptEntry } from "./crypto";
import { forgetKey, recallKey, rememberedAccount, rememberKey } from "./keystore";

// The in-memory stand-in for IndexedDB counts as lasting here.
vi.mock("./localdb", async (original) => ({ ...(await original<typeof import("./localdb")>()), isDurable: async () => true }));

const newKey = (extractable = true) => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, extractable, ["encrypt", "decrypt"]);
let key: CryptoKey;
let entry: string;
const opens = async (unlocked: CryptoKey) => (await decryptEntry(unlocked, "2026-12-23", entry)).markdown === "Hello";

beforeEach(async () => {
  await forgetKey();
  key = await newKey();
  entry = await encryptEntry(key, "2026-12-23", { markdown: "Hello" });
});

describe("app lock", { timeout: 60_000 }, () => {
  it("replaces the openly stored key, and opens with the PIN", async () => {
    await rememberKey("Ana", key);
    await createLock("Ana", key, "123456", 5);
    expect(await recallKey("Ana")).toBeNull();
    expect(await rememberedAccount()).toBeNull();
    expect(await recallLock("ana")).toMatchObject({ username: "Ana", minutes: 5, failures: 0 });
    expect(await recallLock("someone-else")).toBeNull();
    const unlocked = await unlockWithPin("123456");
    expect(await opens(unlocked)).toBe(true);
    expect(unlocked.extractable).toBe(false);
  });

  it("stops accepting PINs after too many wrong ones, until the password is used", async () => {
    await createLock("Ana", key, "123456", 5);
    await expect(unlockWithPin("000000")).rejects.toThrow("4 tries left");
    await unlockWithPin("123456"); // starts the count again
    for (let left = MAX_PIN_TRIES - 1; left >= 0; left--) await expect(unlockWithPin("000000")).rejects.toMatchObject({ left });
    await expect(unlockWithPin("123456")).rejects.toThrow("Use your password");
    expect(triesLeft((await recallLock())!)).toBe(0);

    // Signing in with the password remembers the key: the lock stays, and the key isn't stored openly.
    await rememberKey("ana", key);
    expect(await recallKey("Ana")).toBeNull();
    expect(await opens(await unlockWithPin("123456"))).toBe(true);
  });

  it("opens with a passkey's secret, and only that one", async () => {
    await createLock("Ana", key, "123456", 5);
    const secret = crypto.getRandomValues(new Uint8Array(32));
    const lock = (await addPasskey(key, { id: "aWQ=", salt: "c2FsdA==" }, secret))!;
    expect(await opens(await unlockWithSecret(lock, secret))).toBe(true);
    await expect(unlockWithSecret(lock, crypto.getRandomValues(new Uint8Array(32)))).rejects.toThrow();
  });

  it("changes its time, turns off, and goes away on sign-out or for another account", async () => {
    await createLock("Ana", key, "123456", 5);
    expect((await setLockMinutes(15))!.minutes).toBe(15);
    await removeLock();
    await rememberKey("Ana", key);
    expect(await recallKey("Ana")).toBe(key);

    await createLock("Ana", key, "123456", 5);
    await rememberKey("Bea", key);
    expect(await recallLock()).toBeNull();
    expect(await recallKey("Bea")).toBe(key);

    await createLock("Bea", key, "123456", 5);
    await forgetKey();
    expect(await recallLock()).toBeNull();
  });

  it("refuses anything but six digits", async () => {
    for (const pin of ["12345", "1234567", "12345a", ""]) await expect(createLock("Ana", key, pin, 5)).rejects.toThrow("6 digits");
    expect(await recallLock()).toBeNull();
  });
});
