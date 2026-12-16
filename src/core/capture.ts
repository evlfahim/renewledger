/**
 * The inbox capture parser: rule-based extraction of merchant, amount,
 * currency, trial end and renewal date from pasted confirmation text or an
 * .eml file.
 *
 * Pure functions only — no DOM, no browser globals, no I/O. The parser is
 * deterministic: the same input always yields the same draft and confidence.
 *
 * Pipeline:
 *   1. `parseEml` — decode a raw .eml (RFC 5322 headers + body, quoted-printable
 *      or base64) into plain text.
 *   2. `parseCapture` — run the rules over the text and produce a
 *      `CaptureDraft`: every field is either found (with a confidence score)
 *      or missing, so the UI can highlight gaps inline.
 */

import type { Cycle, IsoDate } from "./schema.js";
import { parseIsoDate, toIsoDate } from "./money.js";

/** Which fields a capture draft carries. */
export const CAPTURE_FIELDS = [
  "merchant",
  "amount",
  "currency",
  "cycle",
  "trialEndsAt",
  "nextRenewal",
] as const;
export type CaptureField = (typeof CAPTURE_FIELDS)[number];

/** One extracted field: the raw matched text plus a 0..1 confidence score. */
export interface CapturedField {
  value: string;
  /** 0..1 — how sure the rules are about this extraction. */
  confidence: number;
  /** The slice of the input the rule matched (for UI highlighting). */
  source: string;
}

/** A parsed draft: found fields, missing fields, and overall confidence. */
export interface CaptureDraft {
  fields: Partial<Record<CaptureField, CapturedField>>;
  /** Fields the rules could not find; the UI shows these inline. */
  missing: CaptureField[];
  /** Mean confidence across the found fields (0 when nothing was found). */
  confidence: number;
  /** The plain text the rules ran over (after .eml decoding). */
  text: string;
}

/** Options for `parseCapture`. */
export interface CaptureOptions {
  /**
   * Epoch ms of "today", used to resolve relative dates ("tomorrow",
   * "in 14 days") and bare dates without a year. Defaults to `Date.now()`.
   */
  now?: number;
}

// ---------------------------------------------------------------------------
// .eml decoding
// ---------------------------------------------------------------------------

/** Decode a quoted-printable string into plain text. */
export function decodeQuotedPrintable(input: string): string {
  return input
    .replace(/=\r?\n/g, "") // soft line breaks
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
}

/**
 * Interpret a byte string as UTF-8: each character code is a byte, so
 * multi-byte sequences (e.g. `â¬` for €) are recombined into real characters.
 */
function fromUtf8Bytes(s: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i) & 0xff);
  let out = "";
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i]!;
    if (b < 0x80) {
      out += String.fromCharCode(b);
      i += 1;
    } else if ((b & 0xe0) === 0xc0) {
      out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i + 1]! & 0x3f));
      i += 2;
    } else {
      out += String.fromCharCode(
        ((b & 0x0f) << 12) | ((bytes[i + 1]! & 0x3f) << 6) | (bytes[i + 2]! & 0x3f),
      );
      i += 3;
    }
  }
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Decode a base64 string into plain text (no Node globals — pure JS). */
export function decodeBase64(input: string): string {
  const s = input.replace(/\s+/g, "").replace(/=+$/, "");
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of s) {
    const idx = B64.indexOf(ch);
    if (idx === -1) continue;
    buffer = (buffer << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  // Decode UTF-8 bytes into a string.
  return fromUtf8Bytes(bytes.map((b) => String.fromCharCode(b)).join(""));
}

/**
 * Split a raw .eml into `{ headers, body }`. The header block ends at the
 * first blank line; header continuation lines (leading whitespace) are folded
 * into a single line.
 */
export function splitEml(raw: string): { headers: string; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  const idx = normalized.indexOf("\n\n");
  if (idx === -1) return { headers: normalized, body: "" };
  return { headers: normalized.slice(0, idx), body: normalized.slice(idx + 2) };
}

/**
 * Decode a raw .eml into plain text: strips the header block, decodes the
 * body according to its `Content-Transfer-Encoding`, and unwraps MIME
 * `text/plain` parts when the message is multipart.
 */
export function parseEml(raw: string): string {
  const { headers, body } = splitEml(raw);

  const encoding = transferEncoding(headers);
  const isMultipart = /content-type:\s*multipart\//i.test(headers);

  let text = body;
  if (isMultipart) {
    // Take the first text/plain part: split on boundaries, keep the part
    // whose headers say text/plain (or the first part when none match).
    const boundary = /boundary="?([^";\n]+)"?/i.exec(headers)?.[1];
    if (boundary !== undefined) {
      const parts = body.split(new RegExp(`--${escapeRegExp(boundary)}[^\n]*\n`));
      const plain = parts.find((p) => /content-type:\s*text\/plain/i.test(p));
      const part = plain ?? parts[0] ?? "";
      const partBody = part.indexOf("\n\n") === -1 ? "" : part.slice(part.indexOf("\n\n") + 2);
      const partEncoding = transferEncoding(part);
      text = partBody.replace(/\n(?=--)/g, ""); // drop trailing boundary marker
      return decodeBody(text, partEncoding);
    }
  }
  return decodeBody(text, encoding);
}

