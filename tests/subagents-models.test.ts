// Stage 3.4s (D111): a subagent on another model than its parent's — `subagent spawn {model}` takes one of the owner's
// allowed models (data/provider.json subagentModels, POST /api/settings/subagent-models), src/linked-models.ts
// chooseLinkedModel refusing every other choice before anything is made (no list, not in it, cannot run now, a --model
// pin); the child really runs on it (its meta ownModel, the stub-key provider's answer in the report); `message` checks
// the list again for a child still on the spawn's model, and lets a person's own model change stand; the parent's state
// names a child's model when it is not the parent's; the instructions' `linked_models` section (order 73) only in a
// top-level session with a list and no pin, the "subagents" switch on. Two stub servers (one pinned to the stub model:
// spawn's and, Stage 5.4m, team start's refusal of a model there) with PIAYN_STUB_PROVIDERS and a fake stub-key key,
// started once. Run: bun test tests/subagents-models.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createSubagents, SUBAGENT_GUIDE } from "../src/subagents.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, pollState, send, sseState, stateOf, tool, type Client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-sa-models-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const STUB_KEY = `stub-env-key-${crypto.randomUUID().replace(/-/g, "")}`;
// (Stage 5.4l) the server streams the stub's answers at 4000 tokens a second (PIAYN_STUB_TPS; they echo the messages and reports, a second or more each at the default 400; no test here needs a paced answer)
const ENV = { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_STUB_PROVIDERS: "1", PIAYN_STUB_KEY: STUB_KEY, PIAYN_STUB_TPS: "4000" };
const KEY = "stub-key/stub-key-model", TEXT = "stub-key/stub-key-text", OAUTH = "stub-oauth/stub-oauth-model";
const LIST = "/api/settings/subagent-models";
let srv: Srv, pinned: Srv, c: Client, cp: Client;
beforeAll(async () => {
  [srv, pinned] = await Promise.all([
    startServer({ home: join(tmp, "home"), seedProject: true, env: ENV }),
    startServer({ home: join(tmp, "pinned"), seedProject: true, env: ENV, args: ["--model", "piayn-stub/stub"] }),
  ]);
  c = client(srv.base);
  cp = client(pinned.base);
});
afterAll(async () => { await Promise.all([srv?.stop(), pinned?.stop()]); });

// D-d: `model` is in the tool's schema whatever the owner's list holds (its bytes never change with the list); pi-ai's
// argument check keeps extra properties, so only this catches a schema without it
describe("the tool's schema", () => {
  test("model: an optional string, the same bytes with no list, an empty one and a full one", () => {
    const LEVELS = ["off", "low", "high"];
    const base: any = { meta: {}, projectOf: () => "", log: () => {}, levels: LEVELS, clampThinking: (_r: unknown, l: string) => l, send: async () => undefined, stop: async () => {}, harness: () => undefined, enabled: () => true };
    const withList = (allowed: string[]) => ({ allowed: () => allowed, problem: async () => undefined, known: () => true, pinned: () => undefined, clampThinking: base.clampThinking, levels: LEVELS });
    const schemas = [createSubagents(base), createSubagents({ ...base, models: withList([]) }), createSubagents({ ...base, models: withList([KEY, TEXT]) })].map((s) => s.tool.parameters);
    const p = schemas[0];
    expect(p.properties.model.type).toBe("string");
    expect(p.properties.model.description).toBe("spawn only: provider/modelId, one the user allows."); // (Stage 5.3i, D281: the rule is the guide's)
    expect(p.required ?? []).not.toContain("model");
    for (const s of schemas) expect(JSON.stringify(s)).toBe(JSON.stringify(p));
  });
});

