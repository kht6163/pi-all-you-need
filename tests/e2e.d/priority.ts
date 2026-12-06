// Stage 4.1e (D193): the session list's Priority view (Stage 10.0a, D468, Q9: Recent's state zones, the tab gone). A session whose run waits on an Ask card is in Needs you (its
// line says the question, the view tab counts it); Answer unfolds its card in the row, a pick and Send answer take it
// out of Needs you (into Ready to read: its run ended unseen); Mark all read moves it to Quiet. At 390 px the drawer's
// list fits the screen. The module puts the side view back to Recent.
// Stage 4.6e (D216; D204 had no browser step): while a subagent works (the stub spawns one that sleeps), its parent's
// row has the linked mark (rowMark "linked") in Recent and in Priority's Working, and the tab title and the favicon count
// it as working ("● ", the busy favicon), also once another session is open; marked unread from its row's menu it stays
// linked, moves to Ready to read at once (app.d/session-ctx.js draws the view again) and is counted unread too ("(1) ● ",
// the unread favicon), its menu says Mark read (the marks stay rowStatus's); Mark read puts it back in Working; the
// subagent stopped, the mark and the "●" go. Every other session is
// marked read first and none may work (the counts are the whole list's); the step stops the subagent, takes the hand
// mark off and puts the view back to Recent in any case.
import { expect } from "bun:test";
import { freshSession, postFromPage, submit, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

const ASK = `STUB_TOOL:ask ${JSON.stringify({ questions: [{ header: "Scope", question: "How far should the cleanup go?", options: [{ label: "Small" }, { label: "Big" }] }] })}`;
// (Stage 10.0a, D468, Q9) the zones are Recent's: a zone's head (.prio-group), then a day's (.group) starts the quiet rows
const IN = (group: string, sid: string) => `(() => { let g = ""; for (const n of document.getElementById("sessions").children) { if (n.classList.contains("prio-group")) g = n.dataset.group; else if (n.classList.contains("group")) g = "quiet"; else if (n.dataset.id === ${JSON.stringify(sid)}) return g === ${JSON.stringify(group)}; } return false; })()`;

export default [
  {
    name: "priority (Stage 4.1e): Needs you with the question and the tab count; Answer in the row; Ready to read; Mark all read",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const asker = await freshSession(ctx);
      await submit(page, ASK);
      await page.until(`document.querySelector("#ask-dock .ask-card")`, "the card shows", 15_000);
      // another session open: the asking one waits in the list
      await page.eval(`document.getElementById("new").click()`);
      await page.until(`location.hash.slice(1) !== ${JSON.stringify(asker)}`, "another session");
      await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
      await page.until(`document.querySelector("#sessions .prio-group") && ${IN("needs", asker)}`, "the asker in Needs you", 15_000);
      await page.until(`!document.getElementById("prio-count").hidden && Number(document.getElementById("prio-count").textContent) >= 1`, "the tab counts it");
      // (Stage 9.9x; Stage 10.0a: three tabs, the count in Recent's, a 248 px panel) the view tabs and the count show
      // whole, in every language (9.8d's margin cut them to "Re… Pro… Priority… Ar…")
      const lang = await page.eval<string>(`PiaynI18n.locale()`);
      try {
        for (const l of ["en", "ko", "ja", "zh-CN"]) {
          await page.eval(`PiaynI18n.setLocale(${JSON.stringify(l)}, { persist: false })`);
          await page.until(`PiaynI18n.locale() === ${JSON.stringify(l)} && document.querySelector('#side-view [data-side="recent"] > span').textContent === PiaynI18n.t("sidebar.recent")`, `the tabs in ${l}`);
          expect([l, await page.eval(`(() => { const c = document.getElementById("prio-count").getBoundingClientRect(), b = c && document.querySelector('#side-view [data-side="recent"]').getBoundingClientRect();
            return [[...document.querySelectorAll("#side-view .seg-btn")].filter((x) => x.scrollWidth > x.clientWidth).map((x) => x.dataset.side), c.width > 0 && c.right <= b.right + 0.5]; })()`)])
            .toEqual([l, [[], true]]);
        }
      } finally { await page.eval(`PiaynI18n.setLocale(${JSON.stringify(lang)}, { persist: false })`); }
      const SUB = `document.querySelector('#sessions .prio-sub[data-for="${asker}"]')`;
      expect(await page.eval<string>(`${SUB}.dataset.need`)).toBe("ask");
      await page.eval(`${SUB}.querySelector(".prio-answer").click()`);
      const CARD = `document.querySelector('#sessions .prio-ask[data-for="${asker}"] .ask-card')`;
      await page.until(`${CARD} && document.querySelector('#sessions .s-row[data-id="${asker}"] .s2').textContent.endsWith("How far should the cleanup go?")`, "the card unfolds in the row, its line says the question", 10_000);
      await page.eval(`${CARD}.querySelector('.ask-opt[data-label="Big"]').click()`);
      await page.eval(`${CARD}.querySelector(".ask-send").click()`);
      await page.until(IN("ready", asker), "answered: Ready to read", 15_000);
      expect(await page.eval<boolean>(`!document.querySelector('#sessions .prio-ask[data-for="${asker}"]')`)).toBe(true);
      await page.eval(`document.querySelector("#sessions .prio-read").click()`);
      await page.until(IN("quiet", asker), "Mark all read: Quiet");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "priority (Stage 4.1e): at 390 px the view fits the drawer; Recent stays",
    async run(ctx) {
      const { page } = ctx;
      await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`innerWidth === 390`, "phone width");
        await page.eval(`__piayn.setDrawer(true)`);
        await page.until(`document.querySelector("#sessions .s-row") && document.getElementById("sessions").getBoundingClientRect().width > 0`, "the drawer shows the view");
        expect(await page.eval<boolean>(`[...document.querySelectorAll("#sessions > *"), document.getElementById("side-view")].every((n) => n.getBoundingClientRect().right <= innerWidth + 0.5)`)).toBe(true);
        await page.eval(`__piayn.setDrawer(false)`);
      } finally { await viewport(page, null); }
      await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
      await page.until(`document.querySelector('#side-view [data-side="recent"]').getAttribute("aria-checked") === "true" && localStorage.getItem("piayn.sideView") !== "projects"`, "still Recent");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "priority (Stage 4.6e): a parent whose subagent works has the linked mark and counts as working in the tab title and favicon; marked unread it counts as unread too",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const parent = await freshSession(ctx);
      const ROW = `document.querySelector('#sessions .s-row[data-id="${parent}"]')`;
      const MARK = `(${ROW} && ${ROW}.dataset.state === "linked" && ${ROW}.querySelector(".s-state.linked"))`;
      // the tab as activityCounts should make it: "(N) " / "● " before the open session's title, the favicon's dot
      const TAB = (prefix: string, icon: string) => `document.title === ${JSON.stringify(prefix)} + (document.getElementById("title").textContent || "piayn") && document.getElementById("favicon").getAttribute("href") === ${JSON.stringify(icon ? `/favicon-${icon}.svg` : "/favicon.svg")}`;
      // nothing else counted: the other sessions read (an earlier module's answers), none at work
      await page.until(`(() => { for (const r of __piayn.knownSessions()) if (typeof r.endedAt === "number") __piayn.markSeen(__piayn.store(), __piayn.seen, r.id, r.endedAt); for (const id of [...__piayn.marked]) __piayn.markUnread(__piayn.store(), __piayn.marked, id, false); __piayn.syncRowStates(); return ${TAB("", "")}; })()`, "a quiet tab", 20_000);
      let child = "";
      try {
        const spawn = { action: "spawn", name: "e2e-linked", message: `STUB_BASH:sleep 45.${process.pid}${Date.now() % 100000}` };
        expect(await postFromPage(page, `/api/sessions/${parent}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify(spawn)}` })).toBe(202);
        await page.until(`document.querySelector("#col .sa-card[data-sid]")`, "the spawn card", 15_000);
        child = await page.eval<string>(`document.querySelector("#col .sa-card").dataset.sid`);
        // the parent's own run over, its child at work: the linked mark, "● " and the busy favicon (it is open: seen)
        await page.until(`${MARK} && ${TAB("● ", "busy")}`, "the linked mark, working in the tab", 15_000);
        expect(await page.eval<string>(`${ROW}.querySelector(".s-state").getAttribute("aria-label")`)).toBe(await tr(page, "sessions.linked"));
        // (Stage 4.6g) the parent's run end seen while it is open: the open session's own idle state draws the mark, the
        // list's event with its endedAt can land later (under load, seconds); left before that, the run counts unread
        // and the Mark unread below would mark it read
        await page.until(`__piayn.knownSessions().some((r) => r.id === ${JSON.stringify(parent)} && typeof r.endedAt === "number" && __piayn.seen[${JSON.stringify(parent)}] >= r.endedAt)`, "the parent's run end seen while it is open", 15_000);
        // another session open: the same; in Recent's zones, Working
        await page.eval(`document.getElementById("new").click()`);
        await page.until(`location.hash.slice(1) !== ${JSON.stringify(parent)} && ${MARK} && ${TAB("● ", "busy")}`, "another session, the parent still counted");
        await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
        await page.until(`${IN("working", parent)} && ${MARK}`, "Working, the linked mark");
        // Mark unread (its row's menu): still linked, Ready to read, "(1) ● " and the unread dot; the menu says Mark read
        const menu = async (want: string) => {
          await page.eval(`${ROW}.querySelector(".s-more").click()`);
          await page.until(`!document.getElementById("session-menu").hidden && document.querySelector('#session-menu [data-act="unread"]')`, "the row's menu");
          expect(await page.eval<string>(`document.querySelector('#session-menu [data-act="unread"]').textContent`)).toBe(await tr(page, want));
          await page.eval(`document.querySelector('#session-menu [data-act="unread"]').click()`);
        };
        await menu("menu.markUnread");
        await page.until(`${IN("ready", parent)} && ${MARK} && ${TAB("(1) ● ", "unread")}`, "marked unread: Ready to read, counted unread and working");
        await menu("menu.markRead");
        await page.until(`${IN("working", parent)} && ${MARK} && ${TAB("● ", "busy")} && localStorage.getItem("piayn.unread.${parent}") === null`, "read again");
        // the subagent stopped: no mark, no "●" (its report may run the parent once more: wait for the quiet)
        expect(await postFromPage(page, `/api/sessions/${child}/abort`, {})).toBe(200);
        child = "";
        await page.until(`${ROW} && !["linked", "busy"].includes(${ROW}.dataset.state || "") && !document.title.includes("●")`, "the subagent stopped: the mark and the dot gone", 20_000);
        expect(page.errors).toEqual([]);
      } finally {
        if (child) await postFromPage(page, `/api/sessions/${child}/abort`, {});
        await page.eval(`__piayn.markUnread(__piayn.store(), __piayn.marked, ${JSON.stringify(parent)}, false)`);
        await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
        await page.until(`document.querySelector('#side-view [data-side="recent"]').getAttribute("aria-checked") === "true"`, "Recent");
      }
    },
  },
] satisfies E2EStep[];
