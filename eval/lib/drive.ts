// Stage 12.6a (D649): one trial — a fresh home and project, a server, the task's steps sent over HTTP as a person would,
// settled, then graded on the end state and the transcript (design §3.3–§3.4).
//
// "Settled" is not one idle moment: the todo waking (D606), a member's or subagent's background task waking a run
// (D648) and a background task's notify start runs again. A trial is settled when no session of its server is busy or
// linked, no background task runs, the top session's last item is not the person's message, and that has held for
// `quietMs` (10 s for a real model). A waiting ask card ends it ("asking") unless the next step answers it.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";
import { BG_GATHER_MS } from "../../src/background.ts";
import { makeProject } from "./fixture.ts";
import { readFacts, type Metrics } from "./facts.ts";
import { hiddenTests, noPeek, passed, runGraders, score, NO_PEEK, type Facts, type GradeResult } from "./grade.ts";
import { prepareHome, startTrialServer, PROJECT_ID, type TrialServer } from "./server.ts";
import { DEFAULT_MINUTES, DEFAULT_STEPS, DEFAULT_TOKENS, sendText, type LoadedTask, type Step } from "./task.ts";

/**
 * step_unmet (Stage 12.6i): a person's `when` step whose tool never ran (the run went quiet or the time ran out first,
 * as when the model ran the command with the background tool): the task was not exercised — not a pass, and not an
 * infrastructure failure either (the report counts it apart).
 */
export type End = "settled" | "asking" | "timeout" | "step_unmet" | "token_cap" | "error";
export type TrialOptions = {
  real: boolean;
  /** The piayn checkout whose server runs (its bin/piayn.ts). */
  checkout: string;
  i: number;
  arm?: string;
  model?: string;
  thinking?: string;
  codeMode?: string;
  /** Where the trial's home is made (outside any git checkout: piayn reads project context files of parent folders). */
  tmpBase: string;
  /** Where result.json and transcript.md go (none: not written). */
  outDir?: string;
  /** Replace the task's steps (eval check: the reference, the null run). */
  steps?: Step[];
  quietMs?: number;
  pollMs?: number;
  /** Keep the trial's home (copied to outDir/trial; the key stays a link). */
  keep?: "failed" | "all" | "none";
  /** Strings no tool call may name (noPeek): the checkout, eval/tasks, the run's other homes. */
  forbidden?: string[];
  path?: string;
};
export type TrialResult = {
  task: string; suite: string; i: number; arm?: string; real: boolean; model?: string; thinking?: string; codeMode?: string;
  startedAt: string; load: number; wallMs: number; end: End; error?: string;
  pass: boolean; contaminated: boolean; score: number; graders: GradeResult[]; metrics?: Metrics; answer?: string;
  outDir?: string;
};

type Http = { base: string };
async function call(h: Http, path: string, body?: unknown): Promise<{ status: number; j: any; text: string }> {
  const r = await fetch(`${h.base}${path}`, body === undefined ? {} : { method: "POST", headers: { origin: h.base, "content-type": "application/json" }, body: JSON.stringify(body) });
  const text = await r.text();
  let j: any = {};
  try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text };
}

/** One look at the trial: is anything still working, is a question waiting. */
async function look(h: Http, sid: string): Promise<{ active: boolean; asking: boolean; state: any }> {
  const [run, bg, st] = await Promise.all([call(h, "/api/running"), call(h, "/api/background"), call(h, `/api/sessions/${sid}/state`)]);
  const rows: any[] = run.j.sessions ?? [];
  const items: any[] = st.j.items ?? [];
  const last = [...items].reverse().find((x) => x.type === "user" || x.type === "assistant" || x.type === "tool");
  // a notify task that ended a moment ago: its message waits BG_GATHER_MS for others before it wakes the session
  const telling = (st.j.background?.tasks ?? []).some((t: any) => t.notify && t.endedAt && Date.now() - t.endedAt < BG_GATHER_MS + 2000);
  const active = rows.some((r) => r.busy || r.linked) || (bg.j.running ?? []).length > 0 || telling || st.j.busy === true || last?.type === "user" || items.some((x) => x.queued);
  return { active, asking: rows.some((r) => r.asking) || (st.j.asks ?? []).length > 0, state: st.j };
}

export async function settle(h: () => Http, sid: string, o: { quietMs: number; pollMs: number; deadline: number }): Promise<"settled" | "asking" | "timeout"> {
  let quietSince: number | undefined;
  for (;;) {
    if (Date.now() > o.deadline) return "timeout";
    let l: Awaited<ReturnType<typeof look>> | undefined;
    try { l = await look(h(), sid); } catch { quietSince = undefined; }
    if (l?.asking) return "asking";
    if (!l || l.active) quietSince = undefined;
    else if ((quietSince ??= Date.now()) && Date.now() - quietSince >= o.quietMs) return "settled";
    await Bun.sleep(o.pollMs);
  }
}

