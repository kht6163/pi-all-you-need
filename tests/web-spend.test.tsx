// related: whole-tree web/core/
// Settings > Spend as a React settings tab (Stage 3.4h, limits 3.4i, teams 6.0q; React since Stage 8.2h, D417):
// web/features/spend in happy-dom with a fake api and the switch (the usage store's `on`; Settings > Extensions opened
// through legacy openSettings). Replaces tests/ui-spend.test.ts's tab parts (the teams card on a fake DOM, the pane's
// registration, the limits card's fields and POST, the price card's Refresh gate, syncSpend's "not while typing"): the
// same assertions on the component and its store. The Usage dialog, the chip and the switch (React since Stage 8.7f):
// tests/web-spend-usage.test.tsx.
// Run: bun test tests/web-spend.test.tsx
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { withLocale } from "./helpers/source.ts";
import { decls, pageDoc } from "./helpers/sheet.ts";
import { mentions, pageFiles } from "./helpers/ast-names.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, render, waitFor, fireEvent } = W;
const g = globalThis as any;
const UI = W.lib;
const { default: SpendPane } = await import("../web/features/spend/SpendPane.tsx");
const S = await import("../web/features/spend/store.ts");
const { setApi } = await import("../web/core/api.ts");
const { stores } = await import("../web/core/store.ts");

const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const STATUS = { on: true, active: true, fetchable: true, fetchedAt: Date.now() - 60_000, count: 9, refreshing: false };
const SPEND = (o: any = {}) => ({
  enabled: true, loaded: true, by: "model", range: { days: 1, from: "2026-12-04", to: "2026-12-04" },
  totals: { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0, tokens: 1500, costMicro: 2_000_000, unpriced: 0 },
  rows: [{ key: "cliproxyapi/x", tokens: 1000, costMicro: 1_000 }, { key: "a/b", tokens: 500, unpriced: 500 }], series: [],
  limits: { daily: 0, todayUsed: 1500 }, settings: { cacheReads: "count" }, prices: STATUS, ...o,
});
const PRICES = { status: STATUS, counts: { models: 2, cliproxy: 2, cliproxyPriced: 1, none: 1 }, models: [
  { provider: "cliproxyapi", modelId: "x", src: "models.dev", key: "openai/x", how: "exact" }, { provider: "cliproxyapi", modelId: "tts", src: "none" }] };

/** The api: answers by path (a function: called with the body), calls recorded as [path, body]. */
function fakeApi(answers: Record<string, unknown>) {
  const calls: [string, unknown][] = [];
  setApi(async (path, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push([path, body]);
    const key = Object.keys(answers).find((k) => path === k || path.startsWith(`${k}?`));
    const a = key === undefined ? new Error("HTTP 404") : answers[key];
    const v = typeof a === "function" ? (a as (b: unknown, p: string) => unknown)(body, path) : a;
    if (v instanceof Error) throw v;
    return v;
  });
  return calls;
}
function host(spendOn: boolean | null = true) {
  const opened: string[] = [];
  setPage({ openSettings: (tab: string) => opened.push(tab) });
  S.usage.setState({ on: spendOn });
  return { on: () => S.usage.getState().on, opened };
}
function pane() {
  const section = document.createElement("section");
  section.id = "st-spend";
  document.body.append(section);
  return render(<SpendPane />, { container: section });
}
const showTab = (tab = "spend") => act(() => { stores().ui.setState((u) => ({ page: "settings", settingsTab: tab, tabShown: u.tabShown + 1 })); });
const $ = (id: string) => document.getElementById(id) as any;
const key = (k: string) => document.querySelector(`[data-ssp-key="${k}"]`) as HTMLElement;
const checked = (k: string) => [...document.querySelectorAll(`[data-ssp-key^="${k}-"]`)].map((b) => `${(b as HTMLElement).dataset.v}:${b.getAttribute("aria-checked")}:${(b as HTMLElement).tabIndex}`);
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });

afterEach(() => { act(() => S.resetSpend()); setPage(null); document.body.replaceChildren(); });

