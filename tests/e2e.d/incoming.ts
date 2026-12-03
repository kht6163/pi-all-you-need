// Stage 5.6l (D295; review R7 G7): a session's "Incoming automation" sheet (public/app.d/incoming.js) in a real page.
// A fresh session gets a schedule and a webhook, another session a webhook of its own (made over HTTP from the page);
// the row's ⋯ > Incoming automation… opens the sheet over the app (a layer, #app inert): the schedule's line, only this
// session's hook, PR watch as the switch has it; Tab stays in it. Open scheduled messages closes it and opens the
// schedules sheet (one layer), whose Esc gives the focus back to the row's ⋯; a schedule's line opens that sheet at its
// card; a hook's Show in settings lands on its card in Settings > Webhooks with its Edit button focused. At 390 px the
// sheet sits at the bottom, full width, nothing wider. Everything made is deleted at the end (also when a step fails).
// Stage 5.8c: the waits that made it fail under load. (1) After the width changes the step waits for what the app does
// on that resize (the drawer's media query makes the sidebar inert; coding rules §2, 4.8e), not innerWidth only:
// innerWidth is 390 at once, but headless Chrome can hold the page's next frame back (about 1 s after a tab's first
// phone emulation when the page drew nothing just before; up to 150 ms under load), and the resize and the media
// query change that frame brings close a session menu opened meanwhile (onViewportResize, setDrawer - as they should:
// a real size change). Each opening also waits two frames and sees the menu still open. (2) The sheet asks for the
// switches when it opens: PR watch and the webhooks group show them once that answer is in (held back on the first).
// Stage 5.9g (D325): until that answer PR watch is neither on nor off (its watches and a loading line; before, it was
// drawn as on and turned "off" a moment later when the switch is off): seen in the sheet's first frame at every
// opening (in the click's own task: no answer can be in yet) and, on the first, still so while the answer is held.
import { expect } from "bun:test";
import { holdRequests } from "../helpers/browser.ts";
import { freshSession, layers, tabStaysIn, type E2EStep } from "../helpers/e2e.ts";
import { poll } from "../helpers/poll.ts";

const shown = `!document.getElementById("inc-sheet").hidden`;
const key = (k: string) => `document.querySelector('#inc-body [data-inc-key="${k}"]')`;
const more = `document.querySelector('#sessions .s-row.active .s-more')`;
/** PR watch's group as drawn: its buttons' keys and whether its last line is the loading one. */
const prwShape = `(() => { const g = document.querySelector('#inc-body [data-inc="prw"]'); return g && { keys: [...g.querySelectorAll("[data-inc-key]")].map((n) => n.dataset.incKey), loading: g.lastElementChild.textContent === PiaynI18n.t("inc.loading") }; })()`;
const WAIT = { keys: [], loading: true };

