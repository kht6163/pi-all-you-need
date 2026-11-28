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
import { rawCutStart, StreamMasker } from "./mask.ts";
import { toolEnv } from "./sandbox.ts";

/**
 * Timeouts (Stage 3.9w2, D186): a call without `timeout` gets BASH_DEFAULT_TIMEOUT_SEC; the model may pass a longer one
 * for a long build or test run, up to BASH_MAX_TIMEOUT_SEC (a server or watcher belongs in the background tool).
 */
export const BASH_DEFAULT_TIMEOUT_SEC = 120;
export const BASH_MAX_TIMEOUT_SEC = 1800;
/** The timeout one call runs with: the model's `timeout` when it is a positive number, else the default; never over the cap. */
export const bashTimeout = (asked: unknown, def: number, max: number): number => Math.min(typeof asked === "number" && asked > 0 ? asked : def, max);
export type SafeBashOptions = { defaultTimeoutSec?: number; maxTimeoutSec?: number; maxBytes?: number; maxLines?: number; spillDir?: string };

/** Output an environment omitted (pi-durable ShellOutputSkip: an SSH host's window, src/ssh/remote-run.ts windowCut). */
export type OutputSkip = { bytes: number; newlines: number; endsWithNewline: boolean };
/** Text dropped as a skip. */
const skipOf = (text: string): OutputSkip => {
  let n = 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) n++;
  return { bytes: Buffer.byteLength(text, "utf8"), newlines: n, endsWithNewline: text.endsWith("\n") };
};
/** Two omissions one after the other as one: the counts added, the later one's end (an empty one changes nothing). */
const joinSkips = (a: OutputSkip | undefined, b: OutputSkip): OutputSkip | undefined => {
  if (b.bytes <= 0) return a;
  if (!a || a.bytes <= 0) return { bytes: b.bytes, newlines: b.newlines, endsWithNewline: b.endsWithNewline };
  return { bytes: a.bytes + b.bytes, newlines: a.newlines + b.newlines, endsWithNewline: b.endsWithNewline };
};

export function createSafeBashTool(opts: SafeBashOptions) {
  return safeBash(createBashTool({
    // cwd stays pi-durable's (the env's cwd: the project root); HOME is the sandbox's (createConfinedEnv piaynHome)
    prepare: (execution, api: any) => {
      // an SSH remote project's env (Stage 3.9e1, src/ssh/env.ts): the host's captured login environment stays (review I5)
      if (api?.env?.piaynRemote) return;
      execution.inheritEnv = false;
      execution.env = toolEnv(String(api?.env?.piaynHome ?? api?.env?.cwd ?? "/"));
    },
  }), opts);
}

/**
 * piayn's bash around pi-durable's `base`: its timeout, output caps and the streamed output's masking. What `base`
 * returns goes back as it is (a park too: pi-durable 1.6, Stage 6.1c, tests/park-guards.test.ts), but for the spill
 * file's path; `cancel` and the rest of the tool are kept.
 */
export function safeBash<B extends ReturnType<typeof createBashTool>>(base: B, opts: SafeBashOptions): B {
  const maxTimeout = opts.maxTimeoutSec ?? BASH_MAX_TIMEOUT_SEC;
  const defaultTimeout = Math.min(opts.defaultTimeoutSec ?? BASH_DEFAULT_TIMEOUT_SEC, maxTimeout);
  return {
    ...base,
    description: `${base.description.replace(/ If truncated, full output is saved to a temp file\./, "")} Runs in a sandbox that only sees the project folder. The timeout is ${defaultTimeout}s unless you pass \`timeout\` (seconds): give a long build, install or test run the time it needs, up to ${maxTimeout}s. Start servers, watchers and anything that should keep running with the background tool instead.`,
    outputLimits: { ...(base as any).outputLimits, retain: "tail", maxBytes: opts.maxBytes ?? 16 * 1024, maxLines: opts.maxLines ?? 400 },
    execute: async (args: any, api: any, context: any) => {
      const timeout = bashTimeout(args.timeout, defaultTimeout, maxTimeout);
      // (Stage 6.2f, D345) an omission goes with the next text emitted, before it (pi-durable's OutputBuffer.push(chunk,
      // skipped)): `skipped += skip` added an object to a number ("0[object Object]": NaN counts, truncated lost) and
      // put the text held back before a skip after it. That text can never be in the window (what follows a skip is
      // more than the window): it is dropped, counted in the skip.
      let skipped: OutputSkip | undefined;
      const masker = new StreamMasker((text) => {
        const s = skipped;
        skipped = undefined;
        s ? api.output(text, s) : api.output(text);
      });
      // (Stage 6.2g, D345) the text after a skip starts where the host cut the raw output (windowCut: by bytes in a long
      // line, or at a line break), before this masking: the rest of a known value or a login token it split is no longer
      // recognized (exact match, hash) and was in the model's output. It is dropped too, counted in the skip (rawCutStart:
      // a known value's end, line breaks too; the base64url run it starts with, up to 42 characters).
      // (a skip with no text after it, or a text all dropped: the next text starts where the cut was, judged then)
      let startPending = false;
      const cutStart = (text: string): string => {
        const cut = rawCutStart(text);
        if (cut > 0) skipped = joinSkips(skipped, skipOf(text.slice(0, cut)));
        startPending = cut === text.length;
        return text.slice(cut);
      };
      const skip = (s: OutputSkip, text: string): string => {
        skipped = joinSkips(skipped, skipOf(masker.discard()));
        skipped = joinSkips(skipped, { bytes: Number(s.bytes) || 0, newlines: Number(s.newlines) || 0, endsWithNewline: s.endsWithNewline === true });
        return cutStart(text);
      };
      /** Everything held out now, an omission at the end too (it counts, with no text after it). */
      const flush = () => {
        masker.flush();
        if (skipped) { const s = skipped; skipped = undefined; api.output("", s); }
      };
      let spillPath: string | undefined;
      const maskedApi = new Proxy(api, {
        get(t, p, r) {
          if (p === "output") return (text: string, s?: OutputSkip) => { masker.push(s && typeof s === "object" ? skip(s, String(text)) : startPending ? cutStart(String(text)) : String(text)); };
          if (p === "retainedOutput") return () => { flush(); return t.retainedOutput(); };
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
        try { flush(); } catch {}
        if (spillPath && opts.spillDir && spillPath.startsWith(opts.spillDir + sep)) rmSync(dirname(spillPath), { recursive: true, force: true });
      }
    },
  } as typeof base;
}
