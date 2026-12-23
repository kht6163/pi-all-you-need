// Kinds of background task (Stage 9.5i, D451; design .wt/notes/9.5/design-agy.md §2, §9.2): what a feature (the
// Antigravity connection, 9.5j) starts with its own argv through BackgroundTasks.startArgv — its kind (registerBgKind:
// the end message and card data, an observer of the masked output line by line, a stop by SIGINT first), the key that
// finds it again (a replay starts nothing), env and a folder inside the session's; the log read a whole line at a time
// (OutputLog.readLines); spawnLong's kill({signal: "SIGINT", graceMs}); the server's stop that interrupts such tasks.
// The agent's bash commands stay as they were (their record's keys, their message and card: pinned here).
// Units, plus BackgroundTasks on a real project runner (its session's place stubbed: no server, no agent).
// Run: bun run t tests/background-kinds.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { summarize } from "../src/agent.ts";
import * as BGS from "../src/background.ts";
import * as FBG from "../src/features/background.ts";
import { registerSecret } from "../src/mask.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
import { testRunner } from "./helpers/runner.ts";

cleanEnv();
const tmp = tmpHome("piayn-bgkind-");
const SECRET = "bgkind-secret-value-0123456789abcdef";
registerSecret(SECRET, "test");
const B: any = BGS, F: any = FBG;

describe("kinds of background task: units", () => {
  test("OutputLog.readLines: whole lines from the cursor, a line being written waits (not when final), a line past max goes cut, skipped bytes", () => {
    const log = new BGS.OutputLog(join(tmp, "lines1"), "bgl1", 1 << 20);
    log.append("a\nbb\npart");
    expect(log.readLines(0, 100)).toEqual({ text: "a\nbb\n", from: 0, to: 5, skipped: 0 });
    expect(log.readLines(5, 100)).toEqual({ text: "", from: 5, to: 5, skipped: 0 });
    expect(log.readLines(5, 100, true)).toEqual({ text: "part", from: 5, to: 9, skipped: 0 });
    expect(log.readLines(0, 3)).toEqual({ text: "a\n", from: 0, to: 2, skipped: 0 });
    const long = new BGS.OutputLog(join(tmp, "lines2"), "bgl2", 1 << 20);
    long.append("xxxxxxxx\nyy\n");
    expect(long.readLines(0, 4)).toEqual({ text: "xxxx", from: 0, to: 4, skipped: 0 });
    expect(long.readLines(4, 100).text).toBe("xxxx\nyy\n");
    // the log dropped its start: the cursor before it is skipped up to it
    const cap = new BGS.OutputLog(join(tmp, "lines3"), "bgl3", 4096);
    for (let i = 0; i < 1000; i++) cap.append(`line ${i}\n`);
    const r = cap.readLines(0, 64);
    expect([r.from, r.skipped, r.from === cap.start]).toEqual([cap.start, cap.start, true]);
    expect(r.text.endsWith("\n")).toBe(true);
  });

  test("BgLines: lines across chunks, a line past max skipped whole, the last unfinished one at end, onEnd once, nothing after", () => {
    const got: string[] = [];
    let ends = 0;
    const l = new B.BgLines((x: string) => got.push(x), 10, () => ends++);
    l.push("ab"); l.push("c\nd\n"); l.push("0123456789AB"); l.push("CD\nok\nta"); l.push("il");
    l.end(); l.end(); l.push("more\n");
    expect([got, ends]).toEqual([["abc", "d", "ok", "tail"], 1]);
    const thrower = new B.BgLines(() => { throw new Error("x"); });
    expect(() => { thrower.push("a\n"); thrower.end(); }).not.toThrow();
  });

  test("BgOutput's observe gets the masked text as it goes into the log", () => {
    maskingOn();
    const seen: string[] = [];
    const log = new BGS.OutputLog(join(tmp, "obs1"), "bgo1", 1 << 20);
    const out = new BGS.BgOutput(log, { push: () => {}, fail: (e) => { throw e; }, observe: (t: string) => seen.push(t) } as any);
    out.write(new TextEncoder().encode(`one ${SECRET}\ntwo\n`));
    out.end();
    expect(seen.join("")).toBe("one [REDACTED]\ntwo\n");
    expect(seen.join("")).toBe(log.read(0, 1 << 20).text);
  });

  test("bgEndParts: a bash command's message and card as before (no kind); a kind's own, its kind and detail on the card; a kind whose end throws falls back", () => {
    const r: BGS.BgRecord = { id: "bgx1", sid: "1", command: "npm run dev", cwd: "/p", startedAt: 0, endedAt: 7000, status: "exited", code: 0, notify: true, readAt: 0 };
    expect(B.bgEndParts(r, "out\n", 9000)).toEqual({ text: BGS.bgMessage(r, "out\n", 9000), data: BGS.bgEntryData(r, "out\n", 9000) });
    expect("kind" in B.bgEndParts(r, "out\n", 9000).data).toBe(false);
    B.registerBgKind("unitkind", { end: (x: BGS.BgRecord, out: string) => ({ text: `[background] Unit run ${x.id} ${BGS.bgOutcome(x)}: ${out.trim()}`, data: { n: 1 } }) });
    B.registerBgKind("throwkind", { end: () => { throw new Error("no"); } });
    expect(() => B.registerBgKind("unitkind", {})).toThrow();
    expect(() => B.registerBgKind("Bad Name", {})).toThrow();
    const k = B.bgEndParts({ ...r, kind: "unitkind", key: "k1" }, "out\n", 9000);
    expect(k.text).toBe("[background] Unit run bgx1 exited with code 0: out");
    expect(k.data).toEqual({ ...BGS.bgEntryData(r, "out\n", 9000), kind: "unitkind", detail: { n: 1 } });
    const t = B.bgEndParts({ ...r, kind: "throwkind" }, "out\n", 9000);
    expect([t.text, t.data.kind]).toEqual([BGS.bgMessage(r, "out\n", 9000), "throwkind"]);
  });

  test("a message of several splits at a kind's head line too; the card carries a kind and its detail", () => {
    maskingOn();
    const text = "[background] Task bga1 exited with code 0 after 0s.\nx\n\n[background] Antigravity run bgb2 exited with code 0 after 1s.\ny";
    expect(text.split(BGS.BG_NEXT_PART)).toEqual(["[background] Task bga1 exited with code 0 after 0s.\nx", "[background] Antigravity run bgb2 exited with code 0 after 1s.\ny"]);
    const a = { task: "bga1", command: "echo a", status: "exited", code: 0, ms: 10, output: "a" };
    const b = { task: "bgb2", command: "agy", status: "exited", code: 0, ms: 1000, output: "b", kind: "antigravity", detail: { turns: 3, note: `n ${SECRET}` } };
    const st = summarize({ entries: [{ id: 4, kind: "piayn.background", data: { tasks: [a, b] }, model: [{ role: "user", content: text, timestamp: 6 }] }] }, { full: true });
    expect(st.items.map((i: any) => [i.task, i.kind, i.detail, i.text.slice(0, 30)])).toEqual([
      ["bga1", undefined, undefined, "[background] Task bga1 exited "],
      ["bgb2", "antigravity", { turns: 3, note: "n [REDACTED]" }, "[background] Antigravity run b"],
    ]);
    const odd = summarize({ entries: [{ id: 5, kind: "piayn.background", data: { ...a, kind: "Not A Kind", detail: { x: 1 } }, model: [{ role: "user", content: "x", timestamp: 7 }] }] }, { full: true });
    expect("kind" in odd.items[0] || "detail" in odd.items[0]).toBe(false);
  });
});

