// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { createHunspellFromStrings } from "hunspell-wasm";
import { beforeAll, describe, expect, it } from "vitest";
import { SpellEngine, distance, fold } from "./engine";
import { DEFAULT_SETTINGS, applyOps } from "./settings";
import { tokenize } from "./tokenize";

const require = createRequire(import.meta.url);

async function hunspell(pkg: string) {
  const dir = path.dirname(require.resolve(pkg));
  const h = await createHunspellFromStrings(readFileSync(path.join(dir, "index.aff"), "utf8"), readFileSync(path.join(dir, "index.dic"), "utf8"));
  return { spell: (w: string) => h.testSpelling(w), suggest: (w: string) => h.getSpellingSuggestions(w) };
}

describe("tokenize", () => {
  const words = (text: string) => tokenize(text).map((t) => t.word);

  it("finds words in mixed languages, keeping apostrophes and hyphens", () => {
    expect(words("Aujourd'hui, l’école était well-being y mañana.")).toEqual(["Aujourd'hui", "l’école", "était", "well-being", "mañana"]);
  });

  it("skips acronyms, single letters, numbers, URLs, emails and identifiers", () => {
    expect(words("NASA a 3rd go to example.com or me@mail.org with iPhone ok")).toEqual(["go", "to", "or", "with", "ok"]);
  });

  it("reports positions", () => {
    expect(tokenize("Hola mundo")).toEqual([
      { word: "Hola", start: 0, end: 4 },
      { word: "mundo", start: 5, end: 10 },
    ]);
  });
});

describe("distance", () => {
  it("treats accents and case as nearly equal", () => {
    expect(fold("Mañana été")).toBe("Manana ete");
    expect(distance("ecole", "école")).toBeLessThan(1);
    expect(distance("ecole", "école")).toBeLessThan(distance("ecole", "écale"));
    expect(distance("teh", "the")).toBe(1);
  });
});

describe("SpellEngine with real dictionaries", { timeout: 60_000 }, () => {
  let engine: SpellEngine;

  beforeAll(async () => {
    const checkers = await Promise.all(["dictionary-en", "dictionary-en-gb", "dictionary-fr", "dictionary-es"].map(hunspell));
    engine = new SpellEngine(checkers, ["Mireia"]);
  });

  it("accepts words from any of the languages", () => {
    for (const word of ["journal", "colour", "color", "aujourd'hui", "aujourd’hui", "l'école", "journée", "mañana", "escribí", "pensábamos", "qu'il"]) {
      expect(engine.isCorrect(word), word).toBe(true);
    }
  });

  it("flags misspellings", () => {
    for (const word of ["teh", "recieve", "ecole", "pequeno", "journee", "cancion"]) {
      expect(engine.isCorrect(word), word).toBe(false);
    }
  });

  it("uses the personal dictionary, case-insensitively", () => {
    expect(engine.isCorrect("Mireia")).toBe(true);
    expect(engine.isCorrect("MIREIA")).toBe(true);
    expect(engine.isCorrect("Mireiaa")).toBe(false);
    engine.setPersonal([]);
    expect(engine.isCorrect("Mireia")).toBe(false);
  });

  it("accepts hyphenated compounds of real words", () => {
    expect(engine.isCorrect("journal-mañana")).toBe(true);
    expect(engine.isCorrect("journal-xqzt")).toBe(false);
  });

  it("restores accents first, across languages", () => {
    expect(engine.suggest("manana")[0]).toBe("mañana");
    expect(engine.suggest("ecole")[0]).toBe("école");
    expect(engine.suggest("journee")[0]).toBe("journée");
    expect(engine.suggest("cancion")[0]).toBe("canción");
    expect(engine.suggest("pequeno")[0]).toBe("pequeño");
  });

  it("suggests ordinary typo fixes", () => {
    expect(engine.suggest("teh")).toContain("the");
    expect(engine.suggest("recieve")[0]).toBe("receive");
  });
});

describe("spelling settings ops", () => {
  it("replays adds and removes on top of another device's copy", () => {
    const theirs = applyOps(DEFAULT_SETTINGS, [{ type: "add", word: "Bilbo" }]);
    const merged = applyOps(theirs, [
      { type: "add", word: "Mireia" },
      { type: "add", word: "mireia" },
      { type: "remove", word: "Bilbo" },
      { type: "languages", value: ["fr", "es"] },
    ]);
    expect(merged.words).toEqual(["Mireia"]);
    expect(merged.languages).toEqual(["fr", "es"]);
    expect(merged.enabled).toBe(true);
  });
});
