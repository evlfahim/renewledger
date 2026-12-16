# Changelog

All notable changes to this project are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/); versions follow
[SemVer](https://semver.org/).

## [0.1.0] — 2026-12-16

First release: a complete local-first subscription ledger with a DOM-free core,
a Preact UI, an MV3 browser extension and a `renewctl` CLI sharing one package.

### Added

- **Schema & validation** — `Subscription` record (schema version 3) with
  hand-rolled validators that report every problem at once, plus
  schema-versioned storage with real v1 → v2 → v3 migrations.
- **Date & money core** — cycle expansion, next-renewal projection from a fixed
  anchor, trial countdown, monthly/yearly cost normalization, and multi-currency
  conversion from a local, overridable rate table. All pure functions with an
  injected `Clock`; leap-month and annual edges tested.
- **Lifecycle state machine** — trialing → active → expiring →
  cancelled-at-period-end → cancelled / paused, with `decisionDate` and
  `daysUntilDecision` so cancellations happen deliberately before a charge.
- **Inbox capture parser** — rule-based extraction of merchant, amount,
  currency, cycle, trial end and renewal date from pasted text or raw `.eml`
  (quoted-printable, base64, multipart), each field with a confidence score and
  the source slice it matched; five checked-in fixtures.
- **Cancellation path model** — ordered steps, deep link, method
  (self-serve / email / chat / phone / App Store), prorated-refund and
  keep-benefit-until flags; every subscription resolves to at least one
  actionable path (tested for all five methods).
- **Cancel-action generator** — deterministic prefilled `mailto:`, copyable
  nudge text and RFC 5545 `.ics` reminder; the terminal state is an action,
  not a chart.
- **Persistence** — Dexie/IndexedDB adapter and Node JSON-file adapter behind
  one `LedgerStore` interface, with versioned envelopes migrated and validated
  on read; both run the same contract test suite.
- **Ledger UI** — list sorted by next decision, live countdowns, a "needs a
  decision" banner, a monthly/yearly burn strip, and a detail pane showing the
  exact cancel path.
- **Capture UI** — paste or drop an email → parsed draft with confidence-
  highlighted fields and inline missing-field warnings → edit → save.
- **Cancel UI** — one-click mailto, copy nudge, undoable "cancel at period
  end" toggle, and a per-subscription reminder threshold.
- **`renewctl` CLI** — `add`, `list`, `due`, `capture <file>`, `cancel-draft`,
  `export`/`import` and `seed`, verified end-to-end against a temp ledger file.
- **MV3 extension** — popup shows what is due on the current site domain within
  an N-day threshold and captures the billing page URL as a pending draft,
  reusing the same core.
- **Plugin surface** — `@renewledger/core` bundled as DOM-free ESM + `.d.ts`
  (`npm run build:core`), enforced by an eslint rule and a bundle test; the UI,
  extension and CLI are all just adapter hosts.
- **Tooling** — TypeScript, vitest (292 tests across 17 files), eslint flat
  config, tsup, vite; `npm run verify` runs typecheck, lint, tests and all
  three builds.