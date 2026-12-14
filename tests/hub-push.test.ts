// (Stage 5.3g) What a session hub does when nothing of its state changed (src/server.ts refreshState and push): a state
// contributor loaded again with the same fields pushes nothing (no state made: before, each made the whole state to
// compare), and a view change that the state does not show makes the state but not its JSON (sameJson with the last
// push). Counted per hub by GET /api/debug/streams?work=1 (PIAYN_STUB only): `states` made, `json` texts made. What the
// streams receive is unchanged (tests/state-cursor.test.ts). (Stage 12.1c) A push makes the whole state's JSON only for
// a client that gets it whole (a ?delta stream's push is cut from the state, src/state-cursor.ts pushMessage); "07" and
// "7" open one hub; a hub its last client left pushes no more (src/session-hub.ts, with a fake view and head).
// Run: bun test tests/hub-push.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { Head } from "../src/branch.ts";
import { stateTable } from "../src/features/state.ts";
import { createSessionHub, type SessionHubDeps } from "../src/session-hub.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, send, sseEvents, sseState, waitReply, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-hub-push-");
const home = join(tmp, "home");
let srv: Srv, c: Client;
beforeAll(async () => {
  srv = await startServer({ home, seedProject: true });
  c = client(srv.base);
}, 30_000);
afterAll(async () => { await srv?.stop(); });

type Work = Record<string, { states: number; json: number }>;
const work = async (): Promise<Work> => (await c.get("/api/debug/streams?work=1")).j.work;
/** The hubs' work once it stopped changing (no push due: the first head read, its trailing one). */
async function settled(): Promise<Work> {
  let prev: string | undefined;
  return poll("the hubs' work settled", async () => { const now = JSON.stringify(await work()), same = now === prev; prev = now; return same && JSON.parse(now); }, { every: 300, last: () => prev });
}

