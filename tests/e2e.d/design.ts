// Stage 4.0b (D189): design mode's canvas on a desktop (web/features/design, React since Stage 8.3l; D420: drawing it
// again never reloads the frame). With the "design" switch on, the file
// viewer's Open in Design copies a project's HTML file into the session's designs (POST …/design/open {path}) and opens
// the canvas beside the chat: the frame is the version's page route with sandbox "allow-scripts" only (an opaque
// origin: a probe page's script runs, its fetch is refused, no cookies, no parent DOM), the size seg sets the frame's
// width (phone 390, tablet 820, desktop 1280, fit: the board), the grip's keys move the split, Back and Close close it
// and the header's Design pill opens it again where it was; /design-open opens it too. The probe file, made in the new
// session's project, is removed at the end; the switch goes back to its default (off).
// Stage 4.9g: a grip drag whose pointer capture is lost (releasePointerCapture during a CDP mouse drag) ends: no
// dsn-dragging left, the split stored.
// Stage 5.0w (D272): the canvas comes back with the session it was open in (closed by a switch away, open again back
// in A and after a reload; not by itself at 390 px; Esc there forgets it). The records are removed at the end.
// The fragment server has no Chrome (serverEnv, Stage 5.4e, as design-archify.ts): the Archify finalize here skips its
// browser check and still delivers.
import { expect } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, laterSession, layers, leave, postFromPage, setValue, submit, tr, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

export const serverEnv = {};

async function projectOf(ctx: E2ECtx, sid: string): Promise<string> {
  const base = ctx.fragSrv.base;
  const s = ((await (await fetch(`${base}/api/sessions?all=1`)).json()) as { sessions: { id: string; projectId: string }[] }).sessions.find((x) => String(x.id) === sid);
  const proj = ((await (await fetch(`${base}/api/projects`)).json()) as { projects: { id: string; path: string }[] }).projects.find((x) => x.id === s?.projectId);
  if (!proj) throw new Error(`design: no project folder for session ${sid}`);
  return proj.path;
}

const PROBE = `<!doctype html><title>landing</title><body><h1 data-pid="hero-title">Shopio</h1><p id="out">static</p><script>
const out = document.getElementById("out");
out.textContent = "script ran";
let parentDom = "blocked"; try { parentDom = String(parent.document.title); } catch {}
let cookies = "none"; try { cookies = "read:" + document.cookie; } catch {}
fetch("/api/me").then(() => "fetched", () => "fetch refused").then((f) => { parent.postMessage({ dsnProbe: [f, cookies, parentDom, String(origin), out.textContent].join("|") }, "*"); });
</script></body>`;

const EXAMPLE = join(import.meta.dir, "..", "..", "vendor", "archify", "examples", "agent-tool-call.workflow.json");
const frame = `document.querySelector("#design iframe.dsn-frame")`;
const canvasShown = `(!!document.getElementById("design") && !document.getElementById("design").hidden)`;
const canvasHidden = `(!document.getElementById("design") || document.getElementById("design").hidden)`;
const width = `${frame}.getAttribute("width")`;
const sizeBtn = (k: string) => `document.querySelector('#design [data-ui-key="dsn-size:${k}"]')`;

