/** Spell-check languages. Each dictionary is a separate lazily-loaded chunk (~0.5–1.4 MB, cached). */

export const LANGUAGES = [
  { id: "en-US", label: "English (US)" },
  { id: "en-GB", label: "English (UK)" },
  { id: "fr", label: "Français" },
  { id: "es", label: "Español" },
] as const;

export type LanguageId = (typeof LANGUAGES)[number]["id"];

export const DEFAULT_LANGUAGES: LanguageId[] = ["en-US", "en-GB", "fr", "es"];

export const isLanguageId = (value: unknown): value is LanguageId => LANGUAGES.some((l) => l.id === value);

type Raw = Promise<{ default: string }>;

const loaders: Record<LanguageId, () => [Raw, Raw]> = {
  "en-US": () => [import("@dict/en-US/index.aff?raw"), import("@dict/en-US/index.dic?raw")],
  "en-GB": () => [import("@dict/en-GB/index.aff?raw"), import("@dict/en-GB/index.dic?raw")],
  fr: () => [import("@dict/fr/index.aff?raw"), import("@dict/fr/index.dic?raw")],
  es: () => [import("@dict/es/index.aff?raw"), import("@dict/es/index.dic?raw")],
};

export async function loadDictionary(id: LanguageId): Promise<{ aff: string; dic: string }> {
  const [aff, dic] = await Promise.all(loaders[id]());
  return { aff: aff.default, dic: dic.default };
}
