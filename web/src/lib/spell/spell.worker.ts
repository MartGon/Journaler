import { createHunspellFromStrings, type Hunspell } from "hunspell-wasm";
import { SpellEngine } from "./engine";
import { loadDictionary, type LanguageId } from "./languages";

/*
 * Runs Hunspell (WebAssembly) off the main thread. Requests are answered in order;
 * every request waits for the latest configuration to finish loading.
 */

export type SpellRequest =
  | { id: number; type: "configure"; languages: LanguageId[]; personal: string[] }
  | { id: number; type: "personal"; words: string[] }
  | { id: number; type: "check"; words: string[] }
  | { id: number; type: "suggest"; word: string };

export type SpellResponse = { id: number; result?: unknown; error?: string };

let instances: Hunspell[] = [];
let engine: Promise<SpellEngine> = Promise.resolve(new SpellEngine([]));

async function configure(languages: LanguageId[], personal: string[]): Promise<SpellEngine> {
  const loaded = await Promise.all(
    languages.map(async (id) => {
      const { aff, dic } = await loadDictionary(id);
      return createHunspellFromStrings(aff, dic);
    }),
  );
  for (const old of instances) old.dispose();
  instances = loaded;
  return new SpellEngine(
    loaded.map((h) => ({ spell: (w: string) => h.testSpelling(w), suggest: (w: string) => h.getSpellingSuggestions(w) })),
    personal,
  );
}

// `??=` matters: the bundler puts shared helpers in this file, so lazily-loaded chunks import
// it, and Safari then runs it a second time. That copy has no dictionaries: if it took over,
// every word would be flagged.
self.onmessage ??= async (event: MessageEvent<SpellRequest>) => {
  const request = event.data;
  try {
    let result: unknown;
    if (request.type === "configure") {
      engine = configure(request.languages, request.personal);
      await engine;
    } else {
      const current = await engine;
      if (request.type === "personal") current.setPersonal(request.words);
      else if (request.type === "check") result = request.words.map((w) => current.isCorrect(w));
      else result = current.suggest(request.word);
    }
    self.postMessage({ id: request.id, result } satisfies SpellResponse);
  } catch (error) {
    self.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) } satisfies SpellResponse);
  }
};
