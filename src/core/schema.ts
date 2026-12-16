/**
 * The Subscription schema: types, hand-rolled validators and a schema version.
 *
 * Pure data + pure functions only — no DOM, no browser globals, no I/O.
 * Persistence adapters (Dexie, JSON file) store `StoredSubscription` records
 * and run them through `migrateRecord` so the ledger survives upgrades.
 */

/** Bumped whenever the on-disk record shape changes; drives migrations. */
export const SCHEMA_VERSION = 3;

/** Billing cycle of a subscription. */
export const CYCLES = ["weekly", "monthly", "yearly"] as const;
export type Cycle = (typeof CYCLES)[number];

/** How the vendor lets you cancel. */
export const CANCEL_METHODS = [
  "self-serve",
  "email",
  "chat",
  "phone",
  "app-store",
] as const;
export type CancelMethod = (typeof CANCEL_METHODS)[number];

/**
 * Sensible defaults for the prorated-refund and keep-benefit-until flags,
 * used when a record does not carry them (e.g. version-1 records migrated to
 * version 2, or hand-written fixtures).
 */
export const METHOD_DEFAULTS: Record<
  CancelMethod,
  { proratedRefund: boolean; keepBenefitUntil: boolean }
> = {
  "self-serve": { proratedRefund: false, keepBenefitUntil: true },
  email: { proratedRefund: true, keepBenefitUntil: true },
  chat: { proratedRefund: true, keepBenefitUntil: true },
  phone: { proratedRefund: true, keepBenefitUntil: true },
  "app-store": { proratedRefund: false, keepBenefitUntil: true },
};

/** Lifecycle status of a subscription. */
export const STATUSES = [
  "trialing",
  "active",
  "expiring",
  "cancelled-at-period-end",
  "cancelled",
  "paused",
] as const;
export type Status = (typeof STATUSES)[number];

/** ISO-8601 calendar date, e.g. `2026-12-31`. */
export type IsoDate = string;

/** A subscription as the core understands it. */
export interface Subscription {
  /** Stable, non-empty identifier. */
  id: string;
  /** Merchant / product name. */
  name: string;
  /** Price per cycle, in major units (e.g. 9.99). Must be >= 0. */
  price: number;
  /** ISO-4217 currency code, uppercase (e.g. "USD"). */
  currency: string;
  cycle: Cycle;
  /** Next renewal date (inclusive). */
  nextRenewal: IsoDate;
  /** When the trial ends; absent when there is no trial. */
  trialEndsAt?: IsoDate;
  /** Ordered clicks describing the exact cancellation path. */
  cancelPath: string[];
  /** Deep link to the cancellation page, if any. */
  cancelUrl?: string;
  cancelMethod: CancelMethod;
  /** True when cancelling mid-period earns a prorated refund. */
  proratedRefund?: boolean;
  /** True when the benefit is kept until the paid period ends. */
  keepBenefitUntil?: boolean;
  status: Status;
  /** Free-form notes. */
  notes?: string;
  /** When the record was first captured (epoch ms). */
  createdAt: number;
  /**
   * Per-subscription reminder threshold: how many days before the decision
   * date the reminder fires. `undefined` means "use the app default".
   */
  reminderThresholdDays?: number;
}

/** A subscription as stored: a possibly-older record plus its schema version. */
export interface StoredSubscription {
  version: number;
  sub: Record<string, unknown>;
}

/** Result of validating an unknown record. */
export interface ValidationResult {
  ok: boolean;
  /** The validated subscription when `ok` is true. */
  value?: Subscription;
  /** Human-readable problems; empty when `ok` is true. */
  errors: string[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

function isIsoDate(v: unknown): v is IsoDate {
  if (typeof v !== "string" || !ISO_DATE_RE.test(v)) return false;
  // Reject impossible calendar dates like 2026-02-30.
  const t = Date.parse(`${v}T00:00:00Z`);
  if (Number.isNaN(t)) return false;
  return new Date(t).toISOString().slice(0, 10) === v;
}

function oneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

/**
 * Validate an unknown record into a `Subscription`.
 *
 * Hand-rolled on purpose: every rule is explicit, every failure is reported
 * with a field path, and nothing depends on a validation library.
 */
export function validateSubscription(raw: unknown): ValidationResult {
  const errors: string[] = [];

  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, errors: ["expected an object"] };
  }
  const r = raw as Record<string, unknown>;

