// A bash tool pinned to one directory, with a hard timeout cap, a smaller output cap, and a scrubbed environment.
import { createBashTool } from "@earendil-works/pi-durable/tools";

export type SafeBashOptions = {
  cwd: string;
  maxTimeoutSec?: number; // hard cap; the model's own timeout can only be shorter
  maxBytes?: number;
  maxLines?: number;
};

export function createSafeBashTool(opts: SafeBashOptions) {
  const maxTimeout = opts.maxTimeoutSec ?? 30;
  const base = createBashTool({
    prepare: (execution) => {
      execution.cwd = opts.cwd; // fixed cwd, regardless of the conversation's cwd
      execution.inheritEnv = false; // nothing from the host process environment
      execution.env = {
        PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        HOME: opts.cwd,
        LANG: "C.UTF-8",
        TZ: process.env.TZ ?? "Asia/Seoul",
      };
    },
  });
  return {
    ...base,
    description: `${base.description} Runs in a fixed scratch directory; timeout is capped at ${maxTimeout}s.`,
    outputLimits: { ...(base as any).outputLimits, retain: "tail", maxBytes: opts.maxBytes ?? 16 * 1024, maxLines: opts.maxLines ?? 400 },
    execute: (args: any, api: any, context: any) => {
      const timeout = Math.min(typeof args.timeout === "number" && args.timeout > 0 ? args.timeout : maxTimeout, maxTimeout);
      return base.execute({ ...args, timeout }, api, context);
    },
  } as typeof base;
}
