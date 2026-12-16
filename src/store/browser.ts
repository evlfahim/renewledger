/**
 * The browser-safe persistence surface: everything the UI and the extension
 * need from `src/store` without dragging in the Node JSON-file adapter (and
 * its `node:fs/promises` imports) into a browser bundle.
 *
 * `JsonFileLedgerStore` lives in `./store.js` and stays Node-only; import it
 * directly from there in CLI code.
 */

export {
  hydrateRecord,
  LedgerStoreError,
  toStored,
  type LedgerFile,
  type LedgerStore,
} from "./store.js";
export { DexieLedgerStore, LedgerDatabase } from "./dexie.js";