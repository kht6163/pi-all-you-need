// Stage 4.5a (D208): the Running now board. One session gets a scheduled message (every 2 h, in New York's time zone),
// another runs `sleep 30`: the sidebar's button counts it; the launcher's entry opens the board over the app: the header
// counts the sessions at work (not the one with only a schedule), the busy row with its folder, the message it works
// on, Busy and Stop; the idle row with its schedule at its own clock and the zone's name; the timeline's lane with a
// repeat's pin and what goes out next. A pin lights its session's row; Stop takes the busy row off the board; Esc
// closes it (no layer left). The sidebar's button opens it again with the last board shown at once; a row's title opens
// that session (the board closes). At 390 px, opened from the drawer's button: one column filling the screen, nothing
// wider than it. The schedule is cancelled at the end.
import { expect } from "bun:test";
import { freshSession, laterSession, layers, newSession, postFromPage, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

const shown = `!document.getElementById("rn-board").hidden`;
const row = (id: string) => `document.querySelector('#rn-matrix .rn-row[data-sid="${id}"]')`;
const TEXT = "check the e2e build";
let idle = "", busy = "", sched = "";

export default [
  {
    name: "running-now (Stage 4.5a): the sidebar's count, the launcher opens it; the counts, the busy row, the idle row's schedule, the timeline; a pin, Stop, Esc; the button shows the last board at once; a title opens the session",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      idle = await freshSession(ctx);
      const r = await page.eval<{ status: number; id: string; next: number }>(`fetch("/api/sessions/${idle}/schedules", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ when: `every 2h ${TEXT}`, zone: "America/New_York" }))} }).then(async (r) => { const s = (await r.json()).schedule; return { status: r.status, id: s.id, next: s.next }; })`);
      expect(r.status).toBe(201);
      sched = r.id;
      busy = await newSession(ctx); // (Stage 11.7x) the same document: no load needed for the second session
      const msg = `STUB_BASH:sleep 30.${process.pid}`;
      expect(await postFromPage(page, `/api/sessions/${busy}/messages`, { text: msg })).toBe(202);
      // the sidebar's button counts the sessions at work
      await page.until(`!document.getElementById("rn-btn-count").hidden && Number(document.getElementById("rn-btn-count").textContent) >= 1`, "the sidebar's button counts the busy session", 15000);
      // the launcher's entry
      await page.eval(`document.getElementById("launch-btn").click()`);
      await page.until(`!document.getElementById("launcher").hidden && ${layers(1)}`, "the launcher");
      const label = await tr(page, "rn.menu");
      await page.eval(`[...document.querySelectorAll("#ln-list .ln-opt")].find((li) => li.querySelector(".ln-label").textContent === ${JSON.stringify(label)}).click()`);
      await page.until(`${shown} && document.getElementById("launcher").hidden && ${layers(1)} && document.getElementById("app").inert && ${row(busy)} && ${row(busy)}.querySelector(".rn-prompt-text") && ${row(idle)}`, "the board with both rows");
      // the header: the sessions at work only (the rows not idle)
      const work = await page.eval<number>(`document.querySelectorAll('#rn-matrix .rn-row:not([data-state="idle"])').length`);
      const head = (await tr(page, "rn.sub", { work, scheduled: 0 })).split(" · ")[0];
      expect(await page.eval<string>(`document.getElementById("rn-sub").textContent`)).toStartWith(head);
      // the busy row: its folder, the message it works on, Busy and Stop
      const b = await page.eval<any>(`(() => { const r = ${row(busy)}; return { state: r.dataset.state, folder: !!r.querySelector(".rn-folder").textContent, prompt: r.querySelector(".rn-prompt-text").textContent, pills: [...r.querySelectorAll(".rn-pill")].map((p) => p.dataset.kind), stop: !!r.querySelector(".rn-stop:not([disabled])"), href: r.querySelector(".rn-name").getAttribute("href") }; })()`);
      expect(b).toEqual({ state: "busy", folder: true, prompt: msg, pills: ["busy"], stop: true, href: `#${busy}` });
      // the idle row: its schedule at its own clock with the zone's name then (unless this browser is in New York), every 2 hours
      const zone = await page.eval<string>(`PiaynLib.runningZoneName("America/New_York", ${r.next}, Intl.DateTimeFormat().resolvedOptions().timeZone)`);
      const i = await page.eval<any>(`(() => { const r = ${row(idle)}; return { state: r.dataset.state, pills: [...r.querySelectorAll(".rn-pill")].map((p) => p.dataset.kind), when: r.querySelector(".rn-when").textContent, rep: r.querySelector(".rn-rep").textContent, text: r.querySelector(".rn-text").textContent, stop: !!r.querySelector(".rn-stop") }; })()`);
      expect({ ...i, when: zone ? i.when.endsWith(` ${zone}`) || i.when : true }).toEqual({ state: "idle", pills: ["idle"], when: true, rep: await tr(page, "sched.everyHours", { count: 2 }), text: TEXT, stop: false });
      // the timeline: the idle session's lane with repeat pins; what goes out next is a snippet of a schedule
      const lane = `document.querySelector('#rn-tl .rn-track[data-sid="${idle}"]')`;
      expect(await page.eval<any>(`[${lane}.querySelectorAll('.rn-pin[data-kind="repeat"]').length >= 10, ${lane}.querySelector(".rn-pin").getAttribute("aria-label").startsWith(${JSON.stringify(TEXT)}), !!document.querySelector("#rn-tl .rn-tl-text")]`)).toEqual([true, true, true]);
      // a pin lights its session's row
      await page.eval(`${lane}.querySelector(".rn-pin").click()`);
      await page.until(`${row(idle)}.dataset.lit === "1" && ${lane}.dataset.lit === "1"`, "the pin lit its row");
      // Stop: the busy row goes
      await page.eval(`${row(busy)}.querySelector(".rn-stop").click()`);
      await page.until(`${shown} && !${row(busy)} && ${row(idle)}`, "stopped: off the board", 15000);
      // Esc closes it, no layer left
      await page.eval(`document.querySelector("#rn-tl .rn-pin").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`!${shown} && ${layers(0)} && !document.getElementById("app").inert`, "Esc closed the board");
      // the sidebar's button: the last board at once (before the next answer), then the row's title opens the session
      expect(await page.eval<boolean>(`(() => { document.getElementById("rn-btn").click(); return ${shown} && !!${row(idle)}; })()`)).toBe(true);
      await page.until(`${layers(1)} && document.getElementById("rn-board").dataset.fresh === "1"`, "the board asked again");
      await page.eval(`${row(idle)}.querySelector(".rn-name").click()`);
      // (Stage 5.8u, D320) its preview over the board; its Go to session opens it (both close)
      await page.until(`!document.getElementById("peek").hidden && ${shown} && ${layers(2)}`, "the title: its preview over the board");
      await page.eval(`document.getElementById("peek-go").click()`);
      await page.until(`location.hash === "#${idle}" && !${shown} && ${layers(0)} && !document.getElementById("app").inert`, "the title opened the session");
    },
  },
  {
    name: "running-now (Stage 4.5a): at 390 px the drawer's button opens it, one column filling the screen; (Stage 11.1f) a touch screen's Stop as tall as Busy, its target 44 px; the schedule cancelled",
    timeout: 30000,
    async run(ctx) {
      const { page } = ctx;
      const busy2 = await laterSession(ctx);
      expect(await postFromPage(page, `/api/sessions/${busy2}/messages`, { text: `STUB_BASH:sleep 31.${process.pid}` })).toBe(202);
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`window.innerWidth === 390 && matchMedia("(pointer: coarse)").matches && document.getElementById("sidebar").inert`, "390 px with touch, the drawer closed");
        await page.eval(`document.getElementById("menu").click()`);
        await page.until(`document.body.classList.contains("drawer-open") && document.getElementById("rn-btn").getClientRects().length`, "the drawer with the button");
        await page.eval(`document.getElementById("rn-btn").click()`);
        await page.until(`${shown} && ${layers(1)} && !document.body.classList.contains("drawer-open") && ${row(idle)} && document.querySelector("#rn-tl .rn-pin")`, "the board at 390 px");
        const m = await page.eval<any>(`(() => {
          const p = document.querySelector("#rn-board .rn-panel").getBoundingClientRect();
          const wide = [...document.querySelectorAll("#rn-board .rn-panel *")].filter((n) => n.getClientRects().length && n.getBoundingClientRect().right > 391).map((n) => n.className);
          const cols = (sel) => getComputedStyle(document.querySelector(sel)).gridTemplateColumns.split(" ").length;
          return { panel: [Math.round(p.left), Math.round(p.width)], wide, row: cols("#rn-matrix .rn-row"), tl: cols("#rn-tl .rn-tl-grid") };
        })()`);
        expect(m).toEqual({ panel: [0, 390], wide: [], row: 1, tl: 1 });
        // (Stage 11.1f) touch: Stop looks like Busy beside it (the same height), its target 44 px tall — only up and down
        // (10 px past its edges is still Stop), not over Busy beside it nor the title above it
        await page.until(`${row(busy2)} && ${row(busy2)}.querySelector(".rn-stop:not([disabled])")`, "the busy row with Stop", 15000);
        const s = await page.eval<any>(`(() => {
          const r = ${row(busy2)}, st = r.querySelector(".rn-stop"), b = st.getBoundingClientRect(), p = r.querySelector('.rn-pill[data-kind="busy"]').getBoundingClientRect();
          const n = r.querySelector(".rn-name").getBoundingClientRect(), x = (b.left + b.right) / 2, y = (b.top + b.bottom) / 2;
          const on = (px, py, el) => { const e = document.elementFromPoint(px, py); return !!e && el.contains(e); };
          return { h: Math.round(b.height) === Math.round(p.height), hit: [on(x, b.top - 10, st), on(x, b.bottom + 10, st)], busy: on((p.left + p.right) / 2, (p.top + p.bottom) / 2, r.querySelector('.rn-pill[data-kind="busy"]')), name: on(n.left + 4, (n.top + n.bottom) / 2, r.querySelector(".rn-name")) };
        })()`);
        expect(s).toEqual({ h: true, hit: [true, true], busy: true, name: true });
        await page.eval(`${row(busy2)}.querySelector(".rn-stop").click()`);
        await page.until(`${shown} && !${row(busy2)}`, "stopped: off the board", 15000);
        await page.key("Escape", "Escape", 27);
        await page.until(`!${shown} && ${layers(0)}`, "Esc closed it");
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false }).catch(() => {});
        await viewport(page, null);
      }
      const del = await page.eval<number>(`fetch("/api/sessions/${idle}/schedules/${sched}", { method: "DELETE", headers: { "content-type": "application/json" } }).then((r) => r.status)`);
      expect(del).toBe(200);
    },
  },
] satisfies E2EStep[];
