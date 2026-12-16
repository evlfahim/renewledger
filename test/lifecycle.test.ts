/**
 * Lifecycle state machine tests: every transition, plus leap-month and
 * annual billing edges, all driven by an injected frozen clock.
 */

import { describe, expect, it } from "vitest";
import type { Clock } from "../src/core/index.js";
import {
  applyEvent,
  canTransition,
  daysUntilDecision,
  decisionDate,
  deriveStatus,
  needsDecision,
  LIFECYCLE_EVENTS,
  TRANSITIONS,
} from "../src/core/lifecycle.js";
import type { Subscription } from "../src/core/schema.js";

/** A clock frozen at an ISO date. */
function clockAt(iso: string): Clock {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new Error(`bad fixture date: ${iso}`);
  return { now: () => ms };
}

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

describe("transition table", () => {
  it("covers every event and status pair exactly as designed", () => {
    expect(TRANSITIONS["trial-ended"]).toEqual(["trialing"]);
    expect(TRANSITIONS["cancel-requested"]).toEqual([
      "trialing",
      "active",
      "expiring",
    ]);
    expect(TRANSITIONS["period-ended"]).toEqual(["cancelled-at-period-end"]);
    expect(TRANSITIONS.pause).toEqual(["trialing", "active", "expiring"]);
    expect(TRANSITIONS.resume).toEqual(["paused"]);
    expect(LIFECYCLE_EVENTS).toHaveLength(5);
  });

  it("canTransition agrees with the table", () => {
    expect(canTransition("trialing", "trial-ended")).toBe(true);
    expect(canTransition("active", "trial-ended")).toBe(false);
    expect(canTransition("cancelled", "pause")).toBe(false);
    expect(canTransition("paused", "resume")).toBe(true);
    expect(canTransition("paused", "cancel-requested")).toBe(false);
    expect(canTransition("cancelled-at-period-end", "cancel-requested")).toBe(
      false,
    );
  });
});

describe("applyEvent", () => {
  it("trialing --trial-ended--> active", () => {
    const s = sub({ status: "trialing", trialEndsAt: "2026-02-01" });
    const next = applyEvent(s, "trial-ended");
    expect(next.status).toBe("active");
    // Non-mutating.
    expect(s.status).toBe("trialing");
  });

  it("active --cancel-requested--> cancelled-at-period-end", () => {
    const next = applyEvent(sub(), "cancel-requested");
    expect(next.status).toBe("cancelled-at-period-end");
  });

  it("expiring --cancel-requested--> cancelled-at-period-end", () => {
    const next = applyEvent(sub({ status: "expiring" }), "cancel-requested");
    expect(next.status).toBe("cancelled-at-period-end");
  });

  it("trialing --cancel-requested--> cancelled-at-period-end", () => {
    const next = applyEvent(
      sub({ status: "trialing", trialEndsAt: "2026-02-01" }),
      "cancel-requested",
    );
    expect(next.status).toBe("cancelled-at-period-end");
  });

  it("cancelled-at-period-end --period-ended--> cancelled", () => {
    const next = applyEvent(
      sub({ status: "cancelled-at-period-end" }),
      "period-ended",
    );
    expect(next.status).toBe("cancelled");
  });

  it("pause from trialing, active and expiring", () => {
    for (const status of ["trialing", "active", "expiring"] as const) {
      const next = applyEvent(sub({ status }), "pause");
      expect(next.status).toBe("paused");
    }
  });

  it("resume from paused goes to active", () => {
    const next = applyEvent(sub({ status: "paused" }), "resume");
    expect(next.status).toBe("active");
  });

  it("throws on illegal transitions", () => {
    expect(() => applyEvent(sub({ status: "cancelled" }), "pause")).toThrow(
      /cannot apply "pause" to a cancelled subscription/,
    );

    expect(() =>
      applyEvent(sub({ status: "paused" }), "cancel-requested"),
    ).toThrow(/cannot apply "cancel-requested" to a paused subscription/);
    expect(() =>
      applyEvent(sub({ status: "cancelled-at-period-end" }), "trial-ended"),
    ).toThrow();
  });

  it("preserves every other field", () => {
    const s = sub({ notes: "keep me" });
    const next = applyEvent(s, "cancel-requested");
    expect(next.name).toBe(s.name);
    expect(next.price).toBe(s.price);
    expect(next.cancelPath).toEqual(s.cancelPath);
    expect(next.notes).toBe("keep me");
  });
});

