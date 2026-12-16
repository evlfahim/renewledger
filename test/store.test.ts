/**
 * Shared contract tests for both `LedgerStore` adapters.
 *
 * Each adapter is exercised through the same suite: round-trips, migration of
 * v1 records, validation errors, delete/clear/count, and re-open persistence.
 */

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Subscription } from "../src/core/index.js";
import {
  DexieLedgerStore,
  JsonFileLedgerStore,
  LedgerDatabase,
  LedgerStoreError,
  type LedgerStore,
} from "../src/store/index.js";

function makeSub(id: string, overrides: Partial<Subscription> = {}): Subscription {
  return {
    id,
    name: `Sub ${id}`,
    price: 9.99,
    currency: "USD",
    cycle: "monthly",
    nextRenewal: "2026-12-31",
    cancelPath: ["Open the account page", "Click Cancel"],
    cancelMethod: "self-serve",
    status: "active",
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

/**
 * Run the full contract suite against a factory.
 * `seedRaw` writes a raw (possibly v1) record straight into storage.
 */
function contractTests(
  label: string,
  make: () => Promise<{ store: LedgerStore; cleanup: () => Promise<void>; seedRaw: (id: string, rec: unknown) => Promise<void> }>,
): void {
  describe(label, () => {
    let ctx: Awaited<ReturnType<typeof make>>;

    beforeEach(async () => {
      ctx = await make();
    });

    afterEach(async () => {
      await ctx.cleanup();
    });

    it("starts empty and reports zero count", async () => {
      expect(await ctx.store.list()).toEqual([]);
      expect(await ctx.store.count()).toBe(0);
    });

    it("round-trips a subscription through put/get/list", async () => {
      const sub = makeSub("netflix");
      await ctx.store.put(sub);

      expect(await ctx.store.get("netflix")).toEqual(sub);
      expect(await ctx.store.list()).toEqual([sub]);
      expect(await ctx.store.count()).toBe(1);
    });

    it("lists sorted by id", async () => {
      for (const id of ["zebra", "acme", "mango"]) {
        await ctx.store.put(makeSub(id));
      }
      const ids = (await ctx.store.list()).map((s) => s.id);
      expect(ids).toEqual(["acme", "mango", "zebra"]);
    });

    it("replaces on duplicate id", async () => {
      await ctx.store.put(makeSub("x", { price: 1 }));
      await ctx.store.put(makeSub("x", { price: 2 }));
      const got = await ctx.store.get("x");
      expect(got?.price).toBe(2);
      expect(await ctx.store.count()).toBe(1);
    });

    it("does not mutate the caller's object", async () => {
      const sub = makeSub("im");
      await ctx.store.put(sub);
      const got = await ctx.store.get("im");
      expect(got).not.toBe(sub);
      expect(got).toEqual(sub);
    });

    it("returns undefined for a missing id", async () => {
      expect(await ctx.store.get("nope")).toBeUndefined();
    });

    it("migrates a version-1 record on read", async () => {
      await ctx.seedRaw("old", {
        version: 1,
        sub: {
          id: "old",
          name: "Old Sub",
          price: 5,
          currency: "EUR",
          cycle: "yearly",
          nextRenewal: "2027-01-01",
          cancelPath: ["Email support"],
          cancelMethod: "email",
          status: "active",
          createdAt: 1,
        },
      });
      const got = await ctx.store.get("old");
      expect(got).toBeDefined();
      // v1 -> v2 fills the flags from the email-method defaults.
      expect(got?.proratedRefund).toBe(true);
      expect(got?.keepBenefitUntil).toBe(true);
    });

    it("rejects a record newer than this build", async () => {
      await ctx.seedRaw("future", {
        version: 99,
        sub: makeSub("future") as unknown as Record<string, unknown>,
      });
      await expect(ctx.store.get("future")).rejects.toThrow(LedgerStoreError);
    });

    it("rejects an invalid payload on put", async () => {
      const bad = makeSub("bad", { price: -1 });
      await expect(ctx.store.put(bad)).rejects.toThrow(/price/);
    });

    it("deletes and reports whether a record existed", async () => {
      await ctx.store.put(makeSub("gone"));
      expect(await ctx.store.remove("gone")).toBe(true);
      expect(await ctx.store.remove("gone")).toBe(false);
      expect(await ctx.store.count()).toBe(0);
    });

    it("clears everything", async () => {
      await ctx.store.put(makeSub("a"));
      await ctx.store.put(makeSub("b"));
      await ctx.store.clear();
      expect(await ctx.store.list()).toEqual([]);
      expect(await ctx.store.count()).toBe(0);
    });
  });
}

// ---------------------------------------------------------------------------
// JSON-file adapter: temp dir, real file on disk.
// ---------------------------------------------------------------------------

contractTests("JsonFileLedgerStore", async () => {
  const dir = await mkdtemp(join(tmpdir(), "renewledger-json-"));
  const path = join(dir, "ledger.json");
  const store = new JsonFileLedgerStore({ path });
  await store.open();

  const seedRaw = async (id: string, rec: unknown): Promise<void> => {
    const raw = JSON.parse(await readFile(path, "utf8")) as {
      subs: Record<string, unknown>;
    };
    raw.subs[id] = rec;
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path, JSON.stringify(raw), "utf8");
    // Re-open so the adapter re-reads the seeded file.
    await store.close();
    await store.open();
  };

  return {
    store,
    seedRaw,
    cleanup: async () => {
      await store.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
});

describe("JsonFileLedgerStore file details", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "renewledger-file-"));
    path = join(dir, "nested", "ledger.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("creates parent directories and writes valid JSON", async () => {
    const store = new JsonFileLedgerStore({ path });
    await store.open();
    await store.put(makeSub("disk"));
    await store.close();

    const raw = JSON.parse(await readFile(path, "utf8")) as {
      version: number;
      subs: Record<string, { version: number; sub: { id: string } }>;
    };
    expect(raw.version).toBe(2);
    expect(raw.subs["disk"]?.version).toBe(2);
    expect(raw.subs["disk"]?.sub["id"]).toBe("disk");
  });

  it("persists across close and re-open", async () => {
    const a = new JsonFileLedgerStore({ path });
    await a.open();
    await a.put(makeSub("keep"));
    await a.close();

    const b = new JsonFileLedgerStore({ path });
    await b.open();
    expect(await b.get("keep")).toEqual(makeSub("keep"));
    await b.close();
  });

  it("throws when used before open", async () => {
    const store = new JsonFileLedgerStore({ path });
    await expect(store.list()).rejects.toThrow(/not open/);
  });

  it("rejects a corrupt (non-JSON) file", async () => {
    const { writeFile, mkdir } = await import("node:fs/promises");
    await mkdir(join(dir, "nested"), { recursive: true });
    await writeFile(path, "{ not json", "utf8");
    const store = new JsonFileLedgerStore({ path });
    await expect(store.open()).rejects.toThrow(/not valid JSON/);
  });

  it("rejects a file with a newer envelope version", async () => {
    const { writeFile, mkdir } = await import("node:fs/promises");
    await mkdir(join(dir, "nested"), { recursive: true });
    await writeFile(
      path,
      JSON.stringify({ version: 7, subs: {} }),
      "utf8",
    );
    const store = new JsonFileLedgerStore({ path });
    await expect(store.open()).rejects.toThrow(/newer than this build/);
  });
});

