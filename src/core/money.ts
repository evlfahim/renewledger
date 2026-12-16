/**
 * The date/money core of RenewLedger.
 *
 * Pure functions only — no DOM, no browser globals, no I/O. Every date rule
 * is deterministic: dates are UTC calendar dates (`YYYY-MM-DD`), month
 * arithmetic clamps to the last day of the target month (so Jan 31 + 1 month
 * is Feb 28, or Feb 29 in a leap year), and annual arithmetic clamps the same
 * way (Feb 29 + 1 year is Feb 28).
 */

import type { Clock } from "./index.js";
import type { Cycle, IsoDate } from "./schema.js";

/** Parse an ISO date into epoch ms at UTC midnight. */
export function parseIsoDate(iso: IsoDate): number {
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(t)) throw new Error(`invalid ISO date: ${iso}`);
  // Date.parse rolls impossible dates over (2026-02-30 -> 2026-03-02),
  // so verify the round-trip to reject them.
  if (toIsoDate(t) !== iso) throw new Error(`invalid ISO date: ${iso}`);
  return t;
}

/** Format epoch ms (UTC) back into an ISO date. */
export function toIsoDate(epochMs: number): IsoDate {
  return new Date(epochMs).toISOString().slice(0, 10);
}

/** How many days the given UTC month has (handles leap years). */
export function daysInMonth(year: number, month0: number): number {
  // Day 0 of the next month is the last day of this month.
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}

/**
 * Add whole months to an ISO date, clamping the day of month to the last day
 * of the target month.
 *
 * - `2026-01-31` + 1 month  -> `2026-02-28`
 * - `2024-01-31` + 1 month  -> `2024-02-29` (leap year)
 * - `2024-02-29` + 12 months -> `2025-02-28`
 */
export function addMonths(iso: IsoDate, months: number): IsoDate {
  const t = parseIsoDate(iso);
  const d = new Date(t);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const day = d.getUTCDate();

  const total = year * 12 + month + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = ((total % 12) + 12) % 12;
  const targetDay = Math.min(day, daysInMonth(targetYear, targetMonth));

  return toIsoDate(Date.UTC(targetYear, targetMonth, targetDay));
}

/** Add whole years to an ISO date, clamping Feb 29 -> Feb 28 when needed. */
export function addYears(iso: IsoDate, years: number): IsoDate {
  return addMonths(iso, years * 12);
}

/** Advance an anchor date by `steps` billing cycles of the given cycle. */
export function addCycle(anchor: IsoDate, cycle: Cycle, steps = 1): IsoDate {
  switch (cycle) {
    case "weekly":
      return toIsoDate(parseIsoDate(anchor) + steps * 7 * 86_400_000);
    case "monthly":
      return addMonths(anchor, steps);
    case "yearly":
      return addYears(anchor, steps);
  }
}

/**
 * Expand a billing cycle into the next `count` renewal dates starting from
 * `anchor` (the anchor itself is the first renewal, index 0).
 */
export function expandCycle(
  anchor: IsoDate,
  cycle: Cycle,
  count: number,
): IsoDate[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`expandCycle: count must be a non-negative integer`);
  }
  const out: IsoDate[] = [];
  for (let i = 0; i < count; i++) out.push(addCycle(anchor, cycle, i));
  return out;
}

/**
 * Project the next renewal date from a fixed anchor: the first renewal in the
 * cycle sequence that is on or after "today" as seen by `clock`.
 *
 * The anchor is never mutated; a stale anchor simply projects forward.
 */
export function nextRenewalFrom(
  anchor: IsoDate,
  cycle: Cycle,
  clock: Clock,
): IsoDate {
  const today = toIsoDate(clock.now());
  let date = anchor;
  let steps = 0;
  // Guard against absurd anchors (e.g. year 1000) — 10_000 cycles is plenty.
  while (date < today) {
    steps += 1;
    if (steps > 10_000) {
      throw new Error(
        `nextRenewalFrom: anchor ${anchor} is more than 10000 ${cycle} cycles in the past`,
      );
    }
    date = addCycle(anchor, cycle, steps);
  }
  return date;
}

/**
 * Whole days until the trial ends as seen by `clock`. Negative when the trial
 * already ended. Returns `null` when the subscription has no trial.
 */
export function daysUntilTrialEnd(
  trialEndsAt: IsoDate | undefined,
  clock: Clock,
): number | null {
  if (trialEndsAt === undefined) return null;
  const end = parseIsoDate(trialEndsAt);
  return Math.floor((end - clock.now()) / 86_400_000);
}

/** How many billing cycles occur per year for each cycle. */
export function cyclesPerYear(cycle: Cycle): number {
  switch (cycle) {
    case "weekly":
      return 52;
    case "monthly":
      return 12;
    case "yearly":
      return 1;
  }
}

/** Round to 2 decimal places (money display precision). */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Normalized cost per month for a per-cycle price. */
export function monthlyCost(price: number, cycle: Cycle): number {
  return round2((price * cyclesPerYear(cycle)) / 12);
}

/** Normalized cost per year for a per-cycle price. */
export function yearlyCost(price: number, cycle: Cycle): number {
  return round2(price * cyclesPerYear(cycle));
}

/**
 * A local, overridable rate table: how many units of `base` one unit of each
 * currency is worth. The base currency must have rate 1.
 */
export interface RateTable {
  /** The currency all rates are expressed in, e.g. "USD". */
  base: string;
  /** rate[c] = amount of `base` per 1 unit of `c`. */
  rates: Record<string, number>;
}

/**
 * Convert an amount between two currencies via the rate table.
 * Throws when either currency is missing from the table.
 */
export function convert(
  amount: number,
  from: string,
  to: string,
  table: RateTable,
): number {
  const rateFrom = table.rates[from];
  const rateTo = table.rates[to];
  if (rateFrom === undefined) {
    throw new Error(`convert: no rate for currency ${from}`);
  }
  if (rateTo === undefined) {
    throw new Error(`convert: no rate for currency ${to}`);
  }
  // from -> base -> to
  return round2((amount * rateFrom) / rateTo);
}

/** Convert an amount into the table's base currency. */
export function toBase(amount: number, currency: string, table: RateTable): number {
  return convert(amount, currency, table.base, table);
}

/** Convert an amount from the base currency into `currency`. */
export function fromBase(amount: number, currency: string, table: RateTable): number {
  return convert(amount, table.base, currency, table);
}