/**
 * Capture-UI view-model tests (step 11): paste/drop an email -> parsed draft
 * with confidence and missing fields -> edit -> save.
 *
 * DOM-free: a fake clock and an in-memory Dexie store (fake-indexeddb).
 */

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Clock, Subscription } from "../src/core/index.js";
import { DexieLedgerStore } from "../src/store/dexie.js";
import {
  confidenceLabel,
  draftFromSubscription,
  draftFromText,
  draftToSubscription,
  saveDraft,
  updateDraftField,
  type DraftForm,
} from "../src/ui/capture.js";

/** A fixed clock at 2026-06-15T00:00:00Z. */
const NOW = Date.parse("2026-06-15T00:00:00Z");
const clock: Clock = { now: () => NOW };

const NETFLIX_EMAIL = `Subject: Receipt for Netflix

Hi,

Thanks for subscribing! Your Netflix Standard plan is active.

Price: $15.49 per month
Billed monthly. Your next renewal is March 14, 2026.

Cancel anytime from your account settings.`;

describe("draftFromText", () => {
  it("turns a parsed draft into an editable form with confidence and sources", () => {
    const form = draftFromText(NETFLIX_EMAIL, clock);
    expect(form.fields.merchant.value).toBe("Netflix");
    expect(form.fields.merchant.confidence).toBeGreaterThan(0.8);
    expect(form.fields.merchant.source.length).toBeGreaterThan(0);
    expect(form.fields.amount.value).toBe("15.49");
    expect(form.fields.currency.value).toBe("USD");
    expect(form.fields.cycle.value).toBe("monthly");
    expect(form.fields.nextRenewal.value).toBe("2026-03-14");
    // The parser found no trial end: it is missing and flagged inline.
    expect(form.fields.trialEndsAt.missing).toBe(true);
    expect(form.fields.trialEndsAt.value).toBe("");
    expect(form.missing).toEqual(["trialEndsAt"]);
    expect(form.confidence).toBeGreaterThan(0.8);
    expect(form.text).toContain("Netflix");
  });

  it("flags every field missing on empty input", () => {
    const form = draftFromText("", clock);
    expect(form.missing).toEqual([
      "merchant",
      "amount",
      "currency",
      "cycle",
      "trialEndsAt",
      "nextRenewal",
    ]);
    expect(form.confidence).toBe(0);
    expect(confidenceLabel(form.confidence)).toBe("none");
  });

  it("decodes a raw .eml before building the form", () => {
    const eml = [
      "From: acme@example.com",
      "Subject: Your Acme Pro trial",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "Your trial ends on March 2, 2026.",
      "Total: =E2=82=AC8.99 billed monthly.",
    ].join("\n");
    const form = draftFromText(eml, clock);
    expect(form.fields.merchant.value).toBe("Acme Pro trial");
    expect(form.fields.amount.value).toBe("8.99");
    expect(form.fields.currency.value).toBe("EUR");
    expect(form.fields.trialEndsAt.value).toBe("2026-03-02");
  });
});

describe("updateDraftField", () => {
  it("applies an edit: full confidence, no source, missing cleared", () => {
    const form = draftFromText(NETFLIX_EMAIL, clock);
    const edited = updateDraftField(form, "trialEndsAt", "2026-07-01");
    expect(edited.fields.trialEndsAt.value).toBe("2026-07-01");
    expect(edited.fields.trialEndsAt.confidence).toBe(1);
    expect(edited.fields.trialEndsAt.source).toBe("");
    expect(edited.fields.trialEndsAt.missing).toBe(false);
    expect(edited.missing).toEqual([]);
    // Untouched fields keep their parser provenance.
    expect(edited.fields.merchant.source.length).toBeGreaterThan(0);
  });

  it("does not mutate the original form", () => {
    const form = draftFromText(NETFLIX_EMAIL, clock);
    updateDraftField(form, "merchant", "Other Co");
    expect(form.fields.merchant.value).toBe("Netflix");
  });

  it("recomputes confidence and missing after edits", () => {
    const form = draftFromText("", clock);
    let edited: DraftForm = form;
    edited = updateDraftField(edited, "merchant", "Foo");
    edited = updateDraftField(edited, "amount", "5");
    edited = updateDraftField(edited, "currency", "USD");
    edited = updateDraftField(edited, "cycle", "monthly");
    edited = updateDraftField(edited, "nextRenewal", "2026-07-15");
    expect(edited.missing).toEqual(["trialEndsAt"]);
    expect(edited.confidence).toBe(1);
    expect(confidenceLabel(edited.confidence)).toBe("high");
  });
});

