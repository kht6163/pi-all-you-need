// A subagent spawn's writes (Stage 5.6j, D293; review G10): the paths or globs from the parent's folder a child may
// write or edit, a workflow node's soft guard for one subagent (src/workflows.ts blockedWrite, agent.ts tool guard
// "writes" order 43). Over HTTP with the stub model:
// - spawn with writes: the answer names them and that bash is not checked; the child's write outside is refused with its
//   own words, inside it passes; a bash command is not checked; list names them.
// - refusals (nothing made): empty, a glob outside the folder, more than MAX_NODE_WRITES, with read-only.
// - plan mode: the spawn is read-only, its writes dropped (the answer says so).
// - a restart: the child's meta keeps them, so the guard does.
// Run: bun test tests/subagents-writes.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { blockedWrite } from "../src/workflows.ts";
import { MAX_NODE_WRITES } from "../src/workflow-graph.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, newSession, pollState, send, stateOf, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-sa-writes-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const ENV = { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_STUB_TPS: "4000" };
const home = join(tmp, "home");
const ws = join(home, "workspace");
let srv: Srv, c: Client;
beforeAll(async () => {
  srv = await startServer({ home, seedProject: true, env: ENV });
  c = client(srv.base);
}, 30_000);
afterAll(async () => { await srv?.stop(); });

const state = (id: string) => stateOf(c, id);
const until = <T>(id: string, pick: (st: any) => T, ms = 15_000) => pollState(c, id, pick, { ms });
const tools = (st: any) => (st.items ?? []).filter((x: any) => x.type === "tool");
/** Sends `text` to `id` and returns its newest tool card once the session is idle again. */
async function runTool(id: string, text: string) {
  const before = tools(await state(id)).length;
  await send(c, id, text);
  return until(id, (st) => { const t = tools(st); return !st.busy && t.length > before && t[t.length - 1].status !== "pending" && t[t.length - 1].status !== "running" ? t[t.length - 1] : undefined; });
}
const call = (parent: string, args: unknown) => runTool(parent, `STUB_TOOL:subagent ${JSON.stringify(args)}`);
const spawned = (t: any) => /\(session (\d+)\)/.exec(String(t.output))![1];
const writeCall = (path: string, content: string) => `STUB_TOOL:write ${JSON.stringify({ path, content })}`;
/** What the guard says to subagent `name` with these writes about `path` (its own function: the words are pinned in unit-workflow). */
const refusal = (name: string, globs: string[], path: string) => blockedWrite("write", { path }, { parent: { name }, writes: { globs } })!;
let child = "";

