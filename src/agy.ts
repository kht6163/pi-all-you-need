/**
 * The Antigravity CLI (`agy`) as piayn runs it (Stage 9.5i, D451; design .wt/notes/9.5/design-agy.md §2, §5; after
 * pi-pocket (MIT) PR #446 and #453, src/server/extensions/antigravity.ts and antigravity/steps.ts): the pure parts, with
 * no process, file or route of its own — the feature (src/features/antigravity.ts, Stage 9.5j) builds on them.
 *
 *  - agyRunArgv: a run's argv — a fixed `bash -c 'exec 2>&1 "$@"'` (stderr joins stdout; bash never reads the values)
 *    and agy's absolute path, the flags only the owner's settings choose (mode, sandbox, model, effort, agent, time
 *    limit) and a conversation id (a UUID), `-p <task>` last. The task is one argv element.
 *  - agyRunEnv / agyQueryEnv: what goes over the project's environment (src/host-shell.ts hostToolEnv): the steer
 *    inbox, the auto-compact override, the server's own XDG_*_HOME when absolute, its proxy and CA variables. Nothing
 *    else of the server's (provider keys, PIAYN_*, GH_*) ever reaches agy.
 *  - agyQueryArgv: `agy models | agents | --version` (the settings sheet's lookups; src/host-launch.ts hostRun).
 *  - agyBinary: which agy (PIAYN_AGY in tests, else the owner's absolute path, else the first `agy` on the server's
 *    PATH among its absolute entries).
 *  - AgyStream / parseAgyStream: agy's `--output-format stream-json` NDJSON (init, step_update, result) and any plain
 *    line (a notice), read a line at a time (a background kind's observer gets the masked output line by line).
 *  - agyEndText / agyReport: the agent's message when a run ends and the output action's report — the run's own words
 *    fenced (<antigravity-response>, unfenced inside) or quoted on one line: data, not instructions.
 *  - agyTextRefusal / agySecretKinds: a task or steer that holds a secret is refused (Google may review what agy is
 *    sent): the secrets piayn knows (src/mask.ts checkSecrets) and the shapes of common ones.
 *  - parseAgyModels / parseAgyAgents: the lookups' output, capped.
 *  - agySettings / agySpecHash: the owner's settings checked, and the hash of the parts the owner approves.
 * Tests run tests/fixtures/fake-agy only (tests/helpers/agy.ts; NO_AGY by default): never a real agy or Google.
 */
import { createHash } from "node:crypto";
import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { bgDuration, bgOutcome, BACKGROUND_PREFIX, type BgRecord } from "./background.ts";
import { checkSecrets, maskAll, maskClip } from "./mask.ts";
import { CLIPPED, ONE_LINE, quote, QUOTED, unfence } from "./fence.ts";
import { stripAnsi } from "./shell.ts";

