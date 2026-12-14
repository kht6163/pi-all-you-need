// The bash tool: cwd = the session's project root (set by pi-durable from the env), hard timeout cap, smaller output cap, allowlisted environment.
// The command itself runs through the environment's shell: the project's shell script on this computer (Stage 6.4a,
// src/host-shell.ts hostShellScript), or an SSH host's.
// Streamed output is masked at the execution level before it reaches pi.live / the transcript: exact known secret values
// only (API key, $ENV header values, login token; vendor patterns and heuristics are display-only, see mask.ts), and
// the last 128 characters are held back until more output arrives or the command ends, so a secret split across two
// chunks is still caught. No spill (Stage 6.4s, D352): the envs piayn makes (src/host-exec-env.ts, src/ssh/env.ts) drop
// pi-durable's `spill`, so the whole output (unmasked) is never written to a file; should an env still spill, its
// "Full output: <path>" is not passed on and its folder (under $PIAYN_HOME/data/run/spill) is removed when the tool
// finishes. A cut output ends with pi-durable's own notice, "Output truncated to its end: N lines, M bytes dropped"
// (Stage 6.2x, D346, see keepOutput).
import { rmSync } from "node:fs";
import { dirname, sep } from "node:path";
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { rawCutStart, StreamMasker } from "./mask.ts";
import { toolEnv } from "./host-shell.ts";

/**
 * Timeouts (Stage 3.9w2, D186): a call without `timeout` gets BASH_DEFAULT_TIMEOUT_SEC; the model may pass a longer one
 * for a long build or test run, up to BASH_MAX_TIMEOUT_SEC (a server or watcher belongs in the background tool).
 */
export const BASH_DEFAULT_TIMEOUT_SEC = 120;
export const BASH_MAX_TIMEOUT_SEC = 1800;
/** The timeout one call runs with: the model's `timeout` when it is a positive number, else the default; never over the cap. */
export const bashTimeout = (asked: unknown, def: number, max: number): number => Math.min(typeof asked === "number" && asked > 0 ? asked : def, max);
/**
 * (Stage 6.6b, D356) The `timeout` argument as the model reads it: pi-durable's says "Timeout in seconds (optional, no
 * default timeout)", but a call without one runs `def` seconds and none runs longer than `max` (bashTimeout).
 */
export const timeoutArgText = (def: number, max: number) => `Timeout in seconds (optional, default ${def}, at most ${max})`;
/** `parameters` with that description on its `timeout` (copies: pi-durable's schema object is one for every tool). */
const withTimeoutArg = <P>(parameters: P, def: number, max: number): P => {
  const p = parameters as any, t = p?.properties?.timeout;
  if (!t || typeof t !== "object") return parameters;
  return { ...p, properties: { ...p.properties, timeout: { ...t, description: timeoutArgText(def, max) } } };
};
export type SafeBashOptions = { defaultTimeoutSec?: number; maxTimeoutSec?: number; maxBytes?: number; maxLines?: number; spillDir?: string };

/**
 * The window of a call's output the model gets (its outputLimits, retain "tail": pi-durable keeps the last lines in an
 * OutputBuffer of these limits, and an SSH host's helper sends only that tail, harness/tool.js outputWindow) unless
 * SafeBashOptions sets others.
 */
export const BASH_MAX_LINES = 400;
export const BASH_MAX_BYTES = 16 * 1024;
/**
 * (Stage 6.2y, D347) pi-durable's sentence of its own limits (truncate.ts DEFAULT_MAX_LINES, DEFAULT_MAX_BYTES: 2000
 * lines, 50KB, which are its spill's thresholds), and of the spill's temp file after it: the model read "last 2000 lines
 * or 50KB" and got 400 lines, 16 KiB. The description says the window's own (a cut one ends with pi-durable's notice,
 * "Output truncated to its end: N lines, M bytes dropped", Stage 6.2x). (The temp file's sentence goes on its own too:
 * a pi-durable that words the first one otherwise leaves its numbers, which tests/bash-tool.test.ts names; review.)
 */
