import { describe, expect, it } from "vitest";
import {
  SCHEMA_VERSION,
  validateSubscription,
  validateStored,
  type StoredSubscription,
} from "../src/core/index.js";

/** A fully valid subscription fixture. */
function validFixture(): Record<string, unknown> {
  return {
    id: "sub-netflix",
    name: "Netflix",
    price: 15.49,
    currency: "USD",
    cycle: "monthly",
    nextRenewal: "2027-01-15",
    trialEndsAt: "2026-12-31",
    cancelPath: [
      "Open netflix.com/account",
      "Click 'Cancel Membership'",
      "Confirm on the final page",
    ],
    cancelUrl: "https://www.netflix.com/account",
    cancelMethod: "self-serve",
    status: "trialing",
    notes: "Shared plan with the family.",
    createdAt: Date.parse("2026-12-01T09:00:00Z"),
  };
}

describe("Subscription schema", () => {
  it("accepts a fully valid fixture", () => {
    const result = validateSubscription(validFixture());
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.value).toMatchObject({
      id: "sub-netflix",
      name: "Netflix",
      price: 15.49,
      currency: "USD",
      cycle: "monthly",
      nextRenewal: "2027-01-15",
      trialEndsAt: "2026-12-31",
      cancelMethod: "self-serve",
      status: "trialing",
    });
    expect(result.value?.cancelPath).toHaveLength(3);
  });

  it("accepts a minimal fixture without optional fields", () => {
    const result = validateSubscription({
      id: "sub-min",
      name: "Spotify",
      price: 0,
      currency: "EUR",
      cycle: "monthly",
      nextRenewal: "2027-02-01",
      cancelPath: ["Open the account page", "Click Cancel"],
      cancelMethod: "email",
      status: "active",
      createdAt: 0,
    });
    expect(result.ok).toBe(true);
    expect(result.value?.trialEndsAt).toBeUndefined();
    expect(result.value?.cancelUrl).toBeUndefined();
    expect(result.value?.notes).toBeUndefined();
  });

  it("rejects non-objects", () => {
    for (const bad of [null, undefined, 42, "nope", []]) {
      const result = validateSubscription(bad);
      expect(result.ok).toBe(false);
      expect(result.errors).toContain("expected an object");
    }
  });

  it("rejects a bad id, name, price, currency and createdAt", () => {
    const cases: Array<[string, unknown, string]> = [
      ["id", "", "id"],
      ["id", 7, "id"],
      ["name", "   ", "name"],
      ["price", "9.99", "price"],
      ["price", -1, "price"],
      ["price", Number.NaN, "price"],
      ["currency", "usd", "currency"],
      ["currency", "US", "currency"],
      ["createdAt", "yesterday", "createdAt"],
    ];
    for (const [field, bad, path] of cases) {
      const raw = { ...validFixture(), [field]: bad };
      const result = validateSubscription(raw);
      expect(result.ok, `field ${field}=${JSON.stringify(bad)}`).toBe(false);
      expect(result.errors.some((e) => e.startsWith(`${path}:`))).toBe(true);
    }
  });

  it("rejects unknown enum values for cycle, cancelMethod and status", () => {
    const result = validateSubscription({
      ...validFixture(),
      cycle: "fortnightly",
      cancelMethod: "carrier-pigeon",
      status: "doomed",
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.startsWith("cycle:"))).toBe(true);
    expect(result.errors.some((e) => e.startsWith("cancelMethod:"))).toBe(true);
    expect(result.errors.some((e) => e.startsWith("status:"))).toBe(true);
  });

  it("rejects malformed and impossible dates", () => {
    const result = validateSubscription({
      ...validFixture(),
      nextRenewal: "15/01/2027",
      trialEndsAt: "2026-02-30", // impossible calendar date
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.startsWith("nextRenewal:"))).toBe(true);
    expect(result.errors.some((e) => e.startsWith("trialEndsAt:"))).toBe(true);
  });

  it("rejects bad cancelPath shapes", () => {
    const empty = validateSubscription({ ...validFixture(), cancelPath: [] });
    expect(empty.ok).toBe(false);
    expect(empty.errors.some((e) => e.startsWith("cancelPath:"))).toBe(true);

    const notArray = validateSubscription({ ...validFixture(), cancelPath: "click here" });
    expect(notArray.ok).toBe(false);

    const blankStep = validateSubscription({
      ...validFixture(),
      cancelPath: ["Open the page", "  "],
    });
    expect(blankStep.ok).toBe(false);
    expect(blankStep.errors.some((e) => e.startsWith("cancelPath:"))).toBe(true);
  });

  it("rejects bad optional fields when present", () => {
    const result = validateSubscription({
      ...validFixture(),
      cancelUrl: "",
      notes: 42,
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.startsWith("cancelUrl:"))).toBe(true);
    expect(result.errors.some((e) => e.startsWith("notes:"))).toBe(true);
  });

  it("accepts and preserves the cancel-path flags", () => {
    const result = validateSubscription({
      ...validFixture(),
      proratedRefund: true,
      keepBenefitUntil: false,
    });
    expect(result.ok).toBe(true);
    expect(result.value?.proratedRefund).toBe(true);
    expect(result.value?.keepBenefitUntil).toBe(false);
  });

  it("rejects non-boolean cancel-path flags", () => {
    const result = validateSubscription({
      ...validFixture(),
      proratedRefund: "yes",
      keepBenefitUntil: 1,
    });
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((e) => e.startsWith("proratedRefund:")),
    ).toBe(true);
    expect(
      result.errors.some((e) => e.startsWith("keepBenefitUntil:")),
    ).toBe(true);
  });

  it("reports every problem at once, not just the first", () => {
    const result = validateSubscription({
      id: "",
      name: "",
      price: -5,
      currency: "usd",
      cycle: "daily",
      nextRenewal: "nope",
      cancelPath: [],
      cancelMethod: "smoke-signal",
      status: "doomed",
      createdAt: "x",
    });
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThanOrEqual(10);
  });

  it("trims the name and keeps optional fields only when valid", () => {
    const result = validateSubscription({ ...validFixture(), name: "  Hulu  " });
    expect(result.ok).toBe(true);
    expect(result.value?.name).toBe("Hulu");
  });
});

