// Stage 4.0e (D189): a design tool call's card in the chat (web/features/design/Cards.tsx): with the "design" switch on,
// the user's /skill:design message lets the stub model save a page; the card says "v1 saved · check passed" and Open in
// Design marks the session as design mode's (POST /design/open {design}) and opens the canvas on that design
// (App.design.open, Stage 4.0b). Stage 10.5h (D521): the check runs in this tab (web/features/design/check-run.ts: the
// session's state offers it, the tab claims it and measures the page in a hidden sandboxed frame) — the test's Chrome is
// the user's browser; a page that is too wide, throws and loads an outside image fails with each item, by name. Runs on
// the main server (ctx.srv); the switch is turned off again at the end.
import { expect } from "bun:test";
import { freshSession, postFromPage, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const PAGE = `<!doctype html><html><head><title>Plans</title><style>body{margin:0;color:#111;background:#fff}</style></head><body><h1 data-pid="hero-title">Plans</h1></body></html>`;
const BAD = `<!doctype html><html><head><title>Bad</title><style>body{margin:0;color:#111;background:#fff}.wide{width:900px;height:20px}</style></head><body><h1 data-pid="t">Bad</h1><div class="wide" data-pid="wide">wide</div><img src="https://example.com/x.png" alt=""><script>throw new Error("boom")</script></body></html>`;
const card = `document.querySelectorAll("#col details.tool .dsg-call")`;

export default [
  {
    name: "design-tool (Stage 4.0e): a save's card says the version and the check, and Open in Design opens it",
    timeout: 90000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx, ctx.srv);
      expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
      try {
        await submit(page, `/skill:design STUB_TOOL:design ${JSON.stringify({ action: "save", name: "plans", html: PAGE })}`);
        await page.until(`${card}.length === 1 && ${card}[0].querySelector(".dsg-open")`, "the design card (drawn: a lazy part, Stage 8.8g2)", 60000);
        const want = `${await tr(page, "design.card.saved", { n: 1 })} · ${await tr(page, "design.card.pass")}`;
        expect(await page.eval(`(() => { const b = ${card}[0]; return [b.dataset.state, b.querySelector(".dsg-status").textContent, b.querySelector(".dsg-name").textContent, b.querySelector(".dsg-open").textContent]; })()`))
          .toEqual(["pass", want, "plans", await tr(page, "design.card.open")]);
        // (Stage 10.5h) the frame the tab measured in is gone
        expect(await page.eval(`document.querySelectorAll("iframe.dsn-check-frame").length`)).toBe(0);
        // a bad page: measured here, failed with each item
        await submit(page, `STUB_TOOL:design ${JSON.stringify({ action: "save", name: "plans", html: BAD })}`);
        await page.until(`${card}.length === 2 && ${card}[1].dataset.state === "fail"`, "the second card, failed", 60000);
        const r = await page.eval(`fetch("/api/sessions/${sid}/design/h-plans/v/2/check").then((r) => r.json())`) as any;
        expect([r.status, r.viewports.map((v: any) => v.size)]).toEqual(["fail", ["390x844", "1280x800"]]);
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
] satisfies E2EStep[];
