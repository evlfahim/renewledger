# RenewLedger

> A local-first subscription ledger that reads your signup and trial confirmation emails, records price, trial end, renewal date and the exact cancellation path, and ends every entry in a one-click cancel email or nudge instead of a spending chart.

Task: RenewLedger: local-first subscription ledger that watches signup and trial confirmations, records price, trial end, renewal date and the exact cancellation path, and ends in a one-click cancel email or nudge; better than Rocket Money/Bobby by staying local and ending in the cancel action rather than a spending chart, later a browser extension #productivity #web #browser _(idea from Jarvis)_

## Why it is better than what exists
- Rocket Money — needs bank linking and terminates in a spending chart; RenewLedger needs no bank and terminates in the cancel action
- Bobby — manual entry only and no cancellation route; RenewLedger captures from the confirmation email and records the exact path (clicks, deep link, self-serve vs email vs phone)
- Outlayr — subscriptions are one feature inside a broad expense app; RenewLedger is subscription-only and goes far deeper on trial end and cancel path
- eshterakino — excellent pre-charge reminders but nothing after the reminder; RenewLedger adds the cancel path and the one-click nudge
- JerryyrreJ/subscription-management — has AI capture and a REST API but no lifecycle state machine or cancel-action generator
- CodePal — proves local-first dashboards can be action-oriented rather than report-oriented; RenewLedger applies that pattern to renewals

## Features
- Paste or drop a signup/trial confirmation email and RenewLedger extracts merchant, amount, currency, trial end and renewal date instead of you re-typing it
- Every subscription carries an exact cancellation path: ordered clicks, deep link, and whether it is self-serve, email, chat, phone or App Store
- One-click cancel: prefilled mailto: to the vendor, copyable nudge text, or an .ics reminder — the terminal state is an action, not a graph
- Trial countdown with an explicit decision date N days before trial end, so you cancel deliberately rather than getting charged
- Lifecycle statuses — trialing, active, expiring, cancelled-at-period-end, paused — plus prorated-refund and keep-benefit-until flags
- Local-first: IndexedDB in the browser, JSON file on disk, no account, no bank link, no paid API
- Correct money: per-cycle normalization to monthly/yearly cost, multi-currency with a local rate table you can override
- renewctl CLI for headless capture, `due`, export/import and cancel drafts
- Schema-versioned store with real migrations so the ledger survives upgrades
- Deterministic core with an injected clock — every date rule is tested, including leap months and annual billing edges
- Browser extension reuses the same core: shows what is due on the site you are on and captures the billing page URL
- Optional sync is a later add-on; the app is fully usable offline from day one

## Stack
TypeScript + Node 22; Vite + Preact UI; Dexie/IndexedDB in the browser and a Node JSON-file adapter on disk behind one LedgerStore interface; tsup to bundle the DOM-free core as ESM; vitest + fake-indexeddb for tests; MV3 extension build. No server, no paid services.

## Becoming a plugin
Ship `@renewledger/core` as a DOM-free ESM package containing the schema, date/money math, lifecycle state machine, email capture parser, cancel-path resolver and cancel-action generator — all pure functions that receive a `LedgerStore`, `Clock` and `MailClient` interface. The Preact UI is just one consumer; the MV3 extension, a `renewctl` CLI, or an Obsidian/Neovim plugin are others, each supplying its own storage and mail adapter and rendering whatever it likes. `npm run build:core` emits the bundle and `npm run build:ext` proves the split by loading the same core in the extension popup.

## Steps
- [x] 1. Scaffold the repo: npm init, TypeScript, vitest, tsup, eslint, `src/core` and `src/ui`, plus `test`/`typecheck`/`verify` scripts, and land one smoke test — `npm test` green
- [x] 2. Define the Subscription schema (name, price, currency, cycle, nextRenewal, trialEndsAt, cancelPath, cancelUrl, cancelMethod, status, notes) with hand-rolled validators and a schema version — test valid and invalid fixtures
- [x] 3. Implement the date/money core: cycle expansion, next-renewal projection from a fixed anchor, trial end, monthly and yearly cost, currency normalization from a local rate table — test with an injected clock and 6 fixtures
- [x] 4. Implement the lifecycle state machine (trialing → active → expiring → cancelled-at-period-end → cancelled/paused) and `daysUntilDecision` — test every transition including leap-month and annual edges
- [x] 5. Build the inbox capture parser: rule-based extraction of merchant, amount, currency, trial end and renewal date from pasted confirmation text or .eml — test against 5 checked-in fixtures
- [x] 6. Model the cancellation path: ordered steps, deep link, method (self-serve/email/chat/phone/app-store), prorated flag, keep-benefit-until flag — test that every subscription resolves to at least one actionable path
- [x] 7. Write the cancel-action generator: prefilled mailto:, copyable nudge text and an .ics reminder file — assert exact deterministic output in tests
- [x] 8. Add persistence: a Dexie/IndexedDB adapter plus a Node JSON-file adapter behind one `LedgerStore` interface, with versioned migration — test both with fake-indexeddb and a temp dir
- [x] 9. Enforce the core/UI boundary: core imports no DOM or browser globals; add an eslint rule and a test that bundles `src/core` with tsup and asserts the ESM output — `npm run verify`
- [x] 10. Build the ledger UI: list sorted by next decision, live countdowns, a 'needs a decision' banner, a monthly/yearly burn strip, and a detail pane showing the cancel path
- [x] 11. Build the capture UI: paste or drop an email → parsed draft with highlighted fields → edit → save, showing confidence and missing fields inline
- [x] 12. Build the cancel UI: one-click mailto, copy nudge, 'cancel at period end' toggle with undo, and a per-subscription reminder threshold
- [x] 13. Add the `renewctl` CLI: add, list, due, capture <file>, cancel-draft, export/import — verify with a scripted end-to-end run against a temp ledger file
- [x] 14. Fix `siteDomain` in `src/ext/site.ts` so that single-label TLDs like `com` return the last two labels (e.g. `billing.hulu.com` → `hulu.com`), while multi-label suffixes like `co.uk` still return three labels; verify with `npx vitest run test/extSite.test.ts` — all tests green
- [ ] 15. Wire the popup view model to the core: load subscriptions from Dexie, filter by current site domain and N-day threshold, render the list in the popup HTML/JS; verify `npm run build:ext` emits a loadable `dist/ext` with `manifest.json`, popup assets, and background script
- [ ] 16. Add the 'capture this billing page' action in the popup: a button that sends the current tab URL to the background service worker, which stores it as a pending capture draft; verify the action works end-to-end by loading `dist/ext` in Chrome and clicking the button
- [ ] 17. Add a step-14 entry to `SENTRY-LOG.md`, run `npm run verify` (full suite + typecheck + lint + builds) green, and commit the finished step
- [ ] 18. Harden: full suite, typecheck and lint green, remove scratch files, add a seed-demo-data command, and make `npm run verify` run everything
- [ ] 19. Write the README: how to run, the data model, a capture-and-cancel walkthrough, and how to reuse `@renewledger/core` as a plugin (extension, CLI or editor plugin) via the store/clock/mail adapters
