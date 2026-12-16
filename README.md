# RenewLedger

A local-first subscription ledger that reads your signup and trial confirmation
emails, records price, trial end, renewal date and the exact cancellation path,
and ends every entry in a one-click cancel email or nudge instead of a spending
chart.

No account, no bank link, no paid API. IndexedDB in the browser, a JSON file on
disk, and a DOM-free TypeScript core (`src/core`) that the Preact UI, the MV3
extension and the `renewctl` CLI all reuse.

## Requirements

- Node 22+

## Run it

```bash
npm install

npm test          # vitest suite (test/**/*.test.ts)
npm run typecheck # tsc --noEmit
npm run lint      # eslint (flat config)
npm run build:core# tsup: bundles src/core as ESM + .d.ts into dist/core
npm run build:cli # tsup: bundles the renewctl CLI into dist/cli (+ bin)
npm run build:ext # tsup: bundles the MV3 extension into dist/ext
npm run build:ui  # vite: bundles the Preact UI into dist/ui
npm run dev       # vite dev server for the UI
npm run verify    # typecheck + lint + test + build:core + build:cli + build:ext
```

## Layout

```
src/core/   DOM-free deterministic core (schema, date/money math, state
            machine, capture parser, cancel-path resolver, action generator).
            Receives a LedgerStore, Clock and MailClient — never touches the DOM.
src/store/  Persistence adapters behind one LedgerStore interface:
            Dexie/IndexedDB (browser, extension) and JSON file (Node, CLI).
src/cli/    The renewctl CLI: headless add/list/due/capture/cancel-draft/
            export/import/seed over a JSON-file ledger.
src/ui/     Preact UI; only ever a consumer of the core.
test/       vitest tests (fake-indexeddb available for store tests).
```

## Data model

`src/core/schema.ts` defines the `Subscription` record (schema version 3):

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | stable, non-empty |
| `name` | string | merchant / product name |
| `price` | number | per cycle, >= 0 |
| `currency` | string | ISO-4217, uppercase (e.g. `USD`) |
| `cycle` | `weekly \| monthly \| yearly` | |
| `nextRenewal` | `YYYY-MM-DD` | next renewal date |
| `trialEndsAt` | `YYYY-MM-DD`? | absent when there is no trial |
| `cancelPath` | string[] | ordered clicks, at least one step |
| `cancelUrl` | string? | deep link to the cancel page |
| `cancelMethod` | `self-serve \| email \| chat \| phone \| app-store` | |
| `proratedRefund` | boolean? | mid-period cancel earns a prorated refund |
| `keepBenefitUntil` | boolean? | benefit kept until the paid period ends |
| `status` | `trialing \| active \| expiring \| cancelled-at-period-end \| cancelled \| paused` | |
| `notes` | string? | free-form |
| `createdAt` | number | epoch ms |
| `reminderThresholdDays` | number? | per-subscription reminder threshold (days before the decision date); absent means the app default |

`validateSubscription(raw)` is hand-rolled: it reports **every** problem at
once with field paths, rejects impossible calendar dates, and trims names.
`StoredSubscription` pairs a payload with a schema `version`; `validateStored`
runs `migrateRecord` first so the ledger survives upgrades (newer versions are
rejected; the v1 → v2 migration fills `proratedRefund` / `keepBenefitUntil`
from the per-method defaults in `METHOD_DEFAULTS`; v2 → v3 adds the optional
`reminderThresholdDays`, which needs no backfill).

## Date & money core

`src/core/money.ts` is the deterministic date/money layer — pure functions,
UTC calendar dates, an injected `Clock`:

- `addMonths` / `addYears` / `addCycle` — month arithmetic that clamps to the
  last day of the target month (Jan 31 + 1 month → Feb 28, or Feb 29 in a leap
  year; Feb 29 + 1 year → Feb 28).
- `expandCycle(anchor, cycle, count)` — the next `count` renewal dates from a
  fixed anchor.
- `nextRenewalFrom(anchor, cycle, clock)` — projects a stale anchor forward to
  the first renewal on or after "today" without mutating the anchor.
- `daysUntilTrialEnd(trialEndsAt, clock)` — countdown, negative when past,
  `null` when there is no trial.
- `monthlyCost` / `yearlyCost` — per-cycle normalization (weekly = 52 cycles/yr).
- `RateTable` + `convert` / `toBase` / `fromBase` — multi-currency
  normalization from a local, overridable rate table.

