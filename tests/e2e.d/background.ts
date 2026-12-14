// Stage 3.9v (D180): background tasks in the browser (public/app.d/background.js). The stub model starts a task with the
// background tool (from a codemode script, 4.1j); "N in background" shows under the composer and the session row gets
// its mark; (Stage 10.4m, D502: no pill) the third column's row opens the panel, whose list shows the task; choosing it shows its output growing while the command prints (live: the session's
// `bg-output` events), Stop ends it (the row goes); "Running now" lists every session's running tasks; on a 360 px phone
// the output takes the panel and Back returns to the list; a task that ends by itself is a card in the transcript; two
// that end together are one message, a card each in one group (Stage 4.3a), under a title line with how many ended and
// a badge with how many failed (Stage 4.6f, D217; the first card in its box). Runs on the fragment server (its seeded
// project's folder); nothing it leaves runs on (every task is stopped or ends). (Stage 5.5p, D289) Tab stays in the
// panel, as in the other sheets over the app. (Stage 9.5m, D451) An Antigravity run (the fake agy: serverEnv) is a
// background task whose row has View steps: the run view (#agy-run, a lazy chunk) shows its steps growing while it runs
// (the session's bg-output events), and its Stop ends it.
// (Stage 10.6az) The fragment server gathers the tasks that end together for 500 ms (PIAYN_BG_GATHER_MS, as
// tests/background.test.ts; the app's 1.5 s each card here waited out: shorter for any other module's tasks too), and a
// task that should run while a step looks at it waits for a mark the step writes in the project's folder, not a sleep.
import { expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { agyEnv } from "../helpers/agy.ts";
import { freshSession, laterSession, layers, postFromPage, submit, tabStaysIn, tr, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";
import { TEST_PROJECT } from "../helpers/server.ts";

/** (Stage 9.5m) The fragment server's agy is the fake (tests/fixtures/fake-agy). (Stage 10.6az) Its gather 500 ms. */
export const serverEnv = { ...agyEnv(), PIAYN_BG_GATHER_MS: "500" };

/**
 * (Stage 10.6az) A mark in the fragment server's project folder (where a task's shell starts): `wait` is the shell that
 * waits for it (20 s at most, then goes on), `put()` writes it.
 */
async function mark(ctx: E2ECtx, tag: string): Promise<{ wait: string; put: () => void }> {
  const r = (await (await fetch(`${ctx.fragSrv.base}/api/projects`)).json()) as { projects: { id: string; path: string }[] };
  const file = join(r.projects.find((p) => p.id === TEST_PROJECT)!.path, `.e2e-bg-${tag}-${Date.now()}`);
  return { wait: `i=0; while [ ! -e '${file}' ] && [ $i -lt 400 ]; do sleep 0.05; i=$((i+1)); done; rm -f '${file}'`, put: () => writeFileSync(file, "") };
}

// (a codemode script starts it: code mode on, the default; Stage 12.3q, D630 offers it to the model directly too)
const START = (command: string) => `STUB_CODE:return await tools.background(${JSON.stringify({ action: "start", command })})`;
/** The ticks the output view shows now (the highest n of "tick<n>"). */
const TICKS = `Math.max(0, ...[...(document.getElementById("bg-pre").textContent.matchAll(/tick(\\d+)/g))].map((m) => Number(m[1])))`;
let sid = "";

export default [
  {
    name: "background (Stage 3.9v; Stage 10.4m: the third column's row, no pill): the panel's list, live output while it prints, Stop",
    timeout: 60000,
    async run(ctx) {
      sid = await freshSession(ctx);
      const { page } = ctx;
      await submit(page, START("for i in $(seq 1 200); do echo tick$i; sleep 0.1; done"));
      await page.until(`document.querySelector('#lp .lp-cmd[data-kind="bg"]') && !document.getElementById("bg-pill")`, "the third column's row (no pill)", 20000);
      await page.until(`document.querySelector('#sessions .s-row[data-id="${sid}"] .s-bg')`, "the row's mark");
      await page.eval(`document.querySelector('#lp .lp-cmd[data-kind="bg"] button').click()`);
      await page.until(`!document.getElementById("bg-panel").hidden && ${layers(1)} && document.querySelector("#bg-list .bg-row-main")`, "the panel with the task");
      expect(await page.eval<string>(`document.querySelector("#bg-list .bg-row-cmd").textContent`)).toContain("echo tick$i");
      expect(await page.eval<string>(`document.querySelector("#bg-list .bg-row").dataset.tone`)).toBe("running");
      await page.eval(`document.querySelector("#bg-list .bg-row-main").click()`);
      await page.until(`!document.getElementById("bg-out").hidden && ${TICKS} >= 2`, "the output");
      const first = await page.eval<number>(TICKS);
      // it grows while the command prints (the stream's pieces), with no reload of the view
      await page.until(`${TICKS} >= ${first + 5}`, "more output, live", 15000);
      // the view follows the end
      expect(await page.eval<boolean>(`(() => { const p = document.getElementById("bg-pre"); return p.scrollTop + p.clientHeight >= p.scrollHeight - 30; })()`)).toBe(true);
      // "Running now": every session's running tasks, this one among them
      await page.eval(`document.querySelector('#bg-panel [data-bg-view="all"]').click()`);
      await page.until(`document.querySelector('#bg-panel [data-bg-view="all"]').getAttribute("aria-pressed") === "true" && [...document.querySelectorAll("#bg-list .bg-row-cmd")].some((c) => c.textContent.includes("echo tick"))`, "Running now");
      await page.eval(`document.querySelector('#bg-panel [data-bg-view="session"]').click()`);
      await page.until(`!document.getElementById("bg-out").hidden`, "back to the session's view");
      await page.eval(`document.getElementById("bg-out-stop").click()`);
      await page.until(`document.querySelector("#bg-list .bg-row") && document.querySelector("#bg-list .bg-row").dataset.tone === "interrupted"`, "stopped");
      await page.until(`!document.querySelector('#lp .lp-cmd[data-kind="bg"]')`, "the row gone");
      await page.until(`!document.querySelector('#sessions .s-row[data-id="${sid}"] .s-bg')`, "the row's mark gone");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("bg-panel").hidden && ${layers(0)}`, "the panel closed");
      // (Stage 4.9l, D256) a person's stop of a notify task is told to the agent: its card says who stopped it
      const byPerson = await tr(page, "bg.status.stoppedByPerson");
      await page.until(`[...document.querySelectorAll("#col details.bg-card")].some((c) => c.querySelector(".badge").textContent === ${JSON.stringify(byPerson)})`, "the person's stop told", 20000);
    },
  },
  {
    name: "background (Stage 3.9v): on a 360 px phone the output takes the panel, Back returns; a task's end is a card",
    timeout: 60000,
    async run(ctx) {
      const { page } = ctx;
      // (Stage 10.6az) it runs until the step has looked at it (its mark), then ends: before, 1.5 s
      const go = await mark(ctx, "card");
      await submit(page, START(`echo card-line; ${go.wait}; exit 2`));
      await page.until(`document.querySelector('#lp .lp-cmd[data-kind="bg"]')`, "the row");
      try {
        await viewport(page, { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });
        await page.eval(`__piayn.openBg("session")`);
        await page.until(`!document.getElementById("bg-panel").hidden && document.querySelector("#bg-list .bg-row-main")`, "the panel");
        // the panel fits the phone's width; the list shows, the output does not
        expect(await page.eval<number[]>(`(() => { const r = document.querySelector("#bg-panel .bg-pnl").getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })()`)).toEqual([0, 360]);
        await page.eval(`[...document.querySelectorAll("#bg-list .bg-row-main")].find((b) => b.textContent.includes("card-line")).click()`);
        await page.until(`getComputedStyle(document.getElementById("bg-list")).display === "none" && /card-line/.test(document.getElementById("bg-pre").textContent)`, "the output over the list");
        expect(await page.eval<boolean>(`(() => { const b = document.querySelector("#bg-panel .bg-back").getBoundingClientRect(); return b.width > 0 && b.right <= 360; })()`)).toBe(true);
        await page.eval(`document.querySelector("#bg-panel .bg-back").click()`);
        await page.until(`getComputedStyle(document.getElementById("bg-list")).display !== "none" && document.getElementById("bg-out").hidden`, "the list again");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("bg-panel").hidden`, "closed");
      } finally {
        await viewport(page, null);
        go.put();
      }
      // the agent's message when it ended: a card with how it ended and its output
      // (the step before's person-stop card is above it: Stage 4.9l)
      const card = `[...document.querySelectorAll("#col details.bg-card")].find((c) => c.querySelector(".term") && c.querySelector(".term").textContent === "card-line")`;
      await page.until(card, "the card", 20000);
      expect(await page.eval<string[]>(`(() => { const c = ${card}; return [c.dataset.status, c.querySelector(".badge").textContent, c.querySelector(".term").textContent]; })()`))
        .toEqual(["error", await page.eval<string>(`PiaynI18n.t("bg.status.exited", { code: 2 })`), "card-line"]);
      // its Output opens the panel at that task
      await page.eval(`${card}.querySelector(".bg-card-open").click()`);
      await page.until(`!document.getElementById("bg-out").hidden && /card-line/.test(document.getElementById("bg-pre").textContent)`, "the task's output from the card");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("bg-panel").hidden && ${layers(0)}`, "closed again");
      // (nothing runs on: the server's list of running tasks has none of this session's)
      expect(await page.eval<number>(`fetch("/api/background").then((r) => r.json()).then((j) => j.running.filter((t) => t.sessionId === ${JSON.stringify(sid)}).length)`)).toBe(0);
    },
  },
  {
    name: "background (Stage 4.3a, 4.6f): tasks that end together are one message, a card each drawn as one group under a title line",
    timeout: 60000,
    async run(ctx) {
      const { page } = ctx;
      // (Stage 4.7v) b ends right after a, by a's mark, not by sleeping 0.2 s longer: under load b's sleep could start
      // that much sooner than a's, and the cards came in the other order (they go in the order the tasks ended)
      const done = `.e2e-bg-a-${Date.now()}`;
      // (Stage 10.6az) a ends once both run and the session is idle (its mark, written by the step), not after a 1 s
      // sleep: tasks that end while the session works go to it as a steer each, not as one message
      const go = await mark(ctx, "group");
      const two = `STUB_CODE:await tools.background(${JSON.stringify({ action: "start", command: `${go.wait}; echo group-a; : > ${done}` })}); return await tools.background(${JSON.stringify({ action: "start", command: `i=0; while [ ! -e ${done} ] && [ $i -lt 400 ]; do sleep 0.05; i=$((i+1)); done; rm -f ${done}; echo group-b; exit 1` })})`;
      await submit(page, two);
      try {
        await page.until(`document.querySelectorAll('#lp .lp-cmd[data-kind="bg"]').length === 2 && !__piayn.busy && !__piayn.sending`, "both tasks running, the session idle", 20000);
      } finally { go.put(); }
      await page.until(`document.querySelectorAll("#col details.bg-card.bg-grouped").length === 2`, "the group's two cards", 20000);
      const got = await page.eval<any[]>(`[...document.querySelectorAll("#col details.bg-card.bg-grouped")].map((c) => [c.classList.contains("bg-group-first"), c.classList.contains("bg-group-last"), c.querySelector(".term").textContent, c.dataset.status])`);
      expect(got).toEqual([[true, false, "group-a", "done"], [false, true, "group-b", "error"]]);
      // the second sits close under the first (one group), the earlier lone cards stay as they were
      const gap = await page.eval<number>(`(() => { const [a, b] = document.querySelectorAll("#col details.bg-card.bg-grouped"); return Math.round(b.getBoundingClientRect().top - a.getBoundingClientRect().bottom); })()`);
      expect(gap).toBeLessThanOrEqual(4);
      expect(await page.eval<number>(`document.querySelectorAll("#col details.bg-card:not(.bg-grouped)").length`)).toBe(2); // (the person's stop, Stage 4.9l, and the exit)
      // (Stage 4.6f) the title line over the group, in the first card's box (the log's row): two ended, one failed
      const head = await page.eval<any>(`(() => { const box = document.querySelector("#col > .bg-group"), a = document.querySelector("#col details.bg-card.bg-group-first"); if (!box) return null; const h = box.querySelector(":scope > .bg-group-head"); return { inBox: box.lastElementChild === a, row: box.dataset.key !== undefined && !box.dataset.eid, title: h.querySelector(".bg-group-title").textContent, failed: (h.querySelector(".badge") || {}).textContent, above: h.getBoundingClientRect().height > 0 && h.getBoundingClientRect().bottom <= a.getBoundingClientRect().top, boxes: document.querySelectorAll("#col .bg-group").length }; })()`);
      expect(head).toEqual({ inBox: true, row: true, title: await tr(page, "bg.groupHead", { count: 2 }), failed: await tr(page, "bg.groupFailed", { count: 1 }), above: true, boxes: 1 });
    },
  },
  {
    name: "background (Stage 5.5p, D289): Tab stays in the panel: past its last stop to the first, Shift+Tab back to the last",
    async run(ctx) {
      const { page } = ctx;
      await laterSession(ctx);
      await page.eval(`__piayn.openBg("all")`);
      await page.until(`!document.getElementById("bg-panel").hidden && ${layers(1)} && document.activeElement === document.getElementById("bg-close")`, "the panel, Close focused");
      await tabStaysIn(page, "#bg-panel .bg-pnl");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("bg-panel").hidden && ${layers(0)}`, "closed");
    },
  },
  {
    name: "background (Stage 8.2l): Settings > Extensions' background card still holds the running tasks per session (App.emit(\"extCard\") into the React card); a step saves, the focus stays on it",
    async run(ctx) {
      const { page } = ctx;
      const n = `document.querySelector("#se-list .bg-limit-n")`;
      await page.eval(`__piayn.openSettings("extensions")`);
      await page.until(`${n} && /^\\d+$/.test(${n}.textContent)`, "the limit on the background card");
      const was = Number(await page.eval<string>(`${n}.textContent`));
      const d = was < 50 ? 1 : -1;
      await page.eval(`document.querySelector('#se-list .bg-limit-step[data-bg-step="${d}"]').click()`);
      await page.until(`${n} && ${n}.textContent === "${was + d}" && document.activeElement && document.activeElement.classList.contains("bg-limit-step")`, "saved, the focus on a step");
      expect((await page.eval<{ limit: number }>(`fetch("/api/background").then((r) => r.json())`)).limit).toBe(was + d);
      await page.eval(`document.querySelector('#se-list .bg-limit-step[data-bg-step="${-d}"]').click()`);
      await page.until(`${n} && ${n}.textContent === "${was}"`, "put back");
      await page.eval(`__piayn.closeSettings()`);
    },
  },
  {
    name: "background (Stage 9.5m): an Antigravity run's row has View steps; the run view's steps grow while it runs; its Stop ends it",
    timeout: 60000,
    async run(ctx) {
      await laterSession(ctx);
      const { page } = ctx;
      const view = `document.getElementById("agy-run")`;
      const texts = `document.querySelectorAll('#agy-run .agy-step[data-kind="text"]').length`;
      expect(await postFromPage(page, "/api/extensions", { id: "antigravity", on: true })).toBe(200);
      try {
        expect(await postFromPage(page, "/api/antigravity/settings", { approveEachRun: false })).toBe(200);
        const hash = await page.eval<string>(`fetch("/api/antigravity").then((r) => r.json()).then((v) => v.hash)`);
        expect(await postFromPage(page, "/api/antigravity/approve", { hash })).toBe(200);
        await submit(page, `STUB_TOOL:antigravity ${JSON.stringify({ action: "start", task: "Look around. [fake:slow]" })}`);
        await page.until(`document.querySelector('#lp .lp-cmd[data-kind="bg"]')`, "the third column's row", 20000);
        await page.eval(`__piayn.openBg("session")`);
        await page.until(`document.querySelector("#bg-list .bg-agy-open")`, "the run's View steps");
        await page.eval(`document.querySelector("#bg-list .bg-agy-open").click()`);
        await page.until(`${view} && !${view}.hidden && document.getElementById("bg-panel").hidden && ${layers(1)} && document.querySelectorAll("#agy-run .agy-step").length >= 4`, "the run view with its steps", 20000);
        expect(await page.eval<string>(`document.querySelector('#agy-run [data-kind="tool"] .agy-step-detail').textContent`)).toBe("ls");
        // (no worker agent: the steer field says why it cannot take a message)
        expect(await page.eval<string>(`(document.querySelector("#agy-run .agy-steer-off") || {}).textContent`)).toBe(await tr(page, "agy.run.steerWhy.not_worker"));
        const n = await page.eval<number>(texts);
        await page.until(`${texts} >= ${n + 3}`, "more steps, live", 15000);
        await page.eval(`document.querySelector("#agy-run .agy-run-stop").click()`);
        await page.until(`document.querySelector("#agy-run .agy-run-stop").hidden && document.querySelector("#agy-run .agy-run-result")`, "stopped: its result", 20000);
        await page.key("Escape", "Escape", 27);
        await page.until(`${view}.hidden && ${layers(0)}`, "the view closed");
      } finally {
        await postFromPage(page, "/api/antigravity/approve", { hash: null });
        await postFromPage(page, "/api/antigravity/settings", { approveEachRun: true });
        await postFromPage(page, "/api/extensions", { id: "antigravity", on: null });
      }
    },
  },
  {
    name: "background (Stage 10.4m, D502): the third column lists a running task (no pill under the composer), its row opens its output; a phone's line counts it and opens the sheet with it",
    timeout: 60000,
    async run(ctx) {
      const own = await laterSession(ctx); // (its own session: the steps before count their cards)
      const { page } = ctx;
      await page.eval(`localStorage.setItem("piayn.linkedPanel", "open")`);
      await submit(page, START("for i in $(seq 1 200); do echo col$i; sleep 0.1; done"));
      await page.until(`!document.getElementById("lp").hidden && document.querySelector('#lp .lp-cmd[data-kind="bg"]')`, "the third column's row", 20000);
      await page.until(`getComputedStyle(document.getElementById("lp")).display === "flex" && document.getElementById("app").dataset.lp === "open"`, "the column open");
      // (Stage 12.4a, D631 ②-a) the column lists the task: the line above the composer has no cell of it (no line at all)
      expect(await page.eval(`[document.getElementById("bg-line"), getComputedStyle(document.getElementById("run-line")).display]`)).toEqual([null, "none"]);
      // the column on the right beside the composer
      expect(await page.eval(`(() => { const l = document.getElementById("lp").getBoundingClientRect(), f = document.getElementById("form").getBoundingClientRect(); return [f.right <= l.left, document.getElementById("bg-pill"), document.querySelector('#lp .lp-cmd[data-kind="bg"] .lp-cmd-text').textContent.includes("echo col"), document.getElementById("lp-cmds-h").textContent]; })()`)).toEqual([true, null, true, await tr(page, "lp.cmds")]);
      // (Stage 10.4n) the "Commands" head (an h3) looks as the column's other group heads (li.sa-group in its #sa-rows:
      // "Subagents", "Team"), not as a browser's h3 — 10.4m's first pictures had it large and bold: its own rule had no
      // font; a group head of the column measured beside it (added and taken away in one go)
      const heads = `(() => { const body = document.createElement("div"), ul = document.createElement("ul"), li = document.createElement("li"); body.className = "lp-body"; ul.className = "ln-list sa-rows"; li.className = "sa-group"; li.textContent = "x"; ul.append(li); body.append(ul); document.getElementById("lp-in").append(body);
        const look = (e) => { const s = getComputedStyle(e); return [s.fontSize, s.fontWeight, s.fontStyle, s.lineHeight, s.color, s.paddingLeft, s.marginTop]; };
        try { return [look(document.getElementById("lp-cmds-h")), look(li)]; } finally { body.remove(); } })()`;
      const [cmdsHead, groupHead] = await page.eval<string[][]>(heads);
      expect(cmdsHead).toEqual(groupHead);
      expect(cmdsHead.slice(0, 2)).toEqual(["12px", "600"]);
      await page.eval(`document.querySelector('#lp .lp-cmd[data-kind="bg"] button').click()`);
      await page.until(`!document.getElementById("bg-panel").hidden && ${layers(1)} && document.getElementById("bg-out") && !document.getElementById("bg-out").hidden && /col\\d/.test(document.getElementById("bg-pre").textContent)`, "its output");
      expect(await page.eval<string[][]>(heads)).toEqual([cmdsHead, groupHead]); // (a modal open over it: the same)
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("bg-panel").hidden && ${layers(0)}`, "the panel closed");
      // (Stage 12.4a, D631) the line above the composer: the composer's own ends (±1 px) wherever it shows — 1280 with the
      // right panel open (it takes the column: the task's cell is back), 1935, a phone (390: no column, short words)
      const ends = `(() => { const l = document.getElementById("run-line").getBoundingClientRect(), f = document.getElementById("form").getBoundingClientRect(); return [l.width > 100, Math.abs(l.left - f.left) <= 1, Math.abs(l.right - f.right) <= 1, getComputedStyle(document.querySelector("#bg-line .rl-long")).display !== "none"]; })()`; // (the last: the long words)
      try {
        await viewport(page, { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await page.eval(`document.getElementById("meter").click()`);
        await page.until(`!document.getElementById("aside").hidden && document.getElementById("bg-line")`, "1280, the right panel open: the line's task cell");
        expect(await page.eval(ends)).toEqual([true, true, true, true]);
        await viewport(page, { width: 1935, height: 900, deviceScaleFactor: 1, mobile: false });
        await page.until(`innerWidth === 1935 && document.getElementById("bg-line")`, "1935: the cell");
        expect(await page.eval(ends)).toEqual([true, true, true, true]);
        await page.eval(`document.getElementById("meter").click()`);
        await page.until(`document.getElementById("aside").hidden && !document.getElementById("bg-line")`, "the right panel closed: the column again, no cell");
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await page.until(`innerWidth === 390 && document.getElementById("bg-line")`, "a phone's line");
        expect(await page.eval(ends)).toEqual([true, true, true, false]);
        expect(await page.eval(`[document.querySelector("#bg-line b").textContent, document.getElementById("bg-line").getBoundingClientRect().height >= 44]`)).toEqual(["1", true]);
        // a press: the panel on this session's tasks, the row's preview its last lines
        await page.eval(`document.getElementById("bg-line").click()`);
        await page.until(`!document.getElementById("bg-panel").hidden && ${layers(1)} && /col\\d/.test((document.querySelector("#bg-list .bg-row-tail") || {}).textContent || "")`, "the panel, the row's preview", 10000);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("bg-panel").hidden && ${layers(0)}`, "the panel closed");
      } finally { await viewport(page, null); }
      await page.until(`innerWidth > 899`, "the desktop size");
      await postFromPage(page, `/api/sessions/${own}/background/stop`, { id: await page.eval<string>(`document.querySelector('#lp .lp-cmd[data-kind="bg"]').dataset.task`) });
      await page.until(`document.getElementById("lp").hidden && !document.getElementById("app").dataset.lp`, "none once it stopped", 20000);
      await page.eval(`localStorage.removeItem("piayn.linkedPanel")`);
    },
  },
] satisfies E2EStep[];
