/**
 * The renewctl CLI tests: argument parsing plus a scripted end-to-end run
 * against a temp ledger file (add → list → due → capture → cancel-draft →
 * export → import into a fresh ledger).
 */

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  CliError,
  parseArgs,
  HELP_TEXT,
  dispatch,
  runCli,
  sortByDecision,
  subscriptionFromAddFlags,
  demoSubscriptions,
  type CliContext,
  type CliIo,
} from "../src/cli/index.js";
import { main } from "../src/cli/main.js";
import { JsonFileLedgerStore } from "../src/store/index.js";
import { validateSubscription } from "../src/core/index.js";
import type { Subscription } from "../src/core/index.js";

/** A fixed clock: 2026-12-16T12:00:00Z. */
const NOW = Date.parse("2026-12-16T12:00:00Z");
const clock = { now: () => NOW };

/** Collect io output for assertions. */
function makeIo(): CliIo & { lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return {
    lines,
    errors,
    out: (t) => lines.push(t),
    err: (t) => errors.push(t),
  };
}

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

describe("parseArgs", () => {
  it("defaults to help when argv is empty", () => {
    const req = parseArgs([]);
    expect(req.command).toBe("help");
    expect(req.help).toBe(false);
  });

  it("parses a command with positional args and value flags", () => {
    const req = parseArgs([
      "capture",
      "mail.eml",
      "--ledger",
      "/tmp/l.json",
      "--now=1700000000000",
    ]);
    expect(req.command).toBe("capture");
    expect(req.positional).toEqual(["mail.eml"]);
    expect(req.flags["ledger"]).toBe("/tmp/l.json");
    expect(req.flags["now"]).toBe("1700000000000");
  });

  it("parses boolean flags without values", () => {
    const req = parseArgs(["due", "--days", "3", "--help"]);
    expect(req.flags["days"]).toBe("3");
    expect(req.help).toBe(true);
  });

  it("rejects unknown commands", () => {
    expect(() => parseArgs(["frobnicate"])).toThrow(CliError);
  });

  it("rejects value flags with no value", () => {
    expect(() => parseArgs(["add", "--name"])).toThrow(/requires a value/);
  });
});

// ---------------------------------------------------------------------------
// End-to-end against a temp ledger file
// ---------------------------------------------------------------------------

