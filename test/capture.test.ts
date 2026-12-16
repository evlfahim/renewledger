import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodeBase64,
  decodeQuotedPrintable,
  parseCapture,
  parseDateText,
  parseEml,
  splitEml,
  type CaptureField,
} from "../src/core/index.js";

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** A frozen "today" so relative dates are deterministic. */
const NOW = Date.parse("2026-02-16T12:00:00Z");

function fixture(name: string): string {
  return readFileSync(join(FIXTURE_DIR, name), "utf8");
}

function field(draft: ReturnType<typeof parseCapture>, name: CaptureField) {
  const f = draft.fields[name];
  expect(f, `expected field ${name} to be found`).toBeDefined();
  return f!;
}

describe("decodeQuotedPrintable", () => {
  it("decodes hex escapes and soft line breaks", () => {
    expect(decodeQuotedPrintable("caf=E9")).toBe("café");
    expect(decodeQuotedPrintable("ab=\ncd")).toBe("abcd");
    expect(decodeQuotedPrintable("plain")).toBe("plain");
  });
});

describe("decodeBase64", () => {
  it("decodes ASCII and multi-byte UTF-8", () => {
    expect(decodeBase64("SGVsbG8=")).toBe("Hello");
    expect(decodeBase64("Y2Fmw6k=")).toBe("café");
    expect(decodeBase64("")).toBe("");
  });
});

describe("splitEml / parseEml", () => {
  it("splits headers from body at the first blank line", () => {
    const { headers, body } = splitEml("From: a@b.c\nSubject: hi\n\nBody here");
    expect(headers).toBe("From: a@b.c\nSubject: hi");
    expect(body).toBe("Body here");
  });

  it("decodes a quoted-printable body", () => {
    const text = parseEml(fixture("capture-trial-acme.eml"));
    expect(text).toContain("€8.99 monthly");
    expect(text).not.toContain("=E2=82=AC");
  });

  it("decodes a base64 body", () => {
    const text = parseEml(fixture("capture-weekly-base64.eml"));
    expect(text).toContain("Weekly Box subscription is active");
  });
});

describe("parseDateText", () => {
  it("parses ISO, day-first, month-first and textual dates", () => {
    expect(parseDateText("2026-03-14")).toBe("2026-03-14");
    expect(parseDateText("14/03/2026")).toBe("2026-03-14");
    expect(parseDateText("03/14/2026")).toBe("2026-03-14");
    expect(parseDateText("March 14, 2026")).toBe("2026-03-14");
    expect(parseDateText("Mar 14 2026")).toBe("2026-03-14");
    expect(parseDateText("14 March 2026")).toBe("2026-03-14");
  });

  it("parses relative dates against the injected now", () => {
    expect(parseDateText("tomorrow", NOW)).toBe("2026-02-17");
    expect(parseDateText("in 14 days", NOW)).toBe("2026-03-02");
    expect(parseDateText("14 days from today", NOW)).toBe("2026-03-02");
    expect(parseDateText("today", NOW)).toBe("2026-02-16");
  });

  it("rejects impossible dates and non-dates", () => {
    expect(parseDateText("2026-02-30")).toBeUndefined();
    expect(parseDateText("hello")).toBeUndefined();
  });
});