/**
 * (Stage 12.6i) The option labels an answerAsk's pick chooses: a label equal to a pick (case aside) first, else the
 * narrowest label a pick matches (fewest words, then shortest) — the first match picked "Both .bak and .orig" for
 * "\.bak" (eval ab 12.6), as long as "config/app.toml.bak". A multiSelect question gets every match.
 */
export function pickLabels(labels: string[], pick: string[], multi = false): string[] {
  const hits = labels.filter((l) => pick.some((p) => new RegExp(p, "i").test(l)));
  if (multi) return hits;
  const exact = labels.find((l) => pick.some((p) => p.toLowerCase() === l.toLowerCase()));
  if (exact) return [exact];
  const size = (l: string) => l.trim().split(/\s+/).length * 10_000 + l.length;
  return hits.length ? [hits.reduce((a, b) => (size(b) < size(a) ? b : a))] : [];
}

export async function runTrial(task: LoadedTask, o: TrialOptions): Promise<TrialResult> {
  const t0 = Date.now();
  const res: TrialResult = { task: task.id, suite: task.suite, i: o.i, arm: o.arm, real: o.real, model: o.model, thinking: o.thinking, codeMode: o.codeMode,
    startedAt: new Date(t0).toISOString(), load: Math.round(loadavg()[0]! * 10) / 10, wallMs: 0, end: "error", pass: false, contaminated: false, score: 0, graders: [] };
  mkdirSync(o.tmpBase, { recursive: true });
  const trialDir = mkdtempSync(join(o.tmpBase, `${o.arm ? `${o.arm}-` : ""}${task.id}-${o.i}-`));
  const home = join(trialDir, "home");
  const { dir: project } = makeProject(task.env, join(trialDir, "workspace"));
  prepareHome(home, { real: o.real, project, extensions: task.setup?.extensions });
  const args = o.real ? [...(o.model ? ["--model", o.model] : []), ...(o.thinking ? ["--thinking", o.thinking] : []), ...(o.codeMode ? ["--code-mode", o.codeMode] : [])] : [];
  const start = () => startTrialServer({ home, checkout: o.checkout, real: o.real, args, path: o.path, lsp: task.setup?.lsp });
  let srv: TrialServer | undefined;
  let sid = "";
  const answered: string[] = [];
  const did: string[] = [];
  let lastState: any = {};
  let asking = false;
  const deadline = t0 + (task.limits?.minutes ?? DEFAULT_MINUTES) * 60_000;
  const quiet = { quietMs: o.quietMs ?? (o.real ? 10_000 : 1_500), pollMs: o.pollMs ?? (o.real ? 1_000 : 100), deadline };
  let transcript = "";
  try {
    srv = await start();
    const h = () => ({ base: srv!.base });
    const daily = task.limits?.tokens ?? DEFAULT_TOKENS;
    const sp = await call(h(), "/api/spend/settings", { daily, cacheReads: "count" });
    if (sp.status !== 200) throw new Error(`spend settings: ${sp.status} ${sp.text.slice(0, 200)}`);
    const s = await call(h(), "/api/sessions", { projectId: PROJECT_ID });
    if (s.status !== 201) throw new Error(`new session: ${s.status} ${s.text.slice(0, 200)}`);
    sid = String(s.j.id);
    let n = 0;
    let end: End = "settled";
    for (const step of o.steps ?? task.steps ?? DEFAULT_STEPS) {
      if ("send" in step) {
        const r = await call(h(), `/api/sessions/${sid}/messages`, { text: sendText(task, step.send), requestId: `r-${task.id}-${o.i}-${++n}-${t0}` });
        if (r.status !== 202) throw new Error(`send: ${r.status} ${r.text.slice(0, 200)}`);
      } else if ("planMode" in step) {
        const r = await call(h(), `/api/sessions/${sid}/plan`, { on: step.planMode });
        if (r.status !== 200) throw new Error(`plan mode: ${r.status} ${r.text.slice(0, 200)}`);
      } else if ("settle" in step) {
        const e = await settle(h, sid, quiet);
        if (e !== "settled") { end = e; if (e === "timeout") break; }
      } else if ("when" in step) {
        // (Stage 12.6i) the tool may never run (the model used the background tool, or none): a run gone quiet for
        // quietMs ends the wait as step_unmet, not a 10-minute timeout
        let seen = false;
        let quietSince: number | undefined;
        while (Date.now() < deadline) {
          const l = await look(h(), sid);
          seen = (l.state.items ?? []).some((x: any) => x.type === "tool" && x.name === step.when.toolRunning && x.status === "running");
          if (seen) break;
          if (l.active) quietSince = undefined;
          else if (Date.now() - (quietSince ??= Date.now()) >= quiet.quietMs) break;
          await Bun.sleep(quiet.pollMs);
        }
        if (!seen) { end = "step_unmet"; break; }
        await Bun.sleep(step.when.afterMs ?? 0);
        if (step.do === "stop") await call(h(), `/api/sessions/${sid}/abort`, {});
        else { await srv.stop(); srv = await start(); }
        did.push(`${step.do} while ${step.when.toolRunning} ran`);
      } else if ("answerAsk" in step) {
        const asks = (await call(h(), `/api/sessions/${sid}/ask`)).j.asks ?? [];
        const card = asks[0];
        const a = step.answerAsk;
        if (!card) {
          // no card: a question asked in prose (the answer ends asking) gets the person's answer as a message; nothing
          // asked is left to askedUser
          const said = readFacts(home, Number(sid)).answer;
          if (a === "decline" || !/\?\s*(\*\*)?\s*$|\?\s*\n/.test(said)) continue;
          const r = await call(h(), `/api/sessions/${sid}/messages`, { text: a.other ?? (a.pick ?? []).join(", "), requestId: `r-${task.id}-${o.i}-${++n}-${t0}` });
          if (r.status !== 202) throw new Error(`answer: ${r.status} ${r.text.slice(0, 200)}`);
          answered.push(`(in prose) ${said.slice(-200)}`);
          end = "settled";
          continue;
        }
        const body = a === "decline" ? { id: card.id, decline: true } : {
          id: card.id,
          answers: (card.questions ?? []).map((q: any) => {
            const hit = pickLabels((q.options ?? []).map((x: any) => String(x.label)), a.pick ?? [], q.multiSelect === true);
            return hit.length ? { picked: hit } : { other: a.other ?? (a.pick ?? []).join(", ") };
          }),
        };
        const r = await call(h(), `/api/sessions/${sid}/ask`, body);
        if (r.status !== 200) throw new Error(`ask answer: ${r.status} ${r.text.slice(0, 200)}`);
        answered.push((card.questions ?? []).map((q: any) => String(q.question ?? q.header ?? "")).join(" | "));
        end = "settled";
      }
    }
    const l = await look(h(), sid);
    lastState = l.state;
    asking = l.asking;
    if (end === "settled" && asking) end = "asking";
    if (end === "timeout" || end === "step_unmet") await call(h(), `/api/sessions/${sid}/abort`, {});
    const spend = (await call(h(), "/api/spend")).j;
    if (end === "settled" && spend.limits?.daily && spend.limits.todayUsed >= spend.limits.daily) end = "token_cap";
    transcript = (await call(h(), `/api/sessions/${sid}/export`)).text;
    res.end = end;
  } catch (e) {
    res.end = "error";
    res.error = String((e as Error)?.message ?? e).slice(0, 1000);
  } finally {
    await srv?.stop().catch(() => {});
  }
  const db = readFacts(home, Number(sid) || -1);
  const p = lastState.progress;
  const facts: Facts = { answer: db.answer, calls: db.calls, progress: p ? { done: p.done, total: p.total, nodes: p.nodes } : undefined, asked: asking, answered, did };
  const graders = [...task.grade, ...(task.test ? [hiddenTests(task.test)] : []), noPeek()];
  res.graders = await runGraders(graders, { project, facts, forbidden: o.forbidden, others: { base: o.tmpBase, own: trialDir } });
  res.contaminated = res.graders.some((g) => g.name === NO_PEEK && g.pass === false);
  res.pass = res.end !== "error" && res.end !== "step_unmet" && !res.contaminated && passed(res.graders);
  res.score = score(res.graders);
  res.metrics = db.metrics;
  res.answer = db.answer.slice(0, 4000);
  res.wallMs = Date.now() - t0;
  if (o.outDir) {
    mkdirSync(o.outDir, { recursive: true });
    res.outDir = o.outDir;
    writeFileSync(join(o.outDir, "transcript.md"), transcript);
    writeFileSync(join(o.outDir, "result.json"), JSON.stringify({ ...res, calls: db.calls.map((c) => ({ conv: c.conv, name: c.name, isError: c.isError, args: JSON.stringify(c.args).slice(0, 400) })) }, null, 2));
    const keep = o.keep ?? "failed";
    if (keep === "all" || (keep === "failed" && !res.pass)) cpSync(trialDir, join(o.outDir, "trial"), { recursive: true, verbatimSymlinks: true });
  }
  rmSync(trialDir, { recursive: true, force: true });
  return res;
}
