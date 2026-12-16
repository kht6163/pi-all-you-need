/**
 * Plan mode (Stage 2.5f): while a session is in plan mode the agent reads and explores, then proposes a plan; nothing
 * that changes something runs until the user approves it (POST /api/sessions/:id/plan {approve: true}). The agent may
 * use read, bash for simple read-only commands (readOnlyCommand), and codemode, whose nested calls get the same check
 * one by one (they go through the same beforeTool hook, agent.ts); write, edit and every other bash command are blocked
 * with a tool error saying why. The project's MCP tools pass (Stage 12.1r, D618: registerOpenTool), direct or in codemode. This keeps the agent to planning; it is not a security boundary (there is none, D348):
 * programs a repository configured to run on their own (a git fsmonitor, a diff driver) run as they would anyway.
 *
 * The state lives in the session's meta (agent.ts SessionMeta.plan); the prompt section and the hook read it per request
 * and per call.
 *
 * The same policy makes a read-only session (Stage 3.4v, D112): a subagent spawned with toolset "read-only"
 * (SessionMeta.toolset). Its guard (blockedReadOnly, tool guard read_only 33) and its prompt section (READ_ONLY,
 * read_only 23) say so in their own words; nothing lifts it (no approval: the session that spawned it chose so). Adapted from pi-pocket (MIT) src/server/extensions/plan.ts: commandWords, readOnlyCommand and its
 * READERS table are taken over as they are; the browser and read-only-annotation branches are left out (piayn has
 * neither).
 *
 * Subagents in plan mode (Stage 3.9x, D182, after pi-pocket PR #181): the subagent tool passes the plan guard, and
 * src/subagents.ts holds it to the plan: a spawn from a session in plan mode is read-only whatever toolset it asks for
 * (for good, as any read-only child), and a message to a child with every tool is refused while plan mode is on; stop
 * and list change nothing. The team tool stays blocked: its members are ordinary sessions with every tool, and send
 * reaches the lead and members that are not in plan mode.
 */

/** The plan_mode prompt section while plan mode is on (agent.ts prompt.register("plan_mode", …), order 20; see src/features/sections.ts). */
export const PLANNING = "Plan mode is on. Read and explore, then propose a plan; change nothing yet. You can use read, and bash for simple read-only commands such as ls, cat, grep, find, and git status/log/diff/show, without redirects, globs, variables, or command substitution (codemode scripts may make the same calls). MCP tools (mcp__...) are not blocked: use them to look things up, and leave changes through them for after the approval (such a change happens on the MCP server). Subagents you spawn now can explore for you: they are read-only, whatever toolset you ask for, and stay so; you can message only read-only ones. Writing, editing, other commands, and agent teams are blocked until the user approves the plan. End your answer with the plan as a short checklist, one \"- [ ] step\" line each.";
/** (Stage 11.9r, D599) PLANNING while the todo tool is on (src/todo.ts): the plan is written with the tool, the user sees it as a graph. */
export const PLANNING_TODO = PLANNING.replace(/ End your answer with the plan as a short checklist.*$/, " Write the plan with the todo tool, then summarize it in your answer.");
/**
 * The message an approval sends (pi-pocket's PLAN_APPROVED). (Stage 5.2d, D274) It asks for the plan's checklist with
 * the finished steps marked when the agent reports, so the session's progress (src/progress.ts) moves past 0/N.
 */
export const PLAN_APPROVED = "The plan is approved. Go ahead and carry it out; when you report, show its checklist with finished steps marked [x].";
/** (Stage 5.2e, D275; Stage 11.9r, D599: the todo tool) The approval while the todo tool is on (src/todo.ts): the agent keeps the steps with it. */
export const PLAN_APPROVED_TOOL = "The plan is approved. Go ahead and carry it out, and keep its steps current with the todo tool.";

/**
 * Tools that change nothing, or whose own calls are checked one by one (codemode's nested calls). remember (Stage 3.1b,
 * memory.ts) only adds a proposal to the project's memory queue, which the owner approves: the project stays as it is.
 * tool_search (Stage 3.7f, pi-durable: MCP's deferred tools) only loads tools for the next request. lsp (Stage 3.9p,
 * src/lsp/tool.ts) only asks a language server (lsp_rename, which writes, is a tool of its own and not here).
 */
