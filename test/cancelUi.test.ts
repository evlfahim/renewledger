/**
 * Cancel-UI view-model tests (step 12): one-click mailto, copy nudge, the
 * "cancel at period end" toggle with undo, and the per-subscription reminder
 * threshold.
 *
 * DOM-free: a fake clock and an in-memory Dexie store (fake-indexeddb).
 */

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  SCHEMA_VERSION,
  type Clock,
  type Subscription,
} from "../src/core/index.js";
import { DexieLedgerStore } from "../src/store/dexie.js";
import {
  cancelActionsFor,
  setReminderThreshold,
  toggleCancelAtPeriodEnd,
  undoCancelAtPeriodEnd,
  VENDOR_EMAIL,
} from "../src/ui/cancel.js";
import {
  effectiveThreshold,
  formatThreshold,
  setThreshold,
  THRESHOLD_CHOICES,
} from "../src/ui/view.js";

/** A fixed clock at 2026-06-15T00:00:00Z. */
const NOW = Date.parse("2026-06-15T00:00:00Z");
const clock: Clock = { now: () => NOW };

function sub(over: Partial<Subscription> & { id: string }): Subscription {
  return {
    name: over.name ?? `sub-${over.id}`,
    price: over.price ?? 9.99,
    currency: over.currency ?? "USD",
    cycle: over.cycle ?? "monthly",
    nextRenewal: over.nextRenewal ?? "2026-07-15",
    cancelPath: over.cancelPath ?? ["Account", "Billing", "Cancel"],
    cancelMethod: over.cancelMethod ?? "self-serve",
    status: over.status ?? "active",
    createdAt: over.createdAt ?? NOW,
    ...over,
  };
}

describe("cancelActionsFor", () => {
  it("builds the mailto, nudge text and .ics for one subscription", () => {
    const s = sub({ id: "a", name: "Acme" });
    const actions = cancelActionsFor(s, clock);
    expect(actions.mailto.startsWith(`mailto:${VENDOR_EMAIL}?`)).toBe(true);
    expect(actions.mailto).toContain(
      encodeURIComponent("Cancel Acme subscription"),
    );
    expect(actions.nudge).toContain("Please cancel my Acme subscription.");
    expect(actions.nudge).toContain("- Price: 9.99 USD per monthly");
    expect(actions.ics).toContain("BEGIN:VCALENDAR");
    expect(actions.ics).toContain("DTSTART;VALUE=DATE:20260708"); // renewal - 7d
    expect(actions.icsFileName).toBe("renewledger-a.ics");
  });

  it("uses the subscription's own reminder threshold for the .ics date", () => {
    const s = sub({ id: "b", reminderThresholdDays: 30 });
    const actions = cancelActionsFor(s, clock);
    // 2026-07-15 minus 30 days = 2026-06-15.
    expect(actions.ics).toContain("DTSTART;VALUE=DATE:20260615");
  });

  it("falls back to the app default when the sub has no threshold", () => {
    const s = sub({ id: "c" });
    const actions = cancelActionsFor(s, clock, 14);
    // 2026-07-15 minus 14 days = 2026-07-01.
    expect(actions.ics).toContain("DTSTART;VALUE=DATE:20260701");
  });
});

describe("toggleCancelAtPeriodEnd", () => {
  let store: DexieLedgerStore;

  beforeEach(async () => {
    store = new DexieLedgerStore({
      dbName: `cancel-ui-test-${Math.random().toString(36).slice(2)}`,
    });
    await store.open();
  });

  afterEach(async () => {
    await store.close();
  });

  it("cancels a live subscription at period end and persists it", async () => {
    const s = await store.get("x") ?? sub({ id: "x" });
    await store.put(s);
    const result = await toggleCancelAtPeriodEnd(store, s);
    expect(result.cancelled).toBe(true);
    expect(result.previousStatus).toBe("active");
    expect(result.sub.status).toBe("cancelled-at-period-end");
    const stored = await store.get("x");
    expect(stored!.status).toBe("cancelled-at-period-end");
  });

  it("cancels a trialing subscription too", async () => {
    const s = sub({
      id: "t",
      status: "trialing",
      trialEndsAt: "2026-06-20",
    });
    await store.put(s);
    const result = await toggleCancelAtPeriodEnd(store, s);
    expect(result.cancelled).toBe(true);
    expect(result.sub.status).toBe("cancelled-at-period-end");
  });

  it("toggles back off when already cancelled-at-period-end", async () => {
    const s = sub({ id: "x", status: "cancelled-at-period-end" });
    await store.put(s);
    const result = await toggleCancelAtPeriodEnd(store, s, "expiring");
    expect(result.cancelled).toBe(false);
    expect(result.previousStatus).toBe("cancelled-at-period-end");
    expect(result.sub.status).toBe("expiring");
    const stored = await store.get("x");
    expect(stored!.status).toBe("expiring");
  });

  it("defaults the toggle-back status to active when none is given", async () => {
    const s = sub({ id: "x", status: "cancelled-at-period-end" });
    await store.put(s);
    const result = await toggleCancelAtPeriodEnd(store, s);
    expect(result.sub.status).toBe("active");
  });

  it("throws for a fully cancelled subscription", async () => {
    const s = sub({ id: "x", status: "cancelled" });
    await store.put(s);
    await expect(toggleCancelAtPeriodEnd(store, s)).rejects.toThrow(
      /cannot apply "cancel-requested" to a cancelled subscription/,
    );
  });

  it("throws for a paused subscription", async () => {
    const s = sub({ id: "x", status: "paused" });
    await store.put(s);
    await expect(toggleCancelAtPeriodEnd(store, s)).rejects.toThrow(/paused/);
  });
});

