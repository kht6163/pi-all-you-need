// Stage 3.5i: the Files tile's file viewer gives the focus back to the file's row after Esc although the tree was drawn
// again while the viewer was open (the root cause of the files tile e2e flake: under load the marks answer, git status
// in bwrap, came after the file opened and its renderTree replaced every row, so the viewer's opener was a detached
// row and the focus fell to <body>; since Stage 8.3f the rows are React's, keyed by path: the row stays). Here the marks answer is held in the page until the viewer is open, so the redraw
// comes after it every time. Runs on the fragment server (the tile asks for marks in any folder, a git repository or
// not), so the module also runs alone (`-t 'files:'`: ctx.srv had a project only after the main file's picker steps
// before Stage 4.6g);
// its folder fdir-race, made in the new session's project folder, is removed at the end, and fetch is restored.
// (Stage 5.0p) The viewer's Download: in its head (at 390 px too), the press asks with ?check=1 first, the link's bytes are
// the file's; a folder has none (fdir-dl, removed at the end; the browser's downloads denied meanwhile).
// Stage 5.0w (D272): the tile comes back with the session it was open in (A open, B with no record keeps it, closed in
// B, A open again, after a reload too); at 390 px it does not open by itself. The records are removed at the end.
import { expect } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, laterSession, layers, leave, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

const row = (p: string) => `[...document.querySelectorAll("#ft-tree .ft-row")].find((b) => b.dataset.path === ${JSON.stringify(p)})`;
/** Alt+E with the focus nowhere (the composer would keep the key). */
async function altE(ctx: E2ECtx): Promise<void> {
  await ctx.page.eval(`document.activeElement && document.activeElement.blur()`);
  for (const type of ["keyDown", "keyUp"]) await ctx.page.send("Input.dispatchKeyEvent", { type, key: "e", code: "KeyE", modifiers: 1, windowsVirtualKeyCode: 69 });
}

