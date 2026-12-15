/**
 * "Plan first" and the waking (Stage 11.9x, D606; design-dag-todo §4.4–4.5, design-fix §3.1–3.6): the two ways the todo
 * plan (src/todo.ts, D598) is kept in a top session while the switch "todo" is on. Not a boundary (D348): a one-node
 * plan passes; the aim is that the user sees the work as a plan.
 *
 * - The gate (tool guard first_steps, order 92, the table's last: a call an earlier guard blocked never reaches it):
 *   in a turn, past TODO_FREE_CALLS work calls (TODO_FREE_ORCHESTRATOR when the turn's first one hands work to others),
 *   a work call is refused until a plan exists: a todo set/add ran in this person's request (planInEpoch: also once all
 *   its nodes are done), or the plan has an open node. Only calls that RAN are counted (afterTool: not one a guard
 *   blocked, nor one with invalid arguments or no such tool). A code mode script is one call, judged by its source
 *   before it starts (scriptWork); the calls inside it are neither counted nor refused here.
 * - A turn starts when a message opens a run (its first placed input, pi-durable LiveDoc run.inputs[0]): a steer goes
 *   into the running one (same turn), a follow-up starts its own. Every turn counts from 0; a turn a person's message
 *   opened (src/mcp/tools.ts mcpOrigin "person", D332) also starts a new request (epoch): planInEpoch goes off. A
 *   schedule's, a webhook's or a report's turn keeps the request it came in.
 * - The waking (todoWake, after a final answer, src/agent.ts onYield beside the goal's): a goal decides alone when
 *   there is one; else, while nodes of mine are ready or doing, or a node's owner reported (to check), and this turn
 *   made a work call or a todo call, the run goes on with a "[todo] " message. TODO_STALL wakings without the plan
 *   changing, or TODO_NUDGES in a request, stop it with a note. A session whose worktree folder is gone (its tools end
 *   with src/worktree-gone.ts worktreeGoneText) is not woken (design-fix §4.6, P16): a note says so.
 *
 * The turn state is kept in memory per conversation (a restart forgets it: the gate counts from 0 and nothing wakes
 * until a call runs again). Children (a parent link: subagents, team members, workflow nodes), PiP, plan mode and the
 * switch off are left alone.
 */
import { commandWords, readOnlyCall, readOnlyCommand } from "./plan.ts";
import { oneLine } from "./fence.ts";
import { todoByName, todoLive, todoMine, todoOrder, type TodoChild, type TodoLive, type TodoNode, type TodoRun, type TodoRunNode, type TodoWho } from "./shared/todo.ts";
import { worktreeGoneText } from "./worktree-gone.ts";

/** Work calls a turn makes without a plan. */
export const TODO_FREE_CALLS = 2;
/** ... when its first work call hands work to others (team start, subagent spawn, workflow start). */
export const TODO_FREE_ORCHESTRATOR = 3;
/** Wakings in one person's request at most. */
export const TODO_NUDGES = 4;
/** Wakings in a row without the plan changing, then it stops. */
export const TODO_STALL = 2;

/** The block text (design-fix §2.7.5, "plan first" alone). */
export const PLAN_FIRST = "[piayn] Plan first: this turn already made two work calls without a todo plan. Set your plan (todo {set: [{id, title, after?, by?}]}; a small job needs one or two nodes), then make this call again.";
/** The waking message's head (the transcript shows such a message as a note, src/transcript.ts). */
export const TODO_NUDGE_PREFIX = "[todo] ";
/** The display-only entry of a stop (stalled, the folder gone). */
export const TODO_ENTRY_KIND = "piayn.todo";
export type TodoEntryEvent = "stalled" | "paused_gone";

// ---- what a call is -------------------------------------------------------------------------------------------------