const LIMITS_SENTENCE = /Output is truncated to last \d+ lines or [\d.]+KB \(whichever is hit first\)\.( If truncated, full output is saved to a temp file\.)?/;
/** The window as the description says it: whole KiB as pi-durable writes its own ("16KB"), else bytes. */
const limitsSentence = (maxLines: number, maxBytes: number) =>
  `Output is truncated to last ${maxLines} lines or ${maxBytes % 1024 === 0 ? `${maxBytes / 1024}KB` : `${maxBytes} bytes`} (whichever is hit first).`;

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

/**
 * (Stage 6.2x, D346) A bash result as afterTool returns it: `masked` (its exec-masked copy) with the output array
 * pi-durable gave the hook. pi-durable ends a result whose streamed output its tail window cut with its notice ("Output
 * truncated to its end: N lines, M bytes dropped"; harness/tool.js finalResult, and afterHarnessResult for an
 * interrupted call's slot) only while every afterTool hook kept that array (`final.output === output`); the copy lost it,
 * so the model got the window's lines without a word that they were the end. bash never returns an output of its own
 * (pi-durable's bash: the retained window), so the array is the one pi-durable made for this call (finalResult's, an
 * interrupted call's fromSlot, a refused call's []): the masked items are written into it, all of them (the notice
 * needs the array, not its items; review). The counts are pi-durable's buffer's: of the output as it reached it,
 * exec-masked by the stream (a known value counts as its marker), and an SSH host's skips as its helper counted them
 * (what never crossed, raw). An array that cannot be written (none from pi-durable): the masked copy, no notice.
 */
export function keepOutput<R>(given: R, masked: R): R {
  const out = (given as any)?.output, m = (masked as any)?.output;
  if (!Array.isArray(out) || !Array.isArray(m) || out === m) return masked;
  try { out.splice(0, out.length, ...m); } catch { return masked; }
  return { ...masked, output: out };
}

export function createSafeBashTool(opts: SafeBashOptions) {
  return safeBash(createBashTool({
    // cwd stays pi-durable's (the env's cwd: the project root); HOME is the project env's (createConfinedEnv piaynHome)
    prepare: (execution, api: any) => {
      // an SSH remote project's env (Stage 3.9e1, src/ssh/env.ts): the host's captured login environment stays (review I5)
      if (api?.env?.piaynRemote) return;
      execution.inheritEnv = false;
      execution.env = toolEnv(String(api?.env?.piaynHome ?? api?.env?.cwd ?? "/"));
      // (Stage 12.1v, D624) the session's temporary folder, made now: the project's shell script turns it into TMPDIR,
      // TMP and TEMP (src/host-shell.ts; none when its path is too long for sockets, src/session-tmp.ts tmpEnv)
      const tmp = api?.env?.piaynTmp;
      const t = tmp && typeof tmp.env === "function" ? tmp.env() : undefined;
      if (t?.TMPDIR) execution.env.PIAYN_SESSION_TMP = t.TMPDIR;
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
  const maxBytes = opts.maxBytes ?? BASH_MAX_BYTES, maxLines = opts.maxLines ?? BASH_MAX_LINES;
  return {
    ...base,
    description: `${base.description.replace(LIMITS_SENTENCE, () => limitsSentence(maxLines, maxBytes)).replace(/ If truncated, full output is saved to a temp file\./, "")} The timeout is ${defaultTimeout}s unless you pass \`timeout\` (seconds): give a long build, install or test run the time it needs, up to ${maxTimeout}s. Start servers, watchers and anything that should keep running with the background tool instead.`,
    parameters: withTimeoutArg(base.parameters, defaultTimeout, maxTimeout),
    outputLimits: { ...(base as any).outputLimits, retain: "tail", maxBytes, maxLines },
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
            // the spill's "Full output: <path>": this server's file (its spill folder, removed below), never the model's.
            // (Stage 6.2x, D346) Not passed on at all: it said "Output exceeded the limit; only the tail is kept." past
            // pi-durable's spill thresholds (2000 lines, 50 KiB), and such an output is past the window too (400 lines,
            // 16 KiB), which pi-durable's notice reports with its counts (keepOutput): one notice, not two (unless the
            // masking shrank it within the window: then the model has all of it, and no notice). (review: by its code too,
            // and a path with a line break is still the spill's)
            const msg = String(d?.message ?? "");
            if (d?.code === "full_output" || msg.startsWith("Full output: ")) {
              if (msg.startsWith("Full output: ")) spillPath = msg.slice("Full output: ".length);
              return;
            }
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