export default [
  {
    name: "files (Stage 3.5i): a tree drawn again while the viewer is open (a late marks answer): Esc gives the focus to the file's new row",
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx, base = ctx.fragSrv.base;
      // the new session's project folder (the most recent session's project: an earlier module's own one is gone)
      const s = ((await (await fetch(`${base}/api/sessions?all=1`)).json()) as { sessions: { id: string; projectId: string }[] }).sessions.find((x) => String(x.id) === sid);
      const proj = ((await (await fetch(`${base}/api/projects`)).json()) as { projects: { id: string; path: string }[] }).projects.find((x) => x.id === s?.projectId);
      if (!proj) throw new Error(`files: no project folder for session ${sid}`);
      const dir = join(proj.path, "fdir-race");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "r.txt"), "files race e2e\n");
      try {
        // GET …/tree/status waits for window.__ftRelease(); __ftMarked: the held answer has come back to the page
        await page.eval(`(() => {
          const real = window.fetch;
          let release;
          const gate = new Promise((r) => { release = r; });
          window.__ftRealFetch = real;
          window.__ftRelease = () => release();
          window.__ftMarked = false;
          window.fetch = (input, init) => /\\/tree\\/status(\\?|$)/.test(String(input))
            ? gate.then(() => real(input, init)).then((r) => { setTimeout(() => { window.__ftMarked = true; }, 0); return r; })
            : real(input, init);
        })()`);
        await altE(ctx);
        await page.until(`document.getElementById("files") && !document.getElementById("files").hidden && ${row("fdir-race")} && ${layers(1)}`, "the Files tile");
        expect(await page.eval<boolean>(`window.__ftMarked`)).toBe(false);
        await page.eval(`${row("fdir-race")}.click()`);
        await page.until(`${row("fdir-race/r.txt")} && ${row("fdir-race")}.getAttribute("aria-expanded") === "true"`, "the folder open");
        await page.eval(`(() => { const b = ${row("fdir-race/r.txt")}; window.__ftOld = b; b.focus(); b.click(); })()`);
        await page.until(`!document.getElementById("viewer").hidden && document.getElementById("fv-body").textContent.includes("files race e2e") && ${layers(2)}`, "the file in the viewer");
        // the marks come now: the tree is drawn again behind the viewer (Stage 8.3f: React keeps the row, keyed by its path)
        await page.eval(`window.__ftRelease()`);
        await page.until(`window.__ftMarked && window.__ftOld.isConnected && window.__ftOld === ${row("fdir-race/r.txt")}`, "the marks answered, the row kept");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("viewer").hidden && ${layers(1)}`, "the viewer closed");
        expect(await page.eval(`[document.activeElement.dataset.path, document.activeElement === ${row("fdir-race/r.txt")}, document.getElementById("files").hidden]`)).toEqual(["fdir-race/r.txt", true, false]);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("files").hidden && ${layers(0)}`, "the tile closed");
        expect(page.errors).toEqual([]);
      } finally {
        await page.eval(`(() => { if (window.__ftRelease) window.__ftRelease(); if (window.__ftRealFetch) window.fetch = window.__ftRealFetch; })()`);
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: "files (Stage 5.0p): the viewer's Download in its head (also at 390 px), asked first (?check=1), the bytes as they are; a folder has none",
    async run(ctx) {
      const sid = await laterSession(ctx);
      const { page } = ctx, base = ctx.fragSrv.base;
      const s = ((await (await fetch(`${base}/api/sessions?all=1`)).json()) as { sessions: { id: string; projectId: string }[] }).sessions.find((x) => String(x.id) === sid);
      const proj = ((await (await fetch(`${base}/api/projects`)).json()) as { projects: { id: string; path: string }[] }).projects.find((x) => x.id === s?.projectId);
      if (!proj) throw new Error(`files: no project folder for session ${sid}`);
      const dir = join(proj.path, "fdir-dl");
      mkdirSync(dir, { recursive: true });
      const bytes = Buffer.from([0, 1, 2, 250, 251, 0x50, 0x4b, 3, 4, 255]);
      writeFileSync(join(dir, "résumé #1.zip"), bytes);
      try {
        await page.send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => {});
        for (const width of [1200, 390]) {
          if (width !== 1200) {
            await viewport(page, { width, height: 800, deviceScaleFactor: 1, mobile: true });
            await page.until(`window.innerWidth === ${width}`, `${width} px`);
          }
          await page.eval(`__piayn.openFileViewer(${JSON.stringify(`fdir-dl/résumé #1.zip`)})`);
          await page.until(`!document.getElementById("viewer").hidden && !document.getElementById("fv-download").hidden && document.getElementById("fv-download").getAttribute("href")`, "the viewer with Download");
          const m = await page.eval<any>(`(() => { const a = document.getElementById("fv-download"), r = a.getBoundingClientRect(), h = document.querySelector("#fv-panel .fv-head").getBoundingClientRect(); return { href: a.getAttribute("href"), inside: r.left >= h.left - 1 && r.right <= Math.min(h.right, window.innerWidth) + 1 && r.width > 0, download: a.hasAttribute("download") }; })()`);
          expect([m.inside, m.download, m.href.includes("/download?path=")]).toEqual([true, true, true]);
          // the bytes as they are, through the link's own URL
          const got = await page.eval<number[]>(`fetch(document.getElementById("fv-download").getAttribute("href")).then((r) => r.arrayBuffer()).then((b) => [...new Uint8Array(b)])`);
          expect(got).toEqual([...bytes]);
          // a press asks first (?check=1), then follows the link (the download itself is denied here)
          await page.eval(`(() => { const real = window.fetch; window.__dlAsked = []; window.fetch = (u, i) => { window.__dlAsked.push(String(u)); return real(u, i); }; window.__dlReal = real; })()`);
          await page.eval(`document.getElementById("fv-download").click()`);
          await page.until(`window.__dlAsked.some((u) => u.endsWith("&check=1")) && !document.getElementById("fv-download").dataset.busy`, "the check");
          await page.eval(`window.fetch = window.__dlReal`);
          await page.key("Escape", "Escape", 27);
          await page.until(`document.getElementById("viewer").hidden`, "the viewer closed");
        }
        // a folder: no Download
        await page.eval(`__piayn.openFileViewer("fdir-dl")`);
        await page.until(`!document.getElementById("viewer").hidden && document.querySelector("#fv-body .fv-list") && document.getElementById("fv-download").hidden`, "a folder without Download");
        await page.key("Escape", "Escape", 27);
        expect(page.errors).toEqual([]);
      } finally {
        await viewport(page, null);
        await page.send("Browser.setDownloadBehavior", { behavior: "default" }).catch(() => {});
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    name: "files (Stage 5.0w): the tile comes back with the session it was open in: A open, B (no record) keeps it, closed in B, back in A open again, a reload too; 390 px opens nothing",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      const a = await laterSession(ctx), b = await laterSession(ctx);
      const open = `document.body.classList.contains("files-open")`;
      const go = async (id: string) => { await page.eval(`__piayn.openSession(${JSON.stringify(id)})`); await page.until(`__piayn.current === ${JSON.stringify(id)}`, `session ${id}`); };
      try {
        await page.eval(`(sessionStorage.removeItem("piayn.panels"), localStorage.removeItem("piayn.panels"))`);
        await go(a);
        await altE(ctx);
        await page.until(`${open} && ${layers(1)}`, "the tile in A");
        await go(b);
        expect(await page.eval(open)).toBe(true); // (no record for B: what shows stays, D86)
        await altE(ctx);
        await page.until(`!${open}`, "closed in B");
        await go(a);
        await page.until(open, "open again in A");
        expect(await page.eval(`document.getElementById("files").contains(document.activeElement)`)).toBe(false); // (put back without the focus)
        await go(b);
        await page.until(`!${open}`, "closed again in B (its record)");
        await go(a);
        await page.until(open, "open in A");
        // a reload on A: open again
        await page.eval(`window.__e2ePnl = 1`);
        await leave(page);
        await page.until(`!window.__e2ePnl && document.readyState === "complete" && typeof __piayn.current !== "undefined" && __piayn.current === ${JSON.stringify(a)} && ${open}`, "open in A after the reload");
        // 390 px: B closes it, A does not open it (it would cover the chat); its record stays
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        try {
          await page.until(`innerWidth === 390`, "390 px");
          await go(b);
          await page.until(`!${open}`, "closed in B at 390 px");
          expect(await page.eval(`(__piayn.openSession(${JSON.stringify(a)}), [__piayn.current, ${open}])`)).toEqual([a, false]);
          expect(await page.eval(`PiaynLib.panelsGet(sessionStorage.getItem("piayn.panels"), null, ${JSON.stringify(a)})`)).toEqual({ f: 1 });
        } finally { await viewport(page, null); }
        expect(page.errors).toEqual([]);
      } finally {
        try { await page.eval(`(() => { if (document.body.classList.contains("files-open")) __piayn.closeFiles(false); sessionStorage.removeItem("piayn.panels"); localStorage.removeItem("piayn.panels"); })()`); } catch {}
      }
    },
  },
] satisfies E2EStep[];
