// 17 (stage-2-3.md §7, D521): an Archify diagram (the vendor's workflow example) is delivered with the browser gate
// skipped (ARCHIFY_CHROME "" pinned) — and while it is made no Chrome runs below the server (step 16's own Chrome has
// its own profile and is ended by then).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, below, must, newSession, project, serve, switchOn, toolOut, tools, type Step } from "./_lib.ts";

export default {
  n: 17, name: "archify-no-chrome", limitMs: 150_000,
  async run() {
    const s = await serve();
    await switchOn("design");
    await switchOn("archify");
    const sid = (await newSession(await project())).id;
    const candidate = readFileSync(join(ROOT, "vendor", "archify", "examples", "agent-tool-call.workflow.json"), "utf8");
    const browsers = new Set<string>();
    let looks = 0;
    const watch = setInterval(() => { try { looks++; for (const p of below(s.pid)) if (/chrom|headless|remote-debugging/i.test(p.args)) browsers.add(p.args.slice(0, 200)); } catch {} }, 50);
    let t: any;
    try {
      [t] = await tools(sid, `/skill:archify STUB_TOOL:archify ${JSON.stringify({ type: "workflow", name: "smoke-flow", candidate })}`, 120_000);
    } finally { clearInterval(watch); }
    must(t, "no archify tool call");
    const out = toolOut(t);
    must(t.status !== "error", `archify: ${out.slice(0, 300)}`);
    must(browsers.size === 0, `a browser below the server: ${[...browsers].join(" | ")}`);
    return `delivered; ${looks} ps looks, no browser; ${out.replace(/\s+/g, " ").slice(0, 100)}`;
  },
} satisfies Step;
