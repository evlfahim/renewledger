import { describe, expect, it } from "vitest";
import {
  addCycle,
  addMonths,
  addYears,
  convert,
  cyclesPerYear,
  daysInMonth,
  daysUntilTrialEnd,
  expandCycle,
  fromBase,
  monthlyCost,
  nextRenewalFrom,
  parseIsoDate,
  toBase,
  toIsoDate,
  yearlyCost,
  type Clock,
  type RateTable,
} from "../src/core/index.js";

/** A frozen clock so every date rule is deterministic. */
function frozenClock(iso: string): Clock {
  const t = Date.parse(iso);
  return { now: () => t };
}

/**
 * The 6 checked-in fixtures used across the date/money tests.
 * Each exercises a distinct edge: plain monthly, leap month, annual Feb 29,
 * weekly rollover, trial end, and a foreign-currency subscription.
 */
const FIXTURES = [
  {
    name: "netflix-monthly",
    price: 15.49,
    currency: "USD",
    cycle: "monthly" as const,
    anchor: "2026-01-15",
    trialEndsAt: undefined,
  },
  {
    name: "leap-month-edge",
    price: 9.99,
    currency: "USD",
    cycle: "monthly" as const,
    anchor: "2024-01-31",
    trialEndsAt: undefined,
  },
  {
    name: "annual-leap-signup",
    price: 99,
    currency: "USD",
    cycle: "yearly" as const,
    anchor: "2024-02-29",
    trialEndsAt: undefined,
  },
  {
    name: "weekly-rollover",
    price: 4.5,
    currency: "USD",
    cycle: "weekly" as const,
    anchor: "2026-12-28",
    trialEndsAt: undefined,
  },
  {
    name: "trialing-app",
    price: 12,
    currency: "EUR",
    cycle: "monthly" as const,
    anchor: "2026-03-01",
    trialEndsAt: "2026-01-20",
  },
  {
    name: "gbp-yearly",
    price: 60,
    currency: "GBP",
    cycle: "yearly" as const,
    anchor: "2026-06-30",
    trialEndsAt: undefined,
  },
] as const;

const RATES: RateTable = {
  base: "USD",
  rates: { USD: 1, EUR: 1.08, GBP: 1.27 },
};

describe("money fixtures", () => {
  it("all 6 fixtures parse and normalize without throwing", () => {
    for (const f of FIXTURES) {
      expect(parseIsoDate(f.anchor)).toBeGreaterThan(0);
      expect(cyclesPerYear(f.cycle)).toBeGreaterThan(0);
      expect(monthlyCost(f.price, f.cycle)).toBeGreaterThanOrEqual(0);
      expect(yearlyCost(f.price, f.cycle)).toBeGreaterThanOrEqual(0);
      expect(toBase(f.price, f.currency, RATES)).toBeGreaterThan(0);
    }
    expect(FIXTURES).toHaveLength(6);
  });
});

describe("addMonths / addYears clamping", () => {
  it("clamps Jan 31 + 1 month to Feb 28 (non-leap)", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
  });

  it("clamps Jan 31 + 1 month to Feb 29 (leap year)", () => {
    expect(addMonths("2024-01-31", 1)).toBe("2024-02-29");
  });

  it("clamps Feb 29 + 12 months to Feb 28", () => {
    expect(addYears("2024-02-29", 1)).toBe("2025-02-28");
  });

  it("keeps the day when it fits the target month", () => {
    expect(addMonths("2026-01-15", 1)).toBe("2026-02-15");
    expect(addMonths("2026-01-15", 12)).toBe("2027-01-15");
  });

  it("handles negative month offsets", () => {
    expect(addMonths("2026-01-15", -1)).toBe("2025-12-15");
    expect(addMonths("2026-03-01", -1)).toBe("2026-02-01");
  });

  it("daysInMonth knows leap years", () => {
    expect(daysInMonth(2024, 1)).toBe(29);
    expect(daysInMonth(2026, 1)).toBe(28);
    expect(daysInMonth(2026, 0)).toBe(31);
  });
});

describe("addCycle / expandCycle", () => {
  it("expands a monthly cycle from a fixed anchor", () => {
    expect(expandCycle("2026-01-15", "monthly", 4)).toEqual([
      "2026-01-15",
      "2026-02-15",
      "2026-03-15",
      "2026-04-15",
    ]);
  });

  it("expands a yearly cycle across a leap day", () => {
    expect(expandCycle("2024-02-29", "yearly", 3)).toEqual([
      "2024-02-29",
      "2025-02-28",
      "2026-02-28",
    ]);
  });

  it("expands a weekly cycle across a year boundary", () => {
    expect(expandCycle("2026-12-28", "weekly", 3)).toEqual([
      "2026-12-28",
      "2027-01-04",
      "2027-01-11",
    ]);
  });

  it("rejects a negative or fractional count", () => {
    expect(() => expandCycle("2026-01-15", "monthly", -1)).toThrow();
    expect(() => expandCycle("2026-01-15", "monthly", 1.5)).toThrow();
  });

  it("addCycle with steps=0 returns the anchor", () => {
    expect(addCycle("2026-01-15", "monthly", 0)).toBe("2026-01-15");
  });
});