const R = await testRunner(tmp);
mkdirSync(join(R.ws, "sub"), { recursive: true });
symlinkSync("/tmp", join(R.ws, "out-link"));

describe("kinds of background task: on a project runner", () => {
  const logs: string[] = [];
  const make = (name: string) => {
    if (typeof F.BackgroundTasks !== "function") throw new Error("no BackgroundTasks");
    class T extends F.BackgroundTasks {
      protected async place(cid: string) { return { sid: String(Number(cid)), cwd: R.ws, backend: R.runner }; }
    }
    const t = new T({ projects: {} as any, backends: {} as any, extensions: { isEnabled: () => true }, log: (l: string) => logs.push(l), dataDir: join(tmp, name), agent: () => { throw new Error("no agent here"); } });
    t.quietMinutes = 0;
    return t as any;
  };
  const seen: string[] = [];
  let ends = 0;
  try {
    B.registerBgKind("testkind", {
      observe: () => ({ line: (l: string) => seen.push(l), end: () => ends++ }),
      end: (r: BGS.BgRecord) => ({ text: `[background] Test run ${r.id} ${BGS.bgOutcome(r)}.`, data: { lines: seen.length } }),
      interruptMs: 2500,
    });
  } catch {}
  const tasks: any[] = [];
  afterAll(async () => { for (const t of tasks) await t.close?.(); });
  const ended = (t: any, id: string) => poll("it ended", () => t.find("7", id), { ok: (r: any) => r && !BGS.bgLive(r.status), ms: 15000 });
  const TRAP = "trap 'echo saved; exit 130' INT; echo ready; while :; do sleep 0.05; done";

  test("spawnLong kill: SIGINT first (the program saves and ends), SIGKILL after the grace when it does not, a plain kill during the grace at once", async () => {
    const read = async (p: any) => new Response(p.stdout).text();
    const a = await R.runner.spawn!(["/bin/bash", "-c", TRAP]);
    a.end();
    const aOut = read(a);
    await Bun.sleep(300);
    a.kill({ signal: "SIGINT", graceMs: 5000 } as any);
    expect(await a.exited).toBeNull();
    expect(await aOut).toBe("ready\nsaved\n");
    const t0 = performance.now();
    const b = await R.runner.spawn!(["/bin/bash", "-c", "trap '' INT; echo ready; sleep 30"]);
    b.end();
    await Bun.sleep(300);
    b.kill({ signal: "SIGINT", graceMs: 400 } as any);
    expect(await b.exited).toBeNull();
    expect(performance.now() - t0).toBeLessThan(5000);
    const c = await R.runner.spawn!(["/bin/bash", "-c", "trap '' INT; sleep 30"]);
    c.end();
    await Bun.sleep(200);
    c.kill({ signal: "SIGINT", graceMs: 60_000 } as any);
    const t1 = performance.now();
    c.kill();
    expect(await c.exited).toBeNull();
    expect(performance.now() - t1).toBeLessThan(3000);
  }, 20000);

  test("a bash command's record keeps its keys (no kind, no key); startArgv: its argv, env and folder, the kind's observer line by line (masked), the same key starts nothing new, readLines", async () => {
    maskingOn();
    const t = make("one");
    tasks.push(t);
    const plain = await t.start("7", "echo plain", false);
    await ended(t, plain.id);
    expect(Object.keys(plain)).toEqual(["id", "sid", "command", "cwd", "startedAt", "status", "code", "notify", "readAt", "quietMinutes", "quietMs", "pid", "endedAt", "bytes", "told"]);
    const stored = JSON.parse(readFileSync(join(tmp, "one", "background", "tasks.json"), "utf8"));
    expect(Object.keys(stored[0])).toEqual(Object.keys(plain));
    const argv = ["/bin/bash", "-c", 'exec 2>&1 "$@"', "piayn-test", "/bin/sh", "-c", `echo "foo=$FOO"; pwd; echo "key ${SECRET}"; echo oops >&2; printf tail`];
    const o = { kind: "testkind", key: "call:1", argv, command: "test run (a task)", env: { FOO: "bar baz" }, folder: "sub", notify: false };
    const [r, again] = await Promise.all([t.startArgv("7", o), t.startArgv("7", o)]);
    expect(again.id).toBe(r.id);
    expect(t.of("7").filter((x: any) => x.key === "call:1").length).toBe(1);
    expect(r).toMatchObject({ kind: "testkind", key: "call:1", command: "test run (a task)", cwd: join(R.ws, "sub") });
    await ended(t, r.id);
    expect(t.find("7", r.id)).toMatchObject({ status: "exited", code: 0 });
    expect([seen, ends]).toEqual([["foo=bar baz", join(R.ws, "sub"), "key [REDACTED]", "oops", "tail"], 1]);
    expect((await t.startArgv("7", o)).id).toBe(r.id); // (ended: still found by its key)
    expect(t.findKey("7", "call:1").id).toBe(r.id);
    expect(t.view(t.find("7", r.id)).kind).toBe("testkind");
    // whole lines from the cursor: an ended task's last one too
    const first = t.readLines("7", r.id, 20);
    expect([first.text, first.from]).toEqual(["foo=bar baz\n", 0]);
    const rest = t.readLines("7", r.id);
    expect(rest.text).toBe(`${join(R.ws, "sub")}\nkey [REDACTED]\noops\ntail`);
    expect(t.readLines("7", r.id).text).toBe("");
    // refused: a folder outside the session's (.., a link out, a file), a kind not registered, a bad key
    const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e instanceof BGS.BgRefused ? `${e.status} ${e.code}` : "error"; } };
    expect(await Promise.all([
      code(t.startArgv("7", { ...o, key: "k2", folder: ".." })), code(t.startArgv("7", { ...o, key: "k3", folder: "out-link" })), code(t.startArgv("7", { ...o, key: "k4", folder: "/tmp" })),
      code(t.startArgv("7", { ...o, key: "k5", kind: "nokind" })), code(t.startArgv("7", { ...o, key: "bad key" })),
    ])).toEqual(["400 bad_folder", "400 bad_folder", "400 bad_folder", "error", "error"]);
  }, 30000);

  test("a kind's stop: SIGINT first (its output kept), then stopped; the server's stop interrupts it too, waiting for it (lost)", async () => {
    const t = make("two");
    tasks.push(t);
    const o = { kind: "testkind", argv: ["/bin/bash", "-c", TRAP], command: "trap test", notify: false };
    const r = await t.startArgv("7", { ...o, key: "s1" });
    await poll("ready", () => t.readLines("7", r.id), { ok: (g: any) => g.text.includes("ready"), ms: 10000 });
    const stopped = await t.stop("7", r.id);
    expect(stopped.status).toBe("stopped");
    expect(t.readLines("7", r.id).text).toBe("saved\n");
    const c = make("three");
    const l = await c.startArgv("7", { ...o, key: "c1" });
    await poll("ready", () => c.readLines("7", l.id), { ok: (g: any) => g.text.includes("ready"), ms: 10000 });
    const t0 = performance.now();
    await c.close();
    expect(performance.now() - t0).toBeLessThan(BGS.BG_CLOSE_GRACE_MS ?? 3000);
    expect(c.find("7", l.id)).toMatchObject({ status: "lost", code: null, told: true });
    expect(c.readLines("7", l.id).text).toBe("saved\n");
    // a bash command at the server's stop: no wait, as before
    const d = make("four");
    const p = await d.start("7", "sleep 30", false);
    const t1 = performance.now();
    await d.close();
    expect(performance.now() - t1).toBeLessThan(200);
    expect(d.find("7", p.id).status).toBe("lost");
    await R.runners.stop();
  }, 30000);
});
