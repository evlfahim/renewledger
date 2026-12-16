/**
 * The renewctl command handlers: one pure-ish function per command.
 *
 * Every handler receives its dependencies (a `LedgerStore`, a `Clock`, an
 * output sink, and the parsed request) so the whole CLI is testable without
 * spawning a process. The entry point (`main.ts`) wires the real store,
 * clock, stdout/stderr and argv into these functions.
 *
 * Commands:
 *   add        — add a subscription from flags
 *   list       — list subscriptions sorted by next decision
 *   due        — subscriptions whose decision is due within N days
 *   capture    — parse a confirmation email file and save the draft
 *   cancel-draft — print the one-click cancel artifacts (mailto/nudge/.ics)
 *   export     — write the ledger file to a target path (or stdout)
 *   import     — merge a ledger file into the current ledger
 */

import { readFile } from "node:fs/promises";

import type {
  Clock,
  Cycle,
  IsoDate,
  Status,
  Subscription,
} from "../core/index.js";
import {
  DEFAULT_THRESHOLD_DAYS,
  buildCancelMailto,
  buildIcsReminder,
  buildNudgeText,
  decisionDate,
  daysUntilDecision,
  parseCapture,
  toIsoDate,
  validateSubscription,
} from "../core/index.js";
import type { LedgerFile, LedgerStore } from "../store/index.js";
import { CliError, requireFlag, requireNumber } from "./args.js";
import { COMMANDS } from "./args.js";
import { demoSubscriptions } from "./seed.js";

/** Where a handler writes its output. */
export interface CliIo {
  out(text: string): void;
  err(text: string): void;
}

/** Options for `runCli`. */
export interface CliOptions {
  store: LedgerStore;
  clock: Clock;
  io: CliIo;
  /** Path to the ledger JSON file (also `--ledger`). */
  ledgerPath: string;
}

/** Minimal request shape the handlers need. */
export interface CliRequestLike {
  command: string;
  positional: string[];
  flags: Record<string, string>;
  help: boolean;
}

/** Shared dependencies every handler receives. */
export interface CliContext {
  store: LedgerStore;
  clock: Clock;
  io: CliIo;
  /** The ledger file path (used by `export`). */
  ledgerPath: string;
}

/** Options for `runCli`. */
export interface CliOptions {
  store: LedgerStore;
  clock: Clock;
  io: CliIo;
  /** Path to the ledger JSON file (also `--ledger`). */
  ledgerPath: string;
}

/** The default reminder threshold when nothing overrides it. */
export const CLI_THRESHOLD_DAYS = DEFAULT_THRESHOLD_DAYS;

// ---------------------------------------------------------------------------
// add
// ---------------------------------------------------------------------------

/** Build a subscription from `add` flags; throws a usage error when invalid. */
export function subscriptionFromAddFlags(
  flags: Record<string, string>,
  clock: Clock,
): Subscription {
  const req: CliRequestLike = { command: "add", positional: [], flags, help: false };
  const name = requireFlag(req, "name", "add");
  const price = Number(requireFlag(req, "price", "add"));
  const currency = requireFlag(req, "currency", "add").toUpperCase();
  const cycle = requireFlag(req, "cycle", "add").toLowerCase() as Cycle;
  const nextRenewal = requireFlag(req, "renewal", "add");
  const cancelMethod = requireFlag(req, "cancel-method", "add").toLowerCase() as Subscription["cancelMethod"];
  const status = requireFlag(req, "status", "add").toLowerCase() as Status;

  const raw: Record<string, unknown> = {
    id: flags["id"] ?? `sub-${slug(name)}`,
    name,
    price,
    currency,
    cycle,
    nextRenewal,
    cancelPath: flags["cancel-path"] !== undefined
      ? flags["cancel-path"].split(";").map((s) => s.trim()).filter((s) => s !== "")
      : ["Account", "Billing", "Cancel"],
    cancelMethod,
    status,
    createdAt: clock.now(),
  };
  if (flags["trial-end"] !== undefined) raw["trialEndsAt"] = flags["trial-end"];
  if (flags["cancel-url"] !== undefined) raw["cancelUrl"] = flags["cancel-url"];
  if (flags["notes"] !== undefined) raw["notes"] = flags["notes"];

  const result = validateSubscription(raw);
  if (!result.ok || result.value === undefined) {
    throw new CliError(`renewctl add: ${result.errors.join("; ")}`);
  }
  return result.value;
}