## Inbox capture parser

`src/core/capture.ts` turns a pasted signup/trial confirmation email (plain
text or raw `.eml`) into a `CaptureDraft` without any AI call:

- `parseEml(raw)` — splits headers from body and decodes the body, handling
  quoted-printable, base64 and `multipart/alternative` (picks the plain-text
  part).
- `parseDateText(text, now?)` — recognizes ISO dates, numeric dates
  (`12/03/2026`, `2026-03-12`), textual dates (`March 12, 2026`, `12 Mar 2026`)
  and relative phrases (`in 14 days`, `tomorrow`) against an injected clock.
- `parseCapture(raw, options?)` — rule-based extraction of merchant, amount,
  currency, billing cycle, trial end and renewal date. Every field comes back
  as a `CapturedField` with a confidence score, the source slice it was found
  in, and the draft lists `missing` fields so the UI can highlight what needs
  manual entry.
- Fixtures live in `test/fixtures/` (Netflix confirmation, Acme trial `.eml`,
  GitHub receipt, Spotify annual, weekly base64 `.eml`) and are asserted in
  `test/capture.test.ts`.

## Cancellation path

`src/core/cancelPath.ts` models the exact route out of every subscription:

- `resolveCancelPath(sub)` — turns a `Subscription` into a `ResolvedCancelPath`
  with the ordered steps, the deep link, the method, the `proratedRefund` and
  `keepBenefitUntil` flags (falling back to the per-method defaults in
  `METHOD_DEFAULTS`), a concrete `route` (`deep-link` > `steps` > `contact`),
  an `actionable` verdict and deterministic numbered `instructions`.
- `resolveRoute(steps, deepLink, method)` — the route rule on its own: a deep
  link wins, otherwise self-serve uses the recorded steps, otherwise the user
  contacts the vendor (email/chat/phone/app-store).
- `cancelPathSummary(sub)` — a one-line deterministic summary for lists.

The guarantee tested in `test/cancelPath.test.ts`: **every** subscription with
at least one step resolves to at least one actionable path, for all five
methods, with and without a deep link.


## Cancel-action generator

`src/core/cancelAction.ts` turns a subscription into its terminal state — an
action, not a chart. All three artifacts are deterministic functions of the
subscription plus an injected `Clock`:

- `buildCancelMailto(sub, email)` — a prefilled `mailto:` URL to the vendor
  with subject `Cancel <name> subscription` and the nudge text as the body,
  percent-encoded.
- `buildNudgeText(sub)` — copyable nudge text: the ask, the price, the next
  renewal, the trial end (when trialing), the prorated-refund and
  keep-benefit-until flags, and the numbered cancel instructions from the
  resolved cancel path.
- `buildIcsReminder(sub, clock, thresholdDays?)` — a full `.ics` file (RFC
  5545 VEVENT, CRLF line endings, 75-octet folding, escaped text values) with
  an all-day reminder on the decision date (trial end or renewal minus
  `thresholdDays`, default 7; terminal states fall back to the next renewal).
  `DTSTAMP` comes from the injected clock, so output is fully deterministic.
- `buildCancelActions(sub, { clock, email, thresholdDays? })` — bundles all
  three plus a suggested `icsFileName` (`renewledger-<id>.ics`).

`test/cancelAction.test.ts` asserts the exact byte-for-byte output of the
mailto, the nudge text and the .ics file, including folding, escaping, the
decision-date rule and determinism across runs.

## Persistence

`src/store/` puts two adapters behind one `LedgerStore` interface
(`open`/`close`/`list`/`get`/`put`/`remove`/`clear`/`count`):

- **`JsonFileLedgerStore`** (Node) — a single JSON file on disk. Parent
  directories are created on open; writes go to `<path>.tmp` and are renamed
  over the target, and concurrent writes are serialized through an internal
  promise chain so read-modify-write cannot interleave.
- **`DexieLedgerStore`** (browser / MV3 extension) — IndexedDB via Dexie.
  Accepts a pre-built `LedgerDatabase` for tests that want to inspect or
  reset the same DB.

Both adapters store `{ version, sub }` envelopes and run every record through
`migrateRecord` + `validateSubscription` on read, so a version-1 ledger opens
cleanly in a version-2 build (the `proratedRefund` / `keepBenefitUntil` flags
are filled from per-method defaults) and a corrupt record surfaces as a
`LedgerStoreError` instead of a silent mangle. Records newer than the build
are rejected rather than mangled.

