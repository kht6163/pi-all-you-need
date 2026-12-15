// Stage 3.9i (D171): what fills the context; since Stage 10.4k (D501) drawn in the session overview under its context
// row from the start (was a panel the overview's "Details" opened — shown, it took a grid row of .app and covered the
// overview): the total, the bar and its rows (a row opens to its parts), the biggest tool output (a click shows its card
// in the log; on a phone the overview closes first), the session's totals under the usage row, the row's Summarize opens
// the compaction dialog; the conversation column keeps its height; at 390 px no sideways scroll. Runs on the fragment
// server with the stub model.
// Stage 12.3h: "/compact" sent from the composer leaves the box (and its stored draft) once the compaction runs, while
// the server's answer is still on its way (it waits up to 2.5 s for the outcome: the text stayed until then, and a
// reload meanwhile brought it back as the draft); empty after the compaction ended and after a reload; at 390 px, picked
// from the / popup and sent with the button, too. The summary is held by the stub (a focus "STUB_HOLD:<flag>").
import { expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdRequests, type Page } from "../helpers/browser.ts";
import { freshSession, laterSession, layers, leave, setValue, submit, tr, viewport, type E2EStep } from "../helpers/e2e.ts";
import { gate } from "../helpers/gate.ts";

const CX = `document.getElementById("ov-cx")`;
const loaded = `!!document.querySelector("#ov-cx .cxp-rows")`;
/** The conversation column fills the window's height (no extra grid row) and the composer sits at its foot. */
const fullHeight = `(() => { const m = document.querySelector(".main").getBoundingClientRect(), f = document.getElementById("form").getBoundingClientRect();
  return Math.abs(m.height - innerHeight) <= 24 && f.bottom > innerHeight - 80; })()`;
const BOX = `document.getElementById("text").value`, IDLE = `!__piayn.sending && document.getElementById("stop").hidden`;
const draftOf = (sid: string) => `localStorage.getItem(${JSON.stringify(`piayn.draft.${sid}`)})`;
/** Enough said in session `sid` for a compaction to cut (the stub's big messages, then a short one). */
async function enough(page: Page): Promise<void> {
  for (const m of [`STUB_BIG:${"lorem ipsum ".repeat(8000)}`, `STUB_BIG:${"dolor sit amet ".repeat(7000)}`, "short one"]) {
    await submit(page, m);
    await page.until(IDLE, "its answer", 20000);
  }
}
/**
 * `send` sends a /compact whose summary waits for gate `name`, its answer held back from the page: the box and its draft
 * empty while the compaction runs and the answer is on its way; then the gate opens, the answer comes, the compaction
 * ends: still empty.
 */
async function compactHeld(page: Page, sid: string, tmp: string, name: string, send: (focus: string) => Promise<void>): Promise<void> {
  const g = gate(tmp, name), hold = await holdRequests(page, "*/compact", "Response");
  try {
    await send(g.hold);
    await hold.paused();
    await page.until(`${BOX} === "" && __piayn.sending && !document.getElementById("stop").hidden`, "the box empty while the compaction runs, its answer held");
    expect(await page.eval(draftOf(sid))).toBeNull();
  } finally { g.open(); await hold.release(); }
  const done = await tr(page, "ctx.compacted");
  await page.until(`${IDLE} && document.getElementById("notice").textContent === ${JSON.stringify(done)}`, "the compaction ended", 20000);
  expect(await page.eval(`[${BOX}, ${draftOf(sid)}]`)).toEqual(["", null]);
}

