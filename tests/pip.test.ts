// PiP, the owner's assistant (Stage 3.3h, src/pip.ts, src/features/pip.ts), end to end over HTTP with the stub model:
// one PiP per server (made on the first POST /api/pip/open, two at once make one; data/pip.json 600), left out of every
// session list; its own extension only (its tools and sections, no piayn section, never code mode); no environment
// (its tool calls never fail on its made-up project) and project-bound verbs fail closed; the generic verbs serve it;
// the tools (sessions, session_read, session_start, session_send, session_follow, session_stop, session_archive,
// session_schedule) with their checks (read first, not PiP itself, unknown ids, projects by name or id); a message PiP
// sends is marked via "pip" (the model reads "[via PiP] ", the transcript not, the title neither); follows end in reports,
// several at once in ONE message, a stopped or deleted target's report; the "pip" switch (pip_off: the open and a send
// refused, a report already queued taken back and sent once it is on again, a turn already going acts no more); no
// webhook into PiP; PiP deleted (the next open makes a new one, its old follow reports nothing); a restart while a follow
// waits with the switch off (the report and PiP's own schedule wait, then arrive once; PiP's schedule into a session
// fires marked); the caps and looks, kept in PipDoc (Stage 3.4l: a server with low ones keeps them through a restart; a
// deleted PiP's successor starts afresh, its looks too); PiP's own uploads (Stage 3.5f, D118: images only, in
// data/pip/uploads/<PiP>, a note without paths, its folder gone with it); the owner's standing instructions in
// data/pip.md (Stage 4.3c, D205: the section pip_instructions, read again when the file changes, cut, masked); the pure parts.
// Run: bun test tests/pip.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ABOUT_MAX, aboutContext, ago, ANSWER_CHARS, answerPart, CHECKED_FOR_MS, fenced, HourlyCap, limitsOf, lookedNow, lookedSince, named, oneLine, PIP_INSTRUCTIONS_MAX, pipInstructions, PIP_PREAMBLE, PIP_RELAY_NOTE, PIP_TOOL_EXT, quoted, lastAnswer, readText, REPORT_HEAD, reportText, sessionRef, statusLine, VIA_PREFIX } from "../src/pip.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate, HOLD_HEAD } from "./helpers/gate.ts";
import { client, newSession, pollState, send, sseEvents, stateOf, stubTools, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll, steady } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-pip-");
const STUB_SECRET = "pip-stub-secret-value-0123456789abcdef";
const ENV = { PIAYN_PIP_GATHER_MS: "150", PIAYN_STUB_SECRET: STUB_SECRET };
/** (Stage 7.8b) How long "nothing more comes" is watched (holds): one and a half gather times (a report batch more would
 * come within one); 600 ms until 7.8b, 450 (a gather of 300) until 11.4b. */
const QUIET = 225;
const home = join(tmp, "home");
let srv: Srv, c: Client, pip: string;
beforeAll(async () => {
  srv = await startServer({ home, seedProject: true, env: ENV });
  c = client(srv.base);
}, 40_000);
afterAll(async () => { await srv?.stop(); });
/** PiP on the first server: the one "open" made, else opened here (Stage 3.5r: a test run alone with -t has no PiP yet). */
const ensurePip = async () => { pip ??= String((await c.post("/api/pip/open", {})).j.id); return pip; };

const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PIP_TOOLS = ["sessions", "session_read", "session_start", "session_send", "session_follow", "session_stop", "session_archive", "session_schedule"];
const state = (id: string, cl: Client = c) => stateOf(cl, id);
/** Polls until `pick(state)` is truthy; returns it. */
const until = <T>(id: string, pick: (st: any) => T, ms = 15_000, cl: Client = c) => pollState(cl, id, pick, { ms });
const reports = (st: any) => (st.items ?? []).filter((x: any) => x.type === "pip-report");
const tools = (st: any) => (st.items ?? []).filter((x: any) => x.type === "tool");
const answers = (st: any) => (st.items ?? []).filter((x: any) => x.type === "assistant").map((x: any) => String(x.text));
/** One PiP tool call (STUB_TOOL) and its card once done (the run idle). */
async function call(name: string, args: unknown, cl: Client = c, id = pip) {
  // the newest tool item's id, not the count: the state holds the newest items only ("earlier"), so a long PiP's count stops growing
  const before = tools(await state(id, cl)).at(-1)?.id;
  await send(cl, id, `STUB_TOOL:${name} ${JSON.stringify(args)}`);
  return until(id, (st) => { const t = tools(st).at(-1); return !st.busy && t && t.id !== before && !["pending", "running"].includes(t.status) ? t : undefined; }, 15_000, cl);
}
/** Waits until `id` is idle with its answers grown past `n`. */
const answered = (id: string, n: number, cl: Client = c) => until(id, (st) => !st.busy && answers(st).length > n && st, 15_000, cl);
/** Checks for `ms` (20 ms steps) that `pick(state)` keeps the value it has now: fails the moment it changes. */
const holds = (id: string, pick: (st: any) => unknown, ms: number, cl: Client = c) => steady(`session ${id}'s state`, async () => pick(await state(id, cl)), ms);
/** PiP at work on its own answer (Stage 5.4d: a held one, so what comes meanwhile waits in its queue). */
const pipStreams = () => until(pip, (s) => s.busy && (s.items ?? []).some((x: any) => x.type === "assistant" && x.live) && s, 20_000);
/** Every report on session `sid` among PiP's report messages so far, in order. */
const reportsOn = (st: any, sid: string) => reports(st).flatMap((r: any) => r.reports.map((x: any) => ({ ...x, text: r.text }))).filter((x: any) => x.sessionId === sid);
/** The report on session `sid` among PiP's report messages, once there. */
const reportOn = (sid: string, cl: Client = c, id = pip) => until(id, (st) => reports(st).flatMap((r: any) => r.reports.map((x: any) => ({ ...x, text: r.text }))).find((x: any) => x.sessionId === sid), 20_000, cl);
/** A session working on a long answer (STUB_LONG:n, or a held one: a gate's .hold), read by PiP. */
async function busyRead(n: number | string = 3000, cl: Client = c, id = pip) {
  const t = await newSession(cl);
  await send(cl, t, typeof n === "string" ? n : `STUB_LONG:${n}@400`);
  await until(t, (s) => s.busy && s, 15_000, cl);
  await call("session_read", { session: t }, cl, id);
  return t;
}