describe("draftToSubscription", () => {
  it("validates a complete form into a subscription with sensible defaults", () => {
    const form = draftFromText(NETFLIX_EMAIL, clock);
    const built = draftToSubscription(form, { createdAt: NOW });
    expect(built.errors).toEqual({});
    const sub = built.sub!;
    expect(sub.name).toBe("Netflix");
    expect(sub.price).toBe(15.49);
    expect(sub.currency).toBe("USD");
    expect(sub.cycle).toBe("monthly");
    expect(sub.nextRenewal).toBe("2026-03-14");
    expect(sub.trialEndsAt).toBeUndefined();
    expect(sub.status).toBe("active");
    expect(sub.cancelPath).toEqual(["Account", "Billing", "Cancel"]);
    expect(sub.cancelMethod).toBe("self-serve");
    expect(sub.createdAt).toBe(NOW);
    expect(sub.id).toBe("sub-netflix");
  });

  it("reports inline errors per field when the form is incomplete", () => {
    const form = draftFromText("", clock);
    const built = draftToSubscription(form, { createdAt: NOW });
    expect(built.sub).toBeNull();
    expect(built.errors["merchant"]).toBeDefined();
    expect(built.errors["amount"]).toBeDefined();
    expect(built.errors["nextRenewal"]).toBeDefined();
    // A valid currency/cycle are still fine on an empty form? No — empty
    // currency fails the 3-letter rule; empty cycle fails the enum.
    expect(built.errors["currency"]).toBeDefined();
    expect(built.errors["cycle"]).toBeDefined();
  });

  it("maps a bad amount onto the amount field", () => {
    const form = draftFromText(NETFLIX_EMAIL, clock);
    const edited = updateDraftField(form, "amount", "abc");
    const built = draftToSubscription(edited, { createdAt: NOW });
    expect(built.sub).toBeNull();
    expect(built.errors["amount"]).toMatch(/finite number/);
  });

  it("keeps a trial end when the user fills it in", () => {
    const form = draftFromText(NETFLIX_EMAIL, clock);
    const edited = updateDraftField(form, "trialEndsAt", "2026-07-01");
    const built = draftToSubscription(edited, { createdAt: NOW });
    expect(built.sub!.trialEndsAt).toBe("2026-07-01");
  });

  it("rejects an impossible calendar date inline", () => {
    const form = draftFromText(NETFLIX_EMAIL, clock);
    const edited = updateDraftField(form, "nextRenewal", "2026-02-30");
    const built = draftToSubscription(edited, { createdAt: NOW });
    expect(built.sub).toBeNull();
    expect(built.errors["nextRenewal"]).toMatch(/ISO date/);
  });
});

describe("draftFromSubscription", () => {
  it("pre-fills every field from an existing subscription (edit flow)", () => {
    const sub: Subscription = {
      id: "x",
      name: "Acme Pro",
      price: 8.99,
      currency: "EUR",
      cycle: "monthly",
      nextRenewal: "2026-07-01",
      trialEndsAt: "2026-06-20",
      cancelPath: ["Account", "Billing", "Cancel"],
      cancelMethod: "self-serve",
      status: "trialing",
      createdAt: NOW,
    };
    const form = draftFromSubscription(sub);
    expect(form.missing).toEqual([]);
    expect(form.confidence).toBe(1);
    expect(form.fields.merchant.value).toBe("Acme Pro");
    expect(form.fields.amount.value).toBe("8.99");
    expect(form.fields.currency.value).toBe("EUR");
    expect(form.fields.cycle.value).toBe("monthly");
    expect(form.fields.trialEndsAt.value).toBe("2026-06-20");
    expect(form.fields.nextRenewal.value).toBe("2026-07-01");
    // Round-trip: editing nothing reproduces the subscription.
    const built = draftToSubscription(form, { id: sub.id, createdAt: NOW });
    expect(built.errors).toEqual({});
    expect(built.sub!.name).toBe("Acme Pro");
    expect(built.sub!.price).toBe(8.99);
    expect(built.sub!.trialEndsAt).toBe("2026-06-20");
  });
});

describe("saveDraft", () => {
  let store: DexieLedgerStore;

  beforeEach(async () => {
    store = new DexieLedgerStore({
      dbName: `capture-ui-test-${Math.random().toString(36).slice(2)}`,
    });
    await store.open();
  });

  afterEach(async () => {
    await store.close();
  });

  it("persists a valid draft and returns the stored subscription", async () => {
    const form = draftFromText(NETFLIX_EMAIL, clock);
    const saved = await saveDraft(store, form, { createdAt: NOW });
    expect(saved.name).toBe("Netflix");
    const stored = await store.get(saved.id);
    expect(stored).toEqual(saved);
    expect(await store.count()).toBe(1);
  });

  it("rejects an invalid draft without touching the store", async () => {
    const form = draftFromText("", clock);
    await expect(saveDraft(store, form, { createdAt: NOW })).rejects.toThrow(
      /invalid/,
    );
    expect(await store.count()).toBe(0);
  });

  it("replaces an existing subscription on re-save (same id)", async () => {
    const form = draftFromText(NETFLIX_EMAIL, clock);
    const first = await saveDraft(store, form, { id: "fixed", createdAt: NOW });
    const edited = updateDraftField(form, "merchant", "Netflix Premium");
    const second = await saveDraft(store, edited, { id: "fixed", createdAt: NOW });
    expect(second.id).toBe("fixed");
    expect(await store.count()).toBe(1);
    const stored = await store.get("fixed");
    expect(stored!.name).toBe("Netflix Premium");
    expect(first.id).toBe("fixed");
  });
});

describe("confidenceLabel", () => {
  it("buckets confidence deterministically", () => {
    expect(confidenceLabel(0)).toBe("none");
    expect(confidenceLabel(0.3)).toBe("low");
    expect(confidenceLabel(0.6)).toBe("medium");
    expect(confidenceLabel(0.9)).toBe("high");
    expect(confidenceLabel(1)).toBe("high");
  });
});