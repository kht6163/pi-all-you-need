/**
 * The Work map's detail of one card (Stage 12.2c, D622; .wt/notes/12.2/map-design.md §3.4, §3.7): its key, the answer's
 * shape (GET /api/sessions/<parent>/work/<key>, src/features/work-detail.ts) and what a tool call says about the work
 * done — a file edited or written (its lines added and removed), a test command's pass and fail counts, a commit's hash
 * and subject. Read by the route's timeline and by src/live-now.ts's count (the state's linkedProgress[sid].work). Pure:
 * imports only src/mask.ts (src/live-now.ts imports this file; this file imports nothing that imports it).
 *
 * Every text is display-masked (maskClip) and cut: the words are an agent's or a tool's (not a person's), shown as they
 * are, never acted on.
 */
import { maskClip } from "./mask.ts";

/** A card's key: a todo node of the parent's plan, a workflow node outside the plan's band, a linked session. */
export type WorkKey = { todo: string } | { wf: string; node: string } | { agent: "subagent" | "team"; sessionId: string };

const ID = "[a-z0-9][a-z0-9-]{0,29}";
const C = "(?::|%3[Aa])"; // (the page may encode the colon: encodeURIComponent)
/** The route's trailing segment (src/server.ts answers 404 "not found" to any other shape before the session is looked up). */
export const WORK_KEY_SUB = new RegExp(`^(?:todo${C}${ID}|wf${C}${ID}${C}${ID}|agent${C}(?:subagent|team)${C}[1-9]\\d{0,15})$`);

/** The key a route's segment names (WORK_KEY_SUB's shapes), else undefined. */
export function parseWorkKey(sub: string): WorkKey | undefined {
  if (!WORK_KEY_SUB.test(sub)) return undefined;
  const p = sub.replace(/%3[Aa]/g, ":").split(":");
  if (p[0] === "todo") return { todo: p[1]! };
  if (p[0] === "wf") return { wf: p[1]!, node: p[2]! };
  return { agent: p[1] as "subagent" | "team", sessionId: String(Number(p[2])) };
}
/** A key as text (`todo:<id>`, `wf:<run>:<node>`, `agent:<kind>:<sessionId>`). */
export const workKeyText = (k: WorkKey): string => ("todo" in k ? `todo:${k.todo}` : "wf" in k ? `wf:${k.wf}:${k.node}` : `agent:${k.agent}:${k.sessionId}`);

/** The newest calls a timeline keeps, the files and commits listed, the answers kept, a text's and the brief's length. */
export const WORK_TIMELINE = 40;
export const WORK_FILES = 50;
export const WORK_COMMITS = 20;
export const WORK_ANSWERS = 8;
export const WORK_TEXT = 600;
export const WORK_ASKED = 4000;
/** How many entries one read looks through (the first read: back from the newest; later ones: after the cursor). */
export const WORK_SCAN = 2000;

export type WorkFile = { path: string; added: number; removed: number };
export type WorkCommit = { hash: string; subject: string; at?: number };
export type WorkTests = { pass: number; fail: number; at?: number; command: string };
/**
 * A tool call of the timeline: `id` its call id (a later answer's item with the same id replaces it — its result came),
 * `entry` the assistant entry it was made in, `at` / `endAt` its times, `state` running until its result (an error
 * result is "error"), and what it did when it says: `file` (an edit or write: path, lines added / removed), `tests` (a
 * test command's counts, also a failed run's), `commit` (a git commit's hash and subject), `calls` (a codemode script:
 * the calls it made).
 */
export type WorkCall = {
  id: string; entry: number; at?: number; endAt?: number; tool: string; arg?: string; state: "running" | "ok" | "error";
  file?: WorkFile; tests?: { pass: number; fail: number }; commit?: { hash: string; subject: string }; calls?: number;
};
/**
 * A line of the decisions: `decision` the agent's (the todo tool's `decision`), `note` a node's note (its current one and
 * the ones before), `report` a linked session's answer (the end of a run of it), `output` a workflow node session's, and
 * `answer` a person's answer on an Ask card (the ask tool's result).
 */
export type WorkDecision = { kind: "decision" | "note" | "report" | "output" | "answer"; text: string; at?: number };
/** Who does the work: me (the parent's own node), a subagent or team member by name, a workflow run's node. */
export type WorkOwner = { me: true } | { subagent: string } | { team: string } | { workflow: string; run?: string; node?: string };

