/**
 * The MV3 background service worker.
 *
 * Kept separate from the popup entry so each bundle stays small and the
 * service worker never pulls in Preact. It warms the ledger database on
 * install and opens the app page when the toolbar icon is clicked.
 *
 * `chrome` is accessed through `globalThis` with a local type so the file
 * typechecks without `@types/chrome`.
 */

import { DexieLedgerStore } from "../store/dexie.js";

interface TabLike {
  id?: number;
  windowId?: number;
  url?: string;
}

interface BackgroundChrome {
  runtime: { onInstalled: { addListener(fn: () => void): void } };
  action: { onClicked: { addListener(fn: (tab: TabLike) => void): void } };
  tabs: { create(q: { windowId: number }): Promise<unknown> };
}

const chrome = (globalThis as unknown as { chrome: BackgroundChrome }).chrome;

chrome.runtime.onInstalled.addListener(() => {
  // Warm the database so the first popup open is instant.
  void new DexieLedgerStore().open();
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.windowId !== undefined) {
    void chrome.tabs.create({ windowId: tab.windowId });
  }
});