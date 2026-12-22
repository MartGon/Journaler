import { ApiError, api, isUnreachable } from "./api";
import { decryptImage, encryptImage } from "./crypto";
import { dbClear, dbDelete, dbGet, dbList, dbPut, isDurable } from "./localdb";
import { cacheImage } from "./pwa";

/*
 * Images in entries are referenced from Markdown as
 *
 *     ![](journal-image:<uuid>?w=1600&h=1200)
 *
 * The id names an encrypted blob on the server; width and height let the page reserve
 * space before the image is downloaded and decrypted.
 */

export const IMAGE_SCHEME = "journal-image:";

export interface ImageRef {
  id: string;
  width?: number;
  height?: number;
}

export function imageSrc({ id, width, height }: ImageRef): string {
  return width && height ? `${IMAGE_SCHEME}${id}?w=${width}&h=${height}` : `${IMAGE_SCHEME}${id}`;
}

export function parseImageSrc(src: unknown): ImageRef | null {
  if (typeof src !== "string" || !src.startsWith(IMAGE_SCHEME)) return null;
  const [id, query = ""] = src.slice(IMAGE_SCHEME.length).split("?", 2) as [string, string?];
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const params = new URLSearchParams(query);
  const width = Number(params.get("w")) || undefined;
  const height = Number(params.get("h")) || undefined;
  return { id, width, height };
}

// --- Processing ---------------------------------------------------------------------

/** Longest edge after resizing. Plenty for reading on any screen, ~300–800 KB per photo. */
export const MAX_EDGE = 2400;
const QUALITY = 0.85;

export interface ProcessedImage {
  blob: Blob;
  width: number;
  height: number;
}

/**
 * Resizes and re-encodes an image in the browser. Re-encoding through a canvas keeps
 * only pixels, so EXIF metadata (GPS location, camera serials, timestamps) is dropped.
 * Orientation is applied first, so rotated phone photos stay upright.
 */
export async function processImage(file: Blob): Promise<ProcessedImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("This image format isn't supported by your browser. Try a JPEG, PNG or WebP.");
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't process the image.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, width, height);

  let blob = await toBlob(canvas, "image/webp");
  if (blob?.type !== "image/webp") {
    // No WebP encoder (older Safari): JPEG has no transparency, so flatten onto white.
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    blob = await toBlob(canvas, "image/jpeg");
  }
  bitmap.close();
  if (!blob) throw new Error("Couldn't process the image.");
  return { blob, width, height };
}

const toBlob = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, QUALITY));

// --- Store --------------------------------------------------------------------------

export type UploadState =
  | { status: "uploading" }
  /** Will be tried again by itself. `stored`: kept on this device meanwhile, even if the app closes. */
  | { status: "waiting"; stored: boolean }
  /** The server refused it: trying again by itself wouldn't help. */
  | { status: "failed"; error: string };

/** A picture not yet on the server, as kept in the local database (encrypted). */
interface StoredUpload {
  id: string;
  payload: Uint8Array<ArrayBuffer>;
  addedAt: number;
}

interface Upload extends StoredUpload {
  // Replaced only when it changes, so React can compare snapshots by identity.
  state: UploadState;
  stored: boolean;
}

const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000];
/** Sending these again can only fail the same way. */
const REFUSED = new Set([400, 413]);
const UPLOADING: UploadState = { status: "uploading" };
const WAITING: UploadState = { status: "waiting", stored: true };
const WAITING_IN_MEMORY: UploadState = { status: "waiting", stored: false };

/**
 * Decrypted image URLs and uploads for the open journal. Object URLs are cached per id
 * (images never change), and revoked when the journal is closed.
 *
 * Like edits in the outbox, a new picture is encrypted and stored on the device first,
 * then sent, oldest first; without a connection it waits, across reloads if need be.
 */
export class ImageStore {
  private readonly dataKey: CryptoKey;
  private readonly prefix: string;
  private urls = new Map<string, Promise<string>>();
  private created: string[] = [];
  private uploads = new Map<string, Upload>();
  private listeners = new Set<() => void>();
  private sending = false;
  private disposed = false;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(dataKey: CryptoKey, username: string) {
    this.dataKey = dataKey;
    this.prefix = `${username.toLowerCase()}:`;
  }

  /** Picks up pictures left from earlier sessions and starts sending them. */
  async init(): Promise<void> {
    this.disposed = false;
    if (typeof window !== "undefined") window.addEventListener("online", this.sendNow);
    const left = await dbList<StoredUpload>("uploads", this.prefix).catch(() => []);
    for (const upload of left) if (!this.uploads.has(upload.id)) this.uploads.set(upload.id, { ...upload, state: WAITING, stored: true });
    this.emit();
    void this.send();
  }

  /** Object URL for a stored image, downloading and decrypting it on first use. */
  url(id: string): Promise<string> {
    let url = this.urls.get(id);
    if (!url) {
      url = this.payload(id).then(async (payload) => {
        const { mime, bytes } = await decryptImage(this.dataKey, id, payload);
        return this.objectUrl(new Blob([bytes], { type: mime }));
      });
      // Don't cache failures: a later render can try again.
      url.catch(() => this.urls.delete(id));
      this.urls.set(id, url);
    }
    return url;
  }