/** Words of commands that only read (a person's reading, design-fix §3.1), with what makes some of them write. */
const READ_WORDS = new Set(["ls", "cat", "head", "tail", "wc", "grep", "rg", "egrep", "fgrep", "find", "fd", "tree", "stat", "file", "du", "df", "pwd", "which", "type", "echo", "printf", "sort", "uniq", "cut", "tr", "jq", "yq", "diff", "cmp", "column", "nl", "realpath", "dirname", "basename", "date", "env", "printenv", "uname", "id", "whoami", "ps", "pgrep", "sed", "awk", "xargs", "cd", "true", "false", "test", "readlink", "md5sum", "sha1sum", "sha256sum", "shasum", "git"]);
const FIND_WRITES = /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/;
const GIT_READ = new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "ls-tree", "grep", "blame", "describe", "shortlog", "reflog", "cat-file", "merge-base", "name-rev", "for-each-ref", "rev-list", "count-objects"]);
const GIT_BRANCH_LIST = /^(-a|-r|-v|-vv|-l|--list|--all|--remotes|--show-current|--contains(=.*)?|--no-contains(=.*)?|--merged(=.*)?|--no-merged(=.*)?|--points-at(=.*)?|--sort=.*|--format=.*|--column|--no-column|--color(=.*)?|--no-color|-n\d*)$/;
const optionOf = (args: readonly string[], ...names: string[]) => args.some((a) => names.some((n) => a === n || a.startsWith(`${n}=`)));

function gitReads(args: readonly string[]): boolean {
  let at = 0;
  for (;;) {
    const a = args[at];
    if (a === "--no-pager" || a === "-P") { at++; continue; }
    if (a === "-C" && args[at + 1] !== undefined) { at += 2; continue; }
    break;
  }
  const sub = args[at] ?? "", rest = args.slice(at + 1);
  if (optionOf(rest, "--output", "--ext-diff", "--open-files-in-pager") || rest.some((a) => /^-O/.test(a))) return false;
  if (GIT_READ.has(sub)) return true;
  if (sub === "branch" || sub === "tag") {
    // the list only: its options, and names only as patterns of --list or the commit of --contains and the like
    const list = rest.includes("--list") || rest.includes("-l");
    return rest.every((a, i) => GIT_BRANCH_LIST.test(a) || (!a.startsWith("-") && (list || /^--(no-)?(contains|merged)$|^--points-at$/.test(rest[i - 1] ?? ""))));
  }
  if (sub === "remote") return rest.length === 0 || (rest.length === 1 && rest[0] === "-v") || rest[0] === "show" || rest[0] === "get-url";
  if (sub === "config") return rest.some((a) => /^--get(-all|-regexp)?$/.test(a) || a === "--list" || a === "-l") && !rest.some((a) => /^--(add|unset|unset-all|replace-all|rename-section|remove-section|edit)$|^-e$/.test(a));
  if (sub === "stash") return rest[0] === "list" || rest[0] === "show";
  if (sub === "worktree") return rest[0] === "list";
  return false;
}

/** One simple command (its words, quotes resolved) as a person reads it: does it only read? */
function readsOnly(words: readonly string[]): boolean {
  // `VAR=x cmd`: the assignments go with the command
  let i = 0;
  while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!)) i++;
  const [name = "", ...args] = words.slice(i);
  if (!name) return true;
  if (!READ_WORDS.has(name)) return false;
  switch (name) {
    case "find": return !args.some((a) => FIND_WRITES.test(a));
    case "fd": return !args.some((a) => /^(-x|-X|--exec|--exec-batch)$/.test(a));
    case "sed": return !args.some((a) => /^--in-place/.test(a) || /^-[a-zA-Z]*i/.test(a));
    case "awk": return !args.some((a) => /[>|]|system\s*\(|getline/.test(a));
    case "sort": return !args.some((a) => /^-[a-zA-Z]*o/.test(a) || /^--(output|compress-program)/.test(a));
    case "tree": return !args.some((a) => /^-[a-zA-Z]*[oR]/.test(a));
    case "rg": return !args.some((a) => /^--(pre|hostname-bin)/.test(a));
    case "printf": return !(args[0] ?? "").startsWith("-v");
    case "test": return !args.includes("-v");
    case "date": return !args.some((a) => /^-[a-zA-Z]*s/.test(a) || /^--set/.test(a));
    case "uniq": return args.filter((a) => a === "-" || !a.startsWith("-")).length <= 1;
    case "file": return !args.some((a) => /^-[a-zA-Z]*C/.test(a) || a === "--compile");
    case "env": {
      // env alone, or env with options and assignments; a command after it is that command's own reading
      const at = args.findIndex((a) => !a.startsWith("-") && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(a));
      return at < 0 || readsOnly(args.slice(at));
    }
    case "xargs": {
      const at = args.findIndex((a) => !a.startsWith("-"));
      return at >= 0 && readsOnly(args.slice(at));
    }
    case "git": return gitReads(args);
    default: return true;
  }
}

