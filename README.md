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
npm run verify    # typecheck + lint + test + build:core
```

## Layout

```
src/core/   DOM-free deterministic core (schema, date/money math, state
            machine, capture parser, cancel-path resolver, action generator).
            Receives a LedgerStore, Clock and MailClient — never touches the DOM.
src/ui/     Preact UI; only ever a consumer of the core.
test/       vitest tests (fake-indexeddb available for store tests).
```

## Status

Step 1 of the plan is landed: repo scaffold, TypeScript strict config, vitest,
tsup, eslint, `src/core` + `src/ui` boundary, and a smoke test proving the
injected-clock pattern. The schema, date/money core, lifecycle state machine,
capture parser, cancel actions, persistence adapters, UI and CLI follow in
later steps.