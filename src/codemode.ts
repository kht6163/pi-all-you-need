// Code mode: the model may write one short JavaScript script that calls the session's tools (tools.read / write / edit /
// bash) instead of calling them one by one. pi-durable's code mode extension does the work (a QuickJS wasm VM in a
// worker thread, nested calls through api.executeTool() with the same hooks and env, deterministic replay after a
// crash); this module holds what piayn adds around it: the shared sandbox with a worker cap, the setting and its
// per-model resolution, the per-session read/write lock for nested calls, and the UI rows of a script's calls.
//
// Bundled builds: piayn runs unbundled (`bun bin/piayn.ts`), so pi-codemode finds quickjs-wasi/quickjs.wasm and its
// worker module itself. A future `bun build --compile` must pass `wasm` and `workerUrl` to CodemodeSandbox (as
// pi-coding-agent does in its dist/config.js).
import { CodemodeSandbox, toCodemodeIdentifier } from "@earendil-works/pi-codemode";
import { CODEMODE_TOOL_NAME, createCodemodeExtension } from "@earendil-works/pi-durable/codemode";
import { parked } from "./live-now.ts";
import { clipMasked, containsKnownSecretDeep, maskExec, maskExecDeep } from "./mask.ts";
import { CODE_MODES } from "./serve-settings.ts"; // --code-mode's values, checked before anything loads (Stage 5.9h)

export { CODEMODE_TOOL_NAME };
/** The setting's values: off, on, only, auto (src/serve-settings.ts, Stage 5.9h: bin/piayn.ts reads them there). */
export { CODE_MODES };
export type CodeMode = (typeof CODE_MODES)[number];
/** The setting when none is saved (Stage 3.9w2, D186: long work fits in one script; before, "off"). */
export const DEFAULT_CODE_MODE: CodeMode = "on";
/** What a session actually runs with (auto resolved). */
export type EffectiveCodeMode = "off" | "on" | "only";
export const isCodeMode = (v: unknown): v is CodeMode => typeof v === "string" && (CODE_MODES as readonly string[]).includes(v);
/** CLIProxyAPI's tool_mode values piayn keeps (models.json "toolMode"); anything else is treated as absent. */
export const TOOL_MODES = ["code_mode", "code_mode_only"] as const;
export type ToolMode = (typeof TOOL_MODES)[number];
export const isToolMode = (v: unknown): v is ToolMode => typeof v === "string" && (TOOL_MODES as readonly string[]).includes(v);

/**
 * The mode a send applies: the setting, with auto resolved from the model's toolMode (code_mode_only -> only,
 * code_mode -> on, anything else -> off). A missing or unknown setting is off.
 */
export function resolveCodeMode(setting: unknown, model?: { toolMode?: unknown } | null): EffectiveCodeMode {
  if (setting === "on" || setting === "only" || setting === "off") return setting;
  if (setting !== "auto") return "off";
  const tm = model?.toolMode;
  return tm === "code_mode_only" ? "only" : tm === "code_mode" ? "on" : "off";
}

/** Most images of nested calls to tools the model is not offered that one script's result carries (Stage 4.1b). */
export const MAX_NESTED_IMAGES = 4;
/** The image blocks of a nested call's value for programs (pi-durable: one ImageContent, or a content list). */
export function nestedImages(value: unknown): { type: "image"; data: string; mimeType: string }[] {
  const isImage = (x: any) => !!x && typeof x === "object" && x.type === "image" && typeof x.data === "string" && typeof x.mimeType === "string";
  if (isImage(value)) return [{ type: "image", data: (value as any).data, mimeType: (value as any).mimeType }];
  return Array.isArray(value) ? value.filter(isImage).map((x: any) => ({ type: "image" as const, data: x.data, mimeType: x.mimeType })) : [];
}
/** Most nested calls one script may make (a runaway guard, counted in memory: a restart starts the count again). */
export const MAX_NESTED_CALLS = 200;

export type CodemodeRuntime = ReturnType<typeof createCodemodeRuntime>;
/**
 * Default wall-clock cap of one script, counted from its first start (a resume keeps the same deadline). Stage 3.9w2
 * (D186): 30 minutes, so a script can wait on a bash call at its longest (bash-tool.ts BASH_MAX_TIMEOUT_SEC).
 */
export const CODEMODE_TIMEOUT_MS = 30 * 60_000;
/** The error a nested call with a known secret in its arguments gets (the same text as the beforeTool refusal). */
export const SECRET_REFUSAL = "refused: arguments contain a secret value";
const refusedResult = (why = SECRET_REFUSAL) => ({ output: [], isError: true, diagnostics: [{ severity: "error", code: "blocked", message: `Tool call blocked: ${why}` }] });

