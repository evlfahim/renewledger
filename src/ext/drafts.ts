/**
 * The pending capture drafts of the extension (step 16).
 *
 * The popup's "capture this billing page" button sends the current tab URL to
 * the background service worker, which turns it into a pending capture draft
 * and stores it in IndexedDB. The draft is a `Subscription` in waiting: it
 * carries everything the capture parser would have extracted from a
 * confirmation email (merchant, price, currency, cycle, renewal date) plus
 * the billing page URL, and it waits until the user confirms it in the app.
 *
 * Pure functions only — no DOM, no browser globals, no chrome APIs. The
 * background worker and the popup both consume them.
 */

import type { Clock, Subscription } from "../core/index.js";
import { siteDomain } from "./site.js";

/** Where a pending draft came from. */
export const DRAFT_SOURCES = ["billing-page", "email"] as const;
export type DraftSource = (typeof DRAFT_SOURCES)[number];

/** A pending capture draft: a subscription in waiting, plus its provenance. */
export interface PendingDraft {
  /** Stable, non-empty identifier (also the key it is stored under). */
  id: string;
  /** The draft subscription, ready to be confirmed into the ledger. */
  sub: Subscription;
  /** The billing page URL the draft was captured from, when there is one. */
  pageUrl?: string;
  /** Where the draft came from. */
  source: DraftSource;
  /** When the draft was created (epoch ms). */
  createdAt: number;
}

/** Options for `draftFromBillingPage`. */
export interface BillingPageDraftOptions {
  /** The injected clock; drives `createdAt`. */
  clock: Clock;
  /**
   * The subscription the page belongs to. When given, the draft is a
   * confirmation of that subscription (its id is reused so confirming the
   * draft updates the existing record instead of duplicating it).
   */
  sub?: Subscription;
  /** Merchant name for a brand-new draft; defaults to the page's domain. */
  name?: string;
  /** Price per cycle; defaults to 0 until the user fills it in. */
  price?: number;
  /** ISO-4217 currency code; defaults to "USD". */
  currency?: string;
  /** Billing cycle; defaults to "monthly". */
  cycle?: Subscription["cycle"];
  /** Next renewal date; defaults to one month after today. */
  nextRenewal?: string;
}

/**
 * Build a pending capture draft from a billing page URL.
 *
 * Deterministic: the same inputs always yield the same draft. The draft's
 * `cancelUrl` is the page URL itself (normalized by `billingPageUrl`) and its
 * notes carry a `site: <domain>` marker, so the draft matches the site the
 * same way a captured subscription does.
 */
export function draftFromBillingPage(
  pageUrl: string,
  opts: BillingPageDraftOptions,
): PendingDraft {
  const domain = siteDomain(pageUrl);
  const name =
    opts.name ?? (domain === null ? "Untitled subscription" : domain);
  const createdAt = opts.clock.now();
  const nextRenewal =
    opts.nextRenewal ?? defaultNextRenewal(createdAt);

  const base: Subscription = opts.sub ?? {
    id: draftId(name, createdAt),
    name,
    price: opts.price ?? 0,
    currency: (opts.currency ?? "USD").toUpperCase(),
    cycle: opts.cycle ?? "monthly",
    nextRenewal,
    cancelPath: ["Account", "Billing", "Cancel"],
    cancelMethod: "self-serve",
    status: "active",
    createdAt,
  };

  const sub: Subscription = { ...base };
  // The billing page is the deep link to the cancel path: record it unless
  // the subscription already carries one.
  if (sub.cancelUrl === undefined || sub.cancelUrl.trim() === "") {
    sub.cancelUrl = pageUrl;
  }
  const marker = domain === null ? "" : `site: ${domain}`;
  if (marker !== "" && !(sub.notes ?? "").includes(marker)) {
    sub.notes =
      sub.notes === undefined || sub.notes.trim() === ""
        ? marker
        : `${sub.notes.trim()}\n${marker}`;
  }

  const draft: PendingDraft = {
    id: sub.id,
    sub,
    source: "billing-page",
    createdAt,
  };
  if (domain !== null) draft.pageUrl = pageUrl;
  return draft;
}

/**
 * The draft id for a brand-new capture: `draft-<slug>-<epoch ms>`. The epoch
 * suffix keeps two captures of the same merchant distinct.
 */
export function draftId(name: string, createdAt: number): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `draft-${slug === "" ? "unnamed" : slug}-${createdAt}`;
}

/**
 * The default next renewal for a brand-new draft: one month after `now`
 * (clamped to the shorter month, so Jan 31 -> Feb 28/29).
 */
export function defaultNextRenewal(now: number): string {
  const d = new Date(now);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  const daysInMonth = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
  ).getUTCDate();
  d.setUTCDate(Math.min(day, daysInMonth));
  return d.toISOString().slice(0, 10);
}

/**
 * Confirm a pending draft into the ledger: persist its subscription and
 * remove the draft. Returns the stored subscription.
 */
export async function confirmDraft(
  store: {
    put(sub: Subscription): Promise<void>;
    removeDraft(id: string): Promise<boolean>;
  },
  draft: PendingDraft,
): Promise<Subscription> {
  await store.put(draft.sub);
  await store.removeDraft(draft.id);
  return draft.sub;
}

/**
 * Discard a pending draft. Returns true when a draft was removed.
 */
export async function discardDraft(
  store: { removeDraft(id: string): Promise<boolean> },
  id: string,
): Promise<boolean> {
  return store.removeDraft(id);
}