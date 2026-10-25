// The bash tool: cwd = the session's project root (set by pi-durable from the env), hard timeout cap, smaller output cap, allowlisted environment.
// The command itself runs through the environment's shell, which in piayn is the bwrap sandbox (see sandbox.ts).
// Streamed output is masked at the execution level before it reaches pi.live / the transcript: exact known secret values
// only (API key, $ENV header values, login token; vendor patterns and heuristics are display-only, see mask.ts), and
// the last 128 characters are held back until more output arrives or the command ends, so a secret split across two
// chunks is still caught. Spilled full-output files (unmasked) live in $PIAYN_HOME/data/run/spill (700) and are
// deleted as soon as the tool finishes.
import { rmSync } from "node:fs";
import { dirname, sep } from "node:path";
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { StreamMasker } from "./mask.ts";
import { toolEnv } from "./sandbox.ts";

export type SafeBashOptions = { maxTimeoutSec?: number; maxBytes?: number; maxLines?: number; spillDir?: string };

export function createSafeBashTool(opts: SafeBashOptions) {
  const maxTimeout = opts.maxTimeoutSec ?? 120;
  const base = createBashTool({
    // cwd stays pi-durable's (the env's cwd: the project root); HOME is the sandbox's (createConfinedEnv piaynHome)
    prepare: (execution, api: any) => {
      // an SSH remote project's env (Stage 3.9e1, src/ssh/env.ts): the host's captured login environment stays (review I5)
      if (api?.env?.piaynRemote) return;
      execution.inheritEnv = false;
      execution.env = toolEnv(String(api?.env?.piaynHome ?? api?.env?.cwd ?? "/"));
    },
  });
  return {
    ...base,
    description: `${base.description.replace(/ If truncated, full output is saved to a temp file\./, "")} Runs in a sandbox that only sees the project folder; timeout is capped at ${maxTimeout}s.`,
    outputLimits: { ...(base as any).outputLimits, retain: "tail", maxBytes: opts.maxBytes ?? 16 * 1024, maxLines: opts.maxLines ?? 400 },
    execute: async (args: any, api: any, context: any) => {
      const timeout = Math.min(typeof args.timeout === "number" && args.timeout > 0 ? args.timeout : maxTimeout, maxTimeout);
      let skipped = 0;
      const masker = new StreamMasker((text) => {
        const s = skipped;
        skipped = 0;
        s ? api.output(text, s) : api.output(text);
      });
      let spillPath: string | undefined;
      const maskedApi = new Proxy(api, {
        get(t, p, r) {
          if (p === "output") return (text: string, skip?: number) => { if (skip) skipped += skip; masker.push(String(text)); };
          if (p === "retainedOutput") return () => { masker.flush(); return t.retainedOutput(); };
          if (p === "diagnostic") return (d: any) => {
            const m = /^Full output: (.+)$/.exec(d?.message ?? "");
            if (m) { spillPath = m[1]; return t.diagnostic({ ...d, message: "Output exceeded the limit; only the tail is kept." }); }
            return t.diagnostic(d);
          };
          const v = Reflect.get(t, p, r);
          return typeof v === "function" ? v.bind(t) : v;
        },
      });
      try {
        const result: any = await base.execute({ ...args, timeout }, maskedApi, context);
        if (result?.structuredOutput?.fullOutputPath) {
          const { fullOutputPath: _gone, ...rest } = result.structuredOutput;
          return { ...result, structuredOutput: rest };
        }
        return result;
      } finally {
        try { masker.flush(); } catch {}
        if (spillPath && opts.spillDir && spillPath.startsWith(opts.spillDir + sep)) rmSync(dirname(spillPath), { recursive: true, force: true });
      }
    },
  } as typeof base;
}
