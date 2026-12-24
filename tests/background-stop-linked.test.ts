// (Stage 10.9g, D540; after pi-pocket (MIT) 0.33 c7ed30fb #513 / #494) A lead's team stop and a parent's subagent stop
// stop the linked session's background tasks too, before its run is aborted: a notify task that ended later would send
// its message there and start a run the lead never asked for. End to end over HTTP with the stub model, one server,
// one local project, "teams" on:
// - a member starts a notify task (it waits for a flag file) and goes idle; the lead's stop: "1 background task
//   stopped", the task "stopped"; the flag made after it: no card, no new run in the member.
// - the same for a subagent's stop.
// - a person's Stop of a session (the Stop button) leaves its tasks running, as before.
// Run: bun run t tests/background-stop-linked.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, pollState, runTools, stateOf, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-bg-stop-");
const P = join(tmp, "proj");
mkdirSync(P, { recursive: true });
let srv: Srv, c: Client, pid = "";
beforeAll(async () => {
  srv = await startServer({ home: join(tmp, "home"), env: { PIAYN_SUBAGENT_GATHER_MS: "50", PIAYN_BG_GATHER_MS: "100" }, args: ["--code-mode", "off"] });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
  const p = await c.post("/api/projects", { path: P });
  pid = p.j.project?.id ?? p.j.id;
}, 40_000);
afterAll(async () => { await srv?.stop(); });

