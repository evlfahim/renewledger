/**
 * The cancellation path model of RenewLedger.
 *
 * Every subscription carries the exact route out: ordered clicks, an optional
 * deep link, the vendor's method (self-serve / email / chat / phone /
 * app-store), whether a prorated refund applies, and whether the benefit is
 * kept until the end of the paid period.
 *
 * `resolveCancelPath` is the single entry point: it turns a `Subscription`
 * into a `ResolvedCancelPath` with a concrete route, deterministic numbered
 * instructions and an `actionable` verdict. Pure functions only — no DOM, no
 * browser globals, no I/O.
 */

import type { CancelMethod, Subscription } from "./schema.js";
import { METHOD_DEFAULTS } from "./schema.js";

/** How the user can actually act on a cancel path. */
export const CANCEL_ROUTES = ["deep-link", "steps", "contact"] as const;
export type CancelRoute = (typeof CANCEL_ROUTES)[number];

/** A subscription's cancel path resolved into something a UI can render. */
export interface ResolvedCancelPath {
  /** Ordered clicks describing the exact path; never empty for valid subs. */
  steps: readonly string[];
  /** Deep link to the cancellation page, when the record has one. */
  deepLink?: string;
  /** The vendor's cancellation method. */
  method: CancelMethod;
  /** True when cancelling mid-period earns a prorated refund. */
  proratedRefund: boolean;
  /** True when the benefit is kept until the paid period ends. */
  keepBenefitUntil: boolean;
  /** The concrete route the user takes; `null` when nothing is actionable. */
  route: CancelRoute | null;
  /** True when at least one actionable route exists. */
  actionable: boolean;
  /** Deterministic, numbered instructions ready to render. */
  instructions: string[];
}

/**
 * Pick the route a user takes for a subscription:
 *
 * - a deep link wins (open the link, then follow the steps);
 * - otherwise self-serve means the recorded steps are the route;
 * - otherwise the route is contacting the vendor (email/chat/phone/app-store).
 */
export function resolveRoute(
  steps: readonly string[],
  deepLink: string | undefined,
  method: CancelMethod,
): CancelRoute | null {
  if (steps.length === 0) return null;
  if (deepLink !== undefined) return "deep-link";
  if (method === "self-serve") return "steps";
  return "contact";
}

/**
 * Resolve a subscription into a `ResolvedCancelPath`.
 *
 * Non-mutating: the input subscription is never touched. Flags absent from
 * the record fall back to the per-method defaults in `METHOD_DEFAULTS`
 * (e.g. App Store subscriptions are not prorated but keep the benefit until
 * the period ends).
 */
export function resolveCancelPath(sub: Subscription): ResolvedCancelPath {
  const steps = sub.cancelPath
    .map((s) => s.trim())
    .filter((s) => s !== "");
  const rawLink = sub.cancelUrl?.trim();
  const deepLink = rawLink !== undefined && rawLink !== "" ? rawLink : undefined;
  const defaults = METHOD_DEFAULTS[sub.cancelMethod];
  const proratedRefund = sub.proratedRefund ?? defaults.proratedRefund;
  const keepBenefitUntil =
    sub.keepBenefitUntil ?? defaults.keepBenefitUntil;

  const route = resolveRoute(steps, deepLink, sub.cancelMethod);

  const instructions: string[] = [];
  if (deepLink !== undefined) {
    instructions.push(`Open ${deepLink}`);
  }
  for (const step of steps) instructions.push(step);
  if (route === "contact") {
    instructions.push(`Reach support by ${sub.cancelMethod}`);
  }

  return {
    steps,
    ...(deepLink !== undefined ? { deepLink } : {}),
    method: sub.cancelMethod,
    proratedRefund,
    keepBenefitUntil,
    route,
    actionable: route !== null && instructions.length > 0,
    instructions,
  };
}

/**
 * A one-line summary of the resolved path, e.g.
 * `self-serve via deep link (3 steps); prorated refund yes; benefit kept until period end`.
 */
export function cancelPathSummary(sub: Subscription): string {
  const p = resolveCancelPath(sub);
  const route = p.route === null ? "no route" : `${p.route} (${p.steps.length} steps)`;
  const prorate = p.proratedRefund ? "prorated refund yes" : "prorated refund no";
  const keep = p.keepBenefitUntil
    ? "benefit kept until period end"
    : "benefit ends at cancel";
  return `${p.method} via ${route}; ${prorate}; ${keep}`;
}