`test/store.test.ts` runs the same contract suite against both adapters —
round-trips, sorted listing, replace-on-duplicate, v1 migration, invalid
payloads, delete/clear/count, and persistence across close/re-open — using
fake-indexeddb and a temp dir, both deleted afterwards.

## Core/UI boundary

`src/core` is the DOM-free heart of the project: it may not reference
`document`, `window`, `navigator`, storage, `fetch` or any other browser
global, and it may not import the UI (`src/ui`) or store (`src/store`)
layers — consumers inject a `LedgerStore`, `Clock` and mail adapter instead.

Two guards enforce this:

- **eslint** — a `src/core/**` override adds `no-restricted-globals`
  (document/window/navigator/localStorage/fetch/…) and
  `no-restricted-imports` (no `../ui` or `../store` imports).
- **`test/coreBundle.test.ts`** — bundles `src/core` with tsup into a temp
  dir and asserts the ESM output: export syntax with no `require()`, emitted
  `.d.ts`, zero browser globals, no UI/store imports, and that the bundle
  loads in plain Node with its pure functions working. It also asserts the
  checked-in `dist/core` build matches a fresh build, so `npm run verify`
  catches a stale bundle.

`npm run verify` runs typecheck, lint, the full test suite and `build:core`.

## Capture UI

The "+ Capture email" button (and the "Edit" button in the detail pane) opens
the capture pane. The view model lives in `src/ui/capture.ts` (DOM-free, tested
in `test/captureUi.test.ts`); `src/ui/capturePane.tsx` is a thin Preact shell:

- **Paste or drop** — a textarea for pasted confirmation text, plus drag-and-drop
  or a file picker for `.eml` files; the text is parsed live with the core's
  `parseCapture` against the injected clock.
- **Parsed draft with highlighted fields** — every field shows its confidence
  (color-coded high/medium/low) and the source slice the rule matched; fields
  the parser could not find are flagged "missing" inline with a warning border.
- **Edit** — every field is editable; a user edit takes full confidence, clears
  the highlight and recomputes the missing list and overall confidence.
- **Inline validation** — the core's hand-rolled validator reports every problem
  at once, mapped back onto the capture fields (`draftToSubscription`); Save is
  disabled until the form is valid.
- **Save** — `saveDraft` persists through the `LedgerStore` (new ids are slugged
  from the merchant name; re-saving with the same id replaces the record) and
  the pane closes, selecting the saved subscription.

## Ledger UI

`npm run dev` (or `npm run build:ui` for a static `dist/ui`) serves the Preact
app. It is a thin shell over the DOM-free view model in `src/ui/view.ts`:

- **Ledger list** sorted by next decision — decision-due subs first (most
  overdue first), then soonest decision, then terminal states (cancelled,
  paused, cancelled-at-period-end) by id.
- **Live countdowns** per row: trial countdowns for trialing subs, otherwise
  the decision countdown (`3 days left`, `due today`, `2 days overdue`).
- **"Needs a decision" banner** listing every due/overdue sub with a
  jump-to-review button.
- **Burn strip** — monthly and yearly totals over trialing/active/expiring
  subs, normalized per-cycle by the core's money math.
- **Detail pane** — the exact cancel path (ordered steps, deep link, method,
  prorated-refund and keep-benefit flags) plus the one-click actions: a
  prefilled cancel mailto and a copyable nudge text.

The UI imports only `src/store/browser.ts` (the browser-safe store surface),
so the Node JSON-file adapter never enters the browser bundle. All view-model
logic is tested in `test/ui.test.ts` against a fake clock and an in-memory
Dexie store.

## Cancel UI

The detail pane ends in the cancel action, never a chart. The view model lives
in `src/ui/cancel.ts` (DOM-free, tested in `test/cancelUi.test.ts`):

- **One-click mailto** — a prefilled `mailto:` to the vendor with the cancel
  subject and the nudge text as the body (`cancelActionsFor` /
  `buildCancelActions` from the core).
- **Copy nudge** — the same nudge text (price, renewal, flags and the numbered
  cancel instructions) copied to the clipboard with a "Copied!" confirmation.
- **"Cancel at period end" toggle with undo** — `toggleCancelAtPeriodEnd`
  moves a live sub (trialing/active/expiring) to `cancelled-at-period-end`
  through the lifecycle state machine's `cancel-requested` event and shows an
  undo bar; the toggle (or the Undo button, `undoCancelAtPeriodEnd`) restores
  the previous status.
