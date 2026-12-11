// Spend in the UI (Stage 3.4h): lib.d/spend.js (estimates "≈$" only where a cost is known and "—" for an unknown price,
// bar buckets, GET /api/spend's / …/spend's / /api/prices' answers read safely, row labels, the price list's status lines,
// the tab, the command and the error codes), the spend.* / err.prices_* / settings.spend* / cmd.spend texts in every
// language with the same placeholders, the tab's place (between Memory and Webhooks: SETTINGS_TABS' order), the gauge
// icon in index.html's sprite, CSS buckets and no inline style. The page's parts are React (web/features/spend; Settings
// > Spend since Stage 8.2h, tests/web-spend.test.tsx; the Usage dialog, the chip, /spend and the switch since Stage 8.7f,
// tests/web-spend-usage.test.tsx). Browser-less (tests/e2e.d/spend.ts runs it in Chrome). Run: bun test tests/ui-spend.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { loadLib, missingFrom, settingsTabIcon, settingsTabs, withLocale } from "./helpers/source.ts";
import { code } from "./helpers/code-ast.ts";
import { decls, hasRule, pageDoc, spriteIds } from "./helpers/sheet.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const DIR = join(ROOT, "web/features/spend");
// (Stage 11.7e, D585) web/features/spend's code (the tab, the dialog, the chip, the switch) and web/lib's spend module,
// parsed (tests/helpers/code-ast.ts): its names, strings and calls, not its text
const FRAG = readdirSync(DIR).filter((f) => /\.tsx?$/.test(f)).map((f) => `web/features/spend/${f}`);
const LIB = ["web/lib/spend.ts", "web/lib/spend-first.ts"].filter((f) => existsSync(join(ROOT, f)));
const frag = code(FRAG), both = code([...FRAG, ...LIB]);
const CODES = ["prices_off", "prices_busy", "prices_bad_body", "spend_session_limit", "spend_daily_limit", "spend_bad_limit", "spend_loading"];

