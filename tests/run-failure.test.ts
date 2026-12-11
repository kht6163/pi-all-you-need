// A run that ended without an answer (Stage 4.7l, D224; pi-durable 1.5 pi.live.runFailure): the transcript's line
// (summarize's "run-failure" item: why, the masked detail, whether Continue applies; only while idle, before the queue,
// not in the export), pi-durable's reports as log lines (task_interrupted with its task and count), the UI fragment's
// registrations; over HTTP: POST /continue (refused while nothing failed, the run going on without a message, a repeat
// by requestId), the list row's `failed` until the next run, and that row again after a restart.
// Run: bun test tests/run-failure.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTINUABLE, RUN_FAILURE_DETAIL, RUN_FAILURE_TEXT, reportLine, runFailureItem, summarize } from "../src/agent.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, stateOf, waitReply } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { FAULT_LINE, startServer, type Srv } from "./helpers/server.ts";
import { missingKeys, publicSource } from "./helpers/source.ts";

cleanEnv();
const tmp = tmpHome("piayn-runfail-");
const rf = (reason: string, detail?: string) => ({ runFailure: { taskId: 7, inputs: [3], reason, ...(detail !== undefined ? { detail } : {}) } });

describe("pure parts", () => {
  test("runFailureItem: why, the detail (not a model error's own, which its note says), Continue for a failure only", () => {
    expect(runFailureItem(rf("interrupted", "the request, 3 times"))).toEqual({ type: "run-failure", reason: "interrupted", detail: "the request, 3 times", continuable: true, text: RUN_FAILURE_TEXT.interrupted });
    expect(runFailureItem(rf("model_error", "500 boom"))).toEqual({ type: "run-failure", reason: "model_error", continuable: true, text: RUN_FAILURE_TEXT.model_error });
    expect(runFailureItem(rf("model_error", "A provider limit: the wait is over (retry delay done); sending the request again."))!.detail).toContain("A provider limit");
    expect(runFailureItem(rf("nothing_to_answer"))).toEqual({ type: "run-failure", reason: "nothing_to_answer", text: RUN_FAILURE_TEXT.nothing_to_answer });
    for (const r of ["aborted", "reset", "bogus"]) expect(runFailureItem(rf(r))).toBeUndefined();
    expect(runFailureItem({ ...rf("faulted"), run: { taskId: 8, inputs: [], turns: 0 } })).toBeUndefined();
    expect(runFailureItem({})).toBeUndefined();
    expect([...CONTINUABLE].sort()).toEqual(["faulted", "interrupted", "model_error", "no_model", "orphaned", "restart_limit", "turn_limit"]);
  });

  test("summarize: the line after the entries and before the queue, masked then cut; not in the export", () => {
    const secret = `sk-ant-api03-${"A".repeat(90)}`;
    const value = {
      entries: [{ id: 1, kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1000 }] }],
      docs: { "pi.live": rf("faulted", `${secret} ${"x".repeat(1000)}`), "pi.inbox": { items: [{ id: 9, mode: "followUp", content: "later" }] } },
    };
    const st = summarize(value);
    expect(st.items.map((i: any) => i.type)).toEqual(["user", "run-failure", "user"]);
    const line = st.items[1];
    expect(line.detail).not.toContain(secret);
    expect(line.detail).toContain("[REDACTED]");
    expect(line.detail.length).toBe(RUN_FAILURE_DETAIL);
    expect(st.busy).toBe(false);
    expect(summarize(value, { full: true }).items.some((i: any) => i.type === "run-failure")).toBe(false);
  });

  test("reportLine: the kind, the task and its session, the reason and the count, the error (masked)", () => {
    const task = { id: 12, kind: "pi.generation", conversationId: 4 };
    expect(reportLine({ kind: "task_interrupted", task, reason: "interrupted", restarts: 3, error: new Error("the host stopped") })).toBe("task_interrupted: session 4 pi.generation task 12 (interrupted, cut off 3 times): the host stopped");
    expect(reportLine({ kind: "task_interrupted", task, reason: "restart_limit", restarts: 1, error: undefined })).toBe("task_interrupted: session 4 pi.generation task 12 (restart_limit, cut off 1 time)");
    expect(reportLine({ kind: "listener_error", error: new Error("boom") })).toBe("listener_error: boom");
    expect(reportLine({ kind: "host_error", error: `key sk-ant-api03-${"B".repeat(90)}` })).toContain("[REDACTED]");
  });

  test("(Stage 11.6o) the lines that fail a test server's file (tests/helpers/server.ts FAULT_LINE): a piayn task's task_faulted, an unhandled rejection", () => {
    const at = "2026-12-11T00:00:00.000Z";
    const durable = (r: any) => `${at} pi-durable: ${reportLine(r)}`;
    const lines = [
      durable({ kind: "task_faulted", task: { id: 3, kind: "piayn.teams.send", conversationId: 4 }, error: new Error("boom") }),
      durable({ kind: "task_faulted", task: { id: 5, kind: "pi.generation", conversationId: 4 }, error: new Error("boom") }),
      durable({ kind: "task_interrupted", task: { id: 6, kind: "piayn.teams.send", conversationId: 4 }, reason: "interrupted", restarts: 1 }),
      `${at} unhandledRejection: Error: lost`,
      `${at} piayn listening on http://127.0.0.1:1`,
    ];
    expect(lines.join("\n").match(FAULT_LINE)).toEqual([lines[0], lines[3]]);
  });

  test("the UI: its item type, Continue's route, the limit wait's Stop, the error code", () => {
    // (Stage 8.6f) the line is React: web/features/transcript/more.tsx (tests/web-items.test.tsx)
    const frag = readFileSync(join(ROOT, "web", "features", "transcript", "more.tsx"), "utf8");
    expect(frag).toContain('return type === "working" ? WorkingView : type === "run-failure" ? RunFailureView');
    expect(frag).toContain('withCss("transcript", import("./RunFailure.tsx"))'); // (Stage 10.1c: its card, a lazy chunk)
    const card = readFileSync(join(ROOT, "web", "features", "transcript", "RunFailure.tsx"), "utf8");
    expect(card).toContain("api(url(\"continue\"), { method: \"POST\""); // (/api/sessions/<id>/<verb>, compact first for a context overflow)
    expect(frag + card).not.toContain("innerHTML");
    expect(missingKeys(["err.not_continuable"])).toEqual([]); // (Continue's refusal: requestErrorText reads it, Stage 5.8l)
    // (the limit wait's Stop: web/features/limits since Stage 8.6h, tests/web-cards.test.tsx)
    const lim = readFileSync(join(ROOT, "web", "features", "limits", "Line.tsx"), "utf8");
    expect(lim).toContain('className="btn btn-outline live-retry live-stop"');
    expect(lim).toContain("onClick={() => page.stop()}");
  });
});

describe("over HTTP", () => {
  let s: Srv, c: ReturnType<typeof client>, pid = "";
  const home = join(tmp, "home");
  const row = async (id: string) => (await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === id);
  const state = (id: string) => stateOf(c, id);
  const line = async (id: string) => (await state(id)).items.find((i: any) => i.type === "run-failure");
  const until = (f: () => Promise<unknown>, what: string, ms = 15_000) => poll(what, f, { ms, every: 25 });
  beforeAll(async () => {
    s = await startServer({ home, seedProject: true });
    c = client(s.base);
    pid = (await c.get("/api/projects")).j.projects[0].id;
  }, 40_000);
  afterAll(() => s?.stop());

  test("a failed run: its line and row; Continue refused before it, then the run goes on without a message; a repeat; a restart keeps the row", async () => {
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await c.post(`/api/sessions/${id}/continue`, {})).j.code).toBe("not_continuable");
    expect((await c.post(`/api/sessions/${id}/continue`, { requestId: 5 })).status).toBe(400);
    // a provider error until `until`: the run ends without an answer (model_error)
    const until0 = Date.now() + 2500;
    const fail = `STUB_LIMIT:${JSON.stringify({ until: until0, status: 400, text: "400 invalid_request_error: the stub refuses" })}`;
    expect((await c.post(`/api/sessions/${id}/messages`, { text: fail })).status).toBe(202);
    await until(async () => (await line(id))?.reason === "model_error", "the line");
    expect(await line(id)).toEqual({ type: "run-failure", reason: "model_error", continuable: true, text: RUN_FAILURE_TEXT.model_error });
    await until(async () => typeof (await row(id))?.failed === "string", "the row is failed");
    expect((await row(id)).failed).toContain("the stub refuses");
    // a restart: the row says it again (pi.live keeps runFailure)
    await s.stop();
    s = await startServer({ home });
    c = client(s.base);
    await until(async () => typeof (await row(id))?.failed === "string", "the row is failed after a restart");
    expect(await line(id)).toBeDefined();
    // Continue once the provider answers: the same context, no new message
    while (Date.now() < until0 + 100) await Bun.sleep(50);
    const users = (await state(id)).items.filter((i: any) => i.type === "user").length;
    const r = await c.post(`/api/sessions/${id}/continue`, { requestId: "continue:1" });
    expect(r.status).toBe(202);
    await waitReply(c, id, "stub reply: limit cleared");
    const st = await state(id);
    expect(st.items.filter((i: any) => i.type === "user").length).toBe(users);
    expect(st.items.some((i: any) => i.type === "run-failure")).toBe(false);
    await until(async () => (await row(id))?.failed === undefined, "the next run clears the row");
    // the same request again: its continue, not a refusal; a new one: nothing failed
    const again = await c.post(`/api/sessions/${id}/continue`, { requestId: "continue:1" });
    expect([again.status, again.j.id]).toEqual([202, r.j.id]);
    expect((await c.post(`/api/sessions/${id}/continue`, { requestId: "continue:2" })).j.code).toBe("not_continuable");
  }, 60_000);
});
