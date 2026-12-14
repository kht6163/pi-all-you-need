// Stage 12.2f (D621·D622): a Work map card's detail in Chrome. A session's plan (t1 mine at work, t2 handed to the
// subagent "worker", which ran a bash call): the map opens by itself; (Stage 12.4b, D633) t2's click opens the subagent's
// conversation over the map (its rows; the card's feedback box at its foot, no message box), Esc the map with the focus on
// t2; t1's (mine) shows its detail in the graph's place (the route's answer; nothing wider than the pane); Esc shows the
// graph with the focus on t1; Enter shows it again and ← Work map the graph; at 390 px the detail is one history step
// more (Back: the graph, the map screen stays). No console error (runStep's check).
// Stage 12.2g (D623): a person's feedback from the box (Stage 12.4b: at the foot of t2's conversation), the fake model all
// the way: sent to the subagent (idle: a new run), taken, answered — the box emptied, the card's badge "answered", the
// log's feedback card (the parent's: → t2 (worker)) answered; the box at the preview's foot inside it, a phone's too.
// Stage 12.3e: with the subagent's log open, a feedback sent to it moves its card there to answered (no reopening).
import { expect } from "bun:test";
import { freshSession, layers, postFromPage, setValue, shown, submit, viewport, type E2EStep } from "../helpers/e2e.ts";

const MAP = `document.getElementById("amap-map")`;
const SHOWN = `${MAP} && !${MAP}.hidden`;
const CARD = (k: string) => `[...document.querySelectorAll("#amap-map [data-f]")].find((n) => n.dataset.f === ${JSON.stringify(k)})`;
const DETAIL = (k: string) => `document.querySelector('#amap-map .amap-d[data-detail="${k}"]')`;
const tool = (name: string, args: unknown) => `STUB_TOOL:${name} ${JSON.stringify(args)}`;

