# RenewLedger

**A local-first subscription ledger that ends every entry in a one-click cancel — not a spending chart.**

Paste or drop a signup/trial confirmation email and RenewLedger extracts the merchant, price, trial end, renewal date and the *exact* cancellation path; when a decision is due, it hands you a prefilled cancel email, a copyable nudge or a calendar reminder instead of another graph. No account, no bank link, no paid API.

<p align="center">
  <img src="docs/screenshots/desktop.png" alt="RenewLedger desktop ledger view" width="720" />
  <br />
  <img src="docs/screenshots/mobile.png" alt="RenewLedger mobile ledger view" width="320" />
</p>

## Why RenewLedger?

| | Bank linking | Capture from email | Cancel path recorded | Ends in a cancel action | Local-first |
| --- | --- | --- | --- | --- | --- |
| **RenewLedger** | — | ✅ | ✅ (ordered steps, deep link, method) | ✅ mailto / nudge / .ics | ✅ IndexedDB or JSON file |
| Rocket Money | ✅ required | — | — | — (ends in a spending chart) | partial |
| Bobby | — | — (manual entry only) | — | — | ✅ |
| Outlayr | — | — (one feature in an expense app) | — | — | partial |
| eshterakino | — | — | — | — (reminders, nothing after) | ✅ |
| JerryyrreJ/subscription-management | — | ✅ (AI + REST API) | — | — | partial |

The differentiators: **local-first** (your ledger is a file you own), **capture from the confirmation email** (rule-based, no AI call), and a **terminal state that is an action** — a sent email, a copied nudge, a cancelled-at-period-end flag or a calendar reminder.

## Features

- **Inbox capture** — paste or drop a signup/trial confirmation (plain text or `.eml`, including base64 and multipart); rule-based extraction of merchant, amount, currency, cycle, trial end and renewal date, each field with a confidence score and the source slice it matched.
- **Exact cancellation path** — ordered clicks, deep link, and the method (self-serve / email / chat / phone / App Store), plus prorated-refund and keep-benefit-until flags. Every subscription resolves to at least one actionable path (tested).
- **One-click cancel** — prefilled `mailto:` to the vendor, copyable nudge text, or a deterministic `.ics` reminder. The terminal state is an action, not a graph.
- **Trial countdown with a decision date** — N days before trial end (default 7, overridable per subscription), so you cancel deliberately instead of getting charged.
- **Lifecycle state machine** — trialing → active → expiring → cancelled-at-period-end → cancelled / paused, with an undoable "cancel at period end" toggle.
- **Correct money** — per-cycle normalization to monthly/yearly cost, multi-currency with a local, overridable rate table.
- **Local-first persistence** — IndexedDB (Dexie) in the browser, a JSON file on disk in Node, both behind one `LedgerStore` interface, with schema-versioned records and real migrations.
- **Deterministic core** — every date rule (leap months, annual edges, countdowns) is a pure function with an injected clock, fully tested.
- **`renewctl` CLI** — headless `add`, `list`, `due`, `capture <file>`, `cancel-draft`, `export`/`import` and `seed`.
- **MV3 browser extension** — reuses the same core: shows what is due on the site you are on and captures the billing page URL.

## Install & run

Requires **Node 22+**.

```bash
npm install
npm run dev        # vite dev server for the Preact ledger UI
```

Other scripts:

```bash
npm test           # vitest suite
npm run typecheck  # tsc --noEmit
npm run lint       # eslint
npm run build:core # tsup: DOM-free core as ESM + .d.ts → dist/core
npm run build:cli  # renewctl CLI → dist/cli (+ executable bin)
npm run build:ext  # MV3 extension → dist/ext (load unpacked in Chrome)
npm run build:ui   # static UI build → dist/ui
npm run verify     # typecheck + lint + test + all three builds
```

Headless, with the CLI:

```bash
./dist/cli/renewctl.mjs --ledger ledger.json seed   # deterministic demo data
./dist/cli/renewctl.mjs --ledger ledger.json due --days 7
./dist/cli/renewctl.mjs --ledger ledger.json cancel-draft sub-netflix --email bye@netflix.com
```

## Tests

`npm test` runs the vitest suite (292 tests across 17 files): schema validators, date/money math with an injected clock, every lifecycle transition including leap-month and annual edges, five checked-in capture fixtures, the cancel-path guarantee for all five methods, byte-for-byte cancel-action output, both persistence adapters (fake-indexeddb + a temp dir), the DOM-free core bundle, the CLI end-to-end, and the UI/extension view models. `npm run verify` runs everything: typecheck, lint, tests and all three builds.

## Use it as a plugin

`@renewledger/core` is a DOM-free ESM package (`npm run build:core` → `dist/core`, asserted by `test/coreBundle.test.ts`: no browser globals, no UI/store imports, loads in plain Node). The core renders nothing itself — it receives three injected adapters:

- **`LedgerStore`** — persistence (`open`/`close`/`list`/`get`/`put`/`remove`/`clear`/`count`). Two adapters ship: `JsonFileLedgerStore` (Node) and `DexieLedgerStore` (browser/extension). Implement the interface for any other backend.
- **`Clock`** — `{ now(): number }`, epoch ms. Inject a fake clock and every date rule becomes testable.
- **Mail adapter** — the core generates the artifacts (`buildCancelMailto`, `buildCancelActions` → mailto + nudge + `.ics`); your host decides what to do with them.

Three reference consumers prove the split:

- **MV3 extension** (`src/ext/`) — filters subscriptions by the current site domain and an N-day threshold, captures the billing page URL. `npm run build:ext`, then load `dist/ext` in Chrome.
- **CLI** (`src/cli/`) — `JsonFileLedgerStore` + `systemClock` + stdout; every command is a thin wrapper over tested core functions.
- **Editor plugin** (Obsidian / Neovim / anything) — implement `LedgerStore` over your own storage, inject a `Clock`, and call the pure functions:

```ts
import {
  parseCapture,
  decisionDate,
  daysUntilDecision,
  resolveCancelPath,
  buildCancelActions,
  systemClock,
} from "@renewledger/core"; // dist/core after `npm run build:core`

const draft = parseCapture(emailText, { now: systemClock.now() }); // 1. capture
const due = decisionDate(sub, 7);                                  // 2. decide
const days = daysUntilDecision(sub, systemClock, 7);
const path = resolveCancelPath(sub);                               // 3. cancel
const actions = buildCancelActions(sub, { clock: systemClock, email: "support@vendor.com" });
// actions.mailto / actions.nudge / actions.ics — render or send as you like.
```

Because the core is pure and DOM-free, a plugin gets the tested behavior for free — the same code path exercised by the vitest suite, the CLI's end-to-end test and the extension build.

## Layout

```
src/core/   DOM-free deterministic core (schema, date/money math, state machine,
            capture parser, cancel-path resolver, action generator).
src/store/  Persistence adapters behind one LedgerStore interface.
src/cli/    The renewctl CLI over the JSON-file store.
src/ui/     Preact ledger UI; only ever a consumer of the core.
src/ext/    MV3 extension popup + background service worker.
test/       vitest suite (fake-indexeddb for store tests).
```

## License

MIT