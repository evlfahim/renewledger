/**
 * The cancel-action generator: the terminal state of every subscription.
 *
 * Three deterministic artifacts, all pure functions of a `Subscription` plus
 * an injected `Clock` (and, for the mailto, a vendor email address):
 *
 * - `buildCancelMailto`  — a prefilled `mailto:` URL to the vendor;
 * - `buildNudgeText`     — copyable nudge text with price, renewal, flags and
 *                          the numbered cancel instructions;
 * - `buildIcsReminder`   — an `.ics` reminder file content (RFC 5545 VEVENT
 *                          on the decision date, CRLF line endings, folded).
 *
 * `buildCancelActions` bundles all three. No DOM, no browser globals, no I/O.
 */

import type { Clock } from "./index.js";
import { cancelNudge } from "./index.js";
import type { Subscription } from "./schema.js";
import { resolveCancelPath } from "./cancelPath.js";
import { decisionDate } from "./lifecycle.js";

/** Default reminder threshold (days before the decision date) for .ics files. */
export const DEFAULT_THRESHOLD_DAYS = 7;

/** Everything a UI or CLI needs to offer the one-click cancel. */
export interface CancelActions {
  /** Prefilled `mailto:` URL to the vendor. */
  mailto: string;
  /** Copyable nudge text. */
  nudge: string;
  /** Full `.ics` file content (CRLF line endings). */
  ics: string;
  /** Suggested file name for the .ics reminder. */
  icsFileName: string;
}

/** Options for the cancel-action generator. */
export interface CancelActionOptions {
  /** The injected clock; drives DTSTAMP and the reminder date. */
  clock: Clock;
  /** Vendor email address for the prefilled mailto. */
  email: string;
  /** Reminder threshold in days before the decision date; default 7. */
  thresholdDays?: number;
}

/** Format a price deterministically: `9.99 USD`. */
function formatPrice(sub: Subscription): string {
  return `${sub.price.toFixed(2)} ${sub.currency}`;
}

/**
 * The copyable nudge text: the ask, the facts (price, renewal, trial end,
 * prorated-refund and keep-benefit-until flags) and the numbered cancel
 * instructions from the resolved cancel path.
 */
export function buildNudgeText(sub: Subscription): string {
  const path = resolveCancelPath(sub);
  const lines: string[] = [];
  lines.push(cancelNudge(sub.name));
  lines.push("");
  lines.push(`- Price: ${formatPrice(sub)} per ${sub.cycle}`);
  lines.push(`- Next renewal: ${sub.nextRenewal}`);
  if (sub.trialEndsAt !== undefined) {
    lines.push(`- Trial ends: ${sub.trialEndsAt}`);
  }
  lines.push(`- Prorated refund: ${path.proratedRefund ? "yes" : "no"}`);
  lines.push(
    `- Benefit kept until period end: ${path.keepBenefitUntil ? "yes" : "no"}`,
  );
  lines.push("");
  lines.push("How to cancel:");
  path.instructions.forEach((step, i) => {
    lines.push(`${i + 1}. ${step}`);
  });
  return lines.join("\n");
}

/**
 * A prefilled `mailto:` URL to the vendor: subject `Cancel <name> subscription`
 * and the nudge text as the body, both percent-encoded.
 */
export function buildCancelMailto(sub: Subscription, email: string): string {
  const trimmed = email.trim();
  if (trimmed === "") {
    throw new Error("buildCancelMailto: email must be a non-empty string");
  }
  const subject = `Cancel ${sub.name} subscription`;
  const body = buildNudgeText(sub);
  return (
    `mailto:${trimmed}` +
    `?subject=${encodeURIComponent(subject)}` +
    `&body=${encodeURIComponent(body)}`
  );
}

/** Escape a text value for an iCalendar line (RFC 5545 §3.3.11). */
function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** Fold a content line to at most 75 octets, CRLF + space continuation. */
function foldIcsLine(line: string): string {
  if (line.length <= 75) return line;
  const parts: string[] = [line.slice(0, 75)];
  let rest = line.slice(75);
  while (rest.length > 74) {
    parts.push(` ${rest.slice(0, 74)}`);
    rest = rest.slice(74);
  }
  if (rest !== "") parts.push(` ${rest}`);
  return parts.join("\r\n");
}

/** Format epoch ms as an iCalendar UTC timestamp, e.g. `20260101T000000Z`. */
function toIcsStamp(epochMs: number): string {
  return new Date(epochMs)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

/** A filesystem-safe file name for a subscription's reminder. */
export function icsFileName(sub: Subscription): string {
  const slug = sub.id.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return `renewledger-${slug === "" ? "sub" : slug}.ics`;
}

/**
 * The reminder date for the .ics file: the decision date (trial end or
 * renewal, minus the effective threshold — the subscription's own
 * `reminderThresholdDays` when set, otherwise `thresholdDays`) or, for
 * terminal states with no decision left, the next renewal date.
 */
export function reminderDate(
  sub: Subscription,
  thresholdDays: number = DEFAULT_THRESHOLD_DAYS,
): string {
  return decisionDate(sub, thresholdDays) ?? sub.nextRenewal;
}

/**
 * The `.ics` reminder file content: a single all-day VEVENT on the reminder
 * date, CRLF line endings, folded per RFC 5545. DTSTAMP comes from the
 * injected clock, so the output is fully deterministic.
 */
export function buildIcsReminder(
  sub: Subscription,
  clock: Clock,
  thresholdDays: number = DEFAULT_THRESHOLD_DAYS,
): string {
  const date = reminderDate(sub, thresholdDays);
  const dateStamp = date.replace(/-/g, "");
  const stamp = toIcsStamp(clock.now());

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//RenewLedger//renewctl//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:renewledger-${sub.id}@renewledger.local`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${dateStamp}`,
    `SUMMARY:${escapeIcsText(`Decide: cancel ${sub.name}?`)}`,
    `DESCRIPTION:${escapeIcsText(buildNudgeText(sub))}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

/**
 * Build all three cancel actions at once: the prefilled mailto, the copyable
 * nudge text and the .ics reminder file.
 */
export function buildCancelActions(
  sub: Subscription,
  opts: CancelActionOptions,
): CancelActions {
  const threshold = opts.thresholdDays ?? DEFAULT_THRESHOLD_DAYS;
  return {
    mailto: buildCancelMailto(sub, opts.email),
    nudge: buildNudgeText(sub),
    ics: buildIcsReminder(sub, opts.clock, threshold),
    icsFileName: icsFileName(sub),
  };
}