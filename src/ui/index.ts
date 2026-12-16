/**
 * The Preact UI lives here. It is only ever a consumer of `@renewledger/core`
 * (src/core) and supplies its own storage/clock/mail adapters.
 *
 * Step 1 lands the boundary marker only; the UI itself arrives in step 10.
 */
export const APP_NAME = "RenewLedger";

/** True when running in a browser-like environment (has a document). */
export function isBrowser(): boolean {
  return typeof document !== "undefined";
}