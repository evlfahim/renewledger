/**
 * The RenewLedger UI: a Preact app over the DOM-free core.
 *
 * - the ledger list, sorted by next decision, with live countdowns;
 * - a "needs a decision" banner when any subscription is due or overdue;
 * - a monthly/yearly burn strip;
 * - a detail pane showing the exact cancel path and the one-click actions.
 *
 * Storage is a `LedgerStore` (Dexie/IndexedDB in the browser); the clock is
 * injected so tests can freeze time.
 */

import { render } from "preact";
import { Fragment, h } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";

import {
  buildCancelActions,
  type Clock,
  type Subscription,
} from "../core/index.js";
import { DexieLedgerStore } from "../store/browser.js";
import type { LedgerStore } from "../store/browser.js";
import {
  DEFAULT_THRESHOLD_DAYS,
  detailView,
  formatCountdown,
  formatMoney,
  loadLedgerView,
  type BurnTotals,
  type DetailView,
  type LedgerRow,
} from "./view.js";
import { CapturePane } from "./capturePane.js";

/** The vendor email used for the prefilled cancel mailto. */
const VENDOR_EMAIL = "support@renewledger.local";

/** App-wide state: the loaded rows plus the burn totals. */
interface LedgerState {
  rows: LedgerRow[];
  burn: BurnTotals;
}

