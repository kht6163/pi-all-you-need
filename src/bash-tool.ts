// The bash tool: fixed cwd (the workspace), hard timeout cap, smaller output cap, allowlisted environment.
// The command itself runs through the environment's shell, which in piayn is the bwrap sandbox (see sandbox.ts).
// Streamed output is masked before it reaches pi.live / the transcript.
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { maskAll } from "./mask.ts";
import { toolEnv } from "./sandbox.ts";

export type SafeBashOptions = { cwd: string; maxTimeoutSec?: number; maxBytes?: number; maxLines?: number };

export function createSafeBashTool(opts: SafeBashOptions) {
  const maxTimeout = opts.maxTimeoutSec ?? 120;
  const base = createBashTool({
    prepare: (execution) => {
      execution.cwd = opts.cwd;
      execution.inheritEnv = false;
      execution.env = toolEnv(opts.cwd);
    },
  });
  return {
    ...base,
    description: `${base.description} Runs in a sandbox that only sees the workspace; timeout is capped at ${maxTimeout}s.`,
    outputLimits: { ...(base as any).outputLimits, retain: "tail", maxBytes: opts.maxBytes ?? 16 * 1024, maxLines: opts.maxLines ?? 400 },
    execute: (args: any, api: any, context: any) => {
      const timeout = Math.min(typeof args.timeout === "number" && args.timeout > 0 ? args.timeout : maxTimeout, maxTimeout);
      const maskedApi = new Proxy(api, {
        get(t, p, r) {
          if (p === "output") return (text: string, ...rest: unknown[]) => t.output(maskAll(String(text)), ...rest);
          const v = Reflect.get(t, p, r);
          return typeof v === "function" ? v.bind(t) : v;
        },
      });
      return base.execute({ ...args, timeout }, maskedApi, context);
    },
  } as typeof base;
}
