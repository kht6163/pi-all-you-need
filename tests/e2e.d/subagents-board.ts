// Stage 3.8i (D152): the subagents board. The agent spawns two subagents (one runs `sleep 30`, one answers at once);
// the launcher's entry opens the board: the session's row with a working and a done square, the working one's sub-tile
// saying what it runs (bash sleep 30); the filter pills and the search dim the others; a click selects a square (its
// card: name, Open), the arrows move the selection and the focus; Stop on the card stops the working one (its square
// turns stopped); Esc closes the board (no layer left); Alt+B opens it again, the card's Open opens the selected
// subagent's session (the board closes), and so does Enter on a square. At 390 px it is one column filling the screen, nothing wider than it.
// Stage 5.6b (D291): it is Running now's second tab (#rn-board, data-tab subagents): the tabs, their counts, one layer.
import { expect } from "bun:test";
import { freshSession, layers, postFromPage, tr, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

const altB = async (ctx: E2ECtx) => {
  for (const type of ["keyDown", "keyUp"]) await ctx.page.send("Input.dispatchKeyEvent", { type, key: "b", code: "KeyB", modifiers: 1, windowsVirtualKeyCode: 66, nativeVirtualKeyCode: 66 });
};
const shown = `(!document.getElementById("rn-board").hidden && document.getElementById("rn-board").dataset.tab === "subagents")`;
const onTab = (tab: string) => `(!document.getElementById("rn-board").hidden && document.getElementById("rn-board").dataset.tab === "${tab}" && document.getElementById("rn-tab-${tab}").getAttribute("aria-selected") === "true" && !document.getElementById("${tab === "subagents" ? "sb-board" : "rn-pane-sessions"}").hidden && document.getElementById("${tab === "subagents" ? "rn-pane-sessions" : "sb-board"}").hidden)`;
const badge = `document.querySelector("#rn-tab-subagents .rn-tab-n")`;
const cell = (id: string) => `document.querySelector('#sb-main .sb-cell[data-id="${id}"]')`;
let parent = "", sleeper = "", done = "";

export default [
  {
    name: "subagents-board (Stage 3.8i): the launcher opens it; the row, its squares and sub-tile; filter, search, select, arrows, Stop; Esc; Alt+B and Enter open a subagent",
    async run(ctx) {
      const { page } = ctx;
      parent = await freshSession(ctx);
      const calls = [["subagent", { action: "spawn", name: "e2e-sb-sleep", message: "STUB_BASH:sleep 30" }], ["subagent", { action: "spawn", name: "e2e-sb-done", message: "hi" }]];
      const body = JSON.stringify({ text: `STUB_CALLS:${JSON.stringify(calls)}` });
      expect(await page.eval(`fetch("/api/sessions/${parent}/messages", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(body)} }).then((r) => r.status)`)).toBe(202);
      await page.until(`document.querySelector('#col .sa-card[data-name="e2e-sb-sleep"][data-status="working"]') && document.querySelector('#col .sa-card[data-name="e2e-sb-done"][data-status="idle"]')`, "the two spawn cards (one working, one idle)", 20000);
      sleeper = await page.eval<string>(`document.querySelector('#col .sa-card[data-name="e2e-sb-sleep"]').dataset.sid`);
      done = await page.eval<string>(`document.querySelector('#col .sa-card[data-name="e2e-sb-done"]').dataset.sid`);
      // the launcher's entry
      await page.eval(`document.getElementById("launch-btn").click()`);
      await page.until(`!document.getElementById("launcher").hidden && ${layers(1)}`, "the launcher");
      const label = await tr(page, "sb.menu");
      await page.eval(`[...document.querySelectorAll("#ln-list .ln-opt")].find((li) => li.querySelector(".ln-label").textContent === ${JSON.stringify(label)}).click()`);
      const row = `document.querySelector('#sb-main .sb-row[data-sid="${parent}"]')`;
      await page.until(`${shown} && document.getElementById("launcher").hidden && ${layers(1)} && ${row} && ${cell(sleeper)} && ${cell(done)}`, "the board with the session's row");
      // (Stage 3.8q) the done child's card turns idle from the parent's record a moment before its own run's busy flag
      // clears (agent.activity): a board fetched in between shows it working until the next refetch (the sessions event)
      await page.until(`${cell(done)}.dataset.state === "done"`, "the answered child done on the board");
      expect(await page.eval(`[${cell(sleeper)}.dataset.state, ${cell(done)}.dataset.state, [...${row}.querySelectorAll(".sb-cell")].map((c) => c.dataset.id)]`)).toEqual(["working", "done", [sleeper, done]]);
      // the working one's sub-tile: what it runs now (the board refetches while one works)
      const tile = `document.querySelector('#sb-main .sb-tile[data-id="${sleeper}"]')`;
      await page.until(`${tile} && ${tile}.querySelector(".sb-tile-now").textContent === "bash sleep 30"`, "the sub-tile says what it runs", 15000);
      // (Stage 4.9j) and when it last did something
      await page.until(`${tile}.querySelector(".sb-tile-meta") && ${tile}.querySelector(".sb-tile-meta").textContent.length > 0`, "the sub-tile's last activity", 15000);
      expect(await page.eval(`${row}.querySelectorAll(".sb-tile").length`)).toBe(1);
      // the filter pills: Working dims the done square; again: all
      await page.eval(`document.querySelector('#sb-summary .sb-filter[data-filter="working"]').click()`);
      await page.until(`document.querySelector('#sb-summary .sb-filter[data-filter="working"]').getAttribute("aria-pressed") === "true" && ${cell(done)}.dataset.dim === "1" && !${cell(sleeper)}.dataset.dim`, "filtered to the working ones");
      await page.eval(`document.querySelector('#sb-summary .sb-filter[data-filter="working"]').click()`);
      await page.until(`document.querySelector('#sb-summary .sb-filter[data-filter="all"]').getAttribute("aria-pressed") === "true" && !${cell(done)}.dataset.dim`, "all again");
      // the search: by what it was asked / does now
      const q = `document.querySelector('#sb-board [data-ui-key="sb-q"]')`;
      await page.eval(`(() => { const q = ${q}; q.value = "sleep"; q.dispatchEvent(new Event("input")); })()`);
      await page.until(`${cell(done)}.dataset.dim === "1" && !${cell(sleeper)}.dataset.dim`, "the search found the sleeping one");
      await page.eval(`(() => { const q = ${q}; q.focus(); })()`);
      await page.key("Escape", "Escape", 27); // (in the search with words: clears them, the board stays)
      await page.until(`${shown} && ${q}.value === "" && !${cell(done)}.dataset.dim`, "the search cleared by Esc");
      // a click selects (the card), the arrows move the selection with the focus
      await page.eval(`${cell(done)}.click()`);
      await page.until(`${cell(done)}.getAttribute("aria-pressed") === "true" && document.querySelector("#sb-detail .sb-detail-name").textContent === "e2e-sb-done" && document.querySelector("#sb-detail .sb-open").getAttribute("href") === "#${done}"`, "the done one selected");
      await page.eval(`${cell(done)}.focus()`);
      await page.key("ArrowLeft", "ArrowLeft", 37);
      await page.until(`${cell(sleeper)}.getAttribute("aria-pressed") === "true" && document.activeElement === ${cell(sleeper)} && document.querySelector("#sb-detail .sb-detail-name").textContent === "e2e-sb-sleep" && document.querySelector("#sb-detail .sb-now").textContent === "bash sleep 30"`, "ArrowLeft: the working one, focused, its card");
      // Stop on the card: it stops (its square, after the next fetch)
      await page.eval(`document.querySelector("#sb-detail .sb-stop").click()`);
      await page.until(`${cell(sleeper)} && ${cell(sleeper)}.dataset.state === "stopped" && !document.querySelector('#sb-main .sb-tile[data-id="${sleeper}"]')`, "stopped from the board", 20000);
      // Esc closes it, no layer left
      await page.eval(`${cell(done)}.focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`!${shown} && ${layers(0)} && !document.getElementById("app").inert`, "Esc closed the board");
      // Alt+B opens it; the card's Open opens the selected subagent's session (the board closes on the hashchange)
      await altB(ctx);
      await page.until(`${shown} && ${layers(1)} && ${cell(done)}`, "Alt+B opened it");
      await page.eval(`${cell(done)}.click()`);
      await page.until(`document.querySelector("#sb-detail .sb-detail-name").textContent === "e2e-sb-done"`, "the done one selected again");
      await page.eval(`document.querySelector("#sb-detail .sb-open").click()`);
      await page.until(`location.hash === "#${done}" && !${shown} && ${layers(0)} && !document.getElementById("app").inert`, "Open opened the subagent's session");
      await page.eval(`location.hash = "#${parent}"`);
      await page.until(`location.hash === "#${parent}" && document.querySelector("#col .sa-card")`, "back in the parent");
      // Enter on a square opens that subagent's session
      await altB(ctx);
      await page.until(`${shown} && ${layers(1)} && ${cell(done)}`, "Alt+B opened it again");
      await page.eval(`${cell(done)}.focus()`);
      await page.key("Enter", "Enter", 13, "\r");
      await page.until(`location.hash === "#${done}" && !${shown} && !document.getElementById("app").inert && !document.getElementById("sa-parent").hidden`, "Enter opened the subagent's session");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "subagents-board (Stage 3.8i): at 390 px one column filling the screen, the card a bar at the bottom; Alt+B closes it",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      try {
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`window.innerWidth === 390`, "390 px");
        await altB(ctx);
        await page.until(`${shown} && ${layers(1)} && ${cell(done)} && document.querySelector("#sb-detail .sb-detail-name")`, "the board at 390 px with a card");
        const m = await page.eval<any>(`(() => {
          const p = document.querySelector("#rn-board .rn-panel").getBoundingClientRect(), d = document.getElementById("sb-detail").getBoundingClientRect();
          const wide = [...document.querySelectorAll("#rn-board .rn-panel *")].filter((n) => n.getClientRects().length && n.getBoundingClientRect().right > 391).map((n) => n.className);
          return { panel: [Math.round(p.left), Math.round(p.width)], body: getComputedStyle(document.querySelector("#sb-board .sb-body")).flexDirection, detailBottom: Math.round(d.bottom) <= innerHeight, wide, close: !!document.querySelector("#sb-detail .sb-detail-close") };
        })()`);
        expect(m).toEqual({ panel: [0, 390], body: "column", detailBottom: true, wide: [], close: true });
        // the card's × closes it (nothing selected), Alt+B closes the board
        await page.eval(`document.querySelector("#sb-detail .sb-detail-close").click()`);
        await page.until(`document.getElementById("sb-detail").hidden && !document.querySelector('#sb-main .sb-cell[aria-pressed="true"]')`, "the card closed");
        await altB(ctx);
        await page.until(`!${shown} && ${layers(0)}`, "Alt+B closed it");
      } finally {
        await page.send("Emulation.clearDeviceMetricsOverride", {});
      }
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "subagents-board (Stage 4.9j): Settings > Extensions > Subagents' stalled time is a listbox; a pick saves it",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const trigger = `document.querySelector('#se-list [data-ext="subagents"] [data-ui-key="sb-stall"]')`;
      let reset = 0;
      try {
        await page.eval(`openSettings("extensions")`);
        await page.until(`!document.getElementById("settings").hidden && ${trigger} && !${trigger}.disabled`, "the subagents card's listbox, loaded");
        const halfHour = await tr(page, "ext.subagents.minutes", { count: 30 }), hour = await tr(page, "ext.subagents.hours", { count: 1 });
        expect(await page.eval(`${trigger}.querySelector(".smc-select-value").textContent`)).toBe(halfHour);
        await page.eval(`${trigger}.click()`);
        await page.until(`document.querySelector('#se-list .smc-listbox [role="option"][data-value="60"]')`, "the listbox open");
        expect(await page.eval(`[...document.querySelectorAll('#se-list .smc-listbox [role="option"]')].map((o) => o.dataset.value)`)).toEqual(["10", "15", "30", "60", "120", "240"]);
        await page.eval(`document.querySelector('#se-list .smc-listbox [role="option"][data-value="60"]').click()`);
        await page.until(`${trigger} && ${trigger}.querySelector(".smc-select-value").textContent === ${JSON.stringify(hour)} && !document.querySelector('#se-list .smc-listbox')`, "saved: one hour");
        expect(await page.eval(`fetch("/api/subagents/settings").then((r) => r.json())`)).toEqual({ stalledMinutes: 60 });
      } finally {
        reset = await page.eval<number>(`fetch("/api/subagents/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stalledMinutes: 30 }) }).then((r) => r.status)`).catch(() => 0);
        await page.eval(`document.getElementById("st-close").click()`).catch(() => {});
      }
      expect(reset).toBe(200);
      await page.until(`document.getElementById("settings").hidden && ${layers(0)}`, "settings closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "subagents-board (Stage 5.6b): Running now's second tab: the tabs and their counts, one layer, Alt+B between them, Back closes it, a Dismiss clears the count",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      // a subagent that fails: its parent's row names it (failedAgents), the subagents tab counts it
      const spawn = { action: "spawn", name: "e2e-sb-fail", message: "STUB_FAIL:400 the e2e stub refuses" };
      expect(await postFromPage(page, `/api/sessions/${parent}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify(spawn)}` })).toBe(202);
      await page.until(`(knownSessions().find((s) => s.id === "${parent}") || {}).failedAgents?.includes("e2e-sb-fail")`, "the parent's row names the failure", 20000);
      // the sidebar's button: the sessions tab, one layer; the subagents tab's count and its words
      await page.eval(`document.getElementById("rn-btn").click()`);
      await page.until(`${onTab("sessions")} && ${layers(1)} && !${badge}.hidden && Number(${badge}.textContent) >= 1`, "the sessions tab, the subagents tab's count");
      const n = await page.eval<number>(`Number(${badge}.textContent)`);
      expect(await page.eval<string>(`document.getElementById("rn-tab-subagents").getAttribute("aria-label")`)).toBe(`${await tr(page, "rn.tabSubagents")} · ${await tr(page, "rn.tabNeeds", { count: n })}`);
      const at = await page.eval<number>(`navigation.currentEntry.index`);
      // a click on the tab: the subagents board, the same layer, no history
      await page.eval(`document.getElementById("rn-tab-subagents").click()`);
      const failed = `document.querySelector('#sb-main .sb-cell[data-needs="1"][data-state="failed"]')`;
      await page.until(`${onTab("subagents")} && ${layers(1)} && ${failed}`, "the subagents tab with the failure");
      expect(await page.eval<number>(`navigation.currentEntry.index`)).toBe(at);
      // the arrows move between the tabs (the focus goes along); Alt+B on the sessions tab: the subagents tab
      await page.eval(`document.getElementById("rn-tab-subagents").focus()`);
      await page.key("ArrowLeft", "ArrowLeft", 37);
      await page.until(`${onTab("sessions")} && document.activeElement === document.getElementById("rn-tab-sessions")`, "ArrowLeft: the sessions tab");
      await altB(ctx);
      await page.until(`${onTab("subagents")} && ${layers(1)} && document.activeElement === document.getElementById("rn-tab-subagents")`, "Alt+B: the subagents tab");
      // Alt+B there closes it; the launcher's subagents board opens it on that tab; one Back closes it
      await altB(ctx);
      await page.until(`document.getElementById("rn-board").hidden && ${layers(0)} && !document.getElementById("app").inert`, "Alt+B closed it");
      await page.eval(`document.getElementById("launch-btn").click()`);
      await page.until(`!document.getElementById("launcher").hidden`, "the launcher");
      const label = await tr(page, "sb.menu");
      await page.eval(`[...document.querySelectorAll("#ln-list .ln-opt")].find((li) => li.querySelector(".ln-label").textContent === ${JSON.stringify(label)}).click()`);
      await page.until(`${onTab("subagents")} && ${layers(1)} && ${failed}`, "the launcher opened the subagents tab");
      await page.eval(`document.getElementById("rn-tab-sessions").click()`);
      await page.until(`${onTab("sessions")} && ${layers(1)}`, "the sessions tab");
      await page.eval(`history.back()`);
      await page.until(`document.getElementById("rn-board").hidden && ${layers(0)} && !document.getElementById("app").inert`, "one Back closed it");
      // (Stage 5.6a) a Dismiss on the board: the parent's row, and so the count, drop it at once
      await page.eval(`openBoard()`);
      await page.until(`${onTab("subagents")} && ${failed}`, "the board again");
      const fid = await page.eval<string>(`[...document.querySelectorAll('#sb-main .sb-cell[data-needs="1"]')].find((c) => c.title === "e2e-sb-fail").dataset.id`);
      await page.eval(`document.querySelector('#sb-main .sb-cell[data-id="${fid}"]').click()`);
      await page.until(`document.querySelector("#sb-detail .sb-detail-name")?.textContent === "e2e-sb-fail" && document.querySelector("#sb-detail .sb-dismiss")`, "the failure's card");
      await page.eval(`document.querySelector("#sb-detail .sb-dismiss").click()`);
      await page.until(`!document.querySelector('#sb-main .sb-cell[data-id="${fid}"][data-needs]') && !(knownSessions().find((s) => s.id === "${parent}") || {}).failedAgents?.includes("e2e-sb-fail") && (${badge}.hidden || Number(${badge}.textContent) === ${n - 1})`, "dismissed: the board, the row and the count", 15000);
      await page.eval(`document.getElementById("rn-close").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("rn-board").hidden && ${layers(0)}`, "Esc closed it");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