const ALWAYS_ALLOWED = new Set(["read", "codemode", "remember", "tool_search", "lsp"]);

/**
 * More tools that change nothing of the project: `check(tool, meta, args)` with the session's meta and the call's
 * arguments (Stage 4.0e: the design tool's action check, src/design/tool.ts; todo, ask), true to allow. Returns the
 * unregister. (MCP tools are not reads: registerOpenTool below.)
 */
export type ReadOnlyCheck = (tool: string, meta: unknown, args: Record<string, unknown>) => boolean;
const readOnlyChecks = new Set<ReadOnlyCheck>();
export function registerReadOnlyCheck(check: ReadOnlyCheck): () => void {
  readOnlyChecks.add(check);
  return () => readOnlyChecks.delete(check);
}
const markedReadOnly = (tool: string, meta: unknown, args: Record<string, unknown>) => [...readOnlyChecks].some((c) => { try { return c(tool, meta, args ?? {}) === true; } catch { return false; } });

/**
 * (Stage 12.1r, D618; replaces D140's tools.readOnly marks) Tools plan mode and read-only sessions never block though
 * they may change things: the tools of the session's project's MCP servers (src/agent.ts registers mcpTools.ownTool —
 * a name the project's MCP extension holds, not any name starting with `mcp__`). What one changes, it changes on its
 * server, not in the project's files. They are not reads: readOnlyCall (and so the work gate, src/work-gate.ts) does not
 * count them. Returns the unregister.
 */
export type OpenToolCheck = (tool: string, meta: unknown) => boolean;
const openChecks = new Set<OpenToolCheck>();
export function registerOpenTool(check: OpenToolCheck): () => void {
  openChecks.add(check);
  return () => openChecks.delete(check);
}
const openTool = (tool: string, meta: unknown) => [...openChecks].some((c) => { try { return c(tool, meta) === true; } catch { return false; } });

type ArgsCheck = (args: readonly string[]) => boolean;
const anyArgs: ArgsCheck = () => true;

/**
 * Refuses arguments that turn on any of these options: single letters (also inside `-abc`) or long names. Long names
 * also count shortened, as getopt and git accept them: `--outp` is `--output`.
 */
function refuses(letters: string, ...long: string[]): ArgsCheck {
  return (args) => !args.some((arg) => {
    if (arg.startsWith("--")) {
      const name = arg.split("=", 1)[0]!;
      return name.length > 2 && long.some((refused) => refused.startsWith(name));
    }
    return /^-./.test(arg) && [...letters].some((letter) => arg.slice(1).includes(letter));
  });
}

const GIT_READS = new Set(["status", "log", "diff", "show", "blame", "ls-files", "ls-tree", "rev-parse", "describe", "shortlog", "grep"]);
/** Git commands that only read, without options that write a file or run a program (a pager, an external diff). */
const gitReads: ArgsCheck = (args) => {
  let at = 0;
  while (args[at] === "--no-pager") at++;
  if (!GIT_READS.has(args[at] ?? "")) return false;
  return refuses("O", "--output", "--ext-diff", "--open-files-in-pager")(args.slice(at + 1));
};

/**
 * (Stage 12.6b, D650) `sed -n <N|M,N>p <file>`: prints lines of one file. The script is only line numbers and `p`, so
 * no `w`, `e` or `r` command can write or run anything (Codex's old known-safe form).
 */
const sedPrint: ArgsCheck = (args) => args.length === 3 && args[0] === "-n" && /^(\d+,)?\d+p$/.test(args[1]!) && !args[2]!.startsWith("-");

/** `find` actions that delete, write, or run something. */
const FIND_ACTIONS = new Set(["-exec", "-execdir", "-ok", "-okdir", "-delete", "-fprint", "-fprint0", "-fprintf", "-fls"]);

