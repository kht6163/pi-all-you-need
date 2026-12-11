// Antigravity's lookups (Stage 9.5k, D451; src/features/antigravity.ts AntigravityService.lookup; design
// .wt/notes/9.5/design-agy.md §5): `agy models`, `agy agents` and `agy --version` run only when the settings sheet asks
// (GET /api/antigravity/models | agents | spec) — never while the switch is off; through hostRun with a neutral empty
// cwd, the project environment's names only (no inbox, no provider key), a time limit, an output cap; one run at a time
// per lookup, kept 5 minutes (refresh=1 runs it again). Tests run tests/fixtures/fake-agy only.
// Run: bun run t tests/agy-lookup.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { agyEnv, fakeAgyCalls, fakeAgyDir, fakeAgyQuery, fakeAgyRelease } from "./helpers/agy.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { hostHomeOf, startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-agyq-");

describe("Antigravity's lookups over HTTP (the fake agy)", () => {
  const home = join(tmp, "home");
  const hostHome = hostHomeOf(home);
  let s: Srv, c: Client;
  beforeAll(async () => {
    s = await startServer({ home, env: { ...agyEnv(), PIAYN_AGY_LOOKUP_MS: "4000" } });
    c = client(s.base);
    fakeAgyDir(hostHome);
  }, 40_000);
  afterAll(async () => { await s?.stop(); });
  const lookups = () => fakeAgyCalls(hostHome).filter((x) => ["models", "agents", "--version"].includes(x.argv[0]!));

  test("off: 409 agy_off, and the spec has no version: nothing ran", async () => {
    const m = await c.get("/api/antigravity/models");
    expect([m.status, m.j.code]).toEqual([409, "agy_off"]);
    expect((await c.get("/api/antigravity/agents")).j.code).toBe("agy_off");
    expect((await c.get("/api/antigravity/spec")).j.version).toBeUndefined();
    expect(lookups()).toEqual([]);
  }, 20_000);

  test("on: the models, the agents, the version; a neutral cwd and the project environment's names only", async () => {
    expect((await c.post("/api/extensions", { id: "antigravity", on: true })).status).toBe(200);
    const m = await c.get("/api/antigravity/models");
    expect(m.status).toBe(200);
    expect(m.j.models.map((x: any) => x.id)).toEqual(["gemini-4-neon-high", "gemini-4-neon-low", "gemini-4-flash", "gemini-pro-orchestrator"]);
    expect(m.j.models[0]).toMatchObject({ family: "Gemini 4 Neon", variant: "High", bakedEffort: true });
    expect(m.j.at).toBeGreaterThan(0);
    expect((await c.get("/api/antigravity/agents")).j.agents.map((x: any) => x.id)).toEqual(["piayn-worker", "reviewer"]);
    expect((await c.get("/api/antigravity/spec")).j.version).toBe("agy 0.0.0-fake");
    const calls = lookups();
    expect(calls.map((x) => x.argv)).toEqual([["models"], ["agents"], ["--version"]]);
    expect(calls[0]!.cwd).toBe(join(home, "data", "run", "antigravity-cwd"));
    expect(calls[0]!.home).toBe(hostHome);
    expect(calls[0]!.env.filter((n) => n !== "PWD" && n !== "SHLVL" && n !== "_" && n !== "TZ")).toEqual(["HOME", "LANG", "LOGNAME", "PATH", "TERM", "USER"]); // (TZ: the server's when it has one, D579)
    await waitLog(s, "antigravity: agy models looked up (4 entries)");
  }, 30_000);

  test("kept 5 minutes: asked again, nothing runs; refresh=1 runs it again; two at once run it once", async () => {
    const n = lookups().length;
    expect((await c.get("/api/antigravity/models")).j.models.length).toBe(4);
    expect((await c.get("/api/antigravity/spec")).j.version).toBe("agy 0.0.0-fake");
    expect(lookups().length).toBe(n);
    // two at once (Stage 10.6x): the first run held in the fake until the second asker has joined it (the server says
    // so), then let go. Two requests sent together are not at once on the server: on the macOS runner the second came
    // after the first's run had ended (a few tens of ms) and rightly ran agy again (run 47985613340: n + 2).
    fakeAgyQuery(hostHome, "hold");
    try {
      const first = c.get("/api/antigravity/models?refresh=1");
      await poll("the first lookup running", () => lookups().length === n + 1, { ms: 10_000 });
      const second = c.get("/api/antigravity/models?refresh=1");
      await waitLog(s, "antigravity: agy models lookup asked again while it runs: one run");
      expect(lookups().length).toBe(n + 1);
      fakeAgyRelease(hostHome);
      const [a, b] = await Promise.all([first, second]);
      expect([a.status, b.status, a.j.models.length, b.j.models.length, a.j.at === b.j.at]).toEqual([200, 200, 4, 4, true]);
    } finally { fakeAgyRelease(hostHome); }
    fakeAgyQuery(hostHome, "");
    expect(lookups().length).toBe(n + 1);
  }, 30_000);

  test("a failure, too much output, a hang: 502 agy_lookup_failed (the error's end, masked); the cache is kept", async () => {
    fakeAgyQuery(hostHome, "fail");
    const f = await c.get("/api/antigravity/agents?refresh=1");
    expect([f.status, f.j.code]).toEqual([502, "agy_lookup_failed"]);
    expect(f.j.error).toContain("exit 1");
    expect(f.j.error).toContain("third line");
    fakeAgyQuery(hostHome, "huge");
    const h = await c.get("/api/antigravity/agents?refresh=1");
    expect([h.status, h.j.code]).toEqual([502, "agy_lookup_failed"]);
    expect(h.j.error).toContain("256 KiB");
    fakeAgyQuery(hostHome, "slow");
    const t0 = Date.now();
    const t = await c.get("/api/antigravity/agents?refresh=1");
    expect([t.status, t.j.code]).toEqual([502, "agy_lookup_failed"]);
    expect(t.j.error).toContain("did not answer");
    expect(Date.now() - t0).toBeLessThan(10_000);
    fakeAgyQuery(hostHome, "");
    // (a failed lookup does not drop what was kept)
    expect((await c.get("/api/antigravity/models")).j.models.length).toBe(4);
    await waitLog(s, "antigravity: agy agents lookup failed");
  }, 40_000);
});
