/**
 * Antigravity's run view (Stage 9.5m, D451; design .wt/notes/9.5/design-agy.md §6.1; rewritten from pi-pocket (MIT)
 * 0.32.0 src/server/extensions/antigravity/steps.ts, #480): a run's `agy --output-format stream-json` log, line by line,
 * as ordered steps — the agent's words, its model calls' tokens, its tool calls (a one-line detail, the arguments, the
 * output's start and end, the exit code), the plan, subagents, notices (plain lines agy printed) — and the run (agy's
 * init: conversation, model, agent, permission mode; its result; the agy-report block of the response, parsed). Each
 * change bumps the parser's revision; a step keeps the revision it last changed at, so a reader asks for what changed
 * since the revision it has (`since`). Pure: the log's text comes in already masked (BgOutput), the route masks again.
 */
import { AGY_CONVERSATION } from "./agy.ts";

/** One model call's or one run's tokens, as agy counts them. */
export type StepUsage = { input: number; output: number; thinking: number; cacheRead: number; total: number };
export type PlanItem = { status: string; title: string };
export type SubagentInfo = { type?: string; role?: string; prompt?: string };
export type AgyStepKind = "text" | "tool" | "plan" | "subagent" | "user" | "checkpoint" | "system" | "notice";

/** A step as the view shows it; fields that do not apply to its kind are absent. */
export type AgyStep = {
  /** `s<index>` for a step of the stream, `n<k>` for a plain line agy printed (a notice). */
  key: string;
  /** Where it first appeared: steps are ordered by it. */
  seq: number;
  /** The parser's revision when it last changed. */
  rev: number;
  kind: AgyStepKind;
  index?: number;
  /** ACTIVE, DONE, ERROR, STOPPED. */
  state: string;
  seconds?: number;
  /** The agent's words without the agy-report block (the report box shows that). */
  text?: string;
  hasReport?: boolean;
  /** The run's own task: the first user step of a log whose start is all there. */
  opening?: boolean;
  /** A model call's thinking tokens (agy never sends what it thought). */
  thinking?: number;
  usage?: StepUsage;
  name?: string;
  /** What a tool acted on, in one line: a path relative to the run's folder, a command, a query. */
  detail?: string;
  /** The absolute path an edit_file, write_file or read_file named. */
  path?: string;
  args?: Record<string, unknown>;
  output?: string;
  exit?: number;
  /** Characters of the output not kept (its middle). */
  outputCut?: number;
  error?: string;
  plan?: PlanItem[];
  agents?: SubagentInfo[];
};

export type AgyResult = { status?: string; error?: string; finishedReason?: string; seconds?: number; turns?: number; usage?: StepUsage };

export type AgyRunMeta = {
  conversationId?: string; model?: string; agent?: string; mode?: string; cwd?: string;
  result?: AgyResult;
  /** The agy-report block of the final response, parsed; why it could not be read. */
  report?: Record<string, unknown>;
  reportError?: string;
  /** This run's tokens: the sum of its model calls. */
  usage: StepUsage;
  /** Model calls and tool calls so far. */
  steps: number;
};

/** The most of a tool's output a step keeps (characters): its start and its end. */
export const MAX_OUTPUT = 8_000;
const OUTPUT_HEAD = 1_500;
/** The most of one argument's text a step keeps. */
export const MAX_ARG = 2_000;
const MAX_PROMPT = 1_200;
/** Plain lines (notices) a parser keeps. */
export const MAX_NOTICES = 40;
/** A notice's characters kept. */
const NOTICE_CHARS = 2_000;

