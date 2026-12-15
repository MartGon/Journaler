import type { LanguageId } from "./languages";
import type { SpellRequest, SpellResponse } from "./spell.worker";

type Distribute<T> = T extends unknown ? Omit<T, "id"> : never;

/**
 * Main-thread front for the spell-check worker. `isCorrect` answers synchronously from
 * a cache, queueing unknown words for the worker; listeners are told when answers
 * arrive so the editor can redraw its underlines. The worker starts on first use.
 */
export class SpellChecker {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private cache = new Map<string, boolean>();
  private queue = new Set<string>();
  private flushScheduled = false;
  private generation = 0;
  private listeners = new Set<() => void>();
  private ignored = new Set<string>();
  enabled = false;
  error: string | null = null;

  /** Turns checking on with these languages and personal words, or off. */
  configure(enabled: boolean, languages: LanguageId[], personal: string[]) {
    this.enabled = enabled && languages.length > 0;
    this.reset();
    if (this.enabled) {
      const generation = this.generation;
      this.error = null;
      this.call({ type: "configure", languages, personal })
        .then(() => generation === this.generation && this.emit())
        .catch((error: Error) => {
          this.error = `Spell checking couldn't start: ${error.message}`;
          this.emit();
        });
    }
    this.emit();
  }

  setPersonal(words: string[]) {
    if (!this.worker) return;
    this.reset();
    void this.call({ type: "personal", words }).then(() => this.emit());
  }

  /** true/false when known; undefined while the answer is being computed. */
  isCorrect(word: string): boolean | undefined {
    if (!this.enabled || this.ignored.has(word)) return true;
    const known = this.cache.get(word);
    if (known !== undefined) return known;
    this.queue.add(word);
    if (!this.flushScheduled) {
      this.flushScheduled = true;
      queueMicrotask(() => this.flush());
    }
    return undefined;
  }

  suggest(word: string): Promise<string[]> {
    return this.call({ type: "suggest", word }) as Promise<string[]>;
  }

  /** Stop flagging this word until the page is reloaded. */
  ignore(word: string) {
    this.ignored.add(word);
    this.emit();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    for (const { reject } of this.pending.values()) reject(new Error("Spell checker closed."));
    this.pending.clear();
  }

  private reset() {
    this.generation++;
    this.cache.clear();
    this.queue.clear();
  }

  private flush() {
    this.flushScheduled = false;
    const words = [...this.queue];
    this.queue.clear();
    if (words.length === 0 || !this.enabled) return;
    const generation = this.generation;
    (this.call({ type: "check", words }) as Promise<boolean[]>)
      .then((results) => {
        if (generation !== this.generation) return;
        words.forEach((word, i) => this.cache.set(word, results[i]!));
        this.emit();
      })
      .catch(() => {});
  }

  private call(request: Distribute<SpellRequest>): Promise<unknown> {
    if (!this.worker) {
      this.worker = new Worker(new URL("./spell.worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (event: MessageEvent<SpellResponse>) => {
        const handler = this.pending.get(event.data.id);
        this.pending.delete(event.data.id);
        if (event.data.error !== undefined) handler?.reject(new Error(event.data.error));
        else handler?.resolve(event.data.result);
      };
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage({ ...request, id } as SpellRequest);
    });
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }
}
