import { describe, expect, it } from "vitest";
import {
  cancelNudge,
  daysUntil,
  systemClock,
  type Clock,
} from "../src/core/index.js";

/** A frozen clock so the smoke test is fully deterministic. */
function frozenClock(iso: string): Clock {
  const t = Date.parse(iso);
  return { now: () => t };
}

describe("renewledger core smoke test", () => {
  it("counts days until a deadline with an injected clock", () => {
    const clock = frozenClock("2025-01-01T00:00:00Z");
    expect(daysUntil(clock, Date.parse("2025-01-15T00:00:00Z"))).toBe(14);
    expect(daysUntil(clock, Date.parse("2024-12-02T00:00:00Z"))).toBe(-30);
  });

  it("produces a deterministic cancel nudge", () => {
    expect(cancelNudge("Netflix")).toBe("Please cancel my Netflix subscription.");
  });

  it("exposes a system clock that tracks the wall clock", () => {
    const before = Date.now();
    const after = systemClock.now();
    expect(after).toBeGreaterThanOrEqual(before);
    expect(after).toBeLessThanOrEqual(Date.now());
  });
});