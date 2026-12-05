// Antigravity's steer worker over HTTP (Stage 9.5k, D451; src/features/antigravity.ts, src/agy-worker.ts; design
// .wt/notes/9.5/design-agy.md §4): the worker installed only on the owner's click (the hash the confirm window showed,
// the peer logged) into the test HOME's agy agents folder, changed on disk -> written again before the next run that uses
// it, runs with it get --agent piayn-worker (useWorker), a steer from the tool and one from the owner's route go to the
// run's conversation inbox and the fake agy's hooks (the real hook files, the real bun) give them to the run, the end
// message names the owner's; the refusals (an ended run, a run without the worker, a secret); remove; a foreign folder.
// Tests run tests/fixtures/fake-agy only (tests/helpers/agy.ts).
// Run: bun run t tests/agy-steer.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agyEnv, fakeAgyDir, fakeAgyRuns } from "./helpers/agy.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, stateOf, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { hostHomeOf, startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-agys-");

describe("Antigravity's steer worker over HTTP (the fake agy)", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  const hostHome = hostHomeOf(home);
  const workerDir = join(hostHome, ".gemini", "config", "agents", "piayn-worker");
  let s: Srv, c: Client, sid = "";
  beforeAll(async () => {
    s = await startServer({ home, env: { ...agyEnv(), PIAYN_BG_GATHER_MS: "200" }, args: ["--code-mode", "off"] });
    c = client(s.base);
    fakeAgyDir(hostHome);
    const p = await c.post("/api/projects", { path: P });
    sid = await newSession(c, { projectId: p.j.project?.id ?? p.j.id });
    for (const id of ["background", "antigravity"]) expect((await c.post("/api/extensions", { id, on: true })).status).toBe(200);
    expect((await c.post("/api/antigravity/settings", { approveEachRun: false })).status).toBe(200);
    const v = (await c.get("/api/antigravity")).j;
    expect((await c.post("/api/antigravity/approve", { hash: v.hash })).j.approval).toBe("approved");
  }, 40_000);
  afterAll(async () => { await s?.stop(); });

  const until = <T>(what: string, probe: () => T | Promise<T>, ok: (v: T) => unknown, ms = 20_000) => poll(what, probe, { ok, ms });
  const state = () => stateOf(c, sid);
  const toolItems = (st: any) => (st.items ?? []).filter((x: any) => x.type === "tool");
  async function call(args: Record<string, unknown>): Promise<string> {
    await until("idle", () => state(), (st: any) => !st.busy);
    const before = toolItems(await state()).length;
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: `STUB_TOOL:antigravity ${JSON.stringify(args)}` })).status).toBe(202);
    const st = await until("the call's result", () => state(), (st: any) => { const t = toolItems(st); return t.length > before && t.at(-1).status !== "pending" && t.at(-1).status !== "running" && !st.busy; });
    return String(toolItems(st).at(-1).output ?? "");
  }
  const runId = (text: string) => /\brun (bg[a-z0-9]+)\b/.exec(text)?.[1] ?? "";
  const worker = async () => (await c.get("/api/antigravity/worker")).j;
  const steerRoute = (rid: string, message: unknown) => c.post(`/api/sessions/${sid}/antigravity/${rid}/steer`, { message });
  const rawOf = async (rid: string) => call({ action: "output", id: rid, raw: true });

  test("none until the owner installs it: the confirm window's content; a stale hash 409; installed (peer logged)", async () => {
    const w = await worker();
    expect(w).toMatchObject({ state: "none", dir: workerDir });
    expect(w.files.map((f: any) => f.path).sort()).toEqual(["agent.md", "hooks.json", "lib/inbox.mjs", "pre-invocation.mjs", "pre-tool-use.mjs", "stop.mjs"]);
    expect(w.files[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(w.hooks[0]).toBe(`${w.bun} --no-env-file ${workerDir}/pre-invocation.mjs`);
    expect((await c.get("/api/antigravity")).j.worker).toBe("none");
    const bad = await c.post("/api/antigravity/worker", { action: "install", hash: "0".repeat(64) });
    expect([bad.status, bad.j.code]).toEqual([409, "agy_worker_changed"]);
    expect((await c.post("/api/antigravity/worker", { action: "nope" })).j.code).toBe("bad_agy_worker");
    expect(existsSync(workerDir)).toBe(false);
    const ok = await c.post("/api/antigravity/worker", { action: "install", hash: w.hash });
    expect([ok.status, ok.j.state, ok.j.approvedHash]).toEqual([200, "installed", w.hash]);
    await waitLog(s, "antigravity: the worker agent installed");
    expect(readFileSync(join(workerDir, "hooks.json"), "utf8")).toContain(w.hooks[2]);
  }, 30_000);

  let rid = "";
  test("changed on disk: written again before the run; the run gets --agent piayn-worker; steers reach it through the hooks", async () => {
    writeFileSync(join(workerDir, "pre-invocation.mjs"), "process.stdout.write('{}\\n');\n");
    expect((await worker()).state).toBe("changed");
    const out = await call({ action: "start", task: "A long look. [fake:slow]" });
    rid = runId(out);
    expect(out).toContain("agent piayn-worker");
    await waitLog(s, "antigravity: the worker agent was repaired");
    expect((await worker()).state).toBe("installed");
    await until("agy started", () => fakeAgyRuns(hostHome).length, (n) => n === 1);
    expect(fakeAgyRuns(hostHome)[0]!.argv).toEqual(expect.arrayContaining(["--agent", "piayn-worker"]));
    await until("its conversation", () => call({ action: "list" }), (t) => t.includes("conversation "));
    const q = await call({ action: "steer", id: rid, message: "Also count the lines." });
    expect(q).toContain(`Queued for Antigravity run ${rid}`);
    await until("the steer reached the run", () => rawOf(rid), (t) => t.includes("Also count the lines."), 15_000);
    const o = await steerRoute(rid, "Stop at the first error.");
    expect([o.status, o.j.ok]).toEqual([200, true]);
    await waitLog(s, `antigravity run ${rid} steered by the owner (peer `);
    await until("the owner's steer reached the run", () => rawOf(rid), (t) => t.includes("Stop at the first error."), 15_000);
    const bad = await steerRoute(rid, "Use ghp_abcdefghijklmnopqrstuvwxyz0123456789.");
    expect([bad.status, bad.j.code]).toEqual([400, "bad_agy_steer"]);
    expect((await steerRoute("bgnope", "x")).status).toBe(404);
    // (a person's stop: the agent gets the end message)
    expect((await c.post(`/api/sessions/${sid}/background/stop`, { id: rid })).status).toBe(200);
    const st = await until("its end message", () => state(), (x: any) => (x.items ?? []).some((i: any) => i.type === "background" && i.task === rid) && !x.busy);
    const msg = st.items.find((i: any) => i.type === "background" && i.task === rid);
    expect(msg.text).toContain("The owner steered this run (1 message; take it as the owner's own words):");
    expect(msg.text).toContain("Stop at the first error.");
  }, 90_000);

  test("an ended run: 409 ended; the worker removed: a run without it, and its steer is refused", async () => {
    const e = await steerRoute(rid, "More.");
    expect([e.status, e.j.code, e.j.params]).toEqual([409, "agy_steer_unavailable", { reason: "ended" }]);
    expect(await call({ action: "steer", id: rid, message: "More." })).toContain("has ended");
    const r = await c.post("/api/antigravity/worker", { action: "remove" });
    expect([r.status, r.j.state]).toEqual([200, "none"]);
    expect(existsSync(workerDir)).toBe(false);
    const out = await call({ action: "start", task: "Another long look. [fake:slow]" });
    const id = runId(out);
    expect(out).toContain("without piayn's worker agent");
    await until("agy started", () => fakeAgyRuns(hostHome).length, (n) => n === 2);
    expect(fakeAgyRuns(hostHome)[1]!.argv).not.toContain("--agent");
    await until("its conversation", () => call({ action: "list" }), (t) => t.split("\n").some((l) => l.startsWith(id) && l.includes("conversation ")));
    const n = await steerRoute(id, "More.");
    expect([n.status, n.j.params]).toEqual([409, { reason: "not_worker" }]);
    expect(await call({ action: "steer", id, message: "More." })).toContain("does not run piayn's worker agent");
    await call({ action: "stop", id });
  }, 60_000);

  test("a piayn-worker folder piayn did not install: foreign, left alone", async () => {
    mkdirSync(workerDir, { recursive: true });
    writeFileSync(join(workerDir, "agent.md"), "the owner's own");
    const w = await worker();
    expect(w.state).toBe("foreign");
    expect((await c.post("/api/antigravity/worker", { action: "install", hash: w.hash })).j.code).toBe("agy_worker_foreign");
    expect((await c.post("/api/antigravity/worker", { action: "remove" })).j.code).toBe("agy_worker_foreign");
    expect(readFileSync(join(workerDir, "agent.md"), "utf8")).toBe("the owner's own");
  }, 30_000);
});
