import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Step 9: enforce the core/UI boundary.
 *
 * Bundles `src/core` with tsup into a temp dir and asserts the ESM output:
 * - the bundle exists, is ESM (export syntax, no require), and has types;
 * - the bundle contains no DOM/browser globals;
 * - the bundle imports nothing from the UI or store layers;
 * - the bundle actually loads in plain Node and its pure functions work.
 */

const ROOT = join(import.meta.dirname, "..");
const ENTRY = join(ROOT, "dist", "core", "index.js");

/** Browser globals that must never appear in the DOM-free core bundle. */
const BROWSER_GLOBALS = [
  "document",
  "window",
  "navigator",
  "localStorage",
  "sessionStorage",
  "XMLHttpRequest",
  "alert(",
  "prompt(",
];

let tempDir: string;
let bundle: string;
let dts: string;

beforeAll(async () => {
  // Build into a temp dir so the test proves tsup works from scratch and
  // leaves no state behind beyond the checked-in dist/ (gitignored).
  tempDir = await mkdtemp(join(tmpdir(), "renewledger-core-"));
  execFileSync(
    "npx",
    [
      "tsup",
      "src/core/index.ts",
      "--format", "esm",
      "--dts",
      "--target", "es2022",
      "--out-dir", tempDir,
      "--silent",
    ],
    { cwd: ROOT, stdio: "pipe" },
  );
  bundle = await readFile(join(tempDir, "index.js"), "utf8");
  dts = await readFile(join(tempDir, "index.d.ts"), "utf8");
}, 120_000);

afterAll(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

describe("tsup core bundle", () => {
  it("emits an ESM module with export syntax and no require()", () => {
    expect(bundle).toMatch(/export\s*\{/);
    expect(bundle).not.toMatch(/\brequire\(/);
    expect(bundle).not.toMatch(/module\.exports/);
  });

  it("emits type declarations alongside the bundle", () => {
    expect(dts).toMatch(/export\s*\{/);
    expect(dts).toMatch(/Subscription/);
  });

  it("contains no DOM or browser globals", () => {
    for (const globalName of BROWSER_GLOBALS) {
      expect(bundle, `bundle should not reference ${globalName}`).not.toContain(globalName);
    }
  });

  it("imports nothing from the UI or store layers", () => {
    expect(bundle).not.toContain("src/ui");
    expect(bundle).not.toContain("src/store");
    // tsup inlines relative imports; assert no stray import specifiers at all
    // beyond node builtins (there should be none in a pure core).
    for (const match of bundle.matchAll(/from\s+["']([^"']+)["']/g)) {
      expect(match[1]).not.toMatch(/^\.|^src\//);
    }
  });

  it("loads in plain Node and its pure functions work", async () => {
    const core = await import(pathToFileURL(ENTRY).href);

    // Schema validation
    const sub = core.validateSubscription({
      id: "sub-1",
      name: "Netflix",
      price: 15.49,
      currency: "USD",
      cycle: "monthly",
      nextRenewal: "2026-01-15",
      cancelPath: ["Account", "Cancel Plan"],
      cancelUrl: "https://netflix.com/cancel",
      cancelMethod: "self-serve",
      status: "active",
      createdAt: Date.UTC(2026, 0, 1),
    });
    expect(sub.ok).toBe(true);

    // Date math with an injected clock
    const clock = { now: () => Date.UTC(2026, 0, 10) };
    expect(core.daysUntil(clock, Date.UTC(2026, 0, 15))).toBe(5);

    // Cancel-action generator
    const nudge = core.buildNudgeText(sub.value);
    expect(nudge).toContain("Netflix");
    expect(core.buildCancelMailto(sub.value, "support@netflix.com")).toMatch(/^mailto:/);
  });

  it("the checked-in dist/core build (npm run build:core) matches the temp build", async () => {
    // Guards against dist/core going stale relative to src/core.
    const checkedIn = await readFile(ENTRY, "utf8");
    expect(checkedIn).toBe(bundle);
  });
});