// The Running now board's server side (Stage 4.5a, D208; src/features/running.ts): the pure parts (a cut that never
// splits a character and masks first, the sessions with schedules from a task graph, the message a run works on), the
// reader over a fake harness (who is listed and in what order: a run of its own, then only linked sessions at work,
// then idle ones by their soonest schedule; deleted, PiP's and a subagent without schedules left out; masked titles,
// folders, texts; the caps counted in `more`; the last message kept between reads, and found again past a long run),
// and over HTTP in token mode (401 without the token, 403 for another Origin, 405 for POST; a busy session with its
// message and folder, an idle one with a schedule in its own zone; Stop and cancel take them off the board).
// Run: bun test tests/running.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { SessionMeta } from "../src/agent.ts";
import { clipText, promptOf, RUNNING_TEXT, runningReader, scheduledSessions } from "../src/features/running.ts";
import { ScheduleDoc } from "../src/schedules.ts";
import { LiveDoc } from "@earendil-works/pi-durable";
import { SubagentsDoc } from "../src/subagents.ts";
import { TeamDoc } from "../src/teams.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { piaynCli, startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-running-");
const SECRET = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";

const user = (id: number, content: unknown, at = 1000 + id, kind = "pi.user") => ({ id, kind, model: [{ role: "user", content, timestamp: at }] });
const other = (id: number, kind = "pi.tool-result") => ({ id, kind, model: [{ role: "toolResult", content: "x" }] });

describe("pure parts", () => {
  test("clipText: masked whole, one line, cut with … and never through a surrogate pair", () => {
    expect(clipText(`a\n  b ${SECRET}`)).toBe("a b [REDACTED]");
    const long = clipText("x".repeat(RUNNING_TEXT + 50));
    expect([long.length, long.endsWith("…")]).toEqual([RUNNING_TEXT, true]);
    expect(clipText(`${"y".repeat(8)}😀z`, 10)).toBe(`${"y".repeat(8)}…`); // (the cut would fall inside the emoji)
    expect(clipText(undefined)).toBe("");
    // (Stage 5.6r, maskClip) a marker at the cut is left out whole (it read "[REDA…")
    expect(clipText(`${"z".repeat(25)} ${SECRET}`, 30)).toBe(`${"z".repeat(25)} …`);
  });
  test("scheduledSessions: the conversations of live piayn.schedule tasks", () => {
    const g = { tasks: { 1: { kind: "piayn.schedule", conversationId: 7 }, 2: { kind: "piayn.schedule", conversationId: 7 }, 3: { kind: "pi.run", conversationId: 8 }, 4: { kind: "piayn.schedule", conversationId: 9 }, 5: null } };
    expect([...scheduledSessions(g)].sort()).toEqual(["7", "9"]);
    expect([...scheduledSessions(undefined)]).toEqual([]);
  });
  test("promptOf: the newest user message (typed, with attachments, a schedule's or PiP's without the prefix), masked; a goal check's passed over", () => {
    expect(promptOf([other(5), user(4, `fix it ${SECRET}`, 77), user(3, "older")])).toEqual({ text: "fix it [REDACTED]", at: 77 });
    expect(promptOf([user(6, [{ type: "text", text: "the goal check says" }]), user(5, "typed")])!.text).toBe("typed");
    expect(promptOf([user(7, [{ type: "text", text: "[scheduled] [via PiP] check the build" }, { type: "image" }], 0, "piayn.user")])).toEqual({ text: "check the build" });
    expect(promptOf([user(8, "[scheduled] nightly")])!.text).toBe("nightly");
    expect([promptOf([other(1)]), promptOf([])]).toEqual([undefined, undefined]);
  });
});

