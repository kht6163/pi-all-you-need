// When a session's context compacts (Stage 3.9x, D182; src/compaction.ts): data/compaction.json's general values and
// per-model modelOverrides, each bad value left out on its own (the others still count), the reader that reads the file
// again when it changes, the policy of one model, the top-bar meter's thresholds from it, and over HTTP with the stub
// model: a stub-model override makes the next message compact first (pi-durable's threshold uses the override), and
// the state's meter says where. Run: bun test tests/compaction.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentDoc, DEFAULT_COMPACTION_POLICY } from "@earendil-works/pi-durable";
import { context as ctx, createSession, durableSettings, openAgent, usageSummary } from "../src/agent.ts";
import { COMPACTION_FILE, compactionPolicyFor, compactionReader, compactionSettings, RESERVE_LIMIT, reservingReader, summaryReserve } from "../src/compaction.ts";
import { modelsGeneration } from "../src/registry.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, pollState, stateOf, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-compaction-");
const D = DEFAULT_COMPACTION_POLICY;

describe("compactionSettings (a parsed data/compaction.json)", () => {
  test("valid values pass; each bad one is left out on its own, with one line each", () => {
    const lines: string[] = [];
    const s = compactionSettings({
      reserveTokens: 30000, keepRecentTokens: -1, backgroundTokens: 1.5, enabled: "yes", other: 1,
      modelOverrides: {
        "a/big": { reserveTokens: 350000, keepRecentTokens: "x" },
        "b/m/with-slash": { backgroundTokens: 0, enabled: false },
        "noslash": { reserveTokens: 1 }, "/m": { reserveTokens: 1 }, "p/": { reserveTokens: 1 },
        "c/notobj": 5, "d/allbad": { reserveTokens: "many" },
      },
    }, (l) => lines.push(l));
    expect(s).toEqual({ reserveTokens: 30000, modelOverrides: { "a/big": { reserveTokens: 350000 }, "b/m/with-slash": { backgroundTokens: 0, enabled: false } } });
    expect(lines).toEqual([
      "compaction.enabled \"yes\" is left out: not true or false",
      "compaction.keepRecentTokens -1 is left out: not a whole number of tokens (0 or more)",
      "compaction.backgroundTokens 1.5 is left out: not a whole number of tokens (0 or more)",
      "compaction.modelOverrides[\"a/big\"].keepRecentTokens \"x\" is left out: not a whole number of tokens (0 or more)",
      "compaction.modelOverrides[\"noslash\"] is left out: the name must be provider/modelId",
      "compaction.modelOverrides[\"/m\"] is left out: the name must be provider/modelId",
      "compaction.modelOverrides[\"p/\"] is left out: the name must be provider/modelId",
      "compaction.modelOverrides[\"c/notobj\"] is left out: not an object",
      "compaction.modelOverrides[\"d/allbad\"].reserveTokens \"many\" is left out: not a whole number of tokens (0 or more)",
    ]);
    // not an object, or no overrides object: the general values still count
    expect(compactionSettings([1], () => {})).toEqual({});
    expect(compactionSettings(undefined)).toEqual({});
    expect(compactionSettings({ keepRecentTokens: 5, modelOverrides: [] }, () => {})).toEqual({ keepRecentTokens: 5 });
  });

  test("compactionPolicyFor: the model's entry over the general values over pi-durable's defaults", () => {
    const s = { reserveTokens: 30000, modelOverrides: { "a/big": { reserveTokens: 350000, enabled: false } } };
    expect(compactionPolicyFor(s, { provider: "a", modelId: "big" })).toEqual({ ...D, reserveTokens: 350000, enabled: false });
    expect(compactionPolicyFor(s, { provider: "a", modelId: "small" })).toEqual({ ...D, reserveTokens: 30000 });
    expect(compactionPolicyFor(undefined, undefined)).toEqual({ ...D });
  });
});

