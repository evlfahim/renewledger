/**
 * Step 16: the "capture this billing page" action.
 *
 * The popup sends the current tab URL to the background service worker, which
 * stores it as a pending capture draft in IndexedDB. These tests cover:
 *
 * - the pure draft builder (`draftFromBillingPage`, `defaultNextRenewal`),
 * - the background handler (`handleCapture`) against a fake-indexeddb store,
 * - the popup's message sender (`sendCaptureMessage`) with a fake chrome,
 * - the end-to-end wiring: popup message -> worker handler -> stored draft.
 */

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Subscription } from "../src/core/index.js";
import {
  confirmDraft,
  defaultNextRenewal,
  discardDraft,
  draftFromBillingPage,
  draftId,
  type PendingDraft,
} from "../src/ext/drafts.js";
import {
  CAPTURE_MESSAGE,
  handleCapture,
  type CaptureResponse,
} from "../src/ext/background.js";
import { sendCaptureMessage, type PopupChrome } from "../src/ext/popupApp.js";
import { DexieLedgerStore, LedgerDatabase } from "../src/store/dexie.js";

const NOW = Date.UTC(2026, 0, 10, 12, 0, 0); // 2026-01-10T12:00Z
const clock = { now: () => NOW };

function makeSub(overrides: Partial<Subscription> = {}): Subscription {
  return {
    id: "sub-netflix",
    name: "Netflix",
    price: 15.49,
    currency: "USD",
    cycle: "monthly",
    nextRenewal: "2026-01-15",
    cancelPath: ["Account", "Cancel Plan"],
    cancelMethod: "self-serve",
    cancelUrl: "https://www.netflix.com/account",
    status: "active",
    createdAt: Date.UTC(2026, 0, 1),
    ...overrides,
  };
}

/** A unique DB name per test so fake-indexeddb databases never collide. */
let dbCounter = 0;
function makeStore(): DexieLedgerStore {
  dbCounter += 1;
  return new DexieLedgerStore({
    db: new LedgerDatabase(`renewledger-test-${dbCounter}`),
  });
}

describe("defaultNextRenewal", () => {
  it("adds one month, clamped to the shorter month", () => {
    expect(defaultNextRenewal(Date.UTC(2026, 0, 10))).toBe("2026-02-10");
    // Jan 31 -> Feb 28 (2026 is not a leap year).
    expect(defaultNextRenewal(Date.UTC(2026, 0, 31))).toBe("2026-02-28");
    // Jan 31 -> Feb 29 in a leap year.
    expect(defaultNextRenewal(Date.UTC(2024, 0, 31))).toBe("2024-02-29");
    // Dec -> Jan rolls the year.
    expect(defaultNextRenewal(Date.UTC(2026, 11, 15))).toBe("2027-01-15");
  });
});

describe("draftId", () => {
  it("slugs the name and keeps the timestamp suffix", () => {
    expect(draftId("Hulu!", NOW)).toBe(`draft-hulu-${NOW}`);
    expect(draftId("", NOW)).toBe(`draft-unnamed-${NOW}`);
  });
});