/**
 * GET /api/sessions/<parent>/work/<key>[?since=<cursor>] -> 200 WorkDetail (see src/features/work-detail.ts):
 * - key, owner, sessionId (the session whose entries are read: the linked one, or the parent for my own node; absent
 *   when none is known yet), state (a todo node's stored state, a workflow node's);
 * - asked: what it was given (a child's last message from its parent, a workflow node's brief; none for my node);
 * - decisions: oldest first (WorkDecision);
 * - timeline: the calls new or changed since `since` (all kept when none), oldest first, at most WORK_TIMELINE; the
 *   page merges them by id and keeps the newest WORK_TIMELINE; `earlier`: how many calls the window had before those;
 * - changes: files (the newest WORK_FILES, newest last; `filesTotal` all), commits (the newest WORK_COMMITS), tests
 *   (the last test command's counts);
 * - cursor: the newest entry read — the next request's `since`; `more`: the first read stopped at WORK_SCAN entries
 *   (the counts and lists are a floor).
 */
export type WorkDetail = {
  key: string; owner: WorkOwner; sessionId?: string; state?: string;
  asked?: { text: string; at?: number };
  decisions: WorkDecision[];
  timeline: WorkCall[]; earlier: number;
  changes: { files: WorkFile[]; filesTotal: number; commits: WorkCommit[]; tests?: WorkTests };
  cursor: number; more?: true;
};

/** A text masked and cut to `n` characters (one line). */
export const workLine = (s: unknown, n: number): string => maskClip(String(s ?? ""), n, { tidy: (t) => t.replace(/\s+/g, " ").trim(), more: "…" });
/** A text masked and cut to `n` characters, its lines kept. */
export const workText = (s: unknown, n: number): string => maskClip(String(s ?? ""), n, { tidy: (t) => t.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim(), more: "…" });

/** The lines of a text (0 for none). */
const lines = (s: unknown): number => (typeof s === "string" && s ? s.split("\n").length : 0);
const pathOf = (a: any): string | undefined => {
  const p = typeof a?.path === "string" ? a.path : typeof a?.file_path === "string" ? a.file_path : undefined;
  return p && !p.includes("\n") && p.length <= 4096 ? p : undefined;
};
/** A call's arguments as an object (a cut JSON string: none). */
const argsOf = (args: unknown): any => {
  if (typeof args !== "string") return args && typeof args === "object" ? args : undefined;
  try { return JSON.parse(args); } catch { return undefined; }
};

