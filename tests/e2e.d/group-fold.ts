// Stage 3.8d (D147): a long tool-call group draws its newest 24 steps. The step renders made-up states in the page
// (render(), the app's own: the stub model makes no long runs; nothing is sent or stored): a finished group of 30 calls
// (folded, an earlier turn) and a running one of 30 after the last message. The running one draws 24 steps under "Show
// 12 earlier steps"; the folded one draws 24 too and shows no button. With the log scrolled up (scroll anchoring off, as
// on iOS Safari) one more call moves the drawn part on (13 earlier, the newest call last, the kept cards the same nodes)
// and a card in view stays where it was. The button shows the group whole (focus on its first step) and it stays whole
// as the run grows; Find's lookup of an entry the folded group leaves out (findNode) shows that group whole first.
import { expect } from "bun:test";
import { freshSession, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

/** A state: run A (30 calls, a thinking before every fifth, done), a message, run B (`b` calls, the last running). */
const STATE = (b: number) => `(() => {
  const run = (p, n, eid, live) => { const out = []; for (let i = 0; i < n; i++) {
    if (i % 5 === 4) out.push({ type: "thinking", text: p + " thinks " + i, entryId: eid + i });
    out.push({ type: "tool", id: p + i, name: "read", args: { path: p + "/f" + i + ".ts" }, status: live && i === n - 1 ? "running" : "done", output: "line " + i, entryId: eid + i });
  } return out; };
  const items = [{ type: "user", text: "first", entryId: 1 }, ...run("a", 30, 100, false), { type: "assistant", text: "done", entryId: 200 },
    { type: "user", text: "second", entryId: 201 }, ...run("b", ${b}, 300, true)];
  __piayn.render({ ...__piayn.lastState, items, busy: false, live: null });
})()`;
const GROUPS = `[...document.querySelectorAll("#col > .tool-group")]`;
const READ = `${GROUPS}.map((g) => ({ open: g.classList.contains("open"), steps: g.lastChild.children.length, last: g.lastChild.lastElementChild.dataset.key,
  button: g.querySelector(":scope > .tool-group-earlier").hidden ? null : g.querySelector(":scope > .tool-group-earlier").textContent,
  shown: g.querySelector(":scope > .tool-group-earlier").getClientRects().length > 0 }))`;

export default [
  {
    name: "group fold (Stage 3.8d): 24 newest steps and \"Show N earlier\", following the run in place, the button and Find show it whole",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current`, "the session's state");
      await page.eval(STATE(30));
      await page.until(`${GROUPS}.length === 2`, "two groups");
      // (Stage 5.7q) a log item drawn for the first time is laid out at the next frame (content-visibility: until then the
      // new group counts as 120px and its cards have no place): what is read from here is what a person sees
      await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`);
      let r = await page.eval<any[]>(READ);
      expect(r[0]).toEqual({ open: false, steps: 24, last: "t:a29", button: await tr(page, "toolGroup.earlier", { count: 12 }), shown: false });
      expect(r[1]).toEqual({ open: true, steps: 24, last: "t:b29", button: await tr(page, "toolGroup.earlier", { count: 12 }), shown: true });

      // scrolled up, no scroll anchoring: one more call drops the oldest drawn step, the card in view does not move
      // (Stage 9.9d: a step is a 26 px Trace row, not a 38 px card: a lower window, so the steps after t:b14 pass the end)
      await viewport(page, { width: 1024, height: 480, deviceScaleFactor: 1, mobile: false });
      try {
      await page.eval(`(() => { const log = document.getElementById("log"); log.style.overflowAnchor = "none";
        const c = document.querySelector('#col [data-key="t:b14"]'); c.__mark = 1;
        log.dispatchEvent(new WheelEvent("wheel")); // (a reader's scroll: a wheel first, Stage 12.1u)
        log.scrollTop = log.scrollTop + c.getBoundingClientRect().top - log.getBoundingClientRect().top - 40;
        log.dispatchEvent(new Event("scroll")); })()`);
      expect(await page.eval<boolean>(`__piayn.stick`)).toBe(false);
      const before = await page.eval<number>(`document.querySelector('#col [data-key="t:b14"]').getBoundingClientRect().top`);
      await page.eval(STATE(31));
      r = await page.eval<any[]>(READ);
      expect(r[1]).toMatchObject({ steps: 24, last: "t:b30", button: await tr(page, "toolGroup.earlier", { count: 13 }) });
      const after = await page.eval<any>(`(() => { const c = document.querySelector('#col [data-key="t:b14"]'); return { top: c.getBoundingClientRect().top, same: c.__mark === 1 }; })()`);
      expect(after.same).toBe(true);
      expect(Math.abs(after.top - before)).toBeLessThan(1.5);

      // the button: whole, the same nodes kept, focus on the first step; it stays whole as the run grows
      await page.eval(`document.querySelectorAll("#col > .tool-group")[1].querySelector(".tool-group-earlier").click()`);
      r = await page.eval<any[]>(READ);
      expect(r[1]).toMatchObject({ steps: 37, last: "t:b30", button: null });
      expect(await page.eval<any>(`(() => { const g = document.querySelectorAll("#col > .tool-group")[1]; return [document.activeElement === g.lastChild.firstElementChild.querySelector("summary"), g.querySelector('[data-key="t:b14"]').__mark]; })()`)).toEqual([true, 1]);
      await page.eval(STATE(32));
      expect((await page.eval<any[]>(READ))[1]).toMatchObject({ steps: 38, last: "t:b31", button: null });

      // Find's lookup of a call the folded group leaves out: that group shows whole and the card is found
      const found = await page.eval<any>(`(() => { const n = __piayn.findNode({ entryId: 101, type: "tool", n: 0 }); return n ? n.dataset.key : null; })()`);
      expect(found).toBe("t:a1");
      expect((await page.eval<any[]>(READ))[0]).toMatchObject({ steps: 36, button: null });
      } finally { await viewport(page, null); }
      await page.eval(`document.getElementById("log").style.overflowAnchor = ""`);
    },
  },
  {
    // (Stage 12.9m, D665) a group's line in words, no step count; a long mix of tools ends in "…" on a phone, its
    // failed badge and running icon still in the row
    name: "group line (Stage 12.9m): many tools' words fit a phone's row, the badge and the running icon kept",
    timeout: 20_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`!!__piayn.lastState && !!__piayn.current`, "the session's state");
      await viewport(page, { width: 390, height: 800, deviceScaleFactor: 2, mobile: true });
      try {
        await page.eval(`(() => { const names = ["bash", "todo", "team", "subagent", "lsp_rename", "session_history", "web_search", "tool_search", "mcp__x__a_very_long_tool_name"];
          const items = [{ type: "user", text: "go", entryId: 1 }, ...names.map((name, i) => ({ type: "tool", id: "m" + i, name, args: {}, status: i === 0 ? "error" : i === names.length - 1 ? "running" : "done", output: "", entryId: 10 + i }))];
          __piayn.render({ ...__piayn.lastState, items, busy: false, live: null }); })()`);
        await page.until(`!!document.querySelector("#col > .tool-group .tool-group-head .st")`, "the group with its running icon");
        const r = await page.eval<any>(`(() => { const h = document.querySelector("#col > .tool-group .tool-group-head"), x = h.querySelector(".tool-group-text"), col = document.getElementById("col").getBoundingClientRect();
          const inside = (n) => { const b = n.getBoundingClientRect(); return b.width > 0 && b.right <= col.right + 0.5 && b.left >= col.left - 0.5; };
          return { text: x.textContent, cut: x.scrollWidth > x.clientWidth, head: inside(h) && h.scrollWidth <= h.clientWidth, badge: inside(h.querySelector(".badge.st-fail")), icon: inside(h.querySelector(".st")), tm: !!h.querySelector(".tm"), page: document.documentElement.scrollWidth <= innerWidth }; })()`);
        expect(r).toEqual({ text: await page.eval<string>(`PiaynI18n.t("toolGroup.w.bash") + " 1 · " + PiaynI18n.t("toolGroup.w.todo") + " 1 · " + PiaynI18n.t("toolGroup.w.team") + " 1 · " + PiaynI18n.t("toolGroup.w.subagent") + " 1 · " + PiaynI18n.t("toolGroup.w.lsp_rename") + " 1 · " + PiaynI18n.t("toolGroup.w.session_history") + " 1 · " + PiaynI18n.t("toolGroup.w.web_search") + " 1 · " + PiaynI18n.t("toolGroup.w.tool_search") + " 1 · mcp__x__a_very_long_tool_name 1"`),
          cut: true, head: true, badge: true, icon: true, tm: false, page: true });
      } finally { await viewport(page, null); }
    },
  },
] satisfies E2EStep[];