/** A task's and a steer's longest (characters). */
export const AGY_MAX_TASK = 30_000;
export const AGY_MAX_STEER = 4_000;
/** agy's conversation ids. */
export const AGY_CONVERSATION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What a model id or an agent name may look like (the settings; a lookup's entries). */
export const AGY_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
export const AGY_AGENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** The steer worker's name (src/agy-worker, Stage 9.5k): not pi-pocket's `pi-worker`, so both can live on one computer. */
export const AGY_WORKER = "piayn-worker";
/** The env variable the steer worker's hooks read the inbox's folder from. */
export const AGY_INBOX_ENV = "PIAYN_AGY_INBOX";
/** How the argv's shape changes: in the approval hash, so a piayn that builds another argv asks the owner again. */
export const AGY_ARGV_VERSION = 1;

/** What each mode adds to agy's command line (only the owner's setting chooses it; agy's `-p` default is auto). */
export const AGY_MODES = {
  plan: ["--mode", "plan"],
  "accept-edits": ["--mode", "accept-edits"],
  auto: ["--mode", "auto"],
  "skip-permissions": ["--dangerously-skip-permissions"],
} as const satisfies Record<string, readonly string[]>;
export type AgyMode = keyof typeof AGY_MODES;
export const AGY_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type AgyEffort = (typeof AGY_EFFORTS)[number];
const BAKED_EFFORT = /-(?:low|medium|high|xhigh|max)$/i;

/** Orchestrator models set their planner's and executor's effort themselves: no `--effort` for them. */
export function isOrchestratorModel(model: string): boolean {
  const t = model.trim();
  return /^gemini-pro-orchestrator(?:$|[-\s(])/i.test(t) || /^orchestrator(?:$|[-\s(])/i.test(t);
}
/** A model whose id carries its effort (`…-xhigh`) or an orchestrator: `--effort` would conflict or not apply. */
export function modelHasBakedEffort(model: string): boolean {
  const t = model.trim();
  return t !== "" && (isOrchestratorModel(t) || BAKED_EFFORT.test(t));
}

// ---- the owner's settings ----------------------------------------------------------------------------------------
export type AgySettings = {
  /** agy's absolute path; "": the first `agy` on the server's PATH. */
  path: string;
  mode: AgyMode;
  sandbox: boolean;
  approveEachRun: boolean;
  /** A custom agent; "": the steer worker when useWorker (and installed), else agy's own. */
  agent: string;
  useWorker: boolean;
  autoResume: boolean;
  model: string;
  effort: AgyEffort | "";
  /** agy's --print-timeout (minutes; 0: none). */
  timeLimitMinutes: number;
  /** AGY_CLI_AUTO_COMPACT_OVERRIDE ("": agy's default). */
  autoCompact: string;
};
export const AGY_DEFAULTS: AgySettings = {
  path: "", mode: "plan", sandbox: true, approveEachRun: true, agent: "", useWorker: true, autoResume: true,
  model: "", effort: "", timeLimitMinutes: 30, autoCompact: "",
};
export const AGY_MAX_MINUTES = 24 * 60;
/** A setting refused: its name and why (English; a route's 400 bad_agy_setting). */
export class AgySettingError extends Error {
  constructor(readonly setting: string, message: string) { super(message); }
}
/**
 * The settings `raw` gives over `base` (what it does not give stays), checked: an unknown key, a wrong type or a value
 * out of shape throws AgySettingError.
 */
export function agySettings(raw: unknown, base: AgySettings = AGY_DEFAULTS): AgySettings {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new AgySettingError("", "The settings are an object.");
  const o = raw as Record<string, unknown>, out: AgySettings = { ...base };
  const bad = (k: string, why: string) => new AgySettingError(k, `${k}: ${why}`);
  for (const [k, v] of Object.entries(o)) {
    switch (k) {
      case "path":
        if (typeof v !== "string" || v.includes("\0") || v.length > 4096 || (v !== "" && !isAbsolute(v))) throw bad(k, "an absolute path, or empty for the first agy on PATH.");
        out.path = v; break;
      case "mode":
        if (typeof v !== "string" || !Object.hasOwn(AGY_MODES, v)) throw bad(k, `one of ${Object.keys(AGY_MODES).join(", ")}.`);
        out.mode = v as AgyMode; break;
      case "sandbox": case "approveEachRun": case "useWorker": case "autoResume":
        if (typeof v !== "boolean") throw bad(k, "true or false.");
        out[k] = v; break;
      case "agent":
        if (typeof v !== "string" || (v !== "" && !AGY_AGENT.test(v))) throw bad(k, "an agent's name (letters, digits, . _ -), or empty.");
        out.agent = v; break;
      case "model":
        if (typeof v !== "string" || (v !== "" && !AGY_MODEL.test(v))) throw bad(k, "a model id, or empty for agy's default.");
        out.model = v; break;
      case "effort":
        if (v !== "" && !(AGY_EFFORTS as readonly unknown[]).includes(v)) throw bad(k, `one of ${AGY_EFFORTS.join(", ")}, or empty.`);
        out.effort = v as AgyEffort | ""; break;
      case "timeLimitMinutes":
        if (!Number.isSafeInteger(v) || (v as number) < 0 || (v as number) > AGY_MAX_MINUTES) throw bad(k, `whole minutes from 0 (none) to ${AGY_MAX_MINUTES}.`);
        out.timeLimitMinutes = v as number; break;
      case "autoCompact":
        if (typeof v !== "string") throw bad(k, "a token count or a share.");
        if (autoCompactValue(v) === null) throw bad(k, "a token count of at least 100K (such as 250K) or a share of at least 20% (such as 40%), or empty.");
        out.autoCompact = v.trim(); break;
      default:
        throw bad(k, "not a setting.");
    }
  }
  return out;
}
/**
 * AGY_CLI_AUTO_COMPACT_OVERRIDE's value (pi-pocket's rule): a token count (250000, 250K, 1.5M) of at least 100K or a
 * share (40%) of at least 20%. "": undefined (agy's default); anything else: null (refused).
 */
export function autoCompactValue(setting: string): string | undefined | null {
  const v = setting.trim();
  if (v === "") return undefined;
  const pct = /^(\d{1,3})%$/.exec(v);
  if (pct) return Number(pct[1]) >= 20 && Number(pct[1]) <= 100 ? v : null;
  const n = /^(\d{1,12}(?:\.\d{1,6})?)([kKmM]?)$/.exec(v);
  if (n) return Number(n[1]) * ({ "": 1, k: 1e3, m: 1e6 } as Record<string, number>)[n[2]!.toLowerCase()]! >= 100_000 ? v : null;
  return null;
}
/** The names of the variables a run may get (agyRunEnv): in the approval hash. */
export const AGY_RUN_ENV_NAMES = [
  AGY_INBOX_ENV, "AGY_CLI_AUTO_COMPACT_OVERRIDE", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME",
  "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR",
] as const;
/**
 * The hash the owner approves (the run spec, design §1.3): the settings that decide what agy may do — path, mode,
 * sandbox, approveEachRun, agent, useWorker, autoResume — and the argv's shape and the env's names. Model, effort,
 * time limit and auto-compact are not in it.
 */
export function agySpecHash(s: AgySettings): string {
  const spec = { v: AGY_ARGV_VERSION, path: s.path, mode: s.mode, sandbox: s.sandbox, approveEachRun: s.approveEachRun, agent: s.agent, useWorker: s.useWorker, autoResume: s.autoResume, env: [...AGY_RUN_ENV_NAMES] };
  return createHash("sha256").update(JSON.stringify(spec)).digest("hex");
}

// ---- which agy, its argv, its environment ------------------------------------------------------------------------
const executable = (p: string) => { try { if (!statSync(p).isFile()) return false; accessSync(p, constants.X_OK); return true; } catch { return false; } };
/**
 * The agy to run: `env.PIAYN_AGY` (tests: the fixture, or a path that does not exist) over everything; else the
 * owner's absolute path; else the first executable `agy` in the absolute entries of `env.PATH`. undefined: none.
 */
export function agyBinary(setting: string, env: Record<string, string | undefined> = process.env): string | undefined {
  const pinned = env.PIAYN_AGY;
  if (pinned !== undefined) return isAbsolute(pinned) && executable(pinned) ? pinned : undefined;
  if (setting) return isAbsolute(setting) && executable(setting) ? setting : undefined;
  for (const dir of (env.PATH ?? "").split(":")) {
    if (!dir || !isAbsolute(dir)) continue;
    const p = join(dir, "agy");
    if (executable(p)) return p;
  }
  return undefined;
}
/** A task as agy gets it: one starting with "-" gets "Task: " in front (never read as a flag). */
export const agyTaskArg = (task: string) => (task.startsWith("-") ? `Task: ${task}` : task);
export type AgyRun = {
  agy: string; mode: AgyMode; sandbox: boolean; model?: string; effort?: AgyEffort | ""; agent?: string;
  timeLimitMinutes?: number; conversation?: string; task: string;
};
/** The argv's fixed front: bash joins stderr to stdout and execs the rest as it is (it never reads the values). */
export const AGY_ARGV_FRONT = ["/bin/bash", "-c", 'exec 2>&1 "$@"', "piayn-agy"] as const;
/**
 * A run's argv (design §2.1). Throws on a value out of shape (a relative agy, an unknown mode, a bad model, agent or
 * conversation, a task with NUL): the caller checked them; this is the last word.
 */
export function agyRunArgv(o: AgyRun): string[] {
  if (!isAbsolute(o.agy) || o.agy.includes("\0")) throw new Error("agy is an absolute path");
  if (!Object.hasOwn(AGY_MODES, o.mode)) throw new Error("bad agy mode");
  if (o.model && !AGY_MODEL.test(o.model)) throw new Error("bad agy model");
  if (o.agent && !AGY_AGENT.test(o.agent)) throw new Error("bad agy agent");
  if (o.conversation && !AGY_CONVERSATION.test(o.conversation)) throw new Error("bad agy conversation");
  if (o.effort && !(AGY_EFFORTS as readonly string[]).includes(o.effort)) throw new Error("bad agy effort");
  const limit = o.timeLimitMinutes ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > AGY_MAX_MINUTES) throw new Error("bad agy time limit");
  if (typeof o.task !== "string" || !o.task.trim() || o.task.includes("\0")) throw new Error("bad agy task");
  return [
    ...AGY_ARGV_FRONT, o.agy, "--output-format", "stream-json", "--disable-slash-commands",
    ...AGY_MODES[o.mode],
    ...(o.sandbox ? ["--sandbox"] : []),
    ...(o.model ? ["--model", o.model] : []),
    ...(o.effort && !modelHasBakedEffort(o.model ?? "") ? ["--effort", o.effort] : []),
    ...(o.agent ? ["--agent", o.agent] : []),
    ...(limit > 0 ? ["--print-timeout", `${limit}m`] : []),
    ...(o.conversation ? ["--conversation", o.conversation.toLowerCase()] : []),
    "-p", agyTaskArg(o.task),
  ];
}
/** A lookup's argv: agy's absolute path and one fixed subcommand. */
export function agyQueryArgv(agy: string, what: "models" | "agents" | "--version"): string[] {
  if (!isAbsolute(agy) || agy.includes("\0")) throw new Error("agy is an absolute path");
  if (what !== "models" && what !== "agents" && what !== "--version") throw new Error("bad agy query");
  return [agy, what];
}
const SAFE_VALUE = /^[^\0\n]{1,4096}$/;
const PASS_ABSOLUTE = ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "SSL_CERT_FILE", "SSL_CERT_DIR"];
const PASS_AS_IS = ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy"];
/** The server's variables agy gets (a lookup's and a run's alike): the XDG homes and CA paths when absolute, the proxies. */
export function agyQueryEnv(server: Record<string, string | undefined> = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of PASS_ABSOLUTE) { const v = server[k]; if (typeof v === "string" && SAFE_VALUE.test(v) && isAbsolute(v)) env[k] = v; }
  for (const k of PASS_AS_IS) { const v = server[k]; if (typeof v === "string" && SAFE_VALUE.test(v)) env[k] = v; }
  return env;
}
/** A run's variables over the project's environment: agyQueryEnv's, the steer inbox (absolute), the auto-compact override. */
export function agyRunEnv(o: { inbox?: string; autoCompact?: string }, server: Record<string, string | undefined> = process.env): Record<string, string> {
  const env = agyQueryEnv(server);
  if (o.inbox !== undefined) {
    if (!isAbsolute(o.inbox) || !SAFE_VALUE.test(o.inbox)) throw new Error("the inbox is an absolute path");
    env[AGY_INBOX_ENV] = o.inbox;
  }
  const c = autoCompactValue(o.autoCompact ?? "");
  if (c === null) throw new Error("bad auto-compact value");
  if (c) env.AGY_CLI_AUTO_COMPACT_OVERRIDE = c;
  return env;
}

