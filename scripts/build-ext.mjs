/**
 * Assemble the loadable MV3 extension in `dist/ext`:
 *
 * 1. tsup bundles `src/ext/main.ts` (popup) and `src/ext/background.ts`
 *    (service worker) as ESM — run separately via `tsup --config tsup.ext.config.ts`;
 * 2. this script copies the static assets (manifest.json, popup.html,
 *    popup.css) into `dist/ext` and rewrites the popup HTML so its module
 *    script points at the bundled `main.js`.
 *
 * Run via `npm run build:ext`.
 */

import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "src", "ext");
const OUT = join(ROOT, "dist", "ext");

const STATIC_ASSETS = ["manifest.json", "popup.html", "popup.css"];

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });

  for (const asset of STATIC_ASSETS) {
    const from = join(SRC, asset);
    const to = join(OUT, asset);
    if (asset.endsWith(".html")) {
      // Rewrite the popup HTML: point the module script at the tsup bundle
      // (`main.js`) instead of the TypeScript source.
      const html = await readFile(from, "utf8");
      const rewritten = html.replace(
        /<script type="module" src="[^"]*"><\/script>/,
        '<script type="module" src="main.js"></script>',
      );
      await writeFile(to, rewritten, "utf8");
    } else {
      await copyFile(from, to);
    }
  }

  // Sanity: the tsup bundles must exist before we call the extension loadable.
  for (const bundle of ["main.js", "background.js"]) {
    try {
      await readFile(join(OUT, bundle), "utf8");
    } catch {
      throw new Error(
        `build:ext: dist/ext/${bundle} is missing — run tsup first ` +
          `(npm run build:ext does both)`,
      );
    }
  }

  // Validate the manifest is parseable JSON with the MV3 shape.
  const manifest = JSON.parse(
    await readFile(join(OUT, "manifest.json"), "utf8"),
  ) as Record<string, unknown>;
  if (manifest["manifest_version"] !== 3) {
    throw new Error("build:ext: manifest.json is not manifest_version 3");
  }

  console.log(`build:ext: dist/ext is ready (load it unpacked from ${OUT})`);
}

await main();