describe("the reader (a fake harness)", () => {
  type Meta = Record<string, unknown>;
  const metas: Record<string, Meta> = {};
  const docs: Record<string, any> = {};
  const entries: Record<string, any[]> = {};
  const fields: Record<string, any> = {};
  /** (Stage 5.2b) other docs by doc and session: SubagentsDoc, TeamDoc, LiveDoc. */
  const more = new Map<unknown, Record<string, any>>();
  let reads = 0;
  const agent: any = {
    harness: {
      snapshot: async (doc: unknown, id: unknown) => (doc === SessionMeta ? metas[String(id)] : doc === ScheduleDoc ? docs[String(id)] : more.get(doc)?.[String(id)]),
      conversation: async (id: unknown) => (metas[String(id)] ? {
        id,
        entries: async (_q: unknown, n: number, cursor?: number) => {
          reads++;
          const all = entries[String(id)] ?? [], from = cursor ?? 0, to = from + n;
          return { items: all.slice(from, to), ...(to < all.length ? { next: to } : {}) };
        },
      } : undefined),
    },
  };
  const now = 1_800_000_000_000;
  const sched = (id: string, next: number, extra: Record<string, unknown> = {}) => ({ id, text: `send ${id}`, next, zone: "UTC", createdAt: 1, runs: 0, taskId: Number(id), ...extra });
  const meta = (title: string, extra: Meta = {}) => ({ title, createdAt: 1, updatedAt: 1, ...extra });
  let work: string[] = [];
  let withSchedules = new Set<string>();
  const reader = (caps?: { sessions?: number; schedules?: number }) => runningReader({
    agent, caps, now: () => now,
    field: (id) => fields[id] ?? {},
    atWork: () => work,
    scheduled: async () => withSchedules,
    folderOf: async (conv) => `/work/${conv.id}/${SECRET}`,
  });
  beforeAll(() => {
    metas["1"] = meta(`Busy ${SECRET}`, { updatedAt: 5 });
    metas["2"] = meta("Linked", { updatedAt: 9 });
    metas["3"] = meta("Idle later", { archivedAt: 3 });
    metas["4"] = meta("Idle sooner");
    metas["5"] = meta("Deleted", { deletedAt: 2 });
    metas["6"] = meta("PiP", { pip: true });
    metas["7"] = meta("A subagent at work", { parent: { sessionId: "1", kind: "subagent", name: "w" } });
    metas["8"] = meta("A subagent with a schedule", { parent: { sessionId: "1", kind: "subagent", name: "s" } });
    metas["9"] = meta("Busy too", { updatedAt: 7 });
    metas["10"] = meta("");
    fields["1"] = { busy: true, limited: true };
    fields["6"] = { busy: true };
    fields["7"] = { busy: true };
    fields["9"] = { busy: true, asking: true, stalled: 1234 }; // (Stage 5.0j: the stall watch's word)
    fields["2"] = { linkedBusy: true, stalledAgents: ["kid", `k ${SECRET}`] };
    docs["3"] = { items: { 1: sched("1", now + 5 * 3_600_000, { every: { minutes: 120, window: { from: "09:00", to: "17:00", days: [1, 9] } }, skipped: 4, skippedAt: 7, text: `every two ${SECRET} ${"z".repeat(400)}` }), 2: sched("2", now + 9 * 3_600_000, { every: { at: "08:00", days: [1, 9, 2] } }) } };
    docs["4"] = { items: { 1: sched("1", now + 3_600_000, { every: { at: "8am" } }) } };
    docs["5"] = { items: { 1: sched("1", now + 1000) } };
    docs["8"] = { items: { 1: sched("1", now + 2 * 3_600_000) } };
    docs["10"] = { items: {} };
    entries["1"] = [other(12), other(11), user(10, `do the thing ${SECRET}`, 4242), user(9, "before")];
    entries["9"] = Array.from({ length: 120 }, (_, i) => other(500 - i));
    work = ["1", "2", "6", "7", "9", "x"];
    withSchedules = new Set(["3", "4", "5", "8", "10", "y"]);
  });

  test("who is listed and in what order; what each row says; masked; schedules soonest first", async () => {
    const b = await reader().board();
    expect(b.sessions.map((s) => s.id)).toEqual(["9", "1", "2", "4", "8", "3"]);
    const by = Object.fromEntries(b.sessions.map((s) => [s.id, s]));
    expect(by["1"]).toEqual({ id: "1", title: "Busy [REDACTED]", folder: "/work/1/[REDACTED]", busy: true, limited: true, prompt: { text: "do the thing [REDACTED]", at: 4242 } });
    expect(by["9"]).toEqual({ id: "9", title: "Busy too", folder: "/work/9/[REDACTED]", busy: true, asking: true, stalled: 1234 }); // (no message among its 120 entries)
    expect(by["2"]).toEqual({ id: "2", title: "Linked", folder: "/work/2/[REDACTED]", linked: true, stalledAgents: ["kid", "k [REDACTED]"] });
    expect([by["3"].archived, by["4"].busy, by["8"].title]).toEqual([true, undefined, "A subagent with a schedule"]);
    expect(b.schedules.map((s) => [s.sid, s.id])).toEqual([["4", "1"], ["8", "1"], ["3", "1"], ["3", "2"]]);
    const s3 = b.schedules.find((s) => s.sid === "3" && s.id === "1")!;
    expect([s3.text.startsWith("every two [REDACTED] z"), s3.text.length, s3.every, s3.zone, s3.next]).toEqual([true, RUNNING_TEXT, { minutes: 120, window: { from: "09:00", to: "17:00", days: [1] } }, "UTC", now + 5 * 3_600_000]);
    expect(b.schedules.find((s) => s.sid === "3" && s.id === "2")!.every).toEqual({ at: "08:00", days: [1, 2] });
    // (Stage 4.9m) the turns a repeat skipped; none: no field
    expect([s3.skipped, "skipped" in b.schedules.find((s) => s.sid === "3" && s.id === "2")!]).toEqual([4, false]);
    expect(b.schedules.find((s) => s.sid === "4")!.every).toBeUndefined(); // (not a repeat the browser can read)
    expect([b.now, b.more]).toEqual([now, undefined]);
    expect(JSON.stringify(b)).not.toContain("ghp_");
  });

  test("the caps: the sessions at work first, the rest counted; the soonest schedules", async () => {
    const b = await reader({ sessions: 4, schedules: 1 }).board();
    expect(b.sessions.map((s) => s.id)).toEqual(["9", "1", "2", "4"]);
    expect(b.schedules.map((s) => s.sid)).toEqual(["4"]);
    expect(b.more).toEqual({ sessions: 2 });
    const c = await reader({ schedules: 2 }).board();
    expect(c.more).toEqual({ schedules: 2 });
  });

  test("(5.2b, D273) a session's subagents and members by state (zero counts and deleted ones left out); a busy one's run so far", async () => {
    const rec = (sessionId: string, r: Record<string, unknown> = {}) => ({ sessionId, reported: [], spawnedAt: 1, ...r });
    more.set(SubagentsDoc, { "2": { agents: { w: rec("7", { askedAt: 5 }), q: rec("21", { askedAt: 9, answeredAt: 7, status: "answered" }), d: rec("22", { askedAt: 5, answeredAt: 7, status: "answered" }), f: rec("23", { askedAt: 5, answeredAt: 7, status: "failed" }), s: rec("24", { askedAt: 5, answeredAt: 7, status: "stopped" }), x: rec("25", { askedAt: 5, deletedAt: 6 }) } } });
    more.set(TeamDoc, { "2": { members: { m: { sessionId: "26", startedAt: 1 }, n: { sessionId: "27", startedAt: 1 }, o: { sessionId: "28", startedAt: 1, deletedAt: 2 } } } });
    more.set(LiveDoc, { "1": { run: { taskId: 3, inputs: [], turns: 2 } } });
    fields["26"] = { busy: true };
    try {
      const b = await reader().board();
      const by = Object.fromEntries(b.sessions.map((s) => [s.id, s]));
      expect(by["2"].agents).toEqual({ working: 2, queued: 1, done: 2, failed: 1, stopped: 1 });
      // (a run pi-durable recorded no first entry for: its turns only; the fake has no entries)
      expect([by["1"].progress, by["1"].agents, by["2"].progress, by["9"].progress]).toEqual([{ turns: 2, tools: 0, now: { thinking: true } }, undefined, undefined, undefined]);
    } finally {
      more.clear();
      delete fields["26"];
    }
  });

  test("the last message: read once while the newest entry stays; found again past a long run; gone once the session stops", async () => {
    const r = reader({ sessions: 2 });
    reads = 0;
    expect((await r.board()).sessions[1].prompt!.text).toBe("do the thing [REDACTED]");
    expect(reads).toBe(3 + 1); // session 9: its 120 entries (3 pages, no message); session 1: one page
    reads = 0;
    expect((await r.board()).sessions[1].prompt!.text).toBe("do the thing [REDACTED]");
    expect(reads).toBe(1 + 1); // (each: one page, its newest entry the same as last time)
    // a long run: 60 more entries, none a message: the one kept is found at the cut, without reading back further
    entries["1"] = [...Array.from({ length: 60 }, (_, i) => other(200 - i)), ...entries["1"]];
    reads = 0;
    expect((await r.board()).sessions[1].prompt).toEqual({ text: "do the thing [REDACTED]", at: 4242 });
    expect(reads).toBe(1 + 2); // session 9: one page; session 1: two pages, to the newest entry seen last time
    // a new message: it is the one
    entries["1"] = [user(300, "now this"), ...entries["1"]];
    expect((await r.board()).sessions[1].prompt!.text).toBe("now this");
    // stopped: no row
    fields["1"] = {};
    work = ["2", "9"];
    expect((await r.board()).sessions.map((s) => s.id)).toEqual(["9", "2"]);
  });
});