// ---- what is sent: secrets refused -------------------------------------------------------------------------------
/** Kinds of secret `text` seems to hold (pi-pocket's shapes). */
export function agySecretKinds(text: string): string[] {
  const shapes: [string, RegExp][] = [
    ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
    ["a Hugging Face token", /\bhf_[A-Za-z0-9]{30,}\b/],
    ["an API key", /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35})\b/],
    ["an AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
    ["a Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
    ["a bearer token", /\bBearer\s+[A-Za-z0-9._~+/-]{24,}=*/],
  ];
  return shapes.filter(([, re]) => re.test(text)).map(([k]) => k);
}
/**
 * Why a task (max AGY_MAX_TASK) or a steer (AGY_MAX_STEER) cannot go to agy, or undefined: not text, empty, too long,
 * NUL, a secret piayn knows (checkSecrets) or the shape of one. English, for the agent's tool result.
 */
export function agyTextRefusal(text: unknown, what: "task" | "message", max = what === "task" ? AGY_MAX_TASK : AGY_MAX_STEER): string | undefined {
  if (typeof text !== "string" || !text.trim()) return `The ${what} is empty.`;
  if (text.length > max) return `The ${what} has ${text.length.toLocaleString("en-US")} characters; at most ${max.toLocaleString("en-US")}.`;
  if (text.includes("\0")) return `The ${what} holds a NUL character.`;
  const s = checkSecrets(text);
  if (s === "unscannable") return `The ${what} cannot be scanned for secrets.`;
  const kinds = s === "secret" ? ["a secret value piayn knows", ...agySecretKinds(text)] : agySecretKinds(text);
  return kinds.length ? `The ${what} seems to hold ${kinds.join(", ")}. Google may review what Antigravity is sent: leave the secret out.` : undefined;
}

