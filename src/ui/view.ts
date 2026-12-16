/**
 * The ledger view model: pure functions from subscriptions + clock + store to
 * everything the UI renders.
 *
 * DOM-free on purpose — the Preact components in `app.tsx` are a thin shell
 * over these functions, and the tests in `test/ui.test.ts` assert the view
 * model directly (sorting, countdowns, banner, burn strip, cancel path).
 */

import {
  daysUntilDecision,
  daysUntilTrialEnd,
  monthlyCost,
  yearlyCost,
  resolveCancelPath,
  type Clock,
  type Subscription,
} from "../core/index.js";
import type { LedgerStore } from "../store/browser.js";

/** Default reminder threshold (days before the decision date). */
export const DEFAULT_THRESHOLD_DAYS = 7;

/** A subscription plus everything the list row needs to render. */
export interface LedgerRow {
  sub: Subscription;
  /** Days until the decision date; `null` for terminal states. */
  daysUntilDecision: number | null;
  /** Days until the trial ends; `null` when there is no trial. */
  daysUntilTrialEnd: number | null;
  /** True when a decision is due now or overdue. */
  needsDecision: boolean;
  /** One-line cancel-path summary for the row. */
  cancelSummary: string;
}

/**
 * Sort subscriptions by next decision: decision-due first (most overdue
 * first), then soonest decision, then terminal states (no decision) by id.
 * Non-mutating.
 */
export function sortByDecision(
  subs: readonly Subscription[],
  clock: Clock,
  thresholdDays: number = DEFAULT_THRESHOLD_DAYS,
): LedgerRow[] {
  const rows = subs.map((sub) => {
    const days = daysUntilDecision(sub, clock, thresholdDays);
    return {
      sub,
      daysUntilDecision: days,
      daysUntilTrialEnd: daysUntilTrialEnd(sub.trialEndsAt, clock),
      needsDecision: days !== null && days <= 0,
      cancelSummary: "",
    };
  });
  // Fill summaries after mapping (pure, but keeps the sort comparator simple).
  for (const row of rows) {
    row.cancelSummary = resolveCancelPath(row.sub).instructions.join(" → ");
  }
  return rows.sort((a, b) => {
    const da = a.daysUntilDecision;
    const db = b.daysUntilDecision;
    if (da === null && db !== null) return 1;
    if (da !== null && db === null) return -1;
    if (da !== null && db !== null && da !== db) return da - db;
    return a.sub.id.localeCompare(b.sub.id);
  });
}

/** The monthly/yearly burn strip totals, normalized into `baseCurrency`. */
export interface BurnTotals {
  /** Sum of monthly costs across non-terminal subscriptions. */
  monthly: number;
  /** Sum of yearly costs across non-terminal subscriptions. */
  yearly: number;
  /** The currency the totals are expressed in. */
  baseCurrency: string;
  /** How many subscriptions are counted. */
  count: number;
}

/** Statuses that still burn money. */
const BURNING_STATUSES = new Set(["trialing", "active", "expiring"]);

/**
 * Compute the burn strip: monthly and yearly totals over every subscription
 * that still burns money (trialing/active/expiring), each normalized to a
 * monthly cost via the core's cycle math.
 */
export function burnTotals(
  subs: readonly Subscription[],
  baseCurrency = "USD",
): BurnTotals {
  let monthly = 0;
  let yearly = 0;
  let count = 0;
  for (const sub of subs) {
    if (!BURNING_STATUSES.has(sub.status)) continue;
    monthly += monthlyCost(sub.price, sub.cycle);
    yearly += yearlyCost(sub.price, sub.cycle);
    count += 1;
  }
  return {
    monthly: Math.round(monthly * 100) / 100,
    yearly: Math.round(yearly * 100) / 100,
    baseCurrency,
    count,
  };
}

/** The detail pane: everything the right-hand pane renders for one sub. */
export interface DetailView {
  sub: Subscription;
  /** The resolved cancel path (steps, deep link, flags, instructions). */
  cancelPath: ReturnType<typeof resolveCancelPath>;
  /** Days until the decision date; `null` for terminal states. */
  daysUntilDecision: number | null;
  /** Days until the trial ends; `null` when there is no trial. */
  daysUntilTrialEnd: number | null;
  /** Normalized monthly cost. */
  monthly: number;
  /** Normalized yearly cost. */
  yearly: number;
  /** The effective reminder threshold for this sub (own value or the default). */
  thresholdDays: number;
}

/** Build the detail view for one subscription. */
export function detailView(
  sub: Subscription,
  clock: Clock,
  thresholdDays: number = DEFAULT_THRESHOLD_DAYS,
): DetailView {
  return {
    sub,
    cancelPath: resolveCancelPath(sub),
    daysUntilDecision: daysUntilDecision(sub, clock, thresholdDays),
    daysUntilTrialEnd: daysUntilTrialEnd(sub.trialEndsAt, clock),
    monthly: monthlyCost(sub.price, sub.cycle),
    yearly: yearlyCost(sub.price, sub.cycle),
    thresholdDays: effectiveThreshold(sub, thresholdDays),
  };
}

/**
 * The reminder threshold that actually applies to a subscription: its own
 * `reminderThresholdDays` when set, otherwise the app-wide default.
 */
export function effectiveThreshold(
  sub: Subscription,
  defaultDays: number = DEFAULT_THRESHOLD_DAYS,
): number {
  return sub.reminderThresholdDays ?? defaultDays;
}

/**
 * Set (or clear, with `undefined`) a subscription's reminder threshold.
 * Non-mutating; returns a new subscription.
 */
export function setThreshold(
  sub: Subscription,
  days: number | undefined,
): Subscription {
  const next: Subscription = { ...sub };
  if (days === undefined) delete next.reminderThresholdDays;
  else next.reminderThresholdDays = days;
  return next;
}

/** The threshold choices the per-subscription editor offers. */
export const THRESHOLD_CHOICES: readonly number[] = [1, 3, 7, 14, 30];

/**
 * Format a threshold for display: `7 days before renewal` or, for 0,
 * `on the renewal date`.
 */
export function formatThreshold(days: number): string {
  if (days === 0) return "on the renewal date";
  return `${days} day${days === 1 ? "" : "s"} before renewal`;
}

/**
 * Load the ledger from a store and build the full view model: rows sorted by
 * next decision, the burn totals, and the ids that need a decision.
 */
export async function loadLedgerView(
  store: LedgerStore,
  clock: Clock,
  thresholdDays: number = DEFAULT_THRESHOLD_DAYS,
  baseCurrency = "USD",
): Promise<{
  rows: LedgerRow[];
  burn: BurnTotals;
  needsDecisionIds: string[];
}> {
  const subs = await store.list();
  const rows = sortByDecision(subs, clock, thresholdDays);
  return {
    rows,
    burn: burnTotals(subs, baseCurrency),
    needsDecisionIds: rows.filter((r) => r.needsDecision).map((r) => r.sub.id),
  };
}

/** Format a countdown for display: `3 days left`, `due today`, `2 days overdue`. */
export function formatCountdown(days: number | null): string {
  if (days === null) return "no decision left";
  if (days === 0) return "due today";
  if (days === 1) return "1 day left";
  if (days > 1) return `${days} days left`;
  if (days === -1) return "1 day overdue";
  return `${-days} days overdue`;
}

/** Format money for display: `12.34 USD`. */
export function formatMoney(amount: number, currency: string): string {
  return `${amount.toFixed(2)} ${currency}`;
}