describe("lib.d/spend.js", () => {
  test("fmtEst: ≈$ with cents, <$0.01 below a cent, grouping from $1,000, nothing for 0 (never \"$0\")", () => {
    withLocale("en", () => {
      expect([UI.fmtEst(0), UI.fmtEst(-5), UI.fmtEst(NaN), UI.fmtEst(1), UI.fmtEst(9_999), UI.fmtEst(10_000), UI.fmtEst(420_000), UI.fmtEst(12_345_678), UI.fmtEst(1_234_567_890)])
        .toEqual(["", "", "", "<$0.01", "<$0.01", "≈$0.01", "≈$0.42", "≈$12.35", "≈$1,235"]);
      expect([UI.spendCount(1234567), UI.spendCount(-1), UI.spendCount("x")]).toEqual(["1,234,567", "0", "0"]);
    });
  });

  test("spendCost: the estimate, partial when tokens at an unknown price are left out, \"—\" for tokens without a price", () => {
    expect(UI.spendCost({ tokens: 10, costMicro: 420_000, unpriced: 0 })).toEqual({ text: "≈$0.42", kind: "est" });
    expect(UI.spendCost({ tokens: 10, costMicro: 420_000, unpriced: 4 })).toEqual({ text: "≈$0.42", kind: "partial" });
    expect(UI.spendCost({ tokens: 10, costMicro: 0, unpriced: 10 })).toEqual({ text: "—", kind: "none" });
    expect([UI.spendCost({ tokens: 0, costMicro: 0 }), UI.spendCost(null)]).toEqual([{ text: "", kind: "zero" }, { text: "", kind: "zero" }]);
    // (Stage 4.7m, D225) the provider billed all of it: "$…" without "≈"; part of it: still the estimate, marked
    expect(UI.spendCost({ tokens: 10, costMicro: 420_000, unpriced: 0, billedMicro: 420_000 })).toEqual({ text: "$0.42", kind: "billed" });
    expect(UI.spendCost({ tokens: 10, costMicro: 420_000, unpriced: 0, billedMicro: 20_000 })).toEqual({ text: "≈$0.42", kind: "est", partBilled: true });
    expect(UI.spendCost({ tokens: 10, costMicro: 420_000, unpriced: 3, billedMicro: 420_000 })).toEqual({ text: "≈$0.42", kind: "partial", partBilled: true });
    expect([UI.fmtBilled(420_000), UI.fmtBilled(1), UI.fmtBilled(1_234_567_890), UI.fmtBilled(0)]).toEqual(["$0.42", "<$0.01", "$1,235", ""]);
    expect([UI.allBilled({ costMicro: 5, billedMicro: 5 }), UI.allBilled({ costMicro: 5, billedMicro: 4 }), UI.allBilled({ costMicro: 0, billedMicro: 0 })]).toEqual([true, false, false]);
    expect(UI.priceSourceText("openrouter/x", new Map(), { kind: "billed" })).toBe(I18N.t("spend.billedHint"));
  });

  test("pctBucket: steps of 5, at least 5 for anything, 0 for nothing", () => {
    expect([UI.pctBucket(0, 10), UI.pctBucket(1, 1000), UI.pctBucket(50, 100), UI.pctBucket(52, 100), UI.pctBucket(100, 100), UI.pctBucket(200, 100), UI.pctBucket(5, 0), UI.pctBucket("x", 1)]).toEqual([0, 5, 50, 50, 100, 100, 0, 0]);
  });

  test("spendView: numbers only, malformed rows and days dropped, the bars' shares, defaults for an unknown range or grouping", () => {
    const v = UI.spendView({
      enabled: true, loaded: true, by: "session", since: 5, range: { days: 7, from: "2026-10-15", to: "2026-10-21" },
      totals: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, tokens: 15, costMicro: 7, unpriced: "x" },
      rows: [{ key: "12", tokens: 100, title: "A", deleted: true, folded: 2, costMicro: 3 }, { key: "13", tokens: 10, session: false }, null, { tokens: 5 }, { key: "other", tokens: 1, other: 4 }],
      series: [{ date: "2026-10-20", tokens: 4 }, { date: "bad", tokens: 9 }, { date: "2026-10-21", tokens: 8, costMicro: 2 }],
      before: { tokens: 0 }, prices: { on: true },
    });
    expect([v.enabled, v.loaded, v.days, v.by, v.from, v.to, v.since]).toEqual([true, true, 7, "session", "2026-10-15", "2026-10-21", 5]);
    expect(v.totals).toEqual({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0, tokens: 15, costMicro: 7, unpriced: 0 });
    expect(v.rows.map((r: any) => [r.key, r.tokens, r.pct])).toEqual([["12", 100, 100], ["13", 10, 10], ["other", 1, 5]]);
    expect(v.rows[0]).toMatchObject({ title: "A", deleted: true, folded: 2, costMicro: 3 });
    expect(v.rows[1].session).toBe(false);
    expect(v.series).toEqual([{ date: "2026-10-20", tokens: 4, costMicro: 0, pct: 50 }, { date: "2026-10-21", tokens: 8, costMicro: 2, pct: 100 }]);
    expect([v.before, v.prices]).toEqual([null, { on: true }]);
    const d = UI.spendView({ by: "nope", range: { days: 3 }, enabled: false });
    expect([d.days, d.by, d.enabled, d.rows, d.series, d.totals.tokens]).toEqual([1, "model", false, [], [], 0]);
    expect(UI.spendView({ range: { days: 0 }, before: { tokens: 9, since: 77 } }).before).toMatchObject({ tokens: 9, since: 77 });
    expect([UI.SPEND_RANGES, UI.SPEND_GROUPS]).toEqual([[1, 7, 30, 0], ["model", "session", "project"]]);
  });

  test("(Stage 6.0q, D336) spendView's teams by session: the lead first, each row's bar its share of the team, malformed dropped; a member row's lead", () => {
    const team = { lead: "3", title: "Lead", tokens: 40, costMicro: 9, members: [{ key: "3", tokens: 30, title: "Lead", role: "lead", folded: 1 }, { key: "4", tokens: 10, title: "mate", role: "member", name: "mate", team: true }, { tokens: 5 }], more: 2 };
    const v = UI.spendView({ by: "session", rows: [{ key: "4", tokens: 10, team: true, lead: "3" }, { key: "5", tokens: 1, lead: "../x" }], teams: [team, { lead: "x", members: [] }, { lead: "6" }, null] });
    expect(v.rows.map((r: any) => r.lead)).toEqual(["3", undefined]);
    expect(v.teams).toEqual([{ lead: "3", title: "Lead", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 40, costMicro: 9, unpriced: 0, more: 2, members: [
      { key: "3", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 30, costMicro: 0, unpriced: 0, title: "Lead", folded: 1, role: "lead", pct: 75 },
      { key: "4", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 10, costMicro: 0, unpriced: 0, title: "mate", team: true, role: "member", name: "mate", pct: 25 }] }]);
    // by model or project: none
    expect(UI.spendView({ by: "model", teams: [team] }).teams).toEqual([]);
    withLocale("en", () => {
      expect(UI.spendRowLabel(v.teams[0].members[0], "session")).toEqual({ label: "Lead", link: "3", marks: ["spend.lead"], folded: 1 });
      expect(UI.spendRowLabel(v.teams[0].members[1], "session")).toEqual({ label: "mate", link: "4", marks: [], folded: 0 });
      expect(UI.spendRowLabel(v.rows[0], "session").marks).toEqual(["spend.team"]);
    });
  });

  test("spendRowLabel: models by key, sessions by title (a link while not deleted), marks, other conversations, projects", () => {
    withLocale("en", () => {
      expect(UI.spendRowLabel({ key: "a/b" }, "model")).toEqual({ label: "a/b", link: "", marks: [] });
      expect(UI.spendRowLabel({ key: "12", title: "Fix it", folded: 2 }, "session")).toEqual({ label: "Fix it", link: "12", marks: [], folded: 2 });
      expect(UI.spendRowLabel({ key: "12", title: "", deleted: true, pip: true }, "session")).toEqual({ label: I18N.t("spend.untitled"), link: "", marks: ["spend.deleted", "spend.pip"], folded: 0 });
      expect(UI.spendRowLabel({ key: "x/../1", title: "T" }, "session").link).toBe(""); // only digits make a link
      expect(UI.spendRowLabel({ key: "c9", session: false }, "session")).toEqual({ label: I18N.t("spend.notSession"), link: "", marks: [] });
      expect(UI.spendRowLabel({ key: "", title: "" }, "project").label).toBe(I18N.t("spend.noProject"));
      expect(UI.spendRowLabel({ key: "p1", title: "", removed: true }, "project")).toEqual({ label: "p1", link: "", marks: ["spend.removed"] });
      expect(UI.spendRowLabel({ key: "other", other: 3 }, "model").label).toBe("3 more");
    });
  });

  test("spendSessionView: the lifetime (subagents in), per model with summed totals, children", () => {
    const v = UI.spendSessionView({ enabled: true, used: 30, own: 20, models: [{ key: "a/b", input: 5, output: 5, tokens: 10, costMicro: 100 }, { key: "c/d", input: 20, tokens: 20, unpriced: 20 }], children: [{ id: "9", name: "helper", tokens: 10, deleted: true }, { name: "x" }], moreChildren: 3 });
    expect([v.used, v.own, v.more, v.totals]).toEqual([30, 20, 3, { input: 25, output: 5, cacheRead: 0, cacheWrite: 0, tokens: 30, costMicro: 100, unpriced: 20 }]);
    expect(v.models.map((r: any) => r.key)).toEqual(["a/b", "c/d"]);
    expect(v.children).toEqual([{ id: "9", name: "helper", tokens: 10, deleted: true }]);
    expect(UI.spendSessionView(null)).toMatchObject({ enabled: true, used: 0, models: [], children: [] });
  });

  test("priceStatusView: age, the last failure, why Refresh is not offered", () => {
    withLocale("en", () => {
      const ago = (ms: number) => `@${ms}`;
      const keys = (st: any) => { const v = UI.priceStatusView(st, ago); return [v.lines.map((l: any) => l.key), v.canRefresh]; };
      const ok = { on: true, active: true, fetchable: true, fetchedAt: 100, count: 9, refreshing: false };
      expect(keys(ok)).toEqual([["spend.prices.updated"], true]);
      expect(UI.priceStatusView(ok, ago).lines[0].params).toEqual({ when: "@100", count: 9 });
      expect(keys({ ...ok, lastError: { code: "timeout", at: 200 } })).toEqual([["spend.prices.updated", "spend.prices.failed"], true]);
      expect(UI.priceStatusView({ ...ok, lastError: { code: "timeout", at: 200 } }, ago).lines[1].params).toEqual({ reason: I18N.t("spend.priceErr.timeout"), when: "@200" });
      expect(keys({ ...ok, lastError: { code: "timeout", at: 50 } })).toEqual([["spend.prices.updated"], true]); // (an older failure: the table is newer)
      expect(keys({ ...ok, fetchedAt: undefined, fetchable: false })).toEqual([["spend.prices.never", "spend.prices.noFetch"], false]);
      expect(keys({ ...ok, on: false })).toEqual([["spend.prices.updated", "spend.prices.off"], false]);
      expect(keys({ ...ok, active: false })).toEqual([["spend.prices.updated", "spend.prices.inactive"], false]);
      expect(keys({ ...ok, refreshing: true })).toEqual([["spend.prices.updated", "spend.prices.refreshing"], false]);
      expect(UI.priceStatusView(null, ago)).toEqual({ lines: [], canRefresh: false, on: false });
      expect([UI.priceErrorText("bad_shape"), UI.priceErrorText("<b>x</b>".repeat(10)).length <= 40]).toEqual([I18N.t("spend.priceErr.bad_shape"), true]);
    });
  });

  test("priceList and priceSourceText: where each model's price came from; the ones without a price", () => {
    withLocale("en", () => {
      const p = UI.priceList({ status: { on: true }, counts: { models: 3, cliproxy: 2, cliproxyPriced: 1, none: 1 }, models: [
        { provider: "cliproxyapi", modelId: "devin/gpt-5-6-sol", src: "models.dev", key: "openai/gpt-5.6-sol", how: "router+dot" },
        { provider: "cliproxyapi", modelId: "grok-tts", src: "none" }, { provider: "anthropic", modelId: "claude-x", src: "catalog" }, { provider: 1, src: "none" }, { provider: "a", modelId: "b", src: "weird" }] });
      expect([p.counts, p.unmatched, [...p.of.keys()], p.status]).toEqual([{ models: 3, cliproxy: 2, cliproxyPriced: 1, none: 1 }, ["cliproxyapi/grok-tts"], ["cliproxyapi/devin/gpt-5-6-sol", "cliproxyapi/grok-tts", "anthropic/claude-x"], { on: true }]);
      expect(UI.priceSourceText("cliproxyapi/devin/gpt-5-6-sol", p.of)).toBe(I18N.t("spend.priceFrom", { key: "openai/gpt-5.6-sol", how: "router+dot" }));
      expect([UI.priceSourceText("anthropic/claude-x", p.of), UI.priceSourceText("cliproxyapi/grok-tts", p.of)]).toEqual([I18N.t("spend.priceCatalog"), I18N.t("spend.priceNone")]);
      expect([UI.priceSourceText("gone/x", p.of, { kind: "est" }), UI.priceSourceText("gone/x", p.of, { kind: "none" })]).toEqual([I18N.t("spend.priceUnlisted"), I18N.t("spend.priceNone")]);
    });
  });

  test("the tab (before general), the command (an argument since Stage 3.4i, needs a session), the error codes' texts", () => {
    expect(missingFrom(UI.SETTINGS_TABS, ["memory", "spend", "general"])).toEqual([]);
    expect(UI.COMMANDS.find((c: any) => c.name === "spend")).toMatchObject({ name: "spend", session: true, args: true });
    expect([UI.parseCommand("/spend")?.arg, UI.parseCommand("/spend 2m")?.arg, UI.parseCommand("/spend off")?.arg]).toEqual(["", "2m", "off"]);
    withLocale("en", () => { for (const code of CODES) expect([code, UI.requestErrorText(code, "server text")]).toEqual([code, I18N.t(`err.${code}`)]); });
  });
});

