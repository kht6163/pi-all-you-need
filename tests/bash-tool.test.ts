// Stage 3.9w2 (D186): the bash tool's timeout — 120 s unless the model passes `timeout`, up to 1800 s — and code mode on by
// default (src/codemode.ts DEFAULT_CODE_MODE; the store's default and storage: tests/server-providers-settings.test.ts).
// Stage 6.2f (D345): an SSH host's window (src/ssh/remote-run.ts windowCut: only the tail of a long output crosses, the
// rest announced as a skip) reaches the model's output with the skips' counts added up; Stage 6.2g: the window's start,
// cut in the raw text before the masking, shows no part of a known value or a login token it split.
// Stage 6.2y (D347): the description says the window the model gets (400 lines, 16KB), not pi-durable's defaults.
// Stage 6.6b (D356): the `timeout` argument's description says the default and the cap a call runs with, not
// pi-durable's "no default timeout".
import { beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { OutputBuffer } from "@earendil-works/chord/output";
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { BASH_DEFAULT_TIMEOUT_SEC, BASH_MAX_TIMEOUT_SEC, bashTimeout, createSafeBashTool, keepOutput, safeBash } from "../src/bash-tool.ts";
import { CODEMODE_TIMEOUT_MS, DEFAULT_CODE_MODE } from "../src/codemode.ts";
import { registerSecret, setTokenHashSource } from "../src/mask.ts";
import { utf8Length, windowCut } from "../src/ssh/remote-run.ts";
import { maskingOn } from "./helpers/masking.ts";

describe("bash timeout (Stage 3.9w2)", () => {
  test("the model's timeout when positive, else the default; never over the cap", () => {
    expect([BASH_DEFAULT_TIMEOUT_SEC, BASH_MAX_TIMEOUT_SEC]).toEqual([120, 1800]);
    const t = (asked: unknown) => bashTimeout(asked, BASH_DEFAULT_TIMEOUT_SEC, BASH_MAX_TIMEOUT_SEC);
    expect([t(undefined), t(0), t(-5), t("600"), t(Number.NaN), t(30), t(600), t(1800), t(1801), t(Infinity)]).toEqual([120, 120, 120, 120, 120, 30, 600, 1800, 1800, 1800]);
  });

  test("the description tells the model the default, how to ask for more, the cap, and the background tool", () => {
    const d = createSafeBashTool({}).description;
    expect(d).toContain("The timeout is 120s unless you pass `timeout` (seconds)");
    expect(d).toContain("up to 1800s");
    expect(d).toContain("background tool");
    // options still narrow it; a default above the cap is the cap
    const n = createSafeBashTool({ defaultTimeoutSec: 900, maxTimeoutSec: 300 }).description;
    expect([n.includes("The timeout is 300s"), n.includes("up to 300s")]).toEqual([true, true]);
  });

  test("(Stage 6.2y, D347) the description's window is the one the model gets: the tool's limits, as pi-durable's buffer keeps them", () => {
    // pi-durable's own sentence names its default limits (2000 lines, 50KB: the spill's thresholds); the model gets the
    // tail window of the tool's outputLimits (harness/tool.js: an OutputBuffer of them, and an SSH host's window is the
    // same limits, outputWindow). Before: "last 2000 lines or 50KB" for a window of 400 lines, 16 KiB.
    const sentence = /Output is truncated to last (\d+) lines or (\d+)(KB| bytes) \(whichever is hit first\)\./;
    const said = (d: string) => { const m = sentence.exec(d); return m ? [Number(m[1]), Number(m[2]) * (m[3] === "KB" ? 1024 : 1)] : undefined; };
    const base = createBashTool({}).description;
    const tool: any = createSafeBashTool({});
    expect(said(tool.description)).toEqual([tool.outputLimits.maxLines, tool.outputLimits.maxBytes]);
    expect(said(tool.description)).toEqual([400, 16 * 1024]);
    expect(said(tool.description)).not.toEqual(said(base));
    expect(tool.description).not.toContain("temp file");
    // what a buffer of those limits keeps: the last 400 lines, the last 16 KiB of one long line
    const lines = new OutputBuffer(tool.outputLimits);
    lines.push(Array.from({ length: 1000 }, (_, i) => `${i + 1}\n`).join(""));
    const long = new OutputBuffer(tool.outputLimits);
    long.push("a".repeat(100_000));
    expect([lines.snapshot().text.split("\n").length - 1, Buffer.byteLength(long.snapshot().text)]).toEqual(said(tool.description)!);
    // other limits: the description follows them (whole KiB as pi-durable writes them, else bytes)
    const n: any = createSafeBashTool({ maxLines: 100, maxBytes: 4096 });
    expect([said(n.description), n.outputLimits.maxLines, n.outputLimits.maxBytes]).toEqual([[100, 4096], 100, 4096]);
    expect(said(createSafeBashTool({ maxBytes: 1000 }).description)).toEqual([400, 1000]);
    // the rest as it was (pi-durable's words without the temp file, then piayn's): only that sentence changed (Stage
    // 6.4c, D351: and piayn's first, "Runs in a sandbox that only sees the project folder.", went with the sandbox)
    const head = base.replace(" If truncated, full output is saved to a temp file.", "").replace(sentence, "S");
    expect(tool.description.replace(sentence, "S").startsWith(`${head} The timeout is `)).toBe(true);
    expect(tool.description).not.toContain("sandbox");
  });

  test("(Stage 6.6b, D356) the `timeout` argument's description says the default and the cap a call runs with (pi-durable's: \"no default timeout\")", () => {
    const desc = (t: any): string => t.parameters.properties.timeout.description;
    const nums = (s: string) => (s.match(/\d+/g) ?? []).map(Number);
    const base: any = createBashTool({});
    const tool: any = createSafeBashTool({});
    expect(desc(base)).toBe("Timeout in seconds (optional, no default timeout)");
    expect(desc(tool)).toBe("Timeout in seconds (optional, default 120, at most 1800)");
    // the numbers are what a call runs with: none asked, the default; more than the cap, the cap
    const max = Number.MAX_SAFE_INTEGER;
    expect(nums(desc(tool))).toEqual([bashTimeout(undefined, BASH_DEFAULT_TIMEOUT_SEC, BASH_MAX_TIMEOUT_SEC), bashTimeout(max, BASH_DEFAULT_TIMEOUT_SEC, BASH_MAX_TIMEOUT_SEC)]);
    // other limits: it follows them (a default above the cap is the cap), as the tool's description does
    expect(nums(desc(createSafeBashTool({ defaultTimeoutSec: 900, maxTimeoutSec: 300 })))).toEqual([300, 300]);
    expect(nums(desc(createSafeBashTool({ defaultTimeoutSec: 30 })))).toEqual([30, 1800]);
    // only that description changed: the rest of the schema is pi-durable's, and pi-durable's own object is untouched
    const blank = (p: any) => ({ ...p, properties: { ...p.properties, timeout: { ...p.properties.timeout, description: "" } } });
    expect(blank(tool.parameters)).toEqual(blank(base.parameters));
    expect(desc(createBashTool({}))).toBe(desc(base));
    expect(tool.parameters).not.toBe(base.parameters);
  });

  test("a code mode script may wait on the longest bash call; code mode is on by default", () => {
    expect(CODEMODE_TIMEOUT_MS).toBeGreaterThanOrEqual(BASH_MAX_TIMEOUT_SEC * 1000);
    expect(DEFAULT_CODE_MODE).toBe("on");
  });
});

type Skip = { bytes: number; newlines: number; endsWithNewline: boolean };
/** safeBash's output limits (createSafeBashTool's defaults), as pi-durable's tool api keeps them. */
const LIMITS = { retain: "tail" as const, maxBytes: 16 * 1024, maxLines: 400 };
const newlines = (s: string) => s.split("\n").length - 1;
/**
 * What an SSH host's helper sends of an output that arrives in `pieces`, one flush each (src/ssh/remote-run.ts flush): a
 * piece within the window as it is; past it, its omitted start as a skip and the tail windowCut keeps.
 */
function windowed(pieces: string[]): [string, Skip?][] {
  return pieces.map((p) => {
    const cut = windowCut(p, LIMITS.maxBytes, LIMITS.maxLines);
    if (cut === 0) return [p];
    const s = p.slice(0, cut);
    return [p.slice(cut), { bytes: utf8Length(s), newlines: newlines(s), endsWithNewline: s.endsWith("\n") }];
  });
}
/**
 * safeBash around a bash that writes `sends` as pi-durable's bash does (api.output(text, info.skipped)), against the api
 * pi-durable gives a tool (harness/tool.js: an OutputBuffer of the tool's limits; retainedOutput's truncated is
 * droppedBytes > 0): the tool's result and what the buffer kept.
 */
async function run(sends: [string, Skip?][]) {
  const buf = new OutputBuffer(LIMITS);
  const api = {
    output: (chunk: string, skipped?: Skip) => { buf.push(chunk, skipped as any); },
    retainedOutput: () => { const r = buf.snapshot(); return { text: r.text, truncated: r.droppedBytes > 0 }; },
    diagnostic() {},
  };
  const base = {
    name: "bash", description: "", parameters: {},
    execute: async (_args: any, a: any) => {
      for (const [text, skip] of sends) a.output(text, skip);
      const r = a.retainedOutput();
      return { structuredOutput: { output: r.text, truncated: r.truncated, exitCode: 0 } };
    },
  };
  const res: any = await safeBash(base as any, {}).execute({ command: "x" }, api, {});
  return { res, kept: buf.snapshot() };
}
/** The same output written whole (a local project's bash: no window). */
function whole(raw: string) {
  const buf = new OutputBuffer(LIMITS);
  buf.push(raw);
  return buf.snapshot();
}

describe("an SSH host's window (Stage 6.2f, D345)", () => {
  test("the skips' counts add up: the same kept text, dropped bytes and lines as the whole output; truncated", async () => {
    const line = (i: number) => `line ${i} ${".".repeat(i % 50)}\n`;
    const lines = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => line(a + i)).join("");
    // flushes past the window (by lines; by bytes: a long line), one within it, then past it again
    const pieces = [lines(0, 1000), `${"x".repeat(40_000)}\n${lines(1000, 1010)}`, lines(1010, 1020), lines(1020, 3000)];
    const sends = windowed(pieces);
    expect(sends.map((s) => !!s[1])).toEqual([true, true, false, true]);
    const { res, kept } = await run(sends);
    const all = whole(pieces.join(""));
    // (before: skipped += skip made the string "0[object Object]", whose .bytes is undefined: NaN counts, truncated false)
    expect([kept.text === all.text, kept.droppedBytes, kept.droppedLines]).toEqual([true, all.droppedBytes, all.droppedLines]);
    expect(Number.isInteger(kept.droppedBytes) && kept.droppedBytes > 0).toBe(true);
    expect([res.structuredOutput.truncated, res.structuredOutput.output === all.text]).toEqual([true, true]);
  });

  test("a skip with no text after it (the stream's last flush) still counts", async () => {
    const { kept } = await run([["a\n".repeat(10)], ["", { bytes: 500, newlines: 20, endsWithNewline: true }]]);
    expect([kept.text, kept.droppedBytes, kept.droppedLines]).toEqual(["", 520, 30]);
  });
});