/**
 * (Stage 6.1c, D339) Tools whose execute may park (pi-durable 1.6 ToolPark: sleep until a time or a signal, or wait for
 * tasks, then run again once woken; the Ask card, src/ask.ts) are marked with parkingTool. A script cannot wait for a
 * wake: pi-durable's code mode awaits a nested call to its end, so a parked one would hold the script's worker and its
 * time cap (CODEMODE_TIMEOUT_MS, timeout_ms) until it woke, and a resume past them fails. So guardedApi refuses a
 * script's call to a marked tool before it runs (after pi-pocket (MIT) fbad1090 src/server/extensions/codemode.ts
 * parked(), which cancels a park its own code mode already got: in pi-durable's a nested call's park cannot be taken
 * back). A parking tool for the model alone (callers ["model"], as ask) is never a script's anyway.
 */
const PARKS = Symbol.for("piayn.tool.parks");
export function parkingTool<T extends object>(tool: T): T {
  (tool as any)[PARKS] = true;
  return tool;
}
/** Whether `tool` is marked as one that may park (a wrapper that spreads the tool keeps the mark). */
export const parksCall = (tool: unknown): boolean => !!tool && typeof tool === "object" && (tool as any)[PARKS] === true;
/** The refusal a script's call to a parking tool gets (the nested call's error, "Tool call blocked: ..."). */
export const PARK_REFUSAL = (name: string) => `refused: ${name} waits to be woken (a person's answer, a signal), which a script cannot do: call it directly`;
/**
 * One sandbox per process. Workers alive across all sessions are capped (default 4, PIAYN_CODEMODE_WORKERS 1-16): a
 * full cap fails the call at once. A worker is released on its actual exit (Bun: may lag the result).
 *
 * The sandbox handed to pi-durable is wrapped (guardedSandbox) so that nothing a script holds reaches SQLite unmasked
 * and no script runs past the cap; see there.
 */
/**
 * The MCP servers' code mode namespaces (a `- <server>: <line>` in the section, a script's api("<server>")) are their
 * extensions' (Stage 10.4j, D498: src/mcp/tools.ts, one extension per server; before, namespacedAgent grouped by name
 * prefix, Stage 5.8b).
 */
export function createCodemodeRuntime(opts: { maxWorkers?: number; memoryMiB?: number; timeoutMs?: number; log?: (...a: unknown[]) => void } = {}) {
  const env = Number(process.env.PIAYN_CODEMODE_WORKERS);
  const max = opts.maxWorkers ?? (Number.isInteger(env) && env >= 1 && env <= 16 ? env : 4);
  const cap = opts.timeoutMs ?? CODEMODE_TIMEOUT_MS;
  let live = 0;
  const sandbox = new CodemodeSandbox({
    memoryLimitBytes: (opts.memoryMiB ?? 128) * 1024 * 1024,
    // only execute() reads this; pi-durable uses start(), which guardedSandbox clamps
    timeoutMs: cap,
    acquireWorker: () => {
      if (live >= max) throw new Error(`code mode is busy: ${max} scripts are already running; try again when one finishes`);
      live++;
      let done = false;
      return () => { if (!done) { done = true; live--; } };
    },
  });
  // Argument objects of nested calls that held a known secret (marked in onCall, refused in executeTool).
  const refusedArgs = new WeakSet<object>();
  const guarded = guardedSandbox(sandbox, cap, refusedArgs);
  // inlineBudget: pi-durable's estimated tokens (4 characters each) of the declarations the section lists. 0 (Stage
  // 11.0e, D555, the user's decision of 2026-12-10; pi-durable 1.9.0's default): the section names the tools and
  // namespaces, and a script looks a tool's arguments up with api() (the codemode tool's description says how); before,
  // 2000 (8,000 characters of declarations in "only", Stage 4.7o, D227). Given here, not left to the default, so a
  // pi-durable that changes its default changes no model bytes unseen.
  const base = createCodemodeExtension({ sandbox: guarded, models: false, inlineBudget: 0 });
  const tool0: any = base.tools!.find((t) => t.name === CODEMODE_TOOL_NAME)!;
  // Output files (the full text of a cut output, image copies) are not kept (spec D9): the script's env refuses the temp
  // directory, so nothing is written anywhere and the result says the output was cut. Nested calls are untouched
  // (api.executeTool builds their env itself).
  // (Stage 4.1b, D191, after pi-pocket fd3b468c) a nested call of a tool the model is not offered (a deferred MCP tool,
  // which a script calls instead of loading it: src/mcp/tool-search.ts) reaches the model only through this result, and
  // a script gets text only: its images (at most MAX_NESTED_IMAGES) are added after the script's output
  const tool = {
    ...tool0,
    execute: async (args: any, api: any, context: any) => {
      const images: any[] = [];
      let offered: Promise<Set<string>> | undefined;
      const onNested = async (name: string, r: any) => {
        const found = nestedImages(r?.structuredOutput);
        if (!found.length || images.length >= MAX_NESTED_IMAGES) return;
        offered ??= Promise.resolve(api.agent(context)).then((a: any) => new Set<string>((a?.tools ?? []).map((t: any) => String(t?.name))), () => new Set<string>());
        if ((await offered).has(name)) return;
        for (const img of found) if (images.length < MAX_NESTED_IMAGES) images.push(img);
      };
      const result = withScriptHint(await tool0.execute(args, guardedApi(api, refusedArgs, opts.log, onNested), context));
      return images.length && result && Array.isArray(result.output) ? { ...result, output: [...result.output, ...images] } : result;
    },
  };
  const extension = { ...base, tools: [tool], sections: (base.sections ?? []).map((s: any) => (s?.key === "codemode" ? { ...s, render: (input: any) => codemodeSectionFor(s, input) } : s)) };
  return { sandbox, guarded, extension, tool, stats: () => ({ workers: live, max }), close: () => sandbox.close() };
}