export default [
  {
    name: "design (Stage 4.0b): the viewer's Open in Design shows an HTML file in a sandboxed frame beside the chat; the size seg, the grip, Back and the pill",
    timeout: 40000,
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx;
      const file = join(await projectOf(ctx, sid), "landing.html");
      writeFileSync(file, PROBE);
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        await page.eval(`(() => { window.__dsnProbe = []; window.addEventListener("message", (e) => { if (e.data && e.data.dsnProbe) window.__dsnProbe.push(e.data.dsnProbe); }); })()`);
        await page.eval(`__piayn.openFileViewer(${JSON.stringify(file)})`);
        await page.until(`document.getElementById("fv-design") && !document.getElementById("fv-design").hidden && ${layers(1)}`, "the viewer's Open in Design");
        expect(await page.eval(`document.getElementById("fv-design").textContent`)).toBe(await tr(page, "design.openIn"));
        await page.eval(`document.getElementById("fv-design").click()`);
        await page.until(`document.getElementById("viewer").hidden && ${canvasShown} && ${frame} && ${layers(1)}`, "the canvas with the frame");
        // the frame: the version's page, an opaque origin (allow-scripts only), the board beside the chat
        expect(await page.eval(`(() => { const f = ${frame}; const u = new URL(f.src); return [f.getAttribute("sandbox"), f.getAttribute("referrerpolicy"), u.pathname, document.querySelector(".main").classList.contains("dsn-open"), getComputedStyle(document.querySelector(".main")).display]; })()`))
          .toEqual(["allow-scripts", "no-referrer", `/api/sessions/${sid}/design/h-landing/v/1/page`, true, "grid"]);
        await page.until(`window.__dsnProbe.length > 0`, "the probe's message");
        expect(await page.eval(`window.__dsnProbe[0]`)).toBe("fetch refused|none|blocked|null|script ran");
        // beside the chat: the composer and the canvas side by side, the composer's send still reachable
        expect(await page.eval(`(() => { const c = document.getElementById("design").getBoundingClientRect(), f = document.getElementById("form").getBoundingClientRect(); const s = document.getElementById("send").getBoundingClientRect(); return [f.right <= c.left + 1, document.getElementById("send").contains(document.elementFromPoint(s.left + s.width / 2, s.top + s.height / 2))]; })()`)).toEqual([true, true]);
        // the size seg: phone by default on a desktop, then tablet, desktop, fit (the board's width less its padding)
        expect(await page.eval(width)).toBe("390");
        for (const [k, w] of [["tablet", "820"], ["desktop", "1280"]]) {
          await page.eval(`${sizeBtn(k)}.click()`);
          await page.until(`${width} === "${w}"`, `the ${k} width`);
        }
        const scale = await page.eval<number>(`Number(${frame}.dataset.scale)`);
        expect(scale).toBeGreaterThanOrEqual(10);
        expect(scale).toBeLessThan(100);
        expect(await page.eval(`(() => { const r = ${frame}.getBoundingClientRect(), b = document.getElementById("dsn-board").getBoundingClientRect(); return [r.width <= b.width, document.getElementById("dsn-scale").textContent]; })()`)).toEqual([true, `${scale}%`]);
        await page.eval(`${sizeBtn("fit")}.click()`);
        await page.until(`${width} === String(document.getElementById("dsn-board").clientWidth - 32) && document.getElementById("dsn-scale").hidden`, "fit: the board's width");
        await page.eval(`${sizeBtn("phone")}.click()`);
        await page.until(`${width} === "390"`, "back to the phone");
        // the grip: a key moves the split by 2 %, Home puts it back
        await page.eval(`document.getElementById("design-grip").focus()`);
        await page.key("ArrowRight", "ArrowRight", 39);
        await page.until(`document.querySelector(".main").dataset.dsnSplit === "40"`, "the split at 40 %");
        await page.key("Home", "Home", 36);
        await page.until(`document.querySelector(".main").dataset.dsnSplit === "38"`, "the split back at 38 %");
        // (Stage 4.9g; after pi-pocket (MIT) 71f52db6) a drag whose pointer capture is lost (the button let go outside
        // the page, another window, the system) ends: no dsn-dragging left over the canvas, the split kept
        const g = await page.eval<{ x: number; y: number }>(`(() => { const r = document.getElementById("design-grip").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await page.eval(`(() => { window.__e2eGripIds = []; document.getElementById("design-grip").addEventListener("pointerdown", (e) => window.__e2eGripIds.push(e.pointerId)); })()`);
        await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: g.x, y: g.y, button: "left", buttons: 1, clickCount: 1 });
        try {
          await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: g.x + 80, y: g.y, button: "left", buttons: 1 });
          await page.until(`document.querySelector(".main").classList.contains("dsn-dragging") && document.querySelector(".main").dataset.dsnSplit !== "38" && window.__e2eGripIds.length === 1`, "a drag under way");
          // (Stage 5.1e) a script's releasePointerCapture takes effect (lostpointercapture) only when Chrome next handles a
          // pointer: before, the step relied on Chrome doing so about a frame after the drag's move, and when that came
          // before the release (a slow round trip under load) the event never came ("the drag ended" timed out). Now
          // the step lets two frames pass first (that chance always gone) and moves the mouse itself, the button held.
          await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`);
          await page.eval(`document.getElementById("design-grip").releasePointerCapture(window.__e2eGripIds[0])`);
          await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: g.x + 82, y: g.y, button: "left", buttons: 1 });
          await page.until(`!document.querySelector(".main").classList.contains("dsn-dragging")`, "the drag ended with its capture", 3000);
          expect(await page.eval<boolean>(`localStorage.getItem("piayn.design.split") === document.querySelector(".main").dataset.dsnSplit`)).toBe(true);
        } finally {
          await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: g.x + 80, y: g.y, button: "left", buttons: 0, clickCount: 1 });
        }
        await page.eval(`document.getElementById("design-grip").focus()`);
        await page.key("Home", "Home", 36);
        await page.until(`document.querySelector(".main").dataset.dsnSplit === "38"`, "the split back at 38 % again");
        // the pill: shown and pressed; Back closes the canvas, the pill opens it again on the same design
        await page.until(`!document.getElementById("design-btn").hidden && document.getElementById("design-btn").getAttribute("aria-pressed") === "true"`, "the pressed pill");
        await page.eval(`history.back()`);
        await page.until(`${canvasHidden} && ${layers(0)} && document.getElementById("design-btn").getAttribute("aria-pressed") === "false" && !document.getElementById("design-btn").hidden`, "Back closed the canvas");
        await page.eval(`document.getElementById("design-btn").click()`);
        await page.until(`${canvasShown} && ${frame} && new URL(${frame}.src).pathname.endsWith("/h-landing/v/1/page") && ${layers(1)}`, "the pill opened it again");
        // Close, then /design-open (a UI command: no message goes to the model)
        await page.eval(`document.querySelector("#design .dsn-close").click()`);
        await page.until(`${canvasHidden} && ${layers(0)}`, "closed");
        await submit(page, "/design-open landing");
        await page.until(`${canvasShown} && ${frame} && document.getElementById("text").value === ""`, "/design-open opened it");
        expect(await page.eval(`document.querySelectorAll("#col .msg.user, #col [data-itype=user]").length`)).toBe(0);
        await page.key("Escape", "Escape", 27);
        await page.until(`${canvasHidden} && ${layers(0)}`, "Esc closed it");
        expect(page.errors).toEqual([]);
      } finally {
        rmSync(file, { force: true });
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
  {
    name: "design (Stage 4.0b): an Archify card's Open in Design imports its diagram (sandbox allow-scripts allow-downloads) with its details; off: the button goes",
    timeout: 90000,
    async run(ctx) {
      const sid = await laterSession(ctx);
      const { page } = ctx;
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        await submit(page, `/skill:archify STUB_TOOL:archify ${JSON.stringify({ type: "workflow", name: "workflow-dsn", candidate: readFileSync(EXAMPLE, "utf8") })}`);
        await page.until(`document.querySelector("#col details.tool .arc-call .arc-design")`, "the card's Open in Design", 60000);
        expect(await page.eval(`document.querySelector("#col .arc-call .arc-design").textContent`)).toBe(await tr(page, "design.openIn"));
        await page.eval(`(() => { const d = document.querySelector("#col .arc-call").closest("details"); d.open = true; d.querySelector(".arc-design").click(); })()`);
        await page.until(`${canvasShown} && ${frame} && ${layers(1)}`, "the diagram in the canvas");
        expect(await page.eval(`(() => { const f = ${frame}; return [f.getAttribute("sandbox"), new URL(f.src).pathname]; })()`))
          .toEqual(["allow-scripts allow-downloads", `/api/sessions/${sid}/design/a-workflow-dsn/v/1/page`]);
        await page.eval(`document.querySelector('#design [data-act="tab-info"]').click()`);
        await page.until(`document.querySelector('#design .dsn-dl') && document.querySelector('#design .dsn-dl').textContent.includes("workflow")`, "its details");
        // the switch off: the card's button goes (the canvas still shows what was made, and says it is off)
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: null })).toBe(200);
        await page.until(`!document.querySelector("#col .arc-call .arc-design") && document.querySelector("#design .dsn-off-line")`, "the button gone, the off line");
        expect(page.errors).toEqual([]);
      } finally {
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
  {
    name: "design (Stage 4.0c): comment mode picks an element through the bridge, a pinned comment, Send to Pi fills the composer, the sent mark, kept over a reload",
    timeout: 60000,
    async run(ctx) {
      const sid = await laterSession(ctx);
      const { page } = ctx;
      const file = join(await projectOf(ctx, sid), "pins.html");
      writeFileSync(file, `<!doctype html><title>pins</title><style>body{margin:0;font:16px sans-serif}h1{margin:0;padding:20px;height:60px}</style><body><h1 data-pid="hero-title">Pick me</h1><p>no id here</p><script>document.querySelector("h1").addEventListener("click", () => { document.title = "page handler ran"; parent.postMessage({ dsnPageClick: 1 }, "*"); });</script></body>`);
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        await page.eval(`(() => { window.__dsnPage = 0; window.addEventListener("message", (e) => { if (e.data && e.data.dsnPageClick) window.__dsnPage++; }); })()`);
        await page.eval(`__piayn.App.design.open({ path: ${JSON.stringify(file)} })`);
        await page.until(`${canvasShown} && ${frame} && __piayn.dsn && __piayn.dsn.ready && __piayn.dsn.ready.pid.includes("hero-title")`, "the canvas with the bridge ready");
        expect(await page.eval(`[...document.querySelectorAll('#design [data-ui-key^="dsn-mode:"]')].map((b) => b.dataset.value + (b.getAttribute("aria-checked") === "true" ? "*" : ""))`)).toEqual(["view*", "comment", "edit"]);
        // (Stage 8.3l, D420) drawing the canvas again never moves or reloads the frame: the ground, the panel, its tabs,
        // the size and the mode drawn again; the same element, no load, the bridge's port kept
        await page.eval(`(() => { const f = ${frame}; f.__d420 = 1; window.__dsnLoads = 0; f.addEventListener("load", () => window.__dsnLoads++); window.__dsnPort = __piayn.dsn.port; })()`);
        for (const act of ["bg", "panel", "tab-info", "panel", "tab-comments", "bg"]) await page.eval(`document.querySelector('#design [data-act="${act}"]').click()`);
        for (const k of ["size:tablet", "mode:comment", "size:phone", "mode:view"]) await page.eval(`document.querySelector('#design [data-ui-key="dsn-${k}"]').click()`);
        await page.until(`${width} === "390" && document.getElementById("design").dataset.bg === "dark" && document.getElementById("design").dataset.panel === "on" && document.querySelector('#design [data-ui-key="dsn-mode:view"]').getAttribute("aria-checked") === "true"`, "drawn again");
        // (the canvas drawn first: the frame's scale follows the board once the panel and the list are drawn; Stage 9.3m:
        // the app says so, window.__piayn.dsn.drawn. Then, as before, its place the same 150 ms apart: D420's check below
        // waits at least that long; the click below goes to the frame's own target, Stage 12.4v)
        await page.until(`__piayn.dsn && __piayn.dsn.drawn`, "the canvas drawn: the frame fitted to the board, loaded");
        const rectNow = `JSON.stringify(${frame}.getBoundingClientRect())`;
        for (let last = "", end = Date.now() + 5000; Date.now() < end; await Bun.sleep(150)) { const now = await page.eval<string>(rectNow); if (now === last) break; last = now; }
        // (D420's check; Stage 12.1b: after the waits above, at least 150 ms, instead of a 300 ms sleep of its own) no
        // reload came of the draws
        expect(await page.eval(`[${frame}.__d420, window.__dsnLoads, __piayn.dsn.port === window.__dsnPort, __piayn.dsn.navigated, document.querySelectorAll("#design iframe").length]`)).toEqual([1, 0, true, false, 1]);
        // (Stage 12.4v) the click goes to the frame's own target (CDP, flatten) at its page's own (30, 30), not to the
        // app's page at the frame's place: there the browser routes it by its hit-test of the out-of-process frame, which
        // follows a resize or a move only when the compositor has the new frame - neither the app nor the page can see
        // when (CI macos-b, load 38: the click after the waits above went to the <iframe> in the app, its focus there,
        // the page got no event; forced here by a size changed just before the click: 6 of 10 runs, active IFRAME; to
        // the frame's target 0 of 10). What the routing checked of the app stays checked: nothing of it covers the frame
        // at that point (elementFromPoint).
        const clickH1 = async () => {
          const at = await page.eval<[boolean, string]>(`(() => { const f = ${frame}, r = f.getBoundingClientRect(), s = Number(f.dataset.scale) / 100; return [document.elementFromPoint(r.left + 1 + 30 * s, r.top + 1 + 30 * s) === f, new URL(f.src).pathname]; })()`);
          expect(at).toEqual([true, expect.stringMatching(/\/h-pins\/v\/1\/page$/)]);
          const t = ((await page.send("Target.getTargets")).targetInfos as any[]).find((x) => x.type === "iframe" && new URL(x.url).pathname === at[1]);
          if (!t) throw new Error(`design: no out-of-process frame ${at[1]}`);
          const { sessionId } = await page.send("Target.attachToTarget", { targetId: t.targetId, flatten: true });
          try {
            for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: 30, y: 30, button: "left", clickCount: 1 }, sessionId);
          } finally { await page.send("Target.detachFromTarget", { sessionId }).catch(() => {}); }
        };
        // view mode: the page's own handler runs, nothing is picked
        await clickH1();
        await page.until(`window.__dsnPage === 1`, "the page's handler in view mode");
        expect(await page.eval(`!!document.getElementById("dsn-new-text")`)).toBe(false);
        // comment mode: the click stops at the inspector (the page's handler does not run) and opens a new comment on it
        await page.eval(`document.querySelector('#design [data-ui-key="dsn-mode:comment"]').click()`);
        await clickH1();
        await page.until(`document.getElementById("dsn-new-text")`, "the new comment's form");
        expect(await page.eval(`[window.__dsnPage, document.querySelector("#design .cm-new .cm-h").textContent, __piayn.dsn.draft.target.kind, __piayn.dsn.draft.target.id, __piayn.dsn.draft.target.text]`))
          .toEqual([1, await tr(page, "design.newComment", { target: "h1 [hero-title]" }), "pid", "hero-title", "Pick me"]);
        await page.eval(`(() => { ${setValue("#dsn-new-text", "Shorter title, one line")}; document.querySelector('#design [data-act="pin"]').click(); })()`);
        await page.until(`document.querySelectorAll("#design .cm-list .cm").length === 1 && !document.getElementById("dsn-new-text")`, "the pinned comment listed");
        const list = await (await fetch(`${ctx.fragSrv.base}/api/sessions/${sid}/design/h-pins/comments`)).json() as any;
        expect(list.comments.map((c: any) => [c.version, c.target.kind, c.target.id, c.text, !!c.sentAt])).toEqual([[1, "pid", "hero-title", "Shorter title, one line", false]]);
        // Send to Pi: the composer gets the text (after what it held), sent by the person; then the comment is marked sent
        await page.eval(`(() => { ${setValue("#text", "draft first")}; document.querySelector('#design [data-act="send"]').click(); })()`);
        const want = (await tr(page, "design.send.head", { name: "pins", n: 1, count: 1 })) + '\n1. [hero-title] "Shorter title, one line"';
        await page.until(`document.getElementById("text").value.startsWith(${JSON.stringify(`draft first\n\n${want}`)})`, "the composer holds the comments");
        await page.eval(`document.getElementById("form").requestSubmit()`);
        for (const end = Date.now() + 10000; Date.now() < end; await Bun.sleep(50)) {
          const j = await (await fetch(`${ctx.fragSrv.base}/api/sessions/${sid}/design/h-pins/comments`)).json() as any;
          if (j.comments[0]?.sentAt) break;
        }
        expect(((await (await fetch(`${ctx.fragSrv.base}/api/sessions/${sid}/design/h-pins/comments`)).json()) as any).comments[0].sentAt).toBeGreaterThan(0);
        // a reload keeps it (the files are the truth): the canvas comes back with the session (Stage 5.0w: it was open),
        // the comment is there, marked sent
        await leave(page);
        await page.until(`document.readyState === "complete" && document.getElementById("design-btn") && !document.getElementById("design-btn").hidden && ${canvasShown}`, "the canvas back after the reload");
        await page.until(`document.querySelectorAll("#design .cm-list .cm").length === 1 && document.querySelector("#design .cm-list .cm").textContent.includes(${JSON.stringify(await tr(page, "design.sent"))})`, "the comment after the reload");
        expect(page.errors).toEqual([]);
      } finally {
        rmSync(file, { force: true });
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
  {
    name: "design (Stage 4.0d): the version row, compare side by side with the changed texts, Back leaves the compare, Restore makes v3",
    timeout: 40000,
    async run(ctx) {
      const sid = await laterSession(ctx);
      const { page } = ctx;
      const file = join(await projectOf(ctx, sid), "vers.html");
      const pageOf = (h: string) => `<!doctype html><title>vers</title><body><h1 data-pid="hero-title">${h}</h1></body>`;
      writeFileSync(file, pageOf("First title"));
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        expect(await postFromPage(page, `/api/sessions/${sid}/design/open`, { path: file })).toBe(200);
        writeFileSync(file, pageOf("Second title"));
        await page.eval(`__piayn.App.design.open({ path: ${JSON.stringify(file)} })`);
        const chips = `[...document.querySelectorAll("#design .dsn-versions .dsn-ver")].map((b) => b.dataset.n + (b.getAttribute("aria-pressed") === "true" ? "*" : "") + (b.classList.contains("cmp") ? "c" : ""))`;
        await page.until(`${canvasShown} && ${frame} && JSON.stringify(${chips}) === '["1","2*"]'`, "two versions, v2 shown");
        expect(new URL(await page.eval<string>(`${frame}.src`)).pathname).toEndWith("/h-vers/v/2/page");
        // a version picked: shown, with Restore
        await page.eval(`document.querySelector('#design .dsn-ver[data-n="1"]').click()`);
        await page.until(`${frame} && ${frame}.src.endsWith("/h-vers/v/1/page") && document.querySelector("#design .dsn-restore")`, "v1 shown, Restore offered");
        await page.eval(`document.querySelector('#design .dsn-ver[data-n="2"]').click()`);
        await page.until(`${frame} && ${frame}.src.endsWith("/h-vers/v/2/page") && !document.querySelector("#design .dsn-restore")`, "v2 again");
        // compare: two frames, the older one dashed, the changed text listed; Back leaves the compare only
        await page.eval(`document.querySelector("#design .dsn-cmp-btn").click()`);
        await page.until(`document.querySelectorAll("#design .dsn-cmp iframe.dsn-frame").length === 2 && JSON.stringify(${chips}) === '["1c","2*"]' && ${layers(2)}`, "the compare");
        expect(await page.eval(`[...document.querySelectorAll("#design .dsn-cmp iframe")].map((f) => [f.getAttribute("sandbox"), new URL(f.src).pathname.split("/").slice(-2, -1)[0]])`)).toEqual([["allow-scripts", "1"], ["allow-scripts", "2"]]);
        await page.until(`document.querySelector("#design .dsn-diffs") && document.querySelector("#design .dsn-diffs").textContent === "hero-title- First title+ Second title"`, "the changed text");
        await page.eval(`history.back()`);
        await page.until(`${canvasShown} && !document.querySelector("#design .dsn-cmp") && ${frame} && ${layers(1)}`, "Back left the compare");
        // compare again, Restore v1: a new version v3 (origin restore), shown
        await page.eval(`document.querySelector("#design .dsn-cmp-btn").click()`);
        await page.until(`document.querySelector("#design .dsn-restore") && ${layers(2)}`, "compare again");
        expect(await page.eval(`document.querySelector("#design .dsn-restore").textContent`)).toBe(await tr(page, "design.restore", { n: 1, next: 3 }));
        await page.eval(`document.querySelector("#design .dsn-restore").click()`);
        await page.until(`JSON.stringify(${chips}) === '["1","2","3*"]' && ${frame} && ${frame}.src.endsWith("/h-vers/v/3/page") && ${layers(1)}`, "v3 made and shown");
        const list = await (await fetch(`${ctx.fragSrv.base}/api/sessions/${sid}/design`)).json() as any;
        expect(list.designs[0].versions.map((v: any) => [v.n, v.origin, v.from ?? null])).toEqual([[1, "import", null], [2, "import", null], [3, "restore", 1]]);
        expect(page.errors).toEqual([]);
      } finally {
        rmSync(file, { force: true });
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
  {
    name: "design (Stage 5.0w): the canvas comes back with the session it was open in (a switch away closes it, back in A it opens, a reload too); Esc there forgets it; 390 px opens nothing",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      const a = await laterSession(ctx), b = await laterSession(ctx);
      const go = async (id: string) => { await page.eval(`__piayn.openSession(${JSON.stringify(id)})`); await page.until(`__piayn.current === ${JSON.stringify(id)}`, `session ${id}`); };
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        await page.eval(`(sessionStorage.removeItem("piayn.panels"), localStorage.removeItem("piayn.panels"))`);
        await go(a);
        await page.until(`__piayn.dsnOn === true`, "the switch known");
        await page.eval(`__piayn.openDesign(__piayn.current, {})`);
        await page.until(`${canvasShown} && __piayn.dsn && __piayn.dsn.sid === ${JSON.stringify(a)}`, "the canvas in A");
        await go(b);
        await page.until(canvasHidden, "closed in B");
        await go(a);
        await page.until(`${canvasShown} && __piayn.dsn && __piayn.dsn.sid === ${JSON.stringify(a)}`, "open again in A");
        expect(await page.eval(`document.getElementById("design").contains(document.activeElement)`)).toBe(false); // (put back without the focus)
        // a reload on A: open again (once the switch is known)
        await page.eval(`window.__e2ePnl = 1`);
        await leave(page);
        await page.until(`!window.__e2ePnl && document.readyState === "complete" && typeof __piayn.current !== "undefined" && __piayn.current === ${JSON.stringify(a)} && ${canvasShown}`, "open in A after the reload");
        // 390 px: not by itself (it would cover the chat)
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        try {
          await page.until(`innerWidth === 390`, "390 px");
          await go(b);
          await page.until(canvasHidden, "closed in B at 390 px");
          await go(a);
          expect(await page.eval(canvasHidden)).toBe(true);
        } finally { await viewport(page, null); }
        await page.until(`innerWidth > 900`, "the desktop again");
        await go(b);
        await go(a);
        await page.until(canvasShown, "open in A again");
        // Esc on the canvas: a person closed it, A keeps it closed
        await page.eval(`document.getElementById("design").focus()`);
        await page.key("Escape", "Escape", 27);
        await page.until(canvasHidden, "closed by Esc");
        await go(b);
        await go(a);
        expect(await page.eval(canvasHidden)).toBe(true);
        expect(page.errors).toEqual([]);
      } finally {
        try { await page.eval(`(() => { if (typeof __piayn.dsnClose === "function") __piayn.dsnClose(false); sessionStorage.removeItem("piayn.panels"); localStorage.removeItem("piayn.panels"); })()`); } catch {}
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
] satisfies E2EStep[];
