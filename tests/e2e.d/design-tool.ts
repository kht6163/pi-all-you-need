// Stage 4.0e (D189): a design tool call's card in the chat (public/app.d/design-tool.js): with the "design" switch on,
// the user's /skill:design message lets the stub model save a page; the card says "v1 saved · check passed" (or
// skipped without Chrome) and Open in Design marks the session as design mode's (POST /design/open {design}) and opens
// the canvas (App.design.open, Stage 4.0b) or, before it is there, says so in a notice. Runs on the fragment server; the
// switch is turned off again at the end.
import { expect } from "bun:test";
import { chromeDir } from "../../src/archify.ts";
import { freshSession, postFromPage, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const PAGE = `<!doctype html><html><head><title>Plans</title><style>body{margin:0;color:#111;background:#fff}</style></head><body><h1 data-pid="hero-title">Plans</h1></body></html>`;

export default [
  {
    name: "design-tool (Stage 4.0e): a save's card says the version and the check, and Open in Design opens it",
    timeout: 90000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      expect(await postFromPage(page, "/api/extensions", { id: "design", on: true })).toBe(200);
      try {
        await submit(page, `/skill:design STUB_TOOL:design ${JSON.stringify({ action: "save", name: "plans", html: PAGE })}`);
        await page.until(`document.querySelector("#col details.tool .dsg-call")`, "the design card", 60000);
        const pass = !!chromeDir();
        const want = `${await tr(page, "design.card.saved", { n: 1 })} · ${await tr(page, pass ? "design.card.pass" : "design.card.skipped")}`;
        expect(await page.eval(`(() => { const b = document.querySelector("#col details.tool .dsg-call"); return [b.dataset.state, b.querySelector(".dsg-status").textContent, b.querySelector(".dsg-name").textContent, b.querySelector(".dsg-open").textContent]; })()`))
          .toEqual([pass ? "pass" : "skipped", want, "plans", await tr(page, "design.card.open")]);
        await page.eval(`(() => { const d = document.querySelector("#col details.tool .dsg-call").closest("details"); d.open = true; d.querySelector(".dsg-open").click(); })()`);
        if (await page.eval<boolean>(`typeof App !== "undefined" && !!App.design && typeof App.design.open === "function"`)) {
          await page.until(`document.getElementById("design") && !document.getElementById("design").hidden`, "the canvas");
        } else {
          const note = await tr(page, "design.card.noCanvas");
          await page.until(`document.getElementById("notice").textContent === ${JSON.stringify(note)}`, "the notice");
        }
        expect(page.errors).toEqual([]);
      } finally {
        expect(await postFromPage(page, "/api/extensions", { id: "design", on: false })).toBe(200);
      }
    },
  },
] satisfies E2EStep[];
