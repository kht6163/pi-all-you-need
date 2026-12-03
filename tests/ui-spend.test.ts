// Spend in the UI (Stage 3.4h): lib.d/spend.js (estimates "≈$" only where a cost is known and "—" for an unknown price,
// bar buckets, GET /api/spend's / …/spend's / /api/prices' answers read safely, row labels, the price list's status lines,
// the tab, the command and the error codes), the spend.* / err.prices_* / settings.spend* / cmd.spend texts in every
// language with the same placeholders, and app.d/spend.js: its registrations (state 195, sessionOpen 205, sessionClose
// 165, relocalize 285, sessionMenu 75, launcher 75; the overlay "spend" at its seven occasions; SSE extensions 115 and
// open 125, the switch read at each stream open so a reload keeps the menu entry hidden; the "/spend" command; the
// settings pane), the dialog's open / close / keyboard, the icon added by the fragment, the tab's
// markup in index.html (between Memory and Webhooks: SETTINGS_TABS' order), a row rendered on a fake DOM, CSS buckets and
// no inline style. Browser-less (tests/e2e.d/spend.ts runs it in Chrome). Run: bun test tests/ui-spend.test.ts
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { appSource, between, commandRunner, cssSource, extSwitchSource, fnBody, hooks, htmlSource, loadLib, menuEntry, missingFrom, overlayRegs, publicSource, sseRegs, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/spend.js");
const libFrag = publicSource("lib.d/spend.js");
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
  test("the page: the chip before #sched-chip, from the state's `spend`; the dialog's and the tab's fields; /spend <n> | off; no redraw while typing", () => {
    const chip = fnBody(app, "spendChipNode");
    for (const x of ['$("sched-chip").before(b);', 'b.setAttribute("aria-haspopup", "dialog");', 'openSpendDialog(current)']) expect([x, chip.includes(x)]).toEqual([x, true]);
    const sync = fnBody(app, "syncSpendChip");
    for (const x of ["b.hidden = !v;", "spendOn !== false", "b.dataset.level = v.level;", 'b.setAttribute("aria-label", b.title);']) expect([x, sync.includes(x)]).toEqual([x, true]);
    expect(fnBody(app, "syncSpend")).toContain("spendLimit = spendLimitView(sp);");
    for (const f of ["spendOpened", "spendClosed"]) expect(fnBody(app, f)).toContain("spendForget();");
    expect(fnBody(app, "spendRelocalized")).toContain("syncSpendChip();");
    const sec = fnBody(app, "spendLimitSection");
    for (const x of ['"spend.limit.raise"', '"dlg-none"', "raiseLimit(own, v.limitUsed)", '"spend.limit.parent"', '"spend.limit.daily"', '"dlg-parent"', "openSpendDialog(ls.of)"]) expect([x, sec.includes(x)]).toEqual([x, true]);
    expect(fnBody(app, "setSessionLimit")).toContain("JSON.stringify({ limit: n })");
    const card = fnBody(app, "spendLimitsCard");
    for (const x of ['"ssp-daily"', '"daily-none"', '"cache"', "sspDailyDraft"]) expect([x, card.includes(x)]).toEqual([x, true]);
    expect(fnBody(app, "postSpendSettings")).toContain("/api/spend/settings?days=");
    // a field being typed in: the loads on focus, on new usage and the dialog's reload do not redraw it
    expect(frag).toContain('\nconst spendEditing = () => { const a = document.activeElement; return !!a && (a.id === "spd-limit" || a.id === "ssp-daily"); };\n');
    expect(fnBody(app, "syncSpend")).toContain("!spendEditing()");
    expect(fnBody(app, "spdLoad")).toContain("if (!spendEditing()) renderSpendDialog();");
    // the refusals' codes have their texts; the CSS of the levels
    const css = cssSource();
    for (const sel of [".spend-chip[data-level=warn]{", ".spend-chip[data-level=over]{", ".ssp-lbar[data-level=over] .ssp-fill{", ".ssp-limit-input{"]) expect([sel, css.includes(sel)]).toEqual([sel, true]);
  });
  test("/spend runs: no argument opens the dialog, \"off\" removes, a number sets, anything else says how", async () => {
    const calls: unknown[] = [];
    const run = new Function("api", "openSpendDialog", "notice", "t", "parseTokenLimit", "spendCount", "spDlg", "spdLoad", `${commandRunner(app, "spend")!.replace(/^App\.command\("spend", /, "return (").replace(/\);$/, ");")}`)(
      async (path: string, o: any) => { calls.push([path, JSON.parse(o.body)]); return {}; }, (sid: string) => calls.push(["open", sid]), (f: () => string) => calls.push(["notice", f()]),
      (k: string, p?: any) => (p ? `${k}:${JSON.stringify(p)}` : k), UI.parseTokenLimit, String, null, () => {});
    expect(await run("", "7")).toBeUndefined();
    await run("off", "7");
    await run("2m", "7");
    const how = await run("lots", "7");
    expect([typeof how, how()]).toEqual(["function", "spend.cmdUsage"]);
    expect(calls).toEqual([["open", "7"], ["/api/sessions/7/spend", { limit: null }], ["notice", "spend.limit.removed"], ["/api/sessions/7/spend", { limit: 2_000_000 }], ["notice", 'spend.limit.saved:{"limit":2000000}']]);
  });
});