describe("over HTTP (token mode)", () => {
  let s: Srv, c: Client, token = "", pid = "", folder = "";
  const until = (f: () => Promise<boolean>, what: string, ms = 15_000) => poll(what, f, { ms, every: 25 });
  const board = async () => (await c.get("/api/running")).j;
  beforeAll(async () => {
    const home = join(tmp, "home");
    token = piaynCli(["token", "--home", home], { PIAYN_STUB: "1" }).out.trim();
    s = await startServer({ home, seedProject: true, args: ["--auth", "token"] });
    c = client(s.base, { authorization: `Bearer ${token}` });
    const p = (await c.get("/api/projects")).j.projects[0];
    pid = p.id;
    folder = p.path;
  }, 40_000);
  afterAll(() => s?.stop());

  test("the checks ahead of it: no token 401, another site's Origin 403, POST 405", async () => {
    expect((await fetch(`${s.base}/api/running`)).status).toBe(401);
    expect((await fetch(`${s.base}/api/running`, { headers: { authorization: `Bearer ${token}`, origin: "https://evil.example" } })).status).toBe(403);
    expect((await c.post("/api/running", {})).status).toBe(405);
    expect(await board()).toMatchObject({ sessions: [], schedules: [] });
  });

  test("a busy session with its message and folder, an idle one with its schedule; Stop and cancel take them off", async () => {
    const mk = async () => String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const idle = await mk(), busy = await mk();
    const sch = await c.post(`/api/sessions/${idle}/schedules`, { when: `every 2h check the build ${SECRET}`, zone: "America/New_York" });
    expect(sch.status).toBe(201);
    const msg = `STUB_BASH:sleep 30.${TAG}`;
    expect((await c.post(`/api/sessions/${busy}/messages`, { text: msg })).status).toBe(202);
    let b: any;
    await until(async () => { b = await board(); return b.sessions.some((x: any) => x.id === busy && x.busy && x.prompt); }, "the busy session with its message");
    expect(b.sessions.map((x: any) => x.id)).toEqual([busy, idle]);
    expect(b.sessions[0]).toMatchObject({ id: busy, busy: true, folder, prompt: { text: msg } });
    // (Stage 5.2b) its run so far: one answer, one call, since its message
    await until(async () => { b = await board(); return b.sessions[0]?.progress?.tools === 1; }, "the busy session's progress");
    expect(b.sessions[0].progress).toEqual({ turns: 1, tools: 1, since: b.sessions[0].prompt.at, now: { tool: "bash", arg: msg.slice("STUB_BASH:".length) } });
    expect(typeof b.sessions[0].prompt.at).toBe("number");
    expect(b.sessions[1]).toEqual({ id: idle, title: expect.any(String), folder });
    expect(b.schedules).toEqual([{ sid: idle, id: sch.j.schedule.id, text: "check the build [REDACTED]", next: sch.j.schedule.next, every: { minutes: 120 }, zone: "America/New_York", runs: 0 }]);
    expect(JSON.stringify(b)).not.toContain("ghp_");
    // Stop: off the board; the schedule's cancel: off too
    expect((await c.post(`/api/sessions/${busy}/abort`, {})).status).toBe(200);
    await until(async () => !(await board()).sessions.some((x: any) => x.id === busy), "stopped: off the board");
    expect((await c.call(`/api/sessions/${idle}/schedules/${sch.j.schedule.id}`, { method: "DELETE", headers: { origin: s.base, "content-type": "application/json", authorization: `Bearer ${token}` } })).status).toBe(200);
    await until(async () => (await board()).sessions.length === 0, "cancelled: off the board");
  }, 60_000);
});
