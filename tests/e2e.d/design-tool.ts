// Stage 4.0e (D189): a design tool call's card in the chat (web/features/design/Cards.tsx): with the "design" switch on,
// the user's /skill:design message lets the stub model save a page; the card says "v1 saved · check passed" and Open in
// Design marks the session as design mode's (POST /design/open {design}) and opens the canvas on that design
// (App.design.open, Stage 4.0b). Stage 10.5h (D521): the check runs in this tab (web/features/design/check-run.ts: the
// session's state offers it, the tab claims it and measures the page in a hidden sandboxed frame) — the test's Chrome is
// the user's browser; a page that is too wide, throws and loads an outside image fails with each item, by name. Runs on
// the main server (ctx.srv); the switch is turned off again at the end.
// Stage 10.5h c2: the design system's colors (MEASURE's `system`, Stage 4.2c D202 / 4.6d D215) measured in this tab —
// the server's tests had them through its Chrome until c1.
import { expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { E2E_SLOW, freshSession, laterSession, postFromPage, submit, tr, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

const PAGE = `<!doctype html><html><head><title>Plans</title><style>body{margin:0;color:#111;background:#fff}</style></head><body><h1 data-pid="hero-title">Plans</h1></body></html>`;
const BAD = `<!doctype html><html><head><title>Bad</title><style>body{margin:0;color:#111;background:#fff}.wide{width:900px;height:20px}</style></head><body><h1 data-pid="t">Bad</h1><div class="wide" data-pid="wide">wide</div><img src="https://example.com/x.png" alt=""><script>throw new Error("boom")</script></body></html>`;
const card = `document.querySelectorAll("#col details.tool .dsg-call")`;

/** The folder of session `sid`'s project on the main server. */
async function projectOf(ctx: E2ECtx, sid: string): Promise<string> {
  const base = ctx.srv.base;
  const s = ((await (await fetch(`${base}/api/sessions?all=1`)).json()) as { sessions: { id: string; projectId: string }[] }).sessions.find((x) => String(x.id) === sid);
  const proj = ((await (await fetch(`${base}/api/projects`)).json()) as { projects: { id: string; path: string }[] }).projects.find((x) => x.id === s?.projectId);
  if (!proj) throw new Error(`design-tool: no project folder for session ${sid}`);
  return proj.path;
}

/**
 * (Stage 10.6w) Waits until session `sid`'s stream is open on the main server: its hub made (GET
 * /api/debug/streams?work=1, PIAYN_STUB). freshSession waits for the session's row, not its stream, and the stream's hub opens a little after it
 * (the session's view, its state contributors, its head for up to 500 ms); the stub model saves at once, and a check
 * offered while the session has no hub is skipped at once, `no_tab` (src/design/check.ts announce: a tab still opening
 * it gets no wait, the user's choice) — the Linux runner, run 47988894810: "skipped", the whole step 924 ms.
 */
async function streamOpen(ctx: E2ECtx, sid: string): Promise<void> {
  const end = Date.now() + 15_000 * E2E_SLOW;
  for (;;) {
    const work = ((await (await fetch(`${ctx.srv.base}/api/debug/streams?work=1`)).json()) as { work?: Record<string, unknown> }).work ?? {};
    if (work[sid]) return;
    if (Date.now() > end) throw new Error(`design-tool: session ${sid}'s stream not open (no hub) in ${15 * E2E_SLOW} s; the page's stream: ${await ctx.page.eval("__piayn.events ? __piayn.events.readyState + ' ' + __piayn.events.url : 'none'")}`);
    await Bun.sleep(20);
  }
}

// a system whose colors include those inside its composites: a border's color, a gradient's stops (one through a reference)
const TOKENS = { color: { $type: "color", text: { $value: "#111111" }, a: { $value: "#00ff00" } }, line: { thin: { $type: "border", $value: { width: "2px", color: "#0000ff" } } }, grad: { brand: { $type: "gradient", $value: [{ color: "{color.a}", position: 0 }, { color: "#ff00ff", position: 1 }] } } };
// the system's text color, border and gradient, and one gradient of its own whose first stop (#ff0000) is no system color
const THEMED = `<!doctype html><html><head><meta charset="utf-8"><title>T</title><link rel="stylesheet" href="ds/tokens.css"><style>body{margin:0;font:16px sans-serif;color:var(--color-text);background:transparent}.b{border:var(--line-thin)}.g{height:20px;background-image:var(--grad-brand)}.h{height:20px;background-image:linear-gradient(#ff0000, #ff00ff)}</style></head><body><p data-pid="p" class="b">Text</p><div data-pid="g" class="g"></div><div data-pid="h" class="h"></div></body></html>`;

export default [
  {
    name: "design-tool (Stage 4.0e): a save's card says the version and the check, and Open in Design opens it",
    timeout: 90000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx, ctx.srv);
      await streamOpen(ctx, sid);
      expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
      try {
        await submit(page, `/skill:design STUB_TOOL:design ${JSON.stringify({ action: "save", name: "plans", html: PAGE })}`);
        await page.until(`${card}.length === 1 && ${card}[0].querySelector(".dsg-open")`, "the design card (drawn: a lazy part, Stage 8.8g2)", 60000);
        const want = `${await tr(page, "design.card.saved", { n: 1 })} · ${await tr(page, "design.card.pass")}`;
        // (Stage 10.6n) the check as stored first: a skipped one says why
        const v1 = await page.eval(`fetch("/api/sessions/${sid}/design/h-plans/v/1/check").then((r) => r.json())`) as any;
        expect([v1.status, v1.reason]).toEqual(["pass", undefined]);
        expect(await page.eval(`(() => { const b = ${card}[0]; return [b.dataset.state, b.querySelector(".dsg-status").textContent, b.querySelector(".dsg-name").textContent, b.querySelector(".dsg-open").textContent]; })()`))
          .toEqual(["pass", want, "plans", await tr(page, "design.card.open")]);
        // (Stage 10.5h) the frame the tab measured in is gone
        expect(await page.eval(`document.querySelectorAll("iframe.dsn-check-frame").length`)).toBe(0);
        // a bad page: measured here, failed with each item
        await submit(page, `STUB_TOOL:design ${JSON.stringify({ action: "save", name: "plans", html: BAD })}`);
        await page.until(`${card}.length === 2 && ${card}[1].dataset.state === "fail"`, "the second card, failed", 60000);
        const r = await page.eval(`fetch("/api/sessions/${sid}/design/h-plans/v/2/check").then((r) => r.json())`) as any;
        expect([r.status, r.reason, r.viewports.map((v: any) => v.size)]).toEqual(["fail", undefined, ["390x844", "1280x800"]]);
        expect(r.viewports[0].overflow).toEqual([expect.stringMatching(/^div\[data-pid="wide"\] \(right edge 9\d\d px\)$/)]);
        expect(r.viewports[1].overflow).toEqual([]);
        expect(r.viewports[0].errors).toEqual([expect.stringContaining("uncaught: Error: boom")]);
        expect(r.viewports[0].blocked).toEqual([expect.stringMatching(/^https:\/\/example\.com\/x\.png: blocked \(img-src\)$/)]);
        await page.eval(`(() => { const d = ${card}[0].closest("details"); d.open = true; d.querySelector(".dsg-open").click(); })()`);
        await page.until(`document.getElementById("design") && !document.getElementById("design").hidden && (document.querySelector("#design iframe.dsn-frame") || { src: "http://x/" }).src.includes("/h-plans/v/")`, "the canvas on the design");
        expect(page.errors).toEqual([]);
      } finally {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: false })).toBe(200);
      }
    },
  },
  {
    name: "design-tool (Stage 10.5h): the design system's colors are measured in this tab: a color the page shows that the system lacks, by name",
    timeout: 90000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx, ctx.srv);
      await streamOpen(ctx, sid);
      const dir = join(await projectOf(ctx, sid), ".pi", "design"), tokens = join(dir, "tokens.json");
      const kept = existsSync(tokens) ? readFileSync(tokens, "utf8") : undefined;
      mkdirSync(dir, { recursive: true });
      writeFileSync(tokens, JSON.stringify(TOKENS));
      expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
      try {
        await submit(page, `/skill:design STUB_TOOL:design ${JSON.stringify({ action: "save", name: "themed", html: THEMED, viewports: ["phone"] })}`);
        await page.until(`${card}.length === 1 && ["pass", "fail"].includes(${card}[0].dataset.state)`, "the design card, checked", 60000);
        const r = await page.eval(`fetch("/api/sessions/${sid}/design/h-themed/v/1/check").then((r) => r.json())`) as any;
        expect([r.status, r.reason, r.viewports.map((v: any) => v.size)]).toEqual(["pass", undefined, ["390x844"]]); // (a note, not a failure)
        const sys = r.viewports[0].system;
        // the border's color and the system gradient's stops are the system's (rgb(0, 0, 255), rgb(0, 255, 0), rgb(255, 0, 255))
        expect([sys.offColors, sys.first, sys.colors >= 4]).toEqual([1, ['rgb(255, 0, 0) (1×, e.g. div[data-pid="h"] background-image)'], true]);
        expect(page.errors).toEqual([]);
      } finally {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: false })).toBe(200);
        if (kept === undefined) rmSync(tokens, { force: true }); else writeFileSync(tokens, kept);
      }
    },
  },
  {
    // (Stage 10.5o) the measuring frame is out of process (an opaque origin): its size comes from this tab's renderer, and
    // while this tab's main thread is busy (a tab just loaded) the page loads, waits its 300 ms and is measured at 0×0 —
    // scrollWidth 0 too, so a page 900 px wide passed with no overflow (the Mac smoke's step 16, its first check). The
    // probe now waits for the asked width and says the width it measured at; the server takes no other.
    name: "design-tool (Stage 10.5o): a check measured while the tab is busy still sees the page at the asked width",
    timeout: 90000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx, ctx.srv);
      await streamOpen(ctx, sid);
      expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
      // the tab's main thread busy for 1.5 s right after it puts the frame in (once)
      await page.eval(`(() => { const o = new MutationObserver(() => { if (!document.querySelector("iframe.dsn-check-frame")) return; o.disconnect(); const t = Date.now(); while (Date.now() - t < 1500); }); o.observe(document.body, { childList: true }); })()`);
      try {
        await submit(page, `/skill:design STUB_TOOL:design ${JSON.stringify({ action: "save", name: "busy", html: BAD.replace(/<img[^>]*>|<script>.*?<\/script>/g, ""), viewports: ["phone"] })}`);
        await page.until(`${card}.length === 1 && ["pass", "fail", "skipped"].includes(${card}[0].dataset.state)`, "the design card, checked", 60000);
        const r = await page.eval(`fetch("/api/sessions/${sid}/design/h-busy/v/1/check").then((r) => r.json())`) as any;
        expect([r.status, r.reason, r.viewports[0]?.overflow]).toEqual(["fail", undefined, [expect.stringMatching(/^div\[data-pid="wide"\] \(right edge 9\d\d px\)$/)]]);
        expect(page.errors).toEqual([]);
      } finally {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: false })).toBe(200);
      }
    },
  },
  {
    // (Stage 10.5s, SR5 O6) the probe's script removed itself before the page's own scripts ran: its message key is in
    // no script and nowhere in the markup the page can read (before, the probe stayed first in <html> with its token)
    name: "design-tool (Stage 10.5s): the page's scripts do not find the probe or its key",
    timeout: 90000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx, ctx.srv);
      await streamOpen(ctx, sid);
      expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
      const LOOK = `<!doctype html><html><head><title>L</title><script>const w = "piayn" + "Check"; console.error("probe scripts: " + [...document.scripts].filter((s) => s.textContent.includes(w)).length + ", in the markup: " + document.documentElement.outerHTML.includes(w))</script></head><body><h1 data-pid="t">L</h1></body></html>`;
      try {
        await submit(page, `/skill:design STUB_TOOL:design ${JSON.stringify({ action: "save", name: "look", html: LOOK, viewports: ["phone"] })}`);
        await page.until(`${card}.length === 1 && ["pass", "fail", "skipped"].includes(${card}[0].dataset.state)`, "the design card, checked", 60000);
        const r = await page.eval(`fetch("/api/sessions/${sid}/design/h-look/v/1/check").then((r) => r.json())`) as any;
        expect([r.status, r.reason, r.viewports[0]?.errors]).toEqual(["fail", undefined, ["console.error: probe scripts: 0, in the markup: false"]]);
        expect(page.errors).toEqual([]);
      } finally {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: false })).toBe(200);
      }
    },
  },
] satisfies E2EStep[];
