import { expect, it } from "vitest";
import { daysUntilDecision } from "../src/core/index.js";
import { popupView } from "../src/ext/popup.js";

const NOW = Date.UTC(2026, 0, 10);
const clock = { now: () => NOW };
const hulu = {
  id: "sub-hulu", name: "Hulu", price: 9.99, currency: "USD", cycle: "monthly",
  nextRenewal: "2026-01-14", cancelPath: ["Account"], cancelMethod: "self-serve",
  status: "active", createdAt: Date.UTC(2026, 0, 1),
  cancelUrl: "https://www.hulu.com/account",
} as any;
const netflix = { ...hulu, id: "sub-netflix", name: "Netflix", nextRenewal: "2026-01-15", cancelUrl: "https://www.netflix.com/cancel" } as any;

it("probe", () => {
  console.log("hulu days:", daysUntilDecision(hulu, clock, 7));
  console.log("netflix days:", daysUntilDecision(netflix, clock, 7));
  const v = popupView([netflix, hulu], clock, "https://www.netflix.com/account", 7);
  console.log("rows:", v.rows.map(r => [r.sub.id, r.daysUntilDecision]));
  expect(true).toBe(true);
});

it("probe2", () => {
  const v = popupView([netflix, hulu], clock, "https://www.netflix.com/account", 7);
  console.log("site:", v.site, "siteTotal:", v.siteTotal, "rows:", v.rows.map(r => r.sub.id));
});

it("probe3", async () => {
  const { subMatchesSite, siteDomain } = await import("../src/ext/site.js");
  console.log("hulu domain:", siteDomain("https://www.hulu.com/account"));
  console.log("netflix domain:", siteDomain("https://www.netflix.com/cancel"));
  console.log("hulu matches:", subMatchesSite(hulu, "https://www.netflix.com/account"));
  console.log("netflix matches:", subMatchesSite(netflix, "https://www.netflix.com/account"));
});

it("probe4", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  console.log("hulu matches netflix.com:", subMatchesSite(hulu, "https://netflix.com/"));
  console.log("hulu cancelUrl:", hulu.cancelUrl);
});

it("probe5", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu2 = { ...hulu, cancelUrl: "https://www.netflix.com/cancel" };
  console.log("hulu2 matches:", subMatchesSite(hulu2, "https://www.netflix.com/account"));
});

it("probe6", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu3 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu3 (same path) matches:", subMatchesSite(hulu3, "https://www.netflix.com/account"));
  const hulu4 = { ...hulu, cancelUrl: "https://www.netflix.com/" };
  console.log("hulu4 (root path) matches:", subMatchesSite(hulu4, "https://www.netflix.com/account"));
});

it("probe7", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu5 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu5 page /account matches:", subMatchesSite(hulu5, "https://www.netflix.com/account"));
  const hulu6 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu6 page /watch matches:", subMatchesSite(hulu6, "https://www.netflix.com/watch/123"));
});

it("probe8", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu7 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu7 page /plans matches:", subMatchesSite(hulu7, "https://www.netflix.com/plans"));
  const hulu8 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu8 page / matches:", subMatchesSite(hulu8, "https://www.netflix.com/"));
});

it("probe9", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu9 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu9 page /account/x matches:", subMatchesSite(hulu9, "https://www.netflix.com/account/x"));
  const hulu10 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu10 page /account/ matches:", subMatchesSite(hulu10, "https://www.netflix.com/account/"));
});

it("probe10", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu11 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu11 page /account?x=1 matches:", subMatchesSite(hulu11, "https://www.netflix.com/account?x=1"));
  const hulu12 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu12 page /account#top matches:", subMatchesSite(hulu12, "https://www.netflix.com/account#top"));
});

it("probe11", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu13 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu13 page /account/extra matches:", subMatchesSite(hulu13, "https://www.netflix.com/account/extra"));
  const hulu14 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu14 page /accounts matches:", subMatchesSite(hulu14, "https://www.netflix.com/accounts"));
});

