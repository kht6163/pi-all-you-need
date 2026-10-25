// Stage 3.8q: an archify tool call's card in the chat (public/app.d/archify.js): the outcome line, the gate marks and
// Preview, which opens the delivered diagram in the file viewer's sandboxed preview. The stub model calls the tool on a
// real candidate (the vendored example) in the new session's Archify folder (shown by the archify_output section);
// runs on the fragment server. The folder goes with the session (not deleted here: the next module loads afresh).
import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freshSession, layers, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const EXAMPLE = join(import.meta.dir, "..", "..", "vendor", "archify", "examples", "agent-tool-call.workflow.json");
const lastAnswer = `[...document.querySelectorAll("#col .msg-assistant")].map((m) => m.textContent).pop() || ""`;

export default [
  {
    name: "archify-card (Stage 3.8q): a finalize call's card says the diagram is ready, marks the gates, and Preview opens it",
    timeout: 90000,
    async run(ctx) {
      const sid = await freshSession(ctx);
      const { page } = ctx;
      await submit(page, "STUB_SECTION:archify_output");
      await page.until(`(${lastAnswer}).includes("archify_output=/")`, "the session's Archify folder");
      // (the item's text from the server: the rendered answer has no line breaks)
      const st = (await (await fetch(`${ctx.fragSrv.base}/api/sessions/${sid}/state`)).json()) as { items: { type: string; text?: string }[] };
      const folder = String([...st.items].reverse().find((x) => x.type === "assistant")?.text ?? "").split("archify_output=")[1].split("\n")[0].trim();
      writeFileSync(join(folder, "candidate.json"), readFileSync(EXAMPLE));
      await submit(page, `STUB_TOOL:archify ${JSON.stringify({ type: "workflow", candidate: "candidate.json", output: "flow.html" })}`);
      await page.until(`document.querySelector("#col details.tool .arc-call")`, "the archify card", 60000);
      const want = await tr(page, "archify.card.ready", { type: "workflow" });
      expect(await page.eval(`(() => { const b = document.querySelector("#col details.tool .arc-call"); return [b.dataset.state, b.querySelector(".arc-status").textContent, [...b.querySelectorAll(".arc-gate")].map((g) => g.textContent + ":" + g.dataset.result).slice(0, 3)]; })()`))
        .toEqual(["pass", want, ["validate:pass", "deliver:pass", "check:pass"]]);
      await page.eval(`(() => { const d = document.querySelector("#col details.tool .arc-call").closest("details"); d.open = true; d.querySelector(".arc-preview").click(); })()`);
      await page.until(`!document.getElementById("viewer").hidden && document.querySelector("#fv-body iframe.fv-frame") && ${layers(1)}`, "the diagram in the viewer");
      expect(await page.eval(`document.getElementById("fv-title").title`)).toBe(join(folder, "flow.html"));
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("viewer").hidden && ${layers(0)}`, "the viewer closed");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
