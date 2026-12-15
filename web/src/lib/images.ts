import { api } from "./api";
import { decryptImage, encryptImage } from "./crypto";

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

export type UploadState = { status: "uploading" } | { status: "failed"; error: string };

/**
 * Decrypted image URLs and in-flight uploads for the open journal. Object URLs are
 * cached per id (images never change), and revoked when the journal is closed.
 */
export class ImageStore {
  private readonly dataKey: CryptoKey;
  private urls = new Map<string, Promise<string>>();
  private created: string[] = [];
  // `state` objects are kept stable so React can compare snapshots by identity.
  private uploads = new Map<string, { state: UploadState; payload: Uint8Array<ArrayBuffer> }>();
  private listeners = new Set<() => void>();

  constructor(dataKey: CryptoKey) {
    this.dataKey = dataKey;
  }

  /** Object URL for a stored image, downloading and decrypting it on first use. */
  url(id: string): Promise<string> {
    let url = this.urls.get(id);
    if (!url) {
      url = api.fetchImage(id).then(async (payload) => {
        const { mime, bytes } = await decryptImage(this.dataKey, id, payload);
        return this.objectUrl(new Blob([bytes], { type: mime }));
      });
      // Don't cache failures: a later render can try again.
      url.catch(() => this.urls.delete(id));
      this.urls.set(id, url);
    }
    return url;
  }

  /** Processes, encrypts and uploads a file. Resolves once it can be shown; the upload continues. */
  async add(file: Blob): Promise<ImageRef> {
    const { blob, width, height } = await processImage(file);
    const id = crypto.randomUUID();
    const payload = await encryptImage(this.dataKey, id, blob.type, new Uint8Array(await blob.arrayBuffer()));
    this.urls.set(id, Promise.resolve(this.objectUrl(blob)));
    void this.upload(id, payload);
    return { id, width, height };
  }

  uploadState(id: string): UploadState | null {
    return this.uploads.get(id)?.state ?? null;
  }

  /** True while any image is still being uploaded or has failed to upload. */
  hasPendingUploads(): boolean {
    return this.uploads.size > 0;
  }

  retry(id: string) {
    const upload = this.uploads.get(id);
    if (upload?.state.status === "failed") void this.upload(id, upload.payload);
  }

  /** Forget a failed upload (its image was removed from the entry). */
  discard(id: string) {
    if (this.uploads.get(id)?.state.status === "failed") {
      this.uploads.delete(id);
      this.emit();
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  dispose() {
    for (const url of this.created) URL.revokeObjectURL(url);
    this.created = [];
    this.urls.clear();
  }

  private async upload(id: string, payload: Uint8Array<ArrayBuffer>) {
    this.uploads.set(id, { state: UPLOADING, payload });
    this.emit();
    try {
      await api.uploadImage(id, payload);
      this.uploads.delete(id);
    } catch (error) {
      this.uploads.set(id, { state: { status: "failed", error: error instanceof Error ? error.message : String(error) }, payload });
    }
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

const UPLOADING: UploadState = { status: "uploading" };