describe("decisionDate / daysUntilDecision", () => {
  it("decision date is thresholdDays before the renewal", () => {
    const s = sub({ nextRenewal: "2026-03-01" });
    expect(decisionDate(s, 3)).toBe("2026-02-26");
    expect(decisionDate(s, 0)).toBe("2026-03-01");
  });

  it("trialing subscriptions decide on the trial end, not the renewal", () => {
    const s = sub({
      status: "trialing",
      trialEndsAt: "2026-02-15",
      nextRenewal: "2026-03-01",
    });
    expect(decisionDate(s, 5)).toBe("2026-02-10");
  });

  it("terminal states have no decision date", () => {
    expect(decisionDate(sub({ status: "cancelled" }), 3)).toBeNull();
    expect(decisionDate(sub({ status: "paused" }), 3)).toBeNull();
    expect(
      decisionDate(sub({ status: "cancelled-at-period-end" }), 3),
    ).toBeNull();
  });

  it("daysUntilDecision counts whole days from the clock", () => {
    const s = sub({ nextRenewal: "2026-03-01" });
    expect(daysUntilDecision(s, clockAt("2026-02-26"), 3)).toBe(0);
    expect(daysUntilDecision(s, clockAt("2026-02-20"), 3)).toBe(6);
    expect(daysUntilDecision(s, clockAt("2026-02-28"), 3)).toBe(-2);
  });

  it("daysUntilDecision is null for terminal states", () => {
    expect(
      daysUntilDecision(sub({ status: "cancelled" }), clockAt("2026-02-20"), 3),
    ).toBeNull();
  });

  it("leap-month edge: decision before Feb 29 clamps correctly", () => {
    // 2024-03-01 renewal, 3-day threshold -> decision on 2024-02-27.
    const s = sub({ nextRenewal: "2024-03-01" });
    expect(decisionDate(s, 3)).toBe("2024-02-27");
    // 2024-03-01 minus 2 days is 2024-02-28 (leap day exists).
    expect(decisionDate(s, 2)).toBe("2024-02-28");
    // Non-leap year: 2025-03-01 minus 2 days is 2025-02-27.
    expect(decisionDate(sub({ nextRenewal: "2025-03-01" }), 2)).toBe(
      "2025-02-27",
    );
  });
});

describe("deriveStatus", () => {
  it("keeps terminal states", () => {
    const clock = clockAt("2026-02-28");
    expect(deriveStatus(sub({ status: "cancelled" }), clock, 3)).toBe(
      "cancelled",
    );
    expect(deriveStatus(sub({ status: "paused" }), clock, 3)).toBe("paused");
    expect(
      deriveStatus(sub({ status: "cancelled-at-period-end" }), clock, 3),
    ).toBe("cancelled-at-period-end");
  });

  it("active stays active outside the decision window", () => {
    const s = sub({ nextRenewal: "2026-03-01" });
    expect(deriveStatus(s, clockAt("2026-02-20"), 3)).toBe("active");
  });

  it("active becomes expiring inside the decision window", () => {
    const s = sub({ nextRenewal: "2026-03-01" });
    expect(deriveStatus(s, clockAt("2026-02-26"), 3)).toBe("expiring");
    expect(deriveStatus(s, clockAt("2026-02-27"), 3)).toBe("expiring");
  });



  it("trialing stays trialing while the trial runs", () => {
    const s = sub({ status: "trialing", trialEndsAt: "2026-02-15" });
    expect(deriveStatus(s, clockAt("2026-02-10"), 3)).toBe("trialing");
  });

  it("trialing becomes active once the trial ends", () => {
    const s = sub({
      status: "trialing",
      trialEndsAt: "2026-02-15",
      nextRenewal: "2026-03-15",
    });
    expect(deriveStatus(s, clockAt("2026-02-16"), 3)).toBe("active");
  });

  it("trialing becomes expiring when the trial ends AND renewal is imminent", () => {
    const s = sub({
      status: "trialing",
      trialEndsAt: "2026-02-15",
      nextRenewal: "2026-02-20",
    });
    // Decision date = 2026-02-17 (3 days before renewal); today is 2026-02-18.
    expect(deriveStatus(s, clockAt("2026-02-18"), 3)).toBe("expiring");
  });

  it("annual edge: Feb 29 renewal with a 1-year threshold", () => {
    // Renewal 2028-02-29 (leap year), threshold 365 days.
    const s = sub({ cycle: "yearly", nextRenewal: "2028-02-29" });
    // Decision date = 2028-02-29 - 365 days = 2027-03-01.
    expect(decisionDate(s, 365)).toBe("2027-03-01");
    expect(deriveStatus(s, clockAt("2027-03-01"), 365)).toBe("expiring");
    expect(deriveStatus(s, clockAt("2027-02-28"), 365)).toBe("active");
  });

  it("annual edge: Feb 29 renewal in a non-leap following year", () => {
    // 2024-02-29 + 1 year clamps to 2025-02-28 (money core rule).
    const s = sub({ cycle: "yearly", nextRenewal: "2025-02-28" });
    expect(decisionDate(s, 1)).toBe("2025-02-27");
    expect(deriveStatus(s, clockAt("2025-02-27"), 1)).toBe("expiring");
  });
});

describe("needsDecision", () => {
  it("false outside the window, true inside it, true when overdue", () => {
    const s = sub({ nextRenewal: "2026-03-01" });
    expect(needsDecision(s, clockAt("2026-02-20"), 3)).toBe(false);
    expect(needsDecision(s, clockAt("2026-02-26"), 3)).toBe(true);
    expect(needsDecision(s, clockAt("2026-03-05"), 3)).toBe(true);
  });

  it("false for terminal states", () => {
    expect(
      needsDecision(sub({ status: "cancelled" }), clockAt("2026-02-26"), 3),
    ).toBe(false);
  });
});