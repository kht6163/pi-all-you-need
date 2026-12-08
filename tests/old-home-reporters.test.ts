// An old home's waiting reporters (Stage 6.1l, wave 6.1 track R): tests/fixtures/old-home-reporters.tar.gz is a
// PIAYN_HOME that main 0e0a383 wrote while its reporters waited for a message in another session, each with its own wait
// (before D343's notify): scripts/old-home-reporters.ts makes it again and fixture.json in it names the sessions and the
// reporters' tasks with their phases. (Stage 10.4f, D494) Those waits are gone: such a task keeps its name, version and
// phase (none faults, none is missing), and its phase reads its message once without waiting. Read before the target
// answered: it reports "failed" with a line that says piayn was updated while it waited, once, and the answer that
// comes later is not reported; the start's log counts them.
//   bun test tests/old-home-reporters.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, pollState, stateOf, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { oldPhases, oldPhasesLine, settledOnce, UPDATED } from "../src/durable-wait.ts";

cleanEnv();
const tmp = tmpHome("piayn-old-reporters-");
const home = join(tmp, "home");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });

let s: Srv, c: Client, fx: any;
const ids = () => fx.sessions as Record<string, string>;
beforeAll(async () => {
  mkdirSync(home, { recursive: true });
  const tar = Bun.spawnSync(["tar", "-xzf", join(ROOT, "tests/fixtures/old-home-reporters.tar.gz"), "-C", home]);
  expect(tar.exitCode).toBe(0);
  fx = JSON.parse(readFileSync(join(home, "fixture.json"), "utf8"));
  // the project is this home's workspace (the archive's was a temporary folder of the machine that made it)
  const pf = join(home, "data", "projects.json");
  const projects = JSON.parse(readFileSync(pf, "utf8"));
  projects.projects[0].path = realpathSync(join(home, "workspace"));
  writeFileSync(pf, JSON.stringify(projects), { mode: 0o600 });
  // (Stage 10.6ay, wave 10.6 SW W5) the stub at the tests' speed (was PIAYN_STUB_TPS 20, about 6 s of streamed answers
  // nothing here watches): each target's run was in a tool call when the old server stopped, so its queued message is
  // answered only after the resumed run's own turn, and the reporters' one read comes first at the start (the server's
  // log: every "failed" report within 60 ms of listening, the answers after); the test sees that order itself (each
  // report "failed", once)
  s = await startServer({ home, env: { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_STALL_LOOK_MS: "3600000", PIAYN_PIP_GATHER_MS: "60" } });
  c = client(s.base);
}, 40_000);
afterAll(async () => { await s?.stop(); });

const until = <T>(id: string, pick: (st: any) => T, ms = 20_000) => pollState(c, id, pick, { ms });
/** Each report of a kind's batches in `st`, with the batch's text. */
const each = (st: any, type: string) => (st.items ?? []).filter((x: any) => x.type === type).flatMap((r: any) => (r.reports ?? []).map((x: any) => ({ ...x, text: String(r.text) })));

describe("reporters that waited when an old home's server stopped", () => {
  test("the fixture holds them in their old phases (main 0e0a383, before D343)", () => {
    expect(fx.commit).toBe("0e0a383");
    expect(fx.reporters).toEqual({
      "piayn.subagent-reporter": ["deliver", "deliver", "follow"],
      "piayn.team-reporter": ["wait"],
      "piayn.pip-follow": ["wait"],
      "piayn.workflow-node": ["deliver"],
    });
  });

  test("each one reads its message once at the start (D494): not answered yet, so it reports it failed (\"piayn was updated\"), once; the later answers are not reported", async () => {
    await waitLog(s, "old reporter phases at the start (each read once, D494): piayn.subagent-reporter deliver 2, follow 1; piayn.team-reporter wait 1; piayn.pip-follow wait 1; piayn.workflow-node deliver 1", 20_000);
    const sub = await until(ids().sub!, (st) => !st.busy && each(st, "subagent-report").length >= 2 && st, 30_000);
    const worker = each(sub, "subagent-report");
    expect(worker.map((r: any) => [r.name, r.status, r.text.includes(UPDATED)])).toEqual([["worker", "failed", true], ["worker", "failed", true]]);
    const lead = await until(ids().team!, (st) => !st.busy && (st.items ?? []).filter((x: any) => x.type === "team-message" && x.note).length >= 2 && st, 30_000);
    const notes = (lead.items ?? []).filter((x: any) => x.type === "team-message" && x.note);
    expect(notes.map((x: any) => [x.from, x.note])).toEqual([["mate", "answer"], ["mate", "failed"]]);
    expect(String(notes[1].text)).toContain(UPDATED);
    const pip = await until(ids().pip!, (st) => !st.busy && each(st, "pip-report").length >= 1 && st, 30_000);
    expect(each(pip, "pip-report").map((r: any) => [r.sessionId, r.status, r.text.includes(UPDATED)])).toEqual([[ids().target, "failed", true]]);
    const wfReports = (st: any) => each(st, "subagent-report").filter((r: any) => r.text.includes("[workflow wf1"));
    const wf = await until(ids().wf!, (st) => !st.busy && (st.workflows ?? []).find((r: any) => r.id === "wf1" && r.status !== "running") && wfReports(st).length >= 1 && st, 30_000);
    expect(wfReports(wf).map((r: any) => r.text.includes(UPDATED))).toEqual([true]);
    // the held one: its follow read it once too (still held: failed); sent now, its answer is not reported
    const parent = await until(ids().subHeld!, (st) => !st.busy && each(st, "subagent-report").length >= 3 && st, 30_000);
    const told = each(parent, "subagent-report");
    expect(told.map((r: any) => [r.name, r.status])).toEqual([["holder", "stopped"], ["holder", "stopped"], ["holder", "failed"]]);
    expect([told[1].text, told[2].text]).toEqual([expect.stringContaining("your message waits there, held"), expect.stringContaining(UPDATED)]);
    const held = await stateOf(c, ids().holder!);
    expect([held.busy, (held.held ?? []).map((h: any) => h.text)]).toEqual([false, ["held for holder"]]);
    expect((await c.post(`/api/sessions/${ids().holder}/held`, { action: "send" })).j).toEqual({ sent: 1 });
    // every target answers its message in the end; nothing more is reported, no old phase is left, nothing faulted
    for (const id of [ids().worker, ids().mate, ids().target, ids().node, ids().holder]) await until(id!, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued) && st, 30_000);
    expect(JSON.stringify((await stateOf(c, ids().worker!)).items)).toContain("queued for worker");
    await Bun.sleep(500);
    for (const [id, type, n] of [[ids().sub, "subagent-report", 2], [ids().subHeld, "subagent-report", 3], [ids().pip, "pip-report", 1]] as const) expect([id, each(await stateOf(c, id!), type).length]).toEqual([id, n]);
    expect(wfReports(await stateOf(c, ids().wf!)).length).toBe(1);
    expect((await stateOf(c, ids().team!)).items.filter((x: any) => x.type === "team-message" && x.note).length).toBe(2);
    expect((await c.get("/api/debug/tasks")).j.oldPhases).toEqual({});
    expect(s.log()).not.toMatch(/task_too_old|migration_failed|definition_missing|has no phase|faulted/);
  }, 90_000);
});

