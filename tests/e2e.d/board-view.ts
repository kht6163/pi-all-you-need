// Stage 10.0c (D470; design 9.8 F10·F11, mock d3): the board view. One session ends (a stub reply), another runs
// `sleep 30`. The sidebar's "List | Board" shows the board in the main place over the log (what is under it hidden):
// four columns with a hairline between them, the busy session's row in Running with its mini log (GET /api/running),
// the ended one in Done (or To review, were its folder's changes uncommitted); the sidebar is its filter (the list
// and the view radios hidden; a project narrows the board, the head names it). A row's title previews the session
// (data-peek, D320); the head's "Details" opens the Running now modal (kept, Q2) and Esc closes it; "List" brings the
// list back. The busy run is stopped at the end. (Stage 10.1r, review R100 fix 2) the right panel open (the overview),
// Board closes it: the board has the main place's whole width (it was 528 px at 1440 beside the 640 px Changes panel,
// its columns cut a word a letter), and its head's Details is what a point on it hits.
import { expect } from "bun:test";
import { freshSession, layers, postFromPage, tr, type E2EStep } from "../helpers/e2e.ts";

const BV = `document.getElementById("board-view")`;
const col = (c: string) => `document.querySelector('#board-view .bv-col[data-col="${c}"]')`;
const shown = (sel: string) => `(() => { const n = document.querySelector(${JSON.stringify(sel)}); return !!n && getComputedStyle(n).display !== "none" && getComputedStyle(n).visibility !== "hidden"; })()`;
let ended = "", busy = "";

export default [
  {
    name: "board-view (Stage 10.0c): List | Board, four columns, the busy row's mini log, the sidebar a filter, a title's preview, Details opens the modal, List brings the list back",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      ended = await freshSession(ctx);
      expect(await postFromPage(page, `/api/sessions/${ended}/messages`, { text: "hello board" })).toBe(202);
      await page.until(`!document.querySelector('#sessions .s-row[data-id="${ended}"][data-state="busy"]') && document.getElementById("col").textContent.includes("stub reply: hello board")`, "the first session answered", 15000);
      busy = await freshSession(ctx);
      expect(await postFromPage(page, `/api/sessions/${busy}/messages`, { text: `STUB_BASH:sleep 30.${process.pid}` })).toBe(202);
      await page.until(`document.querySelector('#sessions .s-row[data-id="${busy}"]')`, "the busy session listed");
      // the right panel open: the overview, from the bar's ⋯
      await page.eval(`document.getElementById("top-more").click()`);
      await page.until(`!document.getElementById("session-menu").hidden`, "the session menu");
      await page.eval(`document.getElementById("session-menu").querySelector('[data-act="overview"]').click()`);
      await page.until(`!!document.getElementById("ov") && !document.getElementById("aside").hidden`, "the overview open", 15000);
      // List chosen; Board shows the board, the sidebar its filter
      expect(await page.eval(`[document.getElementById("bv-list").getAttribute("aria-selected"), !!${BV}]`)).toEqual(["true", false]);
      await page.eval(`(() => { const b = document.getElementById("bv-board"); b.focus(); b.click(); })()`);
      await page.until(`${BV} && ${col("running")} && ${col("running")}.querySelector('.bv-li[data-id="${busy}"]') && document.getElementById("bv-filter")`, "the board with the busy row", 15000);
      // (R100 fix 2) the panel closed, the board as wide as the main place, Details not under anything, the focus kept
      await page.until(`document.getElementById("aside").hidden`, "the panel closed");
      expect(await page.eval(`(() => {
        const v = ${BV}.getBoundingClientRect(), m = document.querySelector(".main").getBoundingClientRect(), d = document.getElementById("bv-more").getBoundingClientRect();
        const hit = document.elementFromPoint(d.left + d.width / 2, d.top + d.height / 2);
        return [Math.abs(v.width - m.width) <= 1, !!hit && !!hit.closest("#bv-more"), document.activeElement && document.activeElement.id];
      })()`)).toEqual([true, true, "bv-board"]);
      const heads = await page.eval<string[]>(`[...document.querySelectorAll("#board-view .bv-h2")].map((h) => h.firstChild.textContent)`);
      expect(heads).toEqual([await tr(page, "board.col.needs"), await tr(page, "board.col.running"), await tr(page, "board.col.review"), await tr(page, "board.col.done")]);
      const look = await page.eval<any>(`(() => {
        const cs = [...document.querySelectorAll("#board-view .bv-col")].map((c) => getComputedStyle(c).boxShadow);
        return { line: cs.slice(0, 3).every((s) => s.includes("inset")), last: cs[3], list: ${shown("#sessions")}, radios: ${shown("#side-view")}, log: getComputedStyle(document.getElementById("log")).visibility, filter: ${shown("#bv-filter")}, ended: !!document.querySelector('#board-view :is([data-col="done"], [data-col="review"]) [data-id="${ended}"]') };
      })()`);
      expect(look).toEqual({ line: true, last: "none", list: false, radios: false, log: "hidden", filter: true, ended: true });
      // (Stage 10.1c, R100 small 10; mock d3) the sidebar's foot (settings) stays at its bottom with the list hidden
      expect(await page.eval(`Math.abs(document.querySelector(".side-foot").getBoundingClientRect().bottom - document.getElementById("sidebar").getBoundingClientRect().bottom) <= 2`)).toBe(true);
      // the busy row's mini log: what it does now, its message (GET /api/running while the board shows)
      await page.until(`${col("running")}.querySelectorAll(".bv-mini .bv-ml").length >= 1`, "the busy row's mini log", 15000);
      // a project narrows the board; the head names it
      const p = await page.eval<{ id: string; name: string }>(`(() => { const b = document.querySelector('#bv-filter .bv-f[data-project]:not([data-project=""])'); return { id: b.dataset.project, name: b.querySelector(".bv-ft").textContent }; })()`);
      await page.eval(`document.querySelector('#bv-filter .bv-f[data-project="${p.id}"]').click()`);
      await page.until(`document.querySelector("#board-view .bv-scope").textContent === ${JSON.stringify(p.name)} && document.querySelector('#bv-filter .bv-f[data-project="${p.id}"]').getAttribute("aria-pressed") === "true"`, "the project picked");
      await page.eval(`document.querySelector('#bv-filter .bv-f[data-project=""]').click()`);
      // a row's title previews the session (data-peek; not the open one's); Esc closes the preview, the board stays
      await page.eval(`document.querySelector('#board-view [data-id="${ended}"] a.bv-t').click()`);
      await page.until(`!document.getElementById("peek").hidden && ${layers(1)} && ${BV}`, "the title's preview over the board");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("peek").hidden && ${layers(0)} && ${BV}`, "the preview closed");
      // Details: the Running now modal (kept), Esc closes it
      expect(await page.eval(`document.getElementById("bv-more").textContent`)).toBe(await tr(page, "board.details"));
      await page.eval(`document.getElementById("bv-more").click()`);
      await page.until(`!document.getElementById("rn-board").hidden && ${layers(1)}`, "Details opened the modal");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("rn-board").hidden && ${layers(0)} && ${BV}`, "the modal closed, the board stays");
      // List: the list back, nothing under it hidden
      await page.eval(`document.getElementById("bv-list").click()`);
      await page.until(`!${BV} && !document.getElementById("bv-filter") && ${shown("#sessions")} && ${shown("#side-view")} && getComputedStyle(document.getElementById("log")).visibility === "visible"`, "the list back");
      expect(await postFromPage(page, `/api/sessions/${busy}/abort`, {})).toBe(200);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
