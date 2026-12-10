// Stage 4.0f (D189 spec §3 F7, §10, §14): design mode's Text mode. An Archify diagram (/skill:archify STUB_TOOL:archify
// {…}, the card's Open in Design): Text mode gives its node labels dashed boxes, a click on a node opens the label's
// input in the page (the inspector), typing and Enter makes one waiting edit, Apply finalizes the candidate with the new
// label again (no model: the session's transcript does not grow) and shows v2 (origin edit) with the new label. An HTML
// design: Text mode makes its data-pid text editable in place, Discard loads the page as it was, an edit applied makes
// v2. The page's DOM is read through the frame's own CDP target (the app itself cannot: an opaque origin). The
// switch goes back to its default (off); the project file is removed.
// The fragment server has no Chrome (serverEnv, Stage 5.4e; also in design.ts): a finalize skips its browser check
// (about 3.5 s each, two here) and still delivers; archify-card.ts and design-tool.ts, whose cards show the browser's
// result, run on ctx.srv, which has it.
import { expect } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "../helpers/browser.ts";
import { freshSession, laterSession, layers, postFromPage, submit, tr, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "vendor", "archify", "examples", "agent-tool-call.workflow.json");
const frame = `document.querySelector("#design iframe.dsn-frame")`;
const canvasShown = `(!!document.getElementById("design") && !document.getElementById("design").hidden)`;
const chips = `JSON.stringify([...document.querySelectorAll("#design .dsn-versions .dsn-ver")].map((b) => b.dataset.n + (b.getAttribute("aria-pressed") === "true" ? "*" : "")))`;
const bar = `document.getElementById("dsn-edits")`;

/**
 * Evaluates `expr` in the design frame whose address ends with `path` (its DOM; the app itself cannot reach it: an
 * opaque origin, an out-of-process frame): the frame's target attached over CDP (flatten), evaluated there.
 */