describe("draftFromBillingPage", () => {
  it("builds a deterministic pending draft for a brand-new subscription", () => {
    const draft = draftFromBillingPage("https://www.hulu.com/account/billing", {
      clock,
    });
    expect(draft.id).toBe(`draft-hulu-com-${NOW}`);
    expect(draft.source).toBe("billing-page");
    expect(draft.createdAt).toBe(NOW);
    expect(draft.pageUrl).toBe("https://www.hulu.com/account/billing");
    expect(draft.sub.name).toBe("hulu.com");
    expect(draft.sub.price).toBe(0);
    expect(draft.sub.currency).toBe("USD");
    expect(draft.sub.cycle).toBe("monthly");
    expect(draft.sub.nextRenewal).toBe("2026-02-10");
    expect(draft.sub.cancelUrl).toBe("https://www.hulu.com/account/billing");
    expect(draft.sub.notes).toBe("site: hulu.com");
    expect(draft.sub.status).toBe("active");
    // Same inputs -> same draft, byte for byte.
    const again = draftFromBillingPage("https://www.hulu.com/account/billing", {
      clock,
    });
    expect(again).toEqual(draft);
  });

  it("confirms a known subscription when the page belongs to it", () => {
    const netflix = makeSub();
    const draft = draftFromBillingPage(
      "https://www.netflix.com/account?tab=plans#cancel",
      { clock, sub: netflix },
    );
    // The draft reuses the subscription's id: confirming updates, not duplicates.
    expect(draft.id).toBe("sub-netflix");
    expect(draft.sub.name).toBe("Netflix");
    expect(draft.sub.price).toBe(15.49);
    // The existing cancelUrl wins; the page URL is still recorded as provenance.
    expect(draft.sub.cancelUrl).toBe("https://www.netflix.com/account");
    expect(draft.pageUrl).toBe("https://www.netflix.com/account?tab=plans#cancel");
    expect(draft.sub.notes).toBe("site: netflix.com");
  });

  it("records the page URL as cancelUrl when the sub has none", () => {
    const bare = makeSub({ id: "sub-bare", cancelUrl: "" });
    const draft = draftFromBillingPage("https://acme.com/billing", {
      clock,
      sub: bare,
    });
    expect(draft.sub.cancelUrl).toBe("https://acme.com/billing");
  });

  it("handles an unparseable URL without a pageUrl or site marker", () => {
    const draft = draftFromBillingPage("garbage", { clock });
    expect(draft.pageUrl).toBeUndefined();
    expect(draft.sub.name).toBe("Untitled subscription");
    expect(draft.sub.notes).toBeUndefined();
    expect(draft.sub.cancelUrl).toBe("garbage");
  });
});

describe("handleCapture (background worker logic)", () => {
  let store: DexieLedgerStore;

  beforeEach(async () => {
    store = makeStore();
    await store.open();
  });

  afterEach(async () => {
    await store.close();
  });

  it("stores a pending draft for an unknown site", async () => {
    const resp = await handleCapture(
      "https://www.hulu.com/account/billing",
      store,
      clock,
    );
    expect(resp.ok).toBe(true);
    expect(resp.draft?.id).toBe(`draft-hulu-com-${NOW}`);

    const drafts = await store.listDrafts();
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toEqual(resp.draft);
    expect(drafts[0]!.source).toBe("billing-page");
    expect(drafts[0]!.sub.notes).toBe("site: hulu.com");
  });

  it("confirms a known subscription instead of creating a new one", async () => {
    await store.put(makeSub());
    const resp = await handleCapture(
      "https://www.netflix.com/account",
      store,
      clock,
    );
    expect(resp.ok).toBe(true);
    // The draft carries the existing subscription's id and facts.
    expect(resp.draft?.id).toBe("sub-netflix");
    expect(resp.draft?.sub.name).toBe("Netflix");
    expect(resp.draft?.sub.price).toBe(15.49);
    expect(resp.draft?.sub.nextRenewal).toBe("2026-01-15");
  });

  it("rejects an empty URL", async () => {
    const resp = await handleCapture("   ", store, clock);
    expect(resp.ok).toBe(false);
    expect(resp.error).toContain("empty");
    expect(await store.listDrafts()).toHaveLength(0);
  });

  it("re-capturing the same page replaces the draft (same id)", async () => {
    await handleCapture("https://www.hulu.com/account", store, clock);
    await handleCapture("https://www.hulu.com/account", store, clock);
    const drafts = await store.listDrafts();
    expect(drafts).toHaveLength(1);
  });
});