export default [
  {
    name: "work-detail (Stage 12.2f, D621; Stage 12.4b, D633): a subagent's card its conversation; mine its detail in the pane — Esc, Enter, ← Work map; a phone's Back",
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
        // (Stage 12.4b, D633) t2's click (the subagent's: a session of its own): its conversation over the map, its rows
        // (the bash call it ran), the card's feedback box in the message box's place, no detail; Esc: the map, the focus on t2
        await page.eval(`${CARD("todo/t2")}.click()`);
        await page.until(`!document.getElementById("peek").hidden && ${layers(1)} && document.querySelector("#peek-log .peek-col")?.children.length > 0 && document.querySelector("#peek .amap-f") && !document.getElementById("peek-form") && !${DETAIL("todo/t2")}`, "t2's conversation, its feedback box");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("peek").hidden && ${SHOWN} && ${layers(0)} && document.activeElement?.dataset?.f === "todo/t2"`, "the map again, the focus on t2");
        // t1's click (mine): its detail in the graph's place, from the route
        await page.eval(`${CARD("todo/t1")}.click()`);
        await page.until(`${DETAIL("todo/t1")} && document.querySelector('#amap-map [data-part="timeline"]')`, "t1's detail");
        expect(await page.eval<unknown[]>(`[document.querySelector("#amap-map .amap-d-h").textContent, document.activeElement === document.querySelector("#amap-map .amap-d-h"), document.querySelectorAll("#amap-map [data-f]").length, ${layers(0)}, document.getElementById("peek").hidden]`))
          .toEqual(["look around", true, 0, true, true]);
        expect(await page.eval<boolean>(`(() => { const b = document.querySelector("#amap-map .amap-d-body"); return b.scrollWidth <= b.clientWidth + 1 && [...b.querySelectorAll("*")].every((n) => n.getBoundingClientRect().right <= ${MAP}.getBoundingClientRect().right + 1); })()`)).toBe(true);
        // Esc: the graph, the focus on t1's card
        await page.eval(`document.querySelector("#amap-map .amap-d-h").focus()`);
        await page.key("Escape", "Escape", 27);
        await page.until(`${SHOWN} && !${DETAIL("todo/t1")} && document.activeElement?.dataset?.f === "todo/t1"`, "the graph, the focus on t1");
        // Enter on it: the detail; ← Work map: the graph
        await page.key("Enter", "Enter", 13);
        await page.until(`${DETAIL("todo/t1")}`, "t1's detail by Enter");
        await page.eval(`document.querySelector("#amap-map .amap-d-back").click()`);
        await page.until(`${SHOWN} && !${DETAIL("todo/t1")} && document.activeElement?.dataset?.f === "todo/t1"`, "the graph by ← Work map");
        // a phone: the map screen, the detail one history step more; Back shows the graph
        await viewport(page, { width: 390, height: 800, deviceScaleFactor: 1, mobile: true }, { until: `${SHOWN} && ${MAP}.getBoundingClientRect().width <= 390 && ${layers(1)}`, what: "the map screen on the phone" });
        await page.eval(`${CARD("todo/t1")}.click()`);
        await page.until(`${DETAIL("todo/t1")} && ${layers(2)}`, "the phone's detail, one more history step");
        expect(await page.eval<boolean>(`(() => { const b = document.querySelector("#amap-map .amap-d-body"); return b.scrollWidth <= b.clientWidth + 1; })()`)).toBe(true);
        await page.eval(`history.back()`);
        await page.until(`${SHOWN} && !${DETAIL("todo/t1")} && ${CARD("todo/t1")} && ${layers(1)}`, "the graph again (Back), the map screen stays");
      } finally {
        await viewport(page, null);
        await page.eval(`${MAP} && !${MAP}.hidden && document.getElementById("amap-btn")?.click()`);
      }
    },
  },
  {
    name: "work-detail (Stage 12.2g, D623; Stage 12.4b, D633): feedback from the box at the foot of a card's conversation — sent, taken, answered; the card's badge, the log's card; a phone's box",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const psid = await freshSession(ctx);
      await submit(page, tool("subagent", { action: "spawn", name: "worker", message: "look around" }));
      await page.until(`!__piayn.busy && !__piayn.sending`, "the subagent spawned");
      await submit(page, tool("todo", { set: [{ id: "t1", title: "look around", state: "doing" }, { id: "t2", title: "run the check", state: "doing", after: ["t1"], by: { subagent: "worker" } }] }));
      await page.until(`!__piayn.busy && !__piayn.sending`, "the plan set");
      try {
        await page.until(`${SHOWN} && ${CARD("todo/t2")}`, "the map opened by itself, t2's card");
        await page.eval(`${CARD("todo/t2")}.click()`);
        await page.until(`!document.getElementById("peek").hidden && document.getElementById("amap-f-text")`, "t2's conversation with its feedback box");
        // the box at the preview's foot, inside it, the focus in it; Tell the main agent on
        expect(await page.eval<unknown[]>(`(() => { const f = document.querySelector("#peek .amap-f").getBoundingClientRect(), m = document.querySelector("#peek .peek-panel").getBoundingClientRect(); return [f.right <= m.right + 1, f.left >= m.left - 1, Math.abs(f.bottom - m.bottom) <= 2, document.querySelector("#peek .amap-f-tell input").checked, document.activeElement?.id]; })()`)).toEqual([true, true, true, true, "amap-f-text"]);
        await page.eval(setValue("#amap-f-text", "please also check the edge case"));
        await page.eval(`document.querySelector("#peek .amap-f-send").click()`);
        // sent → taken → answered (the subagent's new run, the stub's words): the box emptied, the log's card (the parent's: the subagent got it)
        await page.until(`document.querySelector("#log .amap-fr.amap-fr--answered")`, "the log's feedback card, answered");
        expect(await page.eval<string>(`document.getElementById("amap-f-text").value`)).toBe("");
        // closed: back in the graph, t2's badge
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("peek").hidden && ${CARD("todo/t2")}?.querySelector(".amap-b-ok")`, "t2's badge: answered");
        await page.until(`!__piayn.busy && !__piayn.sending`, "the main agent told (its run over)");
        // (Stage 12.3e) the subagent's log open: a feedback sent meanwhile moves its card there, sent → answered (its
        // state's mirror pushed; before, the card kept the sender's list as first read: not this feedback at all)
        const kid = await page.eval<string>(`fetch("/api/sessions/${psid}/state").then((r) => r.json()).then((s) => s.subagents[0].id)`);
        await page.eval(`location.hash = "#${kid}"`);
        await page.until(`document.querySelector("#log .amap-fr.amap-fr--answered .amap-fr-src")`, "the subagent's log, the first feedback's card answered");
        expect(await postFromPage(page, `/api/sessions/${psid}/feedback`, { key: `agent:subagent:${kid}`, text: "seen from the subagent", requestId: "wd-kid-open", tellParent: false })).toBe(202);
        const KID_CARD = `[...document.querySelectorAll("#log .amap-fr")].find((n) => n.querySelector(".amap-fr-t")?.textContent === "seen from the subagent")`;
        await page.until(`${KID_CARD}?.classList.contains("amap-fr--answered") && ${KID_CARD}.querySelectorAll(".amap-fr-st > span").length === 2`, "the new card in the open subagent's log: answered, taken");
        await page.eval(`location.hash = "#${psid}"`);
        await page.until(`${shown} === "${psid}" && !__piayn.busy`, "back in the main session");
        await page.eval(`${SHOWN} || document.getElementById("amap-btn").click()`);
        await page.until(`${SHOWN} && ${CARD("todo/t2")}`, "the map again");
        // a phone: the box inside the screen
        await viewport(page, { width: 390, height: 800, deviceScaleFactor: 1, mobile: true }, { until: `${SHOWN} && ${MAP}.getBoundingClientRect().width <= 390`, what: "the map screen on the phone" });
        await page.eval(`${CARD("todo/t2")}.click()`);
        await page.until(`!document.getElementById("peek").hidden && document.getElementById("amap-f-text")`, "the phone's conversation with its box");
        expect(await page.eval<unknown[]>(`(() => { const f = document.querySelector("#peek .amap-f").getBoundingClientRect(); return [f.right <= innerWidth + 1, f.bottom <= innerHeight + 1, document.querySelector("#peek .amap-f-send").getBoundingClientRect().height >= 44]; })()`)).toEqual([true, true, true]);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("peek").hidden`, "the preview closed");
      } finally {
        await viewport(page, null);
        await page.eval(`${MAP} && !${MAP}.hidden && document.getElementById("amap-btn")?.click()`);
      }
    },
  },
] satisfies E2EStep[];