describe("renewctl end-to-end", () => {
  let dir: string;
  let ledgerPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "renewctl-"));
    ledgerPath = join(dir, "ledger.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** Run one CLI invocation against the temp ledger; returns io + exit code. */
  async function run(
    argv: string[],
    overrides: { ledgerPath?: string } = {},
  ): Promise<{ code: number; io: ReturnType<typeof makeIo> }> {
    const io = makeIo();
    // `main` builds its own JsonFileLedgerStore from `--ledger` (default
    // ledgerPath), so the store is exercised through the real entry point.
    const code = await main(
      ["--ledger", overrides.ledgerPath ?? ledgerPath, ...argv],
      io,
    );
    return { code, io };
  }

  it("add → list → due → capture → cancel-draft → export → import", async () => {
    // --- add two subscriptions -------------------------------------------
    const add1 = await run([
      "add",
      "--name", "Netflix",
      "--price", "15.49",
      "--currency", "usd",
      "--cycle", "monthly",
      "--renewal", "2026-12-20",
      "--cancel-method", "self-serve",
      "--status", "active",
      "--cancel-url", "https://netflix.com/cancel",
    ]);
    expect(add1.code).toBe(0);
    expect(add1.io.lines.join("\n")).toContain("added sub-netflix (Netflix)");

    const add2 = await run([
      "add",
      "--name", "Acme Cloud",
      "--price", "99",
      "--currency", "EUR",
      "--cycle", "yearly",
      "--renewal", "2027-06-01",
      "--cancel-method", "email",
      "--status", "active",
      "--trial-end", "2026-12-18",
    ]);
    expect(add2.code).toBe(0);

    // --- list: sorted by decision date ------------------------------------
    const list = await run(["list"]);
    expect(list.code).toBe(0);
    const listText = list.io.lines.join("\n");
    expect(listText).toContain("sub-netflix");
    expect(listText).toContain("sub-acme-cloud");
    // Netflix renews 2026-12-20 (decision 2026-12-13, already due) so it
    // sorts before Acme Cloud (decision 2027-05-25).
    const netflixIdx = list.io.lines.findIndex((l) => l.startsWith("sub-netflix"));
    const acmeIdx = list.io.lines.findIndex((l) => l.startsWith("sub-acme-cloud"));
    expect(netflixIdx).toBeGreaterThan(0); // header line first
    expect(netflixIdx).toBeLessThan(acmeIdx);

    // --- due: only Netflix is due within 7 days ---------------------------
    const due = await run(["due", "--days", "7"]);
    expect(due.code).toBe(0);
    const dueText = due.io.lines.join("\n");
    expect(dueText).toContain("sub-netflix");
    expect(dueText).not.toContain("sub-acme-cloud");

    // --- capture from a fixture email -------------------------------------
    const fixture = join(dir, "receipt.txt");
    await writeFile(
      fixture,
      [
        "Subject: Receipt for Spotify Premium",
        "",
        "Total due today: $11.99",
        "Billed monthly.",
        "Your next payment is on 2027-01-10.",
        "",
      ].join("\n"),
      "utf8",
    );
    const cap = await run(["capture", fixture, "--now", String(NOW)]);
    expect(cap.code).toBe(0);
    expect(cap.io.lines.join("\n")).toContain("captured sub-spotify-premium (Spotify Premium)");

    // The captured subscription is now in the ledger.
    const list2 = await run(["list"]);
    expect(list2.io.lines.join("\n")).toContain("sub-spotify-premium");

    // --- cancel-draft: mailto, nudge and .ics ------------------------------
    const draft = await run(["cancel-draft", "sub-netflix", "--email", "bye@netflix.com"]);
    expect(draft.code).toBe(0);
    const draftText = draft.io.lines.join("\n");
    expect(draftText).toContain("mailto:bye@netflix.com");
    expect(draftText).toContain("Cancel%20Netflix%20subscription");
    expect(draftText).toContain("Please cancel my Netflix subscription.");
    expect(draftText).toContain("BEGIN:VCALENDAR");
    expect(draftText).toContain("DTSTART;VALUE=DATE:20261213");

    // Unknown id is a runtime error (exit 2).
    const missing = await run(["cancel-draft", "nope"]);
    expect(missing.code).toBe(2);

    // --- export to stdout and to a file ------------------------------------
    const exp = await run(["export"]);
    expect(exp.code).toBe(0);
    const exported = JSON.parse(exp.io.lines.join("\n"));
    expect(exported.version).toBe(3);
    expect(Object.keys(exported.subs).sort()).toEqual([
      "sub-acme-cloud",
      "sub-netflix",
      "sub-spotify-premium",
    ]);

    const outPath = join(dir, "out", "copy.json");
    const expFile = await run(["export", "--out", outPath]);
    expect(expFile.code).toBe(0);
    const onDisk = JSON.parse(await readFile(outPath, "utf8"));
    expect(Object.keys(onDisk.subs)).toHaveLength(3);

    // --- import into a fresh ledger ----------------------------------------
    const freshPath = join(dir, "fresh.json");
    const imp = await run(["import", outPath, "--ledger", freshPath]);
    expect(imp.code).toBe(0);
    expect(imp.io.lines.join("\n")).toContain("imported 3 subscription(s)");

    const listFresh = await run(["list", "--ledger", freshPath]);
    expect(listFresh.io.lines.join("\n")).toContain("sub-netflix");
    expect(listFresh.io.lines.join("\n")).toContain("sub-spotify-premium");
  });

  it("seed fills a ledger with demo data and refuses without --force", async () => {
    // --- seed into an empty ledger -----------------------------------------
    const seed = await run(["seed", "--now", String(NOW)]);
    expect(seed.code).toBe(0);
    const seedText = seed.io.lines.join("\n");
    expect(seedText).toContain("seeded 6 demo subscription(s)");
    expect(seedText).toContain("sub-demo-netflix");
    expect(seedText).toContain("sub-demo-trial");

    // --- the seeded ledger lists and has a due entry ------------------------
    const list = await run(["list"]);
    expect(list.code).toBe(0);
    const listText = list.io.lines.join("\n");
    for (const id of [
      "sub-demo-netflix",
      "sub-demo-acme-cloud",
      "sub-demo-trial",
      "sub-demo-podcast",
      "sub-demo-gym",
      "sub-demo-newsstand",
    ]) {
      expect(listText).toContain(id);
    }
    const due = await run(["due", "--days", "7"]);
    expect(due.io.lines.join("\n")).toContain("sub-demo-netflix");

    // --- seeding again without --force is a runtime error -------------------
    const again = await run(["seed"]);
    expect(again.code).toBe(2);
    expect(again.io.errors.join("\n")).toContain("--force");

    // --- with --force it re-seeds (idempotent put) --------------------------
    const forced = await run(["seed", "--force"]);
    expect(forced.code).toBe(0);
    const list2 = await run(["list"]);
    expect(list2.io.lines.filter((l) => l.startsWith("sub-demo-")).length).toBe(6);
  });

  it("add rejects invalid flags with a usage error", async () => {
    const res = await run([
      "add",
      "--name", "Bad",
      "--price", "5",
      "--currency", "USD",
      "--cycle", "decade",
      "--renewal", "2026-12-20",
      "--cancel-method", "self-serve",
      "--status", "active",
    ]);
    expect(res.code).toBe(1);
    expect(res.io.errors.join("\n")).toContain("cycle: must be one of");
  });

  it("capture fails on a file with no merchant", async () => {
    const fixture = join(dir, "empty.txt");
    await writeFile(fixture, "12345\n", "utf8");
    const res = await run(["capture", fixture]);
    expect(res.code).toBe(1);
    expect(res.io.errors.join("\n")).toMatch(/merchant|amount/);
  });

  it("help prints the usage text", async () => {
    const res = await run(["help"]);
    expect(res.code).toBe(0);
    expect(res.io.lines.join("\n")).toContain("renewctl — the RenewLedger CLI");
    expect(res.io.lines.join("\n")).toContain("cancel-draft");
  });

  it("--help on any command prints help", async () => {
    const res = await run(["list", "--help"]);
    expect(res.code).toBe(0);
    expect(res.io.lines.join("\n")).toContain("Usage: renewctl");
  });
});

