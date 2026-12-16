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
// Stage 9.9e (D474-D476, D481; design 9.8 §6.1, mockup d4): commit from the Changes tab, in the same repository and
// session (Stage 11.7n: was tests/e2e.d/commit.ts, its own repository, session and removal step). The repository has an
// author in its config and a pre-commit hook; after the revert, b.txt and c.txt are new again: the tab's rows carry check
// boxes, all checked, the band says three files are picked and "Commit…" is its one filled button; c.txt is unchecked
// (two), Commit… opens the sheet (#app inert, the preview's files, the hooks line: the hook never runs), a message,
// Commit: the sheet closes, the band says "commit <short> made", the list keeps c.txt only and git has the commit (a.txt
// and b.txt, not c.txt; the hook's marker file not made). Undo: the three files are listed again and HEAD is back. Old
// code: no boxes.
import { expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, postFromPage, setValue, viewport, type E2EStep } from "../helpers/e2e.ts";

let made: { pid: string } | undefined;
/** The repository (its git) and the session in it, for the commit step. */
let repoOf: { git: (...args: string[]) => string; repo: string; marker: string; sid: string } | undefined;
const H = (base: string) => ({ origin: base, "content-type": "application/json" });
const ROWS = `[...document.querySelectorAll("#ch-body .ch-row .ch-path")].map((n) => n.textContent)`;
const BOX = (p: string) => `[...document.querySelectorAll("#ch-body .ch-item")].find((li) => li.querySelector(".ch-path").textContent === ${JSON.stringify(p)}).querySelector(".cmt-pick input")`;