export default [
  {
    name: "context-panel (D501): the overview draws what fills the context; a row opens, a big output is shown in the log",
    timeout: 60000,
    async run(ctx) {
      await freshSession(ctx);
      const { page } = ctx;
      await submit(page, "STUB_BASH:seq 1 4000");
      await page.until(`!document.getElementById("meter").hidden && document.querySelector("#col .tool") && !document.querySelector("#col .tool .st.spin, #status-dot.dot-busy")`, "the bash call done, the meter shown", 30000);
      expect(await page.eval(fullHeight)).toBe(true);
      await page.eval(`document.getElementById("meter").click()`);
      await page.until(`${loaded} && document.getElementById("meter").getAttribute("aria-expanded") === "true"`, "the overview with the context's rows", 15000);
      // in the overview, right under the context row; no Details, no layer of its own; the column's height kept
      expect(await page.eval(`[!!document.querySelector("#ov-context + #ov-cx"), !document.getElementById("ov-context-more"), !document.getElementById("cxp"), ${fullHeight}]`)).toEqual([true, true, true, true]);
      expect(await page.eval(layers(0))).toBe(true);
      // (Stage 10.6l) the context row inside the panel: its buttons never past it; its value and the total one line each
      expect(await page.eval(`(() => { const a = document.getElementById("aside").getBoundingClientRect(), v = document.querySelector("#ov-context .ov-v"), b = document.querySelector("#ov-cx .cxp-total"); const lh = (n) => parseFloat(getComputedStyle(n).lineHeight) || 20; return [[...document.querySelectorAll("#ov-context .ov-a")].every((n) => n.getBoundingClientRect().right <= a.right + 0.5), v.getBoundingClientRect().height < 1.8 * lh(v), b.getBoundingClientRect().height < 1.8 * lh(b)]; })()`)).toEqual([true, true, true]);
      // the kinds there are (system prompt, tool definitions, messages, tool outputs), each a part of the bar
      const kinds = await page.eval<string[]>(`[...document.querySelectorAll("#ov-cx .cxp-rows > .cxp-row .cxp-sw")].map((n) => n.className.replace(/.*cxp-c-/, ""))`);
      expect(kinds).toEqual(expect.arrayContaining(["system", "tools", "messages", "results"]));
      expect(await page.eval<number>(`document.querySelectorAll("#ov-cx svg.cxp-bar rect:not(.cxp-mark)").length`)).toBe(kinds.length);
      expect(await page.eval<number>(`document.querySelectorAll("#ov-cx svg.cxp-bar .cxp-mark").length`)).toBe(2); // the two thresholds
      // a row opens to its parts (the tool outputs by tool: bash)
      await page.eval(`(() => { const b = document.querySelector('#ov-cx button.cxp-row[data-kind="results"]'); b.focus(); b.click(); })()`);
      await page.until(`document.querySelector('#ov-cx button.cxp-row[data-kind="results"][aria-expanded="true"] + .cxp-sub')`, "the tool outputs' parts");
      expect(await page.eval<string>(`document.querySelector("#ov-cx .cxp-sub .cxp-name").textContent`)).toContain("bash");
      expect(await page.eval(`document.activeElement === document.querySelector('#ov-cx button.cxp-row[data-kind="results"]')`)).toBe(true); // (the focus stays on it)
      // the session's totals: under the usage row
      expect(await page.eval<number>(`document.querySelectorAll("#ov-cost + #cxp-usage .cxp-grid > div").length`)).toBeGreaterThanOrEqual(4);
      // the overview has no sideways scroll
      expect(await page.eval(`(() => { const a = document.querySelector("#aside .aside-body") || document.getElementById("aside"); return a.scrollWidth <= a.clientWidth + 1; })()`)).toBe(true);
      // the biggest output: the bash call, labelled with its command; a click marks its card (the overview stays beside)
      expect(await page.eval<string>(`document.querySelector("#ov-cx .cxp-item .cxp-name").textContent`)).toBe("bash seq 1 4000");
      await page.eval(`document.querySelector("#ov-cx button.cxp-item").click()`);
      await page.until(`!!${CX} && document.querySelector("#log [data-cxp-hit]")`, "the card marked, the overview still open");
      expect(await page.eval(`document.querySelector("#log [data-cxp-hit]").__item.name`)).toBe("bash");
      // the row's Summarize: the compaction dialog
      await page.eval(`document.getElementById("ov-context-compact").click()`);
      await page.until(`!document.getElementById("ctx-dialog").hidden`, "the compaction dialog");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("ctx-dialog").hidden`, "the dialog closed");
    },
  },
  {
    name: "context-panel (D501): at 390 px the overview holds it with no sideways scroll; a big output closes the overview and shows its card",
    timeout: 30000,
    async run(ctx) {
      const { page } = ctx;
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 390 && document.getElementById("sidebar").inert`, "390 px, the phone layout");
        await page.until(`!document.getElementById("meter").hidden && document.getElementById("composer-meter")?.hidden === false`, "the meter and the composer row's gauge");
        // (Stage 12.4o) the composer row stays one line at 390 px with the gauge in it, between the chips and Send, none overlapping
        const row = await page.eval<{ oneLine: boolean; inside: boolean; overlap: boolean; wide: boolean; order: boolean }>(`(() => {
          const row = document.querySelector("#form .composer-row"), g = document.getElementById("composer-meter"), r = row.getBoundingClientRect(), gr = g.getBoundingClientRect();
          const kids = [...row.querySelectorAll(":scope > *, :scope > .host-part > *, :scope > .plan-chip-host > *")].filter((n) => n.getClientRects().length && n.getBoundingClientRect().width > 0 && !n.classList.contains("host-part") && !n.classList.contains("plan-chip-host") && !n.classList.contains("row-push"));
          const rs = kids.map((n) => n.getBoundingClientRect()), mid = gr.top + gr.height / 2;
          const send = document.getElementById("send").getBoundingClientRect();
          return { oneLine: rs.every((x) => x.top < mid && x.bottom > mid), inside: gr.left >= r.left && gr.right <= r.right && gr.width > 20,
            overlap: rs.some((x, i) => kids[i] !== g && !g.contains(kids[i]) && !kids[i].contains(g) && x.left < gr.right - 0.5 && x.right > gr.left + 0.5),
            wide: row.scrollWidth > row.clientWidth + 1, order: gr.right <= send.left };
        })()`);
        expect(row).toEqual({ oneLine: true, inside: true, overlap: false, wide: false, order: true });
        await page.eval(`(() => { if (!document.getElementById("ov")) document.getElementById("composer-meter").click(); })()`); // (open since the step before; the gauge opens what the meter opens)
        await page.until(loaded, "the overview with the context's rows");
        const m = await page.eval<{ left: number; right: number; wide: boolean }>(`(() => {
          const r = document.getElementById("ov-cx").getBoundingClientRect(), a = document.querySelector("#aside .aside-body") || document.getElementById("aside");
          return { left: Number(r.left >= 0), right: Number(r.right <= 390), wide: a.scrollWidth > a.clientWidth + 1 || document.documentElement.scrollWidth > 390 };
        })()`);
        expect(m).toEqual({ left: 1, right: 1, wide: false });
        await page.eval(`(() => { for (const n of document.querySelectorAll("#log [data-cxp-hit]")) delete n.dataset.cxpHit; document.querySelector("#ov-cx button.cxp-item").click(); })()`);
        await page.until(`!document.getElementById("ov") && document.getElementById("aside").hidden && document.querySelector("#log [data-cxp-hit]")`, "the overview closed, the card marked");
      } finally {
        await viewport(page, null);
      }
      await page.until(`innerWidth > 899 && !document.getElementById("sidebar").inert`, "the desktop width again");
    },
  },
  {
    name: "context-panel (Stage 12.3h): \"/compact\" from the composer leaves the box once the compaction runs, its answer still on its way; empty after it ended and after a reload; at 390 px from the popup and the button",
    timeout: 60000,
    async run(ctx) {
      const { page } = ctx;
      const tmp = mkdtempSync(join(tmpdir(), "piayn-e2e-compact-"));
      try {
        const sid = await laterSession(ctx);
        await enough(page);
        await compactHeld(page, sid, tmp, "compact-typed", (focus) => submit(page, `/compact ${focus}`));
        await leave(page);
        await page.until(`document.readyState === "complete" && !document.getElementById("app").hidden && location.hash === ${JSON.stringify(`#${sid}`)}`, "the session again after a reload");
        expect(await page.eval(`[${BOX}, ${draftOf(sid)}]`)).toEqual(["", null]);
        // a phone's width: "/comp" offers /compact, a tap on it puts "/compact " for its focus, the button sends it
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        try {
          await page.until(`innerWidth === 390`, "390 px");
          await enough(page);
          await compactHeld(page, sid, tmp, "compact-picked", async (focus) => {
            await page.eval(`(() => { const n = document.getElementById("text"); n.focus(); ${setValue("#text", "/comp")}; })()`);
            await page.until(`[...document.querySelectorAll("#cmd .cmd-opt .cmd-name")].some((n) => n.textContent === "/compact")`, "the popup offers /compact");
            await page.eval(`[...document.querySelectorAll("#cmd .cmd-opt")].find((n) => n.querySelector(".cmd-name").textContent === "/compact").click()`);
            await page.until(`${BOX} === "/compact "`, "/compact put for its focus");
            await page.eval(`(() => { ${setValue("#text", `/compact ${focus}`)}; document.getElementById("send").click(); })()`);
          });
        } finally { await viewport(page, null); }
      } finally { rmSync(tmp, { recursive: true, force: true }); }
    },
  },
] satisfies E2EStep[];