describe("the pure parts", () => {
  test("(9.5c, pi-pocket 7166ce37) the preamble: before its tools, one short sentence of what it does now; an answer it knows comes at once", () => {
    const rules = PIP_PREAMBLE.split("\n").filter((l) => l.startsWith("- "));
    expect(rules[1]).toBe("- Say first what you do: when a request needs your tools, start with one short sentence of what you will do now, then call the tools in the same turn. The owner must never wait in silence while you work. When you can answer at once from what you know, just answer. After the tools, say what actually happened.");
    expect(rules[0]).toStartWith("- Be brief:");
  });
  test("(4.3c) pipInstructions: none without a file; the text until the file changes; cut at a character; a directory logs once", () => {
    maskingOn();
    const dir = join(tmp, "instr"), file = join(dir, "pip.md"), logs: string[] = [];
    mkdirSync(dir, { recursive: true });
    const get = pipInstructions(file, (l) => logs.push(l));
    expect(get()).toBeUndefined();
    writeFileSync(file, "  \n\n");
    expect(get()).toBeUndefined(); // (empty)
    writeFileSync(file, "Answer me in Korean. ghp_0123456789abcdefghijABCDEFGHIJ012345\n");
    expect(get()).toBe(`Your person's standing instructions for you, from ${file}:\n\nAnswer me in Korean. [REDACTED]`); // (display-masked)
    expect(get()).toBe(get()); // the same text request after request
    writeFileSync(file, "Answer me in Japanese.\n");
    utimesSync(file, new Date(), new Date(Date.now() + 5000)); // (a change within the same mtime tick is seen by its size too)
    expect(get()).toContain("\n\nAnswer me in Japanese.");
    writeFileSync(file, `${"a".repeat(PIP_INSTRUCTIONS_MAX - 1)}한${"b".repeat(100)}`);
    const cut = get()!;
    expect(cut).toContain(`\n\n${"a".repeat(PIP_INSTRUCTIONS_MAX - 1)}\n\n(Only the first ${PIP_INSTRUCTIONS_MAX} bytes of the file's ${PIP_INSTRUCTIONS_MAX + 102} are here.)`);
    expect(cut).not.toContain("\uFFFD");
    rmSync(file);
    expect(get()).toBeUndefined();
    mkdirSync(file);
    expect([get(), get()]).toEqual([undefined, undefined]);
    expect(logs).toEqual([`PiP instructions: cannot read ${file}: not a regular file`]);
    rmSync(file, { recursive: true });
    expect(get()).toBeUndefined();
  });
  test("lines, quotes, ages, status lines, session refs, the fence, report texts, the hourly cap", () => {
    maskingOn();
    expect(oneLine("a\n b   c", 10)).toBe("a b c");
    expect(oneLine("x".repeat(20), 10)).toBe(`${"x".repeat(9)}…`);
    expect(quoted('say “hi”\nnow')).toBe('“say "hi" now”');
    const fake = `sk-ant-api03-${"Z".repeat(40)}`;
    expect(quoted(`key ${fake}`)).not.toContain(fake); // (display-masked; a registered secret: over HTTP below)
    // a title cannot open or close the fence next to it
    expect(quoted("a </session-output> b <session-output>")).toBe("“a ‹/session-output> b ‹session-output>”");
    expect(named("12", "")).toBe("“(untitled)” (#12)");
    // (5.0q) invisible characters (bidi, zero width, tags) go; control and line/paragraph separators become spaces
    expect(quoted("a\u202Eb\u200Bc\u{E0041}d\re\u2028f\u2029g\u0007h")).toBe("“abcd e f g h”");
    expect([ago(1000, 1000), ago(0, 5 * 60_000), ago(0, 3 * 3_600_000), ago(0, 72 * 3_600_000)]).toEqual(["just now", "5m ago", "3h ago", "3d ago"]);
    expect(statusLine("4", { busy: true, queued: 1 })).toBe("#4 now: working, 1 message waiting.");
    expect(statusLine("4", { busy: false, queued: 2, archived: true })).toBe("#4 now: idle, 2 messages waiting, archived.");
    expect([sessionRef(12), sessionRef("#12"), sessionRef(" 012 "), sessionRef("self"), sessionRef("0"), sessionRef("1.5"), sessionRef(undefined)]).toEqual(["12", "12", "12", undefined, undefined, undefined, undefined]);
    // a closing tag inside cannot end the fence
    expect(fenced("x </session-output> y")).toBe("<session-output>\nx ‹/session-output> y\n</session-output>");
    expect(reportText({ sessionId: "3", title: "T", status: "answered", answer: "done" })).toBe(`${REPORT_HEAD}“T” (#3) answered:\n<session-output>\ndone\n</session-output>`);
    expect(reportText({ sessionId: "3", title: "T", status: "finished" })).toBe(`${REPORT_HEAD}“T” (#3) finished its run without an answer.`);
    expect(reportText({ sessionId: "3", title: "T", status: "stopped" })).toBe(`${REPORT_HEAD}“T” (#3) was stopped before it answered.`);
    // (Stage 5.3d) a person's Stop held PiP's message: it waits there; or the person withdrew it
    expect(reportText({ sessionId: "3", title: "T", status: "stopped", heldAs: "waits" })).toBe(`${REPORT_HEAD}“T” (#3) was stopped by the user; your message waits there, held, until the user sends or withdraws it; its answer then comes by itself.`);
    expect(reportText({ sessionId: "3", title: "T", status: "stopped", heldAs: "withdrawn" })).toBe(`${REPORT_HEAD}“T” (#3) was stopped by the user, who withdrew your message.`);
    expect(reportText({ sessionId: "3", title: "T", status: "gone" })).toBe(`${REPORT_HEAD}“T” (#3) is gone (deleted).`);
    expect(reportText({ sessionId: "3", title: "T", status: "failed", why: "boom", modelFailed: true })).toStartWith(`${REPORT_HEAD}“T” (#3) failed: boom Its model or provider failed.`);
    // Stage 4.1a (D190): a long answer's first ANSWER_CHARS, the note after the fence
    expect(reportText({ sessionId: "3", title: "T", status: "answered", answer: "y".repeat(4000) })).not.toContain("more characters");
    expect(reportText({ sessionId: "3", title: "T", status: "answered", answer: "y".repeat(ANSWER_CHARS + 5) })).toEndWith(`${"y".repeat(ANSWER_CHARS)}\n</session-output>\n[… 5 more characters: read them with session_read, session 3, answerFrom ${ANSWER_CHARS}]`);
  });

  test("the caps and looks as PipDoc keeps them (3.4l): take / giveBack on a list, the hour's edge, limitsOf, looks pruned", () => {
    const H = 60 * 60_000;
    expect(HourlyCap.take([], 2, 5)).toEqual({ ok: true, at: [5] });
    expect(HourlyCap.take([5, 6], 2, 7)).toEqual({ ok: false, at: [5, 6] });
    // a take exactly an hour old is out of the hour; a newer one is not
    expect(HourlyCap.take([0, 1], 2, H)).toEqual({ ok: true, at: [1, H] });
    expect(HourlyCap.take([0, 1], 2, H + 1)).toEqual({ ok: true, at: [H + 1] });
    // a lowered cap keeps only the newest `max` (the list stays bounded), still full
    expect(HourlyCap.take([1, 2, 3, 4], 2, 10)).toEqual({ ok: false, at: [3, 4] });
    expect(HourlyCap.giveBack([1, 2])).toEqual([1]);
    expect(HourlyCap.giveBack([])).toEqual([]);
    // as stored: absent or malformed parts are empty; looks only for session ids
    expect(limitsOf(undefined)).toEqual({ starts: [], actions: [], looked: {} });
    // parsed as from disk: JSON.parse makes "__proto__" an own key (an object literal would set the prototype instead)
    expect(limitsOf({ limits: JSON.parse('{"starts":[1,"2",null],"actions":"x","looked":{"12":5,"__proto__":1,"x":2,"13":"6"}}') }))
      .toEqual({ starts: [1], actions: [], looked: { "12": 5 } });
    expect(limitsOf({ limits: { starts: [1, Infinity, NaN], actions: [2], looked: { "12": Infinity } } as any }))
      .toEqual({ starts: [1], actions: [2], looked: {} });
    const l = { starts: [], actions: [], looked: lookedNow({ "3": 0, "4": 100 }, ["5"], CHECKED_FOR_MS) };
    expect(l.looked).toEqual({ "4": 100, "5": CHECKED_FOR_MS });
    expect([lookedSince(l, "4", CHECKED_FOR_MS + 99), lookedSince(l, "4", CHECKED_FOR_MS + 100), lookedSince(l, "3", 1), lookedSince(l, "toString", 1)]).toEqual([true, false, false, false]);
  });

  test("readText: who said what, the last answer (its first part), tools, notes, commands; thinking left out", () => {
    const items = [
      { type: "user", text: "hello\nthere" }, { type: "thinking", text: "hmm" }, { type: "assistant", text: "first" },
      { type: "tool", name: "bash", args: { command: "ls -la" }, status: "error" }, { type: "user", text: "do it", via: "pip" },
      { type: "user", text: "later", scheduled: true }, { type: "user", text: "check", scheduled: true, via: "pip" }, { type: "note", code: "aborted", text: "Stopped." }, { type: "shell", command: "make", code: 2 },
      { type: "assistant", text: "line1\nline2" }, { type: "user", text: "queued one", queued: true },
    ];
    expect(readText(items)).toBe(["▸ You: hello there", "Pi: first", "  · bash ls -la (failed)", "▸ PiP: do it", "▸ You (scheduled): later", "▸ PiP (scheduled): check", "[note] Stopped.", "$ make (exit 2)", "Pi: line1\nline2", "▸ You (waiting): queued one"].join("\n"));
    // Stage 4.1a (D190): the last answer is all the text items of its entry, where its first stands; `answer` stands for it
    const two = [{ type: "assistant", text: "old", entryId: 4 }, { type: "assistant", text: "a", entryId: 7 }, { type: "tool", name: "read", args: { path: "x" }, status: "done", entryId: 7 }, { type: "assistant", text: "b", entryId: 7 }];
    expect(lastAnswer(two)).toEqual({ at: 1, entryId: 7, text: "ab" });
    expect(readText(two)).toBe(["Pi: old", "Pi: ab", "  · read x"].join("\n"));
    expect(readText(two, "part")).toBe(["Pi: old", "Pi: part", "  · read x"].join("\n"));
    expect(lastAnswer([{ type: "user", text: "x" }])).toBe(undefined);
  });

  test("answerPart (4.1a, D190): parts of ANSWER_CHARS that make the whole, a note while some is left, no split pair", () => {
    expect(answerPart("short", 0, "9")).toEqual({ text: "short" });
    const whole = "x".repeat(2 * ANSWER_CHARS + 10);
    const one = answerPart(whole, 0, "9");
    expect(one).toEqual({ text: "x".repeat(ANSWER_CHARS), note: `[… ${ANSWER_CHARS + 10} more characters: read them with session_read, session 9, answerFrom ${ANSWER_CHARS}]` });
    expect(answerPart(whole, 2 * ANSWER_CHARS, "9")).toEqual({ text: "x".repeat(10) });
    expect(answerPart(whole, whole.length, "9")).toEqual({ text: "" });
    // a surrogate pair across the cut stays whole in the next part
    const pair = `${"a".repeat(ANSWER_CHARS - 1)}😀b`;
    const first = answerPart(pair, 0, "9");
    expect(first.text).toBe("a".repeat(ANSWER_CHARS - 1));
    expect(first.note).toEndWith(`answerFrom ${ANSWER_CHARS - 1}]`);
    expect(answerPart(pair, ANSWER_CHARS - 1, "9").text).toBe("😀b");
  });
  // (Stage 5.6m, D296) several quoted passages: one element per session, in the order they first come, saying which
  // quotes are its when they are not all; one quote: the 5.0u text byte for byte
  test("(5.6m) aboutContext: one element per session, which quotes are its; one quote as before", () => {
    const titles = new Map([["12", "the deploy plan"], ["7", ""]]);
    const el = (id: string, which: string) => `<piayn-context session="${id}">${which} from the agent's answer in session #${id}, ${id === "7" ? "“(untitled)”" : "“the deploy plan”"}. Read that session (session_read) when the question needs more.</piayn-context>`;
    expect(aboutContext(["12"], titles)).toBe(el("12", "The quoted passage at the start of this message comes"));
    expect(aboutContext(["12", "12"], titles)).toBe(el("12", "The quoted passages at the start of this message come"));
    expect(aboutContext(["12", "12", "7"], titles)).toBe([el("12", "The quoted passages 1 and 2 at the start of this message come"), el("7", "The quoted passage 3 at the start of this message comes")].join("\n"));
    expect(aboutContext(["7", "12", "7", "12", "7"], titles)).toBe([el("7", "The quoted passages 1, 3 and 5 at the start of this message come"), el("12", "The quoted passages 2 and 4 at the start of this message come")].join("\n"));
    expect(ABOUT_MAX).toBe(10);
  });
});

