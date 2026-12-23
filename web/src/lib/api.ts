import type { KdfParams } from "./kdf";

export class ApiError extends Error {
  readonly status: number;
  readonly data: Record<string, unknown>;
  constructor(status: number, data: Record<string, unknown>) {
    super(typeof data.error === "string" ? data.error : `Request failed (${status}).`);
    this.status = status;
    this.data = data;
  }
}

/** Called when an authenticated request finds the session gone (expired or signed out elsewhere). */
let onSessionLost: () => void = () => {};
export const setSessionLostHandler = (handler: () => void) => (onSessionLost = handler);

async function send(method: string, path: string, body?: BodyInit, contentType?: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: contentType ? { "content-type": contentType } : {},
      body,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, { error: "Can't reach the server. Check your connection." });
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 401 && !path.startsWith("/auth/")) onSessionLost();
    throw new ApiError(res.status, data);
  }
  return res;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await send(method, path, body === undefined ? undefined : JSON.stringify(body), body === undefined ? undefined : "application/json");
  return (await res.json().catch(() => ({}))) as T;
}

export interface User {
  username: string;
}

/** When backups were last made, and fetched by another machine (ms); null if never. */
export interface BackupStatus {
  madeAt: number | null;
  pulledAt: number | null;
}

export interface EntrySummary {
  date: string;
  version: number;
  updatedAt: number;
}

export interface EntryPayload extends EntrySummary {
  ciphertext: string;
}

export interface StoredImage {
  id: string;
  size: number;
  createdAt: number;
}

type PasswordUpdate = { kdf: KdfParams; authKey: string; wrappedKey: string };

export const api = {
  status: () => request<{ registrationOpen: boolean; user: User | null }>("GET", "/auth/status"),
  params: (username: string) => request<{ kdf: KdfParams }>("POST", "/auth/params", { username }),
  register: (input: { username: string; kdf: KdfParams; authKey: string; recoveryAuthKey: string; wrappedKey: string; recoveryWrappedKey: string }) =>
    request<{ user: User }>("POST", "/auth/register", input),
  login: (username: string, authKey: string) => request<{ user: User; wrappedKey: string }>("POST", "/auth/login", { username, authKey }),
  logout: () => request<{ ok: true }>("POST", "/auth/logout"),
  keys: () => request<{ kdf: KdfParams; wrappedKey: string }>("GET", "/auth/keys"),
  recoverStart: (username: string, recoveryAuthKey: string) =>
    request<{ recoveryWrappedKey: string }>("POST", "/auth/recover/start", { username, recoveryAuthKey }),
  recoverFinish: (username: string, recoveryAuthKey: string, update: PasswordUpdate) =>
    request<{ user: User }>("POST", "/auth/recover/finish", { username, recoveryAuthKey, ...update }),
  changePassword: (currentAuthKey: string, update: PasswordUpdate) =>
    request<{ ok: true }>("POST", "/auth/password", { currentAuthKey, ...update }),

  listEntries: (year: number) => request<{ entries: EntrySummary[] }>("GET", `/entries?year=${year}`),
  getEntry: async (date: string): Promise<EntryPayload | null> => {
    try {
      return (await request<{ entry: EntryPayload }>("GET", `/entries/${date}`)).entry;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
  entryIndex: () => request<{ entries: EntrySummary[] }>("GET", "/entries/index").then((r) => r.entries),
  entryBatch: (dates: string[]) => request<{ entries: EntryPayload[] }>("POST", "/entries/batch", { dates }).then((r) => r.entries),
  saveEntry: (date: string, baseVersion: number, ciphertext: string) =>
    request<{ version: number; updatedAt: number }>("PUT", `/entries/${date}`, { baseVersion, ciphertext }),
  deleteEntry: (date: string, baseVersion: number) => request<{ ok: true }>("DELETE", `/entries/${date}?baseVersion=${baseVersion}`),

  uploadImage: async (id: string, bytes: Uint8Array<ArrayBuffer>) => {
    await send("PUT", `/images/${id}`, bytes, "application/octet-stream");
  },
  fetchImage: async (id: string) => new Uint8Array(await (await send("GET", `/images/${id}`)).arrayBuffer()),

  backupStatus: () => request<BackupStatus>("GET", "/backup-status"),
  listImages: () => request<{ images: StoredImage[] }>("GET", "/images").then((r) => r.images),
  deleteImages: (ids: string[]) => request<{ deleted: number; bytes: number; tooRecent: number }>("POST", "/images/delete", { ids }),
  allRevisions: () => request<{ revisions: { id: number; date: string; updatedAt: number }[] }>("GET", "/entries/revisions").then((r) => r.revisions),
  revisionBatch: (ids: number[]) =>
    request<{ revisions: { id: number; date: string; ciphertext: string }[] }>("POST", "/entries/revisions/batch", { ids }).then((r) => r.revisions),

  listRevisions: (date: string) =>
    request<{ revisions: { id: number; version: number; createdAt: number; updatedAt: number }[] }>("GET", `/entries/${date}/revisions`).then((r) => r.revisions),
  getRevision: (date: string, id: number) =>
    request<{ revision: { id: number; version: number; ciphertext: string; updatedAt: number } }>("GET", `/entries/${date}/revisions/${id}`).then((r) => r.revision),

  getDocument: async (name: string): Promise<{ version: number; ciphertext: string } | null> => {
    try {
      return (await request<{ document: { version: number; ciphertext: string } }>("GET", `/data/${name}`)).document;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
  saveDocument: (name: string, baseVersion: number, ciphertext: string) =>
    request<{ version: number; updatedAt: number }>("PUT", `/data/${name}`, { baseVersion, ciphertext }),
};

/**
 * The server couldn't be reached: no connection, or a proxy answering for a server
 * that's down. The app keeps working from what's stored on the device.
 */
export function isUnreachable(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 0 || error.status === 502 || error.status === 503 || error.status === 504);
}

/** The server's copy, sent back with a 409 when a save was based on a stale version. */
export function conflictCurrent(error: unknown): EntryPayload | null | undefined {
  if (error instanceof ApiError && error.status === 409) return (error.data.current as EntryPayload | null) ?? null;
  return undefined;
}
