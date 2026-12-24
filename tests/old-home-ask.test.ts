// An old home's waiting Ask cards (Stage 6.1c, wave 6.1: what ran when the server was updated must go on running).
// tests/fixtures/old-home-ask.tar.gz is a PIAYN_HOME that 0e0a383 wrote (scripts/old-home-ask-fixture.ts makes it again;
// fixture.json in it names the sessions and their cards as that server showed them): three sessions whose run waited on
// an Ask card when the server stopped. This checkout opens it: each card waits again with the same id (`taskId:callId`,
// so a browser's kept answer, D260, fits it) and questions, the rows ask, and each takes what the person does: an answer
// (returned once), a message in the chat instead, a Stop. Since Stage 6.1d (D339) the old calls run once more after the
// update and park on their answer: a restart then keeps each card as it is (the same time; nothing asks again), and a
// Stop runs the parked call's cancel.
//   bun test tests/old-home-ask.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHAT } from "../src/ask.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, pollState, send, stateOf, waitReply, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-old-home-ask-");
const home = join(tmp, "home");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });

let s: Srv, c: Client, fx: any;
const ids = () => fx.sessions as Record<string, string>;
const start = async () => { s = await startServer({ home, env: { HOME: fakeHome, PIAYN_STALL_LOOK_MS: "3600000" } }); c = client(s.base); };
/** The cards this checkout showed after the update (6.1d: kept as they are across a restart). */
const shown: Record<string, any> = {};
beforeAll(async () => {
  mkdirSync(home, { recursive: true });
  const tar = Bun.spawnSync(["tar", "-xzf", join(ROOT, "tests/fixtures/old-home-ask.tar.gz"), "-C", home]);
  expect(tar.exitCode).toBe(0);
  fx = JSON.parse(readFileSync(join(home, "fixture.json"), "utf8"));
  // the project is this home's workspace (the archive's was a temporary folder of the machine that made it)
  const pf = join(home, "data", "projects.json");
  const projects = JSON.parse(readFileSync(pf, "utf8"));
  projects.projects[0].path = realpathSync(join(home, "workspace"));
  writeFileSync(pf, JSON.stringify(projects), { mode: 0o600 });
  await start();
}, 40_000);
afterAll(async () => { await s?.stop(); });

const card = (id: string) => pollState(c, id, (st) => st.asks?.[0], { ms: 20_000, what: "the card" });
const asks = (st: any) => (st.items ?? []).filter((i: any) => i.type === "tool" && i.name === "ask");

describe("a home 0e0a383 wrote, with Ask cards waiting", () => {
  test("the fixture is the one its script makes: 0e0a383, pi-durable 1.6.1, three sessions waiting", () => {
    expect([fx.commit, fx.piDurable]).toEqual(["0e0a383", "1.6.1"]);
    expect(Object.keys(fx.sessions).sort()).toEqual(["answer", "chat", "stop"]);
    for (const k of Object.keys(fx.sessions)) expect(String(fx.cards[k].id)).toEndWith(`:${fx.cards[k].callId}`);
  });

  test("each card waits again: the same id and questions, the session at work, every row asking", async () => {
    for (const k of ["answer", "chat", "stop"]) {
      const got = await card(ids()[k]!);
      // (Stage 13.1a, D670) the old card's multiSelect (false, true) is left out: every question takes several
      expect(fx.cards[k].questions.map((q: any) => q.multiSelect)).toEqual([false, true]);
      expect([k, got.id, got.callId, got.questions]).toEqual([k, fx.cards[k].id, fx.cards[k].callId, fx.cards[k].questions.map(({ multiSelect: _, ...q }: any) => q)]);
      shown[k] = got;
      const st = await stateOf(c, ids()[k]!);
      expect([k, st.busy, asks(st).map((i: any) => [i.id, i.status])]).toEqual([k, true, [[fx.cards[k].callId, "running"]]]);
    }
    const rows = (await c.get(`/api/sessions?projectId=${TEST_PROJECT}`)).j;
    const asking = (Array.isArray(rows) ? rows : rows.sessions ?? []).filter((r: any) => r.asking).map((r: any) => String(r.id)).sort();
    expect(asking).toEqual(Object.values(ids()).sort());
  }, 30_000);

  // (Stage 6.1d, D339) the old calls parked once they ran again: a restart now keeps each card as it is
  test("a restart after the update keeps every card as it was (the same id and time: nothing asked again), the rows asking at once", async () => {
    await s.stop();
    await start();
    const rows = (await c.get(`/api/sessions?projectId=${TEST_PROJECT}`)).j;
    const asking = (Array.isArray(rows) ? rows : rows.sessions ?? []).filter((r: any) => r.asking).map((r: any) => String(r.id)).sort();
    expect(asking).toEqual(Object.values(ids()).sort());
    for (const k of ["answer", "chat", "stop"]) expect([k, (await stateOf(c, ids()[k]!)).asks]).toEqual([k, [shown[k]]]);
  }, 40_000);

  test("an answer goes back to the call once; the card leaves", async () => {
    const id = ids().answer!;
    const k = await card(id);
    expect((await c.post(`/api/sessions/${id}/ask`, { id: k.id, answers: [{ picked: ["SQLite", "Postgres"], other: "MySQL later" }, { picked: ["UI", "API"] }] })).j).toEqual({ ok: true });
    const r = await waitReply(c, id, "tool finished", 15_000);
    expect(r.text).toContain('Database: Postgres; SQLite; Other: "MySQL later"\nParts: API; UI');
    expect([r.state.asks, asks(r.state).map((i: any) => i.ask?.answers?.map((a: any) => a.answer))]).toEqual([undefined, [['Postgres; SQLite; Other: "MySQL later"', "API; UI"]]]);
    expect((await c.post(`/api/sessions/${id}/ask`, { id: k.id, decline: true })).j.code).toBe("ask_gone");
  }, 30_000);

  test("a message in the chat instead declines the card; Pi reads the message next", async () => {
    const id = ids().chat!;
    await card(id);
    await send(c, id, "use whatever is simplest");
    const r = await waitReply(c, id, "use whatever is simplest", 15_000);
    const [t] = asks(r.state);
    expect([t?.ask, t?.output, r.state.asks]).toEqual([{ declined: "chat" }, CHAT, undefined]);
  }, 30_000);

  test("Stop ends the wait: no card, the session idle; nothing the newer code could not take", async () => {
    const id = ids().stop!;
    await card(id);
    expect((await c.post(`/api/sessions/${id}/abort`, {})).status).toBe(200);
    const st = await pollState(c, id, (x) => !x.busy && !x.asks && x, { ms: 15_000, what: "stopped" });
    expect(asks(st).map((i: any) => i.status)).not.toContain("running");
    await waitLog(s, `session ${id}: ask card closed (its call was stopped)`); // (6.1d) the parked call's cancel
    expect(s.log()).not.toMatch(/task_too_old|migration_failed|definition_missing|invalid_park/);
  }, 30_000);
});