/** Read the Content-Transfer-Encoding header (default: 7bit). */
function transferEncoding(headers: string): string {
  return (
    /content-transfer-encoding:\s*([a-z0-9-]+)/i.exec(headers)?.[1]?.toLowerCase() ??
    "7bit"
  );
}

function decodeBody(text: string, encoding: string): string {
  switch (encoding) {
    case "quoted-printable":
      return fromUtf8Bytes(decodeQuotedPrintable(text));
    case "base64":
      return decodeBase64(text);
    default:
      return text;
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ---------------------------------------------------------------------------
// Date rules
// ---------------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

const MONTH_NAMES = Object.keys(MONTHS).join("|");

/** Build an ISO date from UTC parts, rejecting impossible calendar dates. */
function makeIso(year: number, month0: number, day: number): IsoDate | undefined {
  if (month0 < 0 || month0 > 11 || day < 1) return undefined;
  const iso = `${String(year).padStart(4, "0")}-${String(month0 + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  try {
    parseIsoDate(iso); // throws on impossible dates like 2026-02-30
    return iso;
  } catch {
    return undefined;
  }
}

/**
 * Parse a date written in any of the supported textual forms into an ISO date.
 * Returns `undefined` when the text is not a date we understand.
 *
 * Supported: `2026-03-14`, `14/03/2026`, `03/14/2026`, `March 14, 2026`,
 * `Mar 14 2026`, `14 March 2026`.
 */
export function parseDateText(text: string, now?: number): IsoDate | undefined {
  const t = text.trim();

  // ISO: 2026-03-14
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return makeIso(Number(m[1]), Number(m[2]) - 1, Number(m[3]));

  // Numeric: 14/03/2026 (day-first) or 03/14/2026 (month-first)
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const year = Number(m[3]);
    // Prefer day-first when both readings are valid; fall back to month-first.
    return makeIso(year, a > 12 ? b - 1 : a - 1, a > 12 ? a : b) ?? makeIso(year, b - 1, a);
  }

  // Textual month: "March 14, 2026" / "Mar 14 2026" / "14 March 2026".
  // The month name is captured (not just non-captured) so the group indices
  // are stable and the month is available for lookup.
  const monthRe = new RegExp(
    `^(?:(?:(${MONTH_NAMES})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})` +
      `|(\\d{1,2})\\s+(?:(${MONTH_NAMES})[a-z]*\\.?\\s+(\\d{4}))))`,
    "i",
  );
  m = monthRe.exec(t);
  if (m) {
    if (m[1] !== undefined) {
      // "March 14, 2026" form: month name, day, year.
      return makeIso(Number(m[3]), MONTHS[m[1].slice(0, 3).toLowerCase()]!, Number(m[2]));
    }
    // "14 March 2026" form: day, month name, year.
    return makeIso(Number(m[6]), MONTHS[m[5]!.slice(0, 3).toLowerCase()]!, Number(m[4]));
  }

  // Relative: "tomorrow", "in 14 days", "14 days from today"
  const rel = /^\s*(?:in\s+)?(\d+)\s+days?\s*(?:from\s+(?:today|now))?|^\s*tomorrow\s*$|^\s*today\s*$/i.exec(t);
  if (rel) {
    const base = now ?? Date.now();
    if (/^\s*today\s*$/i.test(t)) return toIsoDate(base);
    if (/^\s*tomorrow\s*$/i.test(t)) return toIsoDate(base + 86_400_000);
    return toIsoDate(base + Number(rel[1]) * 86_400_000);
  }

  return undefined;
}

// ---------------------------------------------------------------------------
// The capture rules
// ---------------------------------------------------------------------------

/**
 * Extract the merchant name. Rules, in order:
 *   1. A `Subject:` header line ("Receipt for Netflix", "Your Acme trial").
 *   2. A line like "Merchant: Foo" / "Vendor: Foo" / "From: Foo <...>".
 *   3. The first non-empty line that looks like a title (short, no digits).
 */
function extractMerchant(text: string): CapturedField | undefined {
  const subject = /^subject:\s*(.+)$/im.exec(text);
  if (subject) {
    let s = subject[1]!.trim();
    // Strip common receipt prefixes: "Receipt for", "Your", "Confirmation for".
    s = s.replace(
      /^(receipt|confirmation|invoice|order|payment)\s+(for|from|#)\s*/i,
      "",
    );
    s = s.replace(/^your\s+/i, "");
    // Drop trailing plan/confirmation noise: "... trial is confirmed" ->
    // "... trial"; "Premium Annual plan" -> "Premium Annual".
    s = s.replace(/\s+(?:is\s+)?(?:confirmed|activated|active)\b\s*$/i, "");
    s = s.replace(/\s+plan\s*$/i, "");
    // Drop trailing price/date noise: "Netflix — $15.49/month" -> "Netflix".
    s = s.replace(/\s*[—–|]\s*.*$/, "");
    s = s.trim();
    if (s !== "") {
      return { value: s, confidence: 0.9, source: subject[0]! };
    }
  }

  const labeled = /^\s*(?:merchant|vendor|store|company)\s*:\s*(.+)$/im.exec(text);
  if (labeled) {
    return { value: labeled[1]!.trim(), confidence: 0.95, source: labeled[0]! };
  }

  const from = /^from:\s*"?([^"<]+)"?\s*</im.exec(text);
  if (from) {
    return { value: from[1]!.trim(), confidence: 0.7, source: from[0]! };
  }

  // First title-like line: short, letters/spaces only.
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (t === "") continue;
    if (/^[A-Za-z][A-Za-z .&'-]{1,39}$/.test(t)) {
      return { value: t, confidence: 0.4, source: line };
    }
    break;
  }
  return undefined;
}

/**
 * Extract amount + currency. Rules, in order:
 *   1. "Total due today: $15.49" / "charged 15,49 €" / "Total: USD 15.49".
 *   2. The first currency-marked amount in the text ($, €, £, USD, EUR, GBP).
 *   3. A bare number (lowest confidence).
 */
function extractAmount(text: string): { amount?: CapturedField; currency?: CapturedField } {
  const SYM: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP" };

  const totalRe =
    /(?:total(?:\s+due)?(?:\s+today)?|charged|billed|you\s+(?:paid|owe))\s*[:=]?\s*([$€£]|USD|EUR|GBP)?\s*([0-9][0-9.,]*)\s*([$€£]|USD|EUR|GBP)?/i;
  const m = totalRe.exec(text);
  if (m) {
    const curTok = m[1] ?? m[3];
    const currency =
      curTok === undefined
        ? undefined
        : SYM[curTok] ?? curTok.toUpperCase();
    return {
      amount: { value: normalizeNumber(m[2]!), confidence: 0.9, source: m[0]! },
      ...(currency !== undefined
        ? { currency: { value: currency, confidence: 0.9, source: m[0]! } }
        : {}),
    };
  }

  const anyRe = /([$€£]\s?[0-9][0-9.,]*|\b(?:USD|EUR|GBP)\s?[0-9][0-9.,]*|[0-9][0-9.,]*\s?(?:USD|EUR|GBP))/;
  const m2 = anyRe.exec(text);
  if (m2) {
    const src = m2[0]!;
    const sym = /[$€£]/.exec(src)?.[0];
    const code = /\b(USD|EUR|GBP)\b/i.exec(src)?.[1]?.toUpperCase();
    const numMatch = /[0-9][0-9.,]*/.exec(src);
    const num = numMatch ? numMatch[0] : "0";
    return {
      amount: { value: normalizeNumber(num), confidence: 0.7, source: src },
      ...(sym !== undefined || code !== undefined
        ? {
            currency: {
              value: sym !== undefined ? SYM[sym]! : code!,
              confidence: 0.7,
              source: src,
            },
          }
        : {}),
    };
  }

  const bare = /[0-9][0-9.,]*/.exec(text);
  if (bare) {
    return { amount: { value: normalizeNumber(bare[0]!), confidence: 0.3, source: bare[0]! } };
  }
  return {};
}

/** "15,49" -> "15.49"; "1,234.56" -> "1234.56". */
function normalizeNumber(raw: string): string {
  let s = raw;
  if (s.includes(",") && s.includes(".")) {
    // Comma is the thousands separator: 1,234.56
    s = s.replace(/,/g, "");
  } else if (s.includes(",")) {
    // Comma is the decimal separator: 15,49
    s = s.replace(",", ".");
  }
  return s;
}

/**
 * Extract the billing cycle. Rules, in order:
 *   1. Explicit words: "monthly", "per month", "billed monthly", "annual",
 *      "yearly", "per year", "weekly", "per week".
 *   2. "/month", "/year", "/week" suffixes.
 */
function extractCycle(text: string): CapturedField | undefined {
  const rules: Array<[RegExp, Cycle]> = [
    [/\b(?:billed|renews?|renewal|billing|charged?)\s+(?:monthly|every\s+month|per\s+month)\b/i, "monthly"],
    [/\b(?:billed|renews?|renewal|billing|charged?)\s+(?:yearly|annually|annual|every\s+year|per\s+year)\b/i, "yearly"],
    [/\b(?:billed|renews?|renewal|billing|charged?)\s+(?:weekly|every\s+week|per\s+week)\b/i, "weekly"],
    [/\bmonthly\b|\bper\s+month\b|\/\s*month\b/i, "monthly"],
    [/\byearly\b|\bannual(?:ly)?\b|\bper\s+year\b|\/\s*year\b/i, "yearly"],
    [/\bweekly\b|\bper\s+week\b|\/\s*week\b/i, "weekly"],
  ];
  for (let i = 0; i < rules.length; i++) {
    const [re, cycle] = rules[i]!;
    const m = re.exec(text);
    if (m) {
      // The first three rules require an explicit billing verb; the rest are
      // bare keywords and score lower.
      return { value: cycle, confidence: i < 3 ? 0.9 : 0.7, source: m[0]! };
    }
  }
  return undefined;
}

/**
 * Extract the trial end date. Rules, in order:
 *   1. A line mentioning "trial" with a date on it ("Your trial ends on
 *      March 14, 2026", "trial ends: 2026-03-14").
 *   2. "trial" followed within 80 chars by a date.
 */
function extractTrialEnd(text: string, now?: number): CapturedField | undefined {
  const lines = text.split("\n");
  for (const line of lines) {
    if (!/\btrial\b/i.test(line)) continue;
    const date = findDateIn(line, now);
    if (date) {
      return { value: date.iso, confidence: 0.9, source: date.source };
    }
  }
  const m = /\btrial\b[\s\S]{0,80}?(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|(?:\w+)\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+\w+\s+\d{4}|\bin\s+\d+\s+days?\b|tomorrow)/i.exec(text);
  if (m) {
    const iso = parseDateText(m[1]!, now);
    if (iso) return { value: iso, confidence: 0.6, source: m[0]! };
  }
  return undefined;
}

/**
 * Extract the next renewal date. Rules, in order:
 *   1. A line mentioning "renew" / "renewal" / "next billing" / "next
 *      payment" / "next charge" with a date on it.
 *   2. "renews? on <date>" anywhere.
 */
function extractRenewal(text: string, now?: number): CapturedField | undefined {
  const lines = text.split("\n");
  for (const line of lines) {
    if (!/\brenew|\bnext\s+(?:billing|payment|charge)\b/i.test(line)) continue;
    const date = findDateIn(line, now);
    if (date) {
      return { value: date.iso, confidence: 0.9, source: date.source };
    }
  }
  const m = /\brenews?\s+on\s+([\s\S]{0,40}?)(?:[.,;]|\n|$)/i.exec(text);
  if (m) {
    const iso = parseDateText(m[1]!, now);
    if (iso) return { value: iso, confidence: 0.6, source: m[0]! };
  }
  // Last resort: a date on a line that mentions billing or payment.
  for (const line of lines) {
    if (!/\bbilling\b|\bpayment\b|\bcharge\b/i.test(line)) continue;
    const date = findDateIn(line, now);
    if (date) {
      return { value: date.iso, confidence: 0.6, source: date.source };
    }
  }
  return undefined;
}

/** Find the first date inside a single line of text. */
function findDateIn(
  line: string,
  now?: number,
): { iso: IsoDate; source: string } | undefined {
  const dateRe =
    /\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|[A-Z]\w+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{1,2}\s+[A-Z]\w+\s+\d{4}|\bin\s+\d+\s+days?\b|tomorrow/i;
  const m = dateRe.exec(line);
  if (!m) return undefined;
  const iso = parseDateText(m[0]!, now);
  if (iso === undefined) return undefined;
  return { iso, source: m[0]! };
}

// ---------------------------------------------------------------------------
// The entry point
// ---------------------------------------------------------------------------

/**
 * Parse pasted confirmation text (or .eml content) into a `CaptureDraft`.
 *
 * When the text looks like a raw .eml (it has RFC 5322 headers), the body is
 * decoded first; otherwise the text is used as-is.
 */
export function parseCapture(raw: string, options: CaptureOptions = {}): CaptureDraft {
  const now = options.now ?? Date.now();
  const looksLikeEml = /^(from|subject|to|date):\s/im.test(raw);
  const { headers, body } = splitEml(raw);
  // Merchant extraction may use the Subject: header; every other rule runs
  // over the (decoded) body only.
  const text = looksLikeEml ? decodeBody(body, transferEncoding(headers)) : raw;
  const merchantText = looksLikeEml ? `${headers}\n\n${text}` : raw;

  const fields: Partial<Record<CaptureField, CapturedField>> = {};

  const merchant = extractMerchant(merchantText);
  if (merchant) fields.merchant = merchant;

  const { amount, currency } = extractAmount(text);
  if (amount) fields.amount = amount;
  if (currency) fields.currency = currency;

  const cycle = extractCycle(text);
  if (cycle) fields.cycle = cycle;

  const trialEndsAt = extractTrialEnd(text, now);
  if (trialEndsAt) fields.trialEndsAt = trialEndsAt;

  const nextRenewal = extractRenewal(text, now);
  if (nextRenewal) fields.nextRenewal = nextRenewal;

  const missing = CAPTURE_FIELDS.filter((f) => fields[f] === undefined);
  const found = CAPTURE_FIELDS.map((f) => fields[f]).filter(
    (f): f is CapturedField => f !== undefined,
  );
  const confidence =
    found.length === 0
      ? 0
      : found.reduce((sum, f) => sum + f.confidence, 0) / found.length;

  return { fields, missing, confidence, text };
}