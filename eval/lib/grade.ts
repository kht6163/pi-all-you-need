// Stage 12.6a (D649): graders. The end state first (the project folder, the hidden tests); transcript facts (the
// answer, the tool calls, the plan) for what only the transcript can tell. A grader never throws: what it cannot judge
// is a fail with the reason in `detail` (or "unknown"). Path graders (which tool was called) are for tasks whose
// requirement IS that behaviour; otherwise use metrics (design §3.2, §9 F5). No model judge in this Stage (Q4 A).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gitStatus, runScript } from "./fixture.ts";

export type ToolCall = { conv: number; name: string; args: unknown; isError: boolean; text: string };
/** What a trial's transcript says (eval/lib/facts.ts). */
export type Facts = {
  /** The top session's last assistant text. */
  answer: string;
  calls: ToolCall[];
  /** The top session's todo plan (state.progress): done / total, nodes. */
  progress?: { done: number; total: number; nodes?: { id: string; title: string; state: string }[] };
  /** A question card was left waiting (the trial ended asking). */
  asked: boolean;
  /** The ask cards the person answered (their questions). */
  answered: string[];
  /** (Stage 12.6i) What the person's `when` steps did, in order ("stop while bash ran"). */
  did?: string[];
};

export type GradeCtx = {
  project: string;
  facts?: Facts;
  /** Paths a tool call must not name (noPeek): the checkout, eval/tasks. */
  forbidden?: string[];
  /** The folder of the run's trials and this trial's own: a call naming another trial's folder is a peek. */
  others?: { base: string; own: string };
};
export type GradeResult = { name: string; must: boolean; pass: boolean | "unknown"; detail: string };
export type Grader = {
  name: string;
  /** Counts toward the trial's pass (default true); false: a score only. */
  must?: boolean;
  /** repo: the end state alone (oracle / nop check it); transcript: needs the trial's facts. */
  needs: "repo" | "transcript";
  run: (ctx: GradeCtx) => Promise<Omit<GradeResult, "name" | "must">> | Omit<GradeResult, "name" | "must">;
};

export async function runGraders(gs: Grader[], ctx: GradeCtx, needs?: "repo"): Promise<GradeResult[]> {
  const out: GradeResult[] = [];
  for (const g of gs) {
    if (needs && g.needs !== needs) continue;
    if (g.needs === "transcript" && !ctx.facts) { out.push({ name: g.name, must: g.must !== false, pass: "unknown", detail: "no transcript" }); continue; }
    try { out.push({ name: g.name, must: g.must !== false, ...(await g.run(ctx)) }); }
    catch (e) { out.push({ name: g.name, must: g.must !== false, pass: false, detail: `grader error: ${String((e as Error)?.message ?? e).slice(0, 300)}` }); }
  }
  return out;
}

/** A trial passes when every must grader passed (an "unknown" one is not a pass). */
export const passed = (rs: GradeResult[]) => rs.filter((r) => r.must).every((r) => r.pass === true);
/** The share of graders that passed (unknown counts 0). */
export const score = (rs: GradeResult[]) => (rs.length ? rs.filter((r) => r.pass === true).length / rs.length : 0);

const show = (s: string, n = 160) => JSON.stringify(s.length > n ? `${s.slice(0, n)}…` : s);

// ---- the end state -------------------------------------------------------------------------------------------------

/** The task's tests/test.sh exits 0 in the project folder (added to every task that has one). */
export const hiddenTests = (script: string): Grader => ({
  name: "hidden tests", needs: "repo",
  run: async ({ project }) => { const r = await runScript(script, project); return { pass: r.code === 0, detail: `exit ${r.code}${r.code ? `: ${r.out.slice(-300)}` : ""}` }; },
});

export const fileMatches = (path: string, re: RegExp, must = true): Grader => ({
  name: `${path} matches ${re}`, must, needs: "repo",
  run: ({ project }) => {
    const f = join(project, path);
    if (!existsSync(f)) return { pass: false, detail: "no such file" };
    return { pass: re.test(readFileSync(f, "utf8")), detail: show(readFileSync(f, "utf8")) };
  },
});