// ---- the run's output: stream-json ---------------------------------------------------------------------------------
export type AgyUsage = { input: number; output: number; thinking: number; cacheRead: number; total: number };
export type AgyTool = { name: string; state: string; detail?: string; error?: string };
export type AgyParsed = {
  hasEvents: boolean; conversationId?: string; model?: string; agent?: string; permissionMode?: string;
  status?: string; response?: string; error?: string; durationSeconds?: number; numTurns?: number;
  /** Why it ended early (print_timeout, interrupted, error); absent on a normal end. */
  finishedReason?: string; usage?: AgyUsage; streamedText: string; activeStep?: string; tools: AgyTool[]; notices: string[];
};
export const AGY_MAX_NOTICES = 12;
const AGY_MAX_TOOLS = 500;
const AGY_MAX_STREAMED = 200_000;
const rec = (v: unknown): Record<string, unknown> | undefined => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const finite = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
const str = (v: unknown, max = 2000) => (typeof v === "string" && v !== "" ? v.slice(0, max) : undefined);
function usageOf(v: unknown): AgyUsage | undefined {
  const u = rec(v);
  if (!u) return undefined;
  const n = (k: string) => finite(u[k]) ?? 0;
  return { input: n("input_tokens"), output: n("output_tokens"), thinking: n("thinking_tokens"), cacheRead: n("cache_read_tokens"), total: n("total_tokens") };
}
function toolDetail(parameters: unknown): string | undefined {
  const p = rec(parameters);
  if (!p) return undefined;
  for (const k of ["CommandLine", "command", "Path", "path", "TargetFile", "query", "url"]) {
    const v = p[k];
    if (typeof v === "string" && v.trim()) return maskClip(v, 80, ONE_LINE);
  }
  return undefined;
}
/** A value seen (an absent one keeps what was there: no key set to undefined). */
function put<K extends keyof AgyParsed>(s: AgyParsed, k: K, v: AgyParsed[K] | undefined): void { if (v !== undefined) s[k] = v; }
const active = (s: AgyParsed, state: string, what: string) => { if (state === "ACTIVE") s.activeStep = what; else delete s.activeStep; };
/**
 * agy's stream read a line at a time (line(): one line without its "\n"; a line that is not JSON is a notice, at most
 * AGY_MAX_NOTICES distinct; an event it does not know is skipped). `state` is what it has seen so far. pi-pocket's
 * parseAgyStream, incremental.
 */