describe("Stage 8.2h: Settings > Spend (React)", () => {
  test("the pane: the lede, #ssp-body (loading) and #ssp-msg; nothing fetched before the tab shows", async () => {
    host();
    const calls = fakeApi({});
    pane();
    expect([document.querySelector("#st-spend .pv-lede")!.textContent, $("ssp-body").className, $("ssp-body").textContent, $("ssp-msg").className, $("ssp-msg").getAttribute("role"), $("ssp-msg").hidden]).toEqual([tt("settings.spend.lede"), "ssp-body", tt("spend.loading"), "pv-meta", "status", true]);
    showTab("models");
    await settle();
    expect(calls).toEqual([]);
  });

  test("its showing loads the numbers and the price list: totals (tokens first, the estimate labelled), the rows with their price source, the ranges and groupings as radios, the price card", async () => {
    const h = host(null);
    const calls = fakeApi({ "/api/spend": SPEND(), "/api/prices": PRICES });
    pane();
    showTab();
    await waitFor(() => expect(document.querySelector(".ssp-totals")).not.toBeNull());
    expect(calls.map((c) => c[0])).toEqual(["/api/spend?days=1&by=model", "/api/prices"]);
    expect(h.on()).toBe(true); // (the answer's switch for the chip and the menu)
    withLocale(W.I18N.locale(), () => {
      expect(document.querySelector(".ssp-totals .ssp-big")!.textContent).toBe(`1.5k${tt("spend.tokens")}`);
      expect((document.querySelector(".ssp-big-n") as HTMLElement).title).toBe(tt("spend.tokensFull", { tokens: UI.spendCount(1500) }));
      expect([document.querySelector(".ssp-est-n")!.textContent, document.querySelector(".ssp-tag")!.textContent]).toEqual(["≈$2.00", tt("spend.estimate")]);
      expect(document.querySelector(".ssp-totals .card-title")!.textContent).toBe(tt("spend.today", { date: W.I18N.dateTime(new Date(2026, 11, 4), { month: "short", day: "numeric" }) }));
    });
    const rows = [...document.querySelectorAll("#ssp-body > ul.ssp-rows > li")];
    expect(rows.map((r) => [(r as HTMLElement).dataset.key, r.querySelector(".ssp-name")!.textContent, r.querySelector(".ssp-tok")!.textContent, r.querySelector(".ssp-cost")!.textContent, (r.querySelector(".ssp-cost") as HTMLElement).dataset.kind, (r.querySelector(".ssp-fill") as HTMLElement).dataset.pct])).toEqual([
      ["cliproxyapi/x", "cliproxyapi/x", "1k", "<$0.01", "est", "100"], ["a/b", "a/b", "500", "—", "none", "50"]]);
    expect((rows[0]!.querySelector(".ssp-cost") as HTMLElement).title).toBe(tt("spend.priceFrom", { key: "openai/x", how: "exact" }));
    expect((rows[1]!.querySelector(".ssp-cost") as HTMLElement).title).toBe(tt("spend.priceNone"));
    expect(document.querySelector("#ssp-body > ul.ssp-rows")!.getAttribute("aria-label")).toBe(tt("spend.by.model"));
    expect([checked("days"), checked("by")]).toEqual([["1:true:0", "7:false:-1", "30:false:-1", "0:false:-1"], ["model:true:0", "session:false:-1", "project:false:-1"]]);
    const seg = key("days-1").parentElement!;
    expect([seg.className, seg.getAttribute("role"), seg.getAttribute("aria-label")]).toEqual(["seg st-seg ssp-seg", "radiogroup", tt("spend.range")]);
    // the price card: its switch, its age, Refresh, the matches, the unpriced folded
    expect(checked("price")).toEqual(["off:false:-1", "on:true:0"]);
    expect((key("refresh") as HTMLButtonElement).disabled).toBe(false);
    expect(document.querySelector(".ssp-matched")!.textContent).toBe(tt("spend.prices.matched", { priced: 1, total: 2 }));
    const det = document.querySelector("details.ssp-unmatched") as HTMLDetailsElement;
    expect([det.open, det.querySelector("summary")!.textContent, [...det.querySelectorAll("li")].map((l) => l.textContent)]).toEqual([false, tt("spend.prices.unmatched", { count: 1 }), ["cliproxyapi/tts"]]);
    expect(document.querySelector(".ssp-off")).toBeNull();
  });

  test("another range or grouping: chosen at once (arrows move and choose), its numbers when they come; 7 days: a column per day; by session: the teams card and links", async () => {
    host();
    const calls = fakeApi({
      "/api/spend": (_b: unknown, path: string) => path.includes("by=session")
        ? SPEND({ by: "session", range: { days: 7, from: "2026-11-28", to: "2026-12-04" }, rows: [{ key: "3", title: "Lead work", tokens: 1000 }], series: [{ date: "2026-12-03", tokens: 4 }, { date: "2026-12-04", tokens: 8, costMicro: 2 }],
          teams: [{ lead: "3", title: "Lead work", tokens: 1500, costMicro: 2_000_000, members: [{ key: "3", title: "Lead work", tokens: 1000, role: "lead" }, { key: "4", title: "mate", tokens: 500, role: "member", team: true }], more: 1 }] })
        : path.includes("days=7") ? SPEND({ range: { days: 7, from: "2026-11-28", to: "2026-12-04" }, series: [{ date: "2026-12-03", tokens: 4 }, { date: "2026-12-04", tokens: 8, costMicro: 2 }] }) : SPEND(),
      "/api/prices": PRICES,
    });
    pane();
    showTab();
    await waitFor(() => expect(key("days-1")).not.toBeNull());
    key("days-1").focus();
    act(() => { fireEvent.keyDown(key("days-1"), { key: "ArrowRight" }); });
    expect([checked("days")[1], document.activeElement === key("days-7")]).toEqual(["7:true:0", true]);
    await waitFor(() => expect(document.querySelectorAll(".ssp-day").length).toBe(2));
    expect(calls.filter((c) => c[0].startsWith("/api/spend")).at(-1)![0]).toBe("/api/spend?days=7&by=model");
    const day = document.querySelectorAll(".ssp-day")[1] as HTMLElement;
    expect([(day.querySelector(".ssp-col") as HTMLElement).dataset.pct, day.getAttribute("aria-label") === day.title, document.querySelector(".ssp-days")!.getAttribute("aria-label")]).toEqual(["100", true, tt("spend.perDay")]);
    act(() => { key("by-session").click(); });
    await waitFor(() => expect(document.querySelector(".ssp-teams")).not.toBeNull());
    expect(calls.filter((c) => c[0].startsWith("/api/spend")).at(-1)![0]).toBe("/api/spend?days=7&by=session");
    const team = document.querySelector(".ssp-teams")!;
    expect([team.getAttribute("aria-labelledby"), team.querySelector("h3")!.id, team.querySelector("h3")!.textContent]).toEqual(["ssp-teams-h", "ssp-teams-h", tt("spend.teams")]);
    expect([...team.querySelectorAll(".ssp-team-head > *")].map((n) => n.textContent)).toEqual([tt("spend.teamOf", { title: "Lead work" }), tt("spend.teamCount", { count: 2 }), "1.5k", "≈$2.00"]);
    const members = [...team.querySelectorAll(".ssp-team-rows > li")];
    expect(members.map((li) => li.textContent)).toEqual([`Lead work${tt("spend.lead")}1k—`, "mate500—", tt("spend.otherRows", { count: 1 })]); // ("—": no price known)
    const a = members[0]!.querySelector("a.ssp-name") as HTMLAnchorElement;
    expect([a.getAttribute("href"), a.dataset.sspKey, a.title]).toEqual(["#3", "row-3", tt("spend.openSession", { title: "Lead work" })]);
    expect(members.map((li) => (li.querySelector(".ssp-fill") as HTMLElement | null)?.dataset.pct ?? null)).toEqual(["65", "35", null]);
  });

  test("switched off (the answer, or the vanilla switch): the banner and its way to Settings > Extensions; what was counted still shows", async () => {
    const h = host(true);
    fakeApi({ "/api/spend": SPEND({ enabled: false }), "/api/prices": PRICES });
    pane();
    showTab();
    await waitFor(() => expect(document.querySelector(".ssp-off")).not.toBeNull());
    expect([document.querySelector(".ssp-off")!.className, document.querySelector(".ssp-off")!.textContent, key("ext").textContent, h.on()]).toEqual(["pv-banner ssp-off", tt("spend.off"), tt("spend.openExtensions"), false]);
    expect(document.querySelector(".ssp-totals")).not.toBeNull();
    act(() => { key("ext").click(); });
    expect(h.opened).toEqual(["extensions"]); // (openExtension: Settings > Extensions at the "spend" card)
  });

  test("the price switch: POST {on}, a message, the focus back on the chosen; Refresh: POST, its message, the list again; offered only while it can fetch", async () => {
    host();
    let status: any = STATUS;
    const calls = fakeApi({ "/api/spend": SPEND(), "/api/prices/refresh": () => ({ status: { ...STATUS, count: 12 } }), "/api/prices": (b: any) => (b ? { status: (status = { ...status, on: b.on }) } : { ...PRICES, status }) });
    pane();
    showTab();
    await waitFor(() => expect(key("price-off")).not.toBeNull());
    act(() => { key("price-off").click(); });
    expect((key("price-on") as HTMLButtonElement).disabled).toBe(true); // (busy)
    await waitFor(() => expect($("ssp-msg").hidden).toBe(false));
    expect([$("ssp-msg").className, $("ssp-msg").textContent, checked("price"), document.activeElement === key("price-off")]).toEqual(["pv-meta ok", tt("spend.prices.savedOff"), ["off:true:0", "on:false:-1"], true]);
    expect(calls.find((c) => c[0] === "/api/prices" && c[1])).toEqual(["/api/prices", { on: false }]);
    // off: Refresh not offered (a 409 from the page would be a console error)
    expect((key("refresh") as HTMLButtonElement).disabled).toBe(true);
    act(() => { key("price-on").click(); });
    await waitFor(() => expect((key("refresh") as HTMLButtonElement).disabled).toBe(false));
    act(() => { key("refresh").click(); });
    await waitFor(() => expect($("ssp-msg").textContent).toBe(tt("spend.prices.refreshed", { count: 12 })));
    await settle();
    expect(calls.filter((c) => c[0] === "/api/prices/refresh").length).toBe(1);
    expect(calls.at(-1)![0]).toBe("/api/prices"); // (the new list after a refresh)
    expect(document.activeElement === key("refresh")).toBe(true);
  });

  test("the daily limit: a bad value says so and keeps the focus; Set posts {daily}; over it: Raise prefilled half again, No limit; cache reads posts", async () => {
    host();
    let daily = 0;
    const calls = fakeApi({ "/api/spend/settings": (b: any) => { if ("daily" in b) daily = b.daily ?? 0; return SPEND({ limits: { daily, todayUsed: 1500 }, settings: { cacheReads: b.cacheReads ?? "count" } }); }, "/api/spend": () => SPEND({ limits: { daily, todayUsed: 1500 } }), "/api/prices": PRICES });
    pane();
    showTab();
    await waitFor(() => expect($("ssp-daily")).not.toBeNull());
    const f = $("ssp-daily") as HTMLInputElement;
    expect([f.type, f.maxLength, f.placeholder, f.value, document.querySelector('label[for="ssp-daily"]')!.textContent, document.querySelector(".ssp-limits .ssp-lnone")!.textContent]).toEqual(["text", 24, tt("spend.limit.placeholder"), "", tt("spend.daily.field"), tt("spend.daily.none")]);
    act(() => { fireEvent.change(f, { target: { value: "lots" } }); });
    act(() => { fireEvent.keyDown(f, { key: "Enter" }); });
    expect([$("ssp-msg").textContent, $("ssp-msg").className, document.activeElement === f]).toEqual([tt("spend.limit.bad"), "pv-meta error", true]);
    expect(calls.some((c) => c[0].startsWith("/api/spend/settings"))).toBe(false);
    act(() => { fireEvent.change(f, { target: { value: "1k" } }); });
    act(() => { key("daily-set").click(); });
    await waitFor(() => expect($("ssp-msg").textContent).toBe(tt("spend.daily.saved", { limit: 1000 })));
    expect(calls.find((c) => c[0].startsWith("/api/spend/settings"))).toEqual(["/api/spend/settings?days=1&by=model", { daily: 1000 }]);
    // reached: the bar over, the warning, Raise with the field prefilled half again; No limit
    expect([document.querySelector(".ssp-limits .ssp-lbar")!.getAttribute("data-level"), document.querySelector(".ssp-limits .ssp-lwarn")!.textContent, key("daily-set").textContent, ($("ssp-daily") as HTMLInputElement).value, document.activeElement === $("ssp-daily")])
      .toEqual(["over", tt("spend.limit.over"), tt("spend.limit.raise"), UI.fmtTokens(UI.raiseLimit(1000, 1500)), true]);
    act(() => { key("daily-none").click(); });
    await waitFor(() => expect($("ssp-msg").textContent).toBe(tt("spend.daily.removed")));
    expect(calls.filter((c) => c[0].startsWith("/api/spend/settings")).at(-1)![1]).toEqual({ daily: null });
    expect(key("daily-none")).toBeNull();
    act(() => { key("cache-exclude").click(); });
    await waitFor(() => expect($("ssp-msg").textContent).toBe(tt("spend.cacheReads.saved")));
    expect([calls.filter((c) => c[0].startsWith("/api/spend/settings")).at(-1)![1], checked("cache"), document.activeElement === key("cache-exclude")]).toEqual([{ cacheReads: "exclude" }, ["count:false:-1", "exclude:true:0"], true]);
  });

  test("the reload on new usage or the switch (spendTabReload): only while the tab shows; quiet: not over a save nor a field being typed in; a showing waits for a typed limit too", async () => {
    host();
    const calls = fakeApi({ "/api/spend": SPEND(), "/api/prices": PRICES });
    pane();
    S.reload(true, false);
    await settle();
    expect(calls).toEqual([]); // (the tab does not show)
    showTab();
    await waitFor(() => expect($("ssp-daily")).not.toBeNull());
    const n = calls.length;
    S.reload(false, true);
    await settle();
    expect(calls.slice(n).map((c) => c[0])).toEqual(["/api/spend?days=1&by=model"]);
    $("ssp-daily").focus();
    S.reload(false, true);
    showTab(); // (focus back to the page: a catch-up)
    await settle();
    expect(calls.length).toBe(n + 1);
    S.reload(true, false); // (the switch changed: loads anyway)
    await settle();
    expect(calls.slice(n + 1).map((c) => c[0])).toEqual(["/api/spend?days=1&by=model", "/api/prices"]);
  });

  test("a failed load says so; a language switch redraws the tab (no relocalize handler)", async () => {
    host();
    fakeApi({ "/api/spend": new Error("HTTP 500"), "/api/prices": PRICES });
    pane();
    showTab();
    await waitFor(() => expect($("ssp-body").textContent).toBe(tt("spend.loadFailed")));
    const prev = W.I18N.locale();
    try {
      act(() => { W.I18N.setLocale("en", { persist: false }); });
      expect($("ssp-body").textContent).toBe(W.I18N.t("spend.loadFailed"));
      expect(document.querySelector("#st-spend .pv-lede")!.textContent).toBe(W.I18N.t("settings.spend.lede"));
    } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
  });

  test("the feature: settings:spend (D417, nothing until the tab shows), the price list the dialog's rows read", async () => {
    host();
    fakeApi({ "/api/spend": SPEND(), "/api/prices": PRICES });
    const section = document.createElement("section");
    section.id = "st-spend";
    document.body.append(section);
    try {
      await act(async () => { await import("../web/features/spend/index.ts"); });
      await W.mountPane("spend");
      const provided = await W.exposed() as any;
      expect([section.childElementCount, provided.spend.prices()]).toEqual([0, null]);
      showTab();
      await waitFor(() => expect(section.querySelector(".ssp-totals")).not.toBeNull());
      expect([...provided.spend.prices().of.keys()]).toEqual(["cliproxyapi/x", "cliproxyapi/tts"]);
    } finally { /* (afterAll: the exposed names, the parts) */ }
  });

  test("the page: the empty pane, the tab's code (and since Stage 8.7f app.d/spend.js) gone from the vanilla page, the CSS", () => {
    const doc = pageDoc(); // (Stage 11.7e, D585: the markup and the CSS parsed, tests/helpers/sheet.ts)
    expect(existsSync(join(ROOT, "public", "app.d", "spend.js"))).toBe(false);
    expect(doc.getElementById("st-spend")).toBeNull(); // (Stage 8.7g, D426: the settings dialog draws the tab's section)
    // (Stage 8.9c: the page's names, parsed)
    for (const gone of ["renderSpendTab", "loadSpend", "spendLimitsCard", "spendPricesCard", "postSpendSettings", "sspDailyDraft", "spendTeamsNode", "ssp-body"]) expect([gone, mentions(pageFiles(), gone) || !!doc.querySelector(`#${gone}, .${gone}`)]).toEqual([gone, false]);
    for (const sel of [".ssp-big-n", ".ssp-tag", ".ssp-cost[data-kind=none]", ".ssp-days", ".ssp-lbar[data-level=over] .ssp-fill", ".ssp-limit-input"]) expect([sel, !!decls(sel)]).toEqual([sel, true]);
    expect([decls(".ssp-big-n")?.["font-variant-numeric"], decls(".ssp-lbar[data-level=over] .ssp-fill")?.background]).toEqual(["tabular-nums", "var(--danger)"]);
  });
});
