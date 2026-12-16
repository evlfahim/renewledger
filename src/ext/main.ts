/**
 * The MV3 extension entry point: mounts the popup into `#root`.
 *
 * The background service worker lives in `./background.ts` and is bundled
 * separately (see tsup.ext.config.ts).
 */

import { DexieLedgerStore } from "../store/dexie.js";
import { systemClock } from "../core/index.js";
import { mountPopup } from "./popupApp.js";

const root = document.getElementById("root");
if (root !== null) {
  mountPopup(root, {
    store: new DexieLedgerStore(),
    clock: systemClock,
  });
}