export class AgyStream {
  readonly state: AgyParsed = { hasEvents: false, streamedText: "", tools: [], notices: [] };
  private byStep = new Map<number, AgyTool>();
  private seen = new Set<string>();
  line(raw: string): void {
    const s = this.state;
    const cut = raw.includes("\r") ? raw.slice(raw.lastIndexOf("\r") + 1) : raw;
    const line = stripAnsi(cut).trim();
    if (!line) return;
    if (!line.startsWith("{")) {
      if (!this.seen.has(line) && s.notices.length < AGY_MAX_NOTICES) { this.seen.add(line); s.notices.push(line.slice(0, 2000)); }
      return;
    }
    let ev: Record<string, unknown> | undefined;
    try { ev = rec(JSON.parse(line)); } catch { return; }
    const kind = ev && typeof ev.event === "string" ? ev.event : undefined;
    if (!ev || !kind) return;
    s.hasEvents = true;
    const conv = (v: unknown) => { if (typeof v === "string" && AGY_CONVERSATION.test(v)) s.conversationId = v.toLowerCase(); };
    conv(ev.conversation_id);
    if (kind === "init") {
      const init = rec(ev.init);
      if (!init) return;
      put(s, "model", str(init.model, 200));
      put(s, "agent", str(init.agent, 200));
      put(s, "permissionMode", str(init.permission_mode, 100));
      return;
    }
    if (kind === "step_update") {
      const step = rec(ev.step_update);
      if (!step) return;
      conv(step.conversation_id);
      const type = typeof step.step_type === "string" ? step.step_type : "", state = typeof step.state === "string" ? step.state : "";
      const index = typeof step.step_index === "number" ? step.step_index : s.tools.length;
      if (typeof step.text_delta === "string" && s.streamedText.length < AGY_MAX_STREAMED) s.streamedText += step.text_delta.slice(0, AGY_MAX_STREAMED - s.streamedText.length);
      if (type === "tool") {
        const info = rec(step.tool_info);
        const name = str(info?.name, 100) ?? str(step.tool_name, 100) ?? "tool";
        const detail = toolDetail(info?.parameters);
        const err = rec(info?.error);
        const error = str(err?.message) ?? str(info?.error);
        const had = this.byStep.get(index);
        if (had) {
          had.name = name;
          had.state = state || had.state;
          if (detail !== undefined) had.detail = detail;
          if (error !== undefined) had.error = error;
        } else if (s.tools.length < AGY_MAX_TOOLS) {
          const t: AgyTool = { name, state: state || "DONE", ...(detail !== undefined ? { detail } : {}), ...(error !== undefined ? { error } : {}) };
          this.byStep.set(index, t);
          s.tools.push(t);
        }
        active(s, state, `${name}${detail === undefined ? "" : ` (${detail})`}`);
      } else if (type === "agent_response") {
        active(s, state, "writing response");
      } else if (rec(step.subagent_info)) {
        const first = (rec(step.subagent_info)!.subagents as any[] | undefined)?.[0];
        active(s, state, `subagent: ${str(first?.role, 80) ?? str(first?.type_name, 80) ?? "subagent"}`);
      }
      return;
    }
    if (kind === "result") {
      const r = rec(ev.result);
      if (!r) return;
      conv(r.conversation_id);
      put(s, "status", str(r.status, 100));
      if (typeof r.response === "string") s.response = r.response.slice(0, AGY_MAX_STREAMED);
      put(s, "error", str(r.error));
      put(s, "durationSeconds", finite(r.duration_seconds));
      put(s, "numTurns", finite(r.num_turns));
      put(s, "finishedReason", str(r.finished_reason, 100));
      put(s, "usage", usageOf(r.usage));
      delete s.activeStep;
    }
  }
}
/** A whole output's lines read at once. */
export function parseAgyStream(output: string): AgyParsed {
  const p = new AgyStream();
  for (const l of output.split("\n")) p.line(l);
  return p.state;
}
/** A value from agy outside a fence: masked, cut, quoted on one line (src/fence.ts QUOTED); one line unquoted: ONE_LINE. */
const q = (text: string, max: number) => quote(maskClip(text, max, QUOTED));
const line1 = (text: string, max: number) => maskClip(text, max, ONE_LINE);
const thousands = (n: number) => n.toLocaleString("en-US");
export const agyUsageLine = (u: AgyUsage) => `${thousands(u.input)} in, ${thousands(u.output)} out, ${thousands(u.thinking)} thinking, ${thousands(u.cacheRead)} read from cache`;
/** The tag the run's own words go between (unfenced inside). */
export const AGY_FENCE = "antigravity-response";
export const agyFenced = (text: string) => `<${AGY_FENCE}>\n${unfence(text, AGY_FENCE)}\n</${AGY_FENCE}>`;
/** How much of a run's report its end message shows (the whole one is one output action away). */
export const AGY_END_CHARS = 1_500;
/** A long conversation: the end message suggests a fresh one with a short handoff. */
export const AGY_LONG_RUNS = 6;
export const AGY_LONG_TOKENS = 20_000_000;
/** agy said it is not signed in. */
export const agyNeedsLogin = (text: string) => /authentication required|not (?:signed|logged) in|please (?:sign|log) in/i.test(text);
/** An agy run's head line in the agent's message (src/background.ts BG_NEXT_PART splits a message of several at it). */
export const agyHead = (r: BgRecord, now = Date.now()) => `${BACKGROUND_PREFIX}Antigravity run ${r.id} ${bgOutcome(r)} after ${bgDuration((r.endedAt ?? now) - r.startedAt)}.`;
/**
 * The agent's message when a run ended (design §2.4): the head line; status, turns, conversation; the tokens; ENDED
 * EARLY; the error; the start of the report fenced; a long conversation's advice; a login's hint; how to read the
 * rest. No result in the output: the end of the output instead (fenced). `chain`: the runs and tokens of its
 * conversation so far (the long-conversation advice). `extra`: lines the caller adds (the owner's steers) before the
 * last one. Everything from agy is masked (maskClip) and fenced or quoted.
 */
