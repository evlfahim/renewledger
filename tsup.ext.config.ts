import { defineConfig } from "tsup";

// Bundles the MV3 extension: the popup entry (Preact UI over the DOM-free
// core) and the background service worker. Static assets (manifest.json,
// popup.html, popup.css) are copied into dist/ext by scripts/build-ext.mjs.
export default defineConfig({
  entry: {
    main: "src/ext/main.ts",
    background: "src/ext/background.ts",
  },
  format: ["esm"],
  clean: false,
  sourcemap: true,
  target: "es2022",
  outDir: "dist/ext",
});