/**
 * The capture pane (step 11): paste or drop an email -> parsed draft with
 * highlighted fields -> edit -> save.
 *
 * A thin Preact shell over the DOM-free view model in `./capture.ts`:
 *
 * - a textarea for pasted text plus a file input / drag-and-drop for `.eml`;
 * - the parsed draft rendered as one field per capture field, each showing
 *   its confidence and the source slice the rule matched (highlighted), with
 *   missing fields flagged inline;
 * - every field editable; edits take full confidence and clear the highlight;
 * - inline validation errors from the core validator;
 * - Save persists through the `LedgerStore` and closes the pane.
 */

import { useEffect, useMemo, useState } from "preact/hooks";

import type { CaptureField, Clock, Subscription } from "../core/index.js";
import type { LedgerStore } from "../store/browser.js";
import {
  CYCLE_OPTIONS,
  confidenceLabel,
  draftFromSubscription,
  draftFromText,
  draftToSubscription,
  saveDraft,
  updateDraftField,
  type DraftForm,
} from "./capture.js";

/** The editable fields in display order, with their labels. */
const FIELD_LABELS: Record<CaptureField, string> = {
  merchant: "Merchant",
  amount: "Amount",
  currency: "Currency",
  cycle: "Cycle",
  trialEndsAt: "Trial ends",
  nextRenewal: "Next renewal",
};

const FIELD_ORDER: CaptureField[] = [
  "merchant",
  "amount",
  "currency",
  "cycle",
  "trialEndsAt",
  "nextRenewal",
];

/** Props of the capture pane. */
export interface CapturePaneProps {
  store: LedgerStore;
  clock: Clock;
  /** When set, the pane edits this existing subscription instead of capturing. */
  editingId: string | null;
  onClose: () => void;
  onSaved: (sub: Subscription) => void;
}

/** One editable field row: label, input, confidence, source, inline error. */
function FieldRow(props: {
  field: CaptureField;
  form: DraftForm;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  const state = props.form.fields[props.field];
  const isCycle = props.field === "cycle";
  return (
    <div class={`field${state.missing ? " missing" : ""}`}>
      <label>
        <span class="field-label">{FIELD_LABELS[props.field]}</span>
        {isCycle ? (
          <select
            value={state.value}
            onChange={(e) => props.onChange((e.target as HTMLSelectElement).value)}
          >
            <option value="">— pick —</option>
            {CYCLE_OPTIONS.map((c) => (
              <option value={c} key={c}>
                {c}
              </option>
            ))}
          </select>
        ) : (
          <input
            type="text"
            value={state.value}
            placeholder={state.missing ? "missing — fill in" : ""}
            onChange={(e) => props.onChange((e.target as HTMLInputElement).value)}
          />
        )}
      </label>
      <span class={`confidence conf-${confidenceLabel(state.confidence)}`}>
        {state.missing
          ? "missing"
          : `${Math.round(state.confidence * 100)}%`}
      </span>
      {!state.missing && state.source !== "" ? (
        <span class="field-source" title="Matched in the email">
          “{state.source}”
        </span>
      ) : null}
      {props.error !== undefined ? (
        <span class="field-error">{props.error}</span>
      ) : null}
    </div>
  );
}

/** The capture pane component. */
export function CapturePane(props: CapturePaneProps) {
  const [raw, setRaw] = useState("");
  const [form, setForm] = useState<DraftForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Load the subscription being edited (edit flow) when editingId is set.
  useEffect(() => {
    let cancelled = false;
    if (props.editingId === null) {
      setForm(null);
      setRaw("");
      return;
    }
    void props.store.get(props.editingId).then((sub) => {
      if (cancelled) return;
      if (sub === undefined) {
        setForm(null);
        setRaw("");
        return;
      }
      setForm(draftFromSubscription(sub));
      setRaw("");
    });
    return () => {
      cancelled = true;
    };
  }, [props.store, props.editingId]);

  const built = useMemo(
    () => (form === null ? null : draftToSubscription(form)),
    [form],
  );

  const parse = (text: string) => {
    setRaw(text);
    if (text.trim() === "") {
      setForm(null);
      return;
    }
    setForm(draftFromText(text, props.clock));
  };

  const onFile = (file: File) => {
    void file.text().then((text) => parse(text));
  };

  const onDrop = (e: DragEvent) => {
    const file = e.dataTransfer?.files?.[0];
    if (file !== undefined) onFile(file);
  };

  const save = () => {
    if (form === null) return;
    setSaving(true);
    setSaveError(null);
    void saveDraft(
      props.store,
      form,
      props.editingId !== null
        ? { id: props.editingId }
        : { createdAt: props.clock.now() },
    ).then(
      (sub) => {
        setSaving(false);
        props.onSaved(sub);
      },
      (err: Error) => {
        setSaving(false);
        setSaveError(err.message);
      },
    );
  };

  const title = props.editingId !== null ? "Edit subscription" : "Capture email";

  return (
    <section class="capture" aria-label={title}>
      <div class="capture-head">
        <h2>{title}</h2>
        <button class="capture-close" onClick={props.onClose} aria-label="Close">
          ✕
        </button>
      </div>

      {props.editingId === null ? (
        <div
          class="dropzone"
          onDragOver={(e) => e.preventDefault()}
          onDrop={onDrop}
        >
          <textarea
            class="capture-input"
            rows={6}
            placeholder="Paste a signup or trial confirmation email (or drop a .eml file)…"
            value={raw}
            onInput={(e) => parse((e.target as HTMLTextAreaElement).value)}
          />
          <label class="file-label">
            <input
              type="file"
              accept=".eml,.txt,text/plain"
              onChange={(e) => {
                const file = (e.target as HTMLInputElement).files?.[0];
                if (file !== undefined) onFile(file);
              }}
            />
            or drop / choose a .eml file
          </label>
        </div>
      ) : (
        <p class="capture-note">
          Editing an existing subscription — every field is pre-filled.
        </p>
      )}

      {form !== null ? (
        <div class="capture-form">
          <p class="capture-confidence">
            Parser confidence:{" "}
            <strong class={`conf-${confidenceLabel(form.confidence)}`}>
              {confidenceLabel(form.confidence)}
            </strong>{" "}
            ({Math.round(form.confidence * 100)}%)
            {form.missing.length > 0
              ? ` · missing: ${form.missing.map((f) => FIELD_LABELS[f]).join(", ")}`
              : ""}
          </p>
          {FIELD_ORDER.map((field) => (
            <FieldRow
              key={field}
              field={field}
              form={form}
              error={built?.errors[field]}
              onChange={(value) =>
                setForm((f) => (f === null ? f : updateDraftField(f, field, value)))
              }
            />
          ))}
          {saveError !== null ? <p class="field-error">{saveError}</p> : null}
          <div class="capture-actions">
            <button
              class="action"
              disabled={saving || built === null || built.sub === null}
              onClick={save}
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <button class="action secondary" onClick={props.onClose}>
              Cancel
            </button>
          </div>
        </div>
      ) : props.editingId === null ? (
        <p class="empty">Paste an email to see the parsed draft.</p>
      ) : null}
    </section>
  );
}