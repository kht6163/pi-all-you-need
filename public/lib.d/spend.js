"use strict";
// Spend (Stage 3.4h; the ledger 3.4g src/spend.ts, the prices 3.4f src/prices.ts; docs/spend.md): the Settings > Spend
// tab, its error codes, the "/spend" command's entry, and the pure helpers public/app.d/spend.js renders with. Tokens are
// the measure; a dollar figure is an estimate at list prices ("≈$"), shown only where the cost is known, and "—" where
// the model's price is unknown. Costs come from the server as integer micro-dollars.
(function (root) {
  const api = root.PiaynLib;
  const I18N = () => root.PiaynI18n;
  const t = (key, params) => (I18N() ? I18N().t(key, params) : key);
  const has = (key) => !!(I18N() && I18N().has(key));
  api.registerSettingsTab("spend");
  api.registerCommand({ name: "spend", session: true }); // its runner: App.command("spend", …) in app.d/spend.js (opens the Usage dialog; 3.4i: an argument)
  api.registerErrors({ prices_off: "err.prices_off", prices_busy: "err.prices_busy", prices_bad_body: "err.prices_bad_body" });

  /** The ranges (days: 1 today, 7, 30, 0 everything kept) and groupings GET /api/spend takes, in the tab's order. */
  const SPEND_RANGES = [1, 7, 30, 0];
  const SPEND_GROUPS = ["model", "session", "project"];
  /** The price list's failures the server names (src/prices.ts): each has its text `spend.priceErr.<code>`. */
  const PRICE_ERRORS = ["redirect", "http_error", "too_large", "timeout", "unreachable", "bad_json", "bad_shape", "bad_url"];
  const n0 = (x) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.round(x) : 0);
  const s0 = (x, max) => (typeof x === "string" ? x.slice(0, max) : "");
  /** A full count in the active locale ("1,234,567"). */
  const spendCount = (n) => (I18N() ? I18N().number(n0(n)) : String(n0(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ","));
  /**
   * An estimated cost from micro-dollars: "≈$0.42", "≈$1,234", "<$0.01" below a cent; "" for none (0: nothing priced —
   * never "$0", which would read as free).
   */
  function fmtEst(micro) {
    const m = n0(micro);
    if (!m) return "";
    const d = m / 1e6;
    if (d < 0.01) return "<$0.01";
    if (d >= 1000) return `≈$${spendCount(Math.round(d))}`;
    return `≈$${d.toFixed(2)}`;
  }
  /**
   * What the cost column of a row (or a total) shows: {text, kind}. "est": the estimate; "partial": an estimate that
   * leaves tokens at an unknown price out (`unpriced` > 0); "none": tokens but no known price ("—"); "zero": no tokens.
   */
  function spendCost(row) {
    const micro = n0(row && row.costMicro), tokens = n0(row && row.tokens), unpriced = n0(row && row.unpriced);
    if (micro) return { text: fmtEst(micro), kind: unpriced ? "partial" : "est" };
    if (tokens) return { text: "—", kind: "none" };
    return { text: "", kind: "zero" };
  }
  /** The share of `n` in `max` as a bar bucket of 5 (0..100; at least 5 when n > 0), for `data-pct` (CSP: no inline style). */
  function pctBucket(n, max) {
    const v = n0(n), m = n0(max);
    if (!v || !m) return 0;
    return Math.min(100, Math.max(5, Math.round((v / m) * 20) * 5));
  }
  const nums = (r) => ({ input: n0(r && r.input), output: n0(r && r.output), cacheRead: n0(r && r.cacheRead), cacheWrite: n0(r && r.cacheWrite), tokens: n0(r && r.tokens), costMicro: n0(r && r.costMicro), unpriced: n0(r && r.unpriced) });
  /** A session id that may become a link (`#<id>`): the app's ids are digits. */
  const sessionLinkId = (id) => (typeof id === "string" && /^\d{1,20}$/.test(id) ? id : "");
  /**
   * A row's label and marks for the grouping `by`: {label, link (a session id to open, or ""), marks: [i18n keys]}.
   * Session rows: the title (else "Untitled"); deleted, PiP, team member, subagents folded in; a conversation that is no
   * piayn session ("Other conversation"). Project rows: the name, "No project", or a removed one. "other": the rest.
   */
  function spendRowLabel(row, by) {
    if (row.other) return { label: t("spend.otherRows", { count: row.other }), link: "", marks: [] };
    if (by === "model") return { label: row.key || t("spend.unknownModel"), link: "", marks: [] };
    if (by === "project") {
      if (!row.key) return { label: t("spend.noProject"), link: "", marks: [] };
      return { label: row.title || row.key, link: "", marks: row.removed ? ["spend.removed"] : [] };
    }
    const marks = [];
    if (row.deleted) marks.push("spend.deleted");
    if (row.pip) marks.push("spend.pip");
    if (row.team) marks.push("spend.team");
    if (row.session === false) return { label: t("spend.notSession"), link: "", marks };
    return { label: row.title || t("spend.untitled"), link: row.deleted ? "" : sessionLinkId(row.key), marks, folded: n0(row.folded) };
  }
  /**
   * GET /api/spend's answer as the tab shows it (malformed parts dropped): {enabled, loaded, days, by, from, to, since,
   * totals, rows: [{key, …numbers, title, …marks, pct}], series: [{date, tokens, costMicro, pct}], before?, prices?}.
   * `pct`: the share of the largest row (day), bucketed (pctBucket).
   */
  function spendView(body) {
    const b = body && typeof body === "object" ? body : {};
    const by = SPEND_GROUPS.includes(b.by) ? b.by : "model";
    const range = b.range && typeof b.range === "object" ? b.range : {};
    const days = SPEND_RANGES.includes(range.days) ? range.days : 1;
    const rows = (Array.isArray(b.rows) ? b.rows : []).filter((r) => r && typeof r === "object" && typeof r.key === "string").slice(0, 200).map((r) => ({
      key: s0(r.key, 300), ...nums(r), title: s0(r.title, 300),
      ...(r.deleted === true ? { deleted: true } : {}), ...(r.pip === true ? { pip: true } : {}), ...(r.team === true ? { team: true } : {}),
      ...(r.session === false ? { session: false } : {}), ...(r.removed === true ? { removed: true } : {}),
      ...(n0(r.folded) ? { folded: n0(r.folded) } : {}), ...(n0(r.other) ? { other: n0(r.other) } : {}),
    }));
    const top = rows.reduce((m, r) => Math.max(m, r.tokens), 0);
    for (const r of rows) r.pct = pctBucket(r.tokens, top);
    const series = (Array.isArray(b.series) ? b.series : []).filter((d) => d && typeof d.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.date)).slice(-400)
      .map((d) => ({ date: d.date, tokens: n0(d.tokens), costMicro: n0(d.costMicro) }));
    const peak = series.reduce((m, d) => Math.max(m, d.tokens), 0);
    for (const d of series) d.pct = pctBucket(d.tokens, peak);
    const before = b.before && typeof b.before === "object" && n0(b.before.tokens) ? { ...nums(b.before), since: n0(b.before.since) } : null;
    return {
      enabled: b.enabled !== false, loaded: b.loaded !== false, days, by, from: s0(range.from, 10), to: s0(range.to, 10), since: n0(b.since),
      totals: nums(b.totals), rows, series, before, prices: b.prices && typeof b.prices === "object" ? b.prices : null,
    };
  }
  /** GET /api/sessions/<id>/spend as the Usage dialog shows it: {enabled, used, own, totals (by model, summed), models, children, more}. */
  function spendSessionView(body) {
    const b = body && typeof body === "object" ? body : {};
    const models = spendView({ rows: b.models, by: "model" }).rows;
    const totals = nums({});
    for (const r of models) for (const k of Object.keys(totals)) totals[k] += r[k];
    const children = (Array.isArray(b.children) ? b.children : []).filter((c) => c && typeof c.id === "string").slice(0, 50)
      .map((c) => ({ id: s0(c.id, 40), name: s0(c.name, 200), tokens: n0(c.tokens), ...(c.deleted === true ? { deleted: true } : {}) }));
    return { enabled: b.enabled !== false, used: n0(b.used), own: n0(b.own), totals, models, children, more: n0(b.moreChildren) };
  }
  /**
   * The price list's status lines (GET /api/spend's or /api/prices' `status`), as [{key, params}], and whether Refresh
   * may be pressed (on, Spend on, this server fetches, none running). `ago(ms)`: the relative time (lib's relTime).
   */
  function priceStatusView(st, ago) {
    if (!st || typeof st !== "object") return { lines: [], canRefresh: false, on: false };
    const on = st.on === true, active = st.active !== false, fetchable = st.fetchable === true;
    const lines = [];
    const fetchedAt = n0(st.fetchedAt), count = n0(st.count);
    if (fetchedAt) lines.push({ key: "spend.prices.updated", params: { when: ago(fetchedAt), count } });
    else lines.push({ key: "spend.prices.never", params: {} });
    const err = st.lastError && typeof st.lastError === "object" && typeof st.lastError.code === "string" ? st.lastError : null;
    if (err && (!fetchedAt || n0(err.at) >= fetchedAt)) lines.push({ key: "spend.prices.failed", params: { reason: priceErrorText(err.code), when: ago(n0(err.at)) } });
    if (!active) lines.push({ key: "spend.prices.inactive", params: {} });
    else if (!on) lines.push({ key: "spend.prices.off", params: {} });
    else if (!fetchable) lines.push({ key: "spend.prices.noFetch", params: {} });
    if (st.refreshing === true) lines.push({ key: "spend.prices.refreshing", params: {} });
    return { lines, canRefresh: on && active && fetchable && st.refreshing !== true, on };
  }
  /** A price-list failure's text (a code from src/prices.ts; another one: as given). */
  const priceErrorText = (code) => (PRICE_ERRORS.includes(code) && has(`spend.priceErr.${code}`) ? t(`spend.priceErr.${code}`) : String(code || "").slice(0, 40));
  /**
   * GET /api/prices' answer: {counts, of: Map "<provider>/<model>" -> {src, key?, how?}, unmatched: ["<provider>/<model>"]}
   * (the available models without a price: no catalog price and none found on models.dev).
   */
  function priceList(body) {
    const b = body && typeof body === "object" ? body : {};
    const c = b.counts && typeof b.counts === "object" ? b.counts : {};
    const of = new Map(), unmatched = [];
    for (const m of Array.isArray(b.models) ? b.models : []) {
      if (!m || typeof m.provider !== "string" || typeof m.modelId !== "string" || !["catalog", "models.dev", "none"].includes(m.src)) continue;
      const id = `${m.provider}/${m.modelId}`.slice(0, 300);
      of.set(id, { src: m.src, ...(typeof m.key === "string" ? { key: m.key.slice(0, 300) } : {}), ...(typeof m.how === "string" ? { how: m.how.slice(0, 80) } : {}) });
      if (m.src === "none") unmatched.push(id);
    }
    return { counts: { models: n0(c.models), cliproxy: n0(c.cliproxy), cliproxyPriced: n0(c.cliproxyPriced), none: n0(c.none) }, of, unmatched, status: b.status && typeof b.status === "object" ? b.status : null };
  }
  /** The tooltip of a model row's cost: where its price came from (`of`: priceList's map; absent: the model is not listed now). */
  function priceSourceText(key, of, cost) {
    const p = of && of.get(key);
    if (p && p.src === "models.dev") return t("spend.priceFrom", { key: p.key || key, how: p.how || "exact" });
    if (p && p.src === "catalog") return t("spend.priceCatalog");
    if (p && p.src === "none") return t("spend.priceNone");
    return cost && cost.kind === "none" ? t("spend.priceNone") : t("spend.priceUnlisted");
  }
  Object.assign(api, { SPEND_RANGES, SPEND_GROUPS, spendCount, fmtEst, spendCost, pctBucket, spendRowLabel, spendView, spendSessionView, priceStatusView, priceErrorText, priceList, priceSourceText });
})(typeof window !== "undefined" ? window : globalThis);