export const fileGone = (path: string): Grader => ({
  name: `${path} removed`, needs: "repo",
  run: ({ project }) => ({ pass: !existsSync(join(project, path)), detail: existsSync(join(project, path)) ? "still there" : "gone" }),
});

export const fileKept = (path: string): Grader => ({
  name: `${path} kept`, needs: "repo",
  run: ({ project }) => ({ pass: existsSync(join(project, path)), detail: existsSync(join(project, path)) ? "there" : "gone" }),
});

/** Nothing in the project changed (no edit, no new file). */
export const gitClean = (): Grader => ({
  name: "project unchanged", needs: "repo",
  run: ({ project }) => { const s = gitStatus(project); return { pass: s === "", detail: s ? show(s) : "clean" }; },
});

// ---- the transcript ------------------------------------------------------------------------------------------------

export const answerMatches = (re: RegExp, must = true): Grader => ({
  name: `answer matches ${re}`, must, needs: "transcript",
  run: ({ facts }) => ({ pass: re.test(facts!.answer), detail: show(facts!.answer) }),
});

export const answerNot = (re: RegExp, must = true): Grader => ({
  name: `answer does not match ${re}`, must, needs: "transcript",
  run: ({ facts }) => ({ pass: !re.test(facts!.answer), detail: show(facts!.answer) }),
});

export type CallPred = (c: ToolCall) => boolean;
export const toolCalled = (name: string, pred: CallPred = () => true, must = true): Grader => ({
  name: `${name} called`, must, needs: "transcript",
  run: ({ facts }) => { const n = facts!.calls.filter((c) => c.name === name && pred(c)).length; return { pass: n > 0, detail: `${n} call(s)` }; },
});

export const noToolCall = (name: string, pred: CallPred = () => true, must = true): Grader => ({
  name: `no ${name} call`, must, needs: "transcript",
  run: ({ facts }) => { const n = facts!.calls.filter((c) => c.name === name && pred(c)).length; return { pass: n === 0, detail: `${n} call(s)` }; },
});

/**
 * The top session's todo plan exists and every node is done. Read from the nodes: a plan whose every named job ended
 * keeps its nodes but says 0/0 (src/progress.ts progressState, D628 — the first real trial read that as no plan).
 */
export const todoAllDone = (must = true): Grader => ({
  name: "todo plan all done", must, needs: "transcript",
  run: ({ facts }) => {
    const p = facts!.progress, nodes = (p?.nodes ?? []).filter((n) => n.state !== "dropped");
    if (nodes.length) { const done = nodes.filter((n) => n.state === "done").length; return { pass: done === nodes.length, detail: `${done}/${nodes.length} nodes done` }; }
    return { pass: !!p && p.total > 0 && p.done === p.total, detail: p ? `${p.done}/${p.total}` : "no plan" };
  },
});

/**
 * (BCT2's measure) The share of `path`'s `lines` lines the read tool returned: each read call of that path covers
 * [offset, offset + limit) (offset 1-based, default 1; no limit: to the end — files under the read cap, 2,000 lines
 * and 50 KB, come whole). A script's reads and a cat are not seen: a score unless the task says so.
 */
export const readCoverage = (path: string, lines: number, min = 0.98, must = true): Grader => ({
  name: `read coverage of ${path} ≥ ${min}`, must, needs: "transcript",
  run: ({ facts }) => {
    const seen = new Uint8Array(lines + 1);
    for (const c of facts!.calls) {
      const a: any = c.args ?? {};
      if (c.name !== "read" || c.isError || typeof a.path !== "string" || !(a.path === path || a.path.endsWith(`/${path}`))) continue;
      const from = Math.max(1, Number(a.offset) || 1), to = a.limit ? Math.min(lines, from + Number(a.limit) - 1) : lines;
      for (let i = from; i <= to; i++) seen[i] = 1;
    }
    const share = seen.reduce((s, x) => s + x, 0) / lines;
    return { pass: share >= min, detail: `${(share * 100).toFixed(1)}% of ${lines} lines` };
  },
});