/**
 * (Stage 12.6c, D651) The script errors models made most that a line can fix (a production snapshot of 2026-12-01–15:
 * 9 missing timers / TextEncoder, 24 JSON.parse of a value or of loose text; all fixed on the next call, a call later
 * than needed): `[the error with its stack, the hint]`, the first match only. In the failure's result, not the codemode
 * tool's description, which every session with code mode pays for. Faults, not refusals: each names what to call instead.
 */
export const SCRIPT_HINTS: readonly (readonly [RegExp, string])[] = [
  [/^ReferenceError: '?(setTimeout|setInterval)'? is not defined/, 'Hint: scripts have no timers; to wait, await tools.bash({ command: "sleep 5" }).'],
  [/^ReferenceError: '?(TextEncoder|TextDecoder|Buffer|fetch)'? is not defined/, "Hint: scripts have plain JavaScript only (no TextEncoder, Buffer or fetch); count bytes with tools.bash, read a page with tools.web_fetch if it is offered."],
  // JSON.parse's own (its stack's `parse (native)`), not a script's syntax error ("unexpected token in expression")
  [/^SyntaxError: [^\n]*(?:\n[^\n]*)*?\n\s*at parse \(native\)/, "Hint: JSON.parse failed: a tool call resolves to a JSON value already (no JSON.parse), or to text that may not be strict JSON; return a slice of it first to see."],
];
/** A failed script's result with SCRIPT_HINTS' line at its end when its error matches one; unchanged otherwise. */
export function withScriptHint(result: any) {
  if (!result?.isError || !Array.isArray(result.output)) return result;
  // pi-durable's `Script error:\n<error and stack>\n\n<calls>`, the last one (a script's own text could hold the words)
  const texts = result.output.filter((p: any) => p?.type === "text" && typeof p.text === "string").map((p: any) => p.text as string).join("");
  const error = [...texts.matchAll(/(?:^|\n)Script error:\n([\s\S]*?)(?:\n\n|$)/g)].at(-1)?.[1];
  const hint = error === undefined ? undefined : SCRIPT_HINTS.find(([re]) => re.test(error))?.[1];
  return hint ? { ...result, output: [...result.output, { type: "text", text: `\n\n${hint}` }] } : result;
}

/**
 * The `codemode` section's opening line when code mode is on (Stage 4.1i, D197): the tools are offered directly too.
 * Stage 4.7b (D219): it names them as scripts call them (`names`: script identifiers), since the model may see them under
 * other names — a proxy between piayn and the model can rename the tools a request offers (`mcp__x__shy_bash` for
 * `bash`) but not the prompt's text, and scripts written with the offered names failed ("tools.shy_bash does not
 * exist"). No names: the line as it was.
 * (Stage 11.0e, D555) What a call resolves to and how to look a tool up (api()) are the codemode tool's description's
 * since pi-durable 1.9.0: the line no longer says them (before, "`await tools.<name>(args)`. One resolves to its text,
 * or to an object when its declaration (`await describeTool(name)`) gives an output schema.").
 */
export function codemodeOnSection(names: readonly string[]): string {
  return names.length
    ? `Scripts call the tools offered to you by these names, even where your tool list names them otherwise: ${names.map((n) => `tools.${n}`).join(", ")}. They take the same arguments.`
    : "Scripts call the tools offered to you with the same arguments.";
}
/** pi-durable's reserved names of code mode's internal tools (its CODEMODE_INTERNAL_PREFIX, not exported): never named. */
const INTERNAL_PREFIX = "pi.codemode.";