/** Slug a name into a stable id fragment. */
function slug(name: string): string {
  const s = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s === "" ? "unnamed" : s;
}

/** `renewctl add` — validate and store a subscription built from flags. */
export async function cmdAdd(ctx: CliContext, req: CliRequestLike): Promise<number> {
  const sub = subscriptionFromAddFlags(req.flags, ctx.clock);
  await ctx.store.put(sub);
  ctx.io.out(`added ${sub.id} (${sub.name})`);
  return 0;
}

// ---------------------------------------------------------------------------
// list / due
// ---------------------------------------------------------------------------

/** Sort subscriptions by decision date (nulls last), then by id. */
export function sortByDecision(subs: readonly Subscription[]): Subscription[] {
  return [...subs].sort((a, b) => {
    const da = decisionDate(a, CLI_THRESHOLD_DAYS);
    const db = decisionDate(b, CLI_THRESHOLD_DAYS);
    if (da === db) return a.id.localeCompare(b.id);
    if (da === null) return 1;
    if (db === null) return -1;
    return da.localeCompare(db);
  });
}

/** One line per subscription: id, name, price, decision date, days left. */
export function formatRow(sub: Subscription, clock: Clock): string {
  const decision = decisionDate(sub, CLI_THRESHOLD_DAYS);
  const days = daysUntilDecision(sub, clock, CLI_THRESHOLD_DAYS);
  const daysText = days === null ? "—" : `${days}d`;
  const decisionText = decision ?? "—";
  return `${sub.id}\t${sub.name}\t${sub.price.toFixed(2)} ${sub.currency}/${sub.cycle}\t${decisionText}\t${daysText}\t${sub.status}`;
}

/** `renewctl list` — every subscription sorted by next decision. */
export async function cmdList(ctx: CliContext): Promise<number> {
  const subs = sortByDecision(await ctx.store.list());
  if (subs.length === 0) {
    ctx.io.out("(no subscriptions)");
    return 0;
  }
  ctx.io.out("id\tname\tprice\tdecision\tdays\tstatus");
  for (const sub of subs) ctx.io.out(formatRow(sub, ctx.clock));
  return 0;
}

/** `renewctl due` — subscriptions whose decision is due within N days. */
export async function cmdDue(ctx: CliContext, req: CliRequestLike): Promise<number> {
  const days = req.flags["days"] !== undefined
    ? requireNumber(req, "days", "due")
    : CLI_THRESHOLD_DAYS;
  const subs = sortByDecision(await ctx.store.list());
  const due = subs.filter((sub) => {
    const d = daysUntilDecision(sub, ctx.clock, CLI_THRESHOLD_DAYS);
    return d !== null && d <= days;
  });
  if (due.length === 0) {
    ctx.io.out(`(nothing due within ${days} days)`);
    return 0;
  }
  ctx.io.out(`id\tname\tprice\tdecision\tdays\tstatus`);
  for (const sub of due) ctx.io.out(formatRow(sub, ctx.clock));
  return 0;
}

// ---------------------------------------------------------------------------
// capture
// ---------------------------------------------------------------------------

/**
 * `renewctl capture <file>` — parse a confirmation email (plain text or .eml)
 * and save the extracted subscription. Missing fields fall back to defaults
 * (monthly cycle, USD, today+30d renewal, self-serve cancel path).
 */