const ANSI = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;?]*[ -/]*[@-~]`, "g");
/** An agy-report block's opening line: a fence of 3 or more backticks or tildes at a line's start. */
const REPORT_OPEN = /(?:^|\n)[ \t]{0,3}(`{3,}|~{3,})agy-report[^\n`]*(?:\n|$)/g;

const record = (v: unknown): Record<string, unknown> | undefined => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const finite = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const zero = (): StepUsage => ({ input: 0, output: 0, thinking: 0, cacheRead: 0, total: 0 });

export function usageOf(v: unknown): StepUsage | undefined {
  const u = record(v);
  if (!u) return undefined;
  const n = (k: string) => finite(u[k]) ?? 0;
  return { input: n("input_tokens"), output: n("output_tokens"), thinking: n("thinking_tokens"), cacheRead: n("cache_read_tokens"), total: n("total_tokens") };
}

/** A long text's start and end, with how much of its middle went. */
function clip(v: string, max: number, head: number): { kept: string; cut: number } {
  if (v.length <= max) return { kept: v, cut: 0 };
  const cut = v.length - max;
  return { kept: `${v.slice(0, head)}\n… ${cut.toLocaleString("en-US")} characters not shown …\n${v.slice(-(max - head))}`, cut };
}

/** A tool's arguments, each text cut to MAX_ARG (nested values as JSON when that is longer). */
function argsOf(v: unknown): Record<string, unknown> | undefined {
  const params = record(v);
  if (!params) return undefined;
  const kept: Record<string, unknown> = {};
  for (const [k, item] of Object.entries(params).slice(0, 50)) {
    if (typeof item === "string") kept[k] = item.length > MAX_ARG ? `${item.slice(0, MAX_ARG)}…` : item;
    else if (typeof item === "number" || typeof item === "boolean" || item === null) kept[k] = item;
    else { const json = JSON.stringify(item) ?? ""; kept[k] = json.length > MAX_ARG ? `${json.slice(0, MAX_ARG)}…` : item; }
  }
  return kept;
}

/** `path` relative to `cwd` when inside it, else as it is. */
function relativeTo(cwd: string | undefined, path: string): string {
  if (!cwd || cwd === ".") return path;
  const base = cwd.endsWith("/") ? cwd : `${cwd}/`;
  return path.startsWith(base) ? path.slice(base.length) : path;
}

function detailOf(name: string, args: Record<string, unknown>, cwd: string | undefined): { detail: string; path?: string } {
  const first = (...keys: string[]) => {
    for (const k of keys) { const v = args[k]; if (typeof v === "string" && v.trim() !== "") return v; }
    return undefined;
  };
  const path = first("Path", "path", "TargetFile", "AbsolutePath", "File");
  if (path !== undefined) return { detail: relativeTo(cwd, path), path };
  if (name === "schedule") {
    const s = finite(args.DurationSeconds);
    return { detail: [s === undefined ? undefined : `${s}s`, first("Prompt", "prompt")].filter((x) => x !== undefined).join(" · ") };
  }
  if (name === "manage_task") return { detail: [first("Action", "action"), first("TaskId", "taskId")?.split("/").pop()].filter((x) => x !== undefined).join(" ") };
  return { detail: first("CommandLine", "command", "query", "Query", "url", "Url", "Message")?.replace(/\s+/g, " ").trim() ?? "" };
}

function planOf(v: unknown): PlanItem[] | undefined {
  const steps = record(v)?.steps;
  if (!Array.isArray(steps)) return undefined;
  return steps.slice(0, 50).flatMap((s) => {
    const item = record(s);
    const title = str(item?.title) ?? str(item?.description) ?? str(item?.name);
    return title === undefined ? [] : [{ status: (str(item?.status) ?? "pending").slice(0, 40), title: title.slice(0, 400) }];
  });
}

/** A tool's output without agy's time lines, and a command's exit code from its "Command exited with code N." line. */
export function toolOutput(output: string): { said: string; exit?: number } {
  let said = output.replace(/\r\n/g, "\n");
  said = said.slice(/^(?:Created At: [^\n]*\n)?(?:Completed At: [^\n]*\n)?/.exec(said)![0].length);
  const exited = /^Command exited with code (-?\d+)\.\n\n?(?:Command output:\n)?/.exec(said);
  if (!exited) return { said };
  return { said: said.slice(exited[0].length), exit: Number(exited[1]) };
}

type ReportBlock = { start: number; end: number; body: string };

/** The agy-report blocks of a text, in order: each opens at a line's start and closes at a line of the same fence (as long or longer), or runs to the end. */
function reportBlocks(said: string): ReportBlock[] {
  const blocks: ReportBlock[] = [];
  const open = new RegExp(REPORT_OPEN.source, "g");
  let found: RegExpExecArray | null;
  while ((found = open.exec(said)) !== null) {
    const fence = found[1]!;
    const start = found.index + (said[found.index] === "\n" ? 1 : 0);
    const from = found.index + found[0].length;
    const close = new RegExp(`(?:^|\\n)[ \\t]{0,3}${fence[0] === "`" ? "`" : "~"}{${fence.length},}[ \\t]*\\r?(?=\\n|$)`, "g");
    close.lastIndex = from === 0 ? 0 : from - 1;
    let shut = close.exec(said);
    while (shut !== null && shut.index + (said[shut.index] === "\n" ? 1 : 0) < from) shut = close.exec(said);
    if (shut === null) { blocks.push({ start, end: said.length, body: said.slice(from) }); break; }
    blocks.push({ start, end: shut.index + shut[0].length, body: said.slice(from, Math.max(from, shut.index)) });
    open.lastIndex = shut.index + shut[0].length;
  }
  return blocks;
}

/** The agy-report block of a response, parsed (the last block that reads, else why the last did not). */
export function reportOf(response: string): { report?: Record<string, unknown>; error?: string } {
  const blocks = reportBlocks(response);
  if (!blocks.length) return {};
  let error = "";
  for (const b of [...blocks].reverse()) {
    try {
      const r = record(JSON.parse(b.body));
      if (r) return { report: r };
      error ||= "The agy-report block is not a JSON object.";
    } catch (e) {
      error ||= `The agy-report block is not valid JSON: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  return { error };
}