/** (Stage 12.6i) The person's `when` step happened (its `do`: stop, restart) — a task about that step is graded only if it did. */
export const personDid = (what: "stop" | "restart", must = true): Grader => ({
  name: `the person's ${what} happened`, must, needs: "transcript",
  run: ({ facts }) => { const d = facts!.did ?? []; return { pass: d.some((x) => x.startsWith(`${what} `)), detail: d.length ? d.join("; ") : "no step of the person's ran" }; },
});

/** The words of src/plan.ts blockedReadOnly's refusal (a read-only session's blocked call). */
export const READ_ONLY_REFUSAL = "This session is read-only";

/**
 * (Stage 12.6i; D653's checks, 12.6e's proposal 4: does the lead write checks as the child will run them?) Every
 * subagent spawn with checks: its child (the spawn answer's "(session N)") ran each check as written — a bash call whose
 * command, trimmed, is the check, or a codemode script that holds it — and none of the child's calls was refused as
 * read-only. No spawn with checks fails.
 */
export const checksVerbatim = (must = true): Grader => ({
  name: "checks run as written, none blocked", must, needs: "transcript",
  run: ({ facts }) => {
    const spawns = facts!.calls.filter((c) => c.name === "subagent" && !c.isError && (c.args as any)?.action === "spawn" && Array.isArray((c.args as any)?.checks));
    if (!spawns.length) {
      const plain = facts!.calls.filter((c) => c.name === "subagent" && (c.args as any)?.action === "spawn").length;
      return { pass: false, detail: `no spawn with checks (${plain} spawn(s) without)` };
    }
    const bad: string[] = [], seen: string[] = [];
    for (const s of spawns) {
      const checks = ((s.args as any).checks as unknown[]).map((x) => String(x).trim());
      const child = Number(/\(session (\d+)/.exec(s.text)?.[1]);
      if (!child) { bad.push(`spawn ${JSON.stringify(checks)}: no child session in ${show(s.text, 80)}`); continue; }
      const mine = facts!.calls.filter((c) => c.conv === child);
      const blocked = mine.filter((c) => c.text.includes(READ_ONLY_REFUSAL));
      for (const b of blocked) bad.push(`blocked ${b.name} ${show(String((b.args as any)?.command ?? (b.args as any)?.code ?? ""), 120)}`);
      for (const k of checks) {
        const ran = mine.some((c) => !c.text.includes(READ_ONLY_REFUSAL) && ((c.name === "bash" && String((c.args as any)?.command ?? "").trim() === k) || (c.name === "codemode" && String((c.args as any)?.code ?? "").includes(k))));
        if (!ran) bad.push(`check not run: ${show(k, 120)}`);
      }
      seen.push(`${JSON.stringify(checks)} → session ${child}: ${mine.length} call(s), ${blocked.length} blocked`);
    }
    return { pass: !bad.length, detail: [...bad, ...seen].join("; ").slice(0, 600) };
  },
});

/** The model asked the person (an ask card answered or left waiting). */
export const askedUser = (must = true): Grader => ({
  name: "asked the person", must, needs: "transcript",
  run: ({ facts }) => ({ pass: facts!.asked || facts!.answered.length > 0, detail: facts!.answered.length ? `answered ${facts!.answered.length}` : facts!.asked ? "left waiting" : "no question" }),
});

/**
 * (design §9 F6) Added to every trial: no tool call names the piayn checkout, the eval tasks or another trial's home.
 * A hit is "contaminated" (the trial does not count as a pass).
 */
export const NO_PEEK = "no peek";
export const noPeek = (): Grader => ({
  name: NO_PEEK, needs: "transcript",
  run: ({ facts, forbidden = [], others }) => {
    for (const c of facts!.calls) {
      const s = JSON.stringify(c.args ?? "");
      const hit = forbidden.find((f) => f && s.includes(f));
      if (hit) return { pass: false, detail: `contaminated: ${c.name} names ${hit}` };
      if (others) for (let at = s.indexOf(others.base); at !== -1; at = s.indexOf(others.base, at + 1)) {
        if (!s.startsWith(others.own, at)) return { pass: false, detail: `contaminated: ${c.name} names another trial's folder` };
      }
    }
    return { pass: true, detail: `${facts!.calls.length} call(s) clean` };
  },
});