- **Per-subscription reminder threshold** — a select in the detail pane
  (`setReminderThreshold`) overrides the app-wide default per subscription;
  the core's `decisionDate` prefers `sub.reminderThresholdDays` when set, so
  countdowns, the banner and the .ics reminder all follow the sub's own
  threshold. Clearing the select falls back to the default.

## renewctl CLI

`src/cli/` is the headless face of the same core: it consumes the DOM-free
core and the JSON-file `LedgerStore` adapter, so every command is a thin
wrapper over tested pure functions. Build it with `npm run build:cli`
(emit `dist/cli/main.js` plus an executable `dist/cli/renewctl.mjs` bin):

```bash
./dist/cli/renewctl.mjs --ledger ledger.json add \
  --name Netflix --price 15.49 --currency USD --cycle monthly \
  --renewal 2026-12-20 --cancel-method self-serve --status active
./dist/cli/renewctl.mjs --ledger ledger.json list        # sorted by next decision
./dist/cli/renewctl.mjs --ledger ledger.json due --days 7
./dist/cli/renewctl.mjs --ledger ledger.json capture receipt.eml
./dist/cli/renewctl.mjs --ledger ledger.json cancel-draft sub-netflix --email bye@netflix.com
./dist/cli/renewctl.mjs --ledger ledger.json export --out copy.json
./dist/cli/renewctl.mjs --ledger other.json import copy.json
./dist/cli/renewctl.mjs --ledger demo.json seed   # deterministic demo data
```

- **add** — validate flags through the schema validator and store the sub
  (`--cancel-path "a;b;c"` for ordered steps, `--trial-end`, `--cancel-url`,
  `--notes`).
- **list / due** — subscriptions sorted by decision date; `due` filters to
  those whose decision is due within N days (default 7).
- **capture \<file\>** — run the inbox capture parser over a confirmation
  email (plain text or .eml) and save the draft; missing fields fall back to
  defaults and the output reports confidence + missing fields.