describe("confirmDraft / discardDraft", () => {
  let store: DexieLedgerStore;

  beforeEach(async () => {
    store = makeStore();
    await store.open();
  });

  afterEach(async () => {
    await store.close();
  });

  it("confirming persists the subscription and removes the draft", async () => {
    const draft = draftFromBillingPage("https://www.hulu.com/account", {
      clock,
      price: 17.99,
      name: "Hulu",
    });
    await store.putDraft(draft);

    const stored = await confirmDraft(store, draft);
    expect(stored.name).toBe("Hulu");
    expect(stored.price).toBe(17.99);

    const subs = await store.list();
    expect(subs).toHaveLength(1);
    expect(subs[0]!.id).toBe(draft.id);
    expect(subs[0]!.cancelUrl).toBe("https://www.hulu.com/account");
    expect(await store.listDrafts()).toHaveLength(0);
  });

  it("discarding removes the draft and reports whether one existed", async () => {
    const draft = draftFromBillingPage("https://www.hulu.com/account", {
      clock,
    });
    await store.putDraft(draft);
    expect(await discardDraft(store, draft.id)).toBe(true);
    expect(await discardDraft(store, draft.id)).toBe(false);
    expect(await store.listDrafts()).toHaveLength(0);
  });
});

describe("sendCaptureMessage (popup -> worker)", () => {
  it("sends the capture message with the tab URL and returns the reply", async () => {
    const sent: unknown[] = [];
    const reply: CaptureResponse = {
      ok: true,
      draft: {
        id: "draft-hulu-com",
        sub: makeSub({ id: "draft-hulu-com", name: "hulu.com" }),
        source: "billing-page",
        createdAt: NOW,
      },
    };
    const chrome: PopupChrome = {
      tabs: { query: async () => [{ url: "https://www.hulu.com/account" }] },
      runtime: {
        sendMessage: async (msg: unknown) => {
          sent.push(msg);
          return reply;
        },
      },
    };
    const resp = await sendCaptureMessage(chrome, "https://www.hulu.com/account");
    expect(resp).toEqual(reply);
    expect(sent).toEqual([{ type: CAPTURE_MESSAGE, url: "https://www.hulu.com/account" }]);
  });

  it("returns null when the popup has no messaging API", async () => {
    const chrome: PopupChrome = {
      tabs: { query: async () => [] },
    };
    expect(await sendCaptureMessage(chrome, "https://x.com/")).toBeNull();
  });

  it("reports a missing reply as an error", async () => {
    const chrome: PopupChrome = {
      tabs: { query: async () => [] },
      runtime: { sendMessage: async () => undefined },
    };
    const resp = await sendCaptureMessage(chrome, "https://x.com/");
    expect(resp?.ok).toBe(false);
    expect(resp?.error).toContain("no reply");
  });
});

describe("end-to-end: popup message -> worker -> stored draft", () => {
  let store: DexieLedgerStore;

  beforeEach(async () => {
    store = makeStore();
    await store.open();
    await store.put(makeSub());
  });

  afterEach(async () => {
    await store.close();
  });

  it("the popup's capture click lands as a pending draft in the store", async () => {
    // The popup sends the message; the worker's handler is `handleCapture`.
    const chrome: PopupChrome = {
      tabs: { query: async () => [{ url: "https://www.netflix.com/account" }] },
      runtime: {
        sendMessage: async (msg: unknown) => {
          const req = msg as { type: string; url: string };
          expect(req.type).toBe(CAPTURE_MESSAGE);
          return handleCapture(req.url, store, clock);
        },
      },
    };

    const url = "https://www.netflix.com/account";
    const resp = await sendCaptureMessage(chrome, url);
    expect(resp?.ok).toBe(true);
    expect(resp?.draft?.id).toBe("sub-netflix");

    const drafts: PendingDraft[] = await store.listDrafts();
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.pageUrl).toBe(url);
    expect(drafts[0]!.sub.name).toBe("Netflix");

    // Confirming the draft updates the existing subscription in place.
    const stored = await confirmDraft(store, drafts[0]!);
    expect(stored.id).toBe("sub-netflix");
    expect(await store.list()).toHaveLength(1);
    expect(await store.listDrafts()).toHaveLength(0);
  });
});