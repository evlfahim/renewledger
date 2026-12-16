/**
 * The capture view model (step 11): paste or drop an email -> parsed draft ->
 * edit -> save.
 *
 * Pure functions over the DOM-free core (`parseCapture`, `validateSubscription`,
 * `LedgerStore`, `Clock`): the Preact components in `app.tsx` are a thin shell
 * over these, and `test/captureUi.test.ts` asserts them directly with a fake
 * clock and an in-memory Dexie store.
 *
 * Pipeline:
 *   1. `draftFromText` — run `parseCapture` and turn the draft into an editable
 *      `DraftForm`: every field carries its value, confidence and source slice
 *      (for highlighting), missing fields are listed for inline display.
 *   2. `draftFromSubscription` — the same form pre-filled from an existing
 *      subscription (the edit flow).
 *   3. `updateDraftField` — apply one user edit to the form.
 *   4. `draftToSubscription` — validate the form into a `Subscription`
 *      (hand-rolled validator reports every problem at once).
 *   5. `saveDraft` — persist the subscription through a `LedgerStore`.
 */

import {
  parseCapture,
  validateSubscription,
  type CaptureDraft,
  type CaptureField,
  type Clock,
  type Cycle,
  type Subscription,
} from "../core/index.js";
import type { LedgerStore } from "../store/browser.js";

/** The editable fields of a capture draft, as strings. */
export interface DraftValues {
  merchant: string;
  amount: string;
  currency: string;
  cycle: string;
  trialEndsAt: string;
  nextRenewal: string;
}

/** One editable field: value + provenance from the parser. */
export interface DraftFieldState {
  value: string;
  /** 0..1 confidence from the parser; 1 when the user typed it. */
  confidence: number;
  /** The slice of the input the rule matched (for highlighting). */
  source: string;
  /** True when the parser found nothing and the user must fill it in. */
  missing: boolean;
}

/** The editable form derived from a `CaptureDraft`. */
export interface DraftForm {
  fields: Record<CaptureField, DraftFieldState>;
  /** Fields the parser could not find; shown inline as "missing". */
  missing: CaptureField[];
  /** Mean confidence across the found fields (0 when nothing was found). */
  confidence: number;
  /** The plain text the parser ran over (after .eml decoding). */
  text: string;
}

/** A field error keyed by field name; empty when the form is valid. */
export type DraftErrors = Partial<Record<CaptureField, string>>;

/** The default cycle when the parser finds none. */
export const DEFAULT_CYCLE = "monthly";

/** The default currency when the parser finds none. */
export const DEFAULT_CURRENCY = "USD";

/** The default cancel path steps for a freshly captured subscription. */
export const DEFAULT_CANCEL_PATH = ["Account", "Billing", "Cancel"];

/** The default cancel method for a freshly captured subscription. */
export const DEFAULT_CANCEL_METHOD = "self-serve" as const;

/** The default status for a freshly captured subscription. */
export const DEFAULT_STATUS = "active" as const;

/**
 * Turn a `CaptureDraft` into an editable `DraftForm`: values as strings,
 * confidence and source slices kept for highlighting, missing fields listed.
 */
export function draftFromText(
  raw: string,
  clock: Clock,
): DraftForm {
  const draft: CaptureDraft = parseCapture(raw, { now: clock.now() });
  return draftToForm(draft);
}

/** Build the editable form from a parser draft. */
export function draftToForm(draft: CaptureDraft): DraftForm {
  const fields = {} as Record<CaptureField, DraftFieldState>;
  for (const f of [
    "merchant",
    "amount",
    "currency",
    "cycle",
    "trialEndsAt",
    "nextRenewal",
  ] as const) {
    const found = draft.fields[f];
    fields[f] = {
      value: found?.value ?? "",
      confidence: found?.confidence ?? 0,
      source: found?.source ?? "",
      missing: found === undefined,
    };
  }
  return {
    fields,
    missing: [...draft.missing],
    confidence: draft.confidence,
    text: draft.text,
  };
}

/**
 * Pre-fill a draft form from an existing subscription (the edit flow): every
 * field is present, confidence 1 (the user owns it), nothing missing.
 */
export function draftFromSubscription(sub: Subscription): DraftForm {
  const fields = {} as Record<CaptureField, DraftFieldState>;
  const set = (f: CaptureField, value: string) => {
    fields[f] = { value, confidence: 1, source: "", missing: false };
  };
  set("merchant", sub.name);
  set("amount", sub.price.toFixed(2));
  set("currency", sub.currency);
  set("cycle", sub.cycle);
  set("trialEndsAt", sub.trialEndsAt ?? "");
  set("nextRenewal", sub.nextRenewal);
  return {
    fields,
    missing: [],
    confidence: 1,
    text: "",
  };
}