// ---------------------------------------------------------------------------
// Dexie adapter: fake-indexeddb, unique DB name per test.
// ---------------------------------------------------------------------------

let dbCounter = 0;

contractTests("DexieLedgerStore", async () => {
  const dbName = `renewledger-test-${dbCounter++}`;
  const store = new DexieLedgerStore({ dbName });
  await store.open();

  const seedRaw = async (id: string, rec: unknown): Promise<void> => {
    const db = new LedgerDatabase(dbName);
    await db.open();
    await db.subs.put({ id, rec: rec as never });
    await db.close();
  };

  return {
    store,
    seedRaw,
    cleanup: async () => {
      await store.close();
      const db = new LedgerDatabase(dbName);
      await db.open();
      await db.subs.clear();
      await db.close();
      db.delete();
    },
  };
});

describe("DexieLedgerStore details", () => {
  it("persists across close and re-open", async () => {
    const dbName = `renewledger-reopen-${dbCounter++}`;
    const a = new DexieLedgerStore({ dbName });
    await a.open();
    await a.put(makeSub("keep"));
    await a.close();

    const b = new DexieLedgerStore({ dbName });
    await b.open();
    expect(await b.get("keep")).toEqual(makeSub("keep"));
    await b.close();
    new LedgerDatabase(dbName).delete();
  });

  it("accepts an injected database instance", async () => {
    const db = new LedgerDatabase(`renewledger-injected-${dbCounter++}`);
    const store = new DexieLedgerStore({ db });
    await store.open();
    await store.put(makeSub("inj"));
    expect(await store.get("inj")).toEqual(makeSub("inj"));
    await store.close(); // not owned: must not throw
    await db.close();
    db.delete();
  });
});