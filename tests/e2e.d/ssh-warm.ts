// Stage 6.8m (wave 6.8 U2, D366): the page asks the server to open SSH connections ahead (public/app.d/ssh-warm.js).
// The project menu opening with an SSH project in it sends POST /api/ssh/warm with that project's host (an unusable
// one's not), once a minute per host from the tab; a session of an SSH project opening sends its host. The step gives
// the page made-up SSH projects (rows as the server sends them: host {id, name}) and counts the page's own requests
// (its fetch wrapped); the fragment server's switch is off, so the server starts nothing and answers 200 (no console
// error). The made-up rows go at the end.
import { expect } from "bun:test";
import { freshSession, layers, type E2EStep } from "../helpers/e2e.ts";

const SPY = `(() => {
  window.__swPosts = []; window.__swFetch = window.fetch;
  window.fetch = (u, o) => {
    if (String(u) === "/api/ssh/warm" && o && o.method === "POST") window.__swPosts.push(JSON.parse(o.body).hosts);
    return window.__swFetch(u, o);
  };
})()`;
const UNSPY = `(() => { if (window.__swFetch) window.fetch = window.__swFetch; })()`;
const FAKE = (id: string, host: string, available = true) => ({ id, path: `/srv/${id}`, display: `far:~/${id}`, name: id, color: null, createdAt: 1, lastUsed: 1, defaultModel: null, host: { id: host, name: "far" }, available, ...(available ? {} : { reason: "ssh_unreachable" }) });
const MENU = `document.getElementById("project-menu")`;

export default [
  {
    name: "ssh-warm (Stage 6.8m): the project menu opening asks for its SSH projects' hosts (once a minute), a session of one asks for its host",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const fakes = [FAKE("pswarmfake1", "hswarmfake1"), FAKE("pswarmfake2", "hswarmfake2", false), FAKE("pswarmfake3", "hswarmfake3")];
      // (openProjectMenu's loadProjects may take them out again: put back before each opening)
      const add = () => page.eval(`(() => { for (const f of ${JSON.stringify(fakes)}) if (!__piayn.projects.some((p) => p.id === f.id)) __piayn.projects.push(f); return true; })()`);
      await add();
      await page.eval(SPY);
      try {
        await page.eval(`document.getElementById("new-pick").click()`);
        await page.until(`!${MENU}.hidden && window.__swPosts.length === 1`, "the menu open, one warm-up asked");
        expect(await page.eval<string[][]>(`window.__swPosts`)).toEqual([["hswarmfake1", "hswarmfake3"]]); // (not the unusable one's)
        // closed and opened again within the minute: nothing more
        await page.eval(`document.getElementById("new-pick").click()`);
        await page.until(`${MENU}.hidden && ${layers(0)}`, "the menu closed");
        await add();
        await page.eval(`document.getElementById("new-pick").click()`);
        await page.until(`!${MENU}.hidden && !!${MENU}.querySelector('[data-project="pswarmfake1"]')`, "the menu open again, the SSH project in it");
        await page.eval(`new Promise((r) => setTimeout(r, 200))`);
        expect(await page.eval<number>(`window.__swPosts.length`)).toBe(1);
        await page.eval(`document.getElementById("new-pick").click()`);
        await page.until(`${MENU}.hidden && ${layers(0)}`, "the menu closed");
        // a session of an SSH project opens (its row named that project): its host, once
        await add();
        await page.eval(`(() => {
          const row = __piayn.knownSessions().find((s) => s.id === __piayn.current), was = row.projectId;
          window.__swForget = (__piayn.sshWarmedAt.delete("hswarmfake1"), () => { row.projectId = was; });
          row.projectId = "pswarmfake1";
          __piayn.sshWarmSession(__piayn.current);
          __piayn.sshWarmSession(__piayn.current);
          window.__swForget();
        })()`);
        await page.until(`window.__swPosts.length === 2`, "the session's host asked");
        expect(await page.eval<string[][]>(`window.__swPosts`)).toEqual([["hswarmfake1", "hswarmfake3"], ["hswarmfake1"]]);
        // the server answered each (200, nothing started: the switch is off here)
        expect(await page.eval<unknown>(`window.__swFetch("/api/ssh/warm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hosts: ["hswarmfake1"] }) }).then((r) => r.json().then((j) => [r.status, j]))`)).toEqual([200, { ok: true, started: [] }]);
      } finally {
        await page.eval(UNSPY).catch(() => {});
        await page.eval(`(() => { for (let i = projects.length - 1; i >= 0; i--) if (/^pswarmfake/.test(__piayn.projects[i].id)) __piayn.projects.splice(i, 1); __piayn.sshWarmedAt.clear(); __piayn.renderSessions(); })()`).catch(() => {});
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
