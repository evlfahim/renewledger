/**
 * Persistence adapters for RenewLedger, behind one `LedgerStore` interface.
 *
 * - `JsonFileLedgerStore` — Node, JSON file on disk (CLI, scripts).
 * - `DexieLedgerStore` — browser/extension, IndexedDB via Dexie.
 */

export * from "./store.js";
export * from "./dexie.js";