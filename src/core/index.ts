/**
 * The deterministic core of RenewLedger.
 *
 * Nothing in this module may touch the DOM, `window`, `document` or any
 * browser global: consumers (Preact UI, MV3 extension, renewctl CLI, editor
 * plugins) supply their own storage, clock and mail adapters.
 */

/** A clock the core receives instead of reading the wall clock. */
export interface Clock {
  /** Current time as epoch milliseconds. */
  now(): number;
}

/** The real clock. Deterministic tests inject their own. */
export const systemClock: Clock = { now: () => Date.now() };

/** Whole days between two epoch-ms instants (floor, DST-safe). */
export function daysBetween(from: number, to: number): number {
  return Math.floor((to - from) / 86_400_000);
}

export * from "./schema.js";
export * from "./money.js";
export * from "./lifecycle.js";
export * from "./capture.js";
export * from "./cancelPath.js";
export * from "./cancelAction.js";

/**
 * The smoke-test primitive: how many days remain until `deadline`
 * as seen by `clock`. Negative when the deadline has passed.
 */
export function daysUntil(clock: Clock, deadline: number): number {
  return daysBetween(clock.now(), deadline);
}

/**
 * The terminal state of every subscription: an action, not a chart.
 * Returns the nudge text a consumer can copy or mail.
 */
export function cancelNudge(name: string): string {
  return `Please cancel my ${name} subscription.`;
}