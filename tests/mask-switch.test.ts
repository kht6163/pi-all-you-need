// The switch "secret-masking" (Stage 13.0g, D669, src/mask-switch.ts): off by default. Off, src/mask.ts changes no text,
// holds no stream back, drops nothing at a cut and refuses nothing, while its cuts to a length stay; the server opens
// none of the files it masks for (~/.pi/agent, gh). On and off again on a running server, at once. What the masking does
// while it is on is the other files' (tests/helpers/masking.ts maskingOn); MCP results: tests/mcp-agent.test.ts;
// commits: tests/commit-http.test.ts; the MCP save checks: tests/mcp-config.test.ts.
// Run:
//   bun test tests/mask-switch.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agySecretKinds } from "../src/agy.ts";
import { extensionDefaults, extensionSettings } from "../src/features/extensions.ts";
import { checkTail } from "../src/goals.ts";
import { checkMessage } from "../src/commit.ts";
import { MASKING_EXTENSION, checkSecrets, containsKnownSecret, containsKnownSecretDeep, createMaskMemo, cutHead, cutTail, DISPLAY_MAX_CHARS, errLine, forcedCut, knownSecretCount, maskAll, maskAllClipped, maskClip, maskDeep, maskEpoch, maskExec, maskHead, maskingOn as isOn, rawCutStart, registerSecret, savedMasking, StreamingPrefix, StreamMasker } from "../src/mask.ts";
import "../src/mask-switch.ts";
import { classifyEnv } from "../src/mcp/import.ts";
import { headerLooksSecret } from "../src/models-config.ts";
import { STUB_HOLD_HEAD } from "../src/stub-models.ts";
import { shellCommand, shellOutput } from "../src/shell.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { client, runTools, sh, sseState, waitReply, type Client } from "./helpers/http.ts";
import { maskingOn, switchMasking } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
import { hostHomeOf, startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-mask-switch-");
const SECRET = `mask-switch-known-${TAG}-7f3a`;
const GHP = `ghp_${"a1B2c3D4e5F6".repeat(3)}`;
const TEXT = `key ${SECRET} token ${GHP} Authorization: Bearer ${"up1Oad".repeat(6)} https://u:pass-word@h/?token=abc`;

describe("off (the default): src/mask.ts", () => {
  test("a new install and one that never chose: off; only the saved choice turns it on", () => {
    expect(extensionDefaults.isEnabled(MASKING_EXTENSION)).toBe(false);
    const dir = join(tmp, "choice"), file = join(dir, "extensions.json");
    mkdirSync(dir);
    expect(savedMasking(dir)).toBe(false);
    writeFileSync(file, JSON.stringify({ version: 1, on: { mcp: true } }));
    expect([savedMasking(dir), extensionSettings({ file }).isEnabled(MASKING_EXTENSION)]).toEqual([false, false]);
    extensionSettings({ file }).set(MASKING_EXTENSION, true);
    expect([savedMasking(dir), extensionSettings({ file }).isEnabled(MASKING_EXTENSION)]).toEqual([true, true]);
    writeFileSync(file, "not json");
    expect(savedMasking(dir)).toBe(false);
  });

  test("no text is changed, none is refused; turned on, the values registered meanwhile are masked at once", () => {
    registerSecret(SECRET);
    expect(isOn()).toBe(false);
    for (const f of [maskAll, maskExec, (t: string) => maskDeep({ t }).t, (t: string) => maskClip(t, 1000), (t: string) => maskClip(t, 1000, { exec: true, cut: "both", lines: "both" }), (t: string) => maskHead(t, 1000), (t: string) => createMaskMemo().deep(t), (t: string) => errLine(new Error(t), 1000), (t: string) => cutTail(t).text, (t: string) => cutHead(t).text]) expect(f(TEXT)).toBe(TEXT);
    expect([containsKnownSecret(TEXT), containsKnownSecretDeep({ a: [TEXT] }), checkSecrets(TEXT), rawCutStart(TEXT)]).toEqual([false, false, "ok", 0]);
    expect(shellCommand(`echo ${SECRET}`)).toBe(`echo ${SECRET}`);
    expect(checkMessage(`subject\n\n${TEXT}`).message).toContain(TEXT);
    expect(shellOutput(`${"k".repeat(30)}${SECRET}\nnext`, true)).toBe(`${"k".repeat(30)}${SECRET}\nnext`); // (a kept end: its first line too)
    expect(checkTail("k".repeat(20_000)).length).toBeGreaterThan(1000);
    const epoch = maskEpoch(), count = knownSecretCount(), memo = createMaskMemo();
    expect(memo.deep(TEXT)).toBe(TEXT);
    maskingOn();
    expect([maskEpoch() === epoch, knownSecretCount() === count]).toEqual([false, false]);
    for (const m of [maskAll(TEXT), memo.deep(TEXT)]) for (const v of [SECRET, GHP, "up1Oad", "pass-word"]) expect(m).not.toContain(v);
    expect([maskExec(TEXT).includes(SECRET), maskExec(TEXT).includes(GHP), containsKnownSecret(TEXT)]).toEqual([false, true, true]);
  });

  test("the cuts stay: the length, `more`, either end, no pair split, 1 MiB", () => {
    expect(isOn()).toBe(false);
    expect(maskClip("abcdefghij", 5, { more: "…" })).toBe("abcd…");
    expect(maskClip("abcdefghij", 5, { more: "…", end: true })).toBe("…ghij");
    expect([maskClip("ab😀cd", 3), maskClip("ab😀cd", 3, { end: true })]).toEqual(["ab", "cd"]);
    expect(maskClip("x".repeat(9000), 200, { cut: "both" })).toBe("x".repeat(200));
    expect(errLine(new Error("y".repeat(500)))).toHaveLength(200);
    const big = `${"a".repeat(DISPLAY_MAX_CHARS - 1)}😀 the rest`; // (one run: masking on moves the cut before all of it)
    expect(maskAllClipped(big)).toEqual({ text: "a".repeat(DISPLAY_MAX_CHARS - 1), truncated: true });
    expect(maskAll(big)).toBe(`${"a".repeat(DISPLAY_MAX_CHARS - 1)}\n[... 11 more characters not shown]`);
    expect([forcedCut("a".repeat(9000)), forcedCut("ab😀".slice(0, 3))]).toEqual([9000, 2]);
  });

  test("a stream is not held: each chunk goes out as it comes, the live text to its last character; turned on or off on the way", () => {
    registerSecret(SECRET);
    const out: string[] = [], m = new StreamMasker((t) => out.push(t)), p = new StreamingPrefix();
    m.push("no-white-space");
    expect([out, m.held]).toEqual([["no-white-space"], 0]);
    expect([p.get(""), p.get("half a wo", "half a wo")]).toEqual(["", "half a wo"]);
    maskingOn();
    m.push(`${SECRET.slice(0, 20)}`);
    expect([out.length, m.held]).toEqual([1, 20]);
    m.push(`${SECRET.slice(20)} `);
    m.flush();
    expect(out.join("")).toBe("no-white-space[REDACTED] ");
    const long = `half a word ${SECRET} ${"w ".repeat(100)}`;
    expect(p.get(long, long.slice(9))).toStartWith("half a word [REDACTED] w ");
  });

  test("not masking, the same while it is off: what is saved in a plain field, agy's own shapes", () => {
    expect(isOn()).toBe(false);
    expect([headerLooksSecret("X-Custom", GHP), headerLooksSecret("Authorization", "x"), headerLooksSecret("X-Custom", "blue")]).toEqual([true, true, false]);
    expect([classifyEnv("COLOR", GHP, "global").secret, classifyEnv("COLOR", "blue", "global").secret]).toEqual([true, false]);
    expect(agySecretKinds(`x ${GHP} y`)).toHaveLength(1);
  });
});

describe("a running server", () => {
  const home = join(tmp, "home"), gh = join(tmp, "gh-config"), piDir = join(hostHomeOf(home), ".pi", "agent");
  const PI_KEY = `msPi${TAG}Zq9xW7kLm2`, GH_TOKEN = `gho_ms${TAG}Zq9xW7k`;
  let s: Srv, c: Client, sid = "";
  const db = () => Buffer.concat(["piayn.sqlite", "piayn.sqlite-wal"].map((f) => { try { return readFileSync(join(home, "data", f)); } catch { return Buffer.alloc(0); } }));
  const owner = async () => (await c.get("/api/me")).j.cache.owner as string;
  const show = `cat ~/.pi/agent/auth.json; echo " ${SECRET} ${GHP}"`;
  beforeAll(async () => {
    mkdirSync(join(gh, "fake"), { recursive: true });
    writeFileSync(join(gh, "hosts.yml"), "github.com:\n    users:\n        piayn-owner:\n    user: piayn-owner\n");
    writeFileSync(join(gh, "fake", "auth-token-github.com-piayn-owner"), `${GH_TOKEN}\n`);
    mkdirSync(piDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(piDir, "auth.json"), JSON.stringify({ openai: { type: "api_key", key: PI_KEY } }), { mode: 0o600 });
    s = await startServer({ home, seedProject: true, env: { PIAYN_STUB_SECRET: SECRET, PIAYN_GH: join(ROOT, "tests/fixtures/fake-gh"), GH_CONFIG_DIR: gh } });
    c = client(s.base);
    sid = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  }, 40_000);
  afterAll(async () => { await s?.stop(); });

  test("off: a command holding a known key runs; the result, what the model got, the stored entry and the live answer hold it as it is; no key file read, gh not asked", async () => {
    expect((await c.get("/api/extensions")).j.extensions.find((e: any) => e.id === MASKING_EXTENSION)).toEqual({ id: MASKING_EXTENSION, on: false, default: false, set: false });
    expect((await c.get("/api/mcp")).j.masking).toBe(false);
    const t = await sh(c, sid, show);
    expect(t.args.command).toBe(show);
    const { text } = await waitReply(c, sid, "tool finished:");
    const stored = (await c.get(`/api/sessions/${sid}/entry/${t.resultEntryId}`)).j.text;
    for (const shown of [String(t.output), text, stored]) for (const v of [PI_KEY, SECRET, GHP]) expect(shown).toContain(v);
    expect(db().includes(Buffer.from(SECRET))).toBe(true);
    // "!cmd"
    expect((await c.post(`/api/sessions/${sid}/shell`, { command: `echo ${SECRET}` })).status).toBe(202);
    await poll("the command's card", async () => (await c.get(`/api/sessions/${sid}/state`)).j.items.some((i: any) => i.type === "shell" && i.command === `echo ${SECRET}` && String(i.output).includes(SECRET)));
    // a streaming answer: to its last character (masking on holds the last 128 or more back)
    const flag = join(tmp, "hold");
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: `STUB_HOLD:${flag}` })).status).toBe(202);
    const live = await poll("the live answer", async () => { const st = (await c.get(`/api/sessions/${sid}/state`)).j; return st.busy && st.items.at(-1)?.type === "assistant" && String(st.items.at(-1).text).trimEnd() === STUB_HOLD_HEAD.trimEnd() && st.items.at(-1).text.trimEnd(); });
    expect(live).toBe(STUB_HOLD_HEAD.trimEnd());
    writeFileSync(flag, "");
    await waitReply(c, sid, "released");
    expect(s.log()).not.toContain("masking:");
    expect(existsSync(join(gh, "gh.log"))).toBe(false);
  }, 40_000);

  test("on: at once, without a restart — the keys read, gh asked, the open stream pushed again, the next call refused or masked; off again: as they are", async () => {
    const stream = await sseState(s.base, sid, (st) => JSON.stringify(st.items).includes(SECRET));
    const before = await owner();
    try {
      await switchMasking(s, true);
      await stream.until((st: any) => { const t = JSON.stringify(st.items); return t.includes("[REDACTED]") && ![SECRET, GHP, PI_KEY].some((v) => t.includes(v)); }, 10_000);
      await waitLog(s, "masking: ~/.pi/agent/auth.json read: 1 value(s) masked");
      await waitLog(s, "masking: gh's stored token(s) masked: 1 (github.com)");
      expect([(await c.get("/api/mcp")).j.masking, (await owner()) === before]).toEqual([true, false]);
      const [refused] = await runTools(c, sid, `STUB_SECRET_TOOL:bash {"command":"echo @STUB_SECRET@"}`);
      expect([refused.status, String(refused.output).includes("arguments contain a secret value")]).toEqual(["error", true]);
      const t = await sh(c, sid, `cat ~/.pi/agent/auth.json '${join(gh, "fake", "auth-token-github.com-piayn-owner")}'`);
      expect([t.output.includes("[REDACTED]"), t.output.includes(PI_KEY), t.output.includes(GH_TOKEN)]).toEqual([true, false, false]);
      await switchMasking(s, false);
      await stream.until((st: any) => JSON.stringify(st.items).includes(SECRET), 10_000);
    } finally { stream.close(); }
    expect(await owner()).toBe(before);
    const again = await sh(c, sid, show);
    for (const v of [PI_KEY, SECRET, GHP]) expect(String(again.output)).toContain(v);
    // what was stored masked stays so
    expect(JSON.stringify((await c.get(`/api/sessions/${sid}/state`)).j.items)).toContain("[REDACTED]");
  }, 40_000);

  test("(13.0i) on and off: what the open session's state holds beside its transcript follows at once (the goal, a scheduled message, a background task, a running !cmd), a failed run's row too", async () => {
    const mk = async () => String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    const id = await mk(), failed = await mk();
    expect((await c.post(`/api/sessions/${failed}/messages`, { text: `STUB_LIMIT:${JSON.stringify({ until: Date.now() + 3_600_000, status: 400, text: `400 invalid_request_error: ${SECRET}` })}` })).status).toBe(202);
    const row = async () => String((await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === failed)?.failed ?? "");
    await poll("the failed row", async () => (await row()).includes(SECRET), { ms: 15_000 });
    await runTools(c, id, `STUB_TOOL:background ${JSON.stringify({ action: "start", command: `sleep 60; echo ${SECRET}` })}`);
    expect((await c.post(`/api/sessions/${id}/schedules`, { when: "in 5h", text: `later ${SECRET}` })).status).toBe(201);
    expect((await c.post(`/api/sessions/${id}/goal`, { command: `test ${SECRET}` })).status).toBe(200);
    expect((await c.post(`/api/sessions/${id}/shell`, { command: `sleep 60; echo ${SECRET}` })).status).toBe(202);
    const held = (st: any) => [st.goal?.command, st.schedules?.[0]?.text, st.background?.tasks?.[0]?.command ?? st.background?.[0]?.command, st.shell?.running?.command].map(String);
    const plain = [`test ${SECRET}`, `later ${SECRET}`, `sleep 60; echo ${SECRET}`, `sleep 60; echo ${SECRET}`], hidden = plain.map((x) => x.replace(SECRET, "[REDACTED]"));
    const same = (a: string[]) => (st: any) => JSON.stringify(held(st)) === JSON.stringify(a);
    const stream = await sseState(s.base, id, same(plain));
    try {
      await switchMasking(s, true);
      await stream.until(same(hidden), 10_000);
      await poll("the row masked", async () => { const r = await row(); return r.includes("[REDACTED]") && !r.includes(SECRET); });
      await switchMasking(s, false);
      await stream.until(same(plain), 10_000);
      await poll("the row as it was", async () => (await row()).includes(SECRET));
    } finally { stream.close(); await c.post(`/api/sessions/${id}/shell/stop`, {}); }
  }, 60_000);
});