/** The agent's words without its (last) agy-report block, whole or still streaming. */
function withoutReport(said: string): { text: string; hasReport: boolean } {
  const b = reportBlocks(said).at(-1);
  if (!b) return { text: said, hasReport: false };
  return { text: [said.slice(0, b.start).trim(), said.slice(b.end).trim()].filter(Boolean).join("\n\n"), hasReport: true };
}

export type StepParser = {
  line(raw: string): void;
  /** Steps changed after revision `since`, in their order, and the run as it is now. */
  since(since: number): { rev: number; steps: AgyStep[]; meta: AgyRunMeta };
  all(): AgyStep[];
  /** The log's start is gone: no step that comes now is the run's own task. */
  lost(): void;
  /** The run's process ended: steps still active are stopped. */
  ended(): void;
  readonly rev: number;
};

/** A parser for one run's log: every line in order, from the start or from where the log still is. */
export function createStepParser(o: { cwd?: string } = {}): StepParser {
  const steps: AgyStep[] = [];
  const byKey = new Map<string, AgyStep>();
  const texts = new Map<string, string>();
  const meta: AgyRunMeta = { usage: zero(), steps: 0 };
  let rev = 0, notices = 0, begun = false;
  const touch = (s: AgyStep) => { s.rev = ++rev; };
  const stepFor = (key: string, kind: AgyStepKind, index?: number): AgyStep => {
    let s = byKey.get(key);
    if (!s) {
      s = { key, seq: steps.length, rev: 0, kind, state: "ACTIVE", ...(index !== undefined ? { index } : {}) };
      steps.push(s);
      byKey.set(key, s);
      if (kind === "text" || kind === "tool" || kind === "plan" || kind === "subagent") meta.steps++;
    }
    s.kind = kind;
    return s;
  };
  const sumUsage = () => {
    const sum = zero();
    for (const s of steps) if (s.usage) for (const k of Object.keys(sum) as (keyof StepUsage)[]) sum[k] += s.usage[k];
    meta.usage = sum;
  };
  const onStep = (u: Record<string, unknown>) => {
    const index = finite(u.step_index);
    if (index === undefined || index < 0 || index > 1e9) return;
    const type = str(u.step_type) ?? "", state = (str(u.state) ?? "DONE").slice(0, 20), seconds = finite(u.duration_seconds), usage = usageOf(u.usage);
    const key = `s${index}`, info = record(u.tool_info), toolName = str(info?.name) ?? str(u.tool_name);
    const kind: AgyStepKind = type === "agent_response" ? "text"
      : type === "tool" && toolName === "update_steps" ? "plan"
        : type === "tool" ? "tool"
          : type === "subagent" || record(u.subagent_info) ? "subagent"
            : type === "user_input" ? "user"
              : type === "checkpoint" ? "checkpoint" : "system";
    const fresh = !byKey.has(key);
    const s = stepFor(key, kind, index);
    if (fresh && !begun && kind === "user") s.opening = true;
    begun = true;
    s.state = state;
    if (seconds !== undefined) s.seconds = seconds;
    if (kind === "text") {
      const delta = typeof u.text_delta === "string" ? u.text_delta : "";
      if (delta) {
        const said = (texts.get(key) ?? "") + delta, shown = withoutReport(said);
        texts.set(key, said);
        s.text = shown.text;
        if (shown.hasReport) s.hasReport = true;
      }
      if (state !== "ACTIVE") texts.delete(key);
    }
    if (usage) { s.usage = usage; s.thinking = usage.thinking; }
    if (kind === "tool" || kind === "plan" || kind === "subagent") s.name = (toolName ?? (kind === "subagent" ? "invoke_subagent" : "tool")).slice(0, 120);
    if ((kind === "tool" || kind === "plan") && info) {
      const args = argsOf(info.parameters);
      if (args) {
        const { detail, path } = detailOf(s.name!, args, meta.cwd ?? o.cwd);
        s.args = args;
        s.detail = detail.slice(0, 400);
        if (path !== undefined) s.path = path;
      }
      if (kind === "plan") { const p = planOf(info.parameters); if (p) s.plan = p; }
      const output = str(info.output);
      if (output !== undefined && kind === "tool") {
        const { said, exit } = toolOutput(output), { kept, cut } = clip(said, MAX_OUTPUT, OUTPUT_HEAD);
        if (exit !== undefined) s.exit = exit;
        s.output = kept;
        if (cut > 0) s.outputCut = cut;
      }
      const msg = str(record(info.error)?.message) ?? str(info.error);
      if (msg !== undefined) s.error = msg.slice(0, MAX_ARG);
    }
    if (kind === "subagent") {
      const subs = record(u.subagent_info)?.subagents;
      if (Array.isArray(subs)) {
        s.agents = subs.slice(0, 8).map((x) => {
          const a = record(x), prompt = str(a?.initial_prompt), type = str(a?.type_name), role = str(a?.role);
          return { ...(type ? { type: type.slice(0, 120) } : {}), ...(role ? { role: role.slice(0, 120) } : {}), ...(prompt ? { prompt: prompt.length > MAX_PROMPT ? `${prompt.slice(0, MAX_PROMPT)}…` : prompt } : {}) };
        });
        s.detail = s.agents.map((a) => [a.type, a.role].filter(Boolean).join(" · ")).join(", ");
      }
    }
    touch(s);
    if (usage) sumUsage();
  };
  const onResult = (r: Record<string, unknown>) => {
    const status = str(r.status), error = str(r.error), reason = str(r.finished_reason), seconds = finite(r.duration_seconds), turns = finite(r.num_turns), usage = usageOf(r.usage);
    meta.result = {
      ...(status ? { status: status.slice(0, 40) } : {}), ...(error ? { error: error.slice(0, MAX_ARG) } : {}), ...(reason ? { finishedReason: reason.slice(0, 60) } : {}),
      ...(seconds !== undefined ? { seconds } : {}), ...(turns !== undefined ? { turns } : {}), ...(usage ? { usage } : {}),
    };
    const { report, error: reportError } = reportOf(typeof r.response === "string" ? r.response : "");
    delete meta.report;
    delete meta.reportError;
    if (report) meta.report = report;
    if (reportError) meta.reportError = reportError;
    for (const s of steps) if (s.state === "ACTIVE") { s.state = status === "SUCCESS" ? "DONE" : "STOPPED"; touch(s); }
    rev++;
  };
  const line = (raw: string) => {
    // a CRLF line's own \r goes first: only a \r inside the line is a spinner drawn over
    const clean = raw.replace(ANSI, "").replace(/\r+$/, "");
    const t = (clean.includes("\r") ? clean.slice(clean.lastIndexOf("\r") + 1) : clean).trim();
    if (!t) return;
    if (!t.startsWith("{")) {
      if (notices < MAX_NOTICES) { const s = stepFor(`n${notices++}`, "notice"); s.state = "DONE"; s.text = t.slice(0, NOTICE_CHARS); touch(s); }
      return;
    }
    let ev: Record<string, unknown>;
    try { ev = JSON.parse(t); } catch { return; }
    if (!record(ev)) return;
    const id = str(ev.conversation_id);
    if (id && AGY_CONVERSATION.test(id) && !meta.conversationId) meta.conversationId = id.toLowerCase();
    if (ev.event === "init") {
      const init = record(ev.init);
      const v = (k: string) => str(init?.[k])?.slice(0, 200);
      meta.model = v("model") ?? meta.model;
      meta.agent = v("agent") ?? meta.agent;
      meta.mode = v("permission_mode") ?? meta.mode;
      meta.cwd = str(init?.cwd) ?? meta.cwd;
      rev++;
      return;
    }
    const u = record(ev.step_update);
    if (ev.event === "step_update" && u) {
      const inner = str(u.conversation_id);
      if (inner && AGY_CONVERSATION.test(inner) && !meta.conversationId) meta.conversationId = inner.toLowerCase();
      onStep(u);
      return;
    }
    const r = record(ev.result);
    if (ev.event === "result" && r) onResult(r);
  };
  return {
    line,
    since: (n) => ({ rev, steps: steps.filter((s) => s.rev > n), meta }),
    all: () => steps,
    lost() { begun = true; },
    ended() { for (const s of steps) if (s.state === "ACTIVE") { s.state = "STOPPED"; touch(s); } },
    get rev() { return rev; },
  };
}

/** What steps did, in a few words: "52 commands, 38 reads, 21 edits". */
export function foldSummary(steps: readonly AgyStep[]): string {
  const counts = new Map<string, number>();
  const add = (w: string) => counts.set(w, (counts.get(w) ?? 0) + 1);
  for (const s of steps) {
    if (s.kind === "tool") {
      const n = s.name ?? "";
      add(n === "run_command" ? "commands" : n === "read_file" ? "reads" : n === "edit_file" || n === "write_file" ? "edits" : n === "schedule" || n === "manage_task" ? "waits" : "other tools");
    } else if (s.kind === "subagent") add("subagents");
    else if (s.kind === "text") add("model calls");
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([w, n]) => `${n} ${w}`).join(", ");
}

/** A whole log at once: every step, and the run. */
export function parseAgySteps(output: string): { steps: AgyStep[]; meta: AgyRunMeta } {
  const p = createStepParser();
  for (const l of output.split("\n")) p.line(l);
  const { steps, meta } = p.since(0);
  return { steps, meta };
}