describe("an SSH host's window start (Stage 6.2g, D345)", () => {
  // synthetic values (none is a real key): one line, and one with line breaks (a PEM in a secret env value); both at
  // most 42 characters, registered when this block runs (the known set never shrinks: a serial `bun test` keeps them
  // for the files after this one, and tests/shell.test.ts "5.9r" needs the known values no longer than a token's end)
  const KNOWN = "Q62g.known.Q7zK4pV9xW";
  const PEM = "Q62g BEGIN\nAb3Ab3Ab3A\nCd5Cd5Cd5C\nQ62g END";
  beforeAll(() => {
    expect(PEM.length).toBeLessThanOrEqual(42);
    registerSecret(KNOWN, "test known value");
    registerSecret(PEM, "test known value with line breaks");
  });
  /** The pieces of `v` of at least 6 characters that are in `o` (a whole value is masked, its parts are not). */
  const parts = (o: string, v: string) => Array.from({ length: v.length - 5 }, (_, i) => v.slice(i, i + 6)).filter((p) => !/^[-\s]*$/.test(p) && o.includes(p));
  /** A long line with `v` across the byte window's cut (`over` of its characters before it). */
  const across = (v: string, over: number) => `${"x".repeat(30_000)}${v}${"y".repeat(LIMITS.maxBytes + 1 + over - v.length)}`;

  test("a known value across the byte cut: no part of its end is in the model's output (before: its last characters were)", async () => {
    maskingOn();
    const raw = across(KNOWN, 10);
    expect(raw.length - windowCut(raw, LIMITS.maxBytes, LIMITS.maxLines)).toBe(LIMITS.maxBytes + 1); // the cut is inside it
    const { res, kept } = await run(windowed([raw]));
    expect([parts(res.structuredOutput.output, KNOWN), parts(kept.text, KNOWN), kept.text.endsWith("y".repeat(100))]).toEqual([[], [], true]);
    // the dropped characters are counted: every byte of the output is kept or dropped
    expect([kept.droppedBytes, res.structuredOutput.truncated]).toEqual([utf8Length(raw) - utf8Length(kept.text), true]);
  });

  test("a login token across the byte cut: the base64url run the window starts with goes (up to 42 characters)", async () => {
    maskingOn();
    const token = `${"Tk9".repeat(14)}A`; // 43 characters ending in one a token may end in
    setTokenHashSource(() => new Uint8Array(createHash("sha256").update(token).digest()));
    try {
      const raw = `${"z ".repeat(15_000)}${token}${" w".repeat(Math.ceil((LIMITS.maxBytes + 1 + 15 - token.length) / 2))}`;
      const { res } = await run(windowed([raw]));
      expect([parts(res.structuredOutput.output, token), res.structuredOutput.output.startsWith(" w w")]).toEqual([[], true]);
    } finally { setTokenHashSource(undefined); }
  });

  test("a value with line breaks across the line cut: none of its lines (before: its last lines were)", async () => {
    maskingOn();
    const pemLines = PEM.split("\n").length;
    const raw = `${Array.from({ length: 600 }, (_, i) => `row ${i}`).join("\n")}\n${PEM}\n${Array.from({ length: LIMITS.maxLines - 2 }, (_, i) => `after ${i}`).join("\n")}\n`;
    const cut = windowCut(raw, LIMITS.maxBytes, LIMITS.maxLines);
    expect(cut > raw.indexOf(PEM) && cut < raw.indexOf(PEM) + PEM.length && pemLines > 3).toBe(true); // the line cut is inside it
    const { res, kept } = await run(windowed([raw]));
    expect([parts(res.structuredOutput.output, PEM), parts(kept.text, PEM), kept.text.includes("after 0\n")]).toEqual([[], [], true]);
  });

  test("(review) a skip with no text after it: the next text's start is judged as the window's start", async () => {
    maskingOn();
    const { res } = await run([["x".repeat(100)], ["", { bytes: 30_000, newlines: 0, endsWithNewline: false }], [`${KNOWN.slice(6)} ${"y".repeat(100)}`]]);
    expect([parts(res.structuredOutput.output, KNOWN), res.structuredOutput.output]).toEqual([[], ` ${"y".repeat(100)}`]);
  });

  test("a cut that splits nothing loses nothing: the same as before (and as the whole output)", async () => {
    const raw = `${"line one two three\n".repeat(3000)}`;
    const { kept } = await run(windowed([raw]));
    const all = whole(raw);
    expect([kept.text === all.text, kept.droppedBytes, kept.droppedLines]).toEqual([true, all.droppedBytes, all.droppedLines]);
  });
});

