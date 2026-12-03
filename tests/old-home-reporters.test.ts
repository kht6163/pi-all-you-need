// An old home's waiting reporters (Stage 6.1l, wave 6.1 track R): tests/fixtures/old-home-reporters.tar.gz is a
// PIAYN_HOME that main 0e0a383 wrote while its reporters waited for a message in another session, each with its own wait
// (src/durable-wait.ts settleSubmission / followHeld, before D343's notify): scripts/old-home-reporters.ts makes it again
// and fixture.json in it names the sessions and the reporters' tasks with their phases. This checkout opens it: every
// such task goes on in the phase it was stored in (the durable names and phases stay, D266) and its answer comes back
// once: a subagent's two (its run's, after the call the stop cut, and the queued message's), a held one once a person
// sends it, a team member's, PiP's and a workflow node's.
//   bun test tests/old-home-reporters.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, pollState, stateOf, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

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

  test("each one's answer comes back once: a subagent's two, a team member's, PiP's, a workflow node's; a held one once sent", async () => {
    const sub = await until(ids().sub!, (st) => !st.busy && each(st, "subagent-report").length >= 2 && st, 30_000);
    const worker = each(sub, "subagent-report");
    expect(worker.map((r: any) => [r.name, r.status])).toEqual([["worker", "answered"], ["worker", "answered"]]);
    expect(worker.some((r: any) => r.text.includes("stub reply: queued for worker"))).toBe(true);
    const lead = await until(ids().team!, (st) => !st.busy && (st.items ?? []).filter((x: any) => x.type === "team-message" && x.note).length >= 2 && st, 30_000);
    const notes = (lead.items ?? []).filter((x: any) => x.type === "team-message" && x.note);
    expect(notes.map((x: any) => [x.from, x.note])).toEqual([["mate", "answer"], ["mate", "answer"]]);
    expect(String(notes[1].text)).toContain("queued for mate");
    const pip = await until(ids().pip!, (st) => !st.busy && each(st, "pip-report").length >= 1 && st, 30_000);
    expect(each(pip, "pip-report").map((r: any) => [r.sessionId, r.status, r.text.includes("queued from pip")])).toEqual([[ids().target, "answered", true]]);
    // (Stage 7.9c: the run's completed status can land before its report at the stub's speed 0; wait for both, count after the sleep below)
    const wfReports = (st: any) => each(st, "subagent-report").filter((r: any) => r.text.includes("[workflow wf1")).length;
    const wf = await until(ids().wf!, (st) => !st.busy && (st.workflows ?? []).find((r: any) => r.id === "wf1" && r.status === "completed") && wfReports(st) >= 1 && st, 30_000);
    expect(wfReports(wf)).toBe(1);
    // the held one: told before the stop that it waits; sent now, its answer comes once
    const held = await stateOf(c, ids().holder!);
    expect([held.busy, (held.held ?? []).map((h: any) => h.text)]).toEqual([false, ["held for holder"]]);
    expect((await c.post(`/api/sessions/${ids().holder}/held`, { action: "send" })).j).toEqual({ sent: 1 });
    // (before the stop: its run's message stopped by the person, the queued one held, "waits there")
    const parent = await until(ids().subHeld!, (st) => !st.busy && each(st, "subagent-report").length >= 3 && st, 30_000);
    const told = each(parent, "subagent-report");
    expect(told.map((r: any) => [r.name, r.status])).toEqual([["holder", "stopped"], ["holder", "stopped"], ["holder", "answered"]]);
    expect([told[1].text, told[2].text]).toEqual([expect.stringContaining("your message waits there, held"), expect.stringContaining("stub reply: held for holder")]);
    // nothing more comes, nothing could not run
    await Bun.sleep(500);
    for (const [id, type, n] of [[ids().sub, "subagent-report", 2], [ids().subHeld, "subagent-report", 3], [ids().pip, "pip-report", 1]] as const) expect([id, each(await stateOf(c, id!), type).length]).toEqual([id, n]);
    expect(wfReports(await stateOf(c, ids().wf!))).toBe(1);
    expect(s.log()).not.toMatch(/task_too_old|migration_failed|definition_missing|has no phase|faulted/);
  }, 90_000);
});