// ---------------------------------------------------------------------------
// Unit-level handler tests
// ---------------------------------------------------------------------------

describe("cli handlers", () => {
  let dir: string;
  let ledgerPath: string;
  let store: JsonFileLedgerStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "renewctl-unit-"));
    ledgerPath = join(dir, "ledger.json");
    store = new JsonFileLedgerStore({ path: ledgerPath });
    await store.open();
  });

  afterEach(async () => {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  function ctx(io: CliIo): CliContext {
    return { store, clock, io, ledgerPath };
  }

  it("subscriptionFromAddFlags builds a valid subscription", () => {
    const sub = subscriptionFromAddFlags(
      {
        name: "Hulu",
        price: "17.99",
        currency: "usd",
        cycle: "monthly",
        renewal: "2027-01-01",
        "cancel-method": "chat",
        status: "active",
        "cancel-path": "Show;Account;Cancel plan",
      },
      clock,
    );
    expect(sub.id).toBe("sub-hulu");
    expect(sub.price).toBe(17.99);
    expect(sub.currency).toBe("USD");
    expect(sub.cancelPath).toEqual(["Show", "Account", "Cancel plan"]);
    expect(sub.createdAt).toBe(NOW);
  });

  it("sortByDecision puts due subscriptions first and nulls last", () => {
    const mk = (id: string, renewal: string, status: Subscription["status"]): Subscription => ({
      id,
      name: id,
      price: 1,
      currency: "USD",
      cycle: "monthly",
      nextRenewal: renewal,
      cancelPath: ["Cancel"],
      cancelMethod: "self-serve",
      status,
      createdAt: NOW,
    });
    const a = mk("a", "2026-12-20", "active"); // decision 2026-12-13 (due)
    const b = mk("b", "2027-03-01", "active"); // decision 2027-02-22
    const c = mk("c", "2027-01-01", "cancelled"); // no decision
    const sorted = sortByDecision([c, b, a]);
    expect(sorted.map((s) => s.id)).toEqual(["a", "b", "c"]);
  });

  it("dispatch routes commands and returns exit codes", async () => {
    const io = makeIo();
    const code = await dispatch(ctx(io), parseArgs(["list"]));
    expect(code).toBe(0);
    expect(io.lines).toContain("(no subscriptions)");
  });

  it("runCli opens and closes the store around dispatch", async () => {
    const io = makeIo();
    const code = await runCli(
      { store, clock, io, ledgerPath },
      parseArgs(["list"]),
    );
    expect(code).toBe(0);
    // Re-running after close re-opens cleanly.
    const code2 = await runCli(
      { store, clock, io, ledgerPath },
      parseArgs(["list"]),
    );
    expect(code2).toBe(0);
  });

  it("HELP_TEXT documents every command", () => {
    for (const cmd of ["add", "list", "due", "capture", "cancel-draft", "export", "import", "seed"]) {
      expect(HELP_TEXT).toContain(cmd);
    }
  });
});

// ---------------------------------------------------------------------------
// Demo seed data
// ---------------------------------------------------------------------------

describe("demoSubscriptions", () => {
  it("is deterministic for a fixed clock and covers every status", () => {
    const a = demoSubscriptions(clock);
    const b = demoSubscriptions(clock);
    expect(a).toEqual(b);
    expect(a.length).toBe(6);
    const statuses = new Set(a.map((s) => s.status));
    expect(statuses).toEqual(
      new Set(["active", "trialing", "expiring", "cancelled-at-period-end", "paused"]),
    );
    // Every record validates against the schema.
    for (const sub of a) {
      const check = validateSubscription(sub);
      expect(check.ok, `${sub.id}: ${check.errors.join("; ")}`).toBe(true);
    }
    // Renewal dates are relative to the clock (Netflix renews in 4 days).
    const netflix = a.find((s) => s.id === "sub-demo-netflix");
    expect(netflix?.nextRenewal).toBe("2026-12-20");
  });

  it("shifts renewal dates when the clock moves", () => {
    const later = demoSubscriptions({ now: () => NOW + 30 * 86_400_000 });
    const netflix = later.find((s) => s.id === "sub-demo-netflix");
    expect(netflix?.nextRenewal).toBe("2027-01-19");
  });
});