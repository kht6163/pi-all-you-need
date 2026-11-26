// Stage 3.9v (D180): background tasks in the browser (public/app.d/background.js). The stub model starts a task with the
// background tool (from a codemode script, 4.1j); "N in background" shows under the composer and the session row gets
// its mark; the pill opens the panel, whose list shows the task; choosing it shows its output growing while the command prints (live: the session's
// `bg-output` events), Stop ends it (the pill goes); "Running now" lists every session's running tasks; on a 360 px phone
// the output takes the panel and Back returns to the list; a task that ends by itself is a card in the transcript; two
// that end together are one message, a card each in one group (Stage 4.3a), under a title line with how many ended and
// a badge with how many failed (Stage 4.6f, D217; the first card in its box). Runs on the fragment server (its seeded
// project's sandbox); nothing it leaves runs on (every task is stopped or ends). (Stage 5.5p, D289) Tab stays in the
// panel, as in the other sheets over the app.
import { expect } from "bun:test";
import { freshSession, layers, submit, tabStaysIn, tr, type E2EStep } from "../helpers/e2e.ts";

// (Stage 4.1j, D198: with code mode on, the default, background is for scripts only: a codemode script starts it)
const START = (command: string) => `STUB_CODE:return await tools.background(${JSON.stringify({ action: "start", command })})`;
/** The ticks the output view shows now (the highest n of "tick<n>"). */
const TICKS = `Math.max(0, ...[...(document.getElementById("bg-pre").textContent.matchAll(/tick(\\d+)/g))].map((m) => Number(m[1])))`;
let sid = "";

export default [
  {
    name: "background (Stage 3.9v): the pill, the panel's list, live output while it prints, Stop",
    timeout: 60000,
    async run(ctx) {
      sid = await freshSession(ctx);
      const { page } = ctx;
      await submit(page, START("for i in $(seq 1 200); do echo tick$i; sleep 0.1; done"));
      await page.until(`!document.getElementById("bg-pill").hidden && /1/.test(document.getElementById("bg-pill").textContent)`, "the pill", 20000);
      await page.until(`document.querySelector('#sessions .s-row[data-id="${sid}"] .s-bg')`, "the row's mark");
      await page.eval(`document.getElementById("bg-pill").click()`);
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
      await page.until(`document.getElementById("bg-pill").hidden`, "the pill gone");
      await page.until(`!document.querySelector('#sessions .s-row[data-id="${sid}"] .s-bg')`, "the row's mark gone");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("bg-panel").hidden && ${layers(0)}`, "the panel closed");
      // (Stage 4.9l, D256) a person's stop of a notify task is told to the agent: its card says who stopped it
      const byPerson = await tr(page, "bg.status.stoppedByPerson");
      await page.until(`[...document.querySelectorAll("#col details.bg-card")].some((c) => c.querySelector(".badge").textContent === ${JSON.stringify(byPerson)})`, "the person's stop told", 20000);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "background (Stage 3.9v): on a 360 px phone the output takes the panel, Back returns; a task's end is a card",
    timeout: 60000,
    async run(ctx) {
      const { page } = ctx;
      await submit(page, START("echo card-line; sleep 1.5; exit 2"));
      await page.until(`!document.getElementById("bg-pill").hidden`, "the pill");
      try {
        await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });
        await page.eval(`document.getElementById("bg-pill").click()`);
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
        await page.send("Emulation.clearDeviceMetricsOverride", {});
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
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "background (Stage 4.3a, 4.6f): tasks that end together are one message, a card each drawn as one group under a title line",
    timeout: 60000,
    async run(ctx) {
      const { page } = ctx;
      // (Stage 4.7v) b ends right after a, by a's mark, not by sleeping 0.2 s longer: under load b's sleep could start
      // that much sooner than a's, and the cards came in the other order (they go in the order the tasks ended)
      const mark = `.e2e-bg-a-${Date.now()}`;
      const two = `STUB_CODE:await tools.background(${JSON.stringify({ action: "start", command: `sleep 1; echo group-a; : > ${mark}` })}); return await tools.background(${JSON.stringify({ action: "start", command: `i=0; while [ ! -e ${mark} ] && [ $i -lt 400 ]; do sleep 0.05; i=$((i+1)); done; rm -f ${mark}; echo group-b; exit 1` })})`;
      await submit(page, two);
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
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "background (Stage 4.9k): Settings > Extensions > Background's quiet limit is a listbox; a pick saves it",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const trigger = `document.querySelector('#se-list [data-ext="background"] [data-ui-key="bg-quiet"]')`;
      let reset = 0;
      try {
        await page.eval(`openSettings("extensions")`);
        await page.until(`!document.getElementById("settings").hidden && ${trigger} && !${trigger}.disabled`, "the background card's quiet listbox, loaded");
        expect(await page.eval(`${trigger}.querySelector(".smc-select-value").textContent`)).toBe(await tr(page, "bg.quietHours", { count: 1 }));
        await page.eval(`${trigger}.click()`);
        await page.until(`document.querySelector('#se-list .smc-listbox [role="option"][data-value="0"]')`, "the listbox open");
        expect(await page.eval(`[...document.querySelectorAll('#se-list .smc-listbox [role="option"]')].map((o) => o.dataset.value)`)).toEqual(["0", "15", "30", "60", "120", "240", "480"]);
        await page.eval(`document.querySelector('#se-list .smc-listbox [role="option"][data-value="0"]').click()`);
        const never = await tr(page, "bg.quietNever");
        await page.until(`${trigger} && ${trigger}.querySelector(".smc-select-value").textContent === ${JSON.stringify(never)} && !document.querySelector('#se-list .smc-listbox')`, "saved: never");
        expect(await page.eval(`fetch("/api/background").then((r) => r.json()).then((j) => j.quietMinutes)`)).toBe(0);
      } finally {
        reset = await page.eval<number>(`fetch("/api/background", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ quietMinutes: 60 }) }).then((r) => r.status)`).catch(() => 0);
        await page.eval(`document.getElementById("st-close").click()`).catch(() => {});
      }
      expect(reset).toBe(200);
      await page.until(`document.getElementById("settings").hidden && ${layers(0)}`, "settings closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "background (Stage 5.5p, D289): Tab stays in the panel: past its last stop to the first, Shift+Tab back to the last",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.eval(`openBg("all")`);
      await page.until(`!document.getElementById("bg-panel").hidden && ${layers(1)} && document.activeElement === document.getElementById("bg-close")`, "the panel, Close focused");
      await tabStaysIn(page, "#bg-panel .bg-pnl");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("bg-panel").hidden && ${layers(0)}`, "closed");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
