/**
 * The demo seed data for `renewctl seed`.
 *
 * A fixed, deterministic set of subscriptions covering every lifecycle
 * status, all three cycles and two currencies, with renewal dates computed
 * relative to the injected clock so the demo ledger always shows a realistic
 * mix of "due now", "upcoming" and "no decision" entries.
 */

import type { Clock, Subscription } from "../core/index.js";
import { toIsoDate } from "../core/index.js";

const DAY_MS = 86_400_000;

/** `toIsoDate(now + days)` — a renewal date relative to the clock. */
function rel(clock: Clock, days: number): string {
  return toIsoDate(clock.now() + days * DAY_MS);
}

/**
 * Build the demo subscriptions for `clock`. Pure: same clock in, same
 * records out.
 */
export function demoSubscriptions(clock: Clock): Subscription[] {
  const now = clock.now();
  return [
    {
      id: "sub-demo-netflix",
      name: "Netflix",
      price: 15.49,
      currency: "USD",
      cycle: "monthly",
      nextRenewal: rel(clock, 4),
      cancelPath: ["Profile", "Account", "Cancel Membership"],
      cancelUrl: "https://www.netflix.com/cancelplan",
      cancelMethod: "self-serve",
      status: "active",
      keepBenefitUntil: true,
      notes: "Demo: renews in a few days — a good 'needs a decision' example.",
      createdAt: now,
    },
    {
      id: "sub-demo-acme-cloud",
      name: "Acme Cloud",
      price: 99,
      currency: "EUR",
      cycle: "yearly",
      nextRenewal: rel(clock, 168),
      cancelPath: ["Settings", "Billing", "Downgrade"],
      cancelMethod: "email",
      status: "active",
      proratedRefund: true,
      notes: "Demo: annual billing — decision lands ~30 days before renewal.",
      createdAt: now,
    },
    {
      id: "sub-demo-trial",
      name: "Trially Pro",
      price: 8.99,
      currency: "USD",
      cycle: "monthly",
      nextRenewal: rel(clock, 12),
      trialEndsAt: rel(clock, 9),
      cancelPath: ["Dashboard", "Settings", "Manage plan"],
      cancelUrl: "https://trially.example/settings/billing",
      cancelMethod: "self-serve",
      status: "trialing",
      notes: "Demo: mid-trial — cancel deliberately before the charge.",
      createdAt: now,
    },
    {
      id: "sub-demo-podcast",
      name: "Deep Cuts Podcast",
      price: 3.5,
      currency: "GBP",
      cycle: "weekly",
      nextRenewal: rel(clock, 2),
      cancelPath: ["Support", "Send message"],
      cancelMethod: "email",
      status: "expiring",
      notes: "Demo: expiring — the decision date has already passed.",
      createdAt: now,
    },
    {
      id: "sub-demo-gym",
      name: "Riverside Gym",
      price: 39,
      currency: "USD",
      cycle: "monthly",
      nextRenewal: rel(clock, 21),
      cancelPath: ["Front desk", "Membership", "Pause"],
      cancelMethod: "phone",
      status: "cancelled-at-period-end",
      keepBenefitUntil: true,
      notes: "Demo: cancelled at period end — benefit kept until the paid period ends.",
      createdAt: now,
    },
    {
      id: "sub-demo-newsstand",
      name: "The Newsstand",
      price: 12,
      currency: "USD",
      cycle: "monthly",
      nextRenewal: rel(clock, 30),
      cancelPath: ["App Store", "Subscriptions", "The Newsstand"],
      cancelMethod: "app-store",
      status: "paused",
      notes: "Demo: paused via the App Store — no decision needed while paused.",
      createdAt: now,
    },
  ];
}