describe("token limits (Stage 3.4i)", () => {
  test("parseTokenLimit: k / m / b, separators, whole tokens 1..1e12; anything else null", () => {
    expect(["2m", "1.5M", "500k", "1,500,000", "2 000 000", "7", " 3K ", "1000b", "1.0004k"].map((x) => UI.parseTokenLimit(x))).toEqual([2e6, 1.5e6, 5e5, 1.5e6, 2e6, 7, 3000, 1e12, 1000]);
    for (const bad of ["", "0", "-5", "2x", "1e9", "1001b", "0.4", "m", "1.2.3k", null, undefined, "9".repeat(30)]) expect([bad, UI.parseTokenLimit(bad)]).toEqual([bad, null]);
  });
  test("limitState (80 %: warn, at the limit: over), raiseLimit (half again, two digits), spendLimitView (the fuller of the two)", () => {
    expect([UI.limitState(0, 100), UI.limitState(79, 100), UI.limitState(80, 100), UI.limitState(100, 100), UI.limitState(250, 100), UI.limitState(5, 0)]).toEqual(["ok", "ok", "warn", "over", "over", "none"]);
    expect([UI.raiseLimit(2_000_000, 2_100_000), UI.raiseLimit(1000, 0), UI.raiseLimit(1234, 0), UI.raiseLimit(1, 1543), UI.raiseLimit(0, 0), UI.raiseLimit(1e12, 1e12)]).toEqual([3_200_000, 1500, 1900, 2400, 0, 1e12]);
    expect(UI.spendLimitView({ used: 900, limit: 1000, daily: { used: 10, limit: 100 } })).toEqual({ scope: "session", used: 900, limit: 1000, level: "warn", pct: 90 });
    expect(UI.spendLimitView({ used: 1, limit: 1000, of: "12", daily: { used: 100, limit: 100 } })).toEqual({ scope: "daily", used: 100, limit: 100, level: "over", pct: 100 });
    expect(UI.spendLimitView({ used: 5, limit: 10, of: "12" })).toMatchObject({ scope: "session", of: "12", level: "ok" });
    expect(UI.spendLimitView({ used: 5, limit: 10, of: "x<" })).not.toHaveProperty("of");
    for (const v of [null, undefined, {}, { used: 5 }, { daily: { used: 1 } }, "x"]) expect(UI.spendLimitView(v)).toBeNull();
  });
  test("the views carry the limits: GET /api/spend's daily limit and setting, a session's own limit and what applies to it", () => {
    expect(UI.spendView({ limits: { daily: 5000, todayUsed: 12 }, settings: { cacheReads: "exclude" } })).toMatchObject({ limits: { daily: 5000, todayUsed: 12 }, settings: { cacheReads: "exclude" } });
    expect(UI.spendView({ limits: { daily: null }, settings: { cacheReads: "x" } })).toMatchObject({ limits: { daily: 0, todayUsed: 0 }, settings: { cacheReads: "count" } });
    const v = UI.spendSessionView({ used: 9, limit: 10, limitUsed: 9, limits: { session: { of: "4", used: 30, limit: 20 }, daily: { used: 1, limit: "x" } } });
    expect([v.limit, v.limitUsed, v.limits]).toEqual([10, 9, { session: { of: "4", used: 30, limit: 20 } }]);
    expect(UI.spendSessionView({}).limits).toEqual({});
  });
});

