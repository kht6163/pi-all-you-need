// MCP and the boot order (Stage 3.7m; docs/mcp.md §16): a run the server stopped goes on in the next process only after
// the MCP routes attached the store, so its first model request already has the project's MCP tools (the agent's MCP
// tools sync every registered project at the attach, Stage 3.7j). Two real `piayn serve` processes on one home (NO_MCP:
// no host runtime, no network; the only MCP process is the fake stdio server the first one runs for [test], stopped
// before the restart), the stub answer held by a gate so the restart lands in its middle (Stage 11.9d; was a slow
// PIAYN_STUB_TPS and a time since the run began, which a slow runner passed before the request had streamed anything:
// nothing was cut off, the rerun came with no note). The order itself is
// pinned by the first test (the source); the second is a smoke test of the whole path — it passes with the old order too
// (the resumed run's first request comes after the attach's synchronous sync either way: the window is too narrow to
// observe), so it is no coverage of the order. Run:
//   bun test tests/mcp-boot.test.ts
import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import ts from "typescript";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, stubTools, waitReply } from "./helpers/http.ts";
import { gate, HOLD_HEAD } from "./helpers/gate.ts";
import { approveForTest, FAKE_MCP, MCP_TEST_BUN, waitFor } from "./helpers/mcp.ts";
import { seedTestProject, spawnServe, TEST_PROJECT, type Proc } from "./helpers/server.ts";
import { callSites, nodesIn } from "./helpers/ts-calls.ts";

cleanEnv();
const home = join(tmpHome("piayn-mcp-boot-"), "home");
const procs: Proc[] = [];
const stop = async (p: Proc) => { p.p.kill("SIGTERM"); await Promise.race([p.p.exited, Bun.sleep(10_000).then(() => { p.p.kill("SIGKILL"); return p.p.exited; })]); };
afterAll(async () => { for (const p of procs) if (p.p.exitCode === null) await stop(p); });

test("src/server.ts resumes the runs after registerMcpRoutes (the attach), with no await between", () => {
  // (Stage 11.7b, D585: the calls and awaits as the parser reads them)
  const calls = callSites("src/server.ts");
  const attach = calls.filter((c) => c.callee === "registerMcpRoutes"), resume = calls.filter((c) => c.callee === "agent.harness.resume");
  expect([attach.length, resume.length]).toEqual([1, 1]); // once
  const from = attach[0]!.node.getStart(), to = resume[0]!.node.getStart();
  expect(to).toBeGreaterThan(from);
  expect(nodesIn("src/server.ts", ts.isAwaitExpression).filter((a) => a.getStart() > from && a.getStart() < to).map((a) => a.getText().slice(0, 80))).toEqual([]);
});

test("a run resumed after a restart offers the project's MCP tools in its first request; the boot starts no MCP server", async () => {
  seedTestProject(home);
  const a = await spawnServe({ home });
  procs.push(a);
  expect(a.out()).toContain("piayn listening");
  const c = client(a.base);
  expect((await c.post("/api/extensions", { id: "mcp", on: true })).status).toBe(200);
  const made = await c.post("/api/mcp", { name: "boot", scope: "project", projectId: TEST_PROJECT, transport: "stdio", stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP, "--name", "boot"] } } });
  expect(made.status).toBe(201);
  const id = made.j.server.id;
  await approveForTest(a.base, id);
  expect((await c.post(`/api/mcp/${id}/enable`, { on: true })).status).toBe(200);
  expect((await c.post(`/api/mcp/${id}/test`, {})).j.ok).toBe(true); // the tool list cached (mcp/pkgs/<id>/tools.json)
  expect((await c.post(`/api/mcp/${id}/stop`, {})).status).toBe(200);
  const sid = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  // STUB_TOOLS_HOLD: the answer streams HOLD_HEAD, then waits for the gate; the server stops in its middle once its text
  // shows (the committed partial the restart turns into the cut-off answer; SIGTERM: the harness closes, the run resumes
  // next time), and the rerun passes the open gate at once with the STUB_TOOLS answer
  const g = gate(join(home, ".."), "boot");
  expect((await c.post(`/api/sessions/${sid}/messages`, { text: `STUB_TOOLS_HOLD:${g.flag}` })).status).toBe(202);
  await waitFor(async () => { const j = (await c.get(`/api/sessions/${sid}/state`)).j; return j.busy && j.items.some((x: any) => x.type === "assistant" && x.live && x.text); }, 15_000, "the answer streaming");
  await stop(a);
  g.open();

  const b = await spawnServe({ home });
  procs.push(b);
  expect(b.out()).toContain("piayn listening");
  const cb = client(b.base);
  const { text, state } = await waitReply(cb, sid, "codemode=", 20_000);
  expect(state.items.some((x: any) => x.type === "note" && x.code === "resumed")).toBe(true); // the restart's own answer, not the first one
  expect(text.startsWith(`${HOLD_HEAD} `)).toBe(true);
  expect(stubTools(text.slice(HOLD_HEAD.length)).names).toContain("mcp__boot__echo");
  // nothing started an MCP server: the extension came from the cached list
  const v = (await cb.get("/api/mcp")).j.servers.find((s: any) => s.id === id);
  expect([v.status.config, v.instances]).toEqual(["ok", []]);
  await stop(b);
}, 90_000);