/** A tool scripts cannot call (`callers` without "tools"): the model's only. */
export const modelOnly = (t: any): boolean => Array.isArray(t?.callers) && !t.callers.includes("tools");
/**
 * Whether a request's offered tools are code mode "only"'s (Stage 4.7o, D227): `codemode`, and besides it only tools
 * scripts cannot call (ask, remember, subagent, ...: agent.ts ONLY_KEPT_TOOLS), which "only" keeps offered. Before 4.7o
 * "only" offered `codemode` alone, so those tools could not be used at all.
 */
export function onlyOffered(tools: readonly any[] | undefined): boolean {
  const list = tools ?? [];
  return list.some((t) => t?.name === CODEMODE_TOOL_NAME) && list.every((t) => t?.name === CODEMODE_TOOL_NAME || modelOnly(t));
}
/**
 * The first line of the "only" section (Stage 4.7o, D227, after pi-pocket (MIT) f6fd8e8b / 9181570d): the tools it lists
 * are not offered, also where another part of the prompt says to use one ("use read ...").
 */
export const ONLY_HEAD = "The tools scripts call are not offered to you directly: call them only from a codemode script, also where this prompt says to use one.";

/**
 * The "only" section (Stage 4.7o, D227): ONLY_HEAD, then pi-durable's section: the script names of the tools scripts can
 * call and the namespaces, one line each (Stage 11.0e, D555: inlineBudget 0, no declarations; a script looks them up with
 * api()), so the model knows every tool it has. Before 11.0e, pi-durable's declarations within the inline budget and
 * piayn's line "Also callable, not listed" naming the rest, which pi-durable 1.9.0's "Tools scripts can call:" now names.
 */
async function onlySection(base: { render: (input: any) => unknown }, input: any): Promise<string | undefined> {
  const listed = withCallExample((await base.render(input)) as string | undefined, input?.agent);
  return listed ? `${ONLY_HEAD}\n\n${listed}` : undefined;
}

/**
 * The `codemode` section (Stage 4.1i, D197, after pi-pocket (MIT) 0.27.0's one-line section): pi-durable's lists every
 * tool scripts can call (since Stage 11.0e, D555: by name, its namespaces one line each). With code mode only, that list
 * is how the model knows the tools: kept, with a first line (Stage 4.7o, D227: onlySection). With code mode on, the same
 * tools are offered to the model directly with their schemas, so the list said them twice: the section is one line
 * instead, followed by pi-durable's list of the callable tools that are NOT offered directly (none in a plain session;
 * deferred ones it leaves out itself). (Stage 4.1j, D198 left background, lsp and lsp_rename to scripts with code mode
 * on, a line each here; Stage 12.3q, D630 offers them directly again: the model did not think of a tool it saw as one
 * line, and waited on CI with a foreground bash.)
 */
async function codemodeSectionFor(base: { render: (input: any) => unknown }, input: any): Promise<string | undefined> {
  const offered: any[] = input?.agent?.tools ?? [];
  if (onlyOffered(offered)) return onlySection(base, input);
  const names = new Set(offered.map((t: any) => String(t?.name)));
  const callable: any[] = input?.agent?.callable ?? [];
  if (!callable.some((t: any) => t?.name !== CODEMODE_TOOL_NAME)) return undefined;
  // (Stage 4.7b, D219) the offered tools a script can call, in the order offered, by their script names
  const callableNames = new Set(callable.map((t: any) => String(t?.name)));
  const script = [...new Set([...names].filter((n) => n !== CODEMODE_TOOL_NAME && !n.startsWith(INTERNAL_PREFIX) && callableNames.has(n)).map(toCodemodeIdentifier))];
  const rest = callable.filter((t: any) => !names.has(String(t?.name)));
  const restAgent = { ...input.agent, callable: rest, extensions: listedExtensions(input.agent.extensions, rest) };
  const more = rest.length ? withCallExample((await base.render({ ...input, agent: restAgent })) as string | undefined, restAgent) : undefined;
  return more ? `${codemodeOnSection(script)}\n\n${more}` : codemodeOnSection(script);
}

/** pi-codemode's line before the namespaces it lists (its discovery.js; a pi-codemode that changes it drops the example line: tests/codemode.test.ts). */
const NAMESPACES_HEADING = 'Namespaces of tools scripts can call; a namespace is not a tool, api("<namespace>") shows its tools:';
/**
 * (Stage 12.6c, D651) The section's last line when it lists a namespace: how a script calls one of its tools, with this
 * session's real first one (the first namespace by name, as pi-codemode lists them; its first callable tool). Scripts
 * wrote `tools.notion` / `tools.notion.search` (25 failures in a production snapshot of 2026-12-01–15, each a call
 * spent). One line, in the section (not Anthropic's input_examples, which pi-ai drops and only one provider has): a
 * session without MCP servers pays nothing. The arguments: the tool's first required string property with a short value,
 * else `args`.
 */
