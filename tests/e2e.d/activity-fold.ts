// Stage 3.9z2 (D185; pi-pocket 0.26.0 #175): Settings > General > Thinking > Keep activity folded. The step renders
// made-up states in the page (render(), the app's own; nothing is sent or stored): a running tool group in the newest
// turn, a single running tool card, a thinking block that streams. Off (the default) they show open (a single tool card:
// folded with its preview, Stage 10.9x, D553 — tests/e2e.d/tool-peek.ts); the box on (by its
// label in Settings > General; on 390, 360 and 320 px phones it fits its card) folds what the log shows, and a run that goes
// on stays folded; a group opened by hand stays open as it grows; off again, the others open as before. The choice is
// kept in this browser (localStorage piayn.foldActivity).
import { expect } from "bun:test";
import { freshSession, viewport, type E2EStep } from "../helpers/e2e.ts";

/** A state: a finished first turn, then a run of `n` calls (the last running) and, when `think`, a live thinking alone. */
const STATE = (n: number, think = false) => `(() => {
  const calls = []; for (let i = 0; i < ${n}; i++) calls.push({ type: "tool", id: "f" + i, name: "bash", args: { command: "cat src/f" + i + ".ts" }, status: i === ${n} - 1 ? "running" : "done", output: "line " + i, entryId: 300 + i });
  const items = [{ type: "user", text: "first", entryId: 1 }, { type: "assistant", text: "done", entryId: 2 }, { type: "user", text: "second", entryId: 3 },
    ...calls, ...(${think} ? [{ type: "assistant", text: "so far", entryId: 400 }, { type: "thinking", text: "pondering", live: true, entryId: 401 }] : [])];
  __piayn.render({ ...__piayn.lastState, items, busy: true, live: null, e2eFold: true });
})()`;
/**
 * The log's activity: [group open?, single card, thinking open?] (null: not shown). The single card: "open", "peek"
 * (folded, its preview under the row: Stage 10.9x, D553) or "line" (folded to its one line).
 */
const READ = `(() => {
  const g = document.querySelector("#col > .tool-group"), c = document.querySelector("#col > details.tool"), th = document.querySelector("#col > details.reasoning");
  const card = c ? (c.open ? "open" : c.querySelector(":scope > summary > .tool-peek")?.getClientRects().length ? "peek" : "line") : null;
  return [g ? g.classList.contains("open") : null, card, th ? th.open : null];
})()`;
const BOX = `document.getElementById("sg-fold")`;

export default [
  {
    name: "activity fold (Stage 3.9z2): off by default; on, running tool calls and live thinking stay folded, a hand-opened group stays open; off again as before; on a phone",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current`, "the session's state");
      // (Stage 4.7v) only the step's made-up states are drawn from here on: under load a state of the session's own that
      // came late (the stream's next ones, or ones the device cache held back until its read: they reach render() by
      // another path than the stream's handler) drew the real, empty log over a STATE(...) — "a single card", "the group
      // and the thinking" timed out, or READ saw [null, false, null]'s card gone (4.7u: 14 of them under load). A
      // re-render of the made-up state (a language switch, the day timer) still draws; the next step loads the page afresh.
      await page.eval(`(() => { const real = __piayn.render; __piayn.render = function (state, cached) { if (state && state.e2eFold) return real(state, cached); window.__e2eFoldDropped = (window.__e2eFoldDropped || 0) + 1; }; })()`);
      // (Stage 9.1f, D442: Settings > General's pane is drawn when the tab first shows; its box is read there below)
      expect(await page.eval(`localStorage.getItem("piayn.foldActivity")`)).not.toBe("1");
      // off: a running group and live thinking show open, a single running card its preview
      await page.eval(STATE(3, true));
      await page.until(`!!document.querySelector("#col > .tool-group") && !!document.querySelector("#col > details.reasoning")`, "the group and the thinking");
      expect(await page.eval(READ)).toEqual([true, null, true]);
      await page.eval(STATE(1));
      await page.until(`!!document.querySelector("#col > details.tool")`, "a single card");
      expect(await page.eval(READ)).toEqual([null, "peek", null]);

      // on, by its label in Settings > General; on phones (390, 360, 320 px) the box fits its card
      try {
        await page.eval(`__piayn.openSettings("general")`);
        await page.until(`!document.getElementById("st-general").hidden && !!${BOX}`, "Settings > General");
        expect(await page.eval<boolean>(`${BOX}.checked`)).toBe(false);
        for (const width of [390, 360, 320]) {
          await viewport(page, { width, height: 740, deviceScaleFactor: 1, mobile: true });
          await page.until(`${BOX}.closest("label").getClientRects().length > 0 && document.documentElement.clientWidth === ${width}`, "the box in Settings > General");
          const fit = await page.eval<any>(`(() => { const l = ${BOX}.closest("label").getBoundingClientRect(), c = ${BOX}.closest(".st-card").getBoundingClientRect();
            return { inside: l.left >= c.left - 0.5 && l.right <= c.right + 0.5, page: document.documentElement.scrollWidth <= ${width}, tall: l.height >= 32,
              label: ${BOX}.closest("label").querySelector(".ui-check-label").textContent }; })()`);
          expect([width, fit]).toEqual([width, { inside: true, page: true, tall: true, label: await page.eval<string>(`PiaynI18n.t("settings.foldActivity")`) }]);
        }
        await page.eval(`${BOX}.closest("label").querySelector(".ui-check-label").click()`);
        await page.until(`${BOX}.checked && localStorage.getItem("piayn.foldActivity") === "1"`, "on and kept");
        await page.eval(`__piayn.closeSettings()`);
      } finally {
        await viewport(page, null);
      }
      // the single running card the log shows folds to its line at once; a new run's group and live thinking stay folded as they go on
      expect(await page.eval(READ)).toEqual([null, "line", null]);
      await page.eval(STATE(2, true));
      await page.until(`!!document.querySelector("#col > .tool-group")`, "the group");
      expect(await page.eval(READ)).toEqual([false, null, false]);
      await page.eval(STATE(3, true));
      expect(await page.eval(READ)).toEqual([false, null, false]);
      // opened by hand: it stays open as the run grows (the thinking, untouched, stays folded)
      await page.eval(`document.querySelector("#col > .tool-group > .tool-group-head").click()`);
      expect(await page.eval(READ)).toEqual([true, null, false]);
      await page.eval(STATE(4, true));
      expect(await page.eval(READ)).toEqual([true, null, false]);
      // off again: the thinking opens as before (the group keeps the reader's choice); a single running card its preview
      await page.eval(`${BOX}.click()`);
      await page.until(`!${BOX}.checked && localStorage.getItem("piayn.foldActivity") === "0"`, "off and kept");
      expect(await page.eval(READ)).toEqual([true, null, true]);
      await page.eval(STATE(1));
      await page.until(`!!document.querySelector("#col > details.tool")`, "a single card");
      expect(await page.eval(READ)).toEqual([null, "peek", null]);
      await page.eval(`localStorage.removeItem("piayn.foldActivity")`);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