/** Commands that only read, each with a check of the arguments that would make it write or run something else. */
const READERS: Readonly<Record<string, ArgsCheck>> = {
  cat: anyArgs, cd: anyArgs, cmp: anyArgs, column: anyArgs, cut: anyArgs, df: anyArgs, diff: anyArgs, dirname: anyArgs,
  basename: anyArgs, du: anyArgs, echo: anyArgs, false: anyArgs,
  fd: refuses("xX", "--exec", "--exec-batch"),
  // Compiling a magic file writes one.
  file: refuses("C", "--compile"),
  find: (args) => !args.some((arg) => FIND_ACTIONS.has(arg)),
  git: gitReads,
  grep: anyArgs, head: anyArgs, id: anyArgs, jq: anyArgs, ls: anyArgs, md5: anyArgs, md5sum: anyArgs, nl: anyArgs, printenv: anyArgs,
  // `printf -v name` and `test -v name` evaluate a subscript in the name, which can run a command: `a[$(…)]`.
  printf: (args) => !(args[0] ?? "").startsWith("-v"),
  pwd: anyArgs, readlink: anyArgs, realpath: anyArgs,
  // A hostname program runs to fill in hyperlinks.
  rg: refuses("", "--pre", "--hostname-bin"),
  sed: sedPrint,
  sha1sum: anyArgs, sha256sum: anyArgs, shasum: anyArgs, // (md5, shasum: macOS's, Stage 11.6e)
  // A compress program runs when sort spills to temporary files.
  sort: refuses("o", "--output", "--compress-program"),
  stat: anyArgs, tail: anyArgs,
  test: (args) => !args.includes("-v"),
  tr: anyArgs,
  // With -H, -R writes an HTML file into each folder.
  tree: refuses("oR"),
  true: anyArgs, uname: anyArgs,
  // A second file name is where uniq writes; `-` names standard input.
  uniq: (args) => args.filter((arg) => arg === "-" || !arg.startsWith("-")).length <= 1,
  wc: anyArgs, which: anyArgs, whoami: anyArgs,
};

/**
 * The simple commands of a command line, as words: split at `|`, `||`, `&&`, `;`, and new lines, with quotes and
 * backslashes resolved the way bash does. Undefined for anything that is more than plain words: redirects,
 * substitutions, variables, globs, subshells, background jobs, line continuations, or an unfinished quote.
 */
export function commandWords(command: string): string[][] | undefined {
  const words = scanCommand(command);
  return Array.isArray(words) ? words : undefined;
}

/** commandWords, or what makes the line more than plain words: the character, or "" for an unfinished quote or line. */
function scanCommand(command: string): string[][] | { at: string } {
  const commands: string[][] = [[]];
  let word: string | undefined;
  let quote: "'" | '"' | undefined;
  const add = (text: string) => { word = (word ?? "") + text; };
  const endWord = () => {
    if (word !== undefined) commands.at(-1)!.push(word);
    word = undefined;
  };
  const endCommand = () => { endWord(); commands.push([]); };
  for (let at = 0; at < command.length; at++) {
    const char = command[at]!;
    const next = command[at + 1];
    if (quote === "'") {
      if (char === "'") quote = undefined;
      else add(char);
    } else if (quote === '"') {
      if (char === '"') quote = undefined;
      else if (char === "$" || char === "`") return { at: char };
      else if (char !== "\\") add(char);
      // Inside double quotes a backslash escapes only a quote or another backslash; before anything else it stays.
      else if (next === '"' || next === "\\") add(command[++at]!);
      else if (next === "\n") return { at: "" };
      else add(char);
    } else if (char === "'" || char === '"') {
      quote = char;
      add("");
    } else if (char === "\\") {
      if (next === undefined || next === "\n") return { at: "" };
      add(command[++at]!);
    } else if (char === "\n" || char === ";") {
      endCommand();
    } else if (char === "|" || char === "&") {
      // A single `&` sends a job to the background.
      if (char === "&" && next !== "&") return { at: char };
      if (next === char) at++;
      endCommand();
    } else if (/\s/.test(char)) {
      endWord();
    } else if ("<>()`${}*?[]!#".includes(char)) {
      return { at: char };
    } else {
      add(char);
    }
  }
  if (quote !== undefined) return { at: "" };
  endWord();
  return commands.filter((words) => words.length > 0);
}