function withCallExample(text: string | undefined, agent: any): string | undefined {
  if (!text?.includes(NAMESPACES_HEADING)) return text;
  const callable = new Map<string, any>((agent?.callable ?? []).map((t: any) => [String(t?.name), t]));
  const owner = new Map<string, string>(); // a tool's namespace: the first extension bringing it (pi-durable's namespacesOf)
  const seen = new Set<string>();
  for (const e of agent?.extensions ?? [])
    for (const t of e?.tools ?? []) {
      const name = String(t?.name);
      if (seen.has(name)) continue;
      seen.add(name);
      if (e?.namespace?.name !== undefined && callable.has(name)) owner.set(name, String(e.namespace.name));
    }
  const first = [...new Set(owner.values())].sort((a, b) => a.localeCompare(b))[0];
  const tool = first === undefined ? undefined : callable.get([...owner].find(([, ns]) => ns === first)![0]);
  if (!tool) return text;
  const p = tool.parameters;
  const key = (Array.isArray(p?.required) ? p.required : []).find((k: unknown) => typeof k === "string" && p?.properties?.[k]?.type === "string");
  const args = key === undefined ? "args" : `{ ${/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)}: "release notes" }`;
  return `${text}\nA namespace's tool is called by its whole name, e.g. \`await tools.${toCodemodeIdentifier(String(tool.name))}(${args})\`, not \`tools.${first}.…\`.`;
}

/**
 * The extensions whose namespaces the "on" section names (Stage 10.4t, D498): pi-durable writes a line `- <name>: ...`
 * for every namespace the extensions declare, also one whose tools are all offered directly (none left for the list):
 * a line for nothing listed. Kept: extensions without a namespace, and those whose namespace holds one of `listed`
 * (the callable tools not offered, deferred ones too: a deferred server keeps its line). A tool's namespace is pi-durable's
 * (namespacesOf: the first extension that brings it), taken from all the extensions, so dropping one changes no
 * listed tool's group. The section only: a script's api() sees every namespace.
 */
function listedExtensions(extensions: readonly any[] | undefined, listed: readonly any[]): any[] {
  const all = extensions ?? [];
  const names = new Set(listed.map((t: any) => String(t?.name)));
  const seen = new Set<string>();
  const used = new Set<string>();
  for (const e of all)
    for (const t of e?.tools ?? []) {
      const name = String(t?.name);
      if (seen.has(name)) continue;
      seen.add(name);
      if (e?.namespace !== undefined && names.has(name)) used.add(String(e.namespace.name));
    }
  return all.filter((e: any) => e?.namespace === undefined || used.has(String(e.namespace.name)));
}

/**
 * The sandbox pi-durable runs scripts with, with three guards on start():
 * - Timeout: pi-durable passes a deadline only for a script's own `// @options: {"timeout_ms": N}`, and start() runs
 *   without one otherwise. The run gets min(its own remaining time, startedAt + cap - now): startedAt is the stored
 *   start of the first attempt, so a resume after a restart gets what is left, not a fresh window, and timeout_ms can
 *   only shorten the cap.
 * - A nested call whose arguments hold an exact known secret reaches pi-durable (its row, its journal, a divergence
 *   message) with those arguments masked, and is marked so executeTool refuses it without running or storing it
 *   (guardedApi): the stored rows hold the masked text, cut after masking. Masking alone would run `echo [REDACTED]`.
 * - The script's own outcome (text() output, the returned value, the error, store() writes) is masked before
 *   pi-durable formats and commits it: a script can build a secret from pieces that no exact-value check saw.
 */
