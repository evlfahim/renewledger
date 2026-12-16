import { defineConfig } from "tsup";

// Bundles the renewctl CLI as ESM with a bin entry. The CLI consumes the
// DOM-free core and the JSON-file store adapter; everything is inlined.
export default defineConfig({
  entry: ["src/cli/main.ts"],
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
  target: "es2022",
  outDir: "dist/cli",
});