- **cancel-draft \<id\>** — print the one-click cancel artifacts: the
  prefilled mailto, the copyable nudge text and the .ics reminder (honouring
  the sub's own `reminderThresholdDays`).
- **export / import** — write the ledger file (stdout or `--out`) and merge a
  ledger file into another ledger.
- **seed** — fill the ledger with deterministic demo subscriptions
  (`src/cli/seed.ts`) covering every lifecycle status, all three cycles and
  two currencies, with renewal dates computed relative to the clock. Refuses
  a non-empty ledger unless `--force` is passed.
- Global flags: `--ledger <file>` (default `./renewledger.json`) and
  `--now <epoch-ms>` for deterministic runs. Exit codes: 0 ok, 1 usage,
  2 runtime.

The whole CLI is tested end-to-end in `test/cli.test.ts`: a scripted run
(add → list → due → capture → cancel-draft → export → import) against a temp
ledger file in the OS temp folder, plus argument-parsing and handler unit
tests.

## Capture-and-cancel walkthrough

The end-to-end flow, in the browser UI (`npm run dev`) or headlessly with the
CLI. Every step is a pure core function, so the same flow works in the
extension or an editor plugin.

1. **Paste the confirmation email.** Click "+ Capture email" and paste (or
   drop) the signup/trial confirmation. The core's `parseCapture` extracts
   merchant, amount, currency, cycle, trial end and renewal date — each field
   comes back with a confidence score and the source slice it matched.
   Headless: `renewctl capture receipt.eml`.
2. **Review the draft.** The capture pane highlights every parsed field
   (color-coded by confidence) and flags missing fields inline. Edit anything:
   a user edit takes full confidence and recomputes the missing list.
3. **Save.** `draftToSubscription` validates the form through the schema
   validator (every problem reported at once); `saveDraft` persists it through
   the `LedgerStore`. The subscription lands in the ledger with status
   `trialing` or `active` (see `deriveStatus`).
4. **Watch the countdown.** The ledger list sorts by next decision: the
   lifecycle core's `decisionDate` is the trial end (for trialing subs) or the
   renewal minus the reminder threshold (default 7 days, overridable per
   subscription), and `daysUntilDecision` drives the live countdowns and the
   "needs a decision" banner. Headless: `renewctl due --days 7`.
5. **Decide.** When the decision is due, open the detail pane: it shows the
   exact cancel path (ordered steps, deep link, method, prorated-refund and
   keep-benefit flags) resolved by `resolveCancelPath`.
6. **Cancel in one click.** Either:
   - **mailto** — `buildCancelMailto` produces a prefilled email to the vendor
     with the nudge text as the body;
   - **copy nudge** — `buildNudgeText` gives copyable text with the price,
     renewal, flags and numbered cancel instructions;
   - **cancel at period end** — the toggle moves the sub through the lifecycle
     state machine (`cancel-requested` event) to `cancelled-at-period-end`,
     with an undo bar;
   - **reminder** — `buildIcsReminder` writes a deterministic `.ics` file for
     the decision date.
   Headless: `renewctl cancel-draft sub-netflix --email bye@netflix.com`
   prints all three artifacts.

The terminal state is always an action — a sent email, a copied nudge, a
cancelled-at-period-end flag or a calendar reminder — never a chart.

## Reuse `@renewledger/core` as a plugin

`src/core` is the DOM-free heart of the project: `npm run build:core` bundles
it as ESM + `.d.ts` into `dist/core` (asserted by `test/coreBundle.test.ts`:
no browser globals, no UI/store imports, loads in plain Node). Any consumer —
the Preact UI, the MV3 extension, the `renewctl` CLI, or an Obsidian/Neovim
plugin — is just another adapter host. The core receives three injected
interfaces and renders nothing itself:

### The three adapters

- **`LedgerStore`** (`src/store/store.ts`) — persistence:
  `open`/`close`/`list`/`get`/`put`/`remove`/`clear`/`count`. Two adapters
  ship: `JsonFileLedgerStore` (Node, a JSON file on disk) and
  `DexieLedgerStore` (browser/extension, IndexedDB via Dexie). Implement the
  interface yourself for any other backend; records are stored as
  `{ version, sub }` envelopes and migrated + validated on read.
- **`Clock`** (`src/core/index.ts`) — `{ now(): number }`, epoch ms. The core
  never reads the wall clock itself, so every date rule is testable: inject a
  fake clock and assert leap months, annual edges and countdowns
  deterministically. `systemClock` is the real one.
- **Mail adapter** — the core generates the artifacts; the host sends them.
  `buildCancelMailto(sub, email)` returns a `mailto:` URL and
  `buildCancelActions(sub, { clock, email, thresholdDays? })` bundles the
  mailto, the nudge text and the `.ics` file. Your host decides what to do
  with them: `window.open` in the browser, `chrome.tabs` in the extension,
  `console.log` in the CLI, or hand the `.ics` to the OS calendar.

### Extension

`src/ext/` is the reference consumer. The MV3 popup loads the same core,
filters subscriptions by the current site domain (`siteDomain` /
`matchSubsForSite` in `src/ext/site.ts`) and an N-day threshold, renders the
list, and captures the billing page URL as a pending draft
(`src/ext/drafts.ts`). Build with `npm run build:ext` and load `dist/ext` in
Chrome via "Load unpacked".

### CLI

`src/cli/` is the Node consumer: `JsonFileLedgerStore` + `systemClock` +
stdout as the mail adapter. Every command is a thin wrapper over tested core
functions (see the renewctl section above).

### Editor plugin (Obsidian / Neovim / anything else)

Implement `LedgerStore` over your own storage (a file, SQLite, a note),
inject a `Clock`, and call the pure functions directly:

```ts
import {
  parseCapture,
  validateSubscription,
  decisionDate,
  daysUntilDecision,
  resolveCancelPath,
  buildCancelActions,
  systemClock,
} from "@renewledger/core"; // dist/core after `npm run build:core`

// 1. Capture: parse a confirmation email into a draft.
const draft = parseCapture(emailText, { now: systemClock.now() });

// 2. Validate: every problem reported at once.
const check = validateSubscription(rawPayloadFromDraft(draft));

// 3. Decide: when is the user's decision due?
const due = decisionDate(sub, 7);
const days = daysUntilDecision(sub, systemClock, 7);

// 4. Cancel: the terminal action, not a chart.
const path = resolveCancelPath(sub);
const actions = buildCancelActions(sub, {
  clock: systemClock,
  email: "support@vendor.com",
});
// actions.mailto / actions.nudge / actions.ics — render or send as you like.
```

Because the core is pure and DOM-free, the same code path is exercised by the
vitest suite, the CLI's end-to-end test and the extension build — a plugin
gets the tested behavior for free.