describe("compactionReader", () => {
  test("no file: {}; read again when the file changes; a file that is not JSON counts as none; each problem logged once", () => {
    const file = join(tmp, "unit", COMPACTION_FILE);
    mkdirSync(join(tmp, "unit"), { recursive: true });
    const lines: string[] = [];
    const read = compactionReader(file, (l) => lines.push(l));
    expect(read()).toEqual({});
    const put = (text: string, at: number) => { writeFileSync(file, text); utimesSync(file, at, at); };
    put(JSON.stringify({ reserveTokens: 1000, keepRecentTokens: -5 }), 1000);
    expect(read()).toEqual({ reserveTokens: 1000 });
    expect(read()).toEqual({ reserveTokens: 1000 });
    put(JSON.stringify({ reserveTokens: 2000, keepRecentTokens: -5 }), 2000);
    expect(read()).toEqual({ reserveTokens: 2000 });
    expect(lines).toEqual([`compaction.keepRecentTokens -5 is left out: not a whole number of tokens (0 or more) (${file})`]);
    put("{ not json", 3000);
    expect(read()).toEqual({});
    expect(lines.length).toBe(2);
    expect(lines[1]).toStartWith("compaction.json is left out: ");
  });

  test("the meter's thresholds: the session model's entry; compaction off: none", () => {
    const value = { docs: { "pi.agent": { model: { provider: "a", modelId: "big" } } } };
    const contextWindow = () => 1_000_000;
    expect(usageSummary(value, { contextWindow })).toMatchObject({ compactAt: 1_000_000 - D.reserveTokens });
    const compaction = () => ({ reserveTokens: 50_000, backgroundTokens: 100_000, modelOverrides: { "a/big": { reserveTokens: 400_000 } } });
    expect(usageSummary(value, { contextWindow, compaction })).toMatchObject({ contextWindow: 1_000_000, compactAt: 600_000, compactBackgroundAt: 500_000 });
    expect(usageSummary(value, { contextWindow, compaction: () => ({ enabled: false }) })).toMatchObject({ compactAt: 0, compactBackgroundAt: 0 });
  });

  // (Stage 10.4e, D493) pi-durable's compactionPolicy has a conversation layer (the conversation's pi.agent.compaction):
  // its modelOverrides entry, the harness's entry, its own fields, then the harness-wide ones; its own enabled:false wins
  test("the conversation's layer, in pi-durable's order: conversation model > settings model > conversation > settings", () => {
    const ref = { provider: "a", modelId: "big" };
    const settings = { reserveTokens: 30_000, keepRecentTokens: 1000, modelOverrides: { "a/big": { reserveTokens: 350_000, enabled: true } } };
    expect(compactionPolicyFor(settings, ref, { enabled: false })).toMatchObject({ enabled: false, reserveTokens: 350_000 });
    expect(compactionPolicyFor(settings, ref, { modelOverrides: { "a/big": { reserveTokens: 20_000 } } })).toMatchObject({ reserveTokens: 20_000 });
    expect(compactionPolicyFor(settings, ref, { reserveTokens: 20_000, keepRecentTokens: 5000 })).toEqual({ ...D, enabled: true, reserveTokens: 350_000, keepRecentTokens: 5000 });
    expect(compactionPolicyFor(settings, { provider: "a", modelId: "small" }, { reserveTokens: 20_000 })).toMatchObject({ reserveTokens: 20_000, keepRecentTokens: 1000 });
    expect(compactionPolicyFor(settings, ref, { enabled: false, modelOverrides: { "a/big": { enabled: true } } }).enabled).toBe(true);
    expect(compactionPolicyFor(undefined, undefined, { reserveTokens: 20_000 })).toEqual({ ...D, reserveTokens: 20_000 });
  });
  test("the meter reads the conversation's layer: its enabled:false shows no threshold; its reserve moves compactAt", () => {
    const contextWindow = () => 1_000_000;
    const of = (compaction: any) => ({ docs: { "pi.agent": { model: { provider: "a", modelId: "big" }, compaction } } });
    expect(usageSummary(of({ enabled: false }), { contextWindow })).toMatchObject({ compactAt: 0, compactBackgroundAt: 0 });
    expect(usageSummary(of({ reserveTokens: 20_000 }), { contextWindow })).toMatchObject({ compactAt: 980_000 });
    expect(usageSummary(of({ keepRecentTokens: 5 }), { contextWindow })).toMatchObject({ compactAt: 1_000_000 - D.reserveTokens }); // (D335's brief keepRecentTokens: compactAt as it was)
  });

  // (Stage 10.4e, D499, the owner's choice) the meter is pi-ai's estimateContextTokens: an error or aborted response that
  // reported usage is NOT the measure (estimated instead). pi-durable's estimateContext, which decides compaction, still
  // takes it: after such a response the meter and pi-durable's compaction check can name different responses
  test("the meter skips an aborted or errored response's usage (pi-ai's rule; pi-durable's compaction check still reads it)", async () => {
    const { estimateMessageTokens } = await import("@earendil-works/pi-ai/utils/estimate");
    const u = (n: number) => ({ input: n, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: n, cost: { total: 0 } });
    const tr = { role: "toolResult", toolCallId: "c", toolName: "bash", content: [{ type: "text", text: "y".repeat(400) }], isError: false, timestamp: 3 };
    const ask = { role: "user", content: [{ type: "text", text: "go on" }], timestamp: 5 };
    const entries = (stopReason: string) => [
      { id: 1, kind: "pi.user", model: [{ role: "user", content: [{ type: "text", text: "hi" }], timestamp: 1 }] },
      { id: 2, kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "text", text: "x" }], stopReason: "toolUse", usage: u(1000), timestamp: 2 }] },
      { id: 3, kind: "pi.tool-result", model: [tr] },
      { id: 4, kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "text", text: "z".repeat(40) }], stopReason, usage: u(5000), timestamp: 4 }] },
      { id: 5, kind: "pi.user", model: [ask] },
    ];
    const est = (es: any[]) => es.reduce((n: number, e: any) => n + estimateMessageTokens(e.model[0]), 0);
    for (const r of ["aborted", "error"]) {
      const es = entries(r);
      expect(usageSummary({ entries: es }).context).toBe(1000 + est(es.slice(2))); // the response before it, then estimates
    }
    const ok = entries("stop");
    expect(usageSummary({ entries: ok }).context).toBe(5000 + est(ok.slice(4))); // a finished one measures
  });
});

