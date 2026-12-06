// Stage 5.2d (D274): plan progress. An answer with a checklist (the stub's echo) shows the head chip "1/3 · Now: b" and
// the row's "1/3"; a click opens the popover (the steps with their marks, focus on Hide), Esc closes it and gives the
// focus back to the chip; ko -> en rebuilds the chip's words; Hide (POST /progress {clear: true}) takes the chip and the
// row mark away. Stage 5.2e (D275): with the "progress" switch on, a progress call's card says "Progress 1/3 · Now: …" and
// the chip follows the tool's list; the switch goes back to its default. (Stage 5.6i, D292) The chip is the work chip
// (its wrapper #goal-chip): a goal alone ("Until: true"), its popover (Change... opens the goal editor), a checklist
// answer beside it, the goal met (✓) and its end hidden; a plan approved with the goal row's last command.
import { expect } from "bun:test";
import { freshSession, layers, postFromPage, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const CHIP = `document.getElementById("progress-chip")`;
const WRAP = `document.getElementById("goal-chip")`;
const GOAL = `document.getElementById("progress-chip-goal")`;
const PROG = `document.getElementById("progress-chip-prog")`;
const POP = `document.getElementById("progress-pop")`;
// (Stage 9.9a, D464) the chip is hidden in the top bar: the overview's progress (or goal) row says it, its Details opens
// the popover in the overview; the chip's own click (code) opens the overview on it
const MORE = `(document.getElementById("ov-progress-more") || document.getElementById("ov-goal-more"))`;
const OV_POP = `!!document.querySelector("#ov #progress-pop:not([hidden])")`;
/** The overview open (the ring), its work row's Details there. */
async function overview(page: any): Promise<void> {
  await page.eval(`document.getElementById("ov") || document.getElementById("meter").click()`);
  await page.until(`!!${MORE}`, "the overview's work row");
}
const ROW_MARK = (sid: string) => `document.querySelector('#sessions .s-row[data-id="${sid}"] .s-prog')`;

export default [
  {
    name: "progress (Stage 5.2d): a checklist answer shows the chip and the row mark; the popover lists the steps, Esc closes it; ko -> en; Hide",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "Plan:\n- [x] a\n- [ ] b\n- [~] c");
      await page.until(`!__piayn.busy && !__piayn.sending && !${WRAP}.hidden && !${PROG}.hidden && ${GOAL}.hidden && ${ROW_MARK(sid)}`, "the chip and the row mark");
      expect(await page.eval<string>(`document.getElementById("progress-chip-count").textContent`)).toBe("1/3");
      // (Stage 9.8f, D463) the progress part is one bar: its fill a third of the track, drawn (Stage 9.9a: in the overview's row)
      await page.until(`!document.getElementById("meter").hidden`, "the ring");
      await overview(page);
      expect(await page.eval<number[]>(`["track", "fill"].map((k) => Math.round(document.querySelector("#ov-progress .prog-bar-" + k).getBoundingClientRect().width))`)).toEqual([24, 8]);
      expect(await page.eval<string>(`document.getElementById("progress-chip-now").textContent`)).toBe(await tr(page, "progress.now", { step: "b" }));
      expect(await page.eval<string>(`${ROW_MARK(sid)}.textContent`)).toBe("1/3");
      // the popover (in the overview): three steps with their states, the focus on Hide; Esc closes it, the focus back on Details
      await page.eval(`(() => { const b = ${MORE}; b.focus(); b.click(); })()`);
      await page.until(`${OV_POP} && document.activeElement === ${POP}.querySelector(".pp-hide")`, "the popover, Hide focused");
      expect(await page.eval<string[]>(`[...${POP}.querySelectorAll(".pp-step")].map((n) => n.dataset.state + ":" + n.querySelector(".pp-text").textContent)`)).toEqual(["done:a", "open:b", "blocked:c"]);
      expect(await page.eval<string[]>(`[${MORE}.getAttribute("aria-expanded"), ${CHIP}.getAttribute("aria-expanded")]`)).toEqual(["true", "true"]);
      await page.key("Escape", "Escape", 27);
      await page.until(`${POP}.hidden && document.activeElement === ${MORE} && ${layers(0)} && !!document.getElementById("ov")`, "closed, Details focused, the overview still open");
      // ko -> en: the chip's words follow; back to the language it had
      const was = await page.eval<string>(`PiaynI18n.locale()`);
      try {
        await page.eval(`PiaynI18n.setLocale("en")`);
        await page.until(`document.documentElement.lang === "en"`, "English");
        expect(await page.eval<string>(`document.getElementById("progress-chip-now").textContent`)).toBe("Now: b");
        expect(await page.eval<string>(`${CHIP}.title`)).toContain("Plan progress: 1/3 · 1 blocked · Now: b");
      } finally {
        await page.eval(`PiaynI18n.setLocale(${JSON.stringify(was)})`);
      }
      // Hide: the chip, the overview's row and the row mark go
      await page.eval(`${MORE}.click()`);
      await page.until(`${OV_POP}`, "the popover again");
      await page.eval(`${POP}.querySelector(".pp-hide").click()`);
      await page.until(`${WRAP}.hidden && ${POP}.hidden && !${ROW_MARK(sid)} && !document.getElementById("ov-progress")`, "hidden: no chip, no row, no row mark");
      await page.eval(`document.getElementById("meter").click()`);
      await page.until(`!document.getElementById("ov")`, "the overview closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "progress (Stage 5.2e): the progress tool's card and the chip follow a call; the switch back off",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      expect(await postFromPage(page, "/api/extensions", { id: "progress", on: true })).toBe(200);
      try {
        await submit(page, `STUB_TOOL:progress ${JSON.stringify({ set: ["read", "fix", "test"], done: [1] })}`);
        await page.until(`!__piayn.busy && !__piayn.sending && document.querySelector("#log .prog-call") && !${WRAP}.hidden`, "the card and the chip");
        expect(await page.eval<string>(`document.querySelector("#log .prog-call").textContent`)).toBe(`${await tr(page, "progress.card", { done: 1, total: 3 })} · ${await tr(page, "progress.now", { step: "fix" })}`);
        expect(await page.eval<string>(`document.getElementById("progress-chip-count").textContent`)).toBe("1/3");
        await page.until(`!document.getElementById("meter").hidden`, "the ring");
        await overview(page);
        await page.eval(`${MORE}.click()`);
        await page.until(`${OV_POP}`, "the popover");
        expect(await page.eval<string>(`${POP}.querySelector(".pp-src").textContent`)).toBe(await tr(page, "progress.fromTool"));
        await page.key("Escape", "Escape", 27);
        await page.until(`${POP}.hidden`, "closed");
        await page.eval(`document.getElementById("meter").click()`);
        await page.until(`!document.getElementById("ov")`, "the overview closed");
      } finally {
        expect(await postFromPage(page, "/api/extensions", { id: "progress", on: null })).toBe(200);
      }
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "progress (Stage 5.6i): the work chip: a goal alone, its popover (Change... the editor), a checklist beside it, met, its end hidden",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      expect(await postFromPage(page, `/api/sessions/${sid}/goal`, { command: "true" })).toBe(200);
      await page.until(`!${WRAP}.hidden && ${PROG}.hidden && !${GOAL}.hidden && ${GOAL}.dataset.goal === "set"`, "the goal alone on the chip");
      expect(await page.eval<string>(`document.getElementById("goal-chip-text").textContent`)).toBe(await tr(page, "goal.chip", { command: "true" }));
      // the popover: the command, Change... (focused) and Drop; Change... opens the goal editor with the command. (Stage
      // 9.9a) No answer yet, so no ring: the chip's click (code) opens the overview on the popover, the goal row's Details
      await page.eval(`${CHIP}.click()`);
      await page.until(`${OV_POP} && document.activeElement === ${POP}.querySelector(".pp-goal-change") && !!document.getElementById("ov-goal-more")`, "the popover in the overview, Change... focused");
      expect(await page.eval<string[]>(`[${POP}.querySelector(".pp-goal-cmd").textContent, ...[...${POP}.querySelectorAll("button")].map((b) => b.dataset.pp)]`)).toEqual(["true", "goal-change", "goal-drop"]);
      await page.eval(`${POP}.querySelector(".pp-goal-change").click()`);
      await page.until(`${POP}.hidden && !document.getElementById("ctx-dialog").hidden`, "the goal editor");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("ctx-dialog").hidden && ${layers(0)}`, "the editor closed");
      // a checklist answer: the progress beside the goal; the check passes after it: met (✓), the checks beside the numbers
      await submit(page, "Plan:\n- [x] a\n- [ ] b");
      await page.until(`!__piayn.busy && !__piayn.sending && !${PROG}.hidden && ${GOAL}.dataset.goal === "met"`, "the progress and the goal met", 20_000);
      expect(await page.eval<string[]>(`[document.getElementById("progress-chip-count").textContent, document.getElementById("goal-chip-mark").textContent, document.getElementById("goal-chip-text").textContent, document.getElementById("progress-chip-now").hidden ? "now hidden" : "now shown"]`)).toEqual(["1/2", "✓", "", "now hidden"]);
      expect(await page.eval<string>(`${CHIP}.title`)).toContain(await tr(page, "progress.goalMetState", { tries: 1, max: 5 }));
      // Hide: the list goes; the end stays alone ("Goal met"); Hide again: the end goes (POST /goal {clear}), the chip too.
      // (Stage 6.2r) The popover closes once Hide's POST answers (progHide), which can come after the state push that
      // drew the end alone: a click on the chip before it closed the open popover (progOpen's second click)
      await page.eval(`${MORE}.click()`);
      await page.until(`${OV_POP}`, "the popover");
      await page.eval(`${POP}.querySelector(".pp-hide").click()`);
      await page.until(`${PROG}.hidden && !${WRAP}.hidden && ${GOAL}.dataset.goal === "met" && document.getElementById("goal-chip-text").textContent === ${JSON.stringify(await tr(page, "progress.goalMet"))} && ${POP}.hidden`, "the end alone, the popover closed");
      await page.eval(`${MORE}.click()`);
      await page.until(`${OV_POP} && ${POP}.querySelector(".pp-hide")`, "the popover with Hide");
      await page.eval(`${POP}.querySelector(".pp-hide").click()`);
      await page.until(`${WRAP}.hidden && ${POP}.hidden && !${MORE}`, "no chip, no work row");
      await page.eval(`document.getElementById("aside-tab-overview").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`!document.getElementById("ov")`, "the overview closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "progress (Stage 5.6i): a plan approved with the goal row: the last command of the project, checked, sent with the approval",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await page.until(`!!__piayn.currentProjectId()`, "the session's project");
      await page.eval(`localStorage.setItem("piayn.goalLast." + __piayn.currentProjectId(), "true")`);
      expect(await postFromPage(page, `/api/sessions/${sid}/plan`, { on: true })).toBe(200);
      await submit(page, "STUB_PLAN");
      const ROW = `document.getElementById("plan-goal")`;
      await page.until(`!__piayn.busy && !__piayn.sending && document.getElementById("plan-approve")?.hidden === false && !${ROW}.hidden`, "the plan ready, the goal row");
      expect(await page.eval<string>(`${ROW}.querySelector(".ui-input-field").value`)).toBe("true");
      await page.eval(`${ROW}.querySelector(".ui-check-input").click()`);
      await page.eval(`document.getElementById("plan-approve").click()`);
      await page.until(`document.getElementById("plan-bar").hidden && !${WRAP}.hidden && ["set", "checking", "met"].includes(${GOAL}.dataset.goal)`, "approved with the goal");
      await page.until(`!__piayn.busy && ${GOAL}.dataset.goal === "met"`, "the goal met after the approval's answer", 20_000);
      expect(await page.eval<string>(`document.getElementById("notice").textContent`)).not.toContain("[REDACTED]");
      expect(await postFromPage(page, `/api/sessions/${sid}/goal`, { clear: true })).toBe(200);
      await page.until(`${WRAP}.hidden`, "the end cleared");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "progress (Stage 5.9c, D324): a list the server made while the checklist answer was on its way, taken after the row mark came, keeps the mark",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      // every list the page asks from now on: the server answers it, the page holds the answer back until let go
      await page.eval(`(() => { const f = window.fetch; window.__e2eLists = []; window.__e2eListFetch = f;
        window.fetch = (u, o) => { const p = f(u, o); if (String(u) !== "/api/sessions") return p; const l = { made: false }; window.__e2eLists.push(l); return p.then((r) => { l.made = true; return new Promise((go) => { l.go = () => go(r); }); }); }; })()`);
      try {
        // the checklist, then words enough that the answer is still on its way when the send's own list is made (the
        // send asks the list once its POST is answered: that list has no numbers for the row)
        await submit(page, `Plan:\n- [x] a\n- [ ] b\n- [~] c\n\n${"more ".repeat(400)}`);
        await page.until(`!__piayn.busy && !__piayn.sending && ${ROW_MARK(sid)} && window.__e2eLists.length > 0 && window.__e2eLists.every((l) => l.made)`, "the row mark from the sessions event, the send's list answered and held");
      } finally {
        await page.eval(`(() => { window.fetch = window.__e2eListFetch; for (const l of window.__e2eLists) if (l.go) l.go(); })()`);
      }
      // taken now, after the event: the row keeps the numbers the event gave it
      await page.until(`__piayn.listOrder.taken === __piayn.listOrder.asked`, "the held lists taken");
      expect(await page.eval<string | null>(`(${ROW_MARK(sid)} || {}).textContent || null`)).toBe("1/3");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
