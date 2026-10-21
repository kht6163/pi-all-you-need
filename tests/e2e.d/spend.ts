// Stage 3.4h: Spend's UI (public/app.d/spend.js) in Chrome, on the fragment server (prices off: the helpers' NO_PRICES,
// so the stub model has no price and the server does not fetch). A stub message is counted; Settings > Spend shows its
// tokens first, the model row's "—" (unknown price) and no estimate, the ranges (7 days: a column per day) and
// groupings (the session's row links to it), the price switch (Off, then On again: the module leaves it on as it found
// it) with Refresh disabled (this server does not fetch), the models without a price folded; the session row's link opens
// the session. Then the session menu's Usage dialog (per model, Esc closes it, the focus goes back to the ⋯ button), at
// 390 px the dialog fits, and "/spend" opens it. With the "spend" switch off, a reload still hides the menu's Usage entry
// and the launcher's (the switch is read when the stream opens), and switched back on (the module leaves it on, its
// default, as it found it) the entry shows again at once. Refusals (prices_off on Refresh) are tested in tests/ui-spend.test.ts
// and the server's own tests, not from the page (a 4xx there is a console error).
import { expect } from "bun:test";
import { freshSession, layers, menuActs, submit, type E2EStep } from "../helpers/e2e.ts";

const visible = (id: string) => `(() => { const n = document.getElementById(${JSON.stringify(id)}); return !!n && !n.hidden && n.getClientRects().length > 0; })()`;
let sid = "";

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
      expect(await page.eval(`(() => { const r = document.querySelector("#st-tab-spend svg").getBoundingClientRect(); return !!document.getElementById("i-gauge") && r.width > 0; })()`)).toBe(true);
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
      await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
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
      } finally { await page.send("Emulation.clearDeviceMetricsOverride", {}); }
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "spend (Stage 3.4h): switched off, a reload keeps the menu's Usage entry and the launcher's hidden; on again, they show",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const set = async (on: boolean | null) => {
        const r = await fetch(`${ctx.fragSrv.base}/api/extensions`, { method: "POST", headers: { origin: ctx.fragSrv.base, "content-type": "application/json" }, body: JSON.stringify({ id: "spend", on }) });
        expect(r.status).toBe(200);
      };
      const usage = `launcherItems().some((i) => i.label === PiaynI18n.t("spend.launcher"))`;
      const menu = async () => {
        await page.until(`!!document.querySelector('#sessions .s-row.active .s-more')`, "the open session's row");
        await page.eval(`document.querySelector('#sessions .s-row.active .s-more').click()`);
        await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)}`, "the session menu");
        const acts = await page.eval<string[]>(menuActs("session-menu"));
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("session-menu").hidden && ${layers(0)}`, "the menu closed");
        return acts;
      };
      await set(false);
      try {
        // a reload (the page loaded afresh): the stream's open reads the switch
        await freshSession(ctx);
        await page.until(`spendOn === false`, "the switch read at the stream's open");
        expect((await menu()).filter((a) => a.startsWith("spend"))).toEqual(["spend:hidden"]);
        expect(await page.eval<boolean>(usage)).toBe(false);
      } finally { await set(null); }
      // on again (the event): the entry and the launcher's line show at once
      await page.until(`spendOn === true`, "the switch on again");
      expect((await menu()).filter((a) => a.startsWith("spend"))).toEqual(["spend"]);
      expect(await page.eval<boolean>(usage)).toBe(true);
      const ext = ((await (await fetch(`${ctx.fragSrv.base}/api/extensions`)).json()) as any).extensions.find((e: any) => e.id === "spend");
      expect([ext.on, ext.set]).toEqual([true, false]);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