function guardedSandbox(sandbox: CodemodeSandbox, cap: number, refusedArgs: WeakSet<object>): CodemodeSandbox {
  return new Proxy(sandbox, {
    get(t, p) {
      const v = Reflect.get(t, p, t);
      if (p !== "start") return typeof v === "function" ? v.bind(t) : v;
      return (code: string, options: any = {}) => {
        const startedAt = typeof options.startedAt === "number" ? options.startedAt : Date.now();
        const left = Math.max(1, startedAt + cap - Date.now());
        const timeoutMs = Math.min(typeof options.timeoutMs === "number" ? options.timeoutMs : Infinity, left);
        const onCall = options.onCall;
        const run: any = t.start(code, {
          ...options,
          timeoutMs,
          ...(onCall ? { onCall: (made: any) => {
            if (made?.target === "tool" && made.args !== undefined && containsKnownSecretDeep(made.args)) {
              const args = maskExecDeep(made.args);
              if (args && typeof args === "object") refusedArgs.add(args);
              return onCall({ ...made, args });
            }
            return onCall(made);
          } } : {}),
        });
        const result = Promise.resolve(run.result).then(maskOutcome);
        // a Proxy, not a copy: `finished` and the rest are live
        return new Proxy(run, { get: (r, q) => (q === "result" ? result : (() => { const x = Reflect.get(r, q, r); return typeof x === "function" ? x.bind(r) : x; })()) });
      };
    },
  });
}
/** The VM's outcome with every string masked (exact known secrets), when it holds one; unchanged otherwise. */
function maskOutcome(result: any) {
  if (!result || typeof result !== "object" || !containsKnownSecretDeep(result)) return result;
  const out: any = { ...result };
  for (const k of ["output", "value", "calls", "storeWrites"]) if (k in out) out[k] = maskExecDeep(out[k]);
  if (out.error && typeof out.error === "object") {
    const e = out.error;
    out.error = Object.assign(Object.create(Object.getPrototypeOf(e)), e, typeof e.message === "string" ? { message: maskExec(e.message) } : {});
    if (typeof e.stack === "string") out.error.stack = maskExec(e.stack);
  }
  return out;
}

/**
 * The api the script runs with: no output files (createTempDir refused), and a nested call holding a known secret is
 * refused here, before pi-durable creates its task (whose stored input would hold the raw arguments): the same error
 * the beforeTool hook gives, logged the same way, deterministic on a resume.
 */
function guardedApi(api: any, refusedArgs: WeakSet<object>, log?: (...a: unknown[]) => void, onNested?: (name: string, result: any) => Promise<void>) {
  const env = api?.env;
  const guarded = env && new Proxy(env, {
    get(t, p, r) {
      if (p === "createTempDir") return async () => ({ ok: false, error: new Error("output files are not kept") });
      const v = Reflect.get(t, p, r);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  // (Stage 6.1c) the callable tools that may park, read once per script run (its agent's)
  let parking: Promise<Set<string>> | undefined;
  const executeTool = async (name: string, args: any, ctx: any, o: any) => {
    if ((args && typeof args === "object" && refusedArgs.has(args)) || containsKnownSecretDeep(args ?? {})) {
      log?.(`tool call refused: ${String(name).slice(0, 40)} (nested in codemode) in session ${api?.conversationId ?? "?"}: arguments contain a secret value`);
      return refusedResult();
    }
    parking ??= Promise.resolve(api.agent(ctx)).then((a: any) => new Set<string>((a?.callable ?? []).filter(parksCall).map((t: any) => String(t?.name))), () => new Set<string>());
    if ((await parking).has(String(name))) {
      log?.(`tool call refused: ${String(name).slice(0, 40)} (nested in codemode) in session ${api?.conversationId ?? "?"}: it may park`);
      return refusedResult(PARK_REFUSAL(String(name)));
    }
    const r = await api.executeTool(name, args, ctx, o);
    if (onNested) await onNested(name, r).catch(() => {});
    return r;
  };
  return new Proxy(api, {
    get(t, p, r) {
      if (p === "env" && guarded) return guarded;
      if (p === "executeTool") return executeTool;
      const v = Reflect.get(t, p, r);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
}

/**
 * The code mode result's text, made useful where an output file could not be written (§5 D9): the "could not save the
 * full output" line says what to do instead, and an unsaved image's label is just [Image]. details.fullOutputPath is
 * dropped if it is ever present.
 */
export function fixCodemodeResult(result: any) {
  if (!result || !Array.isArray(result.output)) return result;
  const output = result.output.map((p: any) => p?.type === "text" && typeof p.text === "string"
    ? { ...p, text: p.text
      .replace(/\[Could not save the full output: [^\n]*\]/g, "[Full output not kept; print less (narrow the script or use text() on a summary).]")
      .replace(/\[Image \([^)\n]*\) could not be saved: [^\n\]]*\]/g, "[Image]") }
    : p);
  let details = result.details;
  if (details && typeof details === "object" && "fullOutputPath" in details) { const { fullOutputPath: _gone, ...rest } = details; details = rest; }
  return { ...result, output, ...(details === undefined ? {} : { details }) };
}

// ---- per-session read/write lock -------------------------------------------------------------------------------------
// Nested calls of a script may run in parallel (pi-durable ignores toolExecution for them). piayn keeps its guarantee
// that no tool races another tool's work: bash / write / edit are exclusive, read is shared, per conversation. FIFO, so
// a waiting writer is not starved by a stream of reads. Path-free. Direct calls are sequential anyway; the codemode
// tool itself is never locked (it waits for its own nested calls).
type Waiter = { kind: "shared" | "exclusive"; grant: () => void };
class RwLock {
  readers = 0;
  writer = false;
  queue: Waiter[] = [];
  idle() { return !this.writer && this.readers === 0 && this.queue.length === 0; }
  private fits(kind: Waiter["kind"]) { return kind === "shared" ? !this.writer : !this.writer && this.readers === 0; }
  pump() {
    while (this.queue.length && this.fits(this.queue[0]!.kind)) {
      const w = this.queue.shift()!;
      if (w.kind === "shared") this.readers++; else this.writer = true;
      w.grant();
    }
  }
}
const rwLocks = new Map<string, RwLock>();
/** Waits for the session's lock (rejects when `signal` aborts first); returns the release function. */
export function acquireToolLock(session: string, kind: "shared" | "exclusive", signal?: AbortSignal): Promise<() => void> {
  let lock = rwLocks.get(session);
  if (!lock) { lock = new RwLock(); rwLocks.set(session, lock); }
  const l = lock;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new Error("aborted")); if (l.idle()) rwLocks.delete(session); return; }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (kind === "shared") l.readers--; else l.writer = false;
      l.pump();
      if (l.idle() && rwLocks.get(session) === l) rwLocks.delete(session);
    };
    const onAbort = () => {
      const i = l.queue.indexOf(w);
      if (i < 0) return;
      l.queue.splice(i, 1);
      l.pump();
      if (l.idle() && rwLocks.get(session) === l) rwLocks.delete(session);
      reject(signal?.reason ?? new Error("aborted"));
    };
    const w: Waiter = { kind, grant: () => { signal?.removeEventListener("abort", onAbort); resolve(release); } };
    signal?.addEventListener("abort", onAbort, { once: true });
    l.queue.push(w);
    l.pump();
  });
}
/** Sessions holding or waiting for a lock (tests). */
export const toolLockCount = () => rwLocks.size;

