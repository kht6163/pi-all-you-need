// Stage 9.9b (D465, D481; design 9.8 F8, mockup d4): the Changes view is #aside's tab "changes", beside the chat — not a
// modal. The module makes its own git repository (a.txt changed, b.txt new) and a session in it: the header button opens
// the tab; #app is not inert, the composer can be clicked beside it (nothing covers the chat's left), #changes (its open
// mark) shows, the focus is in #aside. A row opens its diff, whose lines carry their side and numbers (the places'
// line decorator's hold); Revert on b.txt goes through #confirm (#cf-ok) and the list keeps a.txt; Esc closes the tab,
// #aside hides and the focus goes back to the button. Its last step removes the project (rule 11). Old code: the modal
// (#app inert, no #aside tab). (Stage 10.1r, review R100 fix 1) the tab open at 1280 and 1440, the bar narrow (352 and
// 512 px): its ⋯, status and Changes stay in it, the status word one line, the bar not overflowing, the title some room
// (what gives way: the project's name and the branch, then the meter's token words) — the session answered once, so
// the meter shows its words. Old code: ⋯, the status and Changes past the bar's right end, "Idle" on two lines.
import { expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, postFromPage, viewport, type E2EStep } from "../helpers/e2e.ts";

let made: { pid: string } | undefined;
const H = (base: string) => ({ origin: base, "content-type": "application/json" });
const ROWS = `[...document.querySelectorAll("#ch-body .ch-row .ch-path")].map((n) => n.textContent)`;