describe("a subagent spawned with writes", () => {
  test("the answer names them; the child's write outside is refused with its words, inside it passes; bash is not checked; list names them", async () => {
    const parent = await newSession(c);
    const globs = ["notes/**", "README.md"];
    const t = await call(parent, { action: "spawn", name: "docs", message: writeCall(`elsewhere-${TAG}.txt`, "no"), writes: ["notes/**", "./README.md", "notes/**"] });
    expect([t.status, String(t.output)]).toEqual(["done", expect.stringContaining(", writes notes/**, README.md (its write and edit elsewhere are refused; bash is not checked).")]);
    child = spawned(t);
    // its first work: a write outside, refused (nothing written)
    const out = await until(child, (st) => { const x = tools(st)[0]; return !st.busy && x && x.status !== "pending" && x.status !== "running" && x; });
    expect([out.name, out.status, String(out.output)]).toEqual(["write", "error", expect.stringContaining(`Tool call blocked: ${refusal("docs", globs, `elsewhere-${TAG}.txt`)}`)]);
    expect(existsSync(join(ws, `elsewhere-${TAG}.txt`))).toBe(false);
    await waitLog(srv, `tool call blocked: write in session ${child}: writes`);
    // inside: written; an absolute path inside its folder too
    expect((await runTool(child, writeCall("notes/in.md", "yes"))).status).toBe("done");
    expect(readFileSync(join(ws, "notes/in.md"), "utf8")).toBe("yes");
    expect((await runTool(child, writeCall(join(ws, "README.md"), "readme"))).status).toBe("done");
    // bash is not checked (a soft guard)
    expect((await runTool(child, `STUB_BASH:echo x > bash-${TAG}.txt`)).status).toBe("done");
    expect(existsSync(join(ws, `bash-${TAG}.txt`))).toBe(true);
    // list: its line names them
    const l = await call(parent, { action: "list", name: "docs" });
    expect(String(l.output)).toStartWith(`docs (session ${child}, writes notes/**, README.md):`);
    // its state's own parent link and meta stay as a subagent's
    expect((await state(child)).items.some((x: any) => x.type === "tool" && x.name === "write" && x.status === "error")).toBe(true);
  }, 60_000);

  test("refused, nothing made: empty, outside the folder, more than the most, with read-only", async () => {
    const parent = await newSession(c);
    const many = Array.from({ length: MAX_NODE_WRITES + 1 }, (_, i) => `f${i}.txt`);
    // (a single string is the schema's list of one: the tool's arguments are read against it)
    const cases: [unknown, Record<string, unknown>, string][] = [
      [[], {}, "writes is a list of the paths or globs it may change, from your folder (for work that changes nothing: toolset read-only)."],
      [["/etc/passwd"], {}, 'writes: "/etc/passwd" is not a path or glob inside your folder (* ? **; no /, ~, .., {}, [], !, or .piayn/).'],
      [["notes/../../x"], {}, 'writes: "notes/../../x" is not a path or glob inside your folder (* ? **; no /, ~, .., {}, [], !, or .piayn/).'],
      [[".piayn/x"], {}, 'writes: ".piayn/x" is not a path or glob inside your folder (* ? **; no /, ~, .., {}, [], !, or .piayn/).'],
      [many, {}, `writes names ${MAX_NODE_WRITES + 1} paths or globs; at most ${MAX_NODE_WRITES}.`],
      [["notes/**"], { toolset: "read-only" }, "A read-only subagent writes nothing: leave writes out."],
    ];
    for (const [writes, more, why] of cases) {
      const t = await call(parent, { action: "spawn", name: "nope", message: "hi", writes, ...more });
      expect([JSON.stringify(writes).slice(0, 40), t.status, String(t.output)]).toEqual([JSON.stringify(writes).slice(0, 40), "error", expect.stringContaining(why)]);
    }
    expect((await state(parent)).subagents ?? []).toEqual([]);
  }, 60_000);

  test("plan mode: the spawn is read-only and its writes dropped; the answer says so, list has none", async () => {
    const parent = await newSession(c);
    expect((await c.post(`/api/sessions/${parent}/plan`, { on: true })).status).toBe(200);
    try {
      const t = await call(parent, { action: "spawn", name: "looker", message: "hi", writes: ["notes/**"] });
      expect([t.status, String(t.output)]).toEqual(["done", expect.stringContaining(", read-only (plan mode is on; its writes dropped).")]);
      expect(String(t.output)).not.toContain("writes notes/**");
      const l = await call(parent, { action: "list", name: "looker" });
      expect(String(l.output)).toStartWith(`looker (session ${spawned(t)}, read-only):`);
    } finally {
      expect((await c.post(`/api/sessions/${parent}/plan`, { on: false })).status).toBe(200);
    }
  }, 60_000);

  test("a restart: the child's meta keeps its writes, so the guard does", async () => {
    expect(child).not.toBe("");
    await srv.stop();
    srv = await startServer({ home, env: ENV });
    c = client(srv.base);
    const t = await runTool(child, writeCall(`after-${TAG}.txt`, "no"));
    expect([t.status, String(t.output)]).toEqual(["error", expect.stringContaining(`Tool call blocked: ${refusal("docs", ["notes/**", "README.md"], `after-${TAG}.txt`)}`)]);
    expect(existsSync(join(ws, `after-${TAG}.txt`))).toBe(false);
    expect((await runTool(child, writeCall("notes/after.md", "ok"))).status).toBe("done");
  }, 60_000);
});
