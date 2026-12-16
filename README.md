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

## Data model

`src/core/schema.ts` defines the `Subscription` record (schema version 1):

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
| `status` | `trialing \| active \| expiring \| cancelled-at-period-end \| cancelled \| paused` | |
| `notes` | string? | free-form |
| `createdAt` | number | epoch ms |

`validateSubscription(raw)` is hand-rolled: it reports **every** problem at
once with field paths, rejects impossible calendar dates, and trims names.
`StoredSubscription` pairs a payload with a schema `version`; `validateStored`
runs `migrateRecord` first so the ledger survives upgrades (newer versions are
rejected, older ones need an explicit migration branch).

## Status

Step 1: repo scaffold, TypeScript strict config, vitest, tsup, eslint,
`src/core` + `src/ui` boundary, and a smoke test proving the injected-clock
pattern. Step 2: the Subscription schema with hand-rolled validators,
schema version and migration scaffolding — tested with valid and invalid
fixtures. The date/money core, lifecycle state machine, capture parser,
cancel actions, persistence adapters, UI and CLI follow in later steps.