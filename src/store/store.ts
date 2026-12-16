/**
 * The `LedgerStore` interface: one contract, two adapters.
 *
 * - `DexieLedgerStore` — IndexedDB via Dexie, for the browser UI and the
 *   MV3 extension.
 * - `JsonFileLedgerStore` — a JSON file on disk, for the `renewctl` CLI and
 *   any Node consumer.
 *
 * Both adapters store `StoredSubscription` records (a schema version plus the
 * raw payload) and run them through `migrateRecord` + `validateSubscription`
 * on read, so the ledger survives upgrades and a corrupt record surfaces as
 * an error instead of a silent mangle.
 *
 * This module is DOM-free: it imports only from `../core` and Node's
 * `node:fs/promises`, so the core bundle boundary stays intact.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import {
  migrateRecord,
  validateSubscription,
  type StoredSubscription,
  type Subscription,
} from "../core/index.js";

/** Thrown when a stored record cannot be migrated or validated. */
export class LedgerStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerStoreError";
  }
}

/**
 * The persistence contract. Implementations must:
 *
 * - keep records exactly as written (no lossy round-trips),
 * - migrate + validate on read, throwing `LedgerStoreError` on bad records,
 * - be safe to call concurrently (adapters serialize their own writes).
 */
export interface LedgerStore {
  /** Open/initialize the store (create tables, read the file, migrate). */
  open(): Promise<void>;
  /** Close the store; further calls are no-ops. */
  close(): Promise<void>;
  /** All subscriptions, migrated and validated, sorted by id. */
  list(): Promise<Subscription[]>;
  /** One subscription by id, or `undefined` when absent. */
  get(id: string): Promise<Subscription | undefined>;
  /** Insert or replace a subscription. Rejects invalid payloads. */
  put(sub: Subscription): Promise<void>;
  /** Delete by id. Resolves `true` when a record was removed. */
  remove(id: string): Promise<boolean>;
  /** Remove every subscription. */
  clear(): Promise<void>;
  /** Count of stored subscriptions. */
  count(): Promise<number>;
}

/**
 * Migrate + validate a raw stored record into a `Subscription`.
 * Shared by both adapters so error messages stay identical.
 */
export function hydrateRecord(rec: StoredSubscription): Subscription {
  let migrated: Record<string, unknown>;
  try {
    migrated = migrateRecord(rec);
  } catch (err) {
    const id = typeof rec.sub?.["id"] === "string" ? rec.sub["id"] : "?";
    throw new LedgerStoreError(
      `subscription ${id}: ${(err as Error).message}`,
    );
  }
  const result = validateSubscription(migrated);
  if (!result.ok || result.value === undefined) {
    const id = typeof migrated["id"] === "string" ? migrated["id"] : "?";
    throw new LedgerStoreError(
      `subscription ${id}: ${result.errors.join("; ")}`,
    );
  }
  return result.value;
}

/** Wrap a raw record for storage at the current schema version. */
export function toStored(sub: Subscription): StoredSubscription {
  return { version: 3, sub: { ...sub } };
}

// ---------------------------------------------------------------------------
// JSON-file adapter (Node)
// ---------------------------------------------------------------------------

/** The on-disk shape of the ledger file. */
export interface LedgerFile {
  /** Schema version of the file envelope. */
  version: number;
  /** Stored records, keyed by subscription id. */
  subs: Record<string, StoredSubscription>;
}

/** Options for `JsonFileLedgerStore`. */
export interface JsonFileLedgerStoreOptions {
  /** Path to the JSON file. Parent directories are created on open. */
  path: string;
}

/**
 * A `LedgerStore` backed by a single JSON file on disk.
 *
 * Writes are serialized through an internal promise chain so concurrent
 * `put`/`remove` calls cannot interleave a read-modify-write. The file is
 * rewritten atomically-ish: write to `<path>.tmp`, then rename over the
 * target, so a crash mid-write never leaves a truncated ledger.
 */
export class JsonFileLedgerStore implements LedgerStore {
  readonly #path: string;
  #file: LedgerFile | null = null;
  #writeChain: Promise<void> = Promise.resolve();

  constructor(opts: JsonFileLedgerStoreOptions) {
    this.#path = opts.path;
  }

  async open(): Promise<void> {
    if (this.#file !== null) return;
    let raw: string;
    try {
      raw = await readFile(this.#path, "utf8");
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") throw err;
      raw = "";
    }
    if (raw.trim() === "") {
      this.#file = { version: 3, subs: {} };
      await this.#persist();
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new LedgerStoreError(`ledger file ${this.#path} is not valid JSON`);
    }
    if (parsed === null || typeof parsed !== "object") {
      throw new LedgerStoreError(`ledger file ${this.#path} is not an object`);
    }
    const env = parsed as Partial<LedgerFile>;
    if (typeof env["version"] !== "number" || env["subs"] === undefined) {
      throw new LedgerStoreError(
        `ledger file ${this.#path} is missing version or subs`,
      );
    }
    if (env["version"] > 3) {
      throw new LedgerStoreError(
        `ledger file has version ${env["version"]}, newer than this build (3)`,
      );
    }
    this.#file = { version: 3, subs: { ...env["subs"] } };
  }

  async close(): Promise<void> {
    await this.#writeChain;
    this.#file = null;
  }

  async list(): Promise<Subscription[]> {
    const subs = this.#requireFile().subs;
    return Object.keys(subs)
      .sort()
      .map((id) => hydrateRecord(subs[id]!))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<Subscription | undefined> {
    const rec = this.#requireFile().subs[id];
    return rec === undefined ? undefined : hydrateRecord(rec);
  }

  async put(sub: Subscription): Promise<void> {
    const check = validateSubscription(sub);
    if (!check.ok) {
      throw new LedgerStoreError(
        `subscription ${sub.id}: ${check.errors.join("; ")}`,
      );
    }
    const file = this.#requireFile();
    file.subs[sub.id] = toStored(sub);
    await this.#persist();
  }

  async remove(id: string): Promise<boolean> {
    const file = this.#requireFile();
    if (!(id in file.subs)) return false;
    delete file.subs[id];
    await this.#persist();
    return true;
  }

  async clear(): Promise<void> {
    const file = this.#requireFile();
    file.subs = {};
    await this.#persist();
  }

  async count(): Promise<number> {
    return Object.keys(this.#requireFile().subs).length;
  }

  #requireFile(): LedgerFile {
    if (this.#file === null) {
      throw new LedgerStoreError("store is not open; call open() first");
    }
    return this.#file;
  }

  /** Serialize a write: read-modify-write cannot interleave. */
  #persist(): Promise<void> {
    const next = this.#writeChain.then(() => this.#write());
    this.#writeChain = next.catch(() => {});
    return next;
  }

  async #write(): Promise<void> {
    const file = this.#requireFile();
    await mkdir(dirname(this.#path), { recursive: true });
    const tmp = `${this.#path}.tmp`;
    await writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`, "utf8");
    const { rename } = await import("node:fs/promises");
    await rename(tmp, this.#path);
  }
}