export function agyEndText(r: BgRecord, output: string, o: { now?: number; chain?: { runs: number; tokens: number }; extra?: string[] } = {}): string {
  const p = parseAgyStream(output);
  const lines = [agyHead(r, o.now)];
  if (p.status === undefined && p.response === undefined) {
    const tail = maskClip(output.replace(/\s+$/, ""), AGY_END_CHARS, { end: true, more: "…" });
    lines.push(tail ? `It ended without a result. The end of its output:\n${agyFenced(tail)}` : "It printed nothing.");
  } else {
    if (p.finishedReason) lines.push(`ENDED EARLY (${q(p.finishedReason, 80)}): the run did not finish its turn, so its work and report can be incomplete.`);
    const meta = [p.status ? `status ${q(p.status, 80)}` : "", p.numTurns !== undefined ? `${p.numTurns} ${p.numTurns === 1 ? "turn" : "turns"}` : "", p.conversationId ? `conversation ${p.conversationId}` : ""].filter(Boolean);
    if (meta.length) lines.push(meta.join(" · "));
    if (p.usage) lines.push(`Tokens: ${agyUsageLine(p.usage)}`);
    if (p.error) lines.push(`Error: ${q(p.error, 600)}`);
    const body = (p.response ?? "").trim();
    if (body) lines.push(agyFenced(maskClip(body, AGY_END_CHARS, CLIPPED)));
  }
  if (o.chain && (o.chain.runs >= AGY_LONG_RUNS || o.chain.tokens >= AGY_LONG_TOKENS)) lines.push(`This conversation is long (${o.chain.runs} runs, ${thousands(o.chain.tokens)} tokens): for the next milestone start a new run with a short handoff instead of resuming it.`);
  if (agyNeedsLogin(output)) lines.push("agy is not signed in: the owner runs `agy` once in a terminal on this computer to sign in.");
  for (const l of o.extra ?? []) lines.push(l);
  lines.push(`Read the whole report with the antigravity tool: action output, id ${r.id}.`);
  return lines.join("\n");
}
/** The card's data of an ended run (the entry's `detail`). */
export function agyEndData(output: string): Record<string, unknown> {
  const p = parseAgyStream(output);
  return { ...(p.status ? { status: line1(p.status, 40) } : {}), ...(p.numTurns !== undefined ? { turns: p.numTurns } : {}), ...(p.usage ? { tokens: p.usage } : {}), ...(p.conversationId ? { conversation: p.conversationId } : {}), ...(p.finishedReason ? { finished: line1(p.finishedReason, 40) } : {}) };
}
/**
 * The output action's report of what a read gave (whole lines): ENDED EARLY, status · model · agent · time · turns,
 * tokens, the active step, the last tools, the error, the notices (quoted) and the run's words fenced. Masked.
 */