/** The end of a `$(` or a backtick part starting at `from` (the index after its opening), or -1. */
function closing(s: string, from: number, open: "$(" | "`"): number {
  if (open === "`") { for (let i = from; i < s.length; i++) { if (s[i] === "\\") { i++; continue; } if (s[i] === "`") return i; } return -1; }
  let depth = 1, quote: string | undefined;
  for (let i = from; i < s.length; i++) {
    const c = s[i]!;
    if (quote) { if (c === quote) quote = undefined; else if (c === "\\" && quote === '"') i++; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c === "\\") { i++; continue; }
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return -1;
}

const DEPTH = 4;
/**
 * Whether a shell command only reads, as a person would read it (design-fix §3.1): every command of it (split at
 * `&&`, `||`, `;`, `|` and new lines) reads only, globs and variables allowed, `$(…)` and backticks when what they hold
 * passes this too; the redirects `2>/dev/null`, `>/dev/null`, `&>/dev/null` and `2>&1` only (any other `>`, `<`, a here
 * document, `tee`, a background `&`: work). Wider than plan mode's readOnlyCommand, which stays as it is.
 */
export function readerCommand(command: string, depth = 0): boolean {
  if (typeof command !== "string" || depth > DEPTH) return false;
  if (readOnlyCommand(command)) return true;
  const commands: string[][] = [[]];
  let word: string | undefined;
  const add = (t: string) => { word = (word ?? "") + t; };
  const endWord = () => { if (word !== undefined) commands.at(-1)!.push(word); word = undefined; };
  const s = command;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!, next = s[i + 1];
    if (c === "'") { const j = s.indexOf("'", i + 1); if (j < 0) return false; add(s.slice(i + 1, j)); i = j; continue; }
    if (c === '"') {
      let j = i + 1, text = "";
      for (; j < s.length && s[j] !== '"'; j++) {
        if (s[j] === "\\") { text += s[++j] ?? ""; continue; }
        if (s[j] === "`" || (s[j] === "$" && s[j + 1] === "(")) {
          const open = s[j] === "`" ? "`" : "$(";
          const from = j + open.length, end = closing(s, from, open);
          if (end < 0 || !readerCommand(s.slice(from, end), depth + 1)) return false;
          text += "x"; j = end; continue;
        }
        text += s[j];
      }
      if (j >= s.length) return false;
      add(text); i = j; continue;
    }
    if (c === "\\") { if (next === undefined) return false; if (next !== "\n") add(next); i++; continue; }
    if (c === "`" || (c === "$" && next === "(")) {
      const open = c === "`" ? "`" : "$(";
      const from = i + open.length, end = closing(s, from, open);
      if (end < 0 || !readerCommand(s.slice(from, end), depth + 1)) return false;
      add("x"); i = end; continue;
    }
    if (c === ">" || c === "<" || (c === "&" && next === ">")) {
      // a redirect: its fd is the word just before it when that word is a number
      const fd = c === "&" ? "&" : word !== undefined && /^\d$/.test(word) ? word : word === undefined ? "" : undefined;
      if (fd === undefined) return false; // (`x>y` glued to a word)
      if (c === "<") return false; // input redirects and here documents: work (strict)
      let j = c === "&" ? i + 2 : i + 1;
      let dup = false;
      if (s[j] === ">") j++; // >>
      if (s[j] === "&") { dup = true; j++; }
      while (s[j] === " " || s[j] === "\t") j++;
      const m = /^[^\s;&|<>()]+/.exec(s.slice(j));
      const target = m?.[0] ?? "";
      const ok = dup ? fd === "2" && target === "1" : (fd === "" || fd === "1" || fd === "2" || fd === "&") && target === "/dev/null";
      if (!ok) return false;
      word = undefined; i = j + target.length - 1; continue;
    }
    if (c === "&" && next !== "&") return false; // a background job
    if (c === "(" || c === ")") return false; // a subshell
    if (c === "\n" || c === ";") { endWord(); commands.push([]); continue; }
    if (c === "|" || c === "&") { if (next === c) i++; endWord(); commands.push([]); continue; }
    if (/\s/.test(c)) { endWord(); continue; }
    add(c);
  }
  endWord();
  const list = commands.filter((w) => w.length > 0);
  if (!list.length) return false;
  // `tee` writes a file; every other command reads
  return list.every((w) => w[0] !== "tee" && readsOnly(w));
}