describe("undoCancelAtPeriodEnd", () => {
  let store: DexieLedgerStore;

  beforeEach(async () => {
    store = new DexieLedgerStore({
      dbName: `cancel-undo-test-${Math.random().toString(36).slice(2)}`,
    });
    await store.open();
  });

  afterEach(async () => {
    await store.close();
  });

  it("restores the previous status and persists it", async () => {
    const s = sub({ id: "x", status: "expiring" });
    await store.put(s);
    const toggled = await toggleCancelAtPeriodEnd(store, s);
    expect(toggled.sub.status).toBe("cancelled-at-period-end");

    const undone = await undoCancelAtPeriodEnd(store, toggled.sub, "expiring");
    expect(undone.status).toBe("expiring");
    const stored = await store.get("x");
    expect(stored!.status).toBe("expiring");
  });

  it("rejects when the sub is not cancelled-at-period-end", async () => {
    const s = sub({ id: "x", status: "active" });
    await store.put(s);
    await expect(undoCancelAtPeriodEnd(store, s, "active")).rejects.toThrow(
      /not cancelled-at-period-end/,
    );
  });

  it("does not mutate the input subscription", async () => {
    const s = sub({ id: "x", status: "cancelled-at-period-end" });
    await store.put(s);
    const copy = { ...s };
    await undoCancelAtPeriodEnd(store, s, "active");
    expect(s).toEqual(copy);
  });
});

describe("per-subscription reminder threshold", () => {
  let store: DexieLedgerStore;

  beforeEach(async () => {
    store = new DexieLedgerStore({
      dbName: `threshold-test-${Math.random().toString(36).slice(2)}`,
    });
    await store.open();
  });

  afterEach(async () => {
    await store.close();
  });

  it("persists a threshold and clears it back to the default", async () => {
    const s = sub({ id: "x" });
    await store.put(s);

    const set = await setReminderThreshold(store, s, 14);
    expect(set.reminderThresholdDays).toBe(14);
    expect((await store.get("x"))!.reminderThresholdDays).toBe(14);

    const cleared = await setReminderThreshold(store, set, undefined);
    expect(cleared.reminderThresholdDays).toBeUndefined();
    expect((await store.get("x"))!.reminderThresholdDays).toBeUndefined();
  });

  it("effectiveThreshold prefers the sub's own value", () => {
    expect(effectiveThreshold(sub({ id: "a" }), 7)).toBe(7);
    expect(effectiveThreshold(sub({ id: "b", reminderThresholdDays: 30 }), 7)).toBe(30);
    expect(effectiveThreshold(sub({ id: "c" }))).toBe(7); // default default
  });

  it("setThreshold is non-mutating and clears on undefined", () => {
    const s = sub({ id: "a", reminderThresholdDays: 14 });
    const copy = { ...s };
    const cleared = setThreshold(s, undefined);
    expect(cleared.reminderThresholdDays).toBeUndefined();
    expect(s).toEqual(copy);
    const set = setThreshold(s, 3);
    expect(set.reminderThresholdDays).toBe(3);
    expect(s.reminderThresholdDays).toBe(14);
  });

  it("formatThreshold is deterministic", () => {
    expect(formatThreshold(0)).toBe("on the renewal date");
    expect(formatThreshold(1)).toBe("1 day before renewal");
    expect(formatThreshold(7)).toBe("7 days before renewal");
    expect(formatThreshold(30)).toBe("30 days before renewal");
  });

  it("offers a fixed set of threshold choices", () => {
    expect(THRESHOLD_CHOICES).toEqual([1, 3, 7, 14, 30]);
  });
});

describe("schema version 3", () => {
  it("exposes schema version 3", () => {
    expect(SCHEMA_VERSION).toBe(3);
  });
});