  // --- id -------------------------------------------------------------
  if (typeof r["id"] !== "string" || r["id"].trim() === "") {
    errors.push("id: must be a non-empty string");
  }

  // --- name -----------------------------------------------------------
  if (typeof r["name"] !== "string" || r["name"].trim() === "") {
    errors.push("name: must be a non-empty string");
  }

  // --- price ----------------------------------------------------------
  if (typeof r["price"] !== "number" || !Number.isFinite(r["price"])) {
    errors.push("price: must be a finite number");
  } else if (r["price"] < 0) {
    errors.push("price: must be >= 0");
  }

  // --- currency -------------------------------------------------------
  if (typeof r["currency"] !== "string" || !CURRENCY_RE.test(r["currency"])) {
    errors.push("currency: must be a 3-letter uppercase ISO-4217 code");
  }

  // --- cycle ----------------------------------------------------------
  if (!oneOf(CYCLES, r["cycle"])) {
    errors.push(`cycle: must be one of ${CYCLES.join(", ")}`);
  }

  // --- nextRenewal ----------------------------------------------------
  if (!isIsoDate(r["nextRenewal"])) {
    errors.push("nextRenewal: must be an ISO date (YYYY-MM-DD)");
  }

  // --- trialEndsAt (optional) -----------------------------------------
  let trialEndsAt: IsoDate | undefined;
  if (r["trialEndsAt"] !== undefined) {
    if (!isIsoDate(r["trialEndsAt"])) {
      errors.push("trialEndsAt: must be an ISO date (YYYY-MM-DD) when present");
    } else {
      trialEndsAt = r["trialEndsAt"];
    }
  }

  // --- cancelPath -----------------------------------------------------
  let cancelPath: string[] = [];
  if (!Array.isArray(r["cancelPath"])) {
    errors.push("cancelPath: must be an array of strings");
  } else {
    const steps: string[] = [];
    let bad = false;
    for (const step of r["cancelPath"]) {
      if (typeof step !== "string" || step.trim() === "") {
        bad = true;
        break;
      }
      steps.push(step);
    }
    if (bad) errors.push("cancelPath: every step must be a non-empty string");
    else if (steps.length === 0) {
      errors.push("cancelPath: must contain at least one step");
    } else {
      cancelPath = steps;
    }
  }

  // --- cancelUrl (optional) -------------------------------------------
  let cancelUrl: string | undefined;
  if (r["cancelUrl"] !== undefined) {
    if (typeof r["cancelUrl"] !== "string" || r["cancelUrl"].trim() === "") {
      errors.push("cancelUrl: must be a non-empty string when present");
    } else {
      cancelUrl = r["cancelUrl"];
    }
  }

  // --- cancelMethod ---------------------------------------------------
  if (!oneOf(CANCEL_METHODS, r["cancelMethod"])) {
    errors.push(`cancelMethod: must be one of ${CANCEL_METHODS.join(", ")}`);
  }

  // --- proratedRefund / keepBenefitUntil (optional booleans) ----------
  let proratedRefund: boolean | undefined;
  if (r["proratedRefund"] !== undefined) {
    if (typeof r["proratedRefund"] !== "boolean") {
      errors.push("proratedRefund: must be a boolean when present");
    } else {
      proratedRefund = r["proratedRefund"];
    }
  }
  let keepBenefitUntil: boolean | undefined;
  if (r["keepBenefitUntil"] !== undefined) {
    if (typeof r["keepBenefitUntil"] !== "boolean") {
      errors.push("keepBenefitUntil: must be a boolean when present");
    } else {
      keepBenefitUntil = r["keepBenefitUntil"];
    }
  }

