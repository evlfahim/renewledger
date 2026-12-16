import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

// The browser UI build. `npm run dev` serves it; `npm run build:ui` emits dist/ui.
export default defineConfig({
  plugins: [preact()],
  build: {
    outDir: "dist/ui",
  },
});