export default [
  {
    name: "incoming (Stage 5.6l): the session menu's sheet lists its schedule, its own webhook, PR watch; its buttons go to the schedules sheet, a schedule's card, the webhook's card; 390 px",
    timeout: 45_000,
    async run(ctx) {
      const { page, fragSrv } = ctx;
      const sid = await freshSession(ctx);
      const post = (path: string, body: unknown) => page.eval<any>(`fetch(${JSON.stringify(path)}, { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))} }).then(async (r) => ({ status: r.status, body: await r.json() }))`);
      const del = (path: string) => fetch(`${fragSrv.base}${path}`, { method: "DELETE", headers: { origin: fragSrv.base, "content-type": "application/json" } }).then((r) => r.status);
      const pid = await page.eval<string>(`__piayn.sessionList.find((s) => s.id === ${JSON.stringify(sid)}).projectId`);
      let other = "";
      const hooks: string[] = [];
      try {
        const o = await post("/api/sessions", { projectId: pid });
        other = String(o.body.id);
        const s = await post(`/api/sessions/${sid}/schedules`, { when: "in 2h e2e incoming check", zone: "UTC" });
        expect(s.status).toBe(201);
        for (const [name, session] of [["e2e-in-mine", sid], ["e2e-in-other", other]]) {
          const h = await post("/api/webhooks", { name, session, kind: "generic", instructions: "", events: [] });
          expect([name, h.status]).toEqual([name, 201]);
          hooks.push(String(h.body.hook.id));
        }
        const switches = new Map(((await (await fetch(`${fragSrv.base}/api/extensions`)).json()) as { extensions: { id: string; on: boolean }[] }).extensions.map((e) => [e.id, e.on]));
        const open = async () => {
          await page.until(`!!${more}`, "the open session's row");
          await page.eval(`${more}.click()`);
          const menu = `!document.getElementById("session-menu").hidden && !!document.querySelector('#session-menu [data-act="incoming"]')`;
          await page.until(menu, "the session menu");
          // (an event the last width change left for the next frame would close it there, not under the click below)
          await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
          expect(["the menu after two frames", await page.eval<boolean>(menu)]).toEqual(["the menu after two frames", true]);
          // (the sheet's first frame: the click's own task, before any answer of its GETs can be taken)
          const first = await page.eval<unknown>(`(() => { document.querySelector('#session-menu [data-act="incoming"]').click(); return ${prwShape}; })()`);
          expect(["PR watch in the sheet's first frame", first]).toEqual(["PR watch in the sheet's first frame", WAIT]);
          await page.until(`${shown} && ${layers(1)} && document.getElementById("app").inert && !!${key("sched:1")} && !!document.querySelector('#inc-body [data-inc="hooks"] .inc-hook')`, "the sheet with its groups");
        };
        await page.until(`!__piayn.extSwitchesLoad`, "no GET of the switches under way");
        const held = await holdRequests(page, "*/api/extensions*");
        try {
          // (one that began before the hold took hold ends: the sheet's own GET is then a held one, or joins one)
          await poll("the switches' GET held or none under way", async () => held.ids.length > 0 || (await page.eval<boolean>(`!__piayn.extSwitchesLoad`)));
          await open();
          await held.paused();
          expect(["PR watch while the switches are held back", await page.eval<unknown>(prwShape)]).toEqual(["PR watch while the switches are held back", WAIT]);
        } finally { await held.release(); }
        await page.until(`!!${key(switches.get("pr-watch") === false ? "prw-ext" : "prw-open")} && !!${key("hooks-ext")} === ${switches.get("webhooks") === false}`, "PR watch and the webhooks as their switches are");
        // what it lists: the schedule (its text, the time), this session's hook only, PR watch as its switch is
        expect(await page.eval(`[${key("sched:1")}.querySelector(".inc-text").textContent, ${key("sched:1")}.querySelector(".inc-when").textContent.length > 0,
          [...document.querySelectorAll('#inc-body .inc-hook .inc-name')].map((n) => n.textContent), !!${key("prw-ext")}, !!${key("prw-open")}, !!${key("hooks-ext")}]`))
          .toEqual(["e2e incoming check", true, ["e2e-in-mine"], switches.get("pr-watch") === false, switches.get("pr-watch") === true, switches.get("webhooks") === false]);
        await tabStaysIn(page, "#inc-sheet .inc-pnl");
        // Open scheduled messages: this sheet closes, the schedules sheet opens (one layer); its Esc: the focus on the row's ⋯
        await page.eval(`${key("sched-open")}.click()`);
        await page.until(`!${shown} && !document.getElementById("sched-sheet").hidden && ${layers(1)} && document.activeElement === document.getElementById("sch-quick-text")`, "the schedules sheet instead");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("sched-sheet").hidden && ${layers(0)} && !document.getElementById("app").inert && document.activeElement === ${more}`, "closed, the focus back on the row's ⋯");
        // a schedule's line: the schedules sheet at its card
        await open();
        await page.eval(`${key("sched:1")}.click()`);
        await page.until(`!${shown} && !document.getElementById("sched-sheet").hidden && ${layers(1)} && document.activeElement === document.querySelector('#sch-list [data-sch-edit="1"]')`, "the schedule's card focused");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("sched-sheet").hidden && ${layers(0)}`, "closed");
        // the hook's Show in settings: its card in Settings > Webhooks, its Edit button focused
        await open();
        await page.eval(`${key(`hook:${hooks[0]}`)}.click()`);
        await page.until(`!${shown} && location.hash === "#settings/webhooks" && !!document.activeElement && !!document.activeElement.closest('#swh-list [data-hook="${hooks[0]}"]') && document.activeElement.dataset.whAct === "edit"`, "the hook's card, Edit focused");
        await page.eval(`document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden && ${layers(0)}`, "settings closed");
        // a phone: at the bottom, full width, nothing wider than the screen; Esc closes it
        try {
          await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
          await page.until(`innerWidth === 390 && document.getElementById("sidebar").inert && !document.body.classList.contains("drawer-open")`, "390 px, the drawer closed");
          await open();
          const m = await page.eval(`(() => {
            const p = document.querySelector("#inc-sheet .inc-pnl").getBoundingClientRect();
            const wide = [...document.querySelectorAll("#inc-sheet .inc-pnl *")].filter((n) => n.getClientRects().length && n.getBoundingClientRect().right > 391).map((n) => n.className || n.tagName);
            return { panel: [Math.round(p.left), Math.round(p.width), Math.round(p.bottom) >= innerHeight - 1], wide, scroll: document.querySelector("#inc-sheet .inc-pnl").scrollWidth <= 390 };
          })()`);
          expect(m).toEqual({ panel: [0, 390, true], wide: [], scroll: true });
          await page.key("Escape", "Escape", 27);
          await page.until(`!${shown} && ${layers(0)}`, "closed");
        } finally {
          await page.send("Emulation.clearDeviceMetricsOverride", {});
        }
        await page.until(`innerWidth > 899 && !document.getElementById("sidebar").inert`, "the desktop width again");
        expect(page.errors).toEqual([]);
      } finally {
        for (const id of hooks) expect([id, await del(`/api/webhooks/${id}`)]).toEqual([id, 200]);
        await del(`/api/sessions/${sid}/schedules/1`);
        if (other) await fetch(`${fragSrv.base}/api/sessions/${other}/delete`, { method: "POST", headers: { origin: fragSrv.base, "content-type": "application/json" }, body: "{}" });
      }
    },
  },
] satisfies E2EStep[];
