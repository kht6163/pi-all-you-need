// The Priority view (Stage 4.1e, D193; src/features/priority.ts, lib.d/priority.js, app.d/priority.js): a run's failure
// read from its last answer, the groups and their order (an Ask card first, the open session held in its group), the
// tab's count, the hook's registrations; over HTTP: a failed run in the list row and the `sessions` event, cleared by
// the next run; an asking row's cards through GET /ask. (Stage 4.3b, D204) a session whose linked sessions work, at any
// depth: linkedBusy in its row and the event, the Working group, its row's mark (rowMark) in every view; (Stage 4.6e,
// D216) the tab title's and the favicon's counts (activityCounts: working, and unread too when its answer is unread).
// Run: bun test tests/priority.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { SessionActivity } from "../src/activity.ts";
import { FAILURE_TEXT, lastRunFailure, linkedAtWork, linkParent } from "../src/features/priority.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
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
  test("(4.3b) linked sessions at work: every ancestor of a working session; the row's group and mark", () => {
    const up: Record<string, string> = { "3": "2", "2": "1", "5": "4", "8": "9", "9": "8" };
    expect([...linkedAtWork(["3", "6", "8"], (id) => up[id])].sort()).toEqual(["1", "2", "8", "9"]); // (a cycle ends)
    expect(linkedAtWork([], (id) => up[id]).size).toBe(0);
    expect([linkParent({ kind: "team", sessionId: "07", name: "a" }), linkParent({ sessionId: "4", ended: 1 }), linkParent({ sessionId: "x" }), linkParent(undefined)]).toEqual(["7", "", "", ""]);
    const a = new SessionActivity(() => 1000), got: any[] = [];
    a.onChange((e) => got.push(e));
    a.setLinkedBusy(["1"]);
    expect(a.field("1")).toEqual({ linkedBusy: true });
    expect(a.snapshot().linkedBusy).toEqual(["1"]);
    a.setLinkedBusy([]);
    expect(a.field("1")).toEqual({});
    expect(a.snapshot().linkedBusy).toBeUndefined();
    const L = loadLib();
    const rows: any[] = [{ id: "1", updatedAt: 3 }, { id: "2", endedAt: 50, updatedAt: 2 }, { id: "3", busy: true, updatedAt: 1 }];
    expect(L.applyActivity(rows, { busy: ["3"], ended: {}, linkedBusy: ["1", "2", "3"] }).changed).toBe(true);
    expect(rows.map((r) => r.linkedBusy)).toEqual([true, true, true]);
    // Working (an unread one stays Ready to read, as pi-pocket); the mark says its linked sessions work, over "unread"
    expect(L.priorityGroups(rows, {}, 0).map((x: any) => [x.group, x.rows.map((r: any) => r.id)])).toEqual([["ready", ["2"]], ["working", ["1", "3"]]]);
    expect(rows.map((r) => [L.rowMark(r, {}, 0), L.rowStatus(r, {}, 0)])).toEqual([["linked", ""], ["linked", "unread"], ["busy", "busy"]]);
    expect(L.rowMark({ id: "4", asking: true, linkedBusy: true }, {}, 0)).toBe("asking");
    // (Stage 4.6e, D216) the counts as the mark and the groups: every one works ("●", the busy favicon), the unread one
    // is unread too ("(1)", the unread dot wins); one that asks is asking only; the menu's read / unread stays rowStatus's
    const n = L.activityCounts(rows, {}, 0);
    expect(n).toEqual({ working: 3, unread: 1, asking: 0 });
    expect([L.tabTitle("t", n), L.faviconFor(n)]).toEqual(["(1) ● t", "/favicon-unread.svg"]);
    const only = L.activityCounts([rows[0], rows[1]], { "2": 50 }, 0);
    expect([only, L.tabTitle("t", only), L.faviconFor(only)]).toEqual([{ working: 2, unread: 0, asking: 0 }, "● t", "/favicon-busy.svg"]);
    expect(L.activityCounts([rows[0]], {}, 0, new Set(["1"]))).toEqual({ working: 1, unread: 1, asking: 0 }); // (marked by hand)
    expect(L.activityCounts([{ id: "4", busy: true, asking: true, linkedBusy: true }], {}, 0)).toEqual({ working: 0, unread: 0, asking: 1 });
    expect(publicSource("app.d/session-ctx.js")).toContain("const ctxUnread = (s) => rowStatus(");
    L.applyActivity(rows, { busy: [], ended: {} });
    expect(rows.map((r) => r.linkedBusy)).toEqual([undefined, undefined, undefined]);
    const app = appSource();
    expect(app).toContain('const st = rowMark(byId.get(row.dataset.id), seen, since, marked), mark = row.querySelector(".s-state");');
    expect(app).toContain('st === "linked" ? t("sessions.linked")');
    expect(publicSource("css.d/priority.css")).toContain(".s-state.linked{");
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

  test("(4.3b) a session whose subagent works is at work: linkedBusy in its row until the subagent stops", async () => {
    const parent = await newSession();
    const spawn = { action: "spawn", name: "worker", message: `STUB_BASH:sleep 30.${TAG}` };
    expect((await c.post(`/api/sessions/${parent}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify(spawn)}` })).status).toBe(202);
    let child = "";
    await until(async () => { const st = (await c.get(`/api/sessions/${parent}/state`)).j; child = (st.subagents ?? [])[0]?.id ?? ""; return !st.busy && !!child; }, "the subagent started");
    await until(async () => { const r = await row(parent); return r?.linkedBusy === true && !r.busy; }, "the parent's row says its linked session works");
    expect((await c.post(`/api/sessions/${child}/abort`, {})).status).toBe(200);
    await until(async () => (await row(parent))?.linkedBusy === undefined, "cleared once the subagent stopped", 15_000);
  }, 60_000);
});