export async function cmdCapture(
  ctx: CliContext,
  req: CliRequestLike,
): Promise<number> {
  const file = req.positional[0];
  if (file === undefined) {
    throw new CliError("renewctl capture: missing <file> argument");
  }
  const raw = await readFile(file, "utf8");
  const now = req.flags["now"] !== undefined ? Number(req.flags["now"]) : ctx.clock.now();
  const draft = parseCapture(raw, { now });

  const merchant = draft.fields["merchant"]?.value;
  if (merchant === undefined) {
    throw new CliError(`renewctl capture: could not extract a merchant from ${file}`);
  }
  const amount = draft.fields["amount"]?.value;
  const price = amount !== undefined ? Number(amount) : Number.NaN;
  if (!Number.isFinite(price)) {
    throw new CliError(`renewctl capture: could not extract an amount from ${file}`);
  }
  const currency = (draft.fields["currency"]?.value ?? "USD").toUpperCase();
  const cycle = (draft.fields["cycle"]?.value ?? "monthly") as Cycle;
  const trialEndsAt = draft.fields["trialEndsAt"]?.value;
  const nextRenewal = (draft.fields["nextRenewal"]?.value ??
    toIsoDate(now + 30 * 86_400_000)) as IsoDate;

  const rawRec: Record<string, unknown> = {
    id: req.flags["id"] ?? `sub-${slug(merchant)}`,
    name: merchant,
    price,
    currency,
    cycle,
    nextRenewal,
    cancelPath: ["Account", "Billing", "Cancel"],
    cancelMethod: "self-serve",
    status: trialEndsAt !== undefined && trialEndsAt >= toIsoDate(now)
      ? "trialing"
      : "active",
    createdAt: ctx.clock.now(),
  };
  if (trialEndsAt !== undefined) rawRec["trialEndsAt"] = trialEndsAt;

  const check = validateSubscription(rawRec);
  if (!check.ok || check.value === undefined) {
    throw new CliError(`renewctl capture: ${check.errors.join("; ")}`);
  }
  await ctx.store.put(check.value);

  const missing = draft.missing.length === 0 ? "none" : draft.missing.join(", ");
  ctx.io.out(
    `captured ${check.value.id} (${merchant}) from ${file}; ` +
      `confidence ${draft.confidence.toFixed(2)}; missing: ${missing}`,
  );
  return 0;
}

// ---------------------------------------------------------------------------
// cancel-draft
// ---------------------------------------------------------------------------

/**
 * `renewctl cancel-draft <id>` — print the one-click cancel artifacts:
 * the prefilled mailto, the copyable nudge text and the .ics reminder.
 */
export async function cmdCancelDraft(
  ctx: CliContext,
  req: CliRequestLike,
): Promise<number> {
  const id = req.positional[0] ?? req.flags["id"];
  if (id === undefined) {
    throw new CliError("renewctl cancel-draft: missing <id> argument");
  }
  const sub = await ctx.store.get(id);
  if (sub === undefined) {
    throw new CliError(`renewctl cancel-draft: no subscription with id "${id}"`, 2);
  }
  const email = req.flags["email"] ?? `support@${slug(sub.name)}.example`;
  const threshold = req.flags["threshold"] !== undefined
    ? Number(req.flags["threshold"])
    : sub.reminderThresholdDays ?? CLI_THRESHOLD_DAYS;

  ctx.io.out(`--- mailto ---`);
  ctx.io.out(buildCancelMailto(sub, email));
  ctx.io.out(`--- nudge ---`);
  ctx.io.out(buildNudgeText(sub));
  ctx.io.out(`--- ics (${icsName(sub)}) ---`);
  ctx.io.out(buildIcsReminder(sub, ctx.clock, threshold));
  return 0;
}

/** The .ics file name for a subscription. */
function icsName(sub: Subscription): string {
  const s = sub.id.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return `renewledger-${s === "" ? "sub" : s}.ics`;
}

// ---------------------------------------------------------------------------
// export / import
// ---------------------------------------------------------------------------

/** Read the ledger file envelope from disk (raw, unvalidated). */
async function readLedgerFile(path: string): Promise<LedgerFile> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    throw new CliError(`renewctl: cannot read ledger file ${path}`, 2);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CliError(`ledger file ${path} is not valid JSON`, 2);
  }
  if (parsed === null || typeof parsed !== "object") {
    throw new CliError(`ledger file ${path} is not an object`, 2);
  }
  return parsed as LedgerFile;
}

/** `renewctl export [--out <path>]` — write the ledger file (default stdout). */
export async function cmdExport(
  ctx: CliContext,
  req: CliRequestLike,
): Promise<number> {
  const file = await readLedgerFile(ctx.ledgerPath);
  const text = `${JSON.stringify(file, null, 2)}\n`;
  const out = req.flags["out"];
  if (out !== undefined) {
    const { writeFile, mkdir } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, text, "utf8");
    ctx.io.out(`exported ${await ctx.store.count()} subscription(s) to ${out}`);
  } else {
    ctx.io.out(text.trimEnd());
  }
  return 0;
}

/** `renewctl import <file>` — merge a ledger file into the current ledger. */
export async function cmdImport(
  ctx: CliContext,
  req: CliRequestLike,
): Promise<number> {
  const file = req.positional[0];
  if (file === undefined) {
    throw new CliError("renewctl import: missing <file> argument");
  }
  const src = await readLedgerFile(file);
  let imported = 0;
  for (const id of Object.keys(src.subs)) {
    const rec = src.subs[id]!;
    const check = validateSubscription(rec.sub);
    if (!check.ok || check.value === undefined) {
      throw new CliError(`renewctl import: ${id}: ${check.errors.join("; ")}`, 2);
    }
    await ctx.store.put(check.value);
    imported += 1;
  }
  ctx.io.out(`imported ${imported} subscription(s) from ${file}`);
  return 0;
}