const toolMsg = (args: unknown) => `STUB_TOOL:subagent ${JSON.stringify(args)}`;
const state = stateOf;
/** Polls until `pick(state)` is truthy; returns it. */
const until = <T>(k: Client, id: string, pick: (st: any) => T, ms = 15_000) => pollState(k, id, pick, { ms });
const reports = (st: any) => (st.items ?? []).filter((x: any) => x.type === "subagent-report");
/** The children that reported, a name for each report (Stage 7.3h: the courier batches them, one message may carry several). */
const reported = (st: any): string[] => reports(st).flatMap((r: any) => (r.reports ?? []).map((x: any) => x.name));
const count = (st: any, name: string) => reported(st).filter((n) => n === name).length;
/** Runs one subagent tool call in `parent` and returns its tool card once done. */
async function call(k: Client, parent: string, args: unknown) {
  const before = (await state(k, parent)).items.filter((x: any) => x.type === "tool").length;
  await send(k, parent, toolMsg(args));
  return until(k, parent, (st) => { const t = st.items.filter((x: any) => x.type === "tool"); return !st.busy && t.length > before && t[t.length - 1].status !== "pending" && t[t.length - 1].status !== "running" ? t[t.length - 1] : undefined; });
}
/** The session's answer to STUB_SECTION:linked_models (the stub model's echo of the section in effect). */
async function section(k: Client, id: string): Promise<string> {
  const n = (await state(k, id)).items.length;
  await send(k, id, "STUB_SECTION:linked_models");
  return until(k, id, (s) => { const last = s.items[s.items.length - 1]; return !s.busy && s.items.length > n && String(last?.text ?? "").startsWith("linked_models=") && last.text; });
}
const setList = async (k: Client, model: string, on: boolean) => { const r = await k.post(LIST, { model, on }); expect(r.status).toBe(200); return r.j.subagentModels; };
const SECTION = (list: string) => `linked_models=The user also allows these models for subagents, passed as model (provider/modelId): ${list}. Leave model out unless the work needs one of them; never any other.`;

