// Stage 12.0a (D608): the todo plan in the chat (design-dag-todo §4.8, mock MKA). A todo call (t1 done, t2 after t1, t3
// after t2) leaves its card's line "To-do 1/3 · Next: fix"; the overview's row is named To-do with what is next; its
// Details opens the popover with the nodes in the plan's order ("← t2" on the one that waits) and where they come from;
// the row's Map icon opens the agent map on the plan's band (t2 under t1); a language switch redraws the row's name.
// (Stage 12.0c, D610) The map is a pane beside the conversation: it opens by itself once the plan shows (the focus
// stays), the overview (the right panel, opened later) takes its room at 1280 px, the row's Map takes it back.
// The open steps wake the agent (Stage 11.9x, D606): a grey note, not a bubble, twice, then the stalled note. Plan first
// (D606): a third work call in a turn without a plan is the tool card's error result.
// (The todo call's step of tests/e2e.d/progress.ts, Stage 5.2e / 11.9r, moved here.)
import { expect } from "bun:test";
import { freshSession, laterSession, layers, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const POP = `document.getElementById("progress-pop")`;
const MAP = `document.getElementById("amap-map")`;
const CARD = (k: string) => `[...document.querySelectorAll("#amap-map [data-f]")].find((n) => n.dataset.f === ${JSON.stringify(k)})`;

export default [
  {
    name: "todo (Stage 12.0a, D608): a todo call's card line, the overview's To-do row, its popover's nodes, its Map; the language",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await submit(page, `STUB_TOOL:todo ${JSON.stringify({ set: [{ id: "t1", title: "read", state: "done" }, { id: "t2", title: "fix", after: ["t1"] }, { id: "t3", title: "test", after: ["t2"] }] })}`);
      await page.until(`!__piayn.busy && !__piayn.sending && document.querySelector("#log .prog-call")`, "the todo card's line");
      expect(await page.eval<string>(`document.querySelector("#log .prog-call").textContent`)).toBe(`${await tr(page, "todo.card", { done: 1, total: 3 })} · ${await tr(page, "todo.next", { step: "fix" })}`);
      // t2 is the agent's and ready: its answer is followed by the waking note (twice: the plan does not move), then the stalled one
      await page.until(`!__piayn.busy && !__piayn.sending && !!document.querySelector('#log .note[data-code="todo_stalled"]')`, "the waking notes, then the stalled one", 20_000);
      expect(await page.eval<string[]>(`[...document.querySelectorAll('#log .note[data-code^="todo_"]')].map((n) => n.dataset.code + ":" + n.textContent)`)).toEqual([
        `todo_nudge:${await tr(page, "note.todo_nudge", { ids: "t2" })}`, `todo_nudge:${await tr(page, "note.todo_nudge", { ids: "t2" })}`, `todo_stalled:${await tr(page, "note.todo_stalled", { ids: "t2" })}`]);
      // (D610) the plan with open steps opened the map's pane by itself, the focus left where it was
      await page.until(`${MAP} && !${MAP}.hidden && !!${CARD("todo/t2")} && document.getElementById("app").classList.contains("amap-on")`, "the pane opened by itself");
      expect(await page.eval<[boolean, string]>(`[${MAP}.contains(document.activeElement), document.getElementById("amap-btn").getAttribute("aria-pressed")]`)).toEqual([false, "true"]);
      // the overview's row (the ring opens it); 1280 px holds no three columns: the right panel, opened later, stays
      await page.until(`!document.getElementById("meter").hidden`, "the ring");
      await page.eval(`document.getElementById("ov") || document.getElementById("meter").click()`);
      await page.until(`!!document.getElementById("ov-progress-map") && ${MAP}.hidden`, "the overview's to-do row, the pane gone");
      expect(await page.eval<string[]>(`[document.querySelector("#ov-progress .ov-k").textContent, ...[...document.querySelectorAll("#ov-progress .ov-v small")].map((n) => n.textContent)]`))
        .toEqual([await tr(page, "todo.title"), await tr(page, "progress.now", { step: "fix" })]);
      // its Details: the popover's nodes in the plan's order, t3 waiting for t2
      await page.eval(`document.getElementById("ov-progress-more").click()`);
      await page.until(`!!document.querySelector("#ov #progress-pop:not([hidden]) .pp-nodes")`, "the popover's nodes");
      expect(await page.eval<string[]>(`[...${POP}.querySelectorAll(".pp-node")].map((n) => n.dataset.id + ":" + n.querySelector(".pp-nst").textContent)`))
        .toEqual(["t1:" + await tr(page, "todo.live.done"), "t2:" + await tr(page, "todo.live.ready"), `t3:${await tr(page, "todo.live.waiting")} ${await tr(page, "ag.needs", { ids: "t2" })}`]);
      expect(await page.eval<string>(`${POP}.querySelector(".pp-src").textContent`)).toBe(await tr(page, "todo.src"));
      await page.key("Escape", "Escape", 27);
      await page.until(`${POP}.hidden && document.activeElement === document.getElementById("ov-progress-more")`, "closed, Details focused");
      // the row's Map: the pane again (opened later: the right panel closes), the plan's band, t2 under t1 (D617), the focus in
      // it; Esc closes it, the focus on the top bar's map button (Map went with the overview)
      await page.eval(`(() => { const b = document.getElementById("ov-progress-map"); b.focus(); b.click(); })()`);
      await page.until(`${MAP} && !${MAP}.hidden && ${layers(0)} && !!${CARD("todo/t2")} && ${MAP}.contains(document.activeElement) && document.getElementById("aside").hidden`, "the agent map, focused, the overview closed");
      // (Stage 12.4b, D632) t1 done: the chain's done head, folded at its head's right until opened
      expect(await page.eval<boolean>(`!${CARD("todo/t1")}`)).toBe(true);
      await page.eval(`${MAP}.querySelector(".amap-g-more").click()`);
      await page.until(`!!${CARD("todo/t1")}`, "the chain's done head opened");
      expect(await page.eval<boolean>(`${CARD("todo/t2")}.getBoundingClientRect().top > ${CARD("todo/t1")}.getBoundingClientRect().top`)).toBe(true);
      await page.key("Escape", "Escape", 27);
      await page.until(`${MAP}.hidden && document.activeElement === document.getElementById("amap-btn") && !document.getElementById("app").classList.contains("amap-on")`, "the map closed, its button focused");
      await page.eval(`document.getElementById("ov") || document.getElementById("meter").click()`);
      await page.until(`!!document.getElementById("ov-progress-map")`, "the overview again");
      // the language: the row's name follows
      const was = await page.eval<string>(`PiaynI18n.locale()`);
      try {
        await page.eval(`PiaynI18n.setLocale("en")`);
        await page.until(`document.documentElement.lang === "en" && document.querySelector("#ov-progress .ov-k")?.textContent === "To-do"`, "the row in English");
        expect(await page.eval<string>(`document.getElementById("ov-progress-map").getAttribute("aria-label")`)).toBe("Work map");
      } finally {
        await page.eval(`PiaynI18n.setLocale(${JSON.stringify(was)})`);
      }
      await page.eval(`document.getElementById("meter").click()`);
      await page.until(`!document.getElementById("ov")`, "the overview closed");
    },
  },
  {
    name: "todo (Stage 11.9x, D606): plan first — the third work call of a turn without a plan is the tool card's error",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await laterSession(ctx);
      const write = (path: string) => ["write", { path, content: "x" }];
      await submit(page, `STUB_STEPS:${JSON.stringify([write("scratch/g1.txt"), write("scratch/g2.txt"), write("scratch/g3.txt")])}`);
      await page.until(`!__piayn.busy && !__piayn.sending && document.querySelectorAll("#log .tool").length >= 3`, "three write cards");
      expect(await page.eval<string>(`[...document.querySelectorAll("#log .tool")].at(-1).textContent`)).toContain("Plan first: this turn already made two work calls without a todo plan.");
    },
  },
] satisfies E2EStep[];
