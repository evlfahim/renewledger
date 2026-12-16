/**
 * Cancellation-path tests: ordered steps, deep links, methods, the prorated
 * and keep-benefit-until flags, and the guarantee that every subscription
 * resolves to at least one actionable path.
 */

import { describe, expect, it } from "vitest";
import {
  CANCEL_METHODS,
  METHOD_DEFAULTS,
  cancelPathSummary,
  resolveCancelPath,
  resolveRoute,
  validateSubscription,
  type Subscription,
} from "../src/core/index.js";

function sub(overrides: Partial<Subscription> = {}): Subscription {
  return {
    id: "sub-1",
    name: "TestCo",
    price: 9.99,
    currency: "USD",
    cycle: "monthly",
    nextRenewal: "2026-03-01",
    cancelPath: ["Open account settings", "Click Cancel"],
    cancelMethod: "self-serve",
    status: "active",
    createdAt: Date.parse("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

describe("resolveRoute", () => {
  it("prefers the deep link when one exists", () => {
    expect(
      resolveRoute(["Open account settings"], "https://x.test/cancel", "self-serve"),
    ).toBe("deep-link");
    // Even a contact method routes through the deep link when present.
    expect(
      resolveRoute(["Open account settings"], "https://x.test/cancel", "phone"),
    ).toBe("deep-link");
  });

  it("self-serve without a deep link uses the recorded steps", () => {
    expect(resolveRoute(["Open settings", "Click Cancel"], undefined, "self-serve")).toBe(
      "steps",
    );
  });

  it("contact methods route to the vendor", () => {
    for (const method of ["email", "chat", "phone", "app-store"] as const) {
      expect(resolveRoute(["Ask support"], undefined, method)).toBe("contact");
    }
  });

  it("no steps means no route", () => {
    expect(resolveRoute([], "https://x.test", "self-serve")).toBeNull();
    expect(resolveRoute([], undefined, "email")).toBeNull();
  });
});

describe("resolveCancelPath", () => {
  it("resolves a self-serve subscription with a deep link", () => {
    const p = resolveCancelPath(
      sub({ cancelUrl: "https://testco.test/account/cancel" }),
    );
    expect(p.route).toBe("deep-link");
    expect(p.deepLink).toBe("https://testco.test/account/cancel");
    expect(p.method).toBe("self-serve");
    expect(p.actionable).toBe(true);
    expect(p.instructions).toEqual([
      "Open https://testco.test/account/cancel",
      "Open account settings",
      "Click Cancel",
    ]);
  });

  it("resolves a self-serve subscription without a deep link to its steps", () => {
    const p = resolveCancelPath(sub());
    expect(p.route).toBe("steps");
    expect(p.deepLink).toBeUndefined();
    expect(p.actionable).toBe(true);
    expect(p.instructions).toEqual(["Open account settings", "Click Cancel"]);
  });

  it("resolves contact methods to a support route with a contact instruction", () => {
    const p = resolveCancelPath(
      sub({ cancelMethod: "email", cancelPath: ["Write to support"] }),
    );
    expect(p.route).toBe("contact");
    expect(p.actionable).toBe(true);
    expect(p.instructions).toEqual([
      "Write to support",
      "Reach support by email",
    ]);
  });

  it("app-store subscriptions resolve through the app store", () => {
    const p = resolveCancelPath(
      sub({
        cancelMethod: "app-store",
        cancelPath: ["Open Settings app", "Tap your name", "Tap Subscriptions"],
      }),
    );
    expect(p.route).toBe("contact");
    expect(p.method).toBe("app-store");
    expect(p.actionable).toBe(true);
    expect(p.instructions.at(-1)).toBe("Reach support by app-store");
  });

  it("honours explicit flags over the defaults", () => {
    const p = resolveCancelPath(
      sub({ proratedRefund: true, keepBenefitUntil: false }),
    );
    expect(p.proratedRefund).toBe(true);
    expect(p.keepBenefitUntil).toBe(false);
  });

  it("falls back to per-method defaults when flags are absent", () => {
    const selfServe = resolveCancelPath(sub({ cancelMethod: "self-serve" }));
    expect(selfServe.proratedRefund).toBe(METHOD_DEFAULTS["self-serve"].proratedRefund);
    expect(selfServe.keepBenefitUntil).toBe(
      METHOD_DEFAULTS["self-serve"].keepBenefitUntil,
    );

    const appStore = resolveCancelPath(sub({ cancelMethod: "app-store" }));
    expect(appStore.proratedRefund).toBe(false);
    expect(appStore.keepBenefitUntil).toBe(true);
  });

  it("trims blank steps and a blank deep link", () => {
    const p = resolveCancelPath(
      sub({ cancelPath: ["Open settings", "  ", "Click Cancel"], cancelUrl: "  " }),
    );
    expect(p.steps).toEqual(["Open settings", "Click Cancel"]);
    expect(p.deepLink).toBeUndefined();
    expect(p.route).toBe("steps");
  });

  it("does not mutate the input subscription", () => {
    const s = sub({ cancelPath: ["Open settings", "Click Cancel"] });
    const before = JSON.parse(JSON.stringify(s));
    resolveCancelPath(s);
    expect(JSON.parse(JSON.stringify(s))).toEqual(before);
  });

  it("is not actionable when there are no steps at all", () => {
    // Hand-built record (the validator would reject this) with no steps.
    const p = resolveCancelPath(sub({ cancelPath: [] }));
    expect(p.route).toBeNull();
    expect(p.actionable).toBe(false);
    expect(p.instructions).toEqual([]);
  });
});

describe("every subscription resolves to at least one actionable path", () => {
  it("for every valid method with steps, a route exists", () => {
    for (const method of CANCEL_METHODS) {
      const p = resolveCancelPath(sub({ cancelMethod: method }));
      expect(p.route, `method ${method}`).not.toBeNull();
      expect(p.actionable, `method ${method}`).toBe(true);
      expect(p.instructions.length, `method ${method}`).toBeGreaterThan(0);
    }
  });

  it("for every valid method with a deep link, the deep-link route exists", () => {
    for (const method of CANCEL_METHODS) {
      const p = resolveCancelPath(
        sub({ cancelMethod: method, cancelUrl: "https://example.test/cancel" }),
      );
      expect(p.route, `method ${method}`).toBe("deep-link");
      expect(p.actionable, `method ${method}`).toBe(true);
    }
  });

  it("for every method the summary is a non-empty deterministic string", () => {
    for (const method of CANCEL_METHODS) {
      const s = sub({ cancelMethod: method });
      const a = cancelPathSummary(s);
      const b = cancelPathSummary(s);
      expect(a.length).toBeGreaterThan(0);
      expect(a).toBe(b);
      expect(a).toContain(method);
    }
  });

  it("validated fixtures all resolve to an actionable path", () => {
    const fixtures: Array<Record<string, unknown>> = [
      {
        id: "f1",
        name: "Netflix",
        price: 15.49,
        currency: "USD",
        cycle: "monthly",
        nextRenewal: "2027-01-15",
        cancelPath: ["Open netflix.com/account", "Click Cancel"],
        cancelUrl: "https://www.netflix.com/account",
        cancelMethod: "self-serve",
        status: "active",
        createdAt: 0,
      },
      {
        id: "f2",
        name: "Gym",
        price: 40,
        currency: "EUR",
        cycle: "monthly",
        nextRenewal: "2027-01-01",
        cancelPath: ["Call the front desk"],
        cancelMethod: "phone",
        status: "active",
        createdAt: 0,
      },
      {
        id: "f3",
        name: "Podcast Plus",
        price: 4.99,
        currency: "USD",
        cycle: "monthly",
        nextRenewal: "2027-02-01",
        cancelPath: ["Open the App Store", "Manage subscriptions"],
        cancelMethod: "app-store",
        status: "trialing",
        trialEndsAt: "2026-12-20",
        createdAt: 0,
      },
    ];
    for (const raw of fixtures) {
      const result = validateSubscription(raw);
      expect(result.ok, JSON.stringify(result.errors)).toBe(true);
      const p = resolveCancelPath(result.value!);
      expect(p.actionable, String(raw["name"])).toBe(true);
      expect(p.route).not.toBeNull();
    }
  });
});

describe("cancelPathSummary", () => {
  it("describes method, route, proration and benefit retention", () => {
    const summary = cancelPathSummary(
      sub({
        cancelUrl: "https://testco.test/cancel",
        proratedRefund: true,
        keepBenefitUntil: true,
      }),
    );
    expect(summary).toBe(
      "self-serve via deep-link (2 steps); prorated refund yes; benefit kept until period end",
    );
  });

  it("describes the no-proration, no-keep case", () => {
    const summary = cancelPathSummary(
      sub({ proratedRefund: false, keepBenefitUntil: false }),
    );
    expect(summary).toBe(
      "self-serve via steps (2 steps); prorated refund no; benefit ends at cancel",
    );
  });
});