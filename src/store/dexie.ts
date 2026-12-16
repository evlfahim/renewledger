/**
 * The Dexie/IndexedDB adapter: `LedgerStore` over IndexedDB.
 *
 * Imports Dexie (which touches IndexedDB) but no DOM directly, so it lives
 * outside `src/core` — the core bundle stays DOM-free while the browser UI
 * and the MV3 extension consume this adapter.
 *
 * Records are stored as `{ version, sub }` envelopes and migrated + validated
 * on read via `hydrateRecord`, so a v1 ledger opens cleanly in a v2 build.
 */

import Dexie, { type Table } from "dexie";

import type { Subscription } from "../core/index.js";
import {
  hydrateRecord,
  LedgerStoreError,
  toStored,
  type LedgerStore,
} from "./store.js";
import type { PendingDraft } from "../ext/drafts.js";
import type { StoredSubscription } from "../core/index.js";

/** A raw row as it sits in IndexedDB. */
interface Row {
  id: string;
  rec: StoredSubscription;
}

/**
 * The Dexie database. Version 1 of the *database* (not the schema version):
 * the record envelope carries its own schema version, so record-shape
 * migrations run through `migrateRecord` rather than Dexie upgrades.
 *
 * The `drafts` table (added in database version 2) holds the extension's
 * pending capture drafts: subscriptions in waiting, captured from a billing
 * page or an email, awaiting confirmation.
 */
export class LedgerDatabase extends Dexie {
  subs!: Table<Row, string>;
  drafts!: Table<PendingDraft, string>;

  constructor(name = "renewledger") {
    super(name);
    this.version(1).stores({ subs: "id" });
    this.version(2).stores({ drafts: "id" });
  }
}

/** Options for `DexieLedgerStore`. */
export interface DexieLedgerStoreOptions {
  /** IndexedDB database name; defaults to "renewledger". */
  dbName?: string;
  /**
   * Pre-built database instance. When supplied it is used as-is (handy for
   * tests that want to inspect or reset the same DB).
   */
  db?: LedgerDatabase;
}

/** A `LedgerStore` backed by Dexie/IndexedDB. */
export class DexieLedgerStore implements LedgerStore {
  #db: LedgerDatabase;
  #owned: boolean;

  constructor(opts: DexieLedgerStoreOptions = {}) {
    this.#db = opts.db ?? new LedgerDatabase(opts.dbName);
    this.#owned = opts.db === undefined;
  }

  async open(): Promise<void> {
    await this.#db.open();
  }

  async close(): Promise<void> {
    if (this.#owned) await this.#db.close();
  }

  async list(): Promise<Subscription[]> {
    const rows = await this.#db.subs.toArray();
    return rows
      .map((row) => hydrateRecord(row.rec))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<Subscription | undefined> {
    const row = await this.#db.subs.get(id);
    return row === undefined ? undefined : hydrateRecord(row.rec);
  }

  async put(sub: Subscription): Promise<void> {
    const rec = toStored(sub);
    // Validate before writing so bad payloads never reach IndexedDB.
    const hydrated = hydrateRecord(rec);
    if (hydrated.id !== sub.id) {
      throw new LedgerStoreError(
        `subscription ${sub.id}: id changed during validation`,
      );
    }
    await this.#db.subs.put({ id: sub.id, rec });
  }

  async remove(id: string): Promise<boolean> {
    // Dexie's `delete` returns undefined under fake-indexeddb, so check
    // existence first for a reliable boolean verdict.
    const existing = await this.#db.subs.get(id);
    if (existing === undefined) return false;
    await this.#db.subs.delete(id);
    return true;
  }

  async clear(): Promise<void> {
    await this.#db.subs.clear();
  }

  async count(): Promise<number> {
    return this.#db.subs.count();
  }

  // --- pending capture drafts (extension) ---------------------------------

  /** All pending capture drafts, sorted by id. */
  async listDrafts(): Promise<PendingDraft[]> {
    const drafts = await this.#db.drafts.toArray();
    return drafts.sort((a, b) => a.id.localeCompare(b.id));
  }

  /** One pending draft by id, or `undefined` when absent. */
  async getDraft(id: string): Promise<PendingDraft | undefined> {
    return this.#db.drafts.get(id);
  }

  /** Insert or replace a pending draft. */
  async putDraft(draft: PendingDraft): Promise<void> {
    await this.#db.drafts.put(draft);
  }

  /** Delete a pending draft by id. Resolves `true` when one was removed. */
  async removeDraft(id: string): Promise<boolean> {
    const existing = await this.#db.drafts.get(id);
    if (existing === undefined) return false;
    await this.#db.drafts.delete(id);
    return true;
  }

  /** Remove every pending draft. */
  async clearDrafts(): Promise<void> {
    await this.#db.drafts.clear();
  }
}