/** A test run's command: one that names a test runner or a test script. */
const TEST_COMMAND = /(?:^|[\s;&|(/"'])(?:test|tests|pytest|jest|vitest|mocha|related)(?:$|[\s;&|):"'.-])|\bbun run t\b|\bgo test\b|\bcargo test\b/;
/** A git commit command (not `commit-tree` and the like). */
const COMMIT_COMMAND = /\bgit\b[^\n;&|]*\scommit(?:\s|$)/;

/**
 * What a call is, from its name and arguments: an edit or write's file (masked path, lines added / removed), or a bash
 * command that runs tests or commits. undefined for any other call.
 */
export type CallFact = { file?: WorkFile; test?: string; commit?: true; codemode?: true };
export function callFact(name: string, args: unknown): CallFact | undefined {
  const a = argsOf(args);
  if (name === "edit" || name === "write") {
    const p = pathOf(a);
    if (!p) return undefined;
    let added = 0, removed = 0;
    if (name === "write") added = lines(a.content);
    else {
      const edits: any[] = Array.isArray(a.edits) ? a.edits : [a];
      for (const e of edits) { added += lines(e?.newText ?? e?.new_string); removed += lines(e?.oldText ?? e?.old_string); }
    }
    return { file: { path: workLine(p, 300), added, removed } };
  }
  if (name === "bash" && typeof a?.command === "string") {
    const c = a.command;
    const out: CallFact = {};
    if (TEST_COMMAND.test(c)) out.test = workLine(c, 200);
    if (COMMIT_COMMAND.test(c)) out.commit = true;
    return out.test || out.commit ? out : undefined;
  }
  if (name === "codemode") return { codemode: true };
  return undefined;
}

/** A tool result's text (its text parts; the start and the end of a long one). */
export function resultText(msg: any): string {
  const parts: any[] = Array.isArray(msg?.content) ? msg.content : typeof msg?.content === "string" ? [{ type: "text", text: msg.content }] : [];
  const t = parts.filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text).join("\n");
  return t.length > 64 * 1024 ? `${t.slice(0, 8192)}\n${t.slice(-32 * 1024)}` : t;
}

/**
 * A test run's counts from its output (the last summary it prints: bun's "N pass" / "N fail", jest's and pytest's
 * "N passed" / "N failed", cargo's "N passed; N failed", mocha's "N passing" / "N failing"), else undefined.
 */
export function testCounts(text: string): { pass: number; fail: number } | undefined {
  const tail = text.slice(-16 * 1024);
  const last = (re: RegExp): number | undefined => { let n: number | undefined; for (const m of tail.matchAll(re)) n = Number(m[1]); return n; };
  const pass = last(/(?:^|[\s,(|;])(\d{1,7}) (?:pass|passed|passing)\b/gim), fail = last(/(?:^|[\s,(|;])(\d{1,7}) (?:fail|failed|failing)\b/gim);
  if (pass === undefined && fail === undefined) return undefined;
  return { pass: pass ?? 0, fail: fail ?? 0 };
}

/** A git commit's hash and subject from its output (`[branch abc1234] subject`, masked and cut), else undefined. */
export function commitOf(text: string): { hash: string; subject: string } | undefined {
  const m = /^\[[^\]\n]*?\s([0-9a-f]{7,40})\] (.+)$/m.exec(text.slice(0, 8192));
  return m ? { hash: m[1]!, subject: workLine(m[2], 200) } : undefined;
}

/**
 * What a call's result says, for its fact: the file (only when it did not fail), the test counts (a failed run's too:
 * a test runner exits non-zero when a test fails), the commit (only when it did not fail); a codemode script's edits
 * (its details.calls with status "ok", as src/session-folder.ts sessionEdits) as files.
 */
export function resultFact(fact: CallFact, msg: any): { files?: WorkFile[]; tests?: { pass: number; fail: number }; commit?: { hash: string; subject: string }; calls?: number } {
  const ok = !msg?.isError;
  if (fact.file) return ok ? { files: [fact.file] } : {};
  if (fact.codemode) {
    const calls: any[] = Array.isArray(msg?.details?.calls) ? msg.details.calls : [];
    const files: WorkFile[] = [];
    for (const c of calls) {
      const name = String(c?.name ?? "");
      if ((name !== "edit" && name !== "write") || c?.status !== "ok") continue;
      const f = callFact(name, c.args)?.file;
      if (f) files.push(f);
    }
    return { ...(files.length ? { files } : {}), ...(calls.length ? { calls: calls.length } : {}) };
  }
  const text = fact.test || fact.commit ? resultText(msg) : "";
  const tests = fact.test ? testCounts(text) : undefined;
  const commit = fact.commit && ok ? commitOf(text) : undefined;
  return { ...(tests ? { tests } : {}), ...(commit ? { commit } : {}) };
}

/**
 * (Stage 12.2c) A linked session's run tally for its parent's card (src/live-now.ts runProgress `work`): the calls
 * waiting for their results (their facts), the files written (distinct paths, at most TALLY_FILES remembered), the
 * commits, the last test run's counts. Counted from the same entries as its turns and tools.
 */
export type WorkTally = { pending: Record<string, CallFact>; files: string[]; commits: number; tests?: { pass: number; fail: number } };
const TALLY_PENDING = 200, TALLY_FILES = 1000;
export const newTally = (): WorkTally => ({ pending: {}, files: [], commits: 0 });
/** The tally after an entry (an assistant's calls are remembered; a result counts its call's fact). */
export function tallyEntry(t: WorkTally, e: any): void {
  const m = Array.isArray(e?.model) ? e.model[0] : undefined;
  if (m?.role === "assistant") {
    for (const p of Array.isArray(m.content) ? m.content : []) {
      if (p?.type !== "toolCall" || typeof p.id !== "string") continue;
      const f = callFact(String(p.name ?? ""), p.arguments);
      if (f) t.pending[p.id] = f;
    }
    const ids = Object.keys(t.pending);
    for (const id of ids.slice(0, Math.max(0, ids.length - TALLY_PENDING))) delete t.pending[id];
  } else if (m?.role === "toolResult" && typeof m.toolCallId === "string" && Object.hasOwn(t.pending, m.toolCallId)) {
    const f = t.pending[m.toolCallId]!;
    delete t.pending[m.toolCallId];
    const r = resultFact(f, m);
    for (const file of r.files ?? []) if (!t.files.includes(file.path) && t.files.length < TALLY_FILES) t.files.push(file.path);
    if (r.commit) t.commits++;
    if (r.tests) t.tests = r.tests;
  }
}
/** The state's numbers of a tally, or undefined when it counted nothing. */
export function tallyCounts(t: WorkTally | undefined): { files: number; commits: number; testsPass?: number; testsFail?: number } | undefined {
  if (!t || (!t.files.length && !t.commits && !t.tests)) return undefined;
  return { files: t.files.length, commits: t.commits, ...(t.tests ? { testsPass: t.tests.pass, testsFail: t.tests.fail } : {}) };
}
