// Stage 3.4h: Spend's UI (web/features/spend; app.d/spend.js until Stage 8.7f) in Chrome, on the fragment server (prices off: the helpers' NO_PRICES,
// so the stub model has no price and the server does not fetch). A stub message is counted; Settings > Spend shows its
// tokens first, the model row's "—" (unknown price) and no estimate, the ranges (7 days: a column per day) and
// groupings (the session's row links to it), the price switch (Off, then On again: the module leaves it on as it found
// it) with Refresh disabled (this server does not fetch), the models without a price folded; the session row's link opens
// the session. Then the session menu's Usage dialog (per model, Esc closes it, the focus goes back to the ⋯ button), at
// 390 px the dialog fits, and "/spend" opens it. With the "spend" switch off, a reload still hides the menu's Usage entry
// and the launcher's (the switch is read when the stream opens), and switched back on (the module leaves it on, its
// default, as it found it) the entry shows again at once; meanwhile Settings > Spend's off banner link opens Settings >
// Extensions at the "spend" card (Stage 3.7w: openExtension). Refusals (prices_off on Refresh) are tested in tests/ui-spend.test.ts
// and the server's own tests, not from the page (a 4xx there is a console error).
// Stage 3.4i (token limits): in the Usage dialog a tiny session limit (Set) makes the header's #spend-chip show "over",
// the dialog offers Raise (prefilled) and No limit; "/spend 2m" and "/spend off" from the composer; in Settings > Spend
// the daily limit (Set, the chip's daily scope, No limit) and the cache-read setting (Don't count, Count); at 390 px
// the chip fits the header. A refused send (409) is not made from the page (tests/spend-limits.test.ts); the module
// leaves no limit and cache reads counted (the defaults) behind.
// Stage 3.5n: switched off, a reload on Settings > Extensions (where spend skips its own GET at the stream's open) takes
// the switch from that tab's list, so the session menu's Usage entry stays hidden after Settings closes. A step that
// turns the switch off puts it back in a finally that keeps the step's own failure the one reported, then checks it.
import { expect } from "bun:test";
import { freshSession, layers, leave, menuActs, setValue, submit, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

const visible = (id: string) => `(() => { const n = document.getElementById(${JSON.stringify(id)}); return !!n && !n.hidden && n.getClientRects().length > 0; })()`;
let sid = "";
/** POST /api/extensions for the "spend" switch (null: back to its default); the status. */
const setSpend = async (ctx: E2ECtx, on: boolean | null) =>
  (await fetch(`${ctx.fragSrv.base}/api/extensions`, { method: "POST", headers: { origin: ctx.fragSrv.base, "content-type": "application/json" }, body: JSON.stringify({ id: "spend", on }) })).status;
/** The open session's menu (opened from its row's ⋯, closed with Esc): its entries' acts. */
const spendMenu = async ({ page }: E2ECtx) => {
  await page.until(`!!document.querySelector('#sessions .s-row.active .s-more')`, "the open session's row");
  await page.eval(`document.querySelector('#sessions .s-row.active .s-more').click()`);
  await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the session menu");
  const acts = await page.eval<string[]>(menuActs("session-menu"));
  await page.key("Escape", "Escape", 27);
  await page.until(`document.getElementById("session-menu").hidden && ${layers(0)}`, "the menu closed");
  return acts;
};

export default [
  {
    name: "spend (Stage 3.4h): Settings > Spend — tokens first, \"—\" for an unknown price, ranges, groups, the price switch, a session link",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      sid = await freshSession(ctx);
      await submit(page, "spend e2e: count me");
      // the ledger books it (the stub's tokens; no price)
      let today: any = null;
      for (let end = Date.now() + 15_000; Date.now() < end;) {
        today = await (await fetch(`${ctx.fragSrv.base}/api/spend?days=1&by=session`)).json();
        if (today.rows?.some((r: any) => r.key === sid && r.tokens > 0)) break;
        await Bun.sleep(20);
      }
      expect(today.rows.find((r: any) => r.key === sid)?.tokens).toBeGreaterThan(0);
      // Settings > Spend: its tab (the gauge icon drawn), the total, the stub's row with "—"
      await page.eval(`document.getElementById("settings-btn").click()`);
      await page.until(`!document.getElementById("settings").hidden`, "settings open");
      expect(await page.eval(`(() => { const r = document.querySelector("#st-tab-spend svg").getBoundingClientRect(); return document.querySelector("#st-tab-spend svg use").getAttribute("href").endsWith("#i-gauge") && r.width > 0; })()`)).toBe(true);
      await page.eval(`document.getElementById("st-tab-spend").click()`);
      await page.until(`location.hash === "#settings/spend" && !document.getElementById("st-spend").hidden && !!document.querySelector("#ssp-body .ssp-big-n") && document.querySelector("#ssp-body .ssp-big-n").textContent !== "0" && !!document.querySelector('#ssp-body .ssp-row[data-key="piayn-stub/stub"]')`, "the tab, today's tokens, the stub's row");
      expect(await page.eval(`(() => { const c = document.querySelector('#ssp-body .ssp-row[data-key="piayn-stub/stub"] .ssp-cost'); return [c.textContent, c.dataset.kind, !!document.querySelector("#ssp-body .ssp-est")]; })()`)).toEqual(["—", "none", false]);
      // 7 days: a column per day; by session: the session's row links to it
      await page.eval(`document.querySelector('[data-ssp-key="days-7"]').click()`);
      await page.until(`document.querySelector('[data-ssp-key="days-7"]').getAttribute("aria-checked") === "true" && document.querySelectorAll("#ssp-body .ssp-days .ssp-day").length === 7`, "7 days, a column each");
      await page.eval(`document.querySelector('[data-ssp-key="by-session"]').click()`);
      await page.until(`!!document.querySelector('#ssp-body .ssp-row[data-key="${sid}"] a.ssp-name[href="#${sid}"]')`, "the session's row with its link");
      await page.eval(`document.querySelector('[data-ssp-key="by-project"]').click()`);
      await page.until(`document.querySelector('[data-ssp-key="by-project"]').getAttribute("aria-checked") === "true" && document.querySelectorAll("#ssp-body .ssp-row").length >= 1`, "by project");
      // the price list: Refresh disabled (this server does not fetch), the switch Off then On, the unmatched models
      expect(await page.eval(`document.querySelector('[data-ssp-key="refresh"]').disabled`)).toBe(true);
      await page.eval(`document.querySelector('[data-ssp-key="price-off"]').click()`);
      await page.until(`document.querySelector('[data-ssp-key="price-off"]').getAttribute("aria-checked") === "true" && document.getElementById("ssp-msg").textContent === PiaynI18n.t("spend.prices.savedOff")`, "prices off");
      await page.eval(`document.querySelector('[data-ssp-key="price-on"]').click()`);
      await page.until(`document.querySelector('[data-ssp-key="price-on"]').getAttribute("aria-checked") === "true" && document.getElementById("ssp-msg").textContent === PiaynI18n.t("spend.prices.savedOn")`, "prices on again");
      expect(((await (await fetch(`${ctx.fragSrv.base}/api/prices`)).json()) as any).status.on).toBe(true);
      await page.eval(`document.querySelector('#ssp-body .ssp-unmatched summary').click()`);
      await page.until(`document.querySelector("#ssp-body .ssp-unmatched").open && [...document.querySelectorAll("#ssp-body .ssp-ids li")].some((li) => li.textContent === "piayn-stub/stub")`, "the models without a price");
      // the session link: settings closes, the session shows
      await page.eval(`document.querySelector('[data-ssp-key="by-session"]').click()`);
      await page.until(`!!document.querySelector('#ssp-body a.ssp-name[href="#${sid}"]')`, "the session's link again");
      await page.eval(`document.querySelector('#ssp-body a.ssp-name[href="#${sid}"]').click()`);
      await page.until(`document.getElementById("settings").hidden && location.hash === "#${sid}"`, "the session open from its row");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "spend (Stage 3.4h): the session menu's Usage dialog, Esc and focus back, 390 px, /spend",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      if (!sid) sid = await freshSession(ctx);
      await page.until(`!!document.querySelector('#sessions .s-row.active .s-more')`, "the open session's row");
      await page.eval(`document.querySelector('#sessions .s-row.active .s-more').click()`);
      await page.until(`!document.getElementById("session-menu").hidden && !!document.querySelector('#session-menu [data-act="spend"]') && !document.querySelector('#session-menu [data-act="spend"]').hidden`, "the menu's Usage entry");
      await page.eval(`document.querySelector('#session-menu [data-act="spend"]').click()`);
      await page.until(`${visible("spend-dialog")} && ${layers(1)} && !!document.querySelector('#spd-body .ssp-row[data-key="piayn-stub/stub"]')`, "the dialog: the stub's row");
      expect(await page.eval(`[document.getElementById("app").inert, document.querySelector('#spd-body .ssp-row[data-key="piayn-stub/stub"] .ssp-cost').textContent, document.querySelector("#spd-body .ssp-big-n").textContent !== "0"]`)).toEqual([true, "—", true]);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("spend-dialog").hidden && ${layers(0)} && !document.getElementById("app").inert && document.activeElement === document.querySelector('#sessions .s-row.active .s-more')`, "closed by Esc, the focus on ⋯");
      // 390 px: "/spend" opens it and it fits; Close closes it
      await viewport(page, { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
      try {
        await submit(page, "/spend");
        await page.until(`${visible("spend-dialog")} && !!document.querySelector("#spd-body .ssp-row")`, "/spend: the dialog at 390 px");
        const r = await page.eval<number[]>(`(() => { const b = document.querySelector("#spend-dialog .spd-panel").getBoundingClientRect(); return [b.left, b.right, document.documentElement.scrollWidth]; })()`);
        expect([r[0]! >= 0, r[1]! <= 390, r[2]! <= 390]).toEqual([true, true, true]);
        // "All usage" goes to Settings > Spend
        await page.eval(`document.querySelector('#spd-body [data-ssp-key="dlg-tab"]').click()`);
        await page.until(`document.getElementById("spend-dialog").hidden && !document.getElementById("settings").hidden && location.hash === "#settings/spend"`, "All usage: the tab");
        const w = await page.eval<number>(`document.documentElement.scrollWidth`);
        expect(w).toBeLessThanOrEqual(390);
        await page.eval(`document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden`, "settings closed");
      } finally { await viewport(page, null); }
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "spend (Stage 3.4h): switched off, a reload keeps the menu's Usage entry and the launcher's hidden; on again, they show",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const usage = `__piayn.launcherItems().some((i) => i.label === PiaynI18n.t("spend.launcher"))`;
      expect(await setSpend(ctx, false)).toBe(200);
      let reset = 0;
      try {
        // a reload (the page loaded afresh): the stream's open reads the switch
        await freshSession(ctx);
        await page.until(`__piayn.spendOn === false`, "the switch read at the stream's open");
        expect((await spendMenu(ctx)).filter((a) => a.startsWith("spend"))).toEqual(["spend:hidden"]);
        expect(await page.eval<boolean>(usage)).toBe(false);
        // (Stage 3.7w) Settings > Spend's off banner: its link opens Settings > Extensions at the "spend" card, its switch focused
        await page.eval(`location.hash = "#settings/spend"`);
        await page.until(`!!document.querySelector('#ssp-body [data-ssp-key="ext"]')`, "Settings > Spend's off banner");
        await page.eval(`document.querySelector('#ssp-body [data-ssp-key="ext"]').click()`);
        await page.until(`location.hash === "#settings/extensions" && !!document.activeElement && !!document.activeElement.closest('#se-list [data-ext="spend"]')`, "the spend card's switch focused");
        await page.eval(`document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden && ${layers(0)}`, "settings closed");
      } finally { reset = await setSpend(ctx, null).catch(() => 0); } // (a failure above stays the one reported)
      expect(reset).toBe(200);
      // on again (the event): the entry and the launcher's line show at once
      await page.until(`__piayn.spendOn === true`, "the switch on again");
      expect((await spendMenu(ctx)).filter((a) => a.startsWith("spend"))).toEqual(["spend"]);
      expect(await page.eval<boolean>(usage)).toBe(true);
      const ext = ((await (await fetch(`${ctx.fragSrv.base}/api/extensions`)).json()) as any).extensions.find((e: any) => e.id === "spend");
      expect([ext.on, ext.set]).toEqual([true, false]);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "spend (Stage 3.5n): switched off, a reload on Settings > Extensions takes the switch from that tab's list; the menu's Usage entry stays hidden",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      expect(await setSpend(ctx, false)).toBe(200);
      let reset = 0;
      try {
        // a reload on Settings > Extensions: spend's own GET at the stream's open is skipped there; the tab's list is the source
        await page.eval(`location.hash = "#settings/extensions"`); // (only the hash: no load)
        await page.until(`!document.getElementById("settings").hidden`, "Settings > Extensions");
        await page.eval(`window.__e2eStale = true`);
        await leave(page);
        await page.until(`!window.__e2eStale && document.readyState === "complete" && !document.getElementById("settings").hidden && !!document.querySelector('#se-list [data-ext="spend"]')`, "Settings > Extensions loaded afresh, its list shown");
        await page.until(`__piayn.spendOn === false`, "the switch from the tab's list");
        await page.eval(`document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden && ${layers(0)}`, "settings closed");
        if (!(await page.eval<boolean>(`!!document.querySelector('#sessions .s-row.active')`))) {
          await page.until(`!!document.querySelector('#sessions .s-row[data-id="${sid}"] a')`, "the session's row");
          await page.eval(`document.querySelector('#sessions .s-row[data-id="${sid}"] a').click()`);
        }
        expect((await spendMenu(ctx)).filter((a) => a.startsWith("spend"))).toEqual(["spend:hidden"]);
      } finally { reset = await setSpend(ctx, null).catch(() => 0); }
      expect(reset).toBe(200);
      await page.until(`__piayn.spendOn === true`, "the switch on again (its default)");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "spend (Stage 3.4i): a session's token limit in the Usage dialog and the header chip; /spend 2m and off; the daily limit and cache reads in Settings > Spend",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const base = ctx.fragSrv.base;
      const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(body) });
      const lim = await freshSession(ctx);
      try {
        await submit(page, "spend e2e: limits");
        for (let end = Date.now() + 15_000; Date.now() < end;) {
          if (((await (await fetch(`${base}/api/sessions/${lim}/spend`)).json()) as any).used > 0) break;
          await Bun.sleep(20);
        }
        // (Stage 9.9a, D464) the chip is drawn but hidden in the top bar (the overview's cost row): its state, not its box
        const chip = `(() => { const b = document.getElementById("spend-chip"); return b && !b.hidden ? b.dataset.scope + ":" + b.dataset.level : ""; })()`;
        expect(await page.eval(chip)).toBe("");
        // the dialog: Set a tiny limit -> the chip is "over", the button is Raise with a value prefilled
        await submit(page, "/spend");
        await page.until(`${visible("spend-dialog")} && !!document.getElementById("spd-limit")`, "the dialog's limit field");
        await page.eval(setValue("#spd-limit", "1", { focus: true }));
        await page.eval(`document.querySelector('#spd-body [data-ssp-key="dlg-set"]').click()`);
        await page.until(`${chip} === "session:over" && document.querySelector('#spd-body [data-ssp-key="dlg-set"]').textContent === PiaynI18n.t("spend.limit.raise") && document.getElementById("spd-limit").value !== "" && !!document.querySelector('#spd-body [data-ssp-key="dlg-none"]')`, "over: the chip, Raise prefilled");
        expect(await page.eval(`document.querySelector("#spd-body .spd-lmsg").textContent`)).toBe(await page.eval(`PiaynI18n.t("spend.limit.saved", { limit: 1 })`));
        // Raise (the prefilled half again): under the limit again
        await page.eval(`document.querySelector('#spd-body [data-ssp-key="dlg-set"]').click()`);
        await page.until(`${chip} === "session:ok" && document.querySelector('#spd-body [data-ssp-key="dlg-set"]').textContent === PiaynI18n.t("spend.limit.set")`, "raised: the chip ok");
        // No limit: the chip goes
        await page.eval(`document.querySelector('#spd-body [data-ssp-key="dlg-none"]').click()`);
        await page.until(`${chip} === "" && !document.querySelector('#spd-body [data-ssp-key="dlg-none"]') && document.querySelector("#spd-body .spd-lmsg").textContent === PiaynI18n.t("spend.limit.removed")`, "no limit: no chip");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("spend-dialog").hidden && ${layers(0)}`, "the dialog closed");
        // "/spend 2m" and "/spend off"; the chip opens the dialog
        await submit(page, "/spend 2m");
        await page.until(`${chip} === "session:ok" && document.getElementById("notice").textContent === PiaynI18n.t("spend.limit.saved", { limit: 2000000 })`, "/spend 2m");
        // (Stage 9.9a) the overview's cost row: Limits opens the dialog; closed, the focus back on it
        await page.eval(`document.getElementById("meter").click()`);
        await page.until(`!!document.getElementById("ov-cost-limits")`, "the overview's cost row");
        await page.eval(`(() => { const b = document.getElementById("ov-cost-limits"); b.focus(); b.click(); })()`); // (a real click focuses it)
        await page.until(`${visible("spend-dialog")} && !!document.querySelector('#spd-body [data-ssp-key="dlg-none"]')`, "Limits opens the dialog");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("spend-dialog").hidden && document.activeElement === document.getElementById("ov-cost-limits")`, "closed, the focus on Limits");
        await page.eval(`document.getElementById("meter").click()`);
        await page.until(`!document.getElementById("ov")`, "the overview closed");
        // 390 px: nothing wider than the screen
        await viewport(page, { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
        try {
          await page.until(`innerWidth === 390 && document.documentElement.scrollWidth <= 390`, "390 px");
        } finally { await viewport(page, null); }
        await submit(page, "/spend off");
        await page.until(`${chip} === "" && document.getElementById("notice").textContent === PiaynI18n.t("spend.limit.removed")`, "/spend off");
        // Settings > Spend: the daily limit (Set: the chip's daily scope; No limit), cache reads (Don't count, Count)
        await page.eval(`document.getElementById("settings-btn").click()`);
        await page.until(`!document.getElementById("settings").hidden`, "settings open");
        await page.eval(`document.getElementById("st-tab-spend").click()`);
        await page.until(`!!document.getElementById("ssp-daily") && !!document.querySelector('#ssp-body [data-ssp-key="daily-set"]')`, "the daily limit field");
        await page.eval(setValue("#ssp-daily", "1", { focus: true }));
        await page.eval(`document.querySelector('#ssp-body [data-ssp-key="daily-set"]').click()`);
        await page.until(`document.querySelector("#ssp-body .ssp-limits .ssp-lline") && document.querySelector("#ssp-body .ssp-limits .ssp-lline").dataset.level === "over" && document.getElementById("ssp-msg").textContent === PiaynI18n.t("spend.daily.saved", { limit: 1 }) && document.activeElement === document.getElementById("ssp-daily")`, "the daily limit set, over");
        await page.eval(`document.querySelector('#ssp-body [data-ssp-key="cache-exclude"]').click()`);
        await page.until(`document.querySelector('#ssp-body [data-ssp-key="cache-exclude"]').getAttribute("aria-checked") === "true" && document.getElementById("ssp-msg").textContent === PiaynI18n.t("spend.cacheReads.saved")`, "cache reads not counted");
        await page.eval(`document.querySelector('#ssp-body [data-ssp-key="cache-count"]').click()`);
        await page.until(`document.querySelector('#ssp-body [data-ssp-key="cache-count"]').getAttribute("aria-checked") === "true"`, "cache reads counted");
        await page.eval(`document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden && ${chip} === "daily:over"`, "the chip: today's limit");
        await page.eval(`document.getElementById("settings-btn").click()`);
        await page.eval(`document.getElementById("st-tab-spend").click()`);
        await page.until(`!!document.querySelector('#ssp-body [data-ssp-key="daily-none"]')`, "No limit offered");
        await page.eval(`document.querySelector('#ssp-body [data-ssp-key="daily-none"]').click()`);
        await page.until(`!document.querySelector('#ssp-body [data-ssp-key="daily-none"]') && document.getElementById("ssp-msg").textContent === PiaynI18n.t("spend.daily.removed")`, "no daily limit");
        await page.eval(`document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden && ${chip} === ""`, "no chip");
        expect(page.errors).toEqual([]);
      } finally {
        // the defaults again, whatever happened above
        await post(`/api/sessions/${lim}/spend`, { limit: null });
        await post("/api/spend/settings", { daily: null, cacheReads: "count" });
      }
    },
  },
  {
    // (a subagent cannot be made from the page: the dialog's answer is rewritten in the page to say a session's limit
    // applies, the one of the session opened just before — the button and the dialog it opens are real)
    name: "spend (Stage 3.4i): a session under another's limit — its Usage dialog opens that session's (where the limit is raised)",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const parent = await freshSession(ctx);
      await page.eval(`document.getElementById("new").click()`);
      await page.until(`/^#\\d+$/.test(location.hash) && location.hash !== "#${parent}" && ${layers(0)}`, "a second session open");
      const child = await page.eval<string>(`location.hash.slice(1)`);
      await page.eval(`(() => {
        window.__e2eFetch = window.fetch;
        window.fetch = async (path, o) => {
          const r = await window.__e2eFetch(path, o);
          if (path !== "/api/sessions/${child}/spend" || (o && o.method && o.method !== "GET")) return r;
          const j = await r.json();
          j.limits = { session: { of: "${parent}", used: 5000, limit: 4000 } };
          return new Response(JSON.stringify(j), { status: r.status, headers: { "content-type": "application/json" } });
        };
      })()`);
      try {
        await submit(page, "/spend");
        await page.until(`${visible("spend-dialog")} && !!document.querySelector('#spd-body [data-ssp-key="dlg-parent"]')`, "the dialog: the other session's limit, its button");
        expect(await page.eval(`[...document.querySelectorAll("#spd-body .ssp-lline")].some((p) => p.textContent === PiaynI18n.t("spend.limit.parent", { used: "5k", limit: "4k" }))`)).toBe(true);
        await page.eval(`document.querySelector('#spd-body [data-ssp-key="dlg-parent"]').click()`);
        await page.until(`${visible("spend-dialog")} && __piayn.spDlg && __piayn.spDlg.sid === "${parent}" && !!__piayn.spDlg.view && !document.querySelector('#spd-body [data-ssp-key="dlg-parent"]') && !!document.getElementById("spd-limit") && ${layers(1)}`, "the other session's dialog in its place");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("spend-dialog").hidden && ${layers(0)} && location.hash === "#${child}"`, "closed, still in the session");
      } finally { await page.eval(`window.fetch = window.__e2eFetch || window.fetch`); }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