// ---------------------------------------------------------------------------
// seed
// ---------------------------------------------------------------------------

/**
 * `renewctl seed` — fill the ledger with a deterministic set of demo
 * subscriptions covering every lifecycle status. Refuses to overwrite a
 * non-empty ledger unless `--force` is passed.
 */
export async function cmdSeed(
  ctx: CliContext,
  req: CliRequestLike,
): Promise<number> {
  const existing = await ctx.store.list();
  if (existing.length > 0 && req.flags["force"] === undefined) {
    throw new CliError(
      `renewctl seed: ledger already has ${existing.length} subscription(s); ` +
        `pass --force to seed anyway`,
      2,
    );
  }
  const subs = demoSubscriptions(ctx.clock);
  for (const sub of subs) await ctx.store.put(sub);
  ctx.io.out(`seeded ${subs.length} demo subscription(s)`);
  for (const sub of subs) ctx.io.out(`  ${sub.id}\t${sub.name}\t${sub.status}`);
  return 0;
}

// ---------------------------------------------------------------------------
// help
// ---------------------------------------------------------------------------

/** The help text printed by `renewctl help` / `--help`. */
export const HELP_TEXT = `renewctl — the RenewLedger CLI

Usage: renewctl [--ledger <file>] <command> [args] [flags]

Commands:
  add         --name --price --currency --cycle --renewal --cancel-method
              [--id] [--trial-end] [--cancel-url] [--cancel-path "a;b;c"]
              [--status] [--notes]
  list        list every subscription sorted by next decision
  due         [--days N]  subscriptions whose decision is due within N days
  capture     <file>      parse a confirmation email and save the draft
  cancel-draft <id>       [--email] [--threshold N]  print mailto/nudge/.ics
  export      [--out <path>]  write the ledger file (default: stdout)
  import      <file>      merge a ledger file into the current ledger
  seed        [--force]    fill the ledger with deterministic demo data
  help        show this text

Global flags:
  --ledger <file>   the ledger JSON file (default: ./renewledger.json)
  --now <epoch-ms>  override "now" for deterministic runs
`;

/** `renewctl help` — print the help text. */
export function cmdHelp(ctx: CliContext): Promise<number> {
  ctx.io.out(HELP_TEXT.trimEnd());
  return Promise.resolve(0);
}

// ---------------------------------------------------------------------------
// The dispatcher
// ---------------------------------------------------------------------------

/**
 * Run one parsed CLI request against a context. Returns the exit code.
 * `CliError`s are caught by the caller (`main.ts`), not here.
 */
export async function dispatch(
  ctx: CliContext,
  req: CliRequestLike,
): Promise<number> {
  if (req.help && req.command !== "help") {
    ctx.io.out(HELP_TEXT.trimEnd());
    return 0;
  }
  switch (req.command) {
    case "add":
      return cmdAdd(ctx, req);
    case "list":
      return cmdList(ctx);
    case "due":
      return cmdDue(ctx, req);
    case "capture":
      return cmdCapture(ctx, req);
    case "cancel-draft":
      return cmdCancelDraft(ctx, req);
    case "export":
      return cmdExport(ctx, req);
    case "import":
      return cmdImport(ctx, req);
    case "seed":
      return cmdSeed(ctx, req);
    case "help":
      return cmdHelp(ctx);
    default:
      throw new CliError(
        `unknown command "${req.command}"; expected one of ${COMMANDS.join(", ")}`,
      );
  }
}

/**
 * Build a context for a ledger path and run one request. Opens the store,
 * dispatches, closes the store.
 */
export async function runCli(
  opts: CliOptions,
  req: CliRequestLike,
): Promise<number> {
  await opts.store.open();
  const ctx: CliContext = {
    store: opts.store,
    clock: opts.clock,
    io: opts.io,
    ledgerPath: opts.ledgerPath,
  };
  try {
    return await dispatch(ctx, req);
  } finally {
    await opts.store.close();
  }
}

/** Re-exported for tests: the default threshold used by list/due. */
export { DEFAULT_THRESHOLD_DAYS };