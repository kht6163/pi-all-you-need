// The Priority view (Stage 4.1e, D193; src/features/priority.ts, lib.d/priority.js, app.d/priority.js): a run's failure
// read from its last answer, the groups and their order (an Ask card first, the open session held in its group), the
// tab's count, the hook's registrations; over HTTP: a failed run in the list row and the `sessions` event, cleared by
// the next run; an asking row's cards through GET /ask. (Stage 4.3b, D204) a session whose linked sessions work, at any
// depth: linkedBusy in its row and the event, the Working group, its row's mark (rowMark) in every view; (Stage 4.6e,
// D216) the tab title's and the favicon's counts (activityCounts: working, and unread too when its answer is unread).
// Run: bun test tests/priority.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SessionActivity } from "../src/activity.ts";
import { FAILURE_TEXT, lastRunFailure, linkedAtWork, linkParent } from "../src/features/priority.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { client, newSession, waitReply } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";
import { appSource, hooks, loadLib, publicSource, withLocale } from "./helpers/source.ts";

cleanEnv();
const tmp = tmpHome("piayn-priority-");
for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");

describe("pure parts", () => {
  test("lastRunFailure (4.7l: pi.live.runFailure): why (masked, cut); not a stop, a reset, nothing to answer, a resent limit, a run going", () => {
    const rf = (reason: string, detail?: string, run?: object) => ({ ...(run ? { run } : {}), runFailure: { taskId: 1, inputs: [], reason, ...(detail !== undefined ? { detail } : {}) } });
    expect(lastRunFailure(rf("model_error", "500 boom\nagain"))).toBe("500 boom again");
    expect(lastRunFailure(rf("model_error"))).toBe("the model failed");
    expect(lastRunFailure(rf("interrupted", "the request, 3 times"))).toBe("the server stopped while the model was answering, too often: the request, 3 times");
    expect(lastRunFailure(rf("turn_limit", "5 turns"))).toBe("at its turn limit: 5 turns");
    expect(lastRunFailure(rf("restart_limit"))).toBe("restarts cut it off too many times");
    for (const r of ["aborted", "reset", "nothing_to_answer", "bogus"]) expect(lastRunFailure(rf(r, "x"))).toBeUndefined();
    expect(lastRunFailure(rf("model_error", "x", { taskId: 2, inputs: [], turns: 0 }))).toBeUndefined();
    expect(lastRunFailure(rf("model_error", "A provider limit: the wait is over (retry delay done); sending the request again."))).toBeUndefined();
    expect(lastRunFailure(rf("model_error", "y".repeat(500)))!.length).toBe(FAILURE_TEXT);
    // (Stage 5.6r, maskClip) a marker at the cut is left out whole (it read "[REDA…")
    const key = `ghp_${"A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"}`;
    expect(lastRunFailure(rf("model_error", `${"y".repeat(FAILURE_TEXT - 5)} ${key}`))).toBe(`${"y".repeat(FAILURE_TEXT - 5)} …`);
    expect(lastRunFailure({})).toBeUndefined();
    expect(lastRunFailure(undefined)).toBeUndefined();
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
    // (Stage 5.0j) the stall watch's word: Needs you, after failed subagents; a team member's own row, a parent's
    const st = [{ id: "s1", stalled: 5, busy: true, updatedAt: 20 }, { id: "s2", stalledAgents: ["kid"], linkedBusy: true, updatedAt: 21 }, { id: "f", failedAgents: ["x"], updatedAt: 1 }, { id: "n", stalled: 0, busy: true }];
    expect(L.priorityGroups(st, {}, 0).map((x: any) => [x.group, x.rows.map((r: any) => r.id)])).toEqual([["needs", ["f", "s2", "s1"]], ["working", ["n"]]]);
    expect([L.priorityNeed(st[0]), L.priorityNeed(st[1]), L.priorityNeed({ id: "z", stalledAgents: [] }), L.priorityCount(st, {}, 0)]).toEqual(["stalled", "stalled", "", 3]);
    // (Stage 5.6c, D291) one text for the stall watch's word: the Priority line, Running now's pill, the board's mark
    const at = Date.UTC(2026, 0, 1, 14, 5);
    const words = withLocale("en", () => [L.priorityStalledText({ stalled: at }), L.priorityStalledText({ stalledAgents: ["a", "b"] }), L.priorityStalledText({ stalled: at, stalledAgents: ["a"] }), L.priorityStalledText({ stalled: 0, stalledAgents: [] }), L.priorityStalledText(null), L.fmtClock(at)]);
    expect(words).toEqual([`No progress since ${words[5]}`, "2 subagents made no progress: a, b", `No progress since ${words[5]} · A subagent made no progress: a`, "", "", words[5]]);
    expect(withLocale("ko", () => L.priorityStalledText({ stalledAgents: ["a"] }))).toBe("서브에이전트 1개 진행 없음: a");
    const prio = publicSource("app.d/priority.js"), board = readFileSync(join(ROOT, "web/features/running/Board.tsx"), "utf8"); // (the board: React since Stage 8.4b)
    expect([prio.includes("function prioStalledText"), prio.split("priorityStalledText(s)").length - 1, board.includes("L().priorityStalledText({ stalled: a.stalled })")]).toEqual([false, 2, true]);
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
    expect(at("sessionRow", (f) => f === "prioRowMark")).toBe(17); // (a failed run's mark, Stage 5.0j: and a stall's)
    expect(at("relocalize", (f) => f === "prioSyncCount")).toBe(277);
    expect(at("sessionOpen", (f) => f.includes("prioHold"))).toBe(167);
    expect(frag).toContain('App.onSse("sessions", prioOnActivity, { stream: "both", order: 157 })');
    expect(publicSource("index.html")).toContain('data-side="priority"');
    expect(frag).not.toContain("innerHTML");
  });
});

