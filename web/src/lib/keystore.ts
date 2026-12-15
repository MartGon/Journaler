import { dbDelete, dbGet, dbPut } from "./localdb";

/*
 * "Remember this device": keeps the data key in IndexedDB so reloading the page does
 * not ask for the password again. The key is stored as a non-extractable CryptoKey,
 * so script on the page can use it but cannot read its bytes out.
 */

interface Stored {
  username: string;
  key: CryptoKey;
}

export async function rememberKey(username: string, key: CryptoKey): Promise<void> {
  try {
    await dbPut("keys", "dataKey", { username: username.toLowerCase(), key } satisfies Stored);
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

export async function forgetKey(): Promise<void> {
  try {
    await dbDelete("keys", "dataKey");
  } catch {
    // Nothing stored.
  }
}