const sidOf = (t: any) => /\(session (\d+)/.exec(String(t.output))?.[1] ?? "";
/** A notify task that ends once `flag` exists in the project. */
const waiting = (flag: string) => `STUB_TOOL:background ${JSON.stringify({ action: "start", command: `until [ -e ${flag} ]; do sleep 0.05; done; echo done` })}`;
const tasks = async (id: string) => (await c.get(`/api/sessions/${id}/background`)).j.tasks as any[];
/** The linked session `id` after its first run: its one task running, the session idle. */
async function idleWithTask(id: string): Promise<{ turns: number; task: string }> {
  const st = await pollState(c, id, (s) => !s.busy && (s.items ?? []).some((x: any) => x.type === "tool" && x.status === "done") && s, { ms: 20_000 });
  const ts = await tasks(id);
  expect(ts.map((t) => t.status)).toEqual(["running"]);
  return { turns: st.items.filter((x: any) => x.type === "assistant").length, task: ts[0].id };
}
/** The stopped sessions whose flag is made: the last test checks them all after one wait (Stage 11.7s: one 1.2 s wait, not three). */
const quiet: { id: string; turns: number }[] = [];
let lastFlag = 0;
/** Makes `flag`; the last test sees the task stays stopped, and no card nor new turn comes to `id` (the gather is 100 ms). */
function stillQuiet(id: string, flag: string, turns: number) {
  writeFileSync(join(P, flag), "");
  lastFlag = Date.now();
  quiet.push({ id, turns });
}

describe("an agent's stop stops the linked session's background tasks (Stage 10.9g, D540)", () => {
  test("the lead's team stop: an idle member's notify task stopped first, nothing told, no run later", async () => {
    const lead = await newSession(c, { projectId: pid });
    const [t] = await runTools(c, lead, `STUB_TOOL:team ${JSON.stringify({ action: "start", name: "bg-w", message: "hello" })}`);
    expect(t.status).toBe("done");
    const m = sidOf(t);
    // (its first answer back at the lead; the stub runs a tool only from a typed message: the task is started there)
    await pollState(c, lead, (s) => !s.busy && (s.items ?? []).some((x: any) => x.type === "team-message" && x.from === "bg-w" && x.note) && s, { ms: 15_000 });
    await runTools(c, m, waiting("go-team"));
    const { turns, task } = await idleWithTask(m);
    const [s] = await runTools(c, lead, `STUB_TOOL:team ${JSON.stringify({ action: "stop", name: "bg-w" })}`);
    expect([s.status, s.output]).toEqual(["done", "bg-w was not at work; 1 background task stopped. No answer comes back for this stop; send to bg-w to give it more work."]);
    expect((await tasks(m)).map((x) => [x.id, x.status, x.by])).toEqual([[task, "stopped", undefined]]);
    stillQuiet(m, "go-team", turns);
    // nothing left: nothing to stop
    const [again] = await runTools(c, lead, `STUB_TOOL:team ${JSON.stringify({ action: "stop", name: "bg-w" })}`);
    expect(again.output).toBe("bg-w is not at work and has nothing queued: nothing to stop.");
    // (Stage 13.2d) a task of it ended and a send gate (its token limit) holds the message about it: dropped, and said so
    await runTools(c, m, `STUB_TOOL:background ${JSON.stringify({ action: "start", command: "until [ -e go-held ]; do sleep 0.05; done" })}`);
    expect((await tasks(m)).map((x) => x.status).sort()).toEqual(["running", "stopped"]);
    expect((await c.post(`/api/sessions/${m}/spend`, { limit: 1 })).status).toBe(200);
    writeFileSync(join(P, "go-held"), "");
    await pollState(c, m, async () => (await tasks(m)).every((x) => x.status !== "running"), { ms: 15_000 });
    const [held] = await runTools(c, lead, `STUB_TOOL:team ${JSON.stringify({ action: "stop", name: "bg-w" })}`);
    expect(held.output).toBe("bg-w was not at work; the end message of 1 background task had not reached its session yet and is dropped. No answer comes back for this stop; send to bg-w to give it more work.");
    expect((await c.post(`/api/sessions/${m}/spend`, { limit: null })).status).toBe(200);
    quiet[0]!.turns = (await stateOf(c, m)).items.filter((x: any) => x.type === "assistant").length;
    lastFlag = Date.now();
  }, 60_000);

  test("a parent's subagent stop: the child's notify task stopped first, nothing told, no run later", async () => {
    const parent = await newSession(c, { projectId: pid });
    const [t] = await runTools(c, parent, `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "bg-sa", message: waiting("go-sub") })}`);
    expect(t.status).toBe("done");
    const child = sidOf(t);
    const { turns, task } = await idleWithTask(child);
    await pollState(c, parent, (s) => !s.busy && s, { ms: 15_000 });
    const [s] = await runTools(c, parent, `STUB_TOOL:subagent ${JSON.stringify({ action: "stop", name: "bg-sa" })}`);
    expect([s.status, s.output]).toEqual(["done", "Stopped bg-sa. Its current work is aborted; 1 background task stopped; message it to give it more."]);
    expect((await tasks(child)).map((x) => [x.id, x.status])).toEqual([[task, "stopped"]]);
    stillQuiet(child, "go-sub", turns);
    // (Stage 13.3c) as the team stop: the message about an ended task that a send gate holds is dropped, and said so
    await runTools(c, child, `STUB_TOOL:background ${JSON.stringify({ action: "start", command: "until [ -e go-sub-held ]; do sleep 0.05; done" })}`);
    expect((await tasks(child)).map((x) => x.status).sort()).toEqual(["running", "stopped"]);
    expect((await c.post(`/api/sessions/${child}/spend`, { limit: 1 })).status).toBe(200);
    writeFileSync(join(P, "go-sub-held"), "");
    await pollState(c, child, async () => (await tasks(child)).every((x) => x.status !== "running"), { ms: 15_000 });
    const [held] = await runTools(c, parent, `STUB_TOOL:subagent ${JSON.stringify({ action: "stop", name: "bg-sa" })}`);
    expect([held.status, held.output]).toEqual(["done", "Stopped bg-sa. Its current work is aborted; the end message of 1 background task had not reached its session yet and is dropped; message it to give it more."]);
    expect((await c.post(`/api/sessions/${child}/spend`, { limit: null })).status).toBe(200);
    quiet[1]!.turns = (await stateOf(c, child)).items.filter((x: any) => x.type === "assistant").length;
    lastFlag = Date.now();
  }, 60_000);

  test("a workflow's cancel: the node at work has its notify task stopped too, nothing told, no run later in the node's session", async () => {
    const parent = await newSession(c, { projectId: pid });
    await runTools(c, parent, `STUB_TOOL:subagent ${JSON.stringify({ action: "workflow", workflow: { op: "guide" } })}`);
    const flag = join(P, "go-wf");
    const calls = [["background", { action: "start", command: `until [ -e ${flag} ]; do sleep 0.05; done; echo done` }], ["bash", { command: "sleep 20", timeout: 60 }]];
    const [t] = await runTools(c, parent, `STUB_TOOL:subagent ${JSON.stringify({ action: "workflow", workflow: { op: "start", nodes: [{ id: "a", brief: `STUB_CALLS:${JSON.stringify(calls)}`, writes: ["scratch/**"] }] } })}`);
    expect(t.status).toBe("done");
    const node = await pollState(c, parent, (s) => (s.subagents ?? []).find((x: any) => x.name === "wf1-a")?.id, { ms: 15_000 });
    const task = await pollState(c, node, async () => { const ts = await tasks(node); return ts.length === 1 && ts[0].status === "running" && ts[0].id; }, { ms: 15_000 });
    await pollState(c, node, (s) => s.busy, { ms: 15_000 });
    const r = await c.post(`/api/sessions/${parent}/workflows/wf1/cancel`, {});
    expect(r.status).toBe(200);
    expect((await tasks(node)).map((x) => [x.id, x.status, x.by])).toEqual([[task, "stopped", undefined]]);
    const turns = (await pollState(c, node, (s) => !s.busy && s, { ms: 15_000 })).items.filter((x: any) => x.type === "assistant").length;
    stillQuiet(node, "go-wf", turns);
  }, 60_000);

  test("a person's Stop leaves the session's tasks running (the person sees them in the panel)", async () => {
    const id = await newSession(c, { projectId: pid });
    await runTools(c, id, waiting("go-person"));
    const { task } = await idleWithTask(id);
    expect((await c.post(`/api/sessions/${id}/abort`, {})).status).toBeLessThan(300);
    await Bun.sleep(300);
    expect((await tasks(id)).map((x) => [x.id, x.status])).toEqual([[task, "running"]]);
    writeFileSync(join(P, "go-person"), "");
    await pollState(c, id, (s) => (s.items ?? []).some((x: any) => x.type === "background" && x.task === task) && s, { ms: 15_000 });
  }, 60_000);

  test("no run later: 1.2 s after the flags of the three stops, no card nor new turn in any of them", async () => {
    expect(quiet.length).toBe(3);
    await Bun.sleep(Math.max(0, lastFlag + 1200 - Date.now()));
    for (const { id, turns } of quiet) {
      const st = await stateOf(c, id);
      expect([id, st.busy, (st.items ?? []).some((x: any) => x.type === "background"), st.items.filter((x: any) => x.type === "assistant").length]).toEqual([id, false, false, turns]);
    }
  }, 20_000);
});