describe("parseCapture — 5 checked-in fixtures", () => {
  it("netflix: merchant, USD amount, monthly cycle, renewal date", () => {
    const draft = parseCapture(fixture("capture-netflix.txt"), { now: NOW });
    expect(field(draft, "merchant").value).toBe("Netflix");
    expect(field(draft, "amount").value).toBe("15.49");
    expect(field(draft, "currency").value).toBe("USD");
    expect(field(draft, "cycle").value).toBe("monthly");
    expect(field(draft, "nextRenewal").value).toBe("2026-03-14");
    expect(draft.missing).toEqual(["trialEndsAt"]);
    expect(draft.confidence).toBeGreaterThan(0.8);
  });

  it("acme trial .eml: merchant, EUR amount, trial end and renewal", () => {
    const draft = parseCapture(fixture("capture-trial-acme.eml"), { now: NOW });
    expect(field(draft, "merchant").value).toBe("Acme Pro trial");
    expect(field(draft, "amount").value).toBe("8.99");
    expect(field(draft, "currency").value).toBe("EUR");
    expect(field(draft, "cycle").value).toBe("monthly");
    expect(field(draft, "trialEndsAt").value).toBe("2026-03-02");
    expect(draft.missing).toEqual(["nextRenewal"]);
    expect(draft.confidence).toBeGreaterThan(0.8);
  });

  it("github: merchant, USD amount, monthly cycle, ISO renewal date", () => {
    const draft = parseCapture(fixture("capture-github.txt"), { now: NOW });
    expect(field(draft, "merchant").value).toBe("GitHub Pro confirmation");
    expect(field(draft, "amount").value).toBe("4.00");
    expect(field(draft, "currency").value).toBe("USD");
    expect(field(draft, "cycle").value).toBe("monthly");
    expect(field(draft, "nextRenewal").value).toBe("2026-04-01");
    expect(draft.missing).toEqual(["trialEndsAt"]);
  });

  it("spotify annual: merchant, GBP amount, yearly cycle, renewal date", () => {
    const draft = parseCapture(fixture("capture-annual-spotify.txt"), { now: NOW });
    expect(field(draft, "merchant").value).toBe("Premium Annual");
    expect(field(draft, "amount").value).toBe("94.99");
    expect(field(draft, "currency").value).toBe("GBP");
    expect(field(draft, "cycle").value).toBe("yearly");
    expect(field(draft, "nextRenewal").value).toBe("2027-01-05");
    expect(draft.missing).toEqual(["trialEndsAt"]);
  });

  it("weekly base64 .eml: merchant, USD amount, weekly cycle, renewal date", () => {
    const draft = parseCapture(fixture("capture-weekly-base64.eml"), { now: NOW });
    expect(field(draft, "merchant").value).toBe("Weekly Box subscription");
    expect(field(draft, "amount").value).toBe("12.00");
    expect(field(draft, "currency").value).toBe("USD");
    expect(field(draft, "cycle").value).toBe("weekly");
    expect(field(draft, "nextRenewal").value).toBe("2026-03-23");
    expect(draft.missing).toEqual(["trialEndsAt"]);
  });
});

describe("parseCapture — rule edge cases", () => {
  it("reports every field missing on empty input", () => {
    const draft = parseCapture("", { now: NOW });
    expect(draft.missing).toEqual([
      "merchant",
      "amount",
      "currency",
      "cycle",
      "trialEndsAt",
      "nextRenewal",
    ]);
    expect(draft.confidence).toBe(0);
  });

  it("handles European decimal commas (15,49)", () => {
    const draft = parseCapture("Total due today: 15,49 €", { now: NOW });
    expect(field(draft, "amount").value).toBe("15.49");
    expect(field(draft, "currency").value).toBe("EUR");
  });

  it("handles thousands separators (1,234.56)", () => {
    const draft = parseCapture("Total: $1,234.56", { now: NOW });
    expect(field(draft, "amount").value).toBe("1234.56");
    expect(field(draft, "currency").value).toBe("USD");
  });

  it("resolves relative trial dates against the injected clock", () => {
    const draft = parseCapture("Your trial ends in 14 days.", { now: NOW });
    expect(field(draft, "trialEndsAt").value).toBe("2026-03-02");
  });

  it("uses the Merchant: label with the highest confidence", () => {
    const draft = parseCapture("Merchant: Foo Bars\nTotal: $5.00", { now: NOW });
    expect(field(draft, "merchant").value).toBe("Foo Bars");
    expect(field(draft, "merchant").confidence).toBe(0.95);
  });

  it("every found field carries a source slice and 0..1 confidence", () => {
    const draft = parseCapture(fixture("capture-netflix.txt"), { now: NOW });
    for (const f of Object.values(draft.fields)) {
      expect(f!.confidence).toBeGreaterThan(0);
      expect(f!.confidence).toBeLessThanOrEqual(1);
      expect(f!.source.length).toBeGreaterThan(0);
    }
  });

  it("is deterministic: same input, same draft", () => {
    const a = parseCapture(fixture("capture-netflix.txt"), { now: NOW });
    const b = parseCapture(fixture("capture-netflix.txt"), { now: NOW });
    expect(a).toEqual(b);
  });
});