export function agyReport(text: string): string {
  const p = parseAgyStream(text);
  if (!p.hasEvents && !p.notices.length) return "";
  const parts: string[] = [];
  if (p.finishedReason) parts.push(`ENDED EARLY (${q(p.finishedReason, 80)}): the run did not finish its turn, so its work and report can be incomplete.`);
  const meta = [p.status ? `status ${q(p.status, 80)}` : "", p.model ? `model ${q(p.model, 80)}` : "", p.agent ? `agent ${q(p.agent, 80)}` : "", p.durationSeconds !== undefined ? `${p.durationSeconds.toFixed(1)}s` : "", p.numTurns !== undefined ? `${p.numTurns} ${p.numTurns === 1 ? "turn" : "turns"}` : ""].filter(Boolean);
  if (meta.length) parts.push(meta.join(" · "));
  if (p.usage) parts.push(`Tokens: ${agyUsageLine(p.usage)}`);
  if (p.activeStep) parts.push(`Active step: ${q(p.activeStep, 200)}`);
  if (p.tools.length) {
    const shown = p.tools.slice(-12).map((t) => `${q(t.name, 60)}${t.detail === undefined ? "" : `(${q(t.detail, 100)})`}${t.error === undefined ? "" : ` [error: ${q(t.error, 300)}]`}`).join(", ");
    parts.push(`${p.tools.length > 12 ? `Tools (${p.tools.length}, last 12)` : `Tools (${p.tools.length})`}: ${shown}`);
  }
  if (p.error) parts.push(`Error: ${q(p.error, 600)}`);
  if (p.notices.length) parts.push(`Notices:\n${p.notices.map((n) => q(n, 300)).join("\n")}`);
  const body = (p.response ?? p.streamedText).trim();
  if (body) parts.push(agyFenced(maskAll(body)));
  return parts.join("\n");
}

