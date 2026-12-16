/**
 * The extension's popup view model: pure functions over the DOM-free core.
 *
 * The popup lists the subscriptions due within N days on the site the user is
 * on, plus a "capture this billing page" action. Everything here is a pure
 * function of (subscriptions, clock, threshold, page URL) so the popup shell
 * stays thin and the tests assert the view model directly.
 */

import {
  daysUntilDecision,
  type Clock,
  type Subscription,
} from "../core/index.js";
import { DEFAULT_THRESHOLD_DAYS, effectiveThreshold } from "../ui/view.js";
import { matchSubsForSite, siteDomain } from "./site.js";

/** One row of the popup list. */
export interface PopupRow {
  sub: Subscription;
  /** Days until the decision date; `null` for terminal states. */
  daysUntilDecision: number | null;
  /** True when the decision is due now or overdue. */
  needsDecision: boolean;
  /** One-line countdown label, e.g. `3 days left`, `due today`, `2 days overdue`. */
  countdown: string;
}

/** The popup's rendered state. */
export interface PopupView {
  /** The site (registrable domain) the popup is showing, or `null`. */
  site: string | null;
  /** Subscriptions on this site due within `withinDays` days, sorted by urgency. */
  rows: PopupRow[];
  /** How many subscriptions exist on this site in total. */
  siteTotal: number;
  /** True when the site has subscriptions but none are due in the window. */
  nothingDue: boolean;
  /** True when the site has no subscriptions at all. */
  empty: boolean;
}

/**
 * Format a countdown for display: `3 days left`, `due today`, `2 days overdue`,
 * `no decision left`.
 */
export function formatCountdown(days: number | null): string {
  if (days === null) return "no decision left";
  if (days === 0) return "due today";
  if (days === 1) return "1 day left";
  if (days > 1) return `${days} days left`;
  if (days === -1) return "1 day overdue";
  return `${-days} days overdue`;
}

/**
 * Build the popup view: subscriptions on the page's site whose decision is due
 * within `withinDays` days (overdue included), sorted most-urgent first.
 *
 * `withinDays` counts forward from today; a subscription already inside its
 * reminder window (negative days) always counts as due.
 */
export function popupView(
  subs: readonly Subscription[],
  clock: Clock,
  pageUrl: string,
  withinDays: number = DEFAULT_THRESHOLD_DAYS,
): PopupView {
  const onSite = matchSubsForSite(subs, pageUrl);
  const rows: PopupRow[] = [];
  for (const sub of onSite) {
    // A subscription's own reminder threshold wins over the popup default.
    const days = daysUntilDecision(
      sub,
      clock,
      effectiveThreshold(sub, DEFAULT_THRESHOLD_DAYS),
    );
    if (days === null) continue;
    // The window counts forward from today; a subscription already inside its
    // reminder window (negative days) always counts as due, even when the
    // popup was opened with a zero-day window.
    if (days > withinDays && days > 0) continue;
    rows.push({
      sub,
      daysUntilDecision: days,
      needsDecision: days <= 0,
      countdown: formatCountdown(days),
    });
  }
  rows.sort((a, b) => {
    const da = a.daysUntilDecision ?? Number.MAX_SAFE_INTEGER;
    const db = b.daysUntilDecision ?? Number.MAX_SAFE_INTEGER;
    if (da !== db) return da - db;
    return a.sub.id.localeCompare(b.sub.id);
  });

  const site = siteOf(pageUrl);
  return {
    site,
    rows,
    siteTotal: onSite.length,
    nothingDue: onSite.length > 0 && rows.length === 0,
    empty: onSite.length === 0,
  };
}

/** The registrable domain of a page URL, or `null` when unparseable. */
function siteOf(pageUrl: string): string | null {
  return siteDomain(pageUrl);
}