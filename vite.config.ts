import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

// The browser UI build. `npm run dev` serves it; `npm run build:ui` emits dist/ui.
export default defineConfig({
  plugins: [preact()],
  resolve: {
    // The UI only imports the browser-safe store surface (`src/store/browser.ts`),
    // but `store.ts` still carries the Node JSON-file adapter's `node:fs`
    // imports. Stub them so rollup never tries to bundle them for the browser.
    alias: {
      "node:fs/promises": "data:text/javascript,export const mkdir=()=>{},readFile=()=>{},writeFile=()=>{};",
      "node:path": "data:text/javascript,export const dirname=()=>'';",
    },
  },
  build: {
    outDir: "dist/ui",
  },
});