/** Props shared by every component that needs the ledger. */
interface LedgerProps {
  store: LedgerStore;
  clock: Clock;
  thresholdDays: number;
  /** Bumped to force a reload after a mutation. */
  reloadToken: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

/** Load the ledger from the store whenever the reload token changes. */
function useLedger(props: LedgerProps): LedgerState | null {
  const [state, setState] = useState<LedgerState | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadLedgerView(props.store, props.clock, props.thresholdDays).then(
      (view) => {
        if (!cancelled) {
          setState({ rows: view.rows, burn: view.burn });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [props.store, props.clock, props.thresholdDays, props.reloadToken]);
  return state;
}

/** The "needs a decision" banner: shown when any sub is due or overdue. */
function DecisionBanner(props: { rows: LedgerRow[]; onSelect: (id: string) => void }) {
  const due = props.rows.filter((r) => r.needsDecision);
  if (due.length === 0) return null;
  const names = due.map((r) => r.sub.name).join(", ");
  return h(
    "div",
    { class: "banner", role: "status" },
    h("strong", null, `${due.length} subscription${due.length === 1 ? "" : "s"} need${due.length === 1 ? "s" : ""} a decision: `),
    names,
    h(
      "button",
      {
        class: "banner-goto",
        onClick: () => props.onSelect(due[0]!.sub.id),
      },
      "Review →",
    ),
  );
}

/** The monthly/yearly burn strip. */
function BurnStrip(props: { burn: BurnTotals }) {
  const { burn } = props;
  return h(
    "div",
    { class: "burn-strip" },
    h(
      "div",
      { class: "burn-item" },
      h("span", { class: "burn-label" }, "Monthly burn"),
      h("span", { class: "burn-value" }, formatMoney(burn.monthly, burn.baseCurrency)),
    ),
    h(
      "div",
      { class: "burn-item" },
      h("span", { class: "burn-label" }, "Yearly burn"),
      h("span", { class: "burn-value" }, formatMoney(burn.yearly, burn.baseCurrency)),
    ),
    h(
      "div",
      { class: "burn-item" },
      h("span", { class: "burn-label" }, "Active subs"),
      h("span", { class: "burn-value" }, String(burn.count)),
    ),
  );
}

/** One row of the ledger list. */
function SubRow(props: {
  row: LedgerRow;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const { row } = props;
  const sub = row.sub;
  const countdown =
    row.daysUntilTrialEnd !== null && sub.status === "trialing"
      ? `trial ends ${formatCountdown(row.daysUntilTrialEnd)}`
      : formatCountdown(row.daysUntilDecision);
  return h(
    "li",
    {
      class: `sub-row${props.selected ? " selected" : ""}${row.needsDecision ? " due" : ""}`,
      onClick: () => props.onSelect(sub.id),
    },
    h(
      "div",
      { class: "sub-row-main" },
      h("span", { class: "sub-name" }, sub.name),
      h("span", { class: `status status-${sub.status}` }, sub.status),
    ),
    h(
      "div",
      { class: "sub-row-meta" },
      h("span", null, `${sub.price.toFixed(2)} ${sub.currency}/${sub.cycle}`),
      h("span", { class: "countdown" }, countdown),
    ),
  );
}

/** The ledger list, sorted by next decision. */
function SubList(props: LedgerProps & { rows: LedgerRow[] }) {
  if (props.rows.length === 0) {
    return h("p", { class: "empty" }, "No subscriptions yet. Capture a confirmation email to start your ledger.");
  }
  return h(
    "ul",
    { class: "sub-list" },
    ...props.rows.map((row) =>
      h(SubRow, {
        key: row.sub.id,
        row,
        selected: row.sub.id === props.selectedId,
        onSelect: props.onSelect,
      }),
    ),
  );
}

/** The detail pane: facts, the exact cancel path, and the one-click actions. */
function DetailPane(props: {
  detail: DetailView;
  clock: Clock;
  thresholdDays: number;
  onEdit: () => void;
}) {
  const { detail } = props;
  const sub = detail.sub;
  const actions = useMemo(
    () =>
      buildCancelActions(sub, {
        clock: props.clock,
        email: VENDOR_EMAIL,
        thresholdDays: props.thresholdDays,
      }),
    [sub, props.clock, props.thresholdDays],
  );
  const [copied, setCopied] = useState(false);

  const copyNudge = () => {
    void navigator.clipboard?.writeText(actions.nudge).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => undefined,
    );
  };

  return h(
    "section",
    { class: "detail" },
    h("h2", null, sub.name),
    h(
      "dl",
      { class: "detail-facts" },
      h("dt", null, "Status"),
      h("dd", null, sub.status),
      h("dt", null, "Price"),
      h("dd", null, `${sub.price.toFixed(2)} ${sub.currency} per ${sub.cycle}`),
      h("dt", null, "Normalized"),
      h(
        "dd",
        null,
        `${formatMoney(detail.monthly, sub.currency)}/mo · ${formatMoney(detail.yearly, sub.currency)}/yr`,
      ),
      h("dt", null, "Next renewal"),
      h("dd", null, sub.nextRenewal),
      sub.trialEndsAt !== undefined
        ? h(Fragment, null, h("dt", null, "Trial ends"), h("dd", null, sub.trialEndsAt))
        : null,
      h("dt", null, "Decision"),
      h("dd", null, formatCountdown(detail.daysUntilDecision)),
      h("dt", null, "Cancel method"),
      h("dd", null, detail.cancelPath.method),
      h("dt", null, "Prorated refund"),
      h("dd", null, detail.cancelPath.proratedRefund ? "yes" : "no"),
      h("dt", null, "Benefit kept until period end"),
      h("dd", null, detail.cancelPath.keepBenefitUntil ? "yes" : "no"),
    ),
    h("h3", null, "How to cancel"),
    detail.cancelPath.deepLink !== undefined
      ? h(
          "p",
          null,
          "Deep link: ",
          h("a", { href: detail.cancelPath.deepLink }, detail.cancelPath.deepLink),
        )
      : null,
    h(
      "ol",
      { class: "cancel-steps" },
      ...detail.cancelPath.instructions.map((step) => h("li", null, step)),
    ),
    h(
      "div",
      { class: "detail-actions" },
      h("a", { class: "action", href: actions.mailto }, "✉ Email cancel request"),
      h(
        "button",
        { class: "action", onClick: copyNudge },
        copied ? "Copied!" : "Copy nudge text",
      ),
      h("button", { class: "action secondary", onClick: props.onEdit }, "Edit"),
    ),
    sub.notes !== undefined ? h("p", { class: "notes" }, sub.notes) : null,
  );
}

/** The whole app. */
export function App(props: { store: LedgerStore; clock?: Clock }) {
  const clock = props.clock ?? { now: () => Date.now() };
  const thresholdDays = DEFAULT_THRESHOLD_DAYS;
  const [reloadToken, setReloadToken] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Bumped after mutations (capture save / edit save).
  const reload = () => setReloadToken((n) => n + 1);
  const state = useLedger({
    store: props.store,
    clock,
    thresholdDays,
    reloadToken,
    selectedId,
    onSelect: setSelectedId,
  });
  void reload;

  const selected =
    state?.rows.find((r) => r.sub.id === selectedId) ?? null;
  const detail =
    selected !== null
      ? detailView(selected.sub, clock, thresholdDays)
      : null;

  const openCapture = () => {
    setEditingId(null);
    setCaptureOpen(true);
  };
  const openEdit = (id: string) => {
    setEditingId(id);
    setCaptureOpen(true);
  };
  const closeCapture = () => {
    setCaptureOpen(false);
    setEditingId(null);
  };
  const onSaved = (sub: Subscription) => {
    closeCapture();
    setSelectedId(sub.id);
    reload();
  };

  return h(
    "div",
    { class: "app" },
    h(
      "header",
      null,
      h("h1", null, "RenewLedger"),
      h(
        "button",
        { class: "capture-open", onClick: openCapture },
        "+ Capture email",
      ),
    ),
    captureOpen
      ? h(CapturePane, {
          store: props.store,
          clock,
          editingId,
          onClose: closeCapture,
          onSaved,
        })
      : null,
    state === null
      ? h("p", { class: "loading" }, "Loading ledger…")
      : h(
          Fragment,
          null,
          h(DecisionBanner, { rows: state.rows, onSelect: setSelectedId }),
          h(BurnStrip, { burn: state.burn }),
          h(
            "div",
            { class: "columns" },
            h(
              "div",
              { class: "list-pane" },
              h(SubList, {
                store: props.store,
                clock,
                thresholdDays,
                reloadToken,
                selectedId,
                onSelect: setSelectedId,
                rows: state.rows,
              }),
            ),
            h(
              "div",
              { class: "detail-pane" },
              detail === null
                ? h("p", { class: "empty" }, "Select a subscription to see its cancel path.")
                : h(DetailPane, {
                    detail,
                    clock,
                    thresholdDays,
                    onEdit: () => openEdit(detail.sub.id),
                  }),
            ),
          ),
        ),
  );
}

/** Mount the app into `document.getElementById("root")` with a Dexie store. */
export function mount(root: HTMLElement): void {
  render(h(App, { store: new DexieLedgerStore() }), root);
}