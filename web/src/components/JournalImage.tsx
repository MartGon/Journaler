import Image, { type ImageOptions } from "@tiptap/extension-image";
import { NodeViewWrapper, ReactNodeViewRenderer, type Editor, type NodeViewProps } from "@tiptap/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { IMAGE_SCHEME, imageSrc, parseImageSrc, type ImageStore } from "../lib/images";

/** Where rendered HTML keeps an image's journal reference. */
export const SRC_ATTRIBUTE = "data-journal-src";

interface Options {
  store: ImageStore | null;
}

/**
 * Block image node whose source is an encrypted journal image. Pasted HTML images from
 * other sites are ignored: the journal only shows its own (encrypted) images.
 */
export const JournalImage = Image.extend<ImageOptions & Options>({
  addOptions() {
    return { ...this.parent!(), inline: false, allowBase64: false, store: null };
  },
  addAttributes() {
    return {
      ...this.parent!(),
      // Written as data-journal-src, never src: ProseMirror renders this plain <img> when
      // copying, or briefly when TipTap detaches the React view, and the browser would try
      // to load "journal-image:…" (blocked by the CSP, but logged as an error).
      src: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute(SRC_ATTRIBUTE) ?? element.getAttribute("src"),
        renderHTML: (attributes: Record<string, unknown>) => ({ [SRC_ATTRIBUTE]: attributes.src }),
      },
    };
  },
  parseHTML() {
    return [{ tag: `img[${SRC_ATTRIBUTE}^="${IMAGE_SCHEME}"]` }, { tag: `img[src^="${IMAGE_SCHEME}"]` }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageView);
  },
});

const NO_UPLOAD = () => null;

function ImageView({ node, selected, deleteNode, extension }: NodeViewProps) {
  const store = (extension.options as Options).store;
  const ref = parseImageSrc(node.attrs.src);
  const id = ref?.id;
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const upload = useSyncExternalStore(store?.subscribe ?? (() => () => {}), id && store ? () => store.uploadState(id) : NO_UPLOAD);

  useEffect(() => {
    if (!id || !store) return;
    let live = true;
    setError(null);
    store
      .url(id)
      .then((u) => live && setUrl(u))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [id, store, attempt]);

  const remove = () => {
    if (id) store?.discard(id);
    deleteNode();
  };

  const aspect = ref?.width && ref.height ? `${ref.width} / ${ref.height}` : undefined;

  return (
    <NodeViewWrapper className="image-block" data-selected={selected || undefined}>
      <figure className="image-frame" data-drag-handle style={{ aspectRatio: url ? undefined : aspect, maxWidth: ref?.width ? `${ref.width}px` : undefined }}>
        {!ref ? (
          <div className="image-placeholder">Images from other websites aren't shown.</div>
        ) : url ? (
          <img src={url} alt={(node.attrs.alt as string | null) ?? ""} width={ref.width} height={ref.height} draggable={false} />
        ) : error ? (
          <div className="image-placeholder error">
            <span>{error}</span>
            <button type="button" className="link small" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </div>
        ) : (
          <div className="image-placeholder">Decrypting image…</div>
        )}
        {upload?.status === "uploading" && <span className="image-badge">Uploading…</span>}
        {upload?.status === "waiting" && (
          <span className="image-badge" title={upload.stored ? "Saved on this device. It uploads by itself when the server can be reached." : "This browser couldn't store it: keep Journaler open until it's uploaded."}>
            {upload.stored ? "Waiting to upload" : "Not saved yet: keep this open"}
          </span>
        )}
        {upload?.status === "failed" && (
          <span className="image-badge error" title={upload.error}>
            Upload failed
            <button type="button" className="link small" onClick={() => id && store?.retry(id)}>
              Retry
            </button>
            <button type="button" className="link small" onClick={remove}>
              Remove
            </button>
          </span>
        )}
      </figure>
    </NodeViewWrapper>
  );
}

/** Inserts image files at `pos` (or the cursor), one block each. Returns error messages, if any. */
export async function insertImages(editor: Editor, store: ImageStore, files: File[], pos?: number): Promise<string[]> {
  const errors: string[] = [];
  const nodes = [];
  for (const file of files) {
    if (!file.type.startsWith("image/")) {
      errors.push(`${file.name} isn't an image.`);
      continue;
    }
    try {
      const ref = await store.add(file);
      nodes.push({ type: "image", attrs: { src: imageSrc(ref), alt: "" } });
    } catch (error) {
      errors.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (nodes.length > 0 && !editor.isDestroyed) {
    const chain = editor.chain().focus();
    (pos === undefined ? chain.insertContent(nodes) : chain.insertContentAt(pos, nodes)).run();
  }
  return errors;
}

export const imageFiles = (list: FileList | null | undefined): File[] => Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));