describe("the page", () => {
  test("every language has the texts, with the same placeholders as English; every key the fragments use exists", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => /^(spend\.|err\.prices_|err\.spend_|note\.spend_|settings\.spend|cmd\.spend|ext\.spend\.)/.test(k));
    for (const k of [...CODES.map((c) => `err.${c}`), "settings.spend", "settings.spend.lede", "cmd.spend", "ext.spend.title", "ext.spend.desc"]) expect([k, keys.includes(k)]).toEqual([k, true]);
    const used = both.calls.filter((c) => c.name === "t" && /^spend\./.test(c.args[0] ?? "")).map((c) => c.args[0]!);
    expect(used.length).toBeGreaterThan(40);
    expect(used.filter((k) => !(k in dicts.en!))).toEqual([]);
    // keys built from a value: the ranges, groupings, marks, failures
    for (const k of ["spend.range.today", "spend.range.week", "spend.range.month", "spend.range.all", "spend.by.model", "spend.by.session", "spend.by.project", "spend.deleted", "spend.pip", "spend.team", "spend.removed",
      ...["redirect", "http_error", "too_large", "timeout", "unreachable", "bad_json", "bad_shape", "bad_url"].map((c) => `spend.priceErr.${c}`)]) expect([k, k in dicts.en!]).toEqual([k, true]);
    // the estimate is always labelled: the word, and the hint that names list prices
    withLocale("en", () => { expect([I18N.t("spend.estimate"), I18N.t("spend.estimateHint").includes("list prices")]).toEqual(["estimate", true]); });
  });

  test("index.html: the tab between Memory and Webhooks (SETTINGS_TABS' order), its pane; the gauge in the sprite (since Stage 8.7f); CSS; no inline style", () => {
    expect(settingsTabIcon("spend")).toBe("gauge"); // (Stage 8.7g, D426: the settings dialog draws the tab, web/features/settings/Frame.tsx)
    expect(settingsTabs().indexOf("memory")).toBeLessThan(settingsTabs().indexOf("spend"));
    expect(settingsTabs().indexOf("spend")).toBeLessThan(settingsTabs().indexOf("webhooks"));
    expect(pageDoc().getElementById("st-spend")).toBeNull(); // (Stage 8.7g, D426: the settings dialog draws the tab's section) // (React draws it since Stage 8.2h)
    expect(spriteIds()).toContain("i-gauge");
    // (Stage 11.7e, D585) parsed: no inline style (a .style, a style= prop), no setProperty, no innerHTML; no other
    // feature's classes; no history moves
    expect(["style", "setProperty", "innerHTML"].filter((n) => both.names.has(n))).toEqual([]);
    expect([...frag.strings].filter((s) => /ans-copy|tool-full|msg-edit|q-withdraw|cb-copy|cb-fold/.test(s))).toEqual([]);
    expect(frag.calls.filter((c) => /(^|\.)history\.(pushState|replaceState|back|go)$/.test(c.callee)).map((c) => c.callee)).toEqual([]);
    // the stylesheet parsed (tests/helpers/sheet.ts): a bucket every 5 %
    for (let i = 0; i <= 100; i += 5) expect([i, decls(`.ssp-fill[data-pct="${i}"]`)?.width, decls(`.ssp-col[data-pct="${i}"]`)?.height]).toEqual([i, `${i}%`, `${i}%`]);
    expect([".ssp-big-n", ".ssp-tag", ".ssp-cost[data-kind=none]", ".spd-panel", ".ssp-days"].filter((s) => !hasRule(s))).toEqual([]);
  });
});