  /** Processes and encrypts a file and stores it on this device. Resolves once it can be shown; the upload continues. */
  async add(file: Blob): Promise<ImageRef> {
    const { blob, width, height } = await processImage(file);
    const id = await this.queue(blob);
    this.urls.set(id, Promise.resolve(this.objectUrl(blob)));
    return { id, width, height };
  }

  /** Encrypts an image as it is and queues it for upload. Returns its id. */
  async queue(blob: Blob): Promise<string> {
    const id = crypto.randomUUID();
    const payload = await encryptImage(this.dataKey, id, blob.type, new Uint8Array(await blob.arrayBuffer()));
    const upload: StoredUpload = { id, payload, addedAt: Date.now() };
    // Without room or a database it only lives in memory; the page then warns before closing.
    const stored = await dbPut("uploads", this.key(id), upload).then(
      () => isDurable("uploads"),
      () => false,
    );
    this.uploads.set(id, { ...upload, state: stored ? WAITING : WAITING_IN_MEMORY, stored });
    this.emit();
    this.sendNow();
    return id;
  }

  uploadState(id: string): UploadState | null {
    return this.uploads.get(id)?.state ?? null;
  }

  /** Pictures not on the server yet. */
  pendingCount = () => this.uploads.size;

  /** True if closing the app now would lose a picture. */
  hasUnstoredUploads(): boolean {
    return [...this.uploads.values()].some((u) => !u.stored);
  }

  retry(id: string) {
    const upload = this.uploads.get(id);
    if (upload?.state.status === "failed") this.setState(upload, upload.stored ? WAITING : WAITING_IN_MEMORY);
    this.sendNow();
  }

  /** Forget a failed upload (its image was removed from the entry). */
  discard(id: string) {
    if (this.uploads.get(id)?.state.status !== "failed") return;
    this.uploads.delete(id);
    void dbDelete("uploads", this.key(id)).catch(() => {});
    this.emit();
  }

  /** Forgets this account's waiting pictures (used on sign-out). */
  async clearLocal(): Promise<void> {
    this.dispose();
    this.uploads.clear();
    await dbClear("uploads", this.prefix).catch(() => {});
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    if (typeof window !== "undefined") window.removeEventListener("online", this.sendNow);
    for (const url of this.created) URL.revokeObjectURL(url);
    this.created = [];
    this.urls.clear();
  }

  /** Sends what's waiting without sitting out the pause after a failure. */
  sendNow = () => {
    this.attempt = 0;
    void this.send();
  };

  /** Sends waiting pictures one at a time: gentler on a weak connection than all at once. */
  private async send(): Promise<void> {
    clearTimeout(this.timer);
    if (this.sending) return;
    this.sending = true;
    try {
      for (let next = this.nextWaiting(); next && !this.disposed; next = this.nextWaiting()) {
        this.setState(next, UPLOADING);
        try {
          await api.uploadImage(next.id, next.payload);
        } catch (error) {
          if (error instanceof ApiError && REFUSED.has(error.status)) {
            this.setState(next, { status: "failed", error: error.message });
            continue;
          }
          this.setState(next, next.stored ? WAITING : WAITING_IN_MEMORY);
          // Signed out: it waits for the next sign-in, like drafts do.
          if (this.disposed || (error instanceof ApiError && error.status === 401)) return;
          if (!isUnreachable(error)) console.warn("Image upload failed; will retry", error);
          this.timer = setTimeout(() => void this.send(), RETRY_MS[Math.min(this.attempt++, RETRY_MS.length - 1)]);
          return;
        }
        this.attempt = 0;
        // Signed out meanwhile: leave nothing behind.
        if (!this.uploads.has(next.id)) continue;
        // Readable offline from now on, like pictures that were downloaded.
        await cacheImage(next.id, next.payload);
        await dbDelete("uploads", this.key(next.id)).catch(() => {});
        this.uploads.delete(next.id);
        this.emit();
      }
    } finally {
      this.sending = false;
    }
  }

  private nextWaiting(): Upload | undefined {
    return [...this.uploads.values()].filter((u) => u.state.status === "waiting").sort((a, b) => a.addedAt - b.addedAt)[0];
  }

  /** The encrypted image: from this device if it's still waiting here (perhaps added in another tab), else from the server. */
  private async payload(id: string): Promise<Uint8Array<ArrayBuffer>> {
    const waiting = this.uploads.get(id) ?? (await dbGet<StoredUpload>("uploads", this.key(id)).catch(() => undefined));
    if (waiting) return waiting.payload;
    try {
      return await api.fetchImage(id);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        throw new Error("This picture isn't on the server yet. If you added it on another device, open Journaler there to upload it.");
      }
      throw error;
    }
  }

  private key(id: string) {
    return `${this.prefix}${id}`;
  }

  private setState(upload: Upload, state: UploadState) {
    upload.state = state;
    this.emit();
  }

  private objectUrl(blob: Blob): string {
    const url = URL.createObjectURL(blob);
    this.created.push(url);
    return url;
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }
}
