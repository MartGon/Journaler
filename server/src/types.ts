import type { Config } from "./config.ts";
import type { Db } from "./db.ts";

export interface AppEnv {
  Variables: {
    userId: number;
  };
}

export interface AppDeps {
  db: Db;
  config: Config;
}

/** Argon2id parameters the client used to derive its keys. Stored verbatim (as JSON). */
export interface KdfParams {
  alg: "argon2id";
  salt: string;
  memoryKiB: number;
  iterations: number;
  parallelism: number;
}

/** Defaults handed out for unknown usernames; must match the web client's defaults. */
export const DEFAULT_KDF = { alg: "argon2id", memoryKiB: 65536, iterations: 3, parallelism: 1 } as const;
