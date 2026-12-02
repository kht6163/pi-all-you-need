// Stage 6.8g (wave 6.8 U1): a new session in a project while one is on its way there sends nothing more — the
// project's "+", New session, Alt N and the project menu's entry all give the one POST /api/sessions (a slow SSH
// project's worktree took seconds and each click made a session). The page's fetch holds the POST (not DevTools'
// Fetch: its pattern cannot tell the POST from the list's GET of the same path).
import { expect } from "bun:test";
import { freshSession, type E2EStep } from "../helpers/e2e.ts";

const HOLD = `(() => {
  window.__nbPosts = 0; window.__nbFetch = window.fetch;
  let go; window.__nbGate = new Promise((r) => { go = r; }); window.__nbGo = go;
  window.fetch = (u, o) => {
    if (String(u) === "/api/sessions" && o && o.method === "POST") { window.__nbPosts++; return window.__nbGate.then(() => window.__nbFetch(u, o)); }
    return window.__nbFetch(u, o);
  };
})()`;
const UNHOLD = `(() => { if (window.__nbGo) window.__nbGo(); if (window.__nbFetch) window.fetch = window.__nbFetch; })()`;

export default [
  {
    name: "one new session per project at a time (Stage 6.8g): repeated clicks send one POST",
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const pid = await page.eval<string>(`currentProjectId()`);
      const head = `document.querySelector('#sessions .proj-head[data-project="${pid}"]')`;
      const plus = `${head}.querySelector(".proj-plus")`;
      const before = await page.eval<number>(`sessionList.filter((s) => s.projectId === ${JSON.stringify(pid)}).length`);
      await page.eval(`document.querySelector('.seg-btn[data-side="projects"]').click()`);
      await page.until(`!!${head} && !!${plus}`, "the project's header in the Projects view");
      await page.eval(HOLD);
      try {
        await page.eval(`${plus}.click()`);
        await page.until(`window.__nbPosts === 1`, "the first POST");
        // the same project again: "+", New session, Alt N (its target is the open session's project) and the menu's
        // entry — no second POST
        await page.eval(`(() => {
          ${plus}.click();
          document.getElementById("new").click();
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "n", code: "KeyN", altKey: true, bubbles: true, cancelable: true }));
        })()`);
        await page.eval(`document.getElementById("new-pick").click()`);
        const opt = `document.querySelector('#project-menu .proj-opt[data-project="${pid}"]')`;
        await page.until(`!document.getElementById("project-menu").hidden && !!${opt}`, "the project menu");
        await page.eval(`${opt}.click()`);
        await page.eval(`new Promise((r) => setTimeout(r, 300))`);
        expect(await page.eval<[number, string]>(`[window.__nbPosts, current]`)).toEqual([1, sid]);
        // the POST lands: the one new session opens
        await page.eval(`window.__nbGo()`);
        await page.until(`current !== ${JSON.stringify(sid)} && sessionList.some((s) => s.id === current)`, "the new session open");
        expect(await page.eval<number>(`window.__nbPosts`)).toBe(1);
        expect(await page.eval<number>(`sessionList.filter((s) => s.projectId === ${JSON.stringify(pid)}).length`)).toBe(before + 1);
      } finally {
        await page.eval(UNHOLD).catch(() => {});
        await page.eval(`document.querySelector('.seg-btn[data-side="recent"]').click()`).catch(() => {});
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
