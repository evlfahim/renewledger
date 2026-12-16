import { describe, expect, it } from "vitest";

import type { Subscription } from "../src/core/index.js";
import {
  attachBillingPage,
  billingPageUrl,
  matchSubsForSite,
  siteDomain,
  subMatchesSite,
} from "../src/ext/site.js";

/**
 * Step 14: the extension's site matching. Pure functions over URLs and
 * subscriptions — no DOM, no chrome APIs.
 */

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

describe("siteDomain", () => {
  it("reduces a host to its registrable domain", () => {
    expect(siteDomain("https://www.netflix.com/watch/123")).toBe("netflix.com");
    expect(siteDomain("https://netflix.com")).toBe("netflix.com");
    expect(siteDomain("https://billing.example.co.uk/x")).toBe("example.co.uk");
  });

  it("is case-insensitive", () => {
    expect(siteDomain("https://WWW.HULU.COM/")).toBe("hulu.com");
  });

  it("returns null for unparseable URLs", () => {
    expect(siteDomain("not a url")).toBeNull();
    expect(siteDomain("")).toBeNull();
  });
});

describe("subMatchesSite", () => {
  it("matches when the cancelUrl host is on the page's domain", () => {
    const sub = makeSub({ cancelUrl: "https://www.netflix.com/cancel" });
    expect(subMatchesSite(sub, "https://www.netflix.com/account")).toBe(true);
    expect(subMatchesSite(sub, "https://netflix.com/")).toBe(true);
  });

  it("does not match a different domain", () => {
    const sub = makeSub({ cancelUrl: "https://www.netflix.com/cancel" });
    expect(subMatchesSite(sub, "https://www.hulu.com/")).toBe(false);
  });

  it("matches via a site: marker in the notes", () => {
    const sub = makeSub({ notes: "captured from the billing email\nsite: hulu.com" });
    expect(subMatchesSite(sub, "https://billing.hulu.com/plans")).toBe(true);
    expect(subMatchesSite(sub, "https://netflix.com/")).toBe(false);
  });

  it("matches when either signal hits", () => {
    const sub = makeSub({
      cancelUrl: "https://spotify.com/account",
      notes: "site: spotify.com",
    });
    expect(subMatchesSite(sub, "https://open.spotify.com/")).toBe(true);
  });

  it("never matches an unparseable page URL", () => {
    const sub = makeSub({ cancelUrl: "https://netflix.com/cancel" });
    expect(subMatchesSite(sub, "garbage")).toBe(false);
  });
});

describe("matchSubsForSite", () => {
  it("returns only the site's subscriptions, sorted by id", () => {
    const a = makeSub({ id: "b-sub", cancelUrl: "https://b.com/x" });
    const b = makeSub({ id: "a-sub", cancelUrl: "https://a.com/x" });
    const c = makeSub({ id: "c-sub", notes: "site: c.com" });
    const matched = matchSubsForSite([c, b, a], "https://a.com/billing");
    expect(matched.map((s) => s.id)).toEqual(["a-sub"]);
  });

  it("returns an empty list for an unknown site", () => {
    const sub = makeSub({ cancelUrl: "https://netflix.com/cancel" });
    expect(matchSubsForSite([sub], "https://example.org/")).toEqual([]);
  });
});

describe("billingPageUrl", () => {
  it("normalizes to origin + pathname, dropping query and hash", () => {
    expect(billingPageUrl("https://netflix.com/account/billing?ref=x#top")).toBe(
      "https://netflix.com/account/billing",
    );
  });

  it("rejects non-http(s) URLs and garbage", () => {
    expect(billingPageUrl("chrome://extensions/")).toBeNull();
    expect(billingPageUrl("mailto:a@b.c")).toBeNull();
    expect(billingPageUrl("nope")).toBeNull();
  });
});

describe("attachBillingPage", () => {
  it("sets cancelUrl when absent and appends the site marker", () => {
    const sub = makeSub();
    const updated = attachBillingPage(sub, "https://www.netflix.com/account/billing");
    expect(updated.cancelUrl).toBe("https://netflix.com/account/billing");
    expect(updated.notes).toBe("site: netflix.com");
    // Non-mutating.
    expect(sub.cancelUrl).toBeUndefined();
    expect(sub.notes).toBeUndefined();
  });

  it("keeps an existing cancelUrl and does not duplicate the marker", () => {
    const sub = makeSub({
      cancelUrl: "https://netflix.com/cancel",
      notes: "site: netflix.com",
    });
    const updated = attachBillingPage(sub, "https://netflix.com/account");
    expect(updated.cancelUrl).toBe("https://netflix.com/cancel");
    expect(updated.notes).toBe("site: netflix.com");
  });

  it("appends the marker below existing notes", () => {
    const sub = makeSub({ notes: "billed via app store" });
    const updated = attachBillingPage(sub, "https://hulu.com/plans");
    expect(updated.notes).toBe("billed via app store\nsite: hulu.com");
  });

  it("is a no-op for unparseable URLs", () => {
    const sub = makeSub();
    expect(attachBillingPage(sub, "garbage")).toEqual(sub);
  });
});