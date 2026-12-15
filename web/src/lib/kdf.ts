import { argon2id } from "hash-wasm";

/** Argon2id parameters, stored on the server next to the account. */
export interface KdfParams {
  alg: "argon2id";
  /** base64 */
  salt: string;
  memoryKiB: number;
  iterations: number;
  parallelism: number;
}

/** OWASP-recommended strength; about a second on a phone. Must match the server's DEFAULT_KDF. */
export const DEFAULT_KDF = { alg: "argon2id", memoryKiB: 65536, iterations: 3, parallelism: 1 } as const;

export async function argon2(password: string, params: KdfParams): Promise<Uint8Array> {
  return argon2id({
    password: password.normalize("NFC"),
    salt: Uint8Array.from(atob(params.salt), (c) => c.charCodeAt(0)),
    memorySize: params.memoryKiB,
    iterations: params.iterations,
    parallelism: params.parallelism,
    hashLength: 32,
    outputType: "binary",
  });
}

/**
 * Stretches a password with Argon2id. In the browser this runs in a worker so the
 * page stays responsive during the deliberate ~1s of work.
 */
export function stretchPassword(password: string, params: KdfParams): Promise<Uint8Array> {
  if (typeof window === "undefined" || typeof Worker === "undefined") return argon2(password, params);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./kdf.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<{ key?: Uint8Array; error?: string }>) => {
      worker.terminate();
      if (event.data.key) resolve(event.data.key);
      else reject(new Error(event.data.error ?? "Key derivation failed."));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "Key derivation failed."));
    };
    worker.postMessage({ password, params });
  });
}
