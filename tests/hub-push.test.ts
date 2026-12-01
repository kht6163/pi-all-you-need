// (Stage 5.3g) What a session hub does when nothing of its state changed (src/server.ts refreshState and push): a state
// contributor loaded again with the same fields pushes nothing (no state made: before, each made the whole state to
// compare), and a view change that the state does not show makes the state but not its JSON (sameJson with the last
// push). Counted per hub by GET /api/debug/streams?work=1 (PIAYN_STUB only): `states` made, `json` texts made. What the
// streams receive is unchanged (tests/state-cursor.test.ts). Run: bun test tests/hub-push.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, sseState, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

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
    const sa = await sseState(srv.base, a), sb = await sseState(srv.base, b);
    try {
      expect(sa.state.memory).toBeUndefined();
      const w0 = await settled();
      expect(Object.keys(w0).sort()).toEqual([a, b].sort());
      // a note in the first project: every hub loads its memory fields again (refreshStateAll), only a's changed
      expect((await c.post(`/api/memory/${TEST_PROJECT}`, { text: "a sample note" })).status).toBe(201);
      await sa.until((st) => st.memory?.approved === 1);
      const w1 = await settled();
      expect([w1[a]!.states - w0[a]!.states, w1[a]!.json - w0[a]!.json]).toEqual([1, 1]);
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
    } finally { sa.close(); sb.close(); }
  }, 60_000);
});