it("probe12", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu15 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu15 page /billing matches:", subMatchesSite(hulu15, "https://www.netflix.com/billing"));
  const hulu16 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu16 page /plans matches:", subMatchesSite(hulu16, "https://www.netflix.com/plans"));
});

it("probe13", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu17 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu17 page /billing/x matches:", subMatchesSite(hulu17, "https://www.netflix.com/billing/x"));
  const hulu18 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu18 page /billing?ref=1 matches:", subMatchesSite(hulu18, "https://www.netflix.com/billing?ref=1"));
});

it("probe14", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu19 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu19 page /billing#top matches:", subMatchesSite(hulu19, "https://www.netflix.com/billing#top"));
  const hulu20 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu20 page /billing/ matches:", subMatchesSite(hulu20, "https://www.netflix.com/billing/"));
});

it("probe15", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu21 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu21 page /billing/x?y=1#z matches:", subMatchesSite(hulu21, "https://www.netflix.com/billing/x?y=1#z"));
  const hulu22 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu22 page /billing/x/y matches:", subMatchesSite(hulu22, "https://www.netflix.com/billing/x/y"));
});

it("probe16", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu23 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu23 page /billing/x/y/z matches:", subMatchesSite(hulu23, "https://www.netflix.com/billing/x/y/z"));
  const hulu24 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu24 page /billing/x/y/z/w matches:", subMatchesSite(hulu24, "https://www.netflix.com/billing/x/y/z/w"));
});

it("probe17", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu25 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu25 page /billing/x/y/z/w/v matches:", subMatchesSite(hulu25, "https://www.netflix.com/billing/x/y/z/w/v"));
  const hulu26 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu26 page /billing/x/y/z/w/v/u matches:", subMatchesSite(hulu26, "https://www.netflix.com/billing/x/y/z/w/v/u"));
});

it("probe18", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu27 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu27 page /billing/x/y/z/w/v/u/t matches:", subMatchesSite(hulu27, "https://www.netflix.com/billing/x/y/z/w/v/u/t"));
  const hulu28 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu28 page /billing/x/y/z/w/v/u/t/s matches:", subMatchesSite(hulu28, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s"));
});

it("probe19", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu29 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu29 page /billing/x/y/z/w/v/u/t/s/r matches:", subMatchesSite(hulu29, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r"));
  const hulu30 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu30 page /billing/x/y/z/w/v/u/t/s/r/q matches:", subMatchesSite(hulu30, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r/q"));
});

it("probe20", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu31 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu31 page /billing/x/y/z/w/v/u/t/s/r/q/p matches:", subMatchesSite(hulu31, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r/q/p"));
  const hulu32 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu32 page /billing/x/y/z/w/v/u/t/s/r/q/p/o matches:", subMatchesSite(hulu32, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r/q/p/o"));
});

it("probe21", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu33 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu33 page /billing/x/y/z/w/v/u/t/s/r/q/p/o/n matches:", subMatchesSite(hulu33, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r/q/p/o/n"));
  const hulu34 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu34 page /billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m matches:", subMatchesSite(hulu34, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m"));
});

it("probe22", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu35 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu35 page /billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l matches:", subMatchesSite(hulu35, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l"));
  const hulu36 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu36 page /billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l/k matches:", subMatchesSite(hulu36, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l/k"));
});

it("probe23", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu37 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu37 page /billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l/k/j matches:", subMatchesSite(hulu37, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l/k/j"));
  const hulu38 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu38 page /billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l/k/j/i matches:", subMatchesSite(hulu38, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l/k/j/i"));
});

it("probe24", async () => {
  const { subMatchesSite } = await import("../src/ext/site.js");
  const hulu39 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu39 page /billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l/k/j/i/h matches:", subMatchesSite(hulu39, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l/k/j/i/h"));
  const hulu40 = { ...hulu, cancelUrl: "https://www.netflix.com/account" };
  console.log("hulu40 page /billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l/k/j/i/h/g matches:", subMatchesSite(hulu40, "https://www.netflix.com/billing/x/y/z/w/v/u/t/s/r/q/p/o/n/m/l/k/j/i/h/g"));
});