/** The tool with its execute behind the session's lock (same name, so it replaces the registered one). */
export function lockedTool<T extends { name: string; execute: (...a: any[]) => any }>(tool: T, kind: "shared" | "exclusive"): T {
  return {
    ...tool,
    execute: async (args: any, api: any, context: any) => {
      const release = await acquireToolLock(String(api?.conversationId ?? "?"), kind, context?.abortSignal);
      try { return await tool.execute(args, api, context); } finally { release(); }
    },
  };
}

// ---- nested call count (beforeTool) ----------------------------------------------------------------------------------
const nested = new Map<string, number>();
/** Counts a nested call of the script `parentCallId`; false once it is over `max`. LRU-bounded at 1000 scripts. */
export function countNested(parentCallId: string, max = MAX_NESTED_CALLS): boolean {
  const n = (nested.get(parentCallId) ?? 0) + 1;
  nested.delete(parentCallId);
  nested.set(parentCallId, n);
  if (nested.size > 1000) nested.delete(nested.keys().next().value!);
  return n <= max;
}
/** The script settled: forget its count. */
export const forgetNested = (callId: string) => { nested.delete(callId); };

// ---- UI rows --------------------------------------------------------------------------------------------------------
const firstLine = (s: string) => s.replace(/\s*\n[\s\S]*$/, "");
const field = (s: string, name: string): string | undefined => {
  const m = new RegExp(`"${name}":"((?:[^"\\\\]|\\\\.)*)`).exec(s);
  if (!m) return undefined;
  try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
};
/**
 * The short target of one call (public/lib.js compactTarget is the same): `$ command` (first line) for bash, the path
 * for read / write / edit (`L<offset>–` for a read with an offset), else compact JSON; at most 200 characters. `args` is
 * an object or a JSON string (details.calls[].args, cut for display: the fields are then taken from the cut text).
 */
export function compactTarget(name: string, args: unknown): string {
  let a: any = args;
  if (typeof a === "string") {
    try { a = JSON.parse(a); } catch {
      const cmd = name === "bash" ? field(a, "command") : undefined;
      const path = name !== "bash" ? field(a, "path") : undefined;
      if (cmd !== undefined) return `$ ${firstLine(cmd)}`.slice(0, 200);
      if (path !== undefined) return path.slice(0, 200);
      return a.slice(0, 200);
    }
  }
  if (!a || typeof a !== "object") return a === undefined || a === null ? "" : String(a).slice(0, 200);
  if (name === "bash" && typeof a.command === "string") return `$ ${firstLine(a.command)}`.slice(0, 200);
  if ((name === "read" || name === "write" || name === "edit") && typeof a.path === "string") {
    return (name === "read" && a.offset !== undefined ? `${a.path} L${Number(a.offset) || 1}–` : a.path).slice(0, 200);
  }
  const s = JSON.stringify(a) ?? "";
  return s === "{}" ? "" : s.slice(0, 200);
}