async function inFrame<T = any>(page: Page, path: string, expr: string): Promise<T> {
  const t = ((await page.send("Target.getTargets")).targetInfos as any[]).find((x) => x.type === "iframe" && new URL(x.url).pathname.endsWith(path));
  if (!t) throw new Error(`design-archify: no frame ${path}`);
  const { sessionId } = await page.send("Target.attachToTarget", { targetId: t.targetId, flatten: true });
  try {
    const r = await page.send("Runtime.evaluate", { expression: expr, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(`design-archify frame eval: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value as T;
  } finally { await page.send("Target.detachFromTarget", { sessionId }).catch(() => {}); }
}
/** A real click at (x, y) of the frame's page (its scale and place in the app). */
async function clickIn(page: Page, at: { x: number; y: number }) {
  const r = await page.eval<{ x: number; y: number }>(`(() => { const f = ${frame}.getBoundingClientRect(), s = Number(${frame}.dataset.scale) / 100; return { x: f.left + 1 + ${at.x} * s, y: f.top + 1 + ${at.y} * s }; })()`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 });
}
/**
 * Waits until the canvas is drawn: the list and the comments answered, the frame fitted to the board as laid out now
 * and loaded (window.__piayn.dsn.drawn, Stage 9.3m; "the frame's place and size the same 150 ms apart" alone returned
 * while a resize's refit was still to come: forced, 3 of 3 at about 155 ms with the old scale). What is left a guess:
 * a click on an out-of-process frame reaches its page only once the browser hit-tests the frame as now drawn (a page
 * just loaded again, a frame resized), which neither the app nor the page can see; the click then lands on the
 * <iframe> in the app (it takes the focus, the page gets no event: with this wait alone, 3 of 6 runs lost the click
 * after Discard). The place-and-size loop after it is that guess's floor (at least 150 ms), as before.
 */
async function settle(page: Page) {
  await page.until(`__piayn.dsn && __piayn.dsn.drawn`, "the canvas drawn: the frame fitted to the board, loaded");
  const rectNow = `JSON.stringify(${frame}.getBoundingClientRect()) + ${frame}.dataset.scale`;
  for (let last = "", end = Date.now() + 5000; Date.now() < end; await Bun.sleep(150)) { const now = await page.eval<string>(rectNow); if (now === last) break; last = now; }
}
const itemsOf = async (ctx: E2ECtx, sid: string) => (((await (await fetch(`${ctx.fragSrv.base}/api/sessions/${sid}/state`)).json()) as any).items ?? []).length;
const versionsOf = async (ctx: E2ECtx, sid: string, did: string) => (((await (await fetch(`${ctx.fragSrv.base}/api/sessions/${sid}/design`)).json()) as any).designs.find((d: any) => d.id === did)?.versions ?? []).map((v: any) => [v.n, v.origin, v.from ?? null]);

export const serverEnv = {};

async function projectOf(ctx: E2ECtx, sid: string): Promise<string> {
  const base = ctx.fragSrv.base;
  const s = ((await (await fetch(`${base}/api/sessions?all=1`)).json()) as { sessions: { id: string; projectId: string }[] }).sessions.find((x) => String(x.id) === sid);
  const proj = ((await (await fetch(`${base}/api/projects`)).json()) as { projects: { id: string; path: string }[] }).projects.find((x) => x.id === s?.projectId);
  if (!proj) throw new Error(`design-archify: no project folder for session ${sid}`);
  return proj.path;
}

export default [
  {
    name: "design-archify (Stage 4.0f): an Archify card's diagram in Text mode, a node's label changed in the page, Apply finalizes it again without the model as v2",
    timeout: 120000,
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx;
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        await submit(page, `/skill:archify STUB_TOOL:archify ${JSON.stringify({ type: "workflow", name: "workflow-edit", candidate: readFileSync(EXAMPLE, "utf8") })}`);
        await page.until(`document.querySelector("#col details.tool .arc-call .arc-design")`, "the card's Open in Design", 60000);
        await page.eval(`(() => { const d = document.querySelector("#col .arc-call").closest("details"); d.open = true; d.querySelector(".arc-design").click(); })()`);
        await page.until(`${canvasShown} && ${frame} && ${layers(1)} && __piayn.dsn && __piayn.dsn.ready && __piayn.dsn.ready.node.includes("user")`, "the diagram in the canvas, its bridge ready", 15000);
        // (the turn's answer done: an edit waits for it, Q4)
        for (let end = Date.now() + 20000; Date.now() < end && (((await (await fetch(`${ctx.fragSrv.base}/api/sessions/${sid}/state`)).json()) as any).busy); ) await Bun.sleep(50);
        const items = await itemsOf(ctx, sid);
        // the mode seg has Text; in it the bar says what to do
        expect(await page.eval(`[...document.querySelectorAll('#design [data-ui-key^="dsn-mode:"]')].map((b) => b.dataset.value)`)).toEqual(["view", "comment", "edit"]);
        await page.eval(`document.querySelector('#design [data-ui-key="dsn-mode:edit"]').click()`);
        await page.until(`${bar} && !${bar}.hidden && ${bar}.textContent === ${JSON.stringify(await tr(page, "design.editHintArchify"))}`, "the Text mode's hint");
        await settle(page);
        const path = "/a-workflow-edit/v/1/page";
        const at = await inFrame<{ x: number; y: number; label: string }>(page, path, `(() => { const g = document.querySelector('[data-node-id="user"]'); g.scrollIntoView({ block: "center", inline: "center" }); const r = g.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: g.getAttribute("data-node-label") }; })()`);
        expect(at.label).toBe("User");
        await Bun.sleep(100);
        // a click on the node opens its label's input (the inspector's, focused, the label selected): type, Enter.
        // (Stage 10.6al) Clicked again, up to 5 times, until the frame has the focus in that input: a click into the sandboxed
        // frame out of process can miss its page (on macOS's runner under load it once did: no input, the words went nowhere
        // and no edit came - as the HTML step's click did before 10.6n). The input lives in the inspector's closed shadow root:
        // the frame's activeElement is then its layer (PIAYN-DESIGN-LAYER), which takes the focus from the input only.
        let focus: [string | null, boolean] = [null, false];
        for (let i = 0; i < 5 && focus[0] !== "PIAYN-DESIGN-LAYER"; i++) {
          await clickIn(page, at);
          for (let k = 0; k < 3; k++) {
            focus = await inFrame(page, path, `[document.activeElement && document.activeElement.tagName, document.hasFocus()]`);
            if (focus[0] === "PIAYN-DESIGN-LAYER") break;
            await Bun.sleep(100);
          }
        }
        expect(focus).toEqual(["PIAYN-DESIGN-LAYER", true]);
        await page.send("Input.insertText", { text: "Customer" });
        await page.key("Enter", "Enter", 13);
        await page.until(`__piayn.dsn.edits && __piayn.dsn.edits.size === 1 && ${bar}.querySelector(".dsn-apply")`, "one waiting edit");
        expect(await page.eval(`[...__piayn.dsn.edits.values()]`)).toEqual([{ kind: "node", id: "user", before: "User", after: "Customer" }]);
        expect(await page.eval(`${bar}.querySelector(".dsn-edits-n").textContent`)).toBe(await tr(page, "design.edits", { count: 1 }));
        // (the picture shows the new words until it is made again)
        expect(await inFrame<boolean>(page, path, `[...document.querySelectorAll('[data-node-id="user"] text')].some((t) => t.textContent === "Customer")`)).toBe(true);
        // Apply: finalized again (a few seconds), v2 made by the edit and shown, the label in its page
        await page.eval(`${bar}.querySelector(".dsn-apply").click()`);
        await page.until(`${chips} === '["1","2*"]' && ${frame} && ${frame}.src.endsWith("/a-workflow-edit/v/2/page") && ${bar}.querySelector(".dsn-edits-n") === null`, "v2 made and shown", 60000);
        expect(await versionsOf(ctx, sid, "a-workflow-edit")).toEqual([[1, "pi", null], [2, "edit", 1]]);
        await page.until(`__piayn.dsn && __piayn.dsn.ready`, "v2's bridge");
        expect(await inFrame<string>(page, "/a-workflow-edit/v/2/page", `document.querySelector('[data-node-id="user"]').getAttribute("data-node-label")`)).toBe("Customer");
        // no model call: the transcript is as it was
        expect(await itemsOf(ctx, sid)).toBe(items);
        expect(page.errors).toEqual([]);
      } finally {
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
  {
    name: "design-archify (Stage 4.0f): an HTML design's data-pid text edited in place; Discard loads the page again; Apply makes v2",
    timeout: 40000,
    async run(ctx) {
      const sid = await laterSession(ctx);
      const { page } = ctx;
      const file = join(await projectOf(ctx, sid), "texts.html");
      writeFileSync(file, `<!doctype html><title>texts</title><style>body{margin:0;font:16px sans-serif}h1{margin:0;padding:20px}</style><body><h1 data-pid="hero-title">Old title</h1><p data-pid="mixed">Some <b>bold</b></p></body>`);
      const path = "/h-texts/v/1/page";
      const type = async (text: string) => {
        await settle(page);
        const at = await inFrame<{ x: number; y: number }>(page, path, `(() => { const r = document.querySelector("h1").getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()`);
        // (Stage 10.6n) the click focuses the title (a sandboxed frame out of process: on macOS's runner under load a click
        // sent right after the frame settled once left the focus outside, the words then went nowhere): clicked again,
        // up to 5 times, until the title has the focus
        for (let i = 0; i < 5; i++) {
          await clickIn(page, at);
          if (await inFrame<boolean>(page, path, `document.activeElement === document.querySelector("h1")`)) break;
          await Bun.sleep(300);
        }
        await inFrame(page, path, `(() => { const h = document.querySelector("h1"); const s = getSelection(); s.selectAllChildren(h); return h.isContentEditable; })()`);
        await page.send("Input.insertText", { text });
        // (Stage 10.6n) typed into the title, its focus there, before Enter commits it (a failure says which went wrong)
        for (let end = Date.now() + 5000; Date.now() < end && (await inFrame<string>(page, path, `document.querySelector("h1").textContent`)) !== text; ) await Bun.sleep(50);
        expect(await inFrame<[string, boolean]>(page, path, `[document.querySelector("h1").textContent, document.activeElement === document.querySelector("h1")]`)).toEqual([text, true]);
        await page.key("Enter", "Enter", 13);
      };
      try {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
        await page.eval(`__piayn.App.design.open({ path: ${JSON.stringify(file)} })`);
        await page.until(`${canvasShown} && ${frame} && __piayn.dsn && __piayn.dsn.ready && __piayn.dsn.ready.pid.includes("hero-title")`, "the canvas with the bridge ready");
        await page.eval(`document.querySelector('#design [data-ui-key="dsn-mode:edit"]').click()`);
        await page.until(`${bar} && !${bar}.hidden`, "the Text mode's bar");
        // only the text-only element is editable
        for (let end = Date.now() + 3000; Date.now() < end && !(await inFrame<boolean>(page, path, `document.querySelector("h1").isContentEditable`)); ) await Bun.sleep(50);
        expect(await inFrame(page, path, `[document.querySelector("h1").getAttribute("contenteditable"), document.querySelector("p").isContentEditable]`)).toEqual(["plaintext-only", false]);
        await type("Discarded words");
        await page.until(`__piayn.dsn.edits && __piayn.dsn.edits.size === 1`, "one waiting edit");
        // Discard: the page as it was, no edit waiting
        await page.eval(`${bar}.querySelector(".dsn-discard").click()`);
        await page.until(`__piayn.dsn.edits && __piayn.dsn.edits.size === 0 && __piayn.dsn.ready && !${bar}.querySelector(".dsn-apply")`, "the page loaded again");
        for (let end = Date.now() + 10000; Date.now() < end && !(await inFrame<boolean>(page, path, `document.querySelector("h1").isContentEditable`)); ) await Bun.sleep(50);
        expect(await inFrame<[string, boolean]>(page, path, `[document.querySelector("h1").textContent, document.querySelector("h1").isContentEditable]`)).toEqual(["Old title", true]);
        await type("New title");
        await page.until(`__piayn.dsn.edits && __piayn.dsn.edits.size === 1 && ${bar}.querySelector(".dsn-apply")`, "the edit again");
        expect(await page.eval(`[...__piayn.dsn.edits.values()]`)).toEqual([{ kind: "pid", id: "hero-title", before: "Old title", after: "New title" }]);
        await page.eval(`${bar}.querySelector(".dsn-apply").click()`);
        await page.until(`${chips} === '["1","2*"]' && ${frame}.src.endsWith("/h-texts/v/2/page")`, "v2 made and shown");
        expect(await versionsOf(ctx, sid, "h-texts")).toEqual([[1, "import", null], [2, "edit", 1]]);
        const src = ((await (await fetch(`${ctx.fragSrv.base}/api/sessions/${sid}/design/h-texts/v/2/source`)).json()) as any).text;
        expect(src).toContain(`<h1 data-pid="hero-title">New title</h1>`);
        expect(src).toContain(`<p data-pid="mixed">Some <b>bold</b></p>`);
        expect(page.errors).toEqual([]);
      } finally {
        rmSync(file, { force: true });
        await postFromPage(page, "/api/extensions", { id: "design", on: null });
      }
    },
  },
] satisfies E2EStep[];
