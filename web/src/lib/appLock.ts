import { newKdfParams, passkeyWrapKey, pinWrapKey, unwrapDataKey, wrapDataKey } from "./crypto";
import type { KdfParams } from "./kdf";
import { dbDelete, dbGet, dbPut, isDurable } from "./localdb";
import type { Passkey } from "./passkey";

/*
 * The app lock: on a device that stays signed in, asks for a PIN (or Face ID) when the
 * app is opened or after some time away. A setting of the device, not of the account.
 *
 * It isn't just a screen in front of the journal. Without a lock the device keeps the
 * data key ready to use (keystore.ts); with one it keeps only copies wrapped under the PIN
 * and under a secret the passkey gives out after Face ID, so a locked app holds nothing
 * that decrypts entries. A six-digit PIN stops someone holding the phone, who gets five
 * tries, but not someone who copies the browser's files and can try every PIN.
 */

export const PIN_LENGTH = 6;
export const MAX_PIN_TRIES = 5;
export const LOCK_MINUTES = [1, 5, 15, 60] as const;
export const DEFAULT_LOCK_MINUTES = 5;

export interface AppLock {
  /** As typed at sign-up. */
  username: string;
  /** Locks after this long in the background. */
  minutes: number;
  /** Wrong PINs since the last unlock. At the limit only the password (or Face ID) opens the app. */
  failures: number;
  pin: { kdf: KdfParams; wrappedKey: string };
  passkey?: { id: string; salt: string; wrappedKey: string };
}

export const isPin = (text: string) => new RegExp(`^\\d{${PIN_LENGTH}}$`).test(text);

/** This device's lock, if it has one (for this account, when given). */
export async function recallLock(username?: string): Promise<AppLock | null> {
  try {
    const lock = await dbGet<AppLock>("keys", "lock");
    return lock && (username === undefined || lock.username.toLowerCase() === username.toLowerCase()) ? lock : null;
  } catch {
    return null;
  }
}

async function change(update: (lock: AppLock) => AppLock): Promise<AppLock | null> {
  const lock = await recallLock();
  if (!lock) return null;
  const next = update(lock);
  await dbPut("keys", "lock", next);
  return next;
}

/** Turns the lock on. `extractable` is the data key in the form only the password gives. */
export async function createLock(username: string, extractable: CryptoKey, pin: string, minutes: number): Promise<AppLock> {
  if (!isPin(pin)) throw new Error(`The PIN needs ${PIN_LENGTH} digits.`);
  if (!(await isDurable("keys"))) throw new Error("This browser doesn't let Journaler store anything, so it can't be locked. It asks for your password each time anyway.");
  const kdf = newKdfParams();
  const wrappedKey = await wrapDataKey(extractable, await pinWrapKey(pin, kdf));
  const lock: AppLock = { username, minutes, failures: 0, pin: { kdf, wrappedKey } };
  await dbPut("keys", "lock", lock);
  // The openly stored key goes last: a crash in between leaves the lock in charge.
  await dbDelete("keys", "dataKey");
  return lock;
}

export async function addPasskey(extractable: CryptoKey, passkey: Passkey, secret: Uint8Array<ArrayBuffer>): Promise<AppLock | null> {
  const wrappedKey = await wrapDataKey(extractable, await passkeyWrapKey(secret));
  return change((lock) => ({ ...lock, passkey: { ...passkey, wrappedKey } }));
}

export const setLockMinutes = (minutes: number) => change((lock) => ({ ...lock, minutes }));

export async function resetPinFailures(): Promise<void> {
  await change((lock) => ({ ...lock, failures: 0 }));
}

export async function removeLock(): Promise<void> {
  await dbDelete("keys", "lock");
}

export const triesLeft = (lock: AppLock) => Math.max(0, MAX_PIN_TRIES - lock.failures);

export class WrongPin extends Error {
  readonly left: number;
  constructor(left: number) {
    super(left === 0 ? "Too many wrong PINs. Use your password." : `Wrong PIN. ${left} ${left === 1 ? "try" : "tries"} left.`);
    this.left = left;
  }
}

export async function unlockWithPin(pin: string): Promise<CryptoKey> {
  // Counted before trying, so closing the app halfway doesn't give a free try.
  const before = await recallLock();
  if (!before) throw new Error("The app lock is no longer on. Reload the page.");
  if (triesLeft(before) === 0) throw new WrongPin(0);
  const lock = (await change((l) => ({ ...l, failures: l.failures + 1 })))!;
  const wrapKey = await pinWrapKey(pin, lock.pin.kdf);
  let key: CryptoKey;
  try {
    key = await unwrapDataKey(lock.pin.wrappedKey, wrapKey);
  } catch {
    throw new WrongPin(triesLeft(lock));
  }
  await resetPinFailures();
  return key;
}

export async function unlockWithSecret(lock: AppLock, secret: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const key = await unwrapDataKey(lock.passkey!.wrappedKey, await passkeyWrapKey(secret));
  await resetPinFailures();
  return key;
}