/**
 * The whole path of a read / write / edit call, for the file viewer (CallRow.path: `target` is cut at 200 characters
 * and a read's offset there is only text), with a read's offset (> 1) as `line`; undefined when the path is not whole
 * (`args` cut inside it), empty, multi-line or longer than the viewer takes (view.ts VIEW_PATH_MAX).
 */
export function callPath(name: string, args: unknown): { path: string; line?: number } | undefined {
  if (name !== "read" && name !== "write" && name !== "edit") return undefined;
  let a: any = args;
  if (typeof a === "string") {
    try { a = JSON.parse(a); } catch {
      // cut JSON: only a path whose closing quote made it in
      const m = /"path":"((?:[^"\\]|\\.)*)"/.exec(a), o = /"offset":(\d{1,9})\s*[,}]/.exec(a);
      try { a = m ? { path: JSON.parse(`"${m[1]}"`), offset: o ? Number(o[1]) : undefined } : undefined; } catch { a = undefined; }
    }
  }
  const path = a && typeof a === "object" ? a.path : undefined;
  if (typeof path !== "string" || !path || path.includes("\n") || path.length > 4096) return undefined;
  const line = name === "read" ? Math.floor(Number(a.offset)) : 0;
  return line > 1 ? { path, line } : { path };
}

export type CallRow = { id: string; name: string; target: string; path?: string; line?: number; status: "pending" | "running" | "ok" | "error" | "cancelled"; durationMs?: number; error?: string; output?: string };
/** At most this many rows per script card: the first 50 and the last 206 (callsDropped counts the rest). */
export const MAX_CALL_ROWS = 256;
/** Rows kept before the gap (public/app.js CALL_ROWS_HEAD puts the "N more calls" line there). */
export const CALL_ROWS_HEAD = 50;
const rowId = (callId: unknown) => String(callId ?? "").split("/").pop()!.replace(/^c(?=\d+$)/, "");
// (Stage 6.2n, D345: a nested call's error, masked, cut where no marker or surrogate pair splits)
const cutErr = (e: unknown) => (typeof e === "string" && e ? clipMasked(e, 300) : undefined);

/**
 * The script's calls for its card. Before the result exists: from pi.live.nestedTools (the slots below this call, in
 * start order; a running one carries its output, cut later, after masking). Once it exists: from its details.calls. An
 * aborted or interrupted result has no details, so no rows.
 */
export function codemodeCalls(callId: string, live: any, details: any, done: boolean): { calls: CallRow[]; callsDropped?: number } {
  let rows: CallRow[] = [];
  if (done) {
    for (const c of Array.isArray(details?.calls) ? details.calls : []) {
      const status = c?.status === "ok" || c?.status === "error" || c?.status === "cancelled" ? c.status : "running";
      rows.push({ id: String(c?.id), name: String(c?.name ?? ""), target: compactTarget(String(c?.name ?? ""), c?.args), ...callPath(String(c?.name ?? ""), c?.args), status,
        ...(typeof c?.durationMs === "number" ? { durationMs: c.durationMs } : {}), ...(cutErr(c?.error) ? { error: cutErr(c.error) } : {}) });
    }
  } else {
    for (const s of Array.isArray(live?.nestedTools) ? live.nestedTools : []) {
      if (s?.parentCallId !== callId) continue;
      // (Stage 6.1b) a parked nested call (src/live-now.ts parked) is at work too
      const status = s.status !== "done" ? (s.status === "running" || parked(s.status) ? "running" : "pending") : s.summary?.isError ? "error" : "ok";
      // masked before compactTarget cuts it (a secret split by the cut would no longer match)
      const args = maskExecDeep(s.arguments);
      rows.push({ id: rowId(s.callId), name: String(s.name ?? ""), target: compactTarget(String(s.name ?? ""), args), ...callPath(String(s.name ?? ""), args), status,
        ...(typeof s.summary?.durationMs === "number" ? { durationMs: s.summary.durationMs } : {}), ...(cutErr(s.summary?.error) ? { error: cutErr(s.summary.error) } : {}),
        ...(s.status === "running" && s.output ? { output: String(s.output) } : {}) });
    }
  }
  if (rows.length <= MAX_CALL_ROWS) return { calls: rows };
  const dropped = rows.length - MAX_CALL_ROWS;
  rows = [...rows.slice(0, CALL_ROWS_HEAD), ...rows.slice(rows.length - (MAX_CALL_ROWS - CALL_ROWS_HEAD))];
  return { calls: rows, callsDropped: dropped };
}
