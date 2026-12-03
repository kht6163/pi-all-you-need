// Stage 6.8g–6.8h (wave 6.8 U1): a new session in a project while one is on its way there sends nothing more — the
// project's "+", New session, Alt N and the project menu's entry all give the one POST /api/sessions (a slow SSH
// project's worktree took seconds and each click made a session; 6.8g); meanwhile those controls say so (aria-busy, a
// turning ring, a still one with reduced motion) and after about a second the notice line names the project (6.8h).
// The page's fetch holds the POST (not DevTools' Fetch: its pattern cannot tell the POST from the list's GET of the
// same path).
import { expect } from "bun:test";
import { freshSession, tr, type E2EStep } from "../helpers/e2e.ts";

const HOLD = `(() => {
  window.__nbPosts = 0; window.__nbFetch = window.fetch;
  let go; window.__nbGate = new Promise((r) => { go = r; }); window.__nbGo = go;
  window.fetch = (u, o) => {
    if (String(u) === "/api/sessions" && o && o.method === "POST") { window.__nbPosts++; return window.__nbGate.then(() => window.__nbFetch(u, o)); }
    return window.__nbFetch(u, o);
  };
})()`;
const UNHOLD = `(() => { if (window.__nbGo) window.__nbGo(); if (window.__nbFetch) window.fetch = window.__nbFetch; })()`;
const NOTICE = `document.getElementById("notice")`;

export default [
  {
    name: "one new session per project at a time (Stage 6.8g–6.8h): repeated clicks send one POST; the controls show it working, the notice names the project",
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const pid = await page.eval<string>(`__piayn.currentProjectId()`);
      const name = await page.eval<string>(`__piayn.projectLabel(__piayn.projectById(${JSON.stringify(pid)}))`);
      const head = `document.querySelector('#sessions .proj-head[data-project="${pid}"]')`;
      const plus = `${head}.querySelector(".proj-plus")`;
      const creating = await tr(page, "project.creating", { name });
      const before = await page.eval<number>(`__piayn.sessionList.filter((s) => s.projectId === ${JSON.stringify(pid)}).length`);
      await page.eval(`document.querySelector('.seg-btn[data-side="projects"]').click()`);
      await page.until(`!!${head} && !!${plus}`, "the project's header in the Projects view");
      await page.eval(HOLD);
      try {
        // the first click: the POST goes and the "+" turns at once (same task); the notice waits about a second
        expect(await page.eval<[boolean, string | null]>(`(() => { window.__nbAt = performance.now(); ${plus}.click(); return [${NOTICE}.hidden, ${plus}.getAttribute("aria-busy")]; })()`)).toEqual([true, "true"]);
        await page.until(`!${NOTICE}.hidden && ${NOTICE}.textContent === ${JSON.stringify(creating)}`, "the notice naming the project");
        expect(await page.eval<number>(`performance.now() - window.__nbAt`)).toBeGreaterThanOrEqual(900);
        expect(await page.eval<number>(`window.__nbPosts`)).toBe(1);
        // a ring that turns; with reduced motion it stands still
        expect(await page.eval<string>(`getComputedStyle(${plus}.querySelector(".i")).animationName`)).toBe("spin");
        await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        await page.until(`getComputedStyle(${plus}.querySelector(".i")).animationName === "none"`, "no turning with reduced motion");
        await page.send("Emulation.setEmulatedMedia", { features: [] });
        // New session's target is the open session's project: busy too
        expect(await page.eval<string | null>(`document.getElementById("new").getAttribute("aria-busy")`)).toBe("true");
        // the same project again: "+", New session, Alt N and the menu's entry (built while the POST is on its way:
        // busy too) — no second POST
        await page.eval(`(() => {
          ${plus}.click();
          document.getElementById("new").click();
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "n", code: "KeyN", altKey: true, bubbles: true, cancelable: true }));
        })()`);
        await page.eval(`document.getElementById("new-pick").click()`);
        const opt = `document.querySelector('#project-menu .proj-opt[data-project="${pid}"]')`;
        await page.until(`!document.getElementById("project-menu").hidden && !!${opt}`, "the project menu");
        expect(await page.eval<string | null>(`${opt}.getAttribute("aria-busy")`)).toBe("true");
        await page.eval(`${opt}.click()`);
        await page.eval(`new Promise((r) => setTimeout(r, 300))`);
        expect(await page.eval<[number, string]>(`[window.__nbPosts, __piayn.current]`)).toEqual([1, sid]);
        // a list redraw keeps the "+" busy
        await page.eval(`__piayn.renderSessions()`);
        expect(await page.eval<string | null>(`${plus}.getAttribute("aria-busy")`)).toBe("true");
        // the POST lands: the one new session opens, the controls and the notice let go
        await page.eval(`window.__nbGo()`);
        await page.until(`__piayn.current !== ${JSON.stringify(sid)} && __piayn.sessionList.some((s) => s.id === __piayn.current) && !!${plus} && !${plus}.hasAttribute("aria-busy") && !document.getElementById("new").hasAttribute("aria-busy")`, "the new session open, nothing busy");
        expect(await page.eval<boolean>(`${NOTICE}.hidden || ${NOTICE}.textContent !== ${JSON.stringify(creating)}`)).toBe(true);
        expect(await page.eval<number>(`window.__nbPosts`)).toBe(1);
        expect(await page.eval<number>(`__piayn.sessionList.filter((s) => s.projectId === ${JSON.stringify(pid)}).length`)).toBe(before + 1);
      } finally {
        await page.send("Emulation.setEmulatedMedia", { features: [] }).catch(() => {});
        await page.eval(UNHOLD).catch(() => {});
        await page.eval(`document.querySelector('.seg-btn[data-side="recent"]').click()`).catch(() => {});
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
