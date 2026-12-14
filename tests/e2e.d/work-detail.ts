// Stage 12.2f (D621·D622): a Work map card's detail in Chrome. A session's plan (t1 mine at work, t2 handed to the
// subagent "worker", which ran a bash call): the map opens by itself; t2's click shows its detail in the graph's place
// (the route's answer: its call in the timeline; nothing wider than the pane); its View session previews the subagent
// over it (Esc closes the preview only); Esc shows the graph with the focus on t2; Enter shows it again and ← Work map
// the graph; at 390 px the detail is one history step more (Back: the graph, the map screen stays). No console error
// (runStep's check).
import { expect } from "bun:test";
import { freshSession, layers, submit, viewport, type E2EStep } from "../helpers/e2e.ts";

const MAP = `document.getElementById("amap-map")`;
const SHOWN = `${MAP} && !${MAP}.hidden`;
const CARD = (k: string) => `[...document.querySelectorAll("#amap-map [data-f]")].find((n) => n.dataset.f === ${JSON.stringify(k)})`;
const DETAIL = (k: string) => `document.querySelector('#amap-map .amap-d[data-detail="${k}"]')`;
const tool = (name: string, args: unknown) => `STUB_TOOL:${name} ${JSON.stringify(args)}`;

export default [
  {
    name: "work-detail (Stage 12.2f, D621): a card's detail in the pane — its calls, View session, Esc, Enter, ← Work map; a phone's Back",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await submit(page, tool("subagent", { action: "spawn", name: "worker", message: `STUB_CALLS:${JSON.stringify([["bash", { command: "echo detail-e2e" }]])}` }));
      await page.until(`!__piayn.busy && !__piayn.sending`, "the subagent spawned");
      await submit(page, tool("todo", { set: [{ id: "t1", title: "look around", state: "doing" }, { id: "t2", title: "run the check", state: "doing", after: ["t1"], by: { subagent: "worker" } }] }));
      await page.until(`!__piayn.busy && !__piayn.sending`, "the plan set");
      try {
        await page.until(`${SHOWN} && ${CARD("todo/t2")}`, "the map opened by itself, t2's card");
        // t2's click: its detail in the graph's place, its call from the route
        await page.eval(`${CARD("todo/t2")}.click()`);
        await page.until(`${DETAIL("todo/t2")} && [...document.querySelectorAll('#amap-map [data-part="timeline"] .amap-d-arg')].some((n) => n.textContent.includes("echo detail-e2e"))`, "t2's detail with its bash call");
        expect(await page.eval<unknown[]>(`[document.querySelector("#amap-map .amap-d-h").textContent, document.activeElement === document.querySelector("#amap-map .amap-d-h"), document.querySelectorAll("#amap-map [data-f]").length, ${layers(0)}]`))
          .toEqual(["run the check", true, 0, true]);
        expect(await page.eval<boolean>(`(() => { const b = document.querySelector("#amap-map .amap-d-body"); return b.scrollWidth <= b.clientWidth + 1 && [...b.querySelectorAll("*")].every((n) => n.getBoundingClientRect().right <= ${MAP}.getBoundingClientRect().right + 1); })()`)).toBe(true);
        // View session: the preview over it; Esc closes the preview, the detail stays
        await page.eval(`document.querySelector("#amap-map .amap-d-peek").click()`);
        await page.until(`!document.getElementById("peek").hidden && ${layers(1)}`, "the preview over the detail");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("peek").hidden && ${DETAIL("todo/t2")} && ${layers(0)}`, "the detail again");
        // Esc: the graph, the focus on t2's card
        await page.eval(`document.querySelector("#amap-map .amap-d-h").focus()`);
        await page.key("Escape", "Escape", 27);
        await page.until(`${SHOWN} && !${DETAIL("todo/t2")} && document.activeElement?.dataset?.f === "todo/t2"`, "the graph, the focus on t2");
        // Enter on it: the detail; ← Work map: the graph
        await page.key("Enter", "Enter", 13);
        await page.until(`${DETAIL("todo/t2")}`, "t2's detail by Enter");
        await page.eval(`document.querySelector("#amap-map .amap-d-back").click()`);
        await page.until(`${SHOWN} && !${DETAIL("todo/t2")} && document.activeElement?.dataset?.f === "todo/t2"`, "the graph by ← Work map");
        // a phone: the map screen, the detail one history step more; Back shows the graph
        await viewport(page, { width: 390, height: 800, deviceScaleFactor: 1, mobile: true }, { until: `${SHOWN} && ${MAP}.getBoundingClientRect().width <= 390 && ${layers(1)}`, what: "the map screen on the phone" });
        await page.eval(`${CARD("todo/t2")}.click()`);
        await page.until(`${DETAIL("todo/t2")} && ${layers(2)}`, "the phone's detail, one more history step");
        expect(await page.eval<boolean>(`(() => { const b = document.querySelector("#amap-map .amap-d-body"); return b.scrollWidth <= b.clientWidth + 1; })()`)).toBe(true);
        await page.eval(`history.back()`);
        await page.until(`${SHOWN} && !${DETAIL("todo/t2")} && ${CARD("todo/t2")} && ${layers(1)}`, "the graph again (Back), the map screen stays");
      } finally {
        await viewport(page, null);
        await page.eval(`${MAP} && !${MAP}.hidden && document.getElementById("amap-btn")?.click()`);
      }
    },
  },
] satisfies E2EStep[];
