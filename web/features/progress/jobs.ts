// (Stage 12.3c, D625; design jobs-design §1) The plan's jobs as the conversation shows them: the job chips of the log's
// messages and the to-do line above the composer, read from the open session's state (no request of their own).
//   A todo call's card names the jobs that call changed (item.progress.jobs, src/progress.ts progressCall). A person's
// message belongs to the jobs the cards of its turn (up to the next message, report or message from another session)
// changed; it carries a chip only
// when that job is not the one of the chip before it ("＋ New job · name" when the job was made in that turn). An
// answer carries one only when none of its jobs (the cards after it, else before it, within its step) is its message's —
// a report from another job answered, say. Up to two names, then "+n". No chips while the session has fewer than two
// named jobs (a one-job session looks as before). A job's state mark is the plan's now (state.progress.jobs).
// Pure and small: it is in the first chunk with the log (the line and the chips draw at once).
import { chunk } from "../../core/chunk.ts";
import type { TodoJobView } from "../../../src/shared/todo.ts";

export type JobRef = { id: string; name: string; state: string };
export type JobChip = { jobs: JobRef[]; more: number; isNew: boolean };
export type JobsSeen = { many: boolean; chips: Map<unknown, JobChip> };

type Card = { id: string; name: string; new?: boolean };
const str = (x: unknown): x is string => typeof x === "string" && !!x;
const cardJobs = (it: any): Card[] =>
  it && it.type === "tool" && it.name === "todo" && it.progress && Array.isArray(it.progress.jobs)
    ? it.progress.jobs.filter((j: any) => j && str(j.id) && str(j.name)) : [];
const keyOf = (j: { id: string; name: string }) => `${j.id}\u0000${j.name}`;
/** An item's place in the chips' map: its entry (a stored item), else the item itself (live). */
const itemKey = (it: any): unknown => (typeof it?.entryId === "number" ? it.entryId : it);
const isUser = (it: any) => it?.type === "user" && !it.queued;
/** Items that start a turn of the agent's other than a person's message: a report or a message from another session. */
const STARTS = new Set(["subagent-report", "subagent-message", "pip-report", "team-message"]);

/** The state's jobs (state.progress.jobs), each checked; [] without named ones. */
export function stateJobs(state: any): TodoJobView[] {
  const js = state?.progress?.jobs;
  return Array.isArray(js) ? js.filter((j: any) => j && typeof j.id === "string" && typeof j.name === "string" && Number.isSafeInteger(j.done) && Number.isSafeInteger(j.total)) : [];
}

/** The chips of `items` (oldest first), with the plan's jobs `jobs` for their state marks. */
export function jobChips(items: readonly any[], jobs: readonly TodoJobView[] = []): JobsSeen {
  const chips = new Map<unknown, JobChip>();
  const seen = new Set<string>();
  for (const j of jobs) if (j.id) seen.add(keyOf(j));
  const cards = items.map((it) => { const c = cardJobs(it); for (const j of c) seen.add(keyOf(j)); return c; });
  if (seen.size < 2) return { many: false, chips };
  const now = new Map(jobs.map((j) => [keyOf(j), j.state]));
  const uniq = (cs: Card[]): Card[] => {
    const m = new Map<string, Card>();
    for (const c of cs) { const k = keyOf(c), had = m.get(k); if (!had || (c.new && !had.new)) m.set(k, c); }
    // the job made in this turn first
    return [...m.values()].sort((a, b) => Number(!!b.new) - Number(!!a.new));
  };
  const span = (from: number, stop: (it: any) => boolean, step: 1 | -1): Card[] => {
    const out: Card[] = [];
    for (let i = from; i >= 0 && i < items.length && !stop(items[i]); i += step) out.push(...cards[i]!);
    return out;
  };
  const chip = (js: Card[], isNew: boolean): JobChip => ({
    jobs: js.slice(0, 2).map((j) => ({ id: j.id, name: j.name, state: now.get(keyOf(j)) ?? "" })), more: Math.max(0, js.length - 2), isNew,
  });
  const turnEnd = (it: any) => isUser(it) || STARTS.has(it?.type);
  const stepEnd = (it: any) => turnEnd(it) || it?.type === "assistant";
  let prev = "", seg = "";
  items.forEach((it, i) => {
    if (isUser(it)) {
      const js = uniq(span(i + 1, turnEnd, 1));
      seg = js.length ? keyOf(js[0]!) : "";
      if (!js.length || seg === prev) return;
      const opened = !!js[0]!.new || jobs.some((j) => j.id === js[0]!.id && j.name === js[0]!.name && j.from !== undefined && j.from === String(it.entryId));
      chips.set(itemKey(it), chip(js, opened));
      prev = seg;
    } else if (it?.type === "assistant") {
      let js = uniq(span(i + 1, stepEnd, 1));
      if (!js.length) js = uniq(span(i - 1, stepEnd, -1));
      const base = seg || prev;
      if (!js.length || js.some((j) => keyOf(j) === base)) return;
      chips.set(itemKey(it), chip(js, false));
      prev = keyOf(js[0]!);
    }
  });
  return { many: true, chips };
}

// One reading per (earlier items, live items, plan jobs): every row's chip comes from the same map.
let last: { e: unknown; l: unknown; j: unknown; v: JobsSeen } | null = null;
/** The open session's chips (the session store's loaded earlier items and the state it draws). */
export function seenOf(s: { drawn: any; earlier: { items: any[] } }): JobsSeen {
  const live: any[] = Array.isArray(s.drawn?.items) ? s.drawn.items : [];
  const earlier = s.earlier?.items ?? [];
  const j = s.drawn?.progress?.jobs;
  if (last && last.e === earlier && last.l === live && last.j === j) return last.v;
  const ids = new Set(live.map((it) => it?.entryId).filter((x) => typeof x === "number"));
  const all = earlier.length ? [...earlier.filter((it) => !ids.has(it?.entryId)), ...live] : live;
  const v = jobChips(all, stateJobs(s.drawn));
  last = { e: earlier, l: live, j, v };
  return v;
}

/**
 * The to-do line's figures: the jobs at work, the ended ones, the job now — one with a node at work, else the last one
 * that moved (the job's numbers and state are the server's: no node is read here, the plan's lib stays out of the first
 * chunk).
 */
export type JobLine = { run: number; done: number; now?: { id: string; name: string; done: number; total: number } };
export function jobLineOf(state: any): JobLine | null {
  const jobs = stateJobs(state);
  if (jobs.length < 2) return null;
  const open = jobs.filter((j) => j.state !== "done").sort((a, b) => b.lastAt - a.lastAt);
  const now = open.find((j) => j.state === "doing") ?? open[0];
  return { run: open.length, done: jobs.length - open.length, ...(now ? { now: { id: now.id, name: now.name, done: now.done, total: now.total } } : {}) };
}

/** Opens the Work map at job `id`: its band shows (Stage 12.3b, web/features/agent-graph openAgentMap's `job`). */
export function openJob(id = ""): void {
  // (its store is in the Work map's ways-in chunk, not the first one: a static import put it in the first and cost
  // ~1.2 KB gzip)
  void chunk(import("../agent-graph/store.ts")).then((m) => m.openAgentMap(id ? { job: id } : {}));
}