/** Whether a shell command only reads: every command in it is a known reader, with arguments that keep it one. */
export function readOnlyCommand(command: string): boolean {
  const commands = commandWords(command);
  if (commands === undefined || commands.length === 0) return false;
  return commands.every(([name = "", ...args], at) => Object.hasOwn(READERS, name) && READERS[name]!(args) && !gitAfterCd(commands, at));
}

/**
 * (Stage 12.6h, D657) Whether the command at `at` is git after a `cd` earlier in the line: refused like `git -C`, as git
 * in another folder reads that repository's config, which can name a program to run (core.fsmonitor, a pager).
 */
const gitAfterCd = (commands: readonly string[][], at: number) => commands[at]![0] === "git" && commands.slice(0, at).some(([name]) => name === "cd");

const READERS_SHOWN = "(cat, head, tail, grep, rg, find, ls, git status/log/diff/show, …)";
const GIT_SHOWN = "only git status, log, diff, show, blame, ls-files, ls-tree, rev-parse, describe, shortlog and grep, in this folder, pass";
/** Commands whose intent is to read lines of a file: their refusal names the allowed read of the same lines. */
const LINE_READERS = new Set(["sed", "awk", "less", "more"]);
const READ_LINES = "; to read lines of a file use read with offset and limit";

/**
 * (Stage 12.6b, D650) Why readOnlyCommand refuses a command, as a phrase after "it has " (the first reason), or
 * undefined when it passes. A policy refusal: it names what is blocked; an alternative only when it is an allowed read
 * with the same intent (quoting a pattern, the read tool for lines of a file) — never another way to the blocked effect
 * (design-tools.md §3.2 A, §9 S13: a hint in a refusal turns into a bypass).
 */
export function notReadOnlyWhy(command: string): string | undefined {
  const scanned = scanCommand(command);
  if (!Array.isArray(scanned)) {
    const char = scanned.at;
    if (char === "") return "an unfinished quote or line";
    if ("*?[]".includes(char)) return `the glob \`${char}\` (quote a pattern the command reads itself, e.g. \`--include='*.ts'\`)`;
    if (char === ">") return "the redirect `>` (drop it: the output comes back anyway)";
    if (char === "<") return "the redirect `<` (name the file as an argument)";
    if (char === "$") return "the variable or substitution `$` (write the value out)";
    if (char === "`") return "a backquote substitution (write the value out)";
    return `the shell syntax \`${char}\` (use plain commands joined by &&, ; or |)`;
  }
  if (scanned.length === 0) return "no command";
  for (const [index, [name = "", ...args]] of scanned.entries()) {
    if (!Object.hasOwn(READERS, name)) return `the command \`${name}\`, which is not one of the read-only commands ${READERS_SHOWN}${LINE_READERS.has(name) ? READ_LINES : ""}`;
    if (READERS[name]!(args)) {
      if (gitAfterCd(scanned, index)) return `git after \`cd\`: ${GIT_SHOWN}`;
      continue;
    }
    if (name === "sed") return `sed other than \`sed -n <N|M,N>p <file>\`${READ_LINES}`;
    if (name === "git") {
      let at = 0;
      while (args[at] === "--no-pager") at++;
      const sub = args[at] ?? "";
      if (!GIT_READS.has(sub)) return `${sub.startsWith("-") ? `git's \`${sub}\`` : sub ? `git \`${sub}\`` : "git without a command"}: ${GIT_SHOWN}`;
      const option = args.slice(at + 1).find((arg) => !gitReads([sub, arg]));
      return option ? `the option \`${option}\` of git ${sub}` : `options of git ${sub} that write a file or run a program`;
    }
    const option = args.find((arg) => !READERS[name]!([arg]));
    return option ? `the option \`${option}\` of ${name}` : `arguments that make ${name} write or run something`;
  }
  return undefined;
}

/**
 * Whether a call changes nothing under the read-only policy (plan mode's, and a read-only session's): a tool of
 * ALWAYS_ALLOWED, one a person marked (registerReadOnlyCheck, with the session's `meta`), or bash with a simple
 * read-only command (readOnlyCommand). codemode passes: its nested calls are each checked on their own.
 */