describe("subagent spawn {model}", () => {
  test("the tool's text names the choice; no list: refused, nothing made, no section; a listed model: the child runs on it, the parent's state says so", async () => {
    expect(SUBAGENT_GUIDE).toContain("runs on your model unless the user allows others (your instructions list them, passed as model)");
    expect(SUBAGENT_GUIDE).toContain("spawn (name, message; the rest optional)"); // (toolset: Stage 3.4v; Stage 5.6j: the schema names the optional ones, model among them)
    expect(SUBAGENT_GUIDE).not.toContain("never ask for another model");
    const parent = await newSession(c);
    // no list (the default): the parent's model only, and the instructions stay as they were
    expect(await section(c, parent)).toBe("linked_models=(none)");
    let t = await call(c, parent, { action: "spawn", name: "remote", message: "hello there", model: KEY });
    expect([t.status, t.output]).toEqual(["error", "Subagents and team members run on this session's model: you cannot choose another. Leave model out. If the work needs a different model, stop and ask the user: only they choose models."]);
    let st = await state(c, parent);
    expect([st.subagents, st.items.filter((x: any) => x.type === "subagent").length]).toEqual([undefined, 0]);
    // a model of a wrong shape is the same refusal
    t = await call(c, parent, { action: "spawn", name: "remote", message: "x", model: 7 });
    expect([t.status, String(t.output)]).toEqual(["error", expect.stringContaining("you cannot choose another")]);

    // the owner allows one: the section names it (top-level sessions only), a spawn may name it
    expect(await setList(c, KEY, true)).toEqual([KEY]);
    expect(await section(c, parent)).toBe(SECTION(KEY));
    t = await call(c, parent, { action: "spawn", name: "remote", message: "hello there", model: KEY });
    expect(t.status).toBe("done");
    const remote = String(t.details?.sessionId ?? /session (\d+)/.exec(t.output)![1]);
    expect(t.output).toBe(`Started remote (session ${remote}) on ${KEY}. Its answer comes back to you by itself: carry on with your own part, or finish your reply; do not poll.`);
    // the child really runs on it: its own model (set), and the stub-key provider's answer in the report
    const cm = (await c.get(`/api/sessions/${remote}/model`)).j;
    expect([cm.modelSet, cm.model]).toEqual([true, { provider: "stub-key", modelId: "stub-key-model" }]);
    st = await until(c, parent, (s) => !s.busy && reports(s).length === 1 && s);
    expect(reports(st)[0].text).toBe("[subagent remote answered, no reply needed]\n<subagent-answer>\nstub-key reply: hello there\n</subagent-answer>");
    // a child on the parent's model (model left out, or named as the parent's own): no model in the state
    const local = await call(c, parent, { action: "spawn", name: "local", message: "STUB_SECTION:linked_models" });
    const same = await call(c, parent, { action: "spawn", name: "same", message: "hi", model: "piayn-stub/stub" });
    expect([local.status, same.status, same.output]).toEqual(["done", "done", expect.stringContaining(" on piayn-stub/stub.")]);
    // (Stage 7.3h) both reports back before the section below, whether they come in one message or two: one on its way
    // would land after the section's message and be the parent's last item (Stage 7.1e's teams-models race)
    st = await until(c, parent, (s) => !s.busy && count(s, "local") === 1 && count(s, "same") === 1 && (s.subagents ?? []).length === 3 && s);
    expect(st.subagents.map((s: any) => [s.name, s.model])).toEqual([["remote", { provider: "stub-key", modelId: "stub-key-model" }], ["local", undefined], ["same", undefined]]);
    // a child's instructions have no section (it cannot spawn)
    expect(reports(st).map((r: any) => r.text).join("\n\n")).toContain("[subagent local answered, no reply needed]\n<subagent-answer>\nlinked_models=(none)\n</subagent-answer>");

    // not in the list: refused, nothing made; a listed model that cannot run now (its provider is not set up): refused
    t = await call(c, parent, { action: "spawn", name: "texty", message: "x", model: TEXT });
    expect([t.status, t.output]).toEqual(["error", `${TEXT} is not one of the models the user allows (${KEY}). Do not pick another model on your own: leave model out, or stop and ask the user.`]);
    expect(await setList(c, OAUTH, true)).toEqual([KEY, OAUTH]);
    expect(await section(c, parent)).toBe(SECTION(`${KEY}, ${OAUTH}`));
    t = await call(c, parent, { action: "spawn", name: "oauthy", message: "x", model: ` ${OAUTH} ` });
    expect([t.status, t.output]).toEqual(["error", `${OAUTH} cannot be used now: its provider is not set up. Stop and tell the user; do not use another model instead.`]);
    expect((await state(c, parent)).subagents.map((s: any) => s.name)).toEqual(["remote", "local", "same"]);

    // the "subagents" switch off: no section (the tool is gone); on again: back
    expect((await c.post("/api/extensions", { id: "subagents", on: false })).status).toBe(200);
    try { expect(await section(c, parent)).toBe("linked_models=(none)"); }
    finally { expect((await c.post("/api/extensions", { id: "subagents", on: null })).status).toBe(200); }
    expect(await section(c, parent)).toBe(SECTION(`${KEY}, ${OAUTH}`));

    // message: the list again — taken out of it: refused while the child still runs on the spawn's model
    t = await call(c, parent, { action: "message", name: "remote", message: "more" });
    expect([t.status, t.output]).toEqual(["done", "Sent to remote. Its answer comes back to you as a message; do not poll."]);
    await until(c, parent, (s) => !s.busy && reports(s).some((r: any) => r.text.endsWith("stub-key reply: more\n</subagent-answer>")));
    expect(await setList(c, KEY, false)).toEqual([OAUTH]);
    t = await call(c, parent, { action: "message", name: "remote", message: "again" });
    expect([t.status, t.output]).toEqual(["error", `remote runs on ${KEY}, which the user no longer allows for subagents. Do not send it work: start a new subagent on your model, or ask the user.`]);
    // a child on the parent's model is not checked
    t = await call(c, parent, { action: "message", name: "same", message: "fine" });
    expect(t.status).toBe("done");
    // a person changed the child's model: their choice, sent (and it runs on that one)
    const r = await c.post(`/api/sessions/${remote}/model`, { provider: "stub-key", modelId: "stub-key-text" });
    expect(r.status).toBe(200);
    t = await call(c, parent, { action: "message", name: "remote", message: "after the change" });
    expect(t.status).toBe("done");
    // (Stage 7.3h) and same's answer to "fine" back too, before the section below
    st = await until(c, parent, (s) => !s.busy && reports(s).some((x: any) => x.text.includes("stub-key reply: after the change\n</subagent-answer>")) && count(s, "same") === 2 && s);
    expect(st.subagents.find((s: any) => s.name === "remote").model).toEqual({ provider: "stub-key", modelId: "stub-key-text" });
    // (the list back to the default)
    expect(await setList(c, OAUTH, false)).toEqual([]);
    expect(await section(c, parent)).toBe("linked_models=(none)");
  }, 90_000);

  // Stage 3.5u (D123): a person's model change (POST /model: src/agent.ts setSessionModel -> onModelChanged) reloads the
  // parent's `subagents` field in its open stream at once; read from /events (GET /state loads fresh every time)
  test("a person's model change pushes the parent's chip: the child following the default, back on another model, the parent moved onto it", async () => {
    const parent = await newSession(c);
    const chip = (s: any) => s.subagents?.find((x: any) => x.name === "kid")?.model;
    const noChip = (s: any) => s.subagents?.length === 1 && !chip(s);
    let sse: Awaited<ReturnType<typeof sseState>> | undefined;
    expect(await setList(c, KEY, true)).toEqual([KEY]);
    try {
      sse = await sseState(srv.base, parent);
      const t = await call(c, parent, { action: "spawn", name: "kid", message: "hi", model: KEY });
      expect(t.status).toBe("done");
      const kid = String(t.details?.sessionId ?? /session (\d+)/.exec(t.output)![1]);
      await until(c, parent, (s) => !s.busy && reports(s).length === 1 && s);
      // (the child's run ended and that push reloaded the field: what follows is pushed by the model change alone)
      await sse.quiet([kid, parent]);
      expect(chip(await sse.until(chip))).toEqual({ provider: "stub-key", modelId: "stub-key-model" });
      // the child follows the default again (the parent's model): the chip goes, with no other event
      expect((await c.post(`/api/sessions/${kid}/model`, { follow: true })).status).toBe(200);
      await sse.until(noChip, 5000);
      // a person puts it on another model: the chip comes back
      expect((await c.post(`/api/sessions/${kid}/model`, { provider: "stub-key", modelId: "stub-key-model" })).status).toBe(200);
      await sse.until((s) => chip(s)?.modelId === "stub-key-model", 5000);
      // the parent moves onto the child's model: the chip goes
      expect((await c.post(`/api/sessions/${parent}/model`, { provider: "stub-key", modelId: "stub-key-model" })).status).toBe(200);
      await sse.until(noChip, 5000);
    } finally {
      sse?.close();
      expect(await setList(c, KEY, false)).toEqual([]);
    }
  }, 60_000);

  test("a --model pin runs every session on the pin: a model is refused (subagent spawn and team start), no section even with a list, no model in the state", async () => {
    const parent = await newSession(cp);
    expect(await setList(cp, KEY, true)).toEqual([KEY]);
    expect(await section(cp, parent)).toBe("linked_models=(none)");
    let t = await call(cp, parent, { action: "spawn", name: "pinned", message: "x", model: KEY });
    expect([t.status, t.output]).toEqual(["error", "The server pins every session to piayn-stub/stub (--model): leave model out."]);
    t = await call(cp, parent, { action: "spawn", name: "plain", message: "hi" });
    expect([t.status, t.output]).toEqual(["done", expect.stringContaining(" on piayn-stub/stub.")]);
    const st = await until(cp, parent, (s) => !s.busy && reports(s).length === 1 && s);
    expect(st.subagents.map((s: any) => [s.name, s.model])).toEqual([["plain", undefined]]);
    // (Stage 5.4m) team start on the same pinned server, the same refusal (src/linked-models.ts chooseLinkedModel; this
    // was a second pinned server's test in tests/teams-models.test.ts): no team made; without a model, on the pin
    expect((await cp.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
    const lead = await newSession(cp);
    let m = await tool(cp, lead, "team", { action: "start", name: "pinned", message: "x", model: KEY });
    expect([m.status, m.output]).toEqual(["error", "The server pins every session to piayn-stub/stub (--model): leave model out."]);
    expect((await state(cp, lead)).team).toBeUndefined();
    m = await tool(cp, lead, "team", { action: "start", name: "plain", message: "hi" });
    expect([m.status, m.output]).toEqual(["done", expect.stringContaining(" on piayn-stub/stub.")]);
    expect((await state(cp, lead)).team.members.map((x: any) => [x.name, x.model])).toEqual([["plain", undefined]]);
    expect(await setList(cp, KEY, false)).toEqual([]);
  }, 60_000);
});
