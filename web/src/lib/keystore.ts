import { recallLock, resetPinFailures } from "./appLock";
import { dbDelete, dbGet, dbPut } from "./localdb";

/*
 * "Remember this device": keeps the data key in IndexedDB so reloading the page does
 * not ask for the password again. The key is stored as a non-extractable CryptoKey,
 * so script on the page can use it but cannot read its bytes out.
 */

interface Stored {
  /** Lowercased, for matching. */
  username: string;
  /** As typed at sign-up, for showing when the app starts offline. */
  displayName?: string;
  key: CryptoKey;
}

/** With the app lock on, the key is already on the device, wrapped: it's never stored openly. */
export async function rememberKey(username: string, key: CryptoKey): Promise<void> {
  try {
    if (await recallLock(username)) return resetPinFailures();
    await dbDelete("keys", "lock");
    await dbPut("keys", "dataKey", { username: username.toLowerCase(), displayName: username, key } satisfies Stored);
  } catch {
    // Storage disabled: the key simply stays in memory.
  }
}

export async function recallKey(username: string): Promise<CryptoKey | null> {
  try {
    const stored = await dbGet<Stored>("keys", "dataKey");
    return stored && stored.username === username.toLowerCase() ? stored.key : null;
  } catch {
    return null;
  }
}

/** The remembered account, if any: lets the app open offline, without the server. */
export async function rememberedAccount(): Promise<{ username: string; key: CryptoKey } | null> {
  try {
    const stored = await dbGet<Stored>("keys", "dataKey");
    return stored ? { username: stored.displayName ?? stored.username, key: stored.key } : null;
  } catch {
    return null;
  }
}

export async function forgetKey(): Promise<void> {
  try {
    await dbDelete("keys", "lock");
    await dbDelete("keys", "dataKey");
  } catch {
    // Nothing stored.
  }
}
