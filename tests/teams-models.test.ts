// Stage 3.4t (D111): a team member on another model than its lead's — `team start {model}` takes one of the owner's
// allowed models (data/provider.json subagentModels, the list subagent spawn uses), src/linked-models.ts
// chooseLinkedModel refusing every other choice before anything is made (no list, not in it, cannot run now, a --model
// pin: no member, no card, nothing counted toward the relay); the member really runs on it (its meta ownModel, the
// stub-key provider's answers); the lead's state names a live member's model when it is not the lead's current one (a member's
// own state does not); a team send checks nothing again (the plan's decision: a member is a session of its own); the
// instructions' `linked_models` section (order 73) names team members while the "teams" switch is on. Two stub servers
// (one pinned to the stub model) with PIAYN_STUB_PROVIDERS and a fake stub-key key, started once, "teams" on in both.
// Run: bun test tests/teams-models.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createTeams, TEAM_GUIDE } from "../src/teams.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, sseState, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-team-models-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const STUB_KEY = `stub-env-key-${crypto.randomUUID().replace(/-/g, "")}`;
const ENV = { HOME: fakeHome, PIAYN_STUB_PROVIDERS: "1", PIAYN_STUB_KEY: STUB_KEY, PIAYN_TEAM_GATE_MS: "1500" };
const KEY = "stub-key/stub-key-model", TEXT = "stub-key/stub-key-text", OAUTH = "stub-oauth/stub-oauth-model";
const STUB_KEY_MODEL = { provider: "stub-key", modelId: "stub-key-model" };
const LIST = "/api/settings/subagent-models";
let srv: Srv, pinned: Srv, c: Client, cp: Client;
beforeAll(async () => {
  [srv, pinned] = await Promise.all([
    startServer({ home: join(tmp, "home"), seedProject: true, env: ENV }),
    startServer({ home: join(tmp, "pinned"), seedProject: true, env: ENV, args: ["--model", "piayn-stub/stub"] }),
  ]);
  c = client(srv.base);
  cp = client(pinned.base);
  for (const k of [c, cp]) expect((await k.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
});
afterAll(async () => { await Promise.all([srv?.stop(), pinned?.stop()]); });

// D-d: `model` is in the tool's schema whatever the owner's list holds (its bytes never change with the list)
describe("the tool's schema and text", () => {
  test("model: an optional string, the same bytes with no list, an empty one and a full one; the guide names the choice", () => {
    const LEVELS = ["off", "low", "high"];
    const base: any = { meta: {}, projectOf: () => "", log: () => {}, levels: LEVELS, clampThinking: (_r: unknown, l: string) => l, send: async () => undefined, enabled: () => true };
    const withList = (allowed: string[]) => ({ allowed: () => allowed, problem: async () => undefined, known: () => true, pinned: () => undefined, clampThinking: base.clampThinking, levels: LEVELS });
    const schemas = [createTeams(base), createTeams({ ...base, models: withList([]) }), createTeams({ ...base, models: withList([KEY, TEXT]) })].map((s) => s.tool.parameters);
    const p = schemas[0];
    expect(p.properties.model.type).toBe("string");
    expect(p.properties.model.description).toBe("start only: provider/modelId, one of the models the user allows (listed in your instructions). Leave it out to use the lead's model.");
    expect(p.required ?? []).not.toContain("model");
    for (const s of schemas) expect(JSON.stringify(s)).toBe(JSON.stringify(p));
    expect(TEAM_GUIDE).toContain("A member runs on the lead's model unless the user allows others (your instructions list them, passed as model); never pick a model the user did not allow.");
    expect(TEAM_GUIDE).toContain("start (lead only: name, message; model optional, only one the user allows; thinking optional, the lead's when left out; cwd optional, relative to the lead's folder, inside the project (the lead's worktree if it has one))");
  });
});

const state = async (k: Client, id: string) => (await k.get(`/api/sessions/${id}/state`)).j;
/** Polls until `pick(state)` is truthy (20 ms steps); returns it. */
async function until<T>(k: Client, id: string, pick: (st: any) => T, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const st = await state(k, id);
    const v = pick(st);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(st).slice(-1500)}`);
    await Bun.sleep(20);
  }
}
const newSession = async (k: Client) => {
  const r = await k.post("/api/sessions", { projectId: TEST_PROJECT });
  expect(r.status).toBe(201);
  return String(r.j.id);
};
const send = async (k: Client, id: string, text: string) => { const r = await k.post(`/api/sessions/${id}/messages`, { text }); expect([r.status, r.j.code]).toEqual([202, undefined]); };
const tools = (st: any) => (st.items ?? []).filter((x: any) => x.type === "tool");
const cards = (st: any) => (st.items ?? []).filter((x: any) => x.type === "team-member").length;
const answers = (st: any): string[] => (st.items ?? []).filter((x: any) => x.type === "assistant").map((x: any) => String(x.text ?? ""));
/** Runs one team tool call in `lead` (a person's message) and returns its tool card once done. */
async function call(k: Client, lead: string, args: unknown) {
  const before = tools(await state(k, lead)).length;
  await send(k, lead, `STUB_TOOL:team ${JSON.stringify(args)}`);
  return until(k, lead, (st) => { const t = tools(st); return !st.busy && t.length > before && t[t.length - 1].status !== "pending" && t[t.length - 1].status !== "running" ? t[t.length - 1] : undefined; });
}
const sidOf = (t: any) => String(t.details?.sessionId ?? /\(session (\d+)\)/.exec(String(t.output))?.[1] ?? "");
/** The session's answer to STUB_SECTION:linked_models (the stub model's echo of the section in effect). */
async function section(k: Client, id: string): Promise<string> {
  const n = (await state(k, id)).items.length;
  await send(k, id, "STUB_SECTION:linked_models");
  return until(k, id, (s) => { const last = s.items[s.items.length - 1]; return !s.busy && s.items.length > n && String(last?.text ?? "").startsWith("linked_models=") && last.text; });
}
const setList = async (k: Client, model: string, on: boolean) => { const r = await k.post(LIST, { model, on }); expect(r.status).toBe(200); return r.j.subagentModels; };
const SECTION = (who: string, list: string) => `linked_models=The user also allows these models for ${who}, passed as model (provider/modelId): ${list}. Leave model out unless the work needs one of them; never any other.`;
/** The lead's members as its state lists them: [name, model]. */
const members = (st: any) => (st.team?.members ?? []).map((m: any) => [m.name, m.model]);

describe("team start {model}", () => {
  test("no list: refused, nothing made or counted; a listed model: the member runs on it, the lead's state says so; other refusals; no recheck on send", async () => {
    const lead = await newSession(c);
    // no list (the default): the lead's model only, and the instructions stay as they were
    expect(await section(c, lead)).toBe("linked_models=(none)");
    let t = await call(c, lead, { action: "start", name: "remote", message: "hello there", model: KEY });
    expect([t.status, t.output]).toEqual(["error", "Subagents and team members run on this session's model: you cannot choose another. Leave model out. If the work needs a different model, stop and ask the user: only they choose models."]);
    let st = await state(c, lead);
    expect([st.team, cards(st)]).toEqual([undefined, 0]);
    // a member on the lead's model (left out, or named as the lead's own): no model in the state
    t = await call(c, lead, { action: "start", name: "local", message: "hi" });
    expect([t.status, t.output]).toEqual(["done", expect.stringContaining(" on piayn-stub/stub. Its final answer comes back to you by itself")]);
    const local = sidOf(t);
    t = await call(c, lead, { action: "start", name: "same", message: "hi", model: "piayn-stub/stub" });
    expect(t.status).toBe("done");
    st = await state(c, lead);
    // (Stage 5.0h: their answers, which come back by themselves, count too, before or after the person's message)
    expect([members(st), st.team.relay.sent >= 1, cards(st)]).toEqual([[["local", undefined], ["same", undefined]], true, 2]);

    // the owner allows one: the section names team members too (both switches on), a start may name it
    expect(await setList(c, KEY, true)).toEqual([KEY]);
    expect(await section(c, lead)).toBe(SECTION("subagents and team members", KEY));
    t = await call(c, lead, { action: "start", name: "remote", message: "hello there", model: KEY });
    expect(t.status).toBe("done");
    const remote = sidOf(t);
    expect(t.output).toBe(`Started remote (session ${remote}) on ${KEY}. Its final answer comes back to you by itself when its run ends; do not ask it to report, and do not poll. Send to it only for more work or a question.`);
    // the member really runs on it: its own model (set), and the stub-key provider's answer to the first message
    const mm = (await c.get(`/api/sessions/${remote}/model`)).j;
    expect([mm.modelSet, mm.model]).toEqual([true, STUB_KEY_MODEL]);
    await until(c, remote, (s) => !s.busy && answers(s).some((a) => a.startsWith("stub-key reply: Message from the lead of your agent team")));
    // (Stage 5.0h) the three answers back in the lead, so none comes late below
    st = await until(c, lead, (s) => !s.busy && s.team?.members?.length === 3 && (s.items ?? []).filter((x: any) => x.type === "team-message" && x.note === "answer").length === 3 && s);
    expect(members(st)).toEqual([["local", undefined], ["same", undefined], ["remote", STUB_KEY_MODEL]]);
    // a member's own state names no models; its instructions have no section (it cannot start)
    const ms = await state(c, local);
    expect([ms.team.role, ms.team.members.map((m: any) => [m.name, "model" in m])]).toEqual(["member", [["same", false], ["remote", false]]]);
    expect(await section(c, local)).toBe("linked_models=(none)");

    // not in the list: refused; a listed model that cannot run now (its provider is not set up): refused — nothing made,
    // nothing counted (the person's message that asked set the relay to 0; a start would make it 1)
    t = await call(c, lead, { action: "start", name: "texty", message: "x", model: TEXT });
    expect([t.status, t.output]).toEqual(["error", `${TEXT} is not one of the models the user allows (${KEY}). Do not pick another model on your own: leave model out, or stop and ask the user.`]);
    expect(await setList(c, OAUTH, true)).toEqual([KEY, OAUTH]);
    t = await call(c, lead, { action: "start", name: "texty", message: "x", model: ` ${OAUTH} ` });
    expect([t.status, t.output]).toEqual(["error", `${OAUTH} cannot be used now: its provider is not set up. Stop and tell the user; do not use another model instead.`]);
    st = await state(c, lead);
    expect([members(st).map((m: any) => m[0]), st.team.relay.sent, cards(st)]).toEqual([["local", "same", "remote"], 0, 3]);
    // the refused name is free: a start without a model takes it
    t = await call(c, lead, { action: "start", name: "texty", message: "hi" });
    expect(t.status).toBe("done");
    await until(c, lead, (s) => !s.busy && (s.items ?? []).filter((x: any) => x.type === "team-message" && x.note === "answer").length === 4); // (its answer, Stage 5.0h)

    // the "subagents" switch off: the section names team members only; "teams" off: none
    expect((await c.post("/api/extensions", { id: "subagents", on: false })).status).toBe(200);
    try { expect(await section(c, lead)).toBe(SECTION("team members", `${KEY}, ${OAUTH}`)); }
    finally { expect((await c.post("/api/extensions", { id: "subagents", on: null })).status).toBe(200); }

    // taken out of the list: a team send to the member still goes (no recheck: the plan's decision), on its own model
    expect(await setList(c, KEY, false)).toEqual([OAUTH]);
    t = await call(c, lead, { action: "send", to: "remote", message: "more work" });
    expect([t.status, t.output]).toEqual(["done", expect.stringContaining("Sent to remote.")]);
    // (its second answer, from the stub-key provider: the second team message reached it)
    await until(c, remote, (s) => !s.busy && s.items.some((x: any) => x.type === "team-message" && x.text === "more work") && answers(s).filter((a) => a.startsWith("stub-key reply:")).length === 2);
    expect(members(await state(c, lead)).find((m: any) => m[0] === "remote")).toEqual(["remote", STUB_KEY_MODEL]);

    // the lead moves to the member's model: that member's chip goes, the others (on the old one) get theirs
    expect((await c.post(`/api/sessions/${lead}/model`, { provider: "stub-key", modelId: "stub-key-model" })).status).toBe(200);
    await send(c, lead, "after the move"); // (the lead's run: its team's state is pushed again)
    st = await until(c, lead, (s) => !s.busy && answers(s).includes("stub-key reply: after the move") && s.team?.members?.find((m: any) => m.name === "local")?.model && s);
    const stub = { provider: "piayn-stub", modelId: "stub" };
    expect(members(st)).toEqual([["local", stub], ["same", stub], ["remote", undefined], ["texty", stub]]);

    expect((await c.post(`/api/sessions/${lead}/model`, { provider: "piayn-stub", modelId: "stub" })).status).toBe(200);

    // a deleted member names no model (its meta keeps ownModel: the lead's state leaves it out); the others are on the lead's model again
    expect((await c.post(`/api/sessions/${remote}/delete`, {})).status).toBe(200);
    st = await until(c, lead, (s) => s.team?.members?.find((m: any) => m.name === "remote")?.status === "deleted" && s);
    expect(members(st)).toEqual([["local", undefined], ["same", undefined], ["remote", undefined], ["texty", undefined]]);

    // (the list back to the default; the "teams" switch off: no section either)
    expect(await setList(c, OAUTH, false)).toEqual([]);
    expect(await setList(c, KEY, true)).toEqual([KEY]);
    expect((await c.post("/api/extensions", { id: "teams", on: false })).status).toBe(200);
    expect((await c.post("/api/extensions", { id: "subagents", on: false })).status).toBe(200);
    try { expect(await section(c, lead)).toBe("linked_models=(none)"); }
    finally {
      expect((await c.post("/api/extensions", { id: "subagents", on: null })).status).toBe(200);
      expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
      expect(await setList(c, KEY, false)).toEqual([]);
    }
  }, 90_000);

  // Stage 3.5u (D123): a person's model change (POST /model: src/agent.ts setSessionModel -> onModelChanged) reloads the
  // lead's `team` field in its open stream at once, with no message sent; read from /events (GET /state loads fresh)
  test("a person's model change pushes the lead's chip: a member put on another model, the lead moved onto it", async () => {
    const lead = await newSession(c);
    const chip = (s: any) => s.team?.members?.find((m: any) => m.name === "mate")?.model;
    let sse: Awaited<ReturnType<typeof sseState>> | undefined;
    try {
      sse = await sseState(srv.base, lead);
      const t = await call(c, lead, { action: "start", name: "mate", message: "hi" });
      expect(t.status).toBe("done");
      const mate = sidOf(t);
      await until(c, mate, (s) => !s.busy && answers(s).length > 0 && s);
      // (both runs ended and those pushes reloaded the field: what follows is pushed by the model changes alone)
      await sse.quiet([lead, mate]);
      expect(chip(await sse.until((s) => s.team?.members?.length === 1))).toBeUndefined();
      // a person puts the member on another model: the lead's chip shows
      expect((await c.post(`/api/sessions/${mate}/model`, STUB_KEY_MODEL)).status).toBe(200);
      expect(await sse.until(chip, 5000).then(chip)).toEqual(STUB_KEY_MODEL);
      // the lead moves onto it: the chip goes
      expect((await c.post(`/api/sessions/${lead}/model`, STUB_KEY_MODEL)).status).toBe(200);
      await sse.until((s) => s.team?.members?.length === 1 && !chip(s), 5000);
    } finally {
      sse?.close();
      await c.post(`/api/sessions/${lead}/model`, { provider: "piayn-stub", modelId: "stub" });
    }
  }, 60_000);

  test("a --model pin runs every session on the pin: a model is refused, no section even with a list, no model in the state", async () => {
    const lead = await newSession(cp);
    expect(await setList(cp, KEY, true)).toEqual([KEY]);
    expect(await section(cp, lead)).toBe("linked_models=(none)");
    let t = await call(cp, lead, { action: "start", name: "pinned", message: "x", model: KEY });
    expect([t.status, t.output]).toEqual(["error", "The server pins every session to piayn-stub/stub (--model): leave model out."]);
    expect((await state(cp, lead)).team).toBeUndefined();
    t = await call(cp, lead, { action: "start", name: "plain", message: "hi" });
    expect([t.status, t.output]).toEqual(["done", expect.stringContaining(" on piayn-stub/stub.")]);
    expect(members(await state(cp, lead))).toEqual([["plain", undefined]]);
    expect(await setList(cp, KEY, false)).toEqual([]);
  }, 60_000);
});
