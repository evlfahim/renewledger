import { describe, expect, it } from "vitest";

import type { Subscription } from "../src/core/index.js";
import { formatCountdown, popupView } from "../src/ext/popup.js";

/**
 * Step 14: the extension popup view model. Pure functions over the core with
 * a fake clock — the Preact shell in `popupApp.tsx` is untested glue.
 */

const NOW = Date.UTC(2026, 0, 10); // 2026-01-10
const clock = { now: () => NOW };

function makeSub(overrides: Partial<Subscription> = {}): Subscription {
  return {
    id: "sub-netflix",
    name: "Netflix",
    price: 15.49,
    currency: "USD",
    cycle: "monthly",
    nextRenewal: "2026-01-15",
    cancelPath: ["Account", "Cancel Plan"],
    cancelMethod: "self-serve",
    status: "active",
    createdAt: Date.UTC(2026, 0, 1),
    ...overrides,
  };
}

describe("formatCountdown", () => {
  it("formats every countdown shape deterministically", () => {
    expect(formatCountdown(null)).toBe("no decision left");
    expect(formatCountdown(0)).toBe("due today");
    expect(formatCountdown(1)).toBe("1 day left");
    expect(formatCountdown(5)).toBe("5 days left");
    expect(formatCountdown(-1)).toBe("1 day overdue");
    expect(formatCountdown(-3)).toBe("3 days overdue");
  });
});

describe("popupView", () => {
  const netflix = makeSub({
    id: "sub-netflix",
    cancelUrl: "https://www.netflix.com/cancel",
    nextRenewal: "2026-01-15", // decision 2026-01-08 (threshold 7) -> 2 days overdue
  });
  const hulu = makeSub({
    id: "sub-hulu",
    name: "Hulu",
    // Hulu is billed through Netflix's bundle page, so it lives on the
    // netflix.com site — the test page is a netflix.com URL.
    cancelUrl: "https://www.netflix.com/account/hulu",
    nextRenewal: "2026-01-14", // decision 2026-01-07 -> 3 days overdue
  });
  const spotify = makeSub({
    id: "sub-spotify",
    name: "Spotify",
    notes: "site: spotify.com",
    nextRenewal: "2026-06-01", // decision far outside any window
  });
  const cancelled = makeSub({
    id: "sub-cancelled",
    name: "Bobby",
    cancelUrl: "https://www.netflix.com/cancel",
    status: "cancelled",
  });

  it("lists only the current site's subs due within the window, most urgent first", () => {
    const view = popupView([netflix, hulu, spotify], clock, "https://www.netflix.com/account", 7);
    expect(view.site).toBe("netflix.com");
    expect(view.rows.map((r) => r.sub.id)).toEqual(["sub-hulu", "sub-netflix"]);
    expect(view.rows[0]!.countdown).toBe("3 days overdue");
    expect(view.rows[1]!.countdown).toBe("2 days overdue");
    expect(view.rows.every((r) => r.needsDecision)).toBe(true);
  });

  it("excludes subs whose decision is outside the window", () => {
    const view = popupView([netflix, spotify], clock, "https://www.netflix.com/", 7);
    expect(view.rows.map((r) => r.sub.id)).toEqual(["sub-netflix"]);
    expect(view.siteTotal).toBe(1);
    expect(view.nothingDue).toBe(false);
    expect(view.empty).toBe(false);
  });

  it("excludes terminal states (no decision left)", () => {
    const view = popupView([netflix, cancelled], clock, "https://netflix.com/", 7);
    expect(view.rows.map((r) => r.sub.id)).toEqual(["sub-netflix"]);
    expect(view.siteTotal).toBe(2); // the cancelled sub is still on the site
  });

  it("reports nothingDue when the site has subs but none are due", () => {
    const view = popupView([spotify], clock, "https://www.spotify.com/", 7);
    expect(view.rows).toEqual([]);
    expect(view.siteTotal).toBe(1);
    expect(view.nothingDue).toBe(true);
    expect(view.empty).toBe(false);
  });

  it("reports empty when the site has no subs at all", () => {
    const view = popupView([netflix], clock, "https://example.org/", 7);
    expect(view.rows).toEqual([]);
    expect(view.site).toBe("example.org");
    expect(view.siteTotal).toBe(0);
    expect(view.empty).toBe(true);
    expect(view.nothingDue).toBe(false);
  });

  it("honors a wider window", () => {
    const view = popupView([netflix, spotify], clock, "https://www.netflix.com/", 365);
    // Spotify is on its own site, so still excluded; widen the window anyway
    // to prove the window applies to the site's own subs.
    expect(view.rows.map((r) => r.sub.id)).toEqual(["sub-netflix"]);

    const wide = popupView([netflix, spotify], clock, "https://www.spotify.com/", 365);
    expect(wide.rows.map((r) => r.sub.id)).toEqual(["sub-spotify"]);
  });

  it("includes overdue subs even with a zero-day window", () => {
    const view = popupView([netflix], clock, "https://netflix.com/", 0);
    expect(view.rows.map((r) => r.sub.id)).toEqual(["sub-netflix"]);
    expect(view.rows[0]!.daysUntilDecision).toBe(-2);
  });

  it("handles an unparseable page URL gracefully", () => {
    const view = popupView([netflix], clock, "garbage", 7);
    expect(view.site).toBeNull();
    expect(view.rows).toEqual([]);
    expect(view.empty).toBe(true);
  });

  it("counts a trialing sub's trial end as its decision date", () => {
    const trialing = makeSub({
      id: "sub-trial",
      name: "Acme",
      cancelUrl: "https://acme.com/cancel",
      status: "trialing",
      trialEndsAt: "2026-01-12", // decision 2026-01-05 -> 5 days overdue
      nextRenewal: "2026-02-12",
    });
    const view = popupView([trialing], clock, "https://acme.com/", 7);
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]!.daysUntilDecision).toBe(-5);
  });
});