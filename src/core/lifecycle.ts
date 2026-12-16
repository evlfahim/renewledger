/**
 * The lifecycle state machine of RenewLedger.
 *
 *   trialing -> active -> expiring -> cancelled-at-period-end -> cancelled
 *                    \-> paused (from active/expiring/trialing) -> active
 *
 * Pure functions only — no DOM, no browser globals, no I/O. Every rule is
 * driven by an injected `Clock`, so transitions are deterministic and testable
 * (including leap-month and annual billing edges).
 *
 * `expiring` is the "a decision is due" state: a subscription whose decision
 * date (trial end or renewal, minus the reminder threshold) has arrived.
 */

import type { Clock } from "./index.js";
import type { IsoDate, Status, Subscription } from "./schema.js";
import { parseIsoDate, toIsoDate } from "./money.js";

/** Events that move a subscription between lifecycle statuses. */
export const LIFECYCLE_EVENTS = [
  /** The trial ended; the subscription starts (or resumes) billing. */
  "trial-ended",
  /** The user asked to cancel; the period runs out first. */
  "cancel-requested",
  /** The paid period ended after a cancel request. */
  "period-ended",
  /** The user paused the subscription. */
  "pause",
  /** The user resumed a paused subscription. */
  "resume",
] as const;
export type LifecycleEvent = (typeof LIFECYCLE_EVENTS)[number];

/** Which statuses each event may fire from. */
export const TRANSITIONS: Record<LifecycleEvent, readonly Status[]> = {
  "trial-ended": ["trialing"],
  "cancel-requested": ["trialing", "active", "expiring"],
  "period-ended": ["cancelled-at-period-end"],
  pause: ["trialing", "active", "expiring"],
  resume: ["paused"],
};

/** True when `event` may fire from status `from`. */
export function canTransition(from: Status, event: LifecycleEvent): boolean {
  return TRANSITIONS[event].includes(from);
}

/**
 * Apply an event to a subscription, returning a NEW subscription with the
 * updated status. Non-mutating; throws when the transition is illegal.
 */
export function applyEvent(
  sub: Subscription,
  event: LifecycleEvent,
): Subscription {
  if (!canTransition(sub.status, event)) {
    throw new Error(
      `applyEvent: cannot apply "${event}" to a ${sub.status} subscription`,
    );
  }
  let status: Status;
  switch (event) {
    case "trial-ended":
      status = "active";
      break;
    case "cancel-requested":
      status = "cancelled-at-period-end";
      break;
    case "period-ended":
      status = "cancelled";
      break;
    case "pause":
      status = "paused";
      break;
    case "resume":
      status = "active";
      break;
  }
  return { ...sub, status };
}

/**
 * The date a decision is due: `thresholdDays` before the trial end (when the
 * subscription is trialing) or before the next renewal. `null` for terminal
 * states where no decision remains (cancelled, paused, cancelled-at-period-end).
 *
 * When the subscription carries its own `reminderThresholdDays`, that value
 * wins over the passed-in `thresholdDays`.
 */
export function decisionDate(
  sub: Subscription,
  thresholdDays: number,
): IsoDate | null {
  if (sub.status === "cancelled" || sub.status === "paused") return null;
  if (sub.status === "cancelled-at-period-end") return null;

  const effective = sub.reminderThresholdDays ?? thresholdDays;
  const target: IsoDate | undefined =
    sub.status === "trialing" && sub.trialEndsAt !== undefined
      ? sub.trialEndsAt
      : sub.nextRenewal;
  if (target === undefined) return null;

  const t = parseIsoDate(target) - effective * 86_400_000;
  return toIsoDate(t);
}

/**
 * Whole days until the decision date as seen by `clock`. Negative when the
 * decision date has already passed. `null` when no decision remains
 * (cancelled, paused, cancelled-at-period-end, or a non-trialing subscription
 * without a trial still decides on its renewal — only the terminal states
 * return null).
 */
export function daysUntilDecision(
  sub: Subscription,
  clock: Clock,
  thresholdDays: number,
): number | null {
  const decision = decisionDate(sub, thresholdDays);
  if (decision === null) return null;
  const decisionMs = parseIsoDate(decision);
  return Math.floor((decisionMs - clock.now()) / 86_400_000);
}

/**
 * Derive the status a subscription *should* have right now:
 *
 * - terminal states (cancelled, paused, cancelled-at-period-end) are kept;
 * - a trialing subscription whose trial has ended becomes `active`;
 * - an active/trialing subscription inside the decision window becomes
 *   `expiring` (trialing stays `trialing` until the trial ends, then the
 *   window applies to the renewal).
 */
export function deriveStatus(
  sub: Subscription,
  clock: Clock,
  thresholdDays: number,
): Status {
  switch (sub.status) {
    case "cancelled":
    case "paused":
    case "cancelled-at-period-end":
      return sub.status;
    case "trialing": {
      if (sub.trialEndsAt === undefined) return "trialing";
      const today = toIsoDate(clock.now());
      if (today < sub.trialEndsAt) return "trialing";
      // Trial ended: fall through to the expiring check on the renewal.
      const renewalDecision = parseIsoDate(sub.nextRenewal) - thresholdDays * 86_400_000;
      const todayMs = parseIsoDate(today);
      return todayMs >= renewalDecision ? "expiring" : "active";
    }
    case "active":
    case "expiring": {
      const decision = decisionDate(sub, thresholdDays);
      if (decision === null) return sub.status;
      const today = toIsoDate(clock.now());
      return today >= decision ? "expiring" : "active";
    }
  }
}

/** True when a decision is due now (inside the reminder window) or overdue. */
export function needsDecision(
  sub: Subscription,
  clock: Clock,
  thresholdDays: number,
): boolean {
  const days = daysUntilDecision(sub, clock, thresholdDays);
  return days !== null && days <= 0;
}