// Stage 6.2x (D346): the agent's afterTool returns a bash result in the output array pi-durable gave it, so pi-durable keeps
// its notice of a cut output (the stored results: tests/bash-truncation.test.ts)
describe("keepOutput (Stage 6.2x, D346)", () => {
  test("the masked result in the given output array (its items the masked ones); else the masked copy as it is", () => {
    const items = [{ type: "text", text: "kept end\n" }, { type: "text", text: "a value b" }];
    const given = { output: [...items], structuredOutput: { output: "x" } };
    const array = given.output;
    const masked = { output: [{ ...items[0]! }, { type: "text", text: "a [REDACTED] b" }], structuredOutput: { output: "y" } };
    const kept = keepOutput(given, masked);
    // the same array holding the masked copy's items, the rest the masked copy's
    expect([kept.output === array, array.length, array[0] === masked.output[0], array[1] === masked.output[1], kept.structuredOutput]).toEqual([true, 2, true, true, { output: "y" }]);
    // no array, a frozen one (cannot be written): the masked copy as it is
    for (const g of [{ output: undefined }, { output: Object.freeze([...items]) }] as any[]) expect(keepOutput(g, masked)).toBe(masked);
  });

  test("the spill's diagnostic is not passed on (its code or its words; a path with a line break too); others are", async () => {
    const seen: any[] = [];
    const base = {
      name: "bash", description: "", parameters: {},
      execute: async (_args: any, a: any) => {
        a.diagnostic({ severity: "info", code: "full_output", message: "Full output: /spill/pi-output-x/output.log" });
        a.diagnostic({ severity: "info", code: "other", message: "Full output: /spill/a\nb/output.log" });
        a.diagnostic({ severity: "warn", code: "other", message: "kept" });
        return { structuredOutput: { output: "", truncated: false, exitCode: 0 } };
      },
    };
    const api = { output() {}, retainedOutput: () => ({ text: "", truncated: false }), diagnostic: (d: any) => { seen.push(d); } };
    await safeBash(base as any, {}).execute({ command: "x" }, api, {});
    expect(seen).toEqual([{ severity: "warn", code: "other", message: "kept" }]);
  });
});

