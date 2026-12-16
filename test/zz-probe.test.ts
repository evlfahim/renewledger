import "fake-indexeddb/auto";
import { describe, it } from "vitest";
import { draftFromBillingPage } from "../src/ext/drafts.js";
import { DexieLedgerStore, LedgerDatabase } from "../src/store/dexie.js";

const clock = { now: () => Date.UTC(2026, 0, 10, 12) };

describe("probe25", () => {
  it("removeDraft with putDraft between", async () => {
    const store = new DexieLedgerStore({ db: new LedgerDatabase("probe-25") });
    await store.open();
    const draft = draftFromBillingPage("https://www.hulu.com/account", { clock });
    await store.putDraft(draft);
    await store.putDraft(draft);
    console.warn("remove:", await store.removeDraft(draft.id));
  });
});