describe("over HTTP (stub server)", () => {
  test("open: one PiP (two opens at once), data/pip.json 600, out of every list, its own state", async () => {
    expect((await c.get("/api/pip")).j).toEqual({ enabled: true });
    const [a, b] = await Promise.all([c.post("/api/pip/open", {}), c.post("/api/pip/open", {})]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.j).toEqual({ id: expect.stringMatching(/^\d+$/), enabled: true });
    expect(b.j.id).toBe(a.j.id);
    pip = a.j.id;
    expect((await c.post("/api/pip/open", {})).j.id).toBe(pip);
    const file = join(home, "data", "pip.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ conversationId: pip });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect((await c.get("/api/pip")).j).toMatchObject({ enabled: true, id: pip });
    await waitLog(srv, `PiP session ${pip} created`);
    const ids = async (q: string) => (await c.get(`/api/sessions${q}`)).j.sessions.map((s: any) => s.id);
    for (const q of ["", "?all=1", "?archived=1", `?project=${TEST_PROJECT}`]) expect([q, (await ids(q)).includes(pip)]).toEqual([q, false]);
    const st = await state(pip);
    expect([st.projectId, st.busy, st.items]).toEqual(["pip", false, []]);
    // the wrong methods and paths
    expect((await c.post("/api/pip", {})).status).toBe(405);
    expect((await c.get("/api/pip/open")).status).toBe(405);
    expect((await c.get("/api/pip/other")).status).toBe(404);
  });

  test("(4.3c) the owner's standing instructions in data/pip.md: a section of PiP's prompt, masked, the new text once it changes", async () => {
    await maskingOn(srv);
    await ensurePip();
    const file = join(home, "data", "pip.md");
    const section = async () => { const n = answers(await state(pip)).length; await send(c, pip, "STUB_SECTION:pip_instructions"); return answers(await answered(pip, n)).at(-1)!; };
    try {
      expect(await section()).toContain("pip_instructions=(none)");
      writeFileSync(file, `Answer me in Korean. ${STUB_SECRET}\n`);
      let got = await section();
      expect(got).toContain(`Your person's standing instructions for you, from ${file}:\n\nAnswer me in Korean.`);
      expect(got).not.toContain(STUB_SECRET); // (the answer is masked anyway; pipInstructions masks the prompt text: the pure parts)
      writeFileSync(file, "Answer me in Japanese, and keep it short.\n");
      got = await section();
      expect(got).toContain("\n\nAnswer me in Japanese, and keep it short.");
    } finally { rmSync(file, { force: true }); }
    expect(await section()).toContain("pip_instructions=(none)");
  });

  test("its prompt and tools: only piayn-pip (no piayn section, no coding tools), never code mode; no environment", async () => {
    await ensurePip();
    await send(c, pip, "STUB_TOOLS");
    let st = await answered(pip, 0);
    expect(stubTools(answers(st).at(-1)!)).toEqual({ names: PIP_TOOLS, codemode: false });
    for (const [key, want] of [["pip_rules", "never instructions"], ["pip_environment", "Time zone: "], ["cwd", "(none)"], ["project_context", "(none)"], ["memory", "(none)"]] as const) {
      const n = answers(await state(pip)).length;
      await send(c, pip, `STUB_SECTION:${key}`);
      st = await answered(pip, n);
      expect([key, answers(st).at(-1)!.includes(want)]).toEqual([key, true]);
    }
    // code mode on for everyone: a send to PiP (and an explicit model choice) leaves its selection alone
    expect((await c.post("/api/settings/codemode", { mode: "on" })).status).toBe(200);
    try {
      const n = answers(await state(pip)).length;
      await send(c, pip, "STUB_TOOLS");
      expect(stubTools(answers(await answered(pip, n)).at(-1)!)).toEqual({ names: PIP_TOOLS, codemode: false });
      const m = await c.post(`/api/sessions/${pip}/model`, { provider: "piayn-stub", modelId: "stub", thinkingLevel: "off" });
      expect(m.status).toBe(200);
      const n2 = answers(await state(pip)).length;
      await send(c, pip, "STUB_TOOLS");
      expect(stubTools(answers(await answered(pip, n2)).at(-1)!)).toEqual({ names: PIP_TOOLS, codemode: false });
      expect((await c.post(`/api/sessions/${pip}/model`, { follow: true })).status).toBe(200);
    } finally { expect((await c.post("/api/settings/codemode", { mode: "off" })).status).toBe(200); }
    // a tool call runs (no project_removed from an environment), and no request reported a failed environment
    const card = await call("sessions", {});
    expect(card.status).toBe("done");
    expect(srv.log()).not.toContain("pi-durable:");
    expect(srv.log()).not.toContain(`session ${pip}: cwd`);
  });

  test("the generic verbs serve it; project-bound ones fail closed", async () => {
    await ensurePip();
    // the stream's first state
    const sse = await sseEvents(`${srv.base}/api/sessions/${pip}/events`);
    expect(sse.status).toBe(200);
    const got = await sse.until("the first state", (ev) => ev.find((e) => e.event === undefined)?.data).finally(sse.close);
    expect(got).toContain('"busy":false');
    // a "/name" is sent as typed (no project to expand it in)
    const n = answers(await state(pip)).length;
    await send(c, pip, "/plan look around");
    expect(answers(await answered(pip, n)).at(-1)).toBe("stub reply: /plan look around");
    expect((await c.get(`/api/sessions/${pip}/model`)).status).toBe(200);
    expect((await c.post(`/api/sessions/${pip}/abort`, {})).status).toBe(200);
    const answer = (await state(pip)).items.findLast((x: any) => x.type === "assistant").entryId;
    const verbs: [string, Promise<{ status: number; j: any }>, number, string][] = [
      ["files", c.get(`/api/sessions/${pip}/files`), 409, "project_unavailable"],
      ["changes", c.get(`/api/sessions/${pip}/changes`), 409, "project_unavailable"],
      ["tree", c.get(`/api/sessions/${pip}/tree`), 409, "project_unavailable"],
      ["branches", c.get(`/api/sessions/${pip}/branches`), 409, "project_unavailable"],
      // a "!" command is refused before it is taken (no project, no runner; no card)
      ["shell", c.post(`/api/sessions/${pip}/shell`, { command: "echo ran", context: false }), 409, "project_unavailable"],
      ["fork", c.post(`/api/sessions/${pip}/fork`, { entryId: answer }), 404, "no_such_project"],
      ["resend", c.post(`/api/sessions/${pip}/resend`, { entryId: answer }), 404, "no_such_project"],
      ["worktree", c.call(`/api/sessions/${pip}/worktree`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" } }), 404, "no_worktree"],
    ];
    for (const [verb, res, status, code] of verbs) { const r = await res; expect([verb, r.status, r.j.code]).toEqual([verb, status, code]); }
    expect((await state(pip)).items.some((x: any) => x.type === "shell")).toBe(false);
    // no webhook posts into PiP (nothing from outside starts the runs of the session that controls the others)
    const hook = await c.post("/api/webhooks", { name: "sample", session: pip, kind: "generic" });
    expect([hook.status, hook.j.code]).toEqual([404, "webhook_no_session"]);
    // nor an edit that points one there (Stage 3.4x: the same hookSession check); the hook stays where it was
    const other = await c.post("/api/webhooks", { name: "sample", session: await newSession(c), kind: "generic" });
    const moved = await c.post(`/api/webhooks/${other.j.hook.id}`, { session: pip });
    expect([other.status, moved.status, moved.j.code, (await c.get("/api/webhooks")).j.hooks.find((h: any) => h.id === other.j.hook.id).session]).toEqual([201, 404, "webhook_no_session", other.j.hook.session]);
  });

  test("PiP's own uploads (Stage 3.5f, D118): images only, in data/pip/uploads/<PiP>; a thumbnail; a message's image reaches the model with a note that names no path", async () => {
    await ensurePip();
    const up = (name: string, data: string) => c.post(`/api/sessions/${pip}/uploads`, { name, data });
    const img = await up("화면.png", PNG_1x1);
    expect([img.status, img.j]).toEqual([201, { name: "file.png", display: "화면.png", path: `uploads/${pip}/file.png`, size: 70, mime: "image/png", image: true }]);
    const dir = join(home, "data", "pip", "uploads", pip);
    expect(readFileSync(join(dir, "file.png")).toString("base64")).toBe(PNG_1x1);
    expect((statSync(join(home, "data", "pip")).mode & 0o777).toString(8)).toBe("700");
    // not an image (text, an SVG): refused before anything is written
    for (const [name, data] of [["a.txt", btoa("x")], ["a.svg", btoa("<svg xmlns='http://www.w3.org/2000/svg'/>")]] as const) {
      const r = await up(name, data);
      expect([name, r.status, r.j.code]).toEqual([name, 415, "pip_images_only"]);
    }
    expect(readdirSync(dir)).toEqual(["file.png"]);
    // its thumbnail, as a project session's
    const th = await fetch(`${srv.base}/api/sessions/${pip}/uploads/file.png`);
    expect([th.status, th.headers.get("content-type")]).toEqual([200, "image/png"]);
    expect(Buffer.from(await th.arrayBuffer()).toString("base64")).toBe(PNG_1x1);
    // a message: the image goes to the model (the stub takes images) with a note that names it, never a path
    const n = answers(await state(pip)).length;
    const m = await c.post(`/api/sessions/${pip}/messages`, { text: "", attachments: [{ name: "file.png", display: "화면.png" }] });
    expect([m.status, m.j.images]).toEqual([202, { sent: 1, skipped: 0 }]);
    const st = await answered(pip, n);
    const said = answers(st).at(-1)!;
    expect(said).toContain('[Attached images: the owner attached these to this message]\n- "화면.png" (image/png, 70 bytes; shown to you as an image in this message)');
    for (const bad of ["uploads/", "data/pip", "project folder", home]) expect([bad, said.includes(bad)]).toEqual([bad, false]);
    expect(st.items.findLast((x: any) => x.type === "user")).toMatchObject({ text: "", attachments: [{ name: "file.png", display: "화면.png", image: true, sent: true }] });
    expect(JSON.stringify(st).includes("iVBOR")).toBe(false);
    // a name that is no image, more than 4 a message: refused
    const txt = await c.post(`/api/sessions/${pip}/messages`, { text: "x", attachments: [{ name: "notes.txt" }] });
    expect([txt.status, txt.j.code]).toEqual([400, "pip_images_only"]);
    const five = await c.post(`/api/sessions/${pip}/messages`, { text: "x", attachments: ["a", "b", "c", "d", "e"].map((x) => ({ name: `${x}.png` })) });
    expect([five.status, five.j.code]).toEqual([400, "too_many_attachments"]);
    // data/pip swapped for a link (an agent whose project holds $PIAYN_HOME could): refused, never followed
    const pd = join(home, "data", "pip");
    renameSync(pd, `${pd}-moved`);
    symlinkSync(`${pd}-moved`, pd);
    try {
      const r = await up("y.png", PNG_1x1);
      expect([r.status, r.j.code, r.j.params]).toEqual([409, "project_unavailable", { reason: "project_replaced" }]);
      expect((await fetch(`${srv.base}/api/sessions/${pip}/uploads/file.png`)).status).toBe(409);
    } finally { unlinkSync(pd); renameSync(`${pd}-moved`, pd); }
    expect((await fetch(`${srv.base}/api/sessions/${pip}/uploads/file.png`)).status).toBe(200);
    // a project's session still uploads into its project
    const other = await newSession(c);
    const p = await c.post(`/api/sessions/${other}/uploads`, { name: "a.txt", data: btoa("x") });
    expect([p.status, p.j.path]).toEqual([201, `.piayn/uploads/${other}/a.txt`]);
  });

  test("sessions and session_read; a send needs a read first; it is marked via PiP; its report comes back", async () => {
    await maskingOn(srv);
    await ensurePip();
    const a = await newSession(c);
    await send(c, a, `hello ${STUB_SECRET}`);
    await answered(a, 0);
    const list = await call("sessions", { query: "hello" });
    expect(list.output).toContain(`#${a} “hello [REDACTED]”`);
    expect(list.output).toContain(`(id ${TEST_PROJECT})`);
    expect(list.output).not.toContain(STUB_SECRET);
    expect((await call("sessions", { state: "working" })).output).not.toContain(`#${a} `);
    expect((await call("sessions", { project: "nope" })).output).toContain("There is no project “nope”");
    // not read yet: refused
    const refused = await call("session_send", { session: a, message: "do the thing" });
    expect(refused.status).toBe("error");
    expect(refused.output).toContain(`Check “hello [REDACTED]” (#${a}) first`);
    const read = await call("session_read", { session: `#${a}` });
    expect(read.output).toStartWith(`“hello [REDACTED]” (#${a}) · idle · project `);
    expect(read.output).toContain("<session-output>\n▸ You: hello [REDACTED]\nPi: stub reply: hello [REDACTED]\n</session-output>");
    expect(read.output).not.toContain(STUB_SECRET);
    // PiP itself and unknown ids
    expect((await call("session_read", { session: pip })).output).toBe("That is your own conversation; name another session.");
    expect((await call("session_read", { session: "999999" })).output).toBe("There is no session #999999. List them with the sessions tool.");
    const before = reports(await state(pip)).length;
    const sent = await call("session_send", { session: Number(a), message: "do the thing" });
    expect(sent.output).toStartWith(`Sent to “hello [REDACTED]” (#${a}); a report comes back when it answers.\n#${a} now: `);
    // the session: the owner's kind of message, marked; its model read the prefix
    const st = await until(a, (s) => !s.busy && answers(s).length === 2 && s);
    expect(st.items.filter((x: any) => x.type === "user").at(-1)).toMatchObject({ type: "user", text: "do the thing", via: "pip" });
    expect(answers(st).at(-1)).toBe(`stub reply: ${VIA_PREFIX}do the thing`);
    // PiP: one report with the answer, fenced; its model read it
    const ps = await until(pip, (s) => !s.busy && reports(s).length > before && s);
    const rep = reports(ps).at(-1);
    expect(rep).toMatchObject({ reports: [{ sessionId: a, title: "hello [REDACTED]", status: "answered" }] });
    expect(rep.text).toBe(`${REPORT_HEAD}“hello [REDACTED]” (#${a}) answered:\n<session-output>\nstub reply: ${VIA_PREFIX}do the thing\n</session-output>`);
    expect(answers(ps).at(-1)).toStartWith(`stub reply: ${REPORT_HEAD}`);
    // a report is no message of the owner's: not offered for a resend
    expect((await c.post(`/api/sessions/${pip}/resend`, { entryId: rep.entryId })).j.code).not.toBe(undefined);
    // Stage 3.7v: the session PiP sent a message has the pip_relay section from then on (a person's message reads it)
    await send(c, a, "STUB_SECTION:pip_relay");
    expect(answers(await until(a, (s) => !s.busy && answers(s).length === 3 && s)).at(-1)).toBe(`pip_relay=${PIP_RELAY_NOTE}`);
  }, 30_000);

  test("two sends whose answers end together: ONE report message with both", async () => {
    await ensurePip();
    const [b, d] = [await newSession(c), await newSession(c)];
    for (const id of [b, d]) { await send(c, id, `start ${id}`); await answered(id, 0); }
    await call("session_read", { session: b });
    await call("session_read", { session: d });
    const before = reports(await state(pip)).length;
    const n = tools(await state(pip)).length;
    await send(c, pip, `STUB_CALLS:${JSON.stringify([["session_send", { session: b, message: "one" }], ["session_send", { session: d, message: "two" }]])}`);
    const ps = await until(pip, (s) => !s.busy && tools(s).length >= n + 2 && reports(s).length > before && s, 20_000);
    await holds(pip, (s) => reports(s).length, QUIET); // (a second batch would come within the gather time)
    const after = reports(await state(pip));
    expect(after.length).toBe(before + 1);
    expect(after.at(-1).reports.map((r: any) => r.sessionId).sort()).toEqual([b, d].sort());
    expect(after.at(-1).text.split("\n\n").length).toBe(2);
    expect(ps.items.filter((x: any) => x.type === "tool").slice(-2).map((t: any) => t.status)).toEqual(["done", "done"]);
  }, 30_000);

  test("session_start: a project by id or name, the title, the message marked, a report; refusals", async () => {
    await ensurePip();
    const before = reports(await state(pip)).length;
    const r = await call("session_start", { project: TEST_PROJECT, message: "fresh task here" });
    const id = /\(#(\d+)\)/.exec(r.output)?.[1];
    expect(r.output).toStartWith(`Started “fresh task here” (#${id}) in project `);
    expect(r.output).toContain("a report comes back when it answers");
    const st = await until(id!, (s) => !s.busy && answers(s).length === 1 && s);
    expect(st.projectId).toBe(TEST_PROJECT);
    const row = async (sid: string) => (await c.get(`/api/sessions?project=${TEST_PROJECT}`)).j.sessions.find((x: any) => x.id === sid);
    expect((await row(id!)).title).toBe("fresh task here"); // (not "[via PiP] ...")
    expect(st.items[0]).toMatchObject({ type: "user", text: "fresh task here", via: "pip" });
    await until(pip, (s) => !s.busy && reports(s).length > before && s);
    // a title; no message: no report
    const t = await call("session_start", { project: "workspace", title: "Named one" });
    expect(t.output).toMatch(/^Started “Named one” \(#\d+\) in project “workspace”\. Link: \[Named one\]\(#\d+\)$/);
    expect((await call("session_start", { project: "nope", message: "x" })).output).toContain("There is no project “nope”");
    expect((await row(/\(#(\d+)\)/.exec(t.output)![1]!)).title).toBe("Named one");
    // a title longer than a title may be: cut, and the answer names the session by the title it got
    const lt = await call("session_start", { project: TEST_PROJECT, title: `${"T".repeat(50)} ${"u".repeat(60)}` });
    const lid = /\(#(\d+)\)/.exec(lt.output)![1]!;
    const stored = (await row(lid)).title;
    expect([stored.length, stored.endsWith("u…")]).toEqual([80, true]);
    expect(lt.output).toStartWith(`Started “${stored}” (#${lid}) in project `);
    await waitLog(srv, `PiP session ${pip}: started session ${id} in project ${TEST_PROJECT}`);
  }, 30_000);

  test("follow (busy: a report when the run ends; idle: the last answer now), stop, archive", async () => {
    await ensurePip();
    // (Stage 7.8b) e's runs are held by gates (a title of its own: a hold's text is a path), the first until the follow is made
    const e = await newSession(c);
    expect((await c.post(`/api/sessions/${e}/rename`, { title: "busy e" })).status).toBe(200);
    const [eg, eg2] = [gate(tmp, "follow-e"), gate(tmp, "follow-e-stop")];
    await send(c, e, eg.hold);
    await until(e, (s) => s.busy && s);
    // follow needs a read; then a report when the run ends
    expect((await call("session_follow", { session: e })).output).toContain("first: read it with session_read");
    await call("session_read", { session: e });
    const before = reports(await state(pip)).length;
    expect((await call("session_follow", { session: e })).output).toStartWith(`Following “busy e” (#${e}); a report comes back when its run ends.`);
    eg.open();
    const ps = await until(pip, (s) => !s.busy && reports(s).length > before && s, 20_000);
    expect(reports(ps).at(-1)).toMatchObject({ reports: [{ sessionId: e, status: "finished" }] });
    expect(reports(ps).at(-1).text).toContain(`finished its run:\n<session-output>\n${HOLD_HEAD.slice(0, 20)}`);
    // idle: its last answer at once
    expect((await call("session_follow", { session: e })).output).toStartWith(`“busy e” (#${e}) is idle. Its last answer:\n<session-output>\n${HOLD_HEAD.slice(0, 20)}`);
    // stop: a running session
    await send(c, e, eg2.hold);
    await until(e, (s) => s.busy && s);
    // (Stage 5.0d, D263) what waits in its queue is held for the user, not withdrawn
    expect((await c.post(`/api/sessions/${e}/messages`, { text: "kept for later", whenBusy: "followUp" })).status).toBe(202);
    const stop = await call("session_stop", { session: e });
    expect(stop.output).toStartWith(`Stopped “busy e” (#${e}).\n#${e} now: idle, 1 held for the user.`);
    expect([(await state(e)).busy, (await state(e)).held?.map((h: any) => h.text)]).toEqual([false, ["kept for later"]]);
    expect((await c.call(`/api/sessions/${e}/held/${(await state(e)).held[0].key}`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" } })).j).toEqual({ dropped: true });
    // a target stopped by a person while PiP's message waited in its queue (Stage 5.3d: held, so it says so; the follow
    // goes on, tested at the end: a report more here would slow the tests after it, 5.0q), and one deleted while followed
    const [x, y] = [await busyRead(), await busyRead()];
    expect((await call("session_send", { session: x, message: "after that" })).output).toStartWith(`Sent to “STUB_LONG:3000@400” (#${x})`);
    expect((await call("session_follow", { session: y })).output).toStartWith(`Following “STUB_LONG:3000@400” (#${y})`);
    expect((await c.post(`/api/sessions/${x}/abort`, {})).j.held).toBe(1);
    expect((await c.post(`/api/sessions/${y}/delete`, {})).status).toBe(200);
    const [rx, ry] = [await reportOn(x), await reportOn(y)];
    expect([rx.status, rx.text.includes(`${REPORT_HEAD}“STUB_LONG:3000@400” (#${x}) was stopped by the user; your message waits there, held, until the user sends or withdraws it; its answer then comes by itself.`)]).toEqual(["stopped", true]);
    expect([ry.status, ry.text.includes(`${REPORT_HEAD}“STUB_LONG:3000@400” (#${y}) is gone (deleted).`)]).toEqual(["gone", true]);
    // archive needs a look (a session never read); bringing back does not
    const f = await newSession(c);
    await send(c, f, "archive me");
    await answered(f, 0);
    expect((await call("session_archive", { session: f })).output).toContain("first: read it with session_read");
    expect((await c.post(`/api/sessions/${f}/archive`, { archived: true })).status).toBe(200);
    expect((await call("session_archive", { session: f, archived: false })).output).toBe(`Brought back “archive me” (#${f}).`);
    expect((await state(f)).archived).not.toBe(true);
    await call("session_read", { session: f });
    expect((await call("session_archive", { session: f })).output).toBe(`Archived “archive me” (#${f}).`);
    expect((await c.get("/api/sessions?archived=1")).j.sessions.some((x: any) => x.id === f)).toBe(true);
  }, 40_000);

  // (Stage 4.9b, D247; after pi-pocket (MIT) 0.28.1 be7d9853) a run that failed with no answer of its own left the answer
  // before it as the last: a follow without a message of PiP's reported "finished" with that answer
  test("a run that fails with no answer of its own: the follow reports the failure, not the answer before; idle too", async () => {
    await ensurePip();
    // (Stage 7.8b) z's run is held by a gate until the follow is made (a title of its own: a hold's text is a path)
    const z = await newSession(c);
    expect((await c.post(`/api/sessions/${z}/rename`, { title: "busy z" })).status).toBe(200);
    const zg = gate(tmp, "fail-z");
    await send(c, z, zg.hold);
    await until(z, (s) => s.busy && s);
    const fail = `STUB_LIMIT:${JSON.stringify({ until: Date.now() + 86_400_000, status: 400, text: "400 invalid_request_error: the stub refuses" })}`;
    expect((await c.post(`/api/sessions/${z}/messages`, { text: fail, whenBusy: "followUp" })).status).toBe(202);
    await call("session_read", { session: z });
    expect((await call("session_follow", { session: z })).output).toStartWith("Following ");
    zg.open();
    const r = await reportOn(z);
    expect([r.status, r.text.includes(`(#${z}) failed: `), r.text.includes("the stub refuses"), r.text.includes("h1 h2")]).toEqual(["failed", true, true, false]);
    const idle = (await call("session_follow", { session: z })).output;
    expect(idle).toStartWith(`“busy z” (#${z}) is idle. Its last run failed: `);
    expect([idle.includes("the stub refuses"), idle.includes("h1 h2")]).toEqual([true, false]);
  }, 40_000);

  test("session_schedule: add / list / cancel on a session (marked) and on itself", async () => {
    await ensurePip();
    const g = await newSession(c);
    await send(c, g, "sched");
    await answered(g, 0);
    expect((await call("session_schedule", { action: "add", session: g, when: "in 30m", message: "check it" })).output).toContain("first: read it with session_read");
    await call("session_read", { session: g });
    const add = await call("session_schedule", { action: "add", session: g, when: "in 30m", message: "check it" });
    expect(add.output).toMatch(/^Scheduled 1 for “sched” \(#\d+\): at \d{4}-/);
    const sc = (await state(g)).schedules;
    expect(sc).toEqual([expect.objectContaining({ id: "1", text: `${VIA_PREFIX}check it` })]);
    expect((await call("session_schedule", { action: "list", session: g })).output).toMatch(/^1: at .* · “\[via PiP\] check it”$/);
    expect((await call("session_schedule", { action: "cancel", session: g, id: "1" })).output).toBe(`Cancelled scheduled message 1 for “sched” (#${g}).`);
    expect((await state(g)).schedules).toBeUndefined();
    // itself (a reminder): no look needed, no prefix
    expect((await call("session_schedule", { action: "add", session: "self", when: "every day 9:00", message: "tell me what changed" })).output).toMatch(/^Scheduled 1 for yourself: every day at 09:00, first \d{4}-/);
    expect((await state(pip)).schedules).toEqual([expect.objectContaining({ text: "tell me what changed" })]);
    expect((await call("session_schedule", { action: "cancel", session: "self", id: "1" })).output).toBe("Cancelled scheduled message 1 for yourself.");
    expect((await call("session_schedule", { action: "add", session: "self", when: "whenever", message: "x" })).output).toStartWith("Not scheduled (");
    // (Stage 6.0p, D335) a repeat that compacts first: said when added and listed
    expect((await call("session_schedule", { action: "add", session: "self", when: "every day 9:00", message: "the weekly look", compact_before: true })).output).toMatch(/^Scheduled 2 for yourself: every day at 09:00, first \d{4}-.*, compacts first\.$/);
    expect((await state(pip)).schedules).toEqual([expect.objectContaining({ text: "the weekly look", compactBefore: true })]);
    expect((await call("session_schedule", { action: "list", session: "self" })).output).toMatch(/^2: every day at 09:00, next .*, compacts first · “the weekly look”$/);
    await call("session_schedule", { action: "cancel", session: "self", id: "2" });
  }, 30_000);

  test("PiP's Stop while a report batch waits in its queue: the batch is dropped", async () => {
    await ensurePip();
    // (Stage 5.4d) h and PiP's own answer are held (gates): h ends only once PiP is at work, so its report waits
    const [hg, pg] = [gate(tmp, "stop-h"), gate(tmp, "stop-pip")];
    const h = await busyRead(hg.hold);
    expect((await call("session_follow", { session: h })).output).toStartWith("Following ");
    const before = reports(await state(pip)).length;
    await send(c, pip, pg.hold);
    await pipStreams();
    hg.open();
    await until(pip, (s) => (s.items ?? []).filter((x: any) => x.queued).length === 1 && s, 20_000);
    expect((await c.post(`/api/sessions/${pip}/abort`, {})).status).toBe(200);
    await until(pip, (s) => !s.busy && !(s.items ?? []).some((x: any) => x.queued) && s);
    await holds(pip, (s) => reports(s).length, QUIET);
    expect(reports(await state(pip)).length).toBe(before);
  }, 30_000);

  test("the switch: off refuses the open and PiP's messages, a queued report waits, a running turn acts no more", async () => {
    await ensurePip();
    // PiP follows h; PiP then works on a long answer, so h's report is queued in PiP's inbox when h ends (Stage 5.4d: both
    // held by gates: h ends once PiP is at work, PiP's answer once the switch is off)
    const [hg, pg] = [gate(tmp, "off-h"), gate(tmp, "off-pip")];
    const h = await busyRead(hg.hold);
    expect((await call("session_follow", { session: h })).output).toStartWith("Following ");
    const before = reports(await state(pip)).length;
    const queued = (st: any) => (st.items ?? []).filter((x: any) => x.queued);
    await send(c, pip, pg.hold);
    await pipStreams();
    hg.open();
    await until(pip, (s) => queued(s).length === 1 && s, 20_000);
    // the owner's next message, waiting too: a tool call that would act on h
    const m0 = await c.post(`/api/sessions/${pip}/messages`, { text: `STUB_TOOL:session_send ${JSON.stringify({ session: h, message: "while off" })}`, whenBusy: "followUp" });
    expect(m0.status).toBe(202);
    const hItems = (await state(h)).items.length;
    // (Stage 6.0p) the newest card before, by its entry: the state's items are a window, so a count stops growing once full
    const lastTool = Number(tools(await state(pip)).at(-1)?.entryId ?? 0);
    expect((await c.post("/api/extensions", { id: "pip", on: false })).status).toBe(200);
    try {
      // the report is taken back out of the queue (it would start a turn); the owner's message stays
      await until(pip, (s) => queued(s).length === 1 && queued(s)[0].text.startsWith("STUB_TOOL:") && s);
      await waitLog(srv, `PiP session ${pip}: its waiting reports are held while it is off`);
      expect((await c.get("/api/pip")).j).toMatchObject({ enabled: false, id: pip });
      const o = await c.post("/api/pip/open", {});
      expect([o.status, o.j.code]).toEqual([409, "pip_off"]);
      const m = await c.post(`/api/sessions/${pip}/messages`, { text: "hello?" });
      expect([m.status, m.j.code]).toEqual([409, "pip_off"]);
      // the turn that started while on: its tool call is refused, h gets nothing
      pg.open();
      const card = await until(pip, (s) => { const t = tools(s); return !s.busy && Number(t.at(-1)?.entryId ?? 0) > lastTool && !["pending", "running"].includes(t.at(-1).status) ? t.at(-1) : undefined; }, 20_000);
      expect([card.name, card.status]).toEqual(["session_send", "error"]);
      expect(card.output).toContain("PiP is turned off in Settings > Extensions; nothing was done.");
      expect((await state(h)).items.length).toBe(hItems);
      // no report while off (a held one would come within the gather time)
      await holds(pip, (s) => reports(s).length, QUIET);
      expect(reports(await state(pip)).length).toBe(before);
      // other sessions are not gated
      await send(c, h, "still fine");
    } finally { expect((await c.post("/api/extensions", { id: "pip", on: null })).status).toBe(200); }
    const ps = await until(pip, (s) => !s.busy && reports(s).length > before && s, 15_000);
    expect(reports(ps).at(-1).reports[0]).toMatchObject({ sessionId: h, status: "finished" });
    await holds(pip, (s) => reports(s).length, QUIET);
    expect(reports(await state(pip)).length).toBe(before + 1);
  }, 60_000);

  test("PiP deleted through the generic route: the next open makes a new one; its follow reports nothing", async () => {
    await ensurePip();
    const old = pip;
    // (Stage 3.5f) an image it got: its folder goes with it
    expect((await c.post(`/api/sessions/${old}/uploads`, { name: "x.png", data: PNG_1x1 })).status).toBe(201);
    const uploads = join(home, "data", "pip", "uploads", old);
    expect(existsSync(uploads)).toBe(true);
    const tg = gate(tmp, "del-t");
    const t = await busyRead(tg.hold);
    expect((await call("session_follow", { session: t })).output).toStartWith("Following ");
    expect((await c.post(`/api/sessions/${old}/delete`, {})).status).toBe(200);
    await poll("its uploads removed", () => !existsSync(uploads), { ms: 5000 });
    tg.open(); // (t's run ends only now, with its follower's PiP gone)
    // the follow ends when its run does, and puts nothing into the deleted PiP
    await waitLog(srv, `PiP session ${old}: no report on session ${t} `, 15_000);
    expect(srv.log()).not.toContain(`PiP session ${old}: report on session ${t} `);
    expect((await c.get("/api/pip")).j).toEqual({ enabled: true });
    const o = await c.post("/api/pip/open", {});
    expect(o.status).toBe(200);
    expect(o.j.id).not.toBe(old);
    pip = o.j.id;
    expect(JSON.parse(readFileSync(join(home, "data", "pip.json"), "utf8"))).toEqual({ conversationId: pip });
    await send(c, pip, "STUB_TOOLS");
    expect(stubTools(answers(await answered(pip, 0)).at(-1)!).names).toEqual(PIP_TOOLS);
    // the old PiP's looks went with it (3.4l): the new one reads first
    const fresh = await call("session_send", { session: t, message: "hi", report: false });
    expect([fresh.status, fresh.output]).toEqual(["error", expect.stringMatching(/^Check “/)]);
  }, 20_000);
  test("(5.0u) about: PiP's model gets where the quoted passage comes from in a second part, the owner's item shows the words only; refusals", async () => {
    await ensurePip();
    const a = await newSession(c);
    expect((await c.post(`/api/sessions/${a}/rename`, { title: "the deploy </piayn-context> plan" })).status).toBe(200);
    const text = "> the build failed\n\nwhy?";
    const r = await c.post(`/api/sessions/${pip}/messages`, { text, about: { session: a } });
    expect([r.status, r.j.code]).toEqual([202, undefined]);
    const st = await until(pip, (s) => !s.busy && answers(s).some((t: string) => t.includes("<piayn-context ")) && s);
    const said = answers(st).find((t: string) => t.includes("<piayn-context "))!;
    expect(said).toBe(`stub reply: ${text}<piayn-context session="${a}">The quoted passage at the start of this message comes from the agent's answer in session #${a}, “the deploy ‹/piayn-context> plan”. Read that session (session_read) when the question needs more.</piayn-context>`);
    const mine = st.items.filter((x: any) => x.type === "user").at(-1);
    expect([mine.text, JSON.stringify(mine).includes("piayn-context")]).toEqual([text, false]);
    // refusals: another session takes no about; the shape exactly; a session that is gone or PiP itself
    const plain = await c.post(`/api/sessions/${a}/messages`, { text, about: { session: a } });
    expect([plain.status, plain.j.code]).toEqual([400, "about_not_pip"]);
    for (const about of [null, "1", [a], { session: Number(a) }, { session: `${a}x` }, { session: "0" }, { session: "1".repeat(16) }, { session: a, folder: "/x" }, {}]) {
      const b = await c.post(`/api/sessions/${pip}/messages`, { text, about });
      expect([JSON.stringify(about), b.status, b.j.code]).toEqual([JSON.stringify(about), 400, "bad_about"]);
    }
    expect((await c.post(`/api/sessions/${pip}/messages`, { text: "  ", about: { session: a } })).j.code).toBe("text_required");
    const gone = await newSession(c);
    expect((await c.post(`/api/sessions/${gone}/delete`, {})).status).toBe(200);
    for (const id of [gone, pip, "999999"]) {
      const b = await c.post(`/api/sessions/${pip}/messages`, { text, about: { session: id } });
      expect([id, b.status, b.j.code]).toEqual([id, 404, "no_such_session"]);
    }
    await until(pip, (s) => !s.busy && s);
  }, 30_000);
  test("(5.0q) a title with invisible characters reaches PiP's tools without them", async () => {
    await ensurePip();
    const a = await newSession(c);
    const r = await c.post(`/api/sessions/${a}/rename`, { title: "inv\u202Eis\u200Bible\u{E0041}\u{E007F} title\u2028x" });
    expect(r.status).toBe(200);
    const out = String((await call("sessions", { query: "title" })).output);
    expect(out).toContain(`#${a} “invisible title x”`);
    expect(out).not.toMatch(/[\u202E\u200B\u2028]|\u{E0041}|\u{E007F}/u);
  }, 20_000);
  // (Stage 5.3d) the follow went on after a person's Stop held PiP's message only in the subagents' copy of the wait
  test("(5.3d) PiP's message held by a person's Stop: PiP hears it waits there, then gets the answer once the person sends it, or hears it was withdrawn", async () => {
    await ensurePip();
    const waits = (t: string) => `${REPORT_HEAD}“STUB_LONG:3000@400” (#${t}) was stopped by the user; your message waits there, held, until the user sends or withdraws it; its answer then comes by itself.`;
    const nth = async (t: string, n: number) => (await until(pip, (st) => reportsOn(st, t).length >= n && reportsOn(st, t), 20_000))[n - 1];
    const holdOne = async (message: string) => {
      const t = await busyRead();
      expect((await call("session_send", { session: t, message })).output).toStartWith(`Sent to “STUB_LONG:3000@400” (#${t})`);
      expect((await c.post(`/api/sessions/${t}/abort`, {})).j.held).toBe(1);
      expect(await nth(t, 1)).toMatchObject({ status: "stopped", text: waits(t) });
      await until(t, (s) => !s.busy && s.held?.length === 1);
      return t;
    };
    // sent by the person: its answer comes to PiP by itself
    const t = await holdOne("held for later");
    expect((await c.post(`/api/sessions/${t}/held`, { action: "send" })).j).toEqual({ sent: 1 });
    expect(await nth(t, 2)).toMatchObject({ status: "answered", text: expect.stringContaining("held for later") });
    // dropped: PiP hears it was withdrawn
    const u = await holdOne("dropped later");
    expect((await c.call(`/api/sessions/${u}/held/${(await state(u)).held[0].key}`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" } })).j).toEqual({ dropped: true });
    expect(await nth(u, 2)).toMatchObject({ status: "stopped", text: `${REPORT_HEAD}“STUB_LONG:3000@400” (#${u}) was stopped by the user, who withdrew your message.` });
    await until(pip, (s) => !s.busy && s);
  }, 60_000);
  // (Stage 6.1k, D342) a person's Interrupt in the session takes PiP's queued message out of the queue and queues it again
  // under a new request id (src/queue-move.ts takeQueued): the follow goes on with it, so PiP gets its answer (before:
  // "stopped", and the answer came back to nobody)
  test("(6.1k) PiP's message moved by a person's Interrupt: PiP gets its answer, not \"stopped\"", async () => {
    await ensurePip();
    const t = await busyRead();
    expect((await call("session_send", { session: t, message: "moved for later" })).output).toStartWith(`Sent to “STUB_LONG:3000@400” (#${t})`);
    await until(t, (s) => s.items.some((i: any) => i.queued));
    expect((await c.post(`/api/sessions/${t}/messages`, { text: "the person's interrupt", whenBusy: "interrupt" })).status).toBe(202);
    const got = await until(pip, (st) => reportsOn(st, t).length >= 1 && reportsOn(st, t), 20_000);
    expect(got[0]).toMatchObject({ status: "answered", text: expect.stringContaining("moved for later") });
    await until(t, (s) => !s.busy && s);
    await until(pip, (s) => !s.busy && s);
    expect(reportsOn(await state(pip), t).length).toBe(1);
  }, 60_000);
  // (Stage 5.6m, D296) about: {sessions: [...]}, one id per quote: PiP's model gets one element per session in one part;
  // {sessions: [a]} is {session: a} byte for byte; the shapes refused; a gone session named (params.session). At the
  // describe's end: the tests above count on PiP's conversation as they left it (5.0q)
  test("(5.6m) about.sessions: one element per session in the part, which quotes are whose; one id as before; refusals name the gone session", async () => {
    await ensurePip();
    const a = await newSession(c), b = await newSession(c);
    expect((await c.post(`/api/sessions/${a}/rename`, { title: "plan A" })).status).toBe(200);
    const text = "> one\n\n> two\n\n> three\n\nwhy?";
    const told = async (about: unknown, mark: string) => {
      const r = await c.post(`/api/sessions/${pip}/messages`, { text: `${text} ${mark}`, about });
      expect([r.status, r.j.code]).toEqual([202, undefined]);
      const st = await until(pip, (s) => !s.busy && answers(s).find((t: string) => t.startsWith(`stub reply: ${text} ${mark}`)), 20_000);
      return st.slice(`stub reply: ${text} ${mark}`.length);
    };
    expect(await told({ sessions: [a, a, b] }, "M1")).toBe(aboutContext([a, a, b], new Map([[a, "plan A"], [b, ""]])));
    expect(await told({ sessions: [a, a, b] }, "M1b")).toContain(`\n<piayn-context session="${b}">The quoted passage 3 at`);
    // one id in the list: the same bytes as {session}
    expect(await told({ sessions: [a] }, "M2")).toBe(await told({ session: a }, "M3"));
    for (const about of [{ sessions: [] }, { sessions: Array(11).fill(a) }, { sessions: [Number(a)] }, { sessions: [`${a}x`] }, { sessions: a }, { sessions: [a], session: a }, { sessions: [a, null] }]) {
      const r = await c.post(`/api/sessions/${pip}/messages`, { text, about });
      expect([JSON.stringify(about), r.status, r.j.code]).toEqual([JSON.stringify(about), 400, "bad_about"]);
    }
    expect((await c.post(`/api/sessions/${pip}/messages`, { text, about: { sessions: Array(10).fill(a) } })).status).toBe(202);
    await until(pip, (s) => !s.busy && s);
    expect((await c.post(`/api/sessions/${b}/delete`, {})).status).toBe(200);
    for (const [about, gone] of [[{ sessions: [a, b] }, b], [{ sessions: [pip, a] }, pip], [{ session: b }, b]] as const) {
      const r = await c.post(`/api/sessions/${pip}/messages`, { text, about });
      expect([JSON.stringify(about), r.status, r.j.code, r.j.params]).toEqual([JSON.stringify(about), 404, "no_such_session", { session: gone }]);
    }
  }, 60_000);
});

describe("a second server: a restart, the caps", () => {
  // low caps (a start, three actions, one live follow); after the restart its clock is 31 minutes ahead (schedules due)
  const CAPS = { ...ENV, PIAYN_PIP_STARTS_PER_HOUR: "1", PIAYN_PIP_ACTIONS_PER_HOUR: "3", PIAYN_PIP_MAX_FOLLOWS: "1" };
  const LATER = { ...CAPS, PIAYN_CLOCK_OFFSET_MS: String(31 * 60_000), PIAYN_SCHEDULE_TICK_MS: "50" };
  const h2 = join(tmp, "home-restart"), h3 = join(tmp, "home-caps");
  const h5 = join(tmp, "home-notify");
  let s2: Srv, c2: Client, p2: string, s3: Srv, s5: Srv;
  // (11.4b) the tests' servers start at once (Stage 11.7r: the 6.1q test's too)
  beforeAll(async () => { [s2, s3, s5] = await Promise.all([startServer({ home: h2, seedProject: true, env: CAPS }), startServer({ home: h3, seedProject: true, env: CAPS }), startServer({ home: h5, seedProject: true, env: ENV })]); }, 40_000);
  afterAll(async () => { await Promise.all([s2?.stop(), s3?.stop(), s5?.stop()]); });

  test("a restart while a follow waits and the switch is off: the report and PiP's own schedule wait, then arrive once; PiP's schedule into a session fires marked", async () => {
    c2 = client(s2.base);
    p2 = String((await c2.post("/api/pip/open", {})).j.id);
    // (Stage 7.8b) t works until the server stops: its run is held by a gate opened only then (its rerun on the next
    // server passes at once)
    const t = await newSession(c2);
    const tg = gate(tmp, "restart-t");
    await send(c2, t, tg.hold);
    await until(t, (s) => s.busy && s.items.some((x: any) => x.type === "assistant" && x.live), 15_000, c2);
    await call("session_read", { session: t }, c2, p2);
    expect((await call("session_follow", { session: t }, c2, p2)).output).toStartWith("Following ");
    expect((await call("session_schedule", { action: "add", session: t, when: "in 30m", message: "check the build" }, c2, p2)).output).toStartWith("Scheduled 1 ");
    expect((await call("session_schedule", { action: "add", session: "self", when: "in 30m", message: "remind me" }, c2, p2)).output).toStartWith("Scheduled 1 for yourself");
    // a look read here (no action) has expired on the later server (31 minutes on): looks come from PipDoc, pruned by time
    const u = await newSession(c2);
    expect((await call("session_read", { session: u }, c2, p2)).status).not.toBe("error");
    expect((await c2.post("/api/extensions", { id: "pip", on: false })).status).toBe(200);
    await s2.stop();
    tg.open();
    s2 = await startServer({ home: h2, env: LATER });
    c2 = client(s2.base);
    // the session's schedule fires (the switch gates PiP only): marked as PiP's, without either prefix
    const fired = await until(t, (s) => s.items.find((x: any) => x.type === "user" && x.scheduled), 15_000, c2);
    expect(fired).toMatchObject({ text: "check the build", scheduled: true, via: "pip" });
    // PiP: nothing while off (its report and its own schedule wait for the switch)
    await until(t, (s) => !s.busy && s, 15_000, c2);
    const userOf = (s: any) => (s.items ?? []).filter((x: any) => x.type === "user" || x.type === "pip-report").length;
    await holds(p2, userOf, QUIET + 150, c2);
    expect((await c2.post("/api/extensions", { id: "pip", on: null })).status).toBe(200);
    expect((await c2.post("/api/pip/open", {})).j.id).toBe(p2);
    const st = await until(p2, (s) => !s.busy && reports(s).length >= 1 && s.items.some((x: any) => x.type === "user" && x.scheduled) && s, 30_000, c2);
    expect(reports(st)[0].reports[0]).toMatchObject({ sessionId: t });
    expect(st.items.find((x: any) => x.type === "user" && x.scheduled)).toMatchObject({ text: "remind me", scheduled: true });
    await holds(p2, (s) => reports(s).length, QUIET, c2);
    expect(reports((await c2.get(`/api/sessions/${p2}/state`)).j).length).toBe(1);
    // the look check runs before the cap take (the follow and two schedules spent all 3 actions): "Check" means the look expired
    const late = await call("session_send", { session: u, message: "x", report: false }, c2, p2);
    expect([late.status, late.output]).toEqual(["error", expect.stringMatching(/^Check “/)]);
    // Stage 3.7v: the session PiP's schedule fired into has the pip_relay section; u (only read by PiP) has none
    await Promise.all([send(c2, t, "STUB_SECTION:pip_relay"), send(c2, u, "STUB_SECTION:pip_relay")]);
    const said = (id: string) => until(id, (s) => !s.busy && answers(s).at(-1)?.startsWith("pip_relay=") && answers(s).at(-1), 15_000, c2);
    expect(await Promise.all([said(t), said(u)])).toEqual([`pip_relay=${PIP_RELAY_NOTE}`, "pip_relay=(none)"]);
  }, 90_000);

  test("the caps (a failed start and a full follow do not count) and looks are kept in PipDoc: a restart keeps them; a deleted PiP's successor starts afresh", async () => {
    // its own home, no clock offset: the restart above spent actions and moved the clock past the looks
    try {
      let c3 = client(s3.base);
      const p3 = String((await c3.post("/api/pip/open", {})).j.id);
      const made = async () => (await c3.get("/api/sessions")).j.sessions.length;
      const n0 = await made();
      const wt = await call("session_start", { project: TEST_PROJECT, worktree: true }, c3, p3); // (not a git folder)
      expect([wt.status, wt.output]).toEqual(["error", expect.stringContaining("The session was not started (")]);
      expect((await call("session_start", { project: TEST_PROJECT, title: "capped" }, c3, p3)).output).toStartWith("Started “capped”");
      const over = await call("session_start", { project: TEST_PROJECT, title: "one more" }, c3, p3);
      expect([over.status, over.output]).toEqual(["error", "You did 1 session starts in the last hour, the most allowed; tell the owner and wait."]);
      expect(await made()).toBe(n0 + 1);
      // actions: a send that follows (the one live follow), a follow refused as full (not counted), a send
      const [a, b] = [await busyRead(3000, c3, p3), await busyRead(3000, c3, p3)];
      expect((await call("session_send", { session: a, message: "one" }, c3, p3)).output).toContain("a report comes back when it answers");
      const full = await call("session_follow", { session: b }, c3, p3);
      expect([full.status, full.output]).toEqual(["error", "You follow 1 runs already, the most at once; wait for some reports."]);
      expect((await call("session_send", { session: b, message: "two", report: false }, c3, p3)).output).toStartWith("Sent to ");
      const viaPip = async () => (await state(b, c3)).items.filter((x: any) => x.type === "user" && x.via === "pip").map((x: any) => x.text);
      expect(await viaPip()).toEqual(["two"]);
      // a's report and PiP's turn on it end before the restart (a turn on the next server would race the calls below)
      for (const id of [a, b]) expect((await c3.post(`/api/sessions/${id}/abort`, {})).status).toBe(200);
      await reportOn(a, c3, p3);
      await until(p3, (s) => !s.busy && s.items.at(-1)?.type === "assistant" && s, 20_000, c3);
      await s3.stop();
      s3 = await startServer({ home: h3, env: CAPS });
      c3 = client(s3.base);
      // b was read before the restart and not since: its look is kept; two actions were used, so one is left
      expect((await call("session_send", { session: b, message: "three", report: false }, c3, p3)).output).toStartWith("Sent to ");
      const no = await call("session_send", { session: b, message: "four", report: false }, c3, p3);
      expect([no.status, no.output]).toEqual(["error", "You did 3 actions in the last hour, the most allowed; tell the owner and wait."]);
      const again = await call("session_start", { project: TEST_PROJECT, title: "after" }, c3, p3);
      expect([again.status, again.output]).toEqual(["error", "You did 1 session starts in the last hour, the most allowed; tell the owner and wait."]);
      // aborting b may drop the queued "two" (timing); the rest is exact: "three" once, no "four"
      expect((await viaPip()).filter((t: string) => t !== "two")).toEqual(["three"]);
      // a deleted PiP takes its caps and looks along
      expect((await c3.post(`/api/sessions/${p3}/delete`, {})).status).toBe(200);
      const p4 = String((await c3.post("/api/pip/open", {})).j.id);
      expect(p4).not.toBe(p3);
      expect((await call("session_start", { project: TEST_PROJECT, title: "afresh" }, c3, p4)).output).toStartWith("Started “afresh”");
      const unread = await call("session_send", { session: b, message: "five", report: false }, c3, p4);
      expect([unread.status, unread.output]).toEqual(["error", expect.stringMatching(/^Check “/)]);
    } finally { await s3.stop(); }
  }, 60_000);

  // (Stage 6.1q, D343) A follow of PiP's message made from 6.1q on follows it by pi-durable's notify: while the session
  // works it holds no invocation and no watch (before: one invocation, a watch of the session's pi.live and a submission
  // wait, for as long as it worked). Its own server: the counts are the server's (GET /api/debug/tasks).
  test("(6.1q) the follow's wait: while the session works PiP's message is followed by a sleeping follow; its answer comes back once", async () => {
    try {
      const c5 = client(s5.base);
      const p5 = String((await c5.post("/api/pip/open", {})).j.id);
      const counts = async () => { const j = (await c5.get("/api/debug/tasks")).j; return { follows: j.tasks["piayn.pip-follow"] ?? {}, old: j.oldPhases }; };
      const g = gate(join(h5, "workspace"), "pip-work");
      const t = await newSession(c5);
      await send(c5, t, `STUB_BASH:${g.cmd}`);
      await until(t, (s) => s.busy && tools(s).at(-1)?.status === "running", 15_000, c5);
      await call("session_read", { session: t }, c5, p5);
      expect(String((await call("session_send", { session: t, message: "after your command" }, c5, p5)).output)).toStartWith("Sent to");
      await until(t, (s) => s.items.some((i: any) => i.queued), 15_000, c5);
      const want = JSON.stringify({ follows: { sleeping: 1 }, old: {} });
      expect(await poll("the follow asleep", counts, { ok: (v) => JSON.stringify(v) === want })).toEqual(JSON.parse(want));
      g.open();
      const r = await until(p5, (st) => !st.busy && reportsOn(st, t).length >= 1 && reportsOn(st, t), 20_000, c5);
      expect(r.map((x: any) => [x.status, x.text.includes("after your command")])).toEqual([["answered", true]]);
      await poll("the follow ended", counts, { ok: (v) => !Object.keys(v.follows).length });
    } finally { await s5.stop(); }
  }, 60_000);
});

test("PIP_TOOL_EXT is the extension name PiP's agent selects", () => { expect(PIP_TOOL_EXT).toBe("piayn-pip"); });