// ---- the lookups' output ------------------------------------------------------------------------------------------
export type AgyModelEntry = { id: string; label: string; family: string; variant: string; orchestrator: boolean; bakedEffort: boolean };
export type AgyAgentEntry = { id: string; description: string };
export const AGY_MAX_ENTRIES = 200;
const cliLines = (output: string) => output.split("\n").map((l) => stripAnsi(l.includes("\r") ? l.slice(l.lastIndexOf("\r") + 1) : l).trim());
const ROW = /^([A-Za-z0-9][A-Za-z0-9._:/-]*)(?:\t+|\s{2,})(.+)$/;
/** `agy models`: `<id>\t<Label>` piped (padded columns on a TTY). At most AGY_MAX_ENTRIES; labels masked, 200 characters. */
export function parseAgyModels(output: string): AgyModelEntry[] {
  const seen = new Set<string>(), out: AgyModelEntry[] = [];
  for (const line of cliLines(output)) {
    if (out.length >= AGY_MAX_ENTRIES) break;
    if (!line || /^-+$/.test(line) || /^available models\b/i.test(line) || /^fetching\b/i.test(line)) continue;
    const m = ROW.exec(line);
    if (!m || !AGY_MODEL.test(m[1]!) || ["id", "model", "name"].includes(m[1]!.toLowerCase()) || seen.has(m[1]!)) continue;
    const id = m[1]!, label = line1(m[2]!, 200);
    const g = /^(.*?)\s*\(([^()]+)\)$/.exec(label);
    const orchestrator = isOrchestratorModel(id) || isOrchestratorModel(label);
    seen.add(id);
    out.push({ id, label, family: g && g[1]!.trim() ? g[1]!.trim() : label, variant: g ? g[2]!.trim() : "", orchestrator, bakedEffort: orchestrator || BAKED_EFFORT.test(id) });
  }
  return out;
}
/** `agy agents`: a name with an optional description. At most AGY_MAX_ENTRIES. */
export function parseAgyAgents(output: string): AgyAgentEntry[] {
  const seen = new Set<string>(), out: AgyAgentEntry[] = [];
  for (const line of cliLines(output)) {
    if (out.length >= AGY_MAX_ENTRIES) break;
    if (!line || /^-+$/.test(line) || /^(?:available|no)\s+agents?\b/i.test(line) || /^fetching\b/i.test(line)) continue;
    const m = ROW.exec(line), bare = m ? null : /^([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(line);
    const id = m?.[1] ?? bare?.[1];
    if (!id || !AGY_AGENT.test(id) || ["name", "agent"].includes(id.toLowerCase()) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, description: m ? line1(m[2]!, 200) : "" });
  }
  return out;
}
/** `agy --version`'s first line (masked, 120 characters). */
export const agyVersionLine = (output: string) => line1(cliLines(output).find(Boolean) ?? "", 120);