const MCP_READ = new Set(["list", "get", "fetch", "search", "query", "read", "find", "describe", "show", "lookup", "retrieve"]);
/** An MCP tool's name (after `mcp__<server>__`) as words: `_`, `-` and lower-to-upper case boundaries. */
const mcpWords = (name: string): string[] => name.replace(/^mcp__.*?__/, "").replace(/([a-z0-9])([A-Z])/g, "$1_$2").split(/[_\-\s]+/).filter(Boolean).map((w) => w.toLowerCase());
/** Whether an MCP tool reads: its server's readOnlyHint when it gives one, else its name (starts or ends with a read word). */
export function mcpReads(name: string, hint?: boolean): boolean {
  if (hint !== undefined) return hint;
  const w = mcpWords(name);
  return w.length > 0 && (MCP_READ.has(w[0]!) || MCP_READ.has(w.at(-1)!));
}

/** Tools that hand work to others, by action: the turn's free calls are TODO_FREE_ORCHESTRATOR when one comes first. */
export function orchestratorCall(name: string, args: any): boolean {
  if (name === "team") return args?.action === "start";
  if (name === "subagent") return args?.action === "spawn" || (args?.action === "workflow" && args?.workflow?.op === "start");
  return false;
}

/** Calls that only coordinate (design-fix §3.1): never work. */
function coordinates(name: string, args: any): boolean {
  const action = args?.action;
  if (name === "todo" || name === "ask" || name === "remember") return true;
  if (name === "team") return ["list", "send", "stop", "message", "status"].includes(action);
  if (name === "subagent") {
    if (action === "workflow") return ["guide", "status", "send", "cancel", "list"].includes(args?.workflow?.op);
    return ["message", "list", "stop", "status"].includes(action);
  }
  if (name === "background") return ["output", "list", "stop"].includes(action);
  return false;
}

export type WorkCallDeps = { mcpHint?: (tool: string) => boolean | undefined };
/** The code mode tool's name (pi-durable CODEMODE_TOOL_NAME; not imported here: this module stays light). */
const CODEMODE = "codemode";

/**
 * Whether a call is work for the gate (design-fix §3.1): not a read (plan mode's readOnlyCall, a person's reading of a
 * bash command, an MCP read), not coordination (todo, ask, remember, team list/send/stop, subagent message/list/stop,
 * workflow guide/status/send/cancel, background output/list/stop). Write, edit, other commands (tests, builds,
 * installs), MCP tools that are not reads, team start, subagent spawn, workflow start and a tool nothing marks as a
 * read are. A code mode script: by its source (scriptWork).
 */
export function isWorkCall(name: string, args: any, meta?: unknown, deps: WorkCallDeps = {}): boolean {
  const a = args && typeof args === "object" ? args : {};
  if (name === CODEMODE) return typeof a.code === "string" ? scriptWork(a.code, meta, deps) : false;
  if (coordinates(name, a)) return false;
  if (readOnlyCall(name, a, meta)) return false;
  if (name === "bash") return !(typeof a.command === "string" && readerCommand(a.command));
  if (name.startsWith("mcp__")) return !mcpReads(name, deps.mcpHint?.(name));
  return true;
}

