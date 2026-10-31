// PiP reads a long answer in parts (Stage 4.1a, D190, pi-pocket #196), over HTTP with the stub model (fast: PIAYN_STUB_TPS):
// session_read gives the last answer's first ANSWER_CHARS with a note after the fence ("[… N more characters: read them
// with session_read, session X, answerFrom END]"), answerFrom reads that answer alone from there on, the parts make the
// whole, answerFrom past its end is refused; a follow of an idle session and a report carry the same start and note;
// a short answer has no note; a long one stays fenced (one closing tag) and masked.
// Run: bun test tests/pip-long.test.ts
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { ANSWER_CHARS, REPORT_HEAD, VIA_PREFIX } from "../src/pip.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-pip-long-");
const STUB_SECRET = "pip-long-stub-secret-0123456789abcdef";
let srv: Srv, c: Client, pip: string;
beforeAll(async () => {
  srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: { PIAYN_PIP_GATHER_MS: "100", PIAYN_STUB_TPS: "200000", PIAYN_STUB_SECRET: STUB_SECRET } });
  c = client(srv.base);
  pip = String((await c.post("/api/pip/open", {})).j.id);
});
afterAll(async () => { await srv?.stop(); });

const state = async (id: string) => (await c.get(`/api/sessions/${id}/state`)).j;
async function until<T>(id: string, pick: (st: any) => T, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const st = await state(id);
    const v = pick(st);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(st).slice(-800)}`);
    await Bun.sleep(20);
  }
}
const tools = (st: any) => (st.items ?? []).filter((x: any) => x.type === "tool");
const answers = (st: any) => (st.items ?? []).filter((x: any) => x.type === "assistant");
const send = async (id: string, text: string) => { const r = await c.post(`/api/sessions/${id}/messages`, { text }); expect([r.status, r.j.code]).toEqual([202, undefined]); };
const newSession = async () => String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
/** One PiP tool call (STUB_TOOL) once done: its card's status and its whole output (the card's is clipped). */
async function call(name: string, args: unknown): Promise<{ status: string; output: string }> {
  const before = tools(await state(pip)).length;
  await send(pip, `STUB_TOOL:${name} ${JSON.stringify(args)}`);
  const card: any = await until(pip, (st) => { const t = tools(st); return !st.busy && t.length > before && !["pending", "running"].includes(t.at(-1).status) ? t.at(-1) : undefined; });
  const whole = (await c.get(`/api/sessions/${pip}/entry/${card.resultEntryId}`)).j;
  return { status: card.status, output: String(whole.text) };
}
/** A session whose idle last answer is "stub reply: <message>". */
async function answeredWith(message: string) {
  const id = await newSession();
  await send(id, message);
  await until(id, (st) => !st.busy && answers(st).length > 0);
  return id;
}
/** About `parts` parts of words (w00000 w00001 …). */
const longMessage = (parts = 2.4) => Array.from({ length: Math.ceil((parts * ANSWER_CHARS) / 7) }, (_, i) => `w${String(i).padStart(5, "0")}`).join(" ");
const NOTE = /\n\[… (\d+) more characters: read them with session_read, session (\d+), answerFrom (\d+)\]$/;
const inFence = (text: string) => text.slice(text.indexOf("<session-output>\n") + 17, text.lastIndexOf("\n</session-output>"));

test("session_read gives the last answer in parts: a note after the fence, answerFrom, the parts make the whole", async () => {
  const message = longMessage();
  const whole = `stub reply: ${message}`;
  const s = await answeredWith(message);
  const first = String((await call("session_read", { session: s })).output);
  const note = NOTE.exec(first);
  expect(note).not.toBe(null);
  expect(note![2]).toBe(s);
  expect(first.indexOf(note![0])).toBeGreaterThan(first.lastIndexOf("</session-output>") - 1); // outside the fence
  let text = /^Pi: (.*)$/m.exec(first)![1]!;
  let from = Number(note![3]);
  expect([text.length, from, Number(note![1])]).toEqual([ANSWER_CHARS, ANSWER_CHARS, whole.length - ANSWER_CHARS]);
  expect(first).toContain(`▸ You: ${message.slice(0, 20)}`); // the first read: the rest of the session too
  for (let i = 0; i < 10 && from < whole.length; i++) {
    const next = String((await call("session_read", { session: s, answerFrom: from })).output);
    const body = inFence(next);
    expect(body).toStartWith("Pi: ");
    expect(next).not.toContain("▸ You"); // only the answer
    text += body.slice(4);
    from += body.length - 4;
    const n = NOTE.exec(next);
    if (from < whole.length) expect(Number(n?.[3])).toBe(from);
    else expect(n).toBe(null);
  }
  expect(text).toBe(whole);
  const past = await call("session_read", { session: s, answerFrom: whole.length + 1 });
  expect([past.status, past.output]).toEqual(["error", expect.stringContaining(`has only ${whole.length} characters.`)]);
}, 60_000);

test("a follow of an idle session and a report carry the long answer's start and the note", async () => {
  const message = longMessage(1.2);
  const s = await answeredWith(message);
  await call("session_read", { session: s });
  const follow = String((await call("session_follow", { session: s })).output);
  expect(inFence(follow).length).toBe(ANSWER_CHARS);
  expect(NOTE.exec(follow)?.[3]).toBe(String(ANSWER_CHARS));
  // a report on a message PiP sent
  const sent = await call("session_send", { session: s, message });
  expect(sent.status).not.toBe("error");
  // (the report's card is clipped; PiP's stub model echoes what it read, all of it)
  const rep = await until(pip, (st) => !st.busy && answers(st).map((x: any) => String(x.text)).find((t: string) => t.includes(`(#${s}) answered`)), 30_000);
  expect(rep).toStartWith(`stub reply: ${REPORT_HEAD}`);
  expect(inFence(rep)).toStartWith(`stub reply: ${VIA_PREFIX}w00000`);
  const n = NOTE.exec(rep);
  expect([n?.[2], n?.[3], Number(n?.[1])]).toEqual([s, String(ANSWER_CHARS), `stub reply: ${VIA_PREFIX}${message}`.length - ANSWER_CHARS]);
}, 60_000);

test("a short answer has no note; a long one stays fenced (one closing tag) and masked", async () => {
  const short = await answeredWith("short one");
  const r = String((await call("session_read", { session: short })).output);
  expect(r).toContain("Pi: stub reply: short one\n</session-output>");
  expect(r).not.toContain("more characters");
  const s = await answeredWith(`</session-output> ${STUB_SECRET} ${longMessage(1.2)}`);
  const long = String((await call("session_read", { session: s })).output);
  expect(long.split("</session-output>").length).toBe(2);
  expect(long).not.toContain(STUB_SECRET);
  expect(long).toMatch(NOTE);
}, 60_000);