describe("over HTTP", () => {
  let s: Srv, c: ReturnType<typeof client>, pid = "";
  const row = async (id: string) => (await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === id);
  const until = (f: () => Promise<boolean>, what: string, ms = 10_000) => poll(what, f, { ms });
  beforeAll(async () => {
    s = await startServer({ home: join(tmp, "home"), seedProject: true });
    c = client(s.base);
    pid = (await c.get("/api/projects")).j.projects[0].id;
  });
  afterAll(() => s?.stop());

  test("a failed run is in its list row and the sessions event until the next run; GET /ask lists an asking session's cards", async () => {
    const id = await newSession(c, { projectId: pid });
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
    const parent = await newSession(c, { projectId: pid });
    const spawn = { action: "spawn", name: "worker", message: `STUB_BASH:sleep 30.${TAG}` };
    expect((await c.post(`/api/sessions/${parent}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify(spawn)}` })).status).toBe(202);
    let child = "";
    await until(async () => { const st = (await c.get(`/api/sessions/${parent}/state`)).j; child = (st.subagents ?? [])[0]?.id ?? ""; return !st.busy && !!child; }, "the subagent started");
    await until(async () => { const r = await row(parent); return r?.linkedBusy === true && !r.busy; }, "the parent's row says its linked session works");
    expect((await c.post(`/api/sessions/${child}/abort`, {})).status).toBe(200);
    await until(async () => (await row(parent))?.linkedBusy === undefined, "cleared once the subagent stopped", 15_000);
  }, 60_000);
});

// (Stage 5.6a, D291) failedAgents is the parent's records' judgement (src/subagents.ts childNeedsYou), the board's too
describe("(5.6a) a parent's failed subagents from its records", () => {
  test("in its row until dismissed (the board's Dismiss); the failure and the dismissal hold over a restart", async () => {
    const home = join(tmp, "home-records");
    const env = { PIAYN_SUBAGENT_GATHER_MS: "60" };
    let s2 = await startServer({ home, seedProject: true, env });
    try {
      let c2 = client(s2.base);
      const failed = async () => (await c2.get("/api/sessions")).j.sessions.find((r: any) => r.id === parent)?.failedAgents;
      const until = (want: unknown, what: string) => poll(what, async () => JSON.stringify(await failed()) === JSON.stringify(want), { ms: 15_000 });
      const parent = await newSession(c2, { projectId: TEST_PROJECT });
      const spawn = (name: string, message: string) => ["subagent", { action: "spawn", name, message }];
      expect((await c2.post(`/api/sessions/${parent}/messages`, { text: `STUB_CALLS:${JSON.stringify([spawn("broke", "STUB_FAIL:400 the stub refuses"), spawn("fine", "hello")])}` })).status).toBe(202);
      await until(["broke"], "the failure in the parent's row");
      const kid = async (name: string) => (await c2.get("/api/subagents/board")).j.sessions.find((s: any) => s.id === parent).agents.find((a: any) => a.name === name);
      const broke = await kid("broke");
      expect([broke.state, broke.needs, (await kid("fine")).needs]).toEqual(["failed", true, undefined]);
      // a restart: the parent's records say it again (was: gone, kept in memory only)
      await s2.stop();
      s2 = await startServer({ home, env });
      c2 = client(s2.base);
      await until(["broke"], "the failure after a restart");
      // dismissed on the board: out of the row at once (was: there until the child's next run)
      expect((await c2.post("/api/subagents/dismiss", { parent, name: "broke", at: broke.answeredAt })).j).toEqual({ dismissed: true });
      await until(undefined, "the dismissal in the row");
      expect((await kid("broke")).needs).toBeUndefined();
      // another failure; a restart counts it, and not the dismissed one
      expect((await c2.post(`/api/sessions/${parent}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify(spawn("broke2", "STUB_FAIL:400 again")[1])}` })).status).toBe(202);
      await until(["broke2"], "the second failure");
      await s2.stop();
      s2 = await startServer({ home, env });
      c2 = client(s2.base);
      await until(["broke2"], "the second failure after a restart, the dismissed one not");
    } finally { await s2.stop(); }
  }, 90_000);
});