/** A string literal's value at the start of `s` ('…', "…", or `…` without `${`), or undefined. */
function literalAt(s: string): string | undefined {
  const m = /^\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\$]|\\.|\$(?!\{))*)`)/.exec(s);
  if (!m) return undefined;
  return (m[1] ?? m[2] ?? m[3] ?? "").replace(/\\(.)/g, "$1"); // (escapes as their character: close enough to judge a command)
}

/**
 * Whether a code mode script is work (design-fix §3.5): it calls a work tool (`tools.<name>(…)`, the arguments judged
 * when they are written out: a bash command, an action, a workflow op), or names tools in a way the source does not
 * show (`tools[…]`, `tools` passed on): work. A script that only reads or coordinates is not.
 */
export function scriptWork(code: string, meta?: unknown, deps: WorkCallDeps = {}): boolean {
  const re = /\btools\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    const after = code.slice(m.index + 5);
    const call = /^\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/.exec(after);
    // `tools.x` without a call right after it (a reference), `tools[...]`, `const {x} = tools`: not readable, work
    if (!call) return true;
    // (its arguments: up to the next `tools`, so a later call's are not read as this one's)
    const name = call[1]!, rest = after.slice(call[0].length), body = rest.slice(0, ((i) => (i < 0 ? rest.length : i))(rest.search(/\btools\b/)));
    const args: Record<string, unknown> = {};
    for (const key of ["command", "action"]) {
      const k = new RegExp(`^\\s*\\{[^]*?\\b${key}\\s*:`).exec(body);
      if (k) { const v = literalAt(body.slice(k[0].length)); if (v !== undefined) args[key] = v; }
    }
    const op = /^\s*\{[^]*?\bop\s*:/.exec(body);
    if (op) { const v = literalAt(body.slice(op[0].length)); if (v !== undefined) args.workflow = { op: v }; }
    // (an MCP tool's script name is its own with `-` as `_`: the read words are the same)
    if (name !== "bash" || args.command !== undefined) {
      if (isWorkCall(name, args, meta, deps)) return true;
    } else return true; // bash with a command not written out
  }
  return false;
}

// ---- the turn -------------------------------------------------------------------------------------------------------

/** A conversation's turn as the gate counts it (memory only). */
export type WorkTurn = {
  /** The turn: its run's first placed input (or the run's task). */
  key: string;
  /** The person's request it belongs to (the key of the turn a person's message opened; "" before any). */
  epoch: string;
  /** Work calls that ran in this turn. */
  work: number;
  /** This turn's first work call handed work to others. */
  orchestrator: boolean;
  /** todo calls that ran in this turn (the waking's "this turn did something"). */
  todo: number;
  /** A todo set or add ran in this request. */
  planInEpoch: boolean;
  /** A tool of this turn said its worktree folder is gone. */
  gone: boolean;
};
type Pending = { work: boolean; orch: boolean; plan: boolean; todo: boolean; block?: string };
/** Results the harness wrote without running the call (pi-durable tool.js harnessError codes). */
const NOT_RUN = new Set(["blocked", "invalid_arguments", "tool_unavailable", "invalid_park"]);
const [GONE_HEAD, GONE_TAIL] = ((t) => [t.slice(0, t.indexOf("\0")), " is gone ("])(worktreeGoneText("\0"));
/** Whether a tool result's text is the worktree-gone sentence (src/worktree-gone.ts worktreeGoneText). */
export function saysGone(result: any): boolean {
  const parts = [...(Array.isArray(result?.output) ? result.output : []), ...(Array.isArray(result?.diagnostics) ? result.diagnostics.map((d: any) => ({ type: "text", text: d?.message })) : [])];
  return parts.some((p: any) => typeof p?.text === "string" && p.text.includes(GONE_HEAD) && p.text.includes(GONE_TAIL));
}

/** A session the gate and the waking look at: a top one (no parent link, not PiP), not in plan mode. */
export const gatedSession = (meta: any): boolean => !!meta?.createdAt && !meta.deletedAt && !meta.parent && !meta.pip && meta.plan?.on !== true;

export type WorkGateIo = {
  /** The turn now: its key and whether a person's message opened it (undefined: no run, or unreadable). */
  turn: () => Promise<{ key: string; person: boolean } | undefined>;
  /** Whether the session's plan has an open node (read only when the gate would refuse). */
  open: () => Promise<boolean>;
};

export function createWorkGate(o: { enabled: (cid: string) => boolean; deps?: (meta: any) => WorkCallDeps }) {
  const turns = new Map<string, WorkTurn>();
  const pending = new Map<string, Pending>();
  const MAX_PENDING = 2000;
  const callKey = (cid: string, call: any) => `${cid}:${String(call?.id ?? "")}`;
  /** Moves the conversation's turn to `at` (a new one counts from 0; a person's opens a request). */
  const move = (cid: string, at: { key: string; person: boolean }): WorkTurn => {
    const was = turns.get(cid);
    if (was?.key === at.key) return was;
    const t: WorkTurn = { key: at.key, epoch: at.person ? at.key : was?.epoch ?? "", work: 0, orchestrator: false, todo: 0, planInEpoch: at.person ? false : was?.planInEpoch ?? false, gone: false };
    turns.set(cid, t);
    return t;
  };
  return {
    /**
     * Before a top-level call's guards (src/agent.ts beforeTool): its turn, what the call is, and whether the guard
     * refuses it (the ProgressDoc read only then). Nested calls and sessions it leaves alone: nothing.
     */
    async prepare(cid: string, call: any, meta: any, io: WorkGateIo): Promise<void> {
      if (call?.parent || !gatedSession(meta) || !o.enabled(cid)) return;
      const at = await io.turn().catch(() => undefined);
      if (!at) return;
      const t = move(cid, at);
      const name = String(call?.name ?? ""), args = call?.arguments ?? {};
      const deps = o.deps?.(meta) ?? {};
      const p: Pending = {
        work: isWorkCall(name, args, meta, deps),
        orch: orchestratorCall(name, args),
        todo: name === "todo",
        plan: name === "todo" && (Array.isArray(args?.set) && args.set.length > 0 || Array.isArray(args?.add) && args.add.length > 0),
      };
      const free = t.orchestrator ? TODO_FREE_ORCHESTRATOR : TODO_FREE_CALLS;
      if (p.work && t.work >= free && !t.planInEpoch && !(await io.open().catch(() => true))) p.block = PLAN_FIRST;
      if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value!);
      pending.set(callKey(cid, call), p);
    },
    /** The guard (first_steps): the block text prepare decided for this call, or undefined. */
    check(call: any, _meta: any, cid: string | undefined): string | undefined {
      if (call?.parent || cid === undefined) return undefined;
      return pending.get(callKey(cid, call))?.block;
    },
    /** After a top-level call's result (afterTool): counts it when it ran. */
    ran(cid: string, call: any, result: any): void {
      if (call?.parent) return;
      const k = callKey(cid, call), p = pending.get(k);
      pending.delete(k);
      const t = turns.get(cid);
      if (!p || !t) return;
      if (saysGone(result)) t.gone = true;
      const codes: unknown[] = (Array.isArray(result?.diagnostics) ? result.diagnostics : []).map((d: any) => d?.code);
      if (codes.some((c) => NOT_RUN.has(String(c)))) return;
      if (p.work) { if (t.work === 0 && p.orch) t.orchestrator = true; t.work++; }
      if (p.todo && result?.isError !== true) { t.todo++; if (p.plan) t.planInEpoch = true; }
    },
    /** The conversation's turn when it is `key` (the waking reads it), else undefined (another turn, or none: a restart). */
    turn(cid: string, key: string | undefined): WorkTurn | undefined {
      const t = turns.get(cid);
      return t && key !== undefined && t.key === key ? t : undefined;
    },
    /** Tests: forget everything. */
    clear(): void { turns.clear(); pending.clear(); },
  };
}
export type WorkGate = ReturnType<typeof createWorkGate>;

// ---- the waking -----------------------------------------------------------------------------------------------------

/**
 * What the owners do now, from the parent's docs (SubagentsDoc, TeamDoc, WorkflowDoc), for todoLive. `waking` (Stage
 * 12.5d, D645): whether a child's session will be woken by its own background task (TodoChild.waking).
 */
export function todoWhoOf(subagents: any, team: any, workflows: any, waking: (sessionId: string) => boolean = () => false): TodoWho {
  const agents: Record<string, TodoChild> = {}, members: Record<string, TodoChild> = {}, runs: Record<string, TodoRun> = {};
  for (const [name, c] of Object.entries<any>(subagents?.agents ?? {})) {
    if (!c || c.deletedAt) continue;
    const asked = Number(c.askedAt) || 0, answered = c.answeredAt === undefined ? undefined : Number(c.answeredAt);
    const status: TodoChild["status"] = asked && (answered === undefined || answered < asked) ? "working"
      : c.status === "failed" || c.status === "stalled" ? "failed" : c.status === "stopped" ? "stopped" : "idle";
    agents[name] = { status, ...(answered !== undefined ? { answeredAt: answered } : {}), sessionId: String(c.sessionId), ...(status === "idle" && waking(String(c.sessionId)) ? { waking: true as const } : {}) };
  }
  // (a member's answer is not kept here: its node reads as handed off; its report wakes the lead by itself)
  for (const [name, m] of Object.entries<any>(team?.members ?? {})) {
    if (!m || m.deletedAt) continue;
    members[name] = { status: m.stop ? "stopped" : "working", sessionId: String(m.sessionId) };
  }
  for (const [id, r] of Object.entries<any>(workflows?.runs ?? {})) {
    if (!r) continue;
    // (Stage 12.0f, D614) each node's state: a todo node by {workflow, node} follows that node
    const nodes: Record<string, TodoRunNode> = {};
    for (const [nid, n] of Object.entries<any>(r.nodes ?? {})) if (n && typeof n.state === "string") nodes[nid] = n.state;
    runs[id] = { id, status: r.status, ...(typeof r.name === "string" ? { name: r.name } : {}), nodes };
  }
  return { agents, members, runs };
}

/** The nodes the waking names: mine ready or doing, and those whose owner reported (to check), in column order. */
export function todoDue(nodes: readonly TodoNode[], who: TodoWho): { id: string; title: string; live: TodoLive; by?: string }[] {
  const out: { id: string; title: string; live: TodoLive; by?: string }[] = [];
  for (const n of todoOrder(nodes)) {
    const live = todoLive(n, nodes, who);
    if ((todoMine(n) && (live === "ready" || live === "doing")) || live === "reported") {
      const by = todoByName(n.by);
      out.push({ id: n.id, title: n.title, live, ...(by ? { by } : {}) });
    }
  }
  return out;
}
/** Nodes named in a waking message at most. */
const NAMED = 6;
/** The waking message (the model's; fixed words with the nodes' ids and titles, each title one quoted line). */
export function todoNudgeText(due: readonly { id: string; title: string; live: TodoLive; by?: string }[]): string {
  const named = due.slice(0, NAMED).map((d) => `${d.id} "${oneLine(d.title, 80).replace(/"/g, "'")}" (${d.live === "reported" ? `reported by ${oneLine(d.by ?? "", 40)}: check it` : d.live})`);
  const more = due.length > NAMED ? ` and ${due.length - NAMED} more` : "";
  return `${TODO_NUDGE_PREFIX}Steps of your plan are still open: ${named.join(", ")}${more}. Go on with them without asking whether to. If one needs the user, mark it blocked and say why; if the user changed course, drop the steps no longer wanted; if you think all is done, check each step and mark it.`;
}
/** The ids a waking message names (for its note), or undefined for a text that is not one. */
export function todoNudgeIds(text: unknown): string[] | undefined {
  if (typeof text !== "string" || !text.startsWith(`${TODO_NUDGE_PREFIX}Steps of your plan are still open: `)) return undefined;
  const ids = [...text.matchAll(/(?:: |, )([a-z0-9][a-z0-9-]{0,29}) "/g)].map((m) => m[1]!);
  return ids;
}

/** The waking's count in a request (ProgressDoc.nudge). */
export type TodoNudge = { epoch: string; count: number; still: number; key?: string; stopped?: true; counted: string[]; last?: { gen: string; text?: string } };
const COUNTED = 20;
/**
 * One answer's decision (the nudge task's commit; deterministic from the doc, so a rerun gives the same): `text` to go
 * on with, or `note` (stalled, paused_gone) once, or nothing. `gen`: the answer's generation, counted once.
 */
export function todoNudgeStep(was: TodoNudge | undefined, input: { epoch: string; gen: string; key: string; text: string; gone?: boolean }): { nudge: TodoNudge; text?: string; note?: TodoEntryEvent } {
  const n: TodoNudge = was?.epoch === input.epoch ? { ...was, counted: [...was.counted] } : { epoch: input.epoch, count: 0, still: 0, counted: [] };
  if (n.counted.includes(input.gen)) return { nudge: n, ...(n.last?.gen === input.gen && n.last.text ? { text: n.last.text } : {}) };
  n.counted = [...n.counted, input.gen].slice(-COUNTED);
  if (input.gone) { n.last = { gen: input.gen }; return { nudge: n, note: "paused_gone" }; }
  if (n.stopped) { n.last = { gen: input.gen }; return { nudge: n }; }
  const still = n.count > 0 && n.key === input.key ? n.still + 1 : 0;
  if (still >= TODO_STALL || n.count >= TODO_NUDGES) { n.stopped = true; n.still = still; n.last = { gen: input.gen }; return { nudge: n, note: "stalled" }; }
  n.still = still; n.count++; n.key = input.key; n.last = { gen: input.gen, text: input.text };
  return { nudge: n, text: input.text };
}
