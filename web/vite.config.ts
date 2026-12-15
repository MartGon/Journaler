/// <reference types="vitest/config" />
import { createRequire } from "node:module";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const require = createRequire(import.meta.url);
/** Hunspell dictionary packages only export a Node loader; alias their folders to import the raw files. */
const dictionary = (pkg: string) => path.dirname(require.resolve(pkg));

export default defineConfig({
  plugins: [react()],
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
  test: { environment: "node" },
});