describe("(10.4f, D494) an old phase's one read", () => {
  test("oldPhases counts the live tasks in a phase from before 6.1m–6.1q (a told team report with `follow` too; PiP's follow of a session's work is not one)", () => {
    const t = (kind: string, checkpoint: any, input: any = {}, status = "running") => ({ record: { kind, input, state: { status, checkpoint } } });
    const old = oldPhases([
      t("piayn.subagent-reporter", { phase: "deliver" }), t("piayn.subagent-reporter", { phase: "settle", key: "k" }), t("piayn.subagent-reporter", { phase: "follow", key: "1", request: "r" }),
      t("piayn.team-reporter", { phase: "send", report: { follow: { key: "1", request: "r" } } }), t("piayn.team-reporter", { phase: "send", report: {} }), t("piayn.team-reporter", { phase: "wait" }),
      t("piayn.pip-follow", { phase: "wait" }, { key: "k" }), t("piayn.pip-follow", { phase: "wait" }, { key: "k", submissionId: "5" }),
      t("piayn.workflow-node", { phase: "deliver" }, {}, "terminal"), t("piayn.workflow-node", { phase: "follow" }), t("piayn.schedule", { phase: "wait" }),
    ]);
    expect(old).toEqual({ "piayn.subagent-reporter": { deliver: 1, follow: 1 }, "piayn.team-reporter": { send: 1, wait: 1 }, "piayn.pip-follow": { wait: 1 }, "piayn.workflow-node": { follow: 1 } });
    expect(oldPhasesLine({})).toBeUndefined();
  });

  test("settledOnce: that session's settled record only; queued, placed, held, moved, another session's or none: undefined", async () => {
    const recs: Record<number, any> = {
      1: { id: 1, conversationId: 7, status: "done", entry: 3, answer: 4 },
      2: { id: 2, conversationId: 7, status: "queued" },
      3: { id: 3, conversationId: 7, status: "placed", entry: 5 },
      4: { id: 4, conversationId: 7, status: "unanswered", reason: "aborted", detail: { held: "h1" } },
      5: { id: 5, conversationId: 7, status: "unanswered", reason: "aborted", detail: { moved: "m1", by: 9 } },
      6: { id: 6, conversationId: 8, status: "done", entry: 3, answer: 4 },
      7: { id: 7, conversationId: 7, status: "unanswered", reason: "aborted" }, // (held before 6.1o: its item in the held list)
      10: { id: 10, conversationId: 7, status: "unanswered", reason: "error", detail: "boom" },
    };
    const byRequest: Record<string, number> = { a: 1, q: 2, other: 6, e: 10 };
    const harness = {
      conversation: async (id: number) => ({ id, commit: (f: any) => f({ submissionByRequest: async (cid: number, r: string) => (cid === 7 && byRequest[r] !== undefined && recs[byRequest[r]!].conversationId === 7 ? recs[byRequest[r]!] : undefined) }) }),
      submission: async (id: number) => (recs[id] ? { id, status: async () => recs[id] } : undefined),
      snapshot: async () => ({ items: [{ key: "7" }] }),
    };
    const once = (ref: any) => settledOnce(harness, {}, 7, ref, {});
    expect(await once({ requestId: "a" })).toEqual({ settled: recs[1], withdrawn: false, id: 1 });
    expect(await once({ requestId: "e" })).toEqual({ settled: recs[10], withdrawn: false, id: 10 });
    for (const ref of [{ requestId: "q" }, { requestId: "other" }, { requestId: "none" }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }, { id: 7 }, { id: 99 }]) expect([ref, await once(ref)]).toEqual([ref, undefined]);
    // (a read that throws: undefined, the report says UPDATED; while the harness closes it throws, the phase runs again)
    const broken = { ...harness, submission: async () => { throw new Error("gone"); } };
    expect(await settledOnce(broken, {}, 7, { id: 1 }, {})).toBeUndefined();
    const ac = new AbortController(); ac.abort(new Error("closing"));
    await expect(settledOnce(broken, { signal: ac.signal }, 7, { id: 1 }, {})).rejects.toThrow("gone");
    expect(UPDATED).toBe("piayn was updated while it waited; read its session");
  });
});