// (Stage 12.9a, D662) the worktrees the agent's bash makes (src/worktree-track.ts) through the real hooks (in-process
// agent, a real repository): a bash call's window records its `git worktree add -b` on the session's meta, after the
// call (its admin folder is there by afterTool); a script's nested bash too; a child session's (a team member's) on the
// child's own meta, not its lead's; one entered only, or made and removed in one call, is not recorded.
describe("worktrees the agent's bash makes (Stage 12.9a, D662)", () => {
  test("recorded on the session that ran the command: a bash call, a script's nested one, a linked child's", async () => {
    const { mkdirSync, realpathSync } = await import("node:fs");
    const { join } = await import("node:path");
    const A = await import("../src/agent.ts");
    const { WorktreeTrack, madeWriter } = await import("../src/worktree-track.ts");
    const { tmpHome } = await import("./helpers/env.ts");
    const { hostGitFor } = await import("./helpers/git.ts");
    const { poll } = await import("./helpers/poll.ts");
    const tmp = tmpHome("piayn-bashwt-");
    const dir = join(tmp, "repo");
    mkdirSync(dir, { recursive: true });
    const git = hostGitFor(tmp, { trim: true });
    git(dir, ["init", "-q"]);
    git(dir, ["commit", "-q", "--allow-empty", "-m", "init"]);
    const root = realpathSync(dir);
    const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))) as Record<string, string>;
    const backend: any = { kind: "local", fs: {}, run: async (argv: readonly string[], o: any) => {
      const r = Bun.spawnSync([...argv], { cwd: o?.cwd ?? root, env: { ...own, HOME: tmp, ...(o?.env ?? {}) } });
      return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString(), truncated: false, timedOut: false };
    } };
    const logs: string[] = [];
    let agent: any;
    const track = new WorktreeTrack({ place: async () => ({ root, backend, remote: false }), write: madeWriter({ harness: () => agent?.harness, log: (l) => logs.push(l) }), log: (l) => logs.push(l) });
    agent = await A.openAgent({ stub: true, dbPath: join(tmp, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, codeMode: "on", worktreeTrack: track });
    try {
      const made = async (c: any): Promise<any[]> => ((await agent.harness.snapshot(A.SessionMeta, c.id, A.context)) as any)?.madeWorktrees ?? [];
      const idle = (c: any, _what: string) => c.waitForIdle(A.context);
      const lead: any = await A.createSession(agent, dir);
      await idle(lead, "a new session");
      await A.sendMessage(lead, "STUB_BASH:git status", { choose: agent.chooseNext });  // (the first window: the repository's baseline)
      await idle(lead, "the first call");
      const a = join(tmp, "wt-a");
      await A.sendMessage(lead, `STUB_BASH:git worktree add -q -b feat/a ${a}`, { choose: agent.chooseNext });
      const one = await poll("the bash call's record", () => made(lead), { ok: (l) => l.length === 1, ms: 20_000 });
      expect(one[0]).toMatchObject({ path: realpathSync(a), admin: "wt-a", branch: "feat/a", made: "feat/a", how: "bash", common: realpathSync(join(dir, ".git")) });
      expect(one[0].mark).toMatch(/^[0-9a-f]{40} \d+$/);
      await idle(lead, "the bash call");
      // a script's nested bash call (code mode, on by default)
      const b = join(tmp, "wt-b");
      await A.sendMessage(lead, `STUB_CODE:const r = await tools.bash({ command: "git worktree add -q -b feat/b ${b}" }); return r;`, { choose: agent.chooseNext });
      const two = await poll("the nested call's record", () => made(lead), { ok: (l) => l.length === 2, ms: 20_000 });
      expect(two[1]).toMatchObject({ admin: "wt-b", made: "feat/b", how: "bash" });
      await idle(lead, "the script");
      // entered only, made and removed in one call: nothing more
      await A.sendMessage(lead, `STUB_BASH:cd ${a} && git status && git worktree add -q -b brief ${join(tmp, "wt-brief")} && git worktree remove ${join(tmp, "wt-brief")}`, { choose: agent.chooseNext });
      await idle(lead, "the entering call");
      // a linked child (a team member): its own meta, not its lead's
      const child: any = await A.createSession(agent, dir);
      await child.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, child.id)).parent = { sessionId: String(lead.id), kind: "team", name: "m" }; }, A.context);
      const c = join(tmp, "wt-c");
      await A.sendMessage(child, `STUB_BASH:git worktree add -q -b feat/c ${c}`, { choose: agent.chooseNext });
      const kid = await poll("the child's record", () => made(child), { ok: (l) => l.length === 1, ms: 20_000 });
      expect(kid[0]).toMatchObject({ admin: "wt-c", made: "feat/c" });
      await idle(child, "the child's call");
      expect((await made(lead)).map((x) => x.admin)).toEqual(["wt-a", "wt-b"]);
      expect(logs.filter((l) => l.includes("not written") || l.includes("failed"))).toEqual([]);
    } finally {
      await agent?.harness.close(A.context).catch(() => {});
      await agent?.codemode.close().catch(() => {});
    }
  }, 60_000);
});
