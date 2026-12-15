import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../api";
import { decryptDocument, encryptDocument } from "../crypto";
import { DEFAULT_LANGUAGES, isLanguageId, type LanguageId } from "./languages";

/*
 * Spelling preferences and the personal dictionary, stored as one encrypted document
 * so they follow the user to every device.
 *
 * Changes are kept as a list of operations until the server accepts them. If another
 * device saved in the meantime, the operations are replayed on top of its copy, so
 * words added on two devices are both kept.
 */

export interface SpellingSettings {
  enabled: boolean;
  languages: LanguageId[];
  words: string[];
}

export type SpellingOp =
  | { type: "add"; word: string }
  | { type: "remove"; word: string }
  | { type: "enabled"; value: boolean }
  | { type: "languages"; value: LanguageId[] };

const NAME = "spelling";
export const DEFAULT_SETTINGS: SpellingSettings = { enabled: true, languages: DEFAULT_LANGUAGES, words: [] };

export function applyOps(settings: SpellingSettings, ops: SpellingOp[]): SpellingSettings {
  let { enabled, languages, words } = settings;
  for (const op of ops) {
    if (op.type === "add" && !words.some((w) => w.toLowerCase() === op.word.toLowerCase())) words = [...words, op.word].sort((a, b) => a.localeCompare(b));
    if (op.type === "remove") words = words.filter((w) => w !== op.word);
    if (op.type === "enabled") enabled = op.value;
    if (op.type === "languages") languages = op.value;
  }
  return { enabled, languages, words };
}

function sanitize(value: unknown): SpellingSettings {
  const v = (value ?? {}) as Partial<SpellingSettings>;
  return {
    enabled: typeof v.enabled === "boolean" ? v.enabled : DEFAULT_SETTINGS.enabled,
    languages: Array.isArray(v.languages) ? v.languages.filter(isLanguageId) : DEFAULT_SETTINGS.languages,
    words: Array.isArray(v.words) ? v.words.filter((w): w is string => typeof w === "string") : [],
  };
}

export function useSpellingSettings(dataKey: CryptoKey) {
  const [settings, setSettings] = useState<SpellingSettings | null>(null);
  const server = useRef<{ version: number; settings: SpellingSettings }>({ version: 0, settings: DEFAULT_SETTINGS });
  const ops = useRef<SpellingOp[]>([]);
  const saving = useRef(false);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    const doc = await api.getDocument(NAME);
    const loaded = doc ? sanitize(await decryptDocument(dataKey, NAME, doc.ciphertext)) : DEFAULT_SETTINGS;
    server.current = { version: doc?.version ?? 0, settings: loaded };
    return loaded;
  }, [dataKey]);

  useEffect(() => {
    let live = true;
    load()
      .then((loaded) => live && setSettings(applyOps(loaded, ops.current)))
      // Offline or unreadable: use defaults locally; saving will retry later.
      .catch(() => live && setSettings(applyOps(DEFAULT_SETTINGS, ops.current)));
    return () => {
      live = false;
      clearTimeout(retry.current);
    };
  }, [load]);

  const save = useCallback(async (): Promise<void> => {
    if (saving.current || ops.current.length === 0) return;
    saving.current = true;
    const sending = ops.current.slice();
    try {
      const next = applyOps(server.current.settings, sending);
      const result = await api.saveDocument(NAME, server.current.version, await encryptDocument(dataKey, NAME, next));
      server.current = { version: result.version, settings: next };
      ops.current = ops.current.slice(sending.length);
      saving.current = false;
      if (ops.current.length) void save();
    } catch (error) {
      saving.current = false;
      if (error instanceof ApiError && error.status === 409) {
        // Another device saved: rebase our operations onto its copy and try again.
        const latest = await load().catch(() => null);
        if (latest) {
          setSettings(applyOps(latest, ops.current));
          void save();
          return;
        }
      }
      retry.current = setTimeout(() => void save(), 10_000);
    }
  }, [dataKey, load]);

  const update = useCallback(
    (...newOps: SpellingOp[]) => {
      ops.current.push(...newOps);
      setSettings((current) => applyOps(current ?? DEFAULT_SETTINGS, newOps));
      void save();
    },
    [save],
  );

  return { settings, update };
}
