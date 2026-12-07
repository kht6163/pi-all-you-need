// Stage 3.8q (3.8r: the candidate goes in the call): an archify tool call's card in the chat (web/features/design/Cards.tsx):
// the outcome line, the gate marks and Preview, which opens the delivered diagram in the file viewer's sandboxed preview.
// The stub model calls the tool with a real candidate (the vendored example); the tool writes it into the new session's
// Archify folder on the server (Stage 3.9m), in the user's /skill:archify message (Stage 3.9h, D170: the tool runs only
// then). Runs on the main server (ctx.srv, Stage 5.4e). (Stage 10.5h, D521) Never a browser check: the finalize delivers
// with the geometry gates, its status "skipped", and the card says it is ready.
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "vendor", "archify", "examples", "agent-tool-call.workflow.json");

export default [
  {
    name: "archify-card (Stage 3.8q): a finalize call's card says the diagram is ready, marks the gates, and Preview opens it",
    timeout: 90000,
    async run(ctx) {
      const sid = await freshSession(ctx, ctx.srv);
      const { page } = ctx;
      await submit(page, `/skill:archify STUB_TOOL:archify ${JSON.stringify({ type: "workflow", name: "workflow-e2e", candidate: readFileSync(EXAMPLE, "utf8") })}`);
      await page.until(`document.querySelector("#col details.tool .arc-call .arc-status")`, "the archify card (drawn: a lazy part, Stage 8.8g2)", 60000);
      const want = await tr(page, "archify.card.ready", { type: "workflow" });
      expect(await page.eval(`(() => { const b = document.querySelector("#col details.tool .arc-call"); return [b.dataset.state, b.querySelector(".arc-status").textContent, [...b.querySelectorAll(".arc-gate")].map((g) => g.textContent + ":" + g.dataset.result).slice(0, 3)]; })()`))
        .toEqual(["pass", want, ["validate:pass", "deliver:pass", "check:pass"]]);
      await page.eval(`(() => { const d = document.querySelector("#col details.tool .arc-call").closest("details"); d.open = true; d.querySelector(".arc-preview").click(); })()`);
      await page.until(`!document.getElementById("viewer").hidden && document.querySelector("#fv-body iframe.fv-frame") && ${layers(1)}`, "the diagram in the viewer");
      expect(await page.eval<string>(`document.getElementById("fv-title").title`)).toEndWith(`/data/archify/${sid}/workflow-e2e/workflow-e2e.html`); // (on the server, Stage 3.9m)
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("viewer").hidden && ${layers(0)}`, "the viewer closed");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
