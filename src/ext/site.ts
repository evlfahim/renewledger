/**
 * The extension's site matching: which subscriptions belong to the site the
 * user is on.
 *
 * Pure functions over URLs and subscriptions — no DOM, no browser globals.
 * The popup calls `matchSubsForSite` with the active tab's URL; the
 * "capture this billing page" action calls `billingPageUrl` to record the
 * page URL on the subscription.
 */

import type { Subscription } from "../core/index.js";

/**
 * A small local table of public suffixes that are longer than two labels.
 * Enough for the common cases without pulling in the full Public Suffix
 * List; anything not listed falls back to "last two labels".
 */
const MULTI_LABEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk",
  "co.jp", "or.jp", "ne.jp",
  "co.nz", "co.za", "com.au", "net.au", "org.au",
  "com.br", "com.ar", "com.mx", "com.tr", "com.cn", "com.hk", "com.sg",
  "co.in", "co.kr", "co.il",
]);

/**
 * The registrable domain of a URL: the host minus a leading `www.` and minus
 * the public suffix (`www.netflix.com` -> `netflix.com`,
 * `billing.example.co.uk` -> `example.co.uk`). `null` for URLs without a
 * parseable host.
 */
export function siteDomain(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  const labels = host.toLowerCase().split(".").filter((l) => l !== "");
  if (labels.length === 0) return null;
  // Strip a leading `www.` so `www.netflix.com` and `netflix.com` agree.
  if (labels.length > 2 && labels[0] === "www") labels.shift();
  if (labels.length <= 2) return labels.join(".");
  // Check the last two labels against the local public-suffix table. The
  // registrable domain is the suffix plus one more label — but only when the
  // host has that label to give (a bare `example.co.uk` host has none, so it
  // stays as-is). When the suffix is not in the table it is a single-label
  // TLD (`com`, `org`, ...), so the suffix is one label and the registrable
  // domain is the last two (`billing.hulu.com` -> `hulu.com`).
  const lastTwo = labels.slice(-2).join(".");
  const suffixLen = MULTI_LABEL_SUFFIXES.has(lastTwo) ? 2 : 1;
  if (labels.length <= suffixLen) return labels.join(".");
  return labels.slice(-(suffixLen + 1)).join(".");
}

/**
 * True when a subscription belongs to the site: its `cancelUrl` host matches
 * the page's registrable domain, or its notes carry a `site:` marker naming
 * the domain.
 */
export function subMatchesSite(sub: Subscription, pageUrl: string): boolean {
  const domain = siteDomain(pageUrl);
  if (domain === null) return false;

  if (sub.cancelUrl !== undefined) {
    const cancelDomain = siteDomain(sub.cancelUrl);
    if (cancelDomain !== null && cancelDomain === domain) return true;
  }

  if (sub.notes !== undefined) {
    const m = /(?:^|\n)\s*site:\s*(\S+)/i.exec(sub.notes);
    if (m !== null) {
      // The marker may be a bare domain (`site: hulu.com`) or a full URL;
      // reduce it to its registrable domain either way.
      const marker = m[1]!;
      const markerDomain = marker.includes("://")
        ? siteDomain(marker)
        : siteDomain(`https://${marker}`);
      if (markerDomain === domain) return true;
    }
  }

  return false;
}

/**
 * The subscriptions that belong to the site, sorted by id. Non-mutating.
 */
export function matchSubsForSite(
  subs: readonly Subscription[],
  pageUrl: string,
): Subscription[] {
  return subs
    .filter((sub) => subMatchesSite(sub, pageUrl))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * The billing-page URL to record on a subscription: the page URL itself,
 * normalized to `origin + pathname` (query and hash dropped so the recorded
 * URL is stable). `null` when the URL is not parseable.
 */
export function billingPageUrl(pageUrl: string): string | null {
  try {
    const u = new URL(pageUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    // Normalize to origin + pathname, dropping query and hash so the recorded
    // URL is stable, and strip a leading `www.` so the recorded URL matches
    // the site marker.
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    return `https://${host}${u.pathname}`;
  } catch {
    return null;
  }
}

/**
 * Record the billing page on a subscription: set `cancelUrl` when it has none
 * and append a `site: <domain>` marker to its notes. Non-mutating.
 */
export function attachBillingPage(
  sub: Subscription,
  pageUrl: string,
): Subscription {
  const url = billingPageUrl(pageUrl);
  if (url === null) return sub;
  const domain = siteDomain(pageUrl);
  const next: Subscription = { ...sub };
  if (next.cancelUrl === undefined || next.cancelUrl.trim() === "") {
    next.cancelUrl = url;
  }
  const marker = domain === null ? "" : `site: ${domain}`;
  if (marker !== "" && !(next.notes ?? "").includes(marker)) {
    next.notes =
      next.notes === undefined || next.notes.trim() === ""
        ? marker
        : `${next.notes.trim()}\n${marker}`;
  }
  return next;
}