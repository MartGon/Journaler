/*
 * The browser's local database (IndexedDB). Everything stored here is either a
 * non-extractable CryptoKey or ciphertext, so a copied browser profile reveals no text.
 *
 *   keys    the remembered data key ("stay unlocked on this device")
 *   drafts  edits not yet accepted by the server (the outbox)
 *   cache   the last server copy of each opened day, for reading offline
 *   uploads pictures not yet on the server
 *
 * Pictures waiting have a database of their own: adding a store to an existing one needs
 * a version upgrade, which another open tab can block, leaving the drafts unreadable.
 *
 * When IndexedDB is unavailable (some private modes, tests) an in-memory map stands
 * in, so the app works the same but nothing survives a reload.
 */

export type StoreName = "keys" | "drafts" | "cache" | "uploads";
interface Database {
  name: string;
  version: number;
  stores: StoreName[];
}
const JOURNAL: Database = { name: "journaler", version: 2, stores: ["keys", "drafts", "cache"] };
const UPLOADS: Database = { name: "journaler-uploads", version: 1, stores: ["uploads"] };

const opening = new Map<Database, Promise<IDBDatabase | null>>();
const memory = new Map<StoreName, Map<string, unknown>>([...JOURNAL.stores, ...UPLOADS.stores].map((s) => [s, new Map()]));

function open(store: StoreName): Promise<IDBDatabase | null> {
  const database = store === "uploads" ? UPLOADS : JOURNAL;
  const existing = opening.get(database);
  if (existing) return existing;
  const { name, version, stores } = database;
  const result = new Promise<IDBDatabase | null>((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    try {
      const req = indexedDB.open(name, version);
      req.onupgradeneeded = () => {
        for (const store of stores) if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  opening.set(database, result);
  return result;
}

/** Whether data written here survives a reload. */
export async function isDurable(store: StoreName): Promise<boolean> {
  return (await open(store)) !== null;
}

async function run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest, fallback: (m: Map<string, unknown>) => T): Promise<T> {
  const db = await open(store);
  if (!db) return fallback(memory.get(store)!);
  return new Promise<T>((resolve, reject) => {
    const req = fn(db.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

export const dbGet = <T>(store: StoreName, key: string) => run(store, "readonly", (s) => s.get(key), (m) => m.get(key) as T | undefined);

export const dbPut = (store: StoreName, key: string, value: unknown) =>
  run(store, "readwrite", (s) => s.put(value, key), (m) => void m.set(key, value)).then(() => {});

export const dbDelete = (store: StoreName, key: string) => run(store, "readwrite", (s) => s.delete(key), (m) => void m.delete(key)).then(() => {});

/** All values whose key starts with `prefix`. */
export function dbList<T>(store: StoreName, prefix: string): Promise<T[]> {
  return run(
    store,
    "readonly",
    (s) => s.getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`)),
    (m) => [...m.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v as T),
  );
}

/** Removes every key starting with `prefix`. */
export function dbClear(store: StoreName, prefix: string): Promise<void> {
  return run(store, "readwrite", (s) => s.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`)), (m) => {
    for (const key of [...m.keys()]) if (key.startsWith(prefix)) m.delete(key);
  }).then(() => {});
}