  // --- status ---------------------------------------------------------
  if (!oneOf(STATUSES, r["status"])) {
    errors.push(`status: must be one of ${STATUSES.join(", ")}`);
  }

  // --- notes (optional) -----------------------------------------------
  let notes: string | undefined;
  if (r["notes"] !== undefined) {
    if (typeof r["notes"] !== "string") {
      errors.push("notes: must be a string when present");
    } else {
      notes = r["notes"];
    }
  }

  // --- createdAt ------------------------------------------------------
  if (typeof r["createdAt"] !== "number" || !Number.isFinite(r["createdAt"])) {
    errors.push("createdAt: must be a finite number (epoch ms)");
  }

  // --- reminderThresholdDays (optional integer >= 0) -------------------
  let reminderThresholdDays: number | undefined;
  if (r["reminderThresholdDays"] !== undefined) {
    const v = r["reminderThresholdDays"];
    if (
      typeof v !== "number" ||
      !Number.isInteger(v) ||
      v < 0 ||
      !Number.isFinite(v)
    ) {
      errors.push(
        "reminderThresholdDays: must be a non-negative integer when present",
      );
    } else {
      reminderThresholdDays = v;
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const value: Subscription = {
    id: r["id"] as string,
    name: (r["name"] as string).trim(),
    price: r["price"] as number,
    currency: r["currency"] as string,
    cycle: r["cycle"] as Cycle,
    nextRenewal: r["nextRenewal"] as IsoDate,
    cancelPath,
    cancelMethod: r["cancelMethod"] as CancelMethod,
    status: r["status"] as Status,
    createdAt: r["createdAt"] as number,
  };
  if (trialEndsAt !== undefined) value.trialEndsAt = trialEndsAt;
  if (cancelUrl !== undefined) value.cancelUrl = cancelUrl;
  if (proratedRefund !== undefined) value.proratedRefund = proratedRefund;
  if (keepBenefitUntil !== undefined) value.keepBenefitUntil = keepBenefitUntil;
  if (notes !== undefined) value.notes = notes;
  if (reminderThresholdDays !== undefined) {
    value.reminderThresholdDays = reminderThresholdDays;
  }

  return { ok: true, value, errors };
}

/**
 * Bring a stored record up to `SCHEMA_VERSION`.
 *
 * - Version 1 -> 2: records gained the `proratedRefund` and
 *   `keepBenefitUntil` flags. Older records get the per-method defaults from
 *   `METHOD_DEFAULTS` so every stored subscription keeps resolving to an
 *   actionable cancel path.
 * - Version 2 -> 3: records gained the per-subscription
 *   `reminderThresholdDays`. Older records simply lack it (the app default
 *   applies), so the migration is a no-op beyond the version bump.
 * - Unknown future versions are rejected rather than silently mangled.
 */
export function migrateRecord(rec: StoredSubscription): Record<string, unknown> {
  const sub = rec.sub;
  const version = rec.version;

  if (version > SCHEMA_VERSION) {
    throw new Error(
      `stored record has schema version ${version}, newer than this build (${SCHEMA_VERSION})`,
    );
  }

  let migrated: Record<string, unknown> = sub;

  // v1 -> v2: add the cancel-path flags with per-method defaults.
  if (version < 2) {
    const method = migrated["cancelMethod"];
    const defaults =
      typeof method === "string" &&
      (CANCEL_METHODS as readonly string[]).includes(method)
        ? METHOD_DEFAULTS[method as CancelMethod]
        : METHOD_DEFAULTS["self-serve"];
    migrated = {
      ...migrated,
      proratedRefund: migrated["proratedRefund"] ?? defaults.proratedRefund,
      keepBenefitUntil:
        migrated["keepBenefitUntil"] ?? defaults.keepBenefitUntil,
    };
  }

  // v2 -> v3: `reminderThresholdDays` is optional; absent means the app
  // default, so there is nothing to backfill.

  return migrated;
}

/** Validate a stored record: migrate first, then validate the payload. */
export function validateStored(rec: StoredSubscription): ValidationResult {
  return validateSubscription(migrateRecord(rec));
}