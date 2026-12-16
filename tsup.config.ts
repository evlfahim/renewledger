import { defineConfig } from "tsup";

// Bundles the DOM-free core as ESM. The UI, CLI and extension all consume this.
export default defineConfig({
  entry: ["src/core/index.ts"],
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
  target: "es2022",
  outDir: "dist/core",
});