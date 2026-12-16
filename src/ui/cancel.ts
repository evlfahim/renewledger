/**
 * The cancel view model (step 12): the terminal actions of the app.
 *
 * Pure functions over the DOM-free core (`applyEvent`, `buildCancelActions`,
 * `LedgerStore`, `Clock`): the Preact components in `app.tsx` are a thin shell
 * over these, and `test/cancelUi.test.ts` asserts them directly with a fake
 * clock and an in-memory Dexie store.
 *
 * The four terminal actions:
 *
 * 1. `cancelActionsFor` — the prefilled mailto, the copyable nudge text and
 *    the .ics reminder for one subscription (one-click cancel);
 * 2. `toggleCancelAtPeriodEnd` — flip a subscription between its live status
 *    and `cancelled-at-period-end` through the lifecycle state machine,
 *    returning the previous status so the UI can offer an undo;
 * 3. `undoCancelAtPeriodEnd` — restore the previous status (the undo half of
 *    the toggle);
 * 4. `setReminderThreshold` — persist a per-subscription reminder threshold
 *    (or clear it back to the app default).
 */

import {
  applyEvent,
  buildCancelActions,
  type CancelActions,
  type Clock,
  type Status,
  type Subscription,
} from "../core/index.js";
import type { LedgerStore } from "../store/browser.js";
import { DEFAULT_THRESHOLD_DAYS } from "./view.js";

/** The vendor email used for the prefilled cancel mailto. */
export const VENDOR_EMAIL = "support@renewledger.local";

/** The result of toggling "cancel at period end". */
export interface ToggleResult {
  /** The subscription as it is now stored. */
  sub: Subscription;
  /** The status the subscription had before the toggle (for the undo). */
  previousStatus: Status;
  /** True when the toggle cancelled the sub (vs. undoing a cancel). */
  cancelled: boolean;
}

/**
 * Build the three cancel actions (mailto, nudge text, .ics reminder) for one
 * subscription. The reminder threshold is the subscription's own value when
 * set, otherwise the app default.
 */
export function cancelActionsFor(
  sub: Subscription,
  clock: Clock,
  defaultThresholdDays: number = DEFAULT_THRESHOLD_DAYS,
): CancelActions {
  return buildCancelActions(sub, {
    clock,
    email: VENDOR_EMAIL,
    thresholdDays: sub.reminderThresholdDays ?? defaultThresholdDays,
  });
}

/**
 * Toggle "cancel at period end" for a subscription and persist the result.
 *
 * - When the sub is live (trialing/active/expiring) it becomes
 *   `cancelled-at-period-end` via the `cancel-requested` event;
 * - when it is already `cancelled-at-period-end` the toggle undoes the
 *   request: the status goes back to `previousStatus` when supplied, else
 *   `active`.
 *
 * Returns the stored subscription plus the previous status so the UI can show
 * an undo affordance. Throws when the transition is illegal (e.g. a fully
 * cancelled or paused sub).
 */
export async function toggleCancelAtPeriodEnd(
  store: LedgerStore,
  sub: Subscription,
  previousStatus?: Status,
): Promise<ToggleResult> {
  let next: Subscription;
  let cancelled: boolean;
  if (sub.status === "cancelled-at-period-end") {
    next = { ...sub, status: previousStatus ?? "active" };
    cancelled = false;
  } else {
    next = applyEvent(sub, "cancel-requested");
    cancelled = true;
  }
  await store.put(next);
  return { sub: next, previousStatus: sub.status, cancelled };
}

/**
 * Undo a "cancel at period end" toggle: restore `previousStatus` and persist.
 * Non-mutating on the input; throws when the sub is not currently
 * `cancelled-at-period-end`.
 */
export async function undoCancelAtPeriodEnd(
  store: LedgerStore,
  sub: Subscription,
  previousStatus: Status,
): Promise<Subscription> {
  if (sub.status !== "cancelled-at-period-end") {
    throw new Error(
      `undoCancelAtPeriodEnd: ${sub.name} is ${sub.status}, not cancelled-at-period-end`,
    );
  }
  const next: Subscription = { ...sub, status: previousStatus };
  await store.put(next);
  return next;
}

/**
 * Set (or clear, with `undefined`) a subscription's reminder threshold and
 * persist the result. Returns the stored subscription.
 */
export async function setReminderThreshold(
  store: LedgerStore,
  sub: Subscription,
  days: number | undefined,
): Promise<Subscription> {
  const next: Subscription = { ...sub };
  if (days === undefined) delete next.reminderThresholdDays;
  else next.reminderThresholdDays = days;
  await store.put(next);
  return next;
}