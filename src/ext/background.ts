/**
 * The MV3 background service worker.
 *
 * Kept separate from the popup entry so each bundle stays small and the
 * service worker never pulls in Preact. It:
 *
 * - warms the ledger database on install,
 * - opens the app page when the toolbar icon is clicked,
 * - receives the popup's "capture this billing page" action: the popup sends
 *   the current tab URL via `chrome.runtime.sendMessage`, and the worker
 *   turns it into a pending capture draft stored in IndexedDB (step 16).
 *
 * `chrome` is accessed through `globalThis` with a local type so the file
 * typechecks without `@types/chrome`.
 */

import { systemClock, type Clock, type Subscription } from "../core/index.js";
import { draftFromBillingPage, type PendingDraft } from "../ext/drafts.js";
import { siteDomain } from "../ext/site.js";
import { DexieLedgerStore } from "../store/dexie.js";

/** The message the popup sends when the capture button is clicked. */
export const CAPTURE_MESSAGE = "capture-billing-page";

/** The payload of a capture message: the current tab's URL. */
export interface CaptureRequest {
  type: typeof CAPTURE_MESSAGE;
  url: string;
}

/** The worker's reply to a capture message. */
export interface CaptureResponse {
  ok: boolean;
  /** The stored draft, when `ok` is true. */
  draft?: PendingDraft;
  /** What went wrong, when `ok` is false. */
  error?: string;
}

interface TabLike {
  id?: number;
  windowId?: number;
  url?: string;
}

interface SenderLike {
  tab?: TabLike;
}

interface BackgroundChrome {
  runtime: {
    onInstalled: { addListener(fn: () => void): void };
    onMessage: {
      addListener(
        fn: (
          msg: unknown,
          sender: SenderLike,
          respond: (resp: CaptureResponse) => void,
        ) => void,
      ): void;
    };
  };
  action: { onClicked: { addListener(fn: (tab: TabLike) => void): void } };
  tabs: { create(q: { windowId: number }): Promise<unknown> };
}

const chrome = (globalThis as unknown as { chrome?: BackgroundChrome }).chrome;

/**
 * Handle a capture message: build a pending draft from the page URL and
 * store it. When the page belongs to a known subscription (same site), the
 * draft confirms that subscription instead of creating a new one.
 *
 * Pure of chrome: takes the URL, the store and the clock, returns the reply.
 */
export async function handleCapture(
  url: string,
  store: DexieLedgerStore,
  clock: Clock = systemClock,
): Promise<CaptureResponse> {
  if (typeof url !== "string" || url.trim() === "") {
    return { ok: false, error: "capture: empty page URL" };
  }
  await store.open();
  const subs = await store.list();
  const domain = siteDomain(url);
  const match =
    domain === null
      ? undefined
      : subs.find((sub) => subMatchesDomain(sub, domain));
  const draft = draftFromBillingPage(url, {
    clock,
    ...(match === undefined ? {} : { sub: match, name: match.name }),
  });
  await store.putDraft(draft);
  return { ok: true, draft };
}

/** True when a subscription belongs to the domain (cancelUrl host or `site:` marker). */
function subMatchesDomain(sub: Subscription, domain: string): boolean {
  if (sub.cancelUrl !== undefined) {
    const cancelDomain = siteDomain(sub.cancelUrl);
    if (cancelDomain !== null && cancelDomain === domain) return true;
  }
  if (sub.notes !== undefined) {
    const m = /(?:^|\n)\s*site:\s*(\S+)/i.exec(sub.notes);
    if (m !== null) {
      const marker = m[1]!;
      const markerDomain = marker.includes("://")
        ? siteDomain(marker)
        : siteDomain(`https://${marker}`);
      if (markerDomain === domain) return true;
    }
  }
  return false;
}

if (chrome !== undefined) {
  chrome.runtime.onInstalled.addListener(() => {
    // Warm the database so the first popup open is instant.
    void new DexieLedgerStore().open();
  });

  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    const request = msg as Partial<CaptureRequest> | null;
    if (request === null || request.type !== CAPTURE_MESSAGE) return;
    const url = request.url ?? "";
    void handleCapture(url, new DexieLedgerStore()).then(
      (resp) => respond(resp),
      (err: unknown) => respond({ ok: false, error: (err as Error).message }),
    );
    // Async response: the listener returns nothing and replies via `respond`.
    return undefined;
  });

  chrome.action.onClicked.addListener((tab) => {
    if (tab.windowId !== undefined) {
      void chrome.tabs.create({ windowId: tab.windowId });
    }
  });
}