export default [
  {
    name: "changes-tab (Stage 9.9b): the header button opens #aside's Changes tab beside the chat (#app not inert); a diff's lines marked; Revert via #confirm; Esc gives the focus back",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const repo = join(ctx.tmp, "ct-repo"), gitHome = join(ctx.tmp, "ct-home");
      for (const d of [repo, gitHome]) mkdirSync(d, { recursive: true });
      writeFileSync(join(repo, "a.txt"), "one\ntwo\nthree\n");
      const git = (...args: string[]) => {
        const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: repo, env: { ...process.env, HOME: gitHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      };
      for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]]) git(...a);
      writeFileSync(join(repo, "a.txt"), "one\n2\nthree\n");
      writeFileSync(join(repo, "b.txt"), "new\n");
      const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H(base), body: JSON.stringify({ path: repo }) })).json() as any;
      const pid = String(p.project?.id ?? p.id);
      made = { pid };
      await page.eval(`(window.__ctId = undefined, __piayn.loadProjects().then(() => __piayn.newSession(${JSON.stringify(pid)})).then((id) => { window.__ctId = id || "none"; }), true)`);
      await page.until(`!!window.__ctId && __piayn.current === window.__ctId`, "a session in the repository open");
      const sid = await page.eval<string>(`window.__ctId`);
      expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: "hello changes" })).toBe(202);
      await page.until(`!__piayn.busy && !document.getElementById("meter").hidden && document.getElementById("meter-tokens").textContent !== ""`, "the answer, the meter with its words", 15000);
      await page.until(`!document.getElementById("changes-btn").hidden && document.getElementById("changes-count").textContent === "2"`, "the button with its count");
      await page.eval(`document.getElementById("changes-btn").focus(); document.getElementById("changes-btn").click()`);
      await page.until(`!document.getElementById("changes").hidden && !document.getElementById("aside").hidden && document.querySelectorAll("#aside #ch-body .ch-row").length === 2`, "the tab with its rows");
      const look = await page.eval<Record<string, unknown>>(`(() => {
        const a = document.getElementById("aside").getBoundingClientRect(), f = document.getElementById("text").getBoundingClientRect();
        const x = Math.max(f.left + 8, 1), y = f.top + f.height / 2, hit = document.elementFromPoint(x, y);
        return { inert: document.getElementById("app").inert, tab: document.getElementById("aside-tab-changes").getAttribute("aria-selected"),
          focusIn: document.getElementById("aside").contains(document.activeElement), right: Math.round(innerWidth - a.right) <= 16,
          beside: a.left > 200, composer: !!hit && (hit.id === "text" || !!hit.closest("#form")), modal: document.querySelectorAll("#root > .confirm:not([hidden])").length,
          wide: a.width > 400 };
      })()`);
      expect(look).toEqual({ inert: false, tab: "true", focusIn: true, right: true, beside: true, composer: true, modal: 0, wide: true });
      expect(await page.eval(ROWS)).toEqual(["a.txt", "b.txt"]);
      // (R100 fix 1) the bar beside the open panel keeps ⋯, the status and Changes in it
      try {
        for (const [width, height] of [[1280, 800], [1440, 900]] as const) {
          await viewport(page, { width, height, deviceScaleFactor: 1, mobile: false });
          await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
          const bar = await page.eval<Record<string, unknown>>(`(() => {
            const top = document.querySelector(".topbar"), b = top.getBoundingClientRect();
            const inBar = (n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.left >= b.left - 1 && r.right <= b.right + 1; };
            const lines = (n) => { const r = document.createRange(); r.selectNodeContents(n); return new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top))).size; };
            return { width: ${width}, narrow: b.width < 600, more: inBar(document.getElementById("top-more")), status: inBar(document.querySelector(".status-pill")),
              changes: inBar(document.getElementById("changes-btn")), ring: inBar(document.getElementById("meter")), over: top.scrollWidth - top.clientWidth,
              statusLines: lines(document.getElementById("status")), title: document.getElementById("title-btn").getBoundingClientRect().width >= 40 };
          })()`);
          expect(bar).toEqual({ width, narrow: true, more: true, status: true, changes: true, ring: true, over: 0, statusLines: 1, title: true });
        }
      } finally {
        await viewport(page, null);
      }
      // a row: its diff, each line with its side and numbers, the number cells focusable by a click
      await page.eval(`[...document.querySelectorAll("#ch-body .ch-row")].find((b) => b.textContent.includes("a.txt")).click()`);
      await page.until(`document.querySelectorAll("#ch-body .diff .ln").length >= 4`, "a.txt's diff");
      expect(await page.eval(`[...document.querySelectorAll("#ch-body .diff .ln")].map((l) => [l.dataset.side, l.dataset.lnOld || "", l.dataset.lnNew || "", [...l.querySelectorAll(".no")].every((n) => n.tabIndex === -1)])`)).toEqual([
        ["new", "1", "1", true], ["old", "2", "", true], ["new", "", "2", true], ["new", "3", "3", true],
      ]);
      // Backspace back to the list; b.txt reverted through #confirm (#cf-ok): the list keeps a.txt
      await page.key("Backspace", "Backspace", 8);
      await page.until(`document.getElementById("ch-back").hidden && document.querySelectorAll("#ch-body .ch-row").length === 2`, "back to the list");
      await page.eval(`[...document.querySelectorAll("#ch-body .ch-row")].find((b) => b.textContent.includes("b.txt")).click()`);
      await page.until(`!document.getElementById("ch-revert").hidden`, "b.txt's Revert");
      await page.eval(`document.getElementById("ch-revert").click()`);
      await page.until(`!document.getElementById("confirm").hidden && !!document.getElementById("cf-ok")`, "the confirmation");
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`document.getElementById("confirm").hidden && document.getElementById("ch-back").hidden && JSON.stringify(${ROWS}) === '["a.txt"]'`, "reverted: the list with a.txt");
      expect(await page.eval(`[document.getElementById("app").inert, !document.getElementById("aside").hidden]`)).toEqual([false, true]);
      // Esc closes the tab; the focus back on the button
      await page.eval(`document.getElementById("ch-body").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("changes").hidden && document.getElementById("aside").hidden && ${layers(0)}`, "the tab closed");
      expect(await page.eval(`document.activeElement && document.activeElement.id`)).toBe("changes-btn");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "changes-tab: the project goes (rule 11)",
    async run(ctx) {
      const { page } = ctx;
      if (!made) return;
      const { pid } = made;
      const base = ctx.fragSrv.base;
      await page.until(`!__piayn.busy && !__piayn.sending`, "the page idle");
      await page.eval(`(window.__ctId = undefined, __piayn.newSession(__piayn.projects.find((p) => p.id !== ${JSON.stringify(pid)} && p.available !== false).id).then((id) => { window.__ctId = id || "none"; }), true)`);
      await page.until(`!!window.__ctId && __piayn.current === window.__ctId && __piayn.sessionProjects[__piayn.current] !== ${JSON.stringify(pid)}`, "a session of another project open");
      await page.until(`__piayn.changeLooks.size === 0`, "the page's Changes counts answered");
      const r = await fetch(`${base}/api/projects/${pid}/remove`, { method: "POST", headers: H(base), body: JSON.stringify({ sessions: "delete" }) });
      expect(r.status).toBe(200);
      made = undefined;
      await page.eval(`__piayn.loadProjects().then(__piayn.renderSessions)`);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