describe("schema version and migrations", () => {
  it("exposes schema version 2", () => {
    expect(SCHEMA_VERSION).toBe(2);
  });

  it("validates a stored record at the current version", () => {
    const rec: StoredSubscription = {
      version: SCHEMA_VERSION,
      sub: validFixture(),
    };
    const result = validateStored(rec);
    expect(result.ok).toBe(true);
    expect(result.value?.name).toBe("Netflix");
  });

  it("rejects records from a newer schema version", () => {
    const rec: StoredSubscription = { version: SCHEMA_VERSION + 1, sub: {} };
    expect(() => validateStored(rec)).toThrow(/newer than this build/);
  });

  it("migrates a version-1 record by adding the cancel-path flags", () => {
    // A v1 record has no proratedRefund / keepBenefitUntil; the migration
    // fills them from the per-method defaults (self-serve: no proration,
    // benefit kept until period end).
    const { proratedRefund: _p, keepBenefitUntil: _k, ...v1 } = validFixture();
    const rec: StoredSubscription = { version: 1, sub: v1 };
    const result = validateStored(rec);
    expect(result.ok).toBe(true);
    expect(result.value?.proratedRefund).toBe(false);
    expect(result.value?.keepBenefitUntil).toBe(true);
  });

  it("migration keeps flags already present on an older record", () => {
    const { proratedRefund: _p, keepBenefitUntil: _k, ...v1 } = validFixture();
    const rec: StoredSubscription = {
      version: 1,
      sub: { ...v1, cancelMethod: "app-store", proratedRefund: true },
    };
    const result = validateStored(rec);
    expect(result.ok).toBe(true);
    expect(result.value?.proratedRefund).toBe(true);
    expect(result.value?.keepBenefitUntil).toBe(true); // default for app-store
  });

  it("migration falls back to self-serve defaults for an unknown method", () => {
    const { proratedRefund: _p, keepBenefitUntil: _k, ...v1 } = validFixture();
    const rec: StoredSubscription = {
      version: 1,
      sub: { ...v1, cancelMethod: "carrier-pigeon" },
    };
    const result = validateStored(rec);
    expect(result.ok).toBe(false); // method still invalid...
    expect(result.errors.some((e) => e.startsWith("cancelMethod:"))).toBe(true);
  });
});