/**
 * The MV3 extension popup: a thin Preact shell over the pure view model in
 * `./popup.js`.
 *
 * It lists the subscriptions due within N days on the site the user is on and
 * offers a "capture this billing page" action that records the page URL on the
 * matching subscription. All logic lives in `popup.ts`/`site.ts` (pure,
 * tested); this file only renders and wires chrome APIs.
 */

import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

import { resolveCancelPath, type Subscription } from "../core/index.js";
import { DexieLedgerStore } from "../store/dexie.js";
import { attachBillingPage } from "./site.js";
import { popupView, type PopupView } from "./popup.js";

/** The default "due within N days" window for the popup. */
export const POPUP_WINDOW_DAYS = 7;

/** The chrome.tabs/tab subset the popup needs (typed loosely for tests). */
interface TabLike {
  id?: number;
  url?: string;
}

/** The chrome API surface the popup uses; injected so tests can fake it. */
export interface PopupChrome {
  tabs: {
    query(q: Record<string, unknown>): Promise<TabLike[]>;
  };
}

/** The popup's dependencies; `chrome` defaults to the global when present. */
export interface PopupDeps {
  store: DexieLedgerStore;
  clock: { now(): number };
  chrome?: PopupChrome;
  windowDays?: number;
}

/** The global chrome object, when running inside the extension. */
function globalChrome(): PopupChrome | undefined {
  const g = globalThis as unknown as { chrome?: PopupChrome };
  return g.chrome;
}

/** Query the active tab's URL through the chrome API. */
export async function activeTabUrl(chrome: PopupChrome): Promise<string | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0]?.url ?? null;
}

/** The popup component. */
export function Popup(props: { deps: PopupDeps }): preact.JSX.Element {
  const deps = props.deps;
  const [view, setView] = useState<PopupView | null>(null);
  const [pageUrl, setPageUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string>("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const chrome = deps.chrome ?? globalChrome();
      const url = chrome === undefined ? null : await activeTabUrl(chrome);
      if (cancelled) return;
      setPageUrl(url);
      await deps.store.open();
      if (cancelled) return;
      const subs = await deps.store.list();
      if (cancelled) return;
      setView(
        popupView(
          subs,
          deps.clock,
          url ?? "",
          deps.windowDays ?? POPUP_WINDOW_DAYS,
        ),
      );
    })().catch((err: unknown) => {
      if (!cancelled) setMessage(`error: ${(err as Error).message}`);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /** The "capture this billing page" action. */
  async function captureBillingPage(): Promise<void> {
    if (view === null || pageUrl === null || busy) return;
    setBusy(true);
    try {
      const first = view.rows[0]?.sub ?? null;
      if (first === null) {
        setMessage("no subscription on this site to attach the page to");
        return;
      }
      const updated: Subscription = attachBillingPage(first, pageUrl);
      await deps.store.put(updated);
      setMessage(`recorded ${pageUrl} on ${updated.name}`);
    } catch (err) {
      setMessage(`error: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  if (view === null) {
    return <div class="popup">Loading…</div>;
  }

  return (
    <div class="popup">
      <header>
        <h1>RenewLedger</h1>
        <span class="site">{view.site ?? "unknown site"}</span>
      </header>

      {view.empty && (
        <p class="empty">
          No subscriptions on this site. Open the app to add one, then come
          back to its billing page.
        </p>
      )}

      {view.nothingDue && (
        <p class="empty">
          {view.siteTotal} subscription{view.siteTotal === 1 ? "" : "s"} on this
          site — nothing due within{" "}
          {deps.windowDays ?? POPUP_WINDOW_DAYS} days.
        </p>
      )}

      {view.rows.length > 0 && (
        <ul class="due">
          {view.rows.map((row) => (
            <li key={row.sub.id} class={row.needsDecision ? "due-now" : ""}>
              <span class="name">{row.sub.name}</span>
              <span class="countdown">{row.countdown}</span>
              <span class="price">
                {row.sub.price.toFixed(2)} {row.sub.currency}/{row.sub.cycle}
              </span>
              <span class="cancel-path">
                {resolveCancelPath(row.sub).steps.join(" → ")}
              </span>
            </li>
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={captureBillingPage}
        disabled={busy || view.rows.length === 0}
      >
        Capture this billing page
      </button>

      {message !== "" && <p class="message">{message}</p>}
    </div>
  );
}

/** Mount the popup into a container element. */
export function mountPopup(el: HTMLElement, deps: PopupDeps): void {
  render(<Popup deps={deps} />, el);
}