export default [
  {
    name: "changes-tab (Stage 9.9b): the header button opens #aside's Changes tab beside the chat (#app not inert); a diff's lines marked; Revert via #confirm; Esc gives the focus back",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const base = ctx.fragSrv.base;
      const repo = join(ctx.tmp, "ct-repo"), gitHome = join(ctx.tmp, "ct-home"), marker = join(ctx.tmp, "ct-hook-ran");
      for (const d of [repo, gitHome]) mkdirSync(d, { recursive: true });
      writeFileSync(join(repo, "a.txt"), "one\ntwo\nthree\n");
      const git = (...args: string[]) => {
        const r = Bun.spawnSync(["git", "-c", "init.defaultBranch=main", ...args], { cwd: repo, env: { ...process.env, HOME: gitHome, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
        return r.stdout.toString().trim();
      };
      for (const a of [["init", "-q"], ["config", "user.name", "Cu Tester"], ["config", "user.email", "cu@example.com"], ["add", "-A"], ["commit", "-qm", "init"]]) git(...a);
      // (the commit step's: a hook that never runs)
      writeFileSync(join(repo, ".git", "hooks", "pre-commit"), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`);
      chmodSync(join(repo, ".git", "hooks", "pre-commit"), 0o755);
      writeFileSync(join(repo, "a.txt"), "one\n2\nthree\n");
      writeFileSync(join(repo, "b.txt"), "new\n");
      const p = await (await fetch(`${base}/api/projects`, { method: "POST", headers: H(base), body: JSON.stringify({ path: repo }) })).json() as any;
      const pid = String(p.project?.id ?? p.id);
      // (Stage 12.4m, D638: a repository with a commit asks by default) this folder, picked
      expect((await fetch(`${base}/api/projects/${pid}/worktree`, { method: "POST", headers: H(base), body: JSON.stringify({ env: "here" }) })).status).toBe(200);
      made = { pid };
      await page.eval(`(window.__ctId = undefined, __piayn.loadProjects().then(() => __piayn.newSession(${JSON.stringify(pid)})).then((id) => { window.__ctId = id || "none"; }), true)`);
      await page.until(`!!window.__ctId && __piayn.current === window.__ctId`, "a session in the repository open");
      const sid = await page.eval<string>(`window.__ctId`);
      repoOf = { git, repo, marker, sid };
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
      // (Stage 12.4n) each tab its own width: the agents' and the overview's back at --panel-w's default, Changes wide
      // again — measured when the tab row has drawn the new tab (a MutationObserver: before the tab's lazy body may have
      // come) and once it has drawn its body. Old code: the panel kept Changes' 640 px while the Changes body stayed in
      // the DOM (:root:has(#ch-panel)) — React keeps it until the next tab's body has come
      const asideW = `Math.round(document.getElementById("aside").getBoundingClientRect().width)`;
      const pick = (tab: string) => `new Promise((res) => { const b = document.getElementById("aside-tab-${tab}"); const mo = new MutationObserver(() => { if (b.getAttribute("aria-selected") === "true") { mo.disconnect(); res(${asideW}); } }); mo.observe(b, { attributes: true }); b.click(); })`;
      const widths: Record<string, number> = { changes: await page.eval<number>(asideW) };
      try {
        await page.eval(`__piayn.saChildren = [{ name: "ct-agent", id: "990001", status: "working", asked: "a task" }]`);
        for (const [tab, drawn] of [["agents", `#sa-tab`], ["overview", `#ov`]] as const) {
          await page.until(`!!document.getElementById("aside-tab-${tab}")`, `the ${tab} tab in the row`);
          widths[`${tab} picked`] = await page.eval<number>(pick(tab));
          await page.until(`!!document.querySelector("#aside-body ${drawn}")`, `the ${tab} tab's body`);
          await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
          widths[tab] = await page.eval<number>(asideW);
          await page.eval(`document.getElementById("aside-tab-changes").click()`);
          await page.until(`document.querySelectorAll("#aside #ch-body .ch-row").length === 2`, "Changes again");
          widths[`changes after ${tab}`] = await page.eval<number>(asideW);
        }
      } finally {
        await page.eval(`__piayn.saChildren = []`);
      }
      expect(widths).toEqual({ changes: 640, "agents picked": 320, agents: 320, "changes after agents": 640, "overview picked": 320, overview: 320, "changes after overview": 640 });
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
      // (Stage 12.5e) Revert while b.txt's diff is still under way (held until the step lets it go): the revert waits for
      // it. Old code: the revert POSTed at once, removed b.txt, and the diff's GET then found no change — a 404 in the
      // console (CI run 49472062610, a slow runner)
      await page.eval(`(() => { const f = window.fetch; window.__ctFetch = f; window.__ctRevert = undefined; window.__ctDiff = undefined;
        let go; window.__ctGo = new Promise((r) => { go = r; }); window.__ctLet = go;
        window.fetch = async (u, init) => {
          const s = String(u);
          if (s.includes("/changes/diff?path=b.txt")) { await window.__ctGo; const r = await f(u, init); window.__ctDiff = r.status; return r; }
          if (s.includes("/changes/revert")) { window.__ctRevert = "sent"; const r = await f(u, init); window.__ctRevert = "done"; return r; }
          return f(u, init);
        };
        return true; })()`);
      try {
        await page.eval(`[...document.querySelectorAll("#ch-body .ch-row")].find((b) => b.textContent.includes("b.txt")).click()`);
        await page.until(`!document.getElementById("ch-revert").hidden`, "b.txt's Revert");
        await page.eval(`document.getElementById("ch-revert").click()`);
        await page.until(`!document.getElementById("confirm").hidden && !!document.getElementById("cf-ok")`, "the confirmation");
        await page.eval(`document.getElementById("cf-ok").click()`);
        // the revert waiting (its button locked, nothing POSTed) — or, old code, POSTed and done
        await page.until(`window.__ctRevert === "done" || (document.getElementById("ch-revert").disabled && window.__ctRevert === undefined)`, "the revert waiting for the diff");
        await page.eval(`(window.__ctLet(), true)`);
        await page.until(`window.__ctRevert === "done" && window.__ctDiff !== undefined`, "the diff answered, the revert POSTed");
        expect(await page.eval(`window.__ctDiff`)).toBe(200);
      } finally {
        await page.eval(`(window.__ctLet && window.__ctLet(), window.__ctFetch && (window.fetch = window.__ctFetch), true)`);
      }
      await page.until(`document.getElementById("confirm").hidden && document.getElementById("ch-back").hidden && JSON.stringify(${ROWS}) === '["a.txt"]'`, "reverted: the list with a.txt");
      expect(await page.eval(`[document.getElementById("app").inert, !document.getElementById("aside").hidden]`)).toEqual([false, true]);
      // Esc closes the tab; the focus back on the button
      await page.eval(`document.getElementById("ch-body").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("changes").hidden && document.getElementById("aside").hidden && ${layers(0)}`, "the tab closed");
      expect(await page.eval(`document.activeElement && document.activeElement.id`)).toBe("changes-btn");
    },
  },
  {
    name: "changes-tab (Stage 9.9e): commit — the Changes tab's boxes pick two of three files, the sheet previews and commits them (no hook runs); the band says so; Undo lists the three again",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      if (!repoOf) throw new Error("no repository: the step before failed");
      const { git, repo, marker, sid } = repoOf;
      await page.until(`!__piayn.busy && __piayn.current === ${JSON.stringify(sid)}`, "the repository's session still open");
      const first = git("rev-parse", "HEAD");
      // every /commit request of this step counted while it is out (a GET when the tab opens, after the commit and after
      // the undo; POST preview, commit, undo): none may still be out when the project goes — its answer would be a 404,
      // a console error in the step after (CI run 49737139548). Old wait: >= 6 entries in the document's resource
      // timings — the steps before had left GETs of their own there (11.7n: one document and session for both), so it
      // held while the undo's GET was still out
      await page.eval(`(() => { const f = window.fetch; window.__cmFetch = f; window.__cmOut = 0; window.__cmHeld = 0; window.__cmHold = false;
        let go; window.__cmGo = new Promise((r) => { go = r; }); window.__cmLet = go;
        window.fetch = async (u, init) => {
          if (!/\\/api\\/sessions\\/[^/]+\\/commit$/.test(String(u))) return f(u, init);
          window.__cmOut++;
          try {
            if (window.__cmHold && (init?.method ?? "GET") === "GET") { window.__cmHeld++; await window.__cmGo; }
            return await f(u, init);
          } finally { window.__cmOut--; }
        };
        return true; })()`);
      try {
        writeFileSync(join(repo, "b.txt"), "new b\n");
        writeFileSync(join(repo, "c.txt"), "new c\n");
        // (no event says the folder changed: the count asked again, as a session's activity would)
        await page.until(`__piayn.changeLooks.size === 0`, "the page's Changes counts answered");
        await page.eval(`__piayn.refreshChangeCount(${JSON.stringify(sid)})`);
        await page.until(`!document.getElementById("changes-btn").hidden && document.getElementById("changes-count").textContent === "3"`, "the button with its count");
        await page.eval(`document.getElementById("changes-btn").click()`);
        await page.until(`document.querySelectorAll("#aside #ch-body .cmt-pick input").length === 3 && !!document.getElementById("cmt-open") && /main/.test(document.getElementById("cmt-text").textContent) && /3/.test(document.getElementById("cmt-text").textContent)`, "the rows' boxes and the band");
        expect(await page.eval(`[[...document.querySelectorAll("#ch-body .cmt-pick input")].map((i) => i.checked), document.getElementById("cmt-open").className, document.querySelectorAll("#ch-panel .pf .btn-primary").length]`)).toEqual([[true, true, true], "btn btn-primary", 1]);
        // c.txt out: two picked
        await page.eval(`${BOX("c.txt")}.click()`);
        await page.until(`!${BOX("c.txt")}.checked && /2/.test(document.getElementById("cmt-text").textContent)`, "two picked");
        await page.eval(`document.getElementById("cmt-open").click()`);
        await page.until(`!!document.getElementById("cmt-sheet") && !document.getElementById("cmt-sheet").hidden && !!document.getElementById("cmt-message") && document.getElementById("cmt-body").dataset.phase === "ready"`, "the sheet's preview");
        const sheet = await page.eval<Record<string, unknown>>(`({ inert: document.getElementById("app").inert, files: [...document.querySelectorAll(".cmt-files .cmt-path")].map((n) => n.textContent),
          hooks: !!document.querySelector(".cmt-hooks") && document.querySelector(".cmt-hooks").textContent.includes("pre-commit"), who: document.querySelector(".cmt-who .cmt-v")?.textContent })`);
        expect(sheet).toEqual({ inert: true, files: ["a.txt", "b.txt"], hooks: true, who: "Cu Tester <cu@example.com>" });
        await page.eval(setValue("#cmt-message", "Add b, fix a"));
        await page.until(`!document.getElementById("cmt-go").disabled`, "Commit enabled");
        await page.eval(`document.getElementById("cmt-go").click()`);
        await page.until(`document.getElementById("cmt-sheet").hidden && /[0-9a-f]{7}/.test(document.getElementById("cmt-text").textContent) && JSON.stringify(${ROWS}) === '["c.txt"]'`, "committed: the band's line, the list with c.txt");
        expect(await page.eval(`[document.getElementById("app").inert, !!document.getElementById("cmt-undo")]`)).toEqual([false, true]);
        expect(git("log", "-1", "--format=%s|%an")).toBe("Add b, fix a|Cu Tester");
        expect(git("show", "--name-only", "--format=", "HEAD").split("\n")).toEqual(["a.txt", "b.txt"]);
        expect(existsSync(marker)).toBe(false);
        // Undo: HEAD back, the three files listed again
        // (the undo's GET held until the wait below has seen it out)
        await page.eval(`(window.__cmHold = true)`);
        await page.eval(`document.getElementById("cmt-undo").click()`);
        await page.until(`!document.getElementById("cmt-undo") && document.querySelectorAll("#ch-body .ch-row").length === 3`, "undone: three files again");
        expect(git("rev-parse", "HEAD")).toBe(first);
        await page.until(`window.__cmHeld === 1`, "the undo's GET held");
        expect(await page.eval(`window.__cmOut`)).toBe(1);
        await page.eval(`(window.__cmLet(), true)`);
        await page.until(`window.__cmOut === 0`, "every commit request answered");
        await page.eval(`document.getElementById("ch-body").focus()`);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("aside").hidden && ${layers(0)}`, "the tab closed");
      } finally {
        await page.eval(`(window.__cmLet && window.__cmLet(), window.__cmFetch && (window.fetch = window.__cmFetch), true)`);
      }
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
    },
  },
] satisfies E2EStep[];