describe("a hub with nothing new (Stage 5.3g)", () => {
  test("a contributor loaded again with the same fields makes no state; a view change the state does not show makes no JSON", async () => {
    const other = join(tmp, "other"); // (Stage 6.5i: not inside $PIAYN_HOME, which is never a project)
    mkdirSync(other, { recursive: true });
    const p2 = await c.post("/api/projects", { path: realpathSync(other) });
    expect(p2.status).toBe(201);
    const a = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    const b = String((await c.post("/api/sessions", { projectId: p2.j.project?.id ?? p2.j.id })).j.id);
    // a's only stream asks for deltas as the web's does (delta=2): its pushes need no whole state's JSON (once a has
    // items: a push's items that continue none of the base's go whole)
    await send(c, a, "hello");
    await waitReply(c, a, "");
    const sa = await sseEvents(`${srv.base}/api/sessions/${a}/events?delta=2`), sb = await sseState(srv.base, b);
    const aStates = () => sa.events.filter((e) => e.event === undefined).map((e) => JSON.parse(e.data));
    let a07: Awaited<ReturnType<typeof sseState>> | undefined;
    try {
      expect((await sa.until("a's first state", () => aStates()[0])).memory).toBeUndefined();
      const w0 = await settled();
      expect(Object.keys(w0).sort()).toEqual([a, b].sort());
      // a note in the first project: every hub loads its memory fields again (refreshStateAll), only a's changed
      expect((await c.post(`/api/memory/${TEST_PROJECT}`, { text: "a sample note" })).status).toBe(201);
      await sa.until("a's push with the note", () => aStates().some((st) => st.memory?.approved === 1));
      const w1 = await settled();
      expect([w1[a]!.states - w0[a]!.states, w1[a]!.json - w0[a]!.json]).toEqual([1, 0]); // (Stage 12.1c: was 1, 1)
      expect([w1[b]!.states - w0[b]!.states, w1[b]!.json - w0[b]!.json]).toEqual([0, 0]); // (was 1, 1)
      expect(sb.state.memory).toBeUndefined();
      // the session's own instructions: the state says only that it has some, so a second text changes the view (a
      // state is made) but not the state (no JSON made)
      const instruct = async (text: string) => { expect((await c.post(`/api/sessions/${b}/instructions`, { text })).status).toBe(200); };
      await instruct("sample one");
      await sb.until((st) => st.instructions === true);
      const w2 = await settled();
      await instruct("sample two");
      let w3 = w2;
      for (const end = Date.now() + 10_000; w3[b]!.states === w2[b]!.states && Date.now() < end; ) { await Bun.sleep(50); w3 = await work(); }
      w3 = await settled();
      expect(w3[b]!.states).toBeGreaterThan(w2[b]!.states);
      expect(w3[b]!.json - w2[b]!.json).toBe(0); // (was one per state made)
      expect((await c.get(`/api/sessions/${b}/instructions`)).j.text).toBe("sample two");
      // "0<a>" is a's session too: its stream joins a's hub (no second hub), and as a plain stream its push is whole
      a07 = await sseState(srv.base, `0${a}`);
      expect(a07.state.memory?.approved).toBe(1);
      expect((await c.get("/api/debug/streams")).j.hubs).toBe(2);
      const w4 = await settled();
      expect((await c.post(`/api/memory/${TEST_PROJECT}`, { text: "a second note" })).status).toBe(201);
      await a07.until((st) => st.memory?.approved === 2);
      await sa.until("a's push with the second note", () => aStates().some((st) => st.memory?.approved === 2));
      const w5 = await settled();
      expect([w5[a]!.states - w4[a]!.states, w5[a]!.json - w4[a]!.json]).toEqual([1, 1]);
      // (Stage 12.1i) a Stop marks its run stopped in that one hub (the server's stopRun looks it up by the session's
      // number): the open streams say "Stopped." at once, not "cut off" (the hub read the stopped runs when it opened)
      const long = gate(tmp, "hub-stop");
      expect((await c.post(`/api/sessions/${a}/messages`, { text: long.hold })).status).toBe(202);
      await a07.until((st) => st.busy && st.items.some((i: any) => i.type === "assistant" && i.live));
      expect((await c.post(`/api/sessions/${a}/abort`, {})).status).toBe(200);
      const notes = (st: any): string[] => st.items.filter((i: any) => i.type === "note").map((i: any) => i.code);
      const stopped = await a07.until((st) => !st.busy && notes(st).some((n) => n === "aborted" || n === "cut_off"));
      expect(notes(stopped).filter((n) => n === "aborted" || n === "cut_off")).toEqual(["aborted"]);
    } finally { sa.close(); sb.close(); a07?.close(); }
  }, 60_000);
});

describe("a hub its last client left (Stage 12.1c)", () => {
  test("a head read that ends after the last client left makes no state and sends nothing", async () => {
    let listen: ((call: any) => void) | undefined;
    const watch = { value: { entries: [], docs: {} }, start(l: (call: any) => void) { listen = l; }, async stop() {} };
    const conv = { id: 7, watch: async () => watch };
    const agent = { harness: { snapshot: async () => undefined, getTask: async () => undefined } } as unknown as SessionHubDeps["agent"];
    // the first head read answers at once; every later one waits for the test
    const later: ((h: Head | undefined) => void)[] = [];
    let reads = 0;
    const headFor = (): Promise<Head | undefined> => reads++ === 0 ? Promise.resolve({ branch: "main" }) : new Promise((ok) => later.push(ok));
    const hub = createSessionHub({ agent, sessionState: stateTable(), billed: () => undefined, deviceCache: () => ({ build: "b", owner: "o", device: false }), heads: { forget() {} } as unknown as SessionHubDeps["heads"], headFor, headFresh: 60_000 });
    const sent: string[] = [];
    const detach = await hub.attach("7", conv, (s) => sent.push(s));
    const h: any = await hub.hubs.get("7");
    // a view change: the push 80 ms on reads the head again
    listen!({ kind: "value", value: { entries: [], docs: {}, changed: 1 } });
    await poll("the head read again", () => later.length === 1);
    const states = h.work.states, n = sent.length;
    detach();
    expect(hub.hubStats().hubs).toBe(0);
    later[0]!({ branch: "other" }); // a changed head: an open hub would push it
    await Bun.sleep(0);
    expect([h.work.states, sent.length]).toEqual([states, n]);
  });
});
