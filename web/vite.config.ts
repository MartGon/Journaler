/// <reference types="vitest/config" />
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const require = createRequire(import.meta.url);
/** Hunspell dictionary packages only export a Node loader; alias their folders to import the raw files. */
const dictionary = (pkg: string) => path.dirname(require.resolve(pkg));

/**
 * Emits /sw.js with the list of files to precache. Everything in the build is
 * precached except font subsets for scripts the journal is unlikely to use (those are
 * cached when first needed).
 */
function serviceWorker(): Plugin {
  return {
    name: "journaler-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const skip = /-(cyrillic|cyrillic-ext|greek|greek-ext|vietnamese)-.*\.woff2$/;
      const files = Object.keys(bundle)
        .filter((file) => !skip.test(file) && !file.endsWith(".map"))
        .map((file) => `/${file}`)
        .sort();
      const publicFiles = ["/index.html", "/icon.svg", "/icon-192.png", "/apple-touch-icon.png", "/manifest.webmanifest"];
      const precache = [...files, ...publicFiles];
      // Public files keep their name when they change (a new icon, say), so their contents count too.
      const hash = createHash("sha256").update(precache.join("\n"));
      for (const file of publicFiles) {
        const folder = file === "/index.html" ? "." : "public";
        hash.update(readFileSync(path.join(import.meta.dirname, folder, file)));
      }
      const build = hash.digest("hex").slice(0, 12);
      const source = readFileSync(path.resolve(import.meta.dirname, "sw/service-worker.js"), "utf8")
        .replace('"__BUILD__"', JSON.stringify(build))
        .replace("self.__PRECACHE__", JSON.stringify(precache));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  resolve: {
    alias: {
      "@dict/en-US": dictionary("dictionary-en"),
      "@dict/en-GB": dictionary("dictionary-en-gb"),
      "@dict/fr": dictionary("dictionary-fr"),
      "@dict/es": dictionary("dictionary-es"),
    },
  },
  // Pre-bundling would break hunspell-wasm's `new URL("hunspell.wasm", import.meta.url)`.
  optimizeDeps: { exclude: ["hunspell-wasm"] },
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8787" },
  },
  worker: { format: "es" },
  // Spell-check dictionaries are deliberately large, lazily-loaded chunks.
  build: { chunkSizeWarningLimit: 1500 },
  test: { environment: "node", include: ["src/**/*.test.ts", "sw/**/*.test.ts"] },
});
