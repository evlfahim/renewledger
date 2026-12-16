/**
 * View-model tests for the ledger UI (step 10): sorting by next decision,
 * countdowns, the needs-a-decision banner inputs, the burn strip and the
 * detail pane's cancel path.
 *
 * The view model is DOM-free, so these run in the node environment with a
 * fake clock and an in-memory store.
 */

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  daysUntilTrialEnd,
  type Clock,
  type Subscription,
} from "../src/core/index.js";
import { DexieLedgerStore } from "../src/store/dexie.js";
import {
  burnTotals,
  detailView,
  formatCountdown,
  formatMoney,
  loadLedgerView,
  sortByDecision,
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

describe("sortByDecision", () => {
  it("sorts decision-due subs first, most overdue first", () => {
    const overdue = sub({ id: "a", nextRenewal: "2026-06-20" }); // decision 2026-06-13 → -2
    const dueToday = sub({ id: "b", nextRenewal: "2026-06-22" }); // decision 2026-06-15 → 0
    const soon = sub({ id: "c", nextRenewal: "2026-06-25" }); // decision 2026-06-18 → 3
    const later = sub({ id: "d", nextRenewal: "2026-12-15" }); // decision 2026-12-08 → 176
    const rows = sortByDecision([later, soon, dueToday, overdue], clock);
    expect(rows.map((r) => r.sub.id)).toEqual(["a", "b", "c", "d"]);
    expect(rows[0]!.daysUntilDecision).toBe(-2);
    expect(rows[1]!.daysUntilDecision).toBe(0);
  });

  it("puts terminal states (no decision) last, ordered by id", () => {
    const cancelled = sub({ id: "z", status: "cancelled" });
    const paused = sub({ id: "y", status: "paused" });
    const capEnd = sub({ id: "x", status: "cancelled-at-period-end" });
    const active = sub({ id: "a", nextRenewal: "2026-09-15" });
    const rows = sortByDecision([capEnd, paused, cancelled, active], clock);
    expect(rows.map((r) => r.sub.id)).toEqual(["a", "x", "y", "z"]);
    expect(rows[0]!.daysUntilDecision).not.toBeNull();
    expect(rows[1]!.daysUntilDecision).toBeNull();
  });

  it("breaks ties on equal decision dates by id", () => {
    const a = sub({ id: "b", nextRenewal: "2026-08-15" });
    const b = sub({ id: "a", nextRenewal: "2026-08-15" });
    const rows = sortByDecision([a, b], clock);
    expect(rows.map((r) => r.sub.id)).toEqual(["a", "b"]);
  });

  it("respects a custom threshold window", () => {
    // Decision date is renewal minus threshold; with a 30-day window the
    // 2026-07-15 renewal is already due, with 7 days it is not.
    const s = sub({ id: "s", nextRenewal: "2026-07-15" });
    const wide = sortByDecision([s], clock, 30);
    const narrow = sortByDecision([s], clock, 7);
    expect(wide[0]!.needsDecision).toBe(true);
    expect(narrow[0]!.needsDecision).toBe(false);
  });

  it("does not mutate the input array", () => {
    const input = [sub({ id: "z" }), sub({ id: "a" })];
    const copy = [...input];
    sortByDecision(input, clock);
    expect(input).toEqual(copy);
  });

  it("flags needsDecision only when due or overdue", () => {
    const overdue = sub({ id: "a", nextRenewal: "2026-06-20" });
    const later = sub({ id: "b", nextRenewal: "2026-12-15" });
    const rows = sortByDecision([later, overdue], clock);
    expect(rows.find((r) => r.sub.id === "a")!.needsDecision).toBe(true);
    expect(rows.find((r) => r.sub.id === "b")!.needsDecision).toBe(false);
  });

  it("carries trial countdowns for trialing subs", () => {
    const trialing = sub({
      id: "t",
      status: "trialing",
      trialEndsAt: "2026-06-18",
      nextRenewal: "2026-07-15",
    });
    const rows = sortByDecision([trialing], clock);
    expect(rows[0]!.daysUntilTrialEnd).toBe(3);
  });

  it("fills a cancel summary from the resolved path", () => {
    const s = sub({ id: "s", cancelPath: ["Account", "Billing", "Cancel"] });
    const rows = sortByDecision([s], clock);
    expect(rows[0]!.cancelSummary).toBe("Account → Billing → Cancel");
  });
});

describe("burnTotals", () => {
  it("sums normalized monthly and yearly costs over burning subs only", () => {
    const monthly = sub({ id: "m", price: 10, cycle: "monthly" });
    const yearly = sub({ id: "y", price: 120, cycle: "yearly" });
    const weekly = sub({ id: "w", price: 1, cycle: "weekly" });
    const cancelled = sub({ id: "c", price: 999, cycle: "monthly", status: "cancelled" });
    const paused = sub({ id: "p", price: 999, cycle: "monthly", status: "paused" });
    const totals = burnTotals([monthly, yearly, weekly, cancelled, paused]);
    // monthlyCost normalizes per sub: 10 + 10 + 4.33 = 24.33;
    // yearlyCost: 120 + 120 + 52 = 292.
    expect(totals.monthly).toBe(24.33);
    expect(totals.yearly).toBe(292);
    expect(totals.count).toBe(3);
    expect(totals.baseCurrency).toBe("USD");
  });

  it("rounds the totals to cents", () => {
    const a = sub({ id: "a", price: 0.005, cycle: "monthly" });
    const b = sub({ id: "b", price: 0.005, cycle: "monthly" });
    const totals = burnTotals([a, b]);
    // Each sub is rounded to cents by monthlyCost (0.005 → 0.01) before summing.
    expect(totals.monthly).toBe(0.02);
  });

  it("counts trialing and expiring subs as burning", () => {
    const trialing = sub({ id: "t", status: "trialing", price: 5 });
    const expiring = sub({ id: "e", status: "expiring", price: 5 });
    const totals = burnTotals([trialing, expiring]);
    expect(totals.count).toBe(2);
    expect(totals.monthly).toBe(10);
  });

  it("returns zeros for an empty ledger", () => {
    const totals = burnTotals([]);
    expect(totals).toEqual({ monthly: 0, yearly: 0, baseCurrency: "USD", count: 0 });
  });
});

describe("detailView", () => {
  it("exposes the resolved cancel path, countdowns and normalized costs", () => {
    const s = sub({
      id: "d",
      price: 120,
      cycle: "yearly",
      status: "trialing",
      trialEndsAt: "2026-06-18",
      cancelUrl: "https://example.com/cancel",
      cancelMethod: "email",
      notes: "call first",
    });
    const d = detailView(s, clock);
    expect(d.cancelPath.route).toBe("deep-link");
    expect(d.cancelPath.deepLink).toBe("https://example.com/cancel");
    expect(d.cancelPath.instructions[0]).toBe("Open https://example.com/cancel");
    expect(d.cancelPath.method).toBe("email");
    // email defaults: prorated refund yes, keep benefit until yes
    expect(d.cancelPath.proratedRefund).toBe(true);
    expect(d.cancelPath.keepBenefitUntil).toBe(true);
    expect(d.daysUntilTrialEnd).toBe(3);
    // trialing → decision is trialEndsAt (2026-06-18) minus the 7-day window
    expect(d.daysUntilDecision).toBe(-4);
    expect(d.monthly).toBe(10);
    expect(d.yearly).toBe(120);
  });

  it("reports null decision countdowns for terminal states", () => {
    const d = detailView(sub({ id: "t", status: "cancelled" }), clock);
    expect(d.daysUntilDecision).toBeNull();
  });
});

describe("loadLedgerView", () => {
  let store: DexieLedgerStore;

  beforeEach(async () => {
    store = new DexieLedgerStore({ dbName: `ui-test-${Math.random().toString(36).slice(2)}` });
    await store.open();
    await store.put(sub({ id: "b", nextRenewal: "2026-06-22" }));
    await store.put(sub({ id: "a", nextRenewal: "2026-06-20" }));
    await store.put(sub({ id: "c", status: "cancelled" }));
  });

  afterEach(async () => {
    await store.close();
  });

  it("loads rows sorted by decision with banner ids and burn totals", async () => {
    const view = await loadLedgerView(store, clock);
    expect(view.rows.map((r) => r.sub.id)).toEqual(["a", "b", "c"]);
    expect(view.needsDecisionIds).toEqual(["a", "b"]);
    expect(view.burn.count).toBe(2);
    expect(view.burn.monthly).toBeCloseTo(19.98, 2);
  });
});

describe("format helpers", () => {
  it("formats countdowns deterministically", () => {
    expect(formatCountdown(null)).toBe("no decision left");
    expect(formatCountdown(0)).toBe("due today");
    expect(formatCountdown(1)).toBe("1 day left");
    expect(formatCountdown(3)).toBe("3 days left");
    expect(formatCountdown(-1)).toBe("1 day overdue");
    expect(formatCountdown(-5)).toBe("5 days overdue");
  });

  it("formats money with two decimals", () => {
    expect(formatMoney(9.9, "USD")).toBe("9.90 USD");
    expect(formatMoney(1234.567, "EUR")).toBe("1234.57 EUR");
  });

  it("daysUntilTrialEnd stays null without a trial", () => {
    expect(daysUntilTrialEnd(undefined, clock)).toBeNull();
  });
});