export function readOnlyCall(tool: string, args: Record<string, unknown>, meta?: unknown): boolean {
  if (ALWAYS_ALLOWED.has(tool)) return true;
  if (markedReadOnly(tool, meta, args)) return true;
  return tool === "bash" && typeof args?.command === "string" && readOnlyCommand(args.command);
}
/** The subagent tool (src/subagents.ts SUBAGENT_TOOL; not imported: plan.ts imports nothing), which plan mode lets through. */
const PLAN_SUBAGENT_TOOL = "subagent";
/** What a blocked call is, for the block texts below. */
const blockedWhat = (tool: string, args: Record<string, unknown>) => tool !== "bash" ? `The ${tool} tool can change things, so it is blocked.`
  : `This command is not a simple read-only one: it has ${typeof args?.command === "string" ? notReadOnlyWhy(args.command) ?? "no command" : "no command"}.`;

/** Why a call may not run in plan mode (the tool error's text, after "Tool call blocked: "), or undefined when it may. */
export function blockedInPlanMode(tool: string, args: Record<string, unknown>, meta?: unknown): string | undefined {
  if (readOnlyCall(tool, args, meta) || openTool(tool, meta)) return undefined;
  // (Stage 3.9x) src/subagents.ts holds the subagent tool to the plan itself: spawns read-only, messages to read-only children only
  if (tool === PLAN_SUBAGENT_TOOL) return undefined;
  return `Plan mode is on: ${blockedWhat(tool, args)} Keep exploring with read and read-only commands, then propose your plan; the user approves it before anything changes.`;
}

/** The read_only prompt section of a read-only session (Stage 3.4v; agent.ts prompt.register("read_only", …), order 23). */
export const READ_ONLY = "This session is read-only: it was started to look, not to change anything. You can use read, and bash for simple read-only commands such as ls, cat, grep, find, and git status/log/diff/show, without redirects, globs, variables, or command substitution (codemode scripts may make the same calls). Writing, editing, and other commands are blocked, and stay blocked. MCP tools (mcp__...) are not blocked: a change made through one happens on its MCP server, so make one only when your task asks for it. If something should change, say what and where in your answer.";
/**
 * (Stage 12.6e, D653) A read-only session's checks (its meta's, the parent's spawn or a read-only workflow node's): the
 * exact commands it may still run with bash. Matched as written, the ends trimmed: no parsing, so no other command
 * (another flag, `&&` more) gets through; a wrapper (timeout, cd) is part of the text. Not plan mode's (PLANNING runs
 * no command but read-only ones).
 */
export function checkCommand(args: Record<string, unknown>, meta?: unknown): boolean {
  const checks = (meta as { checks?: unknown } | undefined)?.checks;
  return typeof args?.command === "string" && Array.isArray(checks) && checks.includes(args.command.trim());
}
/** (Stage 12.6e, D653) The read_only section's line for a session with checks (after READ_ONLY), or undefined. */
export function checksSection(checks: unknown): string | undefined {
  const list = Array.isArray(checks) ? checks.filter((c): c is string => typeof c === "string" && !!c) : [];
  return list.length ? `You may also run exactly these commands with bash, as they are written; any other command stays blocked:\n${list.map((c) => `- ${c}`).join("\n")}` : undefined;
}
/** Why a call may not run in a read-only session (Stage 3.4v; the tool error's text), or undefined when it may. */
export function blockedReadOnly(tool: string, args: Record<string, unknown>, meta?: unknown): string | undefined {
  if (readOnlyCall(tool, args, meta) || openTool(tool, meta)) return undefined;
  if (tool === "bash" && checkCommand(args, meta)) return undefined;
  return `This session is read-only: ${blockedWhat(tool, args)} Read and use read-only commands, and say in your answer what should change.`;
}

/** A session's plan mode as its meta stores it: {on: true, at} while on (at: when it went on), absent while off. */
export type PlanState = { on: true; at: number };
/** The state's plan field ({plan: {on, at}} while on, nothing while off), from the stored meta value. */
export function planField(plan: unknown): { plan?: PlanState } {
  const p = plan as any;
  return p?.on === true ? { plan: { on: true, at: Number(p.at) || 0 } } : {};
}