describe("the page", () => {
  test("every language has the texts, with the same placeholders as English; every key the fragments use exists", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => /^(spend\.|err\.prices_|err\.spend_|note\.spend_|settings\.spend|cmd\.spend|ext\.spend\.)/.test(k));
    for (const k of [...CODES.map((c) => `err.${c}`), "settings.spend", "settings.spend.lede", "cmd.spend", "ext.spend.title", "ext.spend.desc"]) expect([k, keys.includes(k)]).toEqual([k, true]);
    const used = [...`${frag}\n${libFrag}`.matchAll(/t\("(spend\.[\w.-]+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(40);
    expect(used.filter((k) => !(k in dicts.en!))).toEqual([]);
    // keys built from a value: the ranges, groupings, marks, failures
    for (const k of ["spend.range.today", "spend.range.week", "spend.range.month", "spend.range.all", "spend.by.model", "spend.by.session", "spend.by.project", "spend.deleted", "spend.pip", "spend.team", "spend.removed",
      ...["redirect", "http_error", "too_large", "timeout", "unreachable", "bad_json", "bad_shape", "bad_url"].map((c) => `spend.priceErr.${c}`)]) expect([k, k in dicts.en!]).toEqual([k, true]);
    // the estimate is always labelled: the word, and the hint that names list prices
    withLocale("en", () => { expect([I18N.t("spend.estimate"), I18N.t("spend.estimateHint").includes("list prices")]).toEqual(["estimate", true]); });
  });

  test("registrations: the track's orders (ending in 5), the dialog an overlay, /spend, the menu entry, the pane, the switch's events", () => {
    const mine: [string, string, number][] = [["state", "syncSpend", 195], ["sessionOpen", "spendOpened", 205], ["sessionClose", "spendClosed", 165], ["relocalize", "spendRelocalized", 285]];
    for (const [hook, fn, order] of mine) expect([hook, hooks(app, hook).find((x) => x.fn === fn)?.order]).toEqual([hook, order]);
    for (const hook of ["launcher", "sessionMenu"]) expect([hook, hooks(frag, hook).map((h) => h.order)]).toEqual([hook, [75]]);
    expect(menuEntry(app, "sessionMenu", "spend")).toBe('(menu, s) => menu.item({ act: "spend", icon: "gauge", label: "spend.menu", hidden: spendOn === false, run: (s) => openSpendDialog(s.id) })');
    expect(hooks(frag, "launcher")[0]!.fn).toContain("openSpendDialog(current)");
    const ov = overlayRegs(app).find((o) => o.name === "spend");
    expect(ov).toMatchObject({ close: "() => closeSpendDialog(false)", closeOn: { login: 75, hashchange: 35, "open:overlay": 25, "open:menu": 25, "open:launcher": 45, "open:settings": 55, settings: 45 } });
    const cmd = commandRunner(app, "spend")!;
    for (const s of ["if (!a) { openSpendDialog(sid); return; }", "if (!off && n === null) return () => t(\"spend.cmdUsage\");", "body: JSON.stringify({ limit: n })"]) expect([s, cmd.includes(s)]).toEqual([s, true]);
    expect(sseRegs(frag).map((r) => [r.event, r.fn, r.stream, r.order])).toEqual([["extensions", "onSpendSwitch", "both", 115], ["open", "loadSpendSwitch", "both", 125]]);
    expect(frag).toContain('\nApp.settingsPane("spend", { load: () => { if (!spendEditing()) return loadSpend(true); } });');
    // opening: the menus close, Back closes it, the page behind goes inert; closing undoes both; Esc and Tab
    const open = fnBody(app, "openSpendDialog");
    for (const s of ["spDlg = { opener: sheetOpener(), ", 'sheetShow($("spend-dialog"), "spend", () => closeSpendDialog(true));']) expect([s, open.includes(s)]).toEqual([s, true]);
    const close = fnBody(app, "closeSpendDialog");
    for (const s of ['sheetHide($("spend-dialog"), "spend", ', "if (refocus) focusBack(opener);"]) expect([s, close.includes(s)]).toEqual([s, true]);
    const build = fnBody(app, "buildSpendDialog");
    for (const s of ['if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSpendDialog(true); return; }', 'if (e.key === "Tab") trapTab(e, ', 'sheetFrame({ id: "spend-dialog", ', "document.body.append(box);"]) expect([s, build.includes(s)]).toEqual([s, true]);
    // the switch: the tab and the dialog load again; off: a way to Settings > Extensions
    expect(fnBody(app, "takeSpendSwitch")).toContain('e.id === "spend"');
    // Settings > Extensions' own list (a GET or a save's answer; not an event: those come to onSpendSwitch) reaches it (Stage 3.5n)
    expect(between(app, "extListTaken: (body) => {")).toContain('if (typeof spendFromExtList === "function") spendFromExtList(body);'); // (Stage 8.2b: the React tab's GET or save answer, app.d/extensions.js lends it)
    expect(fnBody(app, "spendOffNodes")).toContain('openExtension("spend")'); // (Stage 3.7w: its card in view, as MCP's)
    // a refresh only while it can fetch (a 409 from the page would be a console error)
    expect(fnBody(app, "spendPricesCard")).toContain("b.disabled = ssp.busy || !sv.canRefresh;");
  });

  test("the switch at each stream open (a reload): GET /api/extensions sets it; an event meanwhile wins; a change reloads what shows; on Settings > Extensions the same shared GET, and that tab's own list sets it (3.5n, 5.3k)", async () => {
    let where = ["session", "general"];
    const run = (api: (p: string) => Promise<any>) => (...deps: unknown[]) => new Function("api", "spendTabShown", "loadSpend", "spdLoad", "spDlgOpen", "where", `
      let spendOn = null, spDlg = spDlgOpen ? {} : null;
      const syncSpendChip = () => {};
      const [page, settingsTab] = where;
      ${fnBody(app, "takeSpendSwitch")}
}
      let spendSwitchSeq = 0;
      ${fnBody(app, "onSpendSwitch")}
}
      ${fnBody(app, "spendFromExtList")}
}
      ${extSwitchSource(app)}
      ${fnBody(app, "loadSpendSwitch")}
}
      return { load: loadSpendSwitch, ev: (b) => onSpendSwitch({ data: JSON.stringify(b) }), tab: spendFromExtList, on: () => spendOn };`)(api, ...deps, where);
    const list = (on: boolean) => ({ extensions: [{ id: "sample", on: true }, { id: "spend", on }], rev: 2 });
    const calls: string[] = [];
    const deps = [() => true, () => calls.push("tab"), () => calls.push("dlg"), true] as const;
    // a reload: unknown (null) -> off from the GET; nothing reloads (what shows loaded itself)
    let s = run(async (p) => { calls.push(p); return list(false); })(...deps);
    await s.load();
    expect([s.on(), calls]).toEqual([false, ["/api/extensions"]]);
    // a reconnect that finds it on: the tab and the dialog load again
    calls.length = 0;
    s = run(async () => list(true))(...deps);
    s.ev(list(false));
    await s.load();
    expect([s.on(), calls]).toEqual([true, ["tab", "dlg"]]);
    // an event while the GET is in flight wins over its late answer; a failed GET leaves the value as it was
    let release!: (v: any) => void;
    s = run(() => new Promise((r) => { release = r; }))(...deps);
    const p = s.load();
    s.ev(list(false));
    release(list(true));
    await p;
    expect(s.on()).toBe(false);
    s = run(async () => { throw new Error("offline"); })(...deps);
    s.ev(list(true));
    await s.load();
    expect(s.on()).toBe(true);
    // Settings > Extensions shows: the same GET (Stage 5.3k: in the page that tab's load shares it, one request at a
    // stream's open, tests/e2e.d/ext-switches.ts)
    calls.length = 0;
    where = ["settings", "extensions"];
    s = run(async (p) => { calls.push(p); return list(false); })(...deps);
    await s.load();
    expect([s.on(), calls]).toEqual([false, ["/api/extensions"]]);
    s = run(async (p) => { calls.push(p); return list(false); })(...deps);
    calls.length = 0;
    // ... and that tab's list sets it (Stage 3.5n): unknown -> off, nothing reloads; a change from a known value reloads what shows
    s.tab(list(false));
    expect([s.on(), calls]).toEqual([false, []]);
    s.tab(list(true));
    expect([s.on(), calls]).toEqual([true, ["tab", "dlg"]]);
    // the tab's list wins over a GET of spend's own still in flight
    where = ["session", "general"];
    s = run(() => new Promise((r) => { release = r; }))(...deps);
    const q = s.load();
    s.tab(list(false));
    release(list(true));
    await q;
    expect(s.on()).toBe(false);
  });

  test("index.html: the tab between Memory and Webhooks (SETTINGS_TABS' order), its pane; the icon is the fragment's; CSS; no inline style", () => {
    const html = htmlSource();
    expect(html).toContain('<button id="st-tab-spend" class="st-tab" type="button" role="tab" data-tab="spend" aria-controls="st-spend" aria-selected="false" tabindex="-1"><svg class="i"><use href="#i-gauge"/></svg><span data-i18n="settings.spend"></span></button>');
    expect(html.indexOf('id="st-tab-memory"')).toBeLessThan(html.indexOf('id="st-tab-spend"'));
    expect(html.indexOf('id="st-tab-spend"')).toBeLessThan(html.indexOf('id="st-tab-webhooks"'));
    const pane = html.slice(html.indexOf('<section id="st-spend"'), html.indexOf("</section>", html.indexOf('<section id="st-spend"')));
    for (const s of ['class="st-pane" role="tabpanel" aria-labelledby="st-tab-spend" tabindex="-1" hidden', 'data-i18n="settings.spend.lede"', 'id="ssp-body"', 'id="ssp-msg" class="pv-meta" role="status" hidden']) expect([s, pane.includes(s)]).toEqual([s, true]);
    expect(html).not.toContain('id="i-gauge"');
    expect(frag).toContain('sym.id = "i-gauge";');
    expect(`${frag}\n${libFrag}`).not.toMatch(/\.style\b|style=|setProperty|innerHTML/);
    expect(frag).not.toMatch(/ans-copy|tool-full|msg-edit|q-withdraw|cb-copy|cb-fold/);
    expect(frag).not.toMatch(/history\.(pushState|replaceState|back|go)/);
    const css = cssSource();
    for (let i = 0; i <= 100; i += 5) for (const sel of [`.ssp-fill[data-pct="${i}"]{width:${i}%}`, `.ssp-col[data-pct="${i}"]{height:${i}%}`]) expect([sel, css.includes(sel)]).toEqual([sel, true]);
    for (const sel of [".ssp-big-n{", ".ssp-tag{", ".ssp-cost[data-kind=none]{", ".spd-panel{", ".ssp-days{"]) expect([sel, css.includes(sel)]).toEqual([sel, true]);
  });
});

describe("a row on a fake DOM", () => {
  class El extends FakeEl {
    href = ""; title = "";
    setAttribute(k: string, v: string) { (this as any)[`@${k}`] = v; }
  }
  const doc = { ...fakeDoc, createElement: (t: string) => new El(t.toUpperCase()) };
  const el = (tag: string, cls?: string, text?: string) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const build = (prices: unknown, name: string) => new Function("el", "t", "spendCount", "spendCost", "spendRowLabel", "priceSourceText", "ssp", "window", "fmtBilled",
    `"use strict";\nconst fmtTok = (n) => window.PiaynLib.fmtTokens(n);\n${fnBody(app, "spendTokNode")}\n}\n${fnBody(app, "spendCostNode")}\n}\n${fnBody(app, "spendRowNode")}\n}\n${fnBody(app, "spendTeamsNode")}\n}\nreturn ${name};`)(
    el, (k: string, p?: object) => I18N.t(k, p), UI.spendCount, UI.spendCost, UI.spendRowLabel, UI.priceSourceText, { prices }, { PiaynLib: UI }, UI.fmtBilled);
  const make = (prices: unknown) => build(prices, "spendRowNode");

  test("a session row: its link, marks, tokens, \"—\" with its tooltip, the bar's bucket; a deleted one is no link", () => {
    withLocale("en", () => {
      const row = make(null);
      const n = row({ key: "12", title: "Fix it", tokens: 1500, costMicro: 0, unpriced: 1500, folded: 2, pct: 35 }, "session");
      const s = ser(n);
      expect(s).toContain('<a class="ssp-name">Fix it</a><span class="ssp-mark">2 subagents in it</span><span class="ssp-tok">1.5k</span><span class="ssp-cost">—</span>');
      expect(s).toContain('<div class="ssp-bar"><span class="ssp-fill"></span></div>');
      const a = (n.children[0] as El).children[0] as El;
      expect([a.href, a.title, (n.children[1] as El).children[0]!.dataset.pct]).toEqual(["#12", "Open Fix it", "35"]);
      expect(((n.children[0] as El).children[3] as El).title).toBe(I18N.t("spend.priceNone"));
      const dead = row({ key: "13", title: "Old", tokens: 10, costMicro: 5_000_000, deleted: true, pct: 5 }, "session");
      expect(ser(dead)).toContain('<span class="ssp-name">Old</span><span class="ssp-mark">deleted</span><span class="ssp-tok">10</span><span class="ssp-cost">≈$5.00</span>');
    });
  });

  test("(Stage 6.0q) the teams card: a team's total and member count, then its rows (the lead first, marked), the bars their share", () => {
    withLocale("en", () => {
      const v = UI.spendView({ by: "session", teams: [{ lead: "3", title: "Lead work", tokens: 1500, costMicro: 2_000_000, members: [{ key: "3", title: "Lead work", tokens: 1000, role: "lead" }, { key: "4", title: "mate", tokens: 500, role: "member", team: true }], more: 1 }] });
      const s = ser(build(null, "spendTeamsNode")(v.teams));
      expect(s).toContain('<h3 class="card-title">Team totals</h3>');
      expect(s).toContain('<div class="ssp-row-head ssp-team-head"><span class="ssp-name">Team of Lead work</span><span class="ssp-mark">2 members</span><span class="ssp-tok">1.5k</span><span class="ssp-cost">≈$2.00</span></div>');
      expect(s).toContain('<a class="ssp-name">Lead work</a><span class="ssp-mark">lead</span><span class="ssp-tok">1k</span>');
      expect(s).toContain('<a class="ssp-name">mate</a><span class="ssp-tok">500</span>');
      expect(s).toContain('<li class="field-hint ssp-empty">1 more</li>');
      expect(v.teams[0].members.map((r: any) => r.pct)).toEqual([65, 35]);
    });
  });

  test("a model row: the price's source as the cost's tooltip", () => {
    withLocale("en", () => {
      const of = new Map([["cliproxyapi/x", { src: "models.dev", key: "openai/x", how: "exact" }]]);
      const n = make({ of })({ key: "cliproxyapi/x", tokens: 10, costMicro: 1_000, pct: 100 }, "model");
      expect(((n.children[0] as El).children[2] as El).title).toBe(I18N.t("spend.priceFrom", { key: "openai/x", how: "exact" }));
      expect(ser(n)).toContain('<span class="ssp-name">cliproxyapi/x</span><span class="ssp-tok">10</span><span class="ssp-cost">&lt;$0.01</span>');
    });
  });
});
