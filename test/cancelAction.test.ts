/**
 * Cancel-action generator tests: exact deterministic output for the prefilled
 * mailto, the copyable nudge text and the .ics reminder file.
 */

import { describe, expect, it } from "vitest";
import {
  buildCancelActions,
  buildCancelMailto,
  buildIcsReminder,
  buildNudgeText,
  icsFileName,
  reminderDate,
  DEFAULT_THRESHOLD_DAYS,
  type Clock,
  type Subscription,
} from "../src/core/index.js";

const FIXED_NOW = Date.parse("2026-01-15T12:00:00Z");
const clock: Clock = { now: () => FIXED_NOW };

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

describe("buildNudgeText", () => {
  it("produces exact deterministic output for a plain subscription", () => {
    const text = buildNudgeText(sub());
    expect(text).toBe(
      [
        "Please cancel my TestCo subscription.",
        "",
        "- Price: 9.99 USD per monthly",
        "- Next renewal: 2026-03-01",
        "- Prorated refund: no",
        "- Benefit kept until period end: yes",
        "",
        "How to cancel:",
        "1. Open account settings",
        "2. Click Cancel",
      ].join("\n"),
    );
  });

  it("includes the trial end and the deep link when present", () => {
    const text = buildNudgeText(
      sub({
        trialEndsAt: "2026-02-01",
        cancelUrl: "https://testco.test/cancel",
        cancelMethod: "self-serve",
        proratedRefund: true,
        keepBenefitUntil: false,
      }),
    );
    expect(text).toBe(
      [
        "Please cancel my TestCo subscription.",
        "",
        "- Price: 9.99 USD per monthly",
        "- Next renewal: 2026-03-01",
        "- Trial ends: 2026-02-01",
        "- Prorated refund: yes",
        "- Benefit kept until period end: no",
        "",
        "How to cancel:",
        "1. Open https://testco.test/cancel",
        "2. Open account settings",
        "3. Click Cancel",
      ].join("\n"),
    );
  });

  it("adds the contact instruction for contact methods", () => {
    const text = buildNudgeText(
      sub({ cancelMethod: "email", cancelPath: ["Write to support"] }),
    );
    expect(text.endsWith("1. Write to support\n2. Reach support by email")).toBe(
      true,
    );
  });

  it("formats the price with two decimals and the currency code", () => {
    const text = buildNudgeText(sub({ price: 10, currency: "EUR" }));
    expect(text).toContain("- Price: 10.00 EUR per monthly");
  });

  it("does not mutate the subscription", () => {
    const s = sub();
    const before = JSON.stringify(s);
    buildNudgeText(s);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe("buildCancelMailto", () => {
  it("produces an exact deterministic mailto URL", () => {
    const url = buildCancelMailto(sub(), "help@testco.test");
    const subject = encodeURIComponent("Cancel TestCo subscription");
    const body = encodeURIComponent(buildNudgeText(sub()));
    expect(url).toBe(`mailto:help@testco.test?subject=${subject}&body=${body}`);
  });

  it("percent-encodes spaces and newlines in the body", () => {
    const url = buildCancelMailto(sub(), "help@testco.test");
    expect(url).toContain("%20");
    expect(url).toContain("%0A");
    expect(url).toContain("%3A");
    // The raw body must not contain literal spaces or newlines.
    const raw = url.slice(url.indexOf("body=") + 5);
    expect(raw).not.toContain(" ");
    expect(raw).not.toContain("\n");
  });

  it("trims the vendor email address", () => {
    const url = buildCancelMailto(sub(), "  help@testco.test  ");
    expect(url.startsWith("mailto:help@testco.test?")).toBe(true);
  });

  it("throws on an empty email", () => {
    expect(() => buildCancelMailto(sub(), "   ")).toThrow(
      /non-empty string/,
    );
  });
});

describe("buildIcsReminder", () => {
  it("produces exact deterministic output with CRLF line endings", () => {
    const ics = buildIcsReminder(sub(), clock);
    expect(ics).toBe(
      [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//RenewLedger//renewctl//EN",
        "CALSCALE:GREGORIAN",
        "BEGIN:VEVENT",
        "UID:renewledger-sub-1@renewledger.local",
        "DTSTAMP:20260115T120000Z",
        "DTSTART;VALUE=DATE:20260222",
        "SUMMARY:Decide: cancel TestCo?",
        "DESCRIPTION:Please cancel my TestCo subscription.\\n\\n- Price: 9.99 " +
          "USD per \r\n monthly\\n- Next renewal: 2026-03-01\\n- Prorated " +
          "refund: no\\n- Benefit kept\r\n  until period end: " +
          "yes\\n\\nHow to cancel:\\n1. Open account settings\\n2. Cli\r\n" +
          " ck Cancel",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n") + "\r\n",
    );
  });

  it("uses the decision date (renewal minus threshold) by default", () => {
    // 2026-03-01 minus 7 days = 2026-02-22.
    const ics = buildIcsReminder(sub(), clock);
    expect(ics).toContain("DTSTART;VALUE=DATE:20260222");
  });

  it("honours a custom threshold", () => {
    const ics = buildIcsReminder(sub(), clock, 14);
    expect(ics).toContain("DTSTART;VALUE=DATE:20260215");
  });

  it("uses the trial end minus threshold for trialing subscriptions", () => {
    const ics = buildIcsReminder(
      sub({ status: "trialing", trialEndsAt: "2026-02-10" }),
      clock,
      7,
    );
    expect(ics).toContain("DTSTART;VALUE=DATE:20260203");
  });

  it("falls back to the next renewal for terminal states", () => {
    const ics = buildIcsReminder(sub({ status: "cancelled" }), clock);
    expect(ics).toContain("DTSTART;VALUE=DATE:20260301");
  });

  it("escapes semicolons, commas and backslashes in text values", () => {
    const ics = buildIcsReminder(
      sub({ name: "A;B,C\\D" }),
      clock,
    );
    expect(ics).toContain("SUMMARY:Decide: cancel A\\;B\\,C\\\\D?");
  });

  it("folds long content lines with CRLF + space continuation", () => {
    const ics = buildIcsReminder(sub(), clock);
    for (const line of ics.split("\r\n")) {
      expect(line.length).toBeLessThanOrEqual(75);
    }
    // The DESCRIPTION line is long, so it must be folded.
    expect(ics).toContain("DESCRIPTION:Please cancel my TestCo subscription.");
    expect(ics).toContain("\r\n monthly\\n- Next renewal:");
  });

  it("ends with a CRLF after END:VCALENDAR", () => {
    const ics = buildIcsReminder(sub(), clock);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
});

describe("reminderDate", () => {
  it("defaults to 7 days before the renewal", () => {
    expect(reminderDate(sub())).toBe("2026-02-22");
  });

  it("defaults to 7 days before the trial end while trialing", () => {
    expect(
      reminderDate(sub({ status: "trialing", trialEndsAt: "2026-02-10" })),
    ).toBe("2026-02-03");
  });

  it("falls back to the next renewal for terminal states", () => {
    expect(reminderDate(sub({ status: "cancelled" }))).toBe("2026-03-01");
  });

  it("DEFAULT_THRESHOLD_DAYS is 7", () => {
    expect(DEFAULT_THRESHOLD_DAYS).toBe(7);
  });
});

describe("icsFileName", () => {
  it("slugifies the subscription id", () => {
    expect(icsFileName(sub())).toBe("renewledger-sub-1.ics");
    expect(icsFileName(sub({ id: "weird id/with:chars" }))).toBe(
      "renewledger-weird-id-with-chars.ics",
    );
  });

  it("falls back to 'sub' for an id with no safe characters", () => {
    expect(icsFileName(sub({ id: "///" }))).toBe("renewledger-sub.ics");
  });
});

describe("buildCancelActions", () => {
  it("bundles the mailto, nudge and ics consistently", () => {
    const s = sub();
    const actions = buildCancelActions(s, {
      clock,
      email: "help@testco.test",
    });
    expect(actions.mailto).toBe(buildCancelMailto(s, "help@testco.test"));
    expect(actions.nudge).toBe(buildNudgeText(s));
    expect(actions.ics).toBe(buildIcsReminder(s, clock));
    expect(actions.icsFileName).toBe("renewledger-sub-1.ics");
  });

  it("passes a custom threshold through to the ics", () => {
    const actions = buildCancelActions(sub(), {
      clock,
      email: "help@testco.test",
      thresholdDays: 30,
    });
    expect(actions.ics).toContain("DTSTART;VALUE=DATE:20260130");
  });

  it("is deterministic: two runs produce identical output", () => {
    const s = sub();
    const a = buildCancelActions(s, { clock, email: "help@testco.test" });
    const b = buildCancelActions(s, { clock, email: "help@testco.test" });
    expect(a).toEqual(b);
  });
});