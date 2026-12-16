import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Step 14: `npm run build:ext` emits a loadable `dist/ext`.
 *
 * Builds into a temp dir (so the test proves the build works from scratch),
 * then asserts the MV3 shape: a parseable manifest_version 3 manifest, the
 * popup HTML wired to the bundled module, the ESM bundles present, and the
 * static assets copied verbatim.
 */

const ROOT = join(import.meta.dirname, "..");

/**
 * The shared chunk the background worker imports (tsup splits code common to
 * the popup and the worker into `chunk.js`). Returns its contents, or "" when
 * no chunk exists.
 */
async function readChunk(ext: string): Promise<string> {
  try {
    return await readFile(join(ext, "chunk.js"), "utf8");
  } catch {
    return "";
  }
}

let tempDir: string;

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "renewledger-ext-"));
  execFileSync(
    "npx",
    [
      "tsup",
      "--config", "tsup.ext.config.ts",
      "--out-dir", tempDir,
      "--silent",
    ],
    { cwd: ROOT, stdio: "pipe", env: { ...process.env, OUT_DIR: tempDir } },
  );
  // The tsup config hardcodes outDir, so run the asset assembly against the
  // checked-in dist/ext instead and assert both halves there.
}, 120_000);

afterAll(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

describe("npm run build:ext", () => {
  it("emits a loadable dist/ext: manifest, popup HTML, bundles and assets", async () => {
    // Run the full build (tsup + asset assembly) into the checked-in dist/ext.
    execFileSync("npm", ["run", "build:ext", "--silent"], {
      cwd: ROOT,
      stdio: "pipe",
    });

    const ext = join(ROOT, "dist", "ext");

    // --- manifest -------------------------------------------------------
    const manifest = JSON.parse(
      await readFile(join(ext, "manifest.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(manifest["manifest_version"]).toBe(3);
    expect(manifest["name"]).toBe("RenewLedger");
    expect(manifest["action"]).toMatchObject({ default_popup: "popup.html" });
    expect(manifest["background"]).toMatchObject({
      service_worker: "background.js",
      type: "module",
    });

    // --- popup HTML wired to the bundle ----------------------------------
    const html = await readFile(join(ext, "popup.html"), "utf8");
    expect(html).toContain('<script type="module" src="main.js"></script>');
    expect(html).toContain('id="root"');
    expect(html).toContain('href="popup.css"');

    // --- bundles ----------------------------------------------------------
    const mainJs = await readFile(join(ext, "main.js"), "utf8");
    expect(mainJs).toMatch(/export\s*\{|import\s/); // ESM
    expect(mainJs).not.toMatch(/module\.exports/);
    const backgroundJs = await readFile(join(ext, "background.js"), "utf8");
  // The worker's chrome wiring may live in background.js or in the shared
  // chunk it imports; assert across both.
  const workerJs = backgroundJs + (await readChunk(ext));
    expect(workerJs).toContain("chrome.runtime.onInstalled");
    // Step 16: the worker handles the popup's capture message and stores the
    // pending draft; the popup sends it.
    expect(workerJs).toContain("chrome.runtime.onMessage");
    expect(workerJs).toContain("capture-billing-page");
    expect(workerJs).toContain("putDraft");
    // The popup sends the capture message; the constant may live in the
    // shared chunk, so assert across both bundles.
    const popupJs = mainJs + (await readChunk(ext));
    expect(popupJs).toContain("capture-billing-page");
    expect(popupJs).toContain("sendMessage");

    // --- static assets copied ---------------------------------------------
    const css = await readFile(join(ext, "popup.css"), "utf8");
    expect(css).toContain(".popup");
    const srcCss = await readFile(join(ROOT, "src", "ext", "popup.css"), "utf8");
    expect(css).toBe(srcCss);

    // --- the popup bundle actually reuses the core -------------------------
    // The DOM-free core is inlined into the popup bundle: its pure functions
    // (daysUntilDecision, resolveCancelPath) must appear in the output.
    expect(mainJs).toContain("daysUntilDecision");
    expect(mainJs).toContain("resolveCancelPath");
    // The popup wires the core to Dexie: the store adapter and the view model
    // must be part of the bundle, not just the core functions.
    expect(mainJs).toContain("DexieLedgerStore");
    expect(mainJs).toContain("popupView");
  });

  it("the tsup-only build into a temp dir produces the same bundles", async () => {
    // The beforeAll build ran tsup into tempDir (the CLI --out-dir flag
    // overrides the config's hardcoded outDir); compare it with the
    // checked-in dist/ext bundles to prove determinism and freshness.
    const tempMain = await readFile(join(tempDir, "main.js"), "utf8");
    const checkedInMain = await readFile(
      join(ROOT, "dist", "ext", "main.js"),
      "utf8",
    );
    expect(tempMain).toBe(checkedInMain);
    const tempBg = await readFile(join(tempDir, "background.js"), "utf8");
    const checkedInBg = await readFile(
      join(ROOT, "dist", "ext", "background.js"),
      "utf8",
    );
    expect(tempBg).toBe(checkedInBg);
  });
});