/** Apply one user edit to a draft form; returns a new form. */
export function updateDraftField(
  form: DraftForm,
  field: CaptureField,
  value: string,
): DraftForm {
  const prev = form.fields[field]!;
  const fields = {
    ...form.fields,
    [field]: {
      ...prev,
      value,
      // A user-typed value is owned by the user: full confidence, no source.
      confidence: 1,
      source: "",
      missing: value.trim() === "",
    },
  };
  const missing = (Object.keys(fields) as CaptureField[]).filter(
    (f) => fields[f]!.missing,
  );
  const found = (Object.keys(fields) as CaptureField[]).filter(
    (f) => !fields[f]!.missing,
  );
  const confidence =
    found.length === 0
      ? 0
      : found.reduce((sum, f) => sum + fields[f]!.confidence, 0) / found.length;
  return { ...form, fields, missing, confidence };
}

/**
 * Validate a draft form into a `Subscription`.
 *
 * The hand-rolled core validator reports every problem at once; the errors are
 * mapped back onto the capture fields so the UI can show them inline. `sub` is
 * `null` when the form is invalid.
 */
export function draftToSubscription(
  form: DraftForm,
  options: { id?: string; createdAt?: number } = {},
): { sub: Subscription | null; errors: DraftErrors } {
  const f = form.fields;
  const raw: Record<string, unknown> = {
    id: options.id ?? `sub-${slug(f.merchant.value)}`,
    name: f.merchant.value.trim(),
    price: parseAmount(f.amount.value),
    currency: f.currency.value.trim().toUpperCase(),
    cycle: f.cycle.value.trim().toLowerCase(),
    nextRenewal: f.nextRenewal.value.trim(),
    cancelPath: [...DEFAULT_CANCEL_PATH],
    cancelMethod: DEFAULT_CANCEL_METHOD,
    status: DEFAULT_STATUS,
    createdAt: options.createdAt ?? Date.now(),
  };
  if (f.trialEndsAt.value.trim() !== "") {
    raw["trialEndsAt"] = f.trialEndsAt.value.trim();
  }

  const result = validateSubscription(raw);
  if (!result.ok || result.value === undefined) {
    return { sub: null, errors: mapErrors(result.errors) };
  }
  return { sub: result.value, errors: {} };
}

/** Map validator error strings onto capture-field keys. */
function mapErrors(errors: string[]): DraftErrors {
  const out: DraftErrors = {};
  for (const err of errors) {
    const idx = err.indexOf(":");
    const key = idx === -1 ? err : err.slice(0, idx);
    const message = idx === -1 ? err : err.slice(idx + 1).trim();
    switch (key) {
      case "name":
        out["merchant"] ??= message;
        break;
      case "price":
        out["amount"] ??= message;
        break;
      case "currency":
        out["currency"] ??= message;
        break;
      case "cycle":
        out["cycle"] ??= message;
        break;
      case "trialEndsAt":
        out["trialEndsAt"] ??= message;
        break;
      case "nextRenewal":
        out["nextRenewal"] ??= message;
        break;
      default:
        break;
    }
  }
  return out;
}

/** Parse an amount string into a number; `NaN` when it is not numeric. */
function parseAmount(raw: string): number {
  const t = raw.trim().replace(",", ".");
  if (t === "") return Number.NaN;
  const n = Number(t);
  return Number.isFinite(n) ? n : Number.NaN;
}

/** Slug a merchant name into a stable id fragment. */
function slug(name: string): string {
  const s = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s === "" ? "unnamed" : s;
}

/**
 * Save a validated draft into the store and return the stored subscription.
 * Rejects when the form is invalid (the caller shows the inline errors).
 */
export async function saveDraft(
  store: LedgerStore,
  form: DraftForm,
  options: { id?: string; createdAt?: number } = {},
): Promise<Subscription> {
  const built = draftToSubscription(form, options);
  if (built.sub === null) {
    throw new Error("saveDraft: draft is invalid; fix the inline errors first");
  }
  await store.put(built.sub);
  return built.sub;
}

/** The confidence label for a form: `high` / `medium` / `low` / `none`. */
export function confidenceLabel(confidence: number): string {
  if (confidence >= 0.8) return "high";
  if (confidence >= 0.5) return "medium";
  if (confidence > 0) return "low";
  return "none";
}

/** The cycle values the editor offers. */
export const CYCLE_OPTIONS: readonly Cycle[] = ["weekly", "monthly", "yearly"];