// (Stage 4.9b, D247; after pi-pocket (MIT) 0.28.1 #307 a58fde47) pi-durable writes a summary in at most 0.8 x
// reserveTokens, thinking included: its default 16384 left 13107, too little for a long session's summary
describe("each model's room for its summary (no reserveTokens set)", () => {
  test("summaryReserve: its whole output up to 32768 and a quarter of its window, never below pi-durable's default", () => {
    const r = (maxTokens: number, contextWindow: number) => summaryReserve({ provider: "p", id: "m", maxTokens, contextWindow });
    expect(RESERVE_LIMIT).toBe(32_768);
    expect([r(8_000, 200_000), r(16_000, 128_000), r(64_000, 1_000_000), r(128_000, 200_000), r(64_000, 100_000), r(0, 1_000_000), r(0, 0), r(16_000, 65_536)])
      .toEqual([D.reserveTokens, 20_000, 32_768, 32_768, 25_000, 32_768, D.reserveTokens, D.reserveTokens]);
    // (Stage 5.0e, D264) a window under 65536: a quarter of it, below pi-durable's default too (16384 of 8192 left less
    // than nothing: a summary attempt every turn)
    expect([r(4_000, 8_000), r(8_192, 8_192), r(0, 8_192), r(8_000, 32_000), r(1_000, 32_000), r(16_000, 65_535)]).toEqual([2_000, 2_048, 2_048, 8_000, 1_250, 16_383]);
    expect(r(8_192, 8_192)).toBeLessThan(8_192);
  });

  test("reservingReader: every model gets its reserve; the owner's general or model value wins", () => {
    const models = [{ provider: "a", id: "big", maxTokens: 64_000, contextWindow: 1_000_000 }, { provider: "b", id: "small", maxTokens: 8_000, contextWindow: 32_000 }, { provider: "c", id: "own", maxTokens: 64_000, contextWindow: 1_000_000 }];
    let file: any = { keepRecentTokens: 1000, modelOverrides: { "c/own": { reserveTokens: 40_000 }, "a/big": { enabled: false } } };
    const read = reservingReader(() => file, () => models);
    const s = read();
    expect(s).toEqual({ keepRecentTokens: 1000, modelOverrides: { "a/big": { enabled: false, reserveTokens: 32_768 }, "b/small": { reserveTokens: 8_000 }, "c/own": { reserveTokens: 40_000 } } });
    expect(file.modelOverrides["a/big"]).toEqual({ enabled: false }); // the reader's value is not changed
    expect(compactionPolicyFor(s, { provider: "a", modelId: "big" })).toMatchObject({ reserveTokens: 32_768, keepRecentTokens: 1000, enabled: false });
    file = { reserveTokens: 20_000 };
    expect(read()).toEqual({ reserveTokens: 20_000 });
  });

  // (Stage 4.9r) pi-durable reads the settings several times as a run starts: the same reader value and the same models
  // (the registry gives a new array of the same model objects each time) give back the value made before, unmade
  test("reservingReader: the same settings and models give the same value back; a changed file or model list a new one", () => {
    const a = { provider: "a", id: "big", maxTokens: 64_000, contextWindow: 1_000_000 };
    const b = { provider: "b", id: "small", maxTokens: 8_000, contextWindow: 32_000 };
    let list = [a, b];
    const dir = join(tmp, "reserve-cache");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, COMPACTION_FILE);
    writeFileSync(path, JSON.stringify({ keepRecentTokens: 1000 }));
    const read = reservingReader(compactionReader(path, () => {}), () => [...list]);
    const first = read();
    expect(read()).toBe(first); // not made again
    expect(first.modelOverrides?.["a/big"]).toEqual({ reserveTokens: RESERVE_LIMIT });
    // a provider added: its model gets one
    const c = { provider: "c", id: "new", maxTokens: 16_000, contextWindow: 200_000 };
    list = [a, b, c];
    const added = read();
    expect(added).not.toBe(first);
    expect(added.modelOverrides?.["c/new"]).toEqual({ reserveTokens: 20_000 });
    expect(read()).toBe(added);
    // the same number of models, one replaced
    list = [a, b, { ...c, maxTokens: 8_000 }];
    expect(read().modelOverrides?.["c/new"]).toEqual({ reserveTokens: D.reserveTokens });
    // compaction.json changed: the owner's model value wins, then a general reserve as it is
    writeFileSync(path, JSON.stringify({ keepRecentTokens: 2000, modelOverrides: { "a/big": { reserveTokens: 40_000 } } }));
    utimesSync(path, new Date(), new Date(Date.now() + 5000));
    const changed = read();
    expect(changed).toMatchObject({ keepRecentTokens: 2000, modelOverrides: { "a/big": { reserveTokens: 40_000 }, "b/small": { reserveTokens: 8_000 } } });
    expect(read()).toBe(changed);
    writeFileSync(path, JSON.stringify({ reserveTokens: 20_000 }));
    utimesSync(path, new Date(), new Date(Date.now() + 10_000));
    expect(read()).toEqual({ reserveTokens: 20_000 });
    // a reader that makes an equal value each time (openAgent's `() => ({})` in tests) is not made again either
    const fresh = reservingReader(() => ({ keepRecentTokens: 1000 }), () => [a]);
    expect(fresh()).toBe(fresh());
  });

  // (Stage 5.3e) pi-durable calls the settings on every commit and document touch for documentRetentionMs and
  // progress.persistWithinMs alone: the compaction reader (a stat, every model's reserve) runs only when compaction is read
  test("durableSettings: compaction is read only when it is read, every time it is, and not spread away", () => {
    let reads = 0;
    const settings = durableSettings(["e"], () => { reads++; return { keepRecentTokens: reads }; });
    const s = settings();
    expect([s.documentRetentionMs, (s.progress as any)?.persistWithinMs, s.toolExecution, s.extensions]).toEqual([undefined, undefined, "sequential", ["e"]]);
    expect(reads).toBe(0);
    expect((s.compaction as any).keepRecentTokens).toBe(1);
    expect((settings().compaction as any).keepRecentTokens).toBe(2); // read afresh at each use (D182)
    expect(Object.keys(s)).toContain("compaction"); // pi-durable's resolveSettings spreads it: enumerable
    expect({ ...s }.compaction).toEqual({ keepRecentTokens: 3 });
    expect(Object.keys(durableSettings([])())).not.toContain("compaction"); // no reader: pi-durable's defaults
  });

  // (Stage 5.3e) with the registry's change count the reserves are not made from a fresh list of every model at each read
  test("reservingReader with a change count: the models are listed again only when the count changes", () => {
    const a = { provider: "a", id: "big", maxTokens: 64_000, contextWindow: 1_000_000 };
    const c = { provider: "c", id: "new", maxTokens: 16_000, contextWindow: 200_000 };
    let list = [a], listed = 0, gen: number | undefined = 1;
    const read = reservingReader(() => ({}), () => { listed++; return [...list]; }, () => gen);
    const first = read();
    expect(listed).toBe(1);
    for (let i = 0; i < 50; i++) expect(read()).toBe(first);
    expect(listed).toBe(1);
    list = [a, c]; gen = 2; // a provider set: listed again, the new model gets its reserve
    expect(read().modelOverrides?.["c/new"]).toEqual({ reserveTokens: 20_000 });
    expect(listed).toBe(2);
    gen = 3; // a count changed with the same models: the value made before
    const same = read();
    expect([listed, same.modelOverrides?.["c/new"]]).toEqual([3, { reserveTokens: 20_000 }]);
    expect(read()).toBe(same);
    gen = undefined; // no count (a registry piayn did not build): every read compares the list, as before
    read(); read();
    expect(listed).toBe(5);
  });

  test("openAgent: commits and snapshots never list the models; a provider set does, once", async () => {
    const dir = join(tmp, "agent-reads");
    mkdirSync(dir, { recursive: true });
    let reads = 0;
    const agent = await openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, compaction: () => { reads++; return {}; } });
    try {
      const reg: any = agent.registry;
      expect(typeof modelsGeneration(reg)).toBe("number");
      agent.compaction();
      const getModels = reg.getModels.bind(reg);
      let listed = 0;
      reg.getModels = (...a: any[]) => { if (a[0] === undefined) listed++; return getModels(...a); }; // every provider's (getModel lists one)
      const before = reads;
      for (let i = 0; i < 10; i++) {
        const s: any = await createSession(agent, { id: "psample0001", path: dir });
        await agent.harness.snapshot(AgentDoc as any, Number(s.id) as any, ctx);
      }
      expect(listed).toBe(0);
      expect(reads - before).toBeLessThan(10); // documentRetentionMs and persistWithinMs read no compaction (was 2 or more a commit)
      const gen = modelsGeneration(reg);
      reg.setProvider({ id: "sample-more", name: "sample", auth: {}, getModels: () => [{ provider: "sample-more", id: "m1", maxTokens: 16_000, contextWindow: 200_000 }] });
      expect(modelsGeneration(reg)).not.toBe(gen);
      listed = 0;
      expect(agent.compaction().modelOverrides?.["sample-more/m1"]).toEqual({ reserveTokens: 20_000 });
      agent.compaction();
      expect(listed).toBe(1);
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  });

  test("openAgent: the settings pi-durable and the meter read have each known model's reserve", async () => {
    const dir = join(tmp, "agent");
    mkdirSync(dir, { recursive: true });
    const agent = await openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, compaction: () => ({}) });
    try {
      const o: Record<string, any> = agent.compaction().modelOverrides ?? {};
      expect(o["piayn-stub/stub"]).toEqual({ reserveTokens: D.reserveTokens }); // 8000 out: the default
      expect(Object.values(o).some((v) => v.reserveTokens === RESERVE_LIMIT)).toBe(true); // a model with a large output
      const value = { docs: { "pi.agent": { model: { provider: "a", modelId: "big" } } } };
      expect(usageSummary(value, { contextWindow: () => 1_000_000, compaction: reservingReader(() => ({}), () => [{ provider: "a", id: "big", maxTokens: 64_000, contextWindow: 1_000_000 }]) })).toMatchObject({ compactAt: 1_000_000 - RESERVE_LIMIT });
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  });
});

describe("over HTTP (stub model)", () => {
  let srv: Srv, c: Client;
  const home = join(tmp, "home");
  beforeAll(async () => {
    mkdirSync(join(home, "data"), { recursive: true });
    // the stub model's window is 200000: its own entry compacts above 500 tokens, keeping about 100; another model's entry and a bad
    // general value change nothing for it
    writeFileSync(join(home, "data", COMPACTION_FILE), JSON.stringify({ keepRecentTokens: "bad", modelOverrides: { "piayn-stub/stub": { reserveTokens: 199_500, backgroundTokens: 0, keepRecentTokens: 100 }, "x/y": { reserveTokens: 1 } } }));
    srv = await startServer({ home, seedProject: true });
    c = client(srv.base);
  }, 40_000);
  afterAll(async () => { await srv?.stop(); });

  test("the state's meter has the stub model's threshold; a context above it compacts before the next answer", async () => {
    const id = await newSession(c);
    const state = () => stateOf(c, id);
    const until = <T>(pick: (s: any) => T, ms = 20_000) => pollState(c, id, pick, { ms, every: 25 });
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "x".repeat(4_000) })).status).toBe(202);
    let s = await until((st) => !st.busy && st.items.some((x: any) => x.type === "assistant") && st);
    expect([s.usage.contextWindow, s.usage.compactAt, s.usage.compactBackgroundAt]).toEqual([200_000, 500, 0]);
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "next" })).status).toBe(202);
    s = await until((st) => !st.busy && st.items.filter((x: any) => x.type === "assistant").length >= 2 && st);
    expect(s.items.some((x: any) => x.type === "note" && x.code === "compaction")).toBe(true);
    await waitLog(srv, "compaction.keepRecentTokens \"bad\" is left out");
    // (Stage 12.6d, D652) the requests after it: the summary ends with the session_history note, the same bytes in each
    // (the prompt cache's prefix); the stored summary has no note. Compaction off from here (the file read again), so
    // the three requests share the one summary.
    const file = join(home, "data", COMPACTION_FILE);
    writeFileSync(file, JSON.stringify({ modelOverrides: { "piayn-stub/stub": { enabled: false } } }));
    utimesSync(file, new Date(), new Date(Date.now() + 5_000));
    const sent: string[] = [];
    for (let i = 0; i < 3; i++) {
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_SUMMARY" })).status).toBe(202);
      s = await until((st) => !st.busy && st.items.filter((x: any) => x.type === "assistant" && String(x.text).startsWith("summary=")).length > i && st);
      sent.push(s.items.filter((x: any) => x.type === "assistant" && String(x.text).startsWith("summary=")).at(-1).text);
    }
    expect(sent[0]).toMatch(/^summary=[0-9a-f]{16} end=The entries this summary replaced are still stored: session_history searches, lists and reads them\.$/);
    expect(sent).toEqual([sent[0], sent[0], sent[0]]);
    expect(s.items.filter((x: any) => x.type === "note" && x.code === "compaction").length).toBe(1); // (no compaction between them)
    expect(JSON.stringify(s.items.find((x: any) => x.code === "compaction"))).not.toContain("session_history");
  }, 60_000);
});