describe("nextRenewalFrom (projection with an injected clock)", () => {
  it("projects a stale monthly anchor forward to the next renewal", () => {
    const clock = frozenClock("2026-03-10T12:00:00Z");
    // Renewals are 01-15, 02-15, 03-15; the first on/after 03-10 is 03-15.
    expect(nextRenewalFrom("2026-01-15", "monthly", clock)).toBe("2026-03-15");
  });

  it("returns the anchor itself when it is today or in the future", () => {
    const clock = frozenClock("2026-01-15T00:00:00Z");
    expect(nextRenewalFrom("2026-01-15", "monthly", clock)).toBe("2026-01-15");
    const earlier = frozenClock("2026-01-01T00:00:00Z");
    expect(nextRenewalFrom("2026-01-15", "monthly", earlier)).toBe("2026-01-15");
  });

  it("projects a stale yearly anchor across a leap-day clamp", () => {
    const clock = frozenClock("2026-03-01T00:00:00Z");
    // Renewals: 2024-02-29, 2025-02-28, 2026-02-28 — all in the past,
    // so the projection lands on 2027-02-28.
    expect(nextRenewalFrom("2024-02-29", "yearly", clock)).toBe("2027-02-28");
  });

  it("projects a weekly anchor forward across a year boundary", () => {
    const clock = frozenClock("2027-01-06T00:00:00Z");
    expect(nextRenewalFrom("2026-12-28", "weekly", clock)).toBe("2027-01-11");
  });

  it("never mutates the anchor", () => {
    const anchor = "2026-01-15";
    const clock = frozenClock("2026-05-01T00:00:00Z");
    nextRenewalFrom(anchor, "monthly", clock);
    expect(anchor).toBe("2026-01-15");
  });
});

describe("daysUntilTrialEnd", () => {
  it("counts down to a future trial end with an injected clock", () => {
    const clock = frozenClock("2026-01-10T00:00:00Z");
    expect(daysUntilTrialEnd("2026-01-20", clock)).toBe(10);
  });

  it("goes negative after the trial ended", () => {
    const clock = frozenClock("2026-01-25T00:00:00Z");
    expect(daysUntilTrialEnd("2026-01-20", clock)).toBe(-5);
  });

  it("is zero on the trial end day itself", () => {
    const clock = frozenClock("2026-01-20T00:00:00Z");
    expect(daysUntilTrialEnd("2026-01-20", clock)).toBe(0);
  });

  it("returns null when there is no trial", () => {
    const clock = frozenClock("2026-01-10T00:00:00Z");
    expect(daysUntilTrialEnd(undefined, clock)).toBeNull();
  });
});

describe("cost normalization", () => {
  it("normalizes monthly, yearly and weekly prices", () => {
    expect(monthlyCost(15.49, "monthly")).toBe(15.49);
    expect(yearlyCost(15.49, "monthly")).toBe(185.88);
    expect(yearlyCost(99, "yearly")).toBe(99);
    expect(monthlyCost(99, "yearly")).toBe(8.25);
    expect(yearlyCost(4.5, "weekly")).toBe(234);
    expect(monthlyCost(4.5, "weekly")).toBe(19.5);
  });

  it("cyclesPerYear maps each cycle", () => {
    expect(cyclesPerYear("weekly")).toBe(52);
    expect(cyclesPerYear("monthly")).toBe(12);
    expect(cyclesPerYear("yearly")).toBe(1);
  });
});

describe("currency normalization from a local rate table", () => {
  it("converts EUR -> USD and GBP -> USD via the table", () => {
    expect(convert(12, "EUR", "USD", RATES)).toBe(12.96);
    expect(convert(60, "GBP", "USD", RATES)).toBe(76.2);
  });

  it("converts USD -> EUR and back (round-trip within rounding)", () => {
    const usd = convert(100, "USD", "EUR", RATES);
    expect(usd).toBe(92.59);
    expect(convert(usd, "EUR", "USD", RATES)).toBe(100);
  });

  it("toBase / fromBase use the table's base currency", () => {
    expect(toBase(60, "GBP", RATES)).toBe(76.2);
    expect(fromBase(76.2, "GBP", RATES)).toBe(60);
  });

  it("throws when a currency is missing from the table", () => {
    expect(() => convert(10, "JPY", "USD", RATES)).toThrow(/JPY/);
    expect(() => convert(10, "USD", "JPY", RATES)).toThrow(/JPY/);
  });

  it("supports an overridden rate table", () => {
    const overridden: RateTable = { base: "USD", rates: { USD: 1, EUR: 1.5 } };
    expect(convert(10, "EUR", "USD", overridden)).toBe(15);
  });
});

describe("toIsoDate / parseIsoDate round-trip", () => {
  it("round-trips every fixture anchor", () => {
    for (const f of FIXTURES) {
      expect(toIsoDate(parseIsoDate(f.anchor))).toBe(f.anchor);
    }
  });

  it("throws on an impossible date", () => {
    expect(() => parseIsoDate("2026-02-30")).toThrow();
  });
});