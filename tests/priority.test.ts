// The Priority view (Stage 4.1e, D193; src/features/priority.ts, lib.d/priority.js, app.d/priority.js): a run's failure
// read from its last answer, the groups and their order (an Ask card first, the open session held in its group), the
// tab's count, the hook's registrations; over HTTP: a failed run in the list row and the `sessions` event, cleared by
// the next run; an asking row's cards through GET /ask.
// Run: bun test tests/priority.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { FAILURE_TEXT, lastRunFailure } from "../src/features/priority.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, waitReply } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { appSource, hooks, loadLib, publicSource } from "./helpers/source.ts";

cleanEnv();
const tmp = tmpHome("piayn-priority-");

describe("pure parts", () => {
  test("lastRunFailure: the newest answer's error (masked, cut); not a stop, not a resent limit", () => {
    const a = (m: any) => ({ kind: "pi.assistant", model: [m] });
    expect(lastRunFailure([{ kind: "pi.tool-result" }, a({ stopReason: "error", errorMessage: "500 boom\nagain" }), a({ stopReason: "stop" })])).toBe("500 boom again");
    expect(lastRunFailure([a({ stopReason: "stop" }), a({ stopReason: "error", errorMessage: "x" })])).toBeUndefined();
    expect(lastRunFailure([a({ stopReason: "aborted" })])).toBeUndefined();
    expect(lastRunFailure([a({ stopReason: "error", errorMessage: "y".repeat(500) })])!.length).toBe(FAILURE_TEXT);
    expect(lastRunFailure([])).toBeUndefined();
  });
  test("groups: Needs you (ask, failed, agents), Ready to read, Working, Quiet; the open session held; the count", () => {
    const L = loadLib();
    const rows = [
      { id: "1", updatedAt: 10 }, { id: "2", busy: true, updatedAt: 9 }, { id: "3", endedAt: 50, updatedAt: 8 },
      { id: "4", failed: "boom", updatedAt: 7 }, { id: "5", busy: true, asking: true, updatedAt: 1 }, { id: "6", failedAgents: ["a"], updatedAt: 6 },
      { id: "7", endedAt: 60, updatedAt: 5 }, { id: "1", updatedAt: 10 },
    ];
    const g = L.priorityGroups(rows, { "7": 60 }, 0);
    expect(g.map((x: any) => [x.group, x.rows.map((r: any) => r.id)])).toEqual([["needs", ["5", "4", "6"]], ["ready", ["3"]], ["working", ["2"]], ["quiet", ["1", "7"]]]);
    // the open session, read now, stays in Ready to read; one that needs the person moves anyway
    expect(L.priorityGroups(rows, { "7": 60, "3": 50 }, 0, { "3": "ready" }).find((x: any) => x.group === "ready").rows.map((r: any) => r.id)).toEqual(["3"]);
    expect(L.priorityGroups(rows, {}, 0, { "4": "quiet" })[0].rows.map((r: any) => r.id)).toContain("4");
    expect(L.priorityCount(rows, {}, 0)).toBe(3);
    // (Stage 4.1f) a row marked unread by hand is Ready to read
    expect(L.priorityGroups(rows, { "7": 60 }, 0, {}, new Set(["1"])).find((x: any) => x.group === "ready").rows.map((r: any) => r.id)).toEqual(["3", "1"]);
    expect(L.priorityNeed(rows[4])).toBe("ask");
    expect(L.sideViewChoice("priority")).toBe("priority");
    const r: any = { id: "9" };
    L.applyActivity([r], { busy: [], ended: {}, failed: { "9": "why" }, failedAgents: { "9": ["kid"] } });
    expect(r).toEqual({ id: "9", failed: "why", failedAgents: ["kid"] });
    L.applyActivity([r], { busy: [], ended: {} });
    expect(r).toEqual({ id: "9" });
  });
  test("the view's registrations and the tab", () => {
    const app = appSource(), frag = publicSource("app.d/priority.js");
    const at = (hook: string, f: (fn: string) => boolean) => hooks(app, hook).find((h) => f(h.fn))?.order;
    expect(at("sessionView", (f) => f === "prioView")).toBe(17);
    expect(at("sessionRow", (f) => f.includes("s-failed"))).toBe(17);
    expect(at("relocalize", (f) => f === "prioSyncCount")).toBe(277);
    expect(at("sessionOpen", (f) => f.includes("prioHold"))).toBe(167);
    expect(frag).toContain('App.onSse("sessions", prioOnActivity, { stream: "both", order: 157 })');
    expect(publicSource("index.html")).toContain('data-side="priority"');
    expect(frag).not.toContain("innerHTML");
  });
});

describe("over HTTP", () => {
  let s: Srv, c: ReturnType<typeof client>, pid = "";
  const newSession = async () => String((await c.post("/api/sessions", { projectId: pid })).j.id);
  const row = async (id: string) => (await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === id);
  const until = async (f: () => Promise<boolean>, what: string, ms = 10_000) => {
    const end = Date.now() + ms;
    while (!(await f())) { if (Date.now() > end) throw new Error(what); await Bun.sleep(20); }
  };
  beforeAll(async () => {
    s = await startServer({ home: join(tmp, "home"), seedProject: true });
    c = client(s.base);
    pid = (await c.get("/api/projects")).j.projects[0].id;
  });
  afterAll(() => s?.stop());

  test("a failed run is in its list row and the sessions event until the next run; GET /ask lists an asking session's cards", async () => {
    const id = await newSession();
    const fail = `STUB_LIMIT:${JSON.stringify({ until: Date.now() + 3_600_000, status: 400, text: "400 invalid_request_error: the stub refuses" })}`;
    expect((await c.post(`/api/sessions/${id}/messages`, { text: fail })).status).toBe(202);
    await until(async () => typeof (await row(id))?.failed === "string", "the row is failed", 15_000);
    expect((await row(id)).failed).toContain("the stub refuses");
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "again" })).status).toBe(202);
    await waitReply(c, id, "stub reply: again");
    await until(async () => (await row(id))?.failed === undefined, "the next run clears it");
    expect((await c.get(`/api/sessions/${id}/ask`)).j).toEqual({ asks: [] });
    const q = { questions: [{ header: "Scope", question: "How far?", options: [{ label: "Small" }, { label: "Big" }] }] };
    expect((await c.post(`/api/sessions/${id}/messages`, { text: `STUB_TOOL:ask ${JSON.stringify(q)}` })).status).toBe(202);
    await until(async () => ((await c.get(`/api/sessions/${id}/ask`)).j.asks ?? []).length === 1, "the card");
    const [card] = (await c.get(`/api/sessions/${id}/ask`)).j.asks;
    expect(card.questions[0].header).toBe("Scope");
    expect((await row(id)).asking).toBe(true);
    expect((await c.post(`/api/sessions/${id}/ask`, { id: card.id, answers: [{ picked: ["Big"] }] })).status).toBe(200);
    await waitReply(c, id, "Scope: Big");
  }, 60_000);
});
