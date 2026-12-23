// Stage 1.6: the login-token scan fails closed (long base64url runs, scan budget, [UNSCANNED], forced flushes, the
// read tool's cut, bounded display masking, auth.json hash source).
// Run: bun test tests/unit-token-scan.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and project runner).
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { maskAll, maskExec, maskExecDeep, registerSecret } from "../src/mask.ts";
import { maskMessage, maskingModels } from "../src/models.ts";
import { createConfinedEnv } from "../src/confined-env.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { testRunner } from "./helpers/runner.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_PORT is taken from the caller; ambient provider credentials are removed.
cleanEnv();
// (Stage 13.0g, D669) the masking itself: on for the whole file (off by default; tests/mask-switch.test.ts is the switch's)
maskingOn();

const tmp = tmpHome("piayn-qa-");
// A project exactly like the server's (tests/helpers/runner.ts testRunner): the default project (workspace) inside a fake
// PIAYN_HOME under tmp. Only the project folder is bound; nothing inside it is hidden (no path masks).
const { ws, sh, fsPool } = await testRunner(tmp);

describe("Stage 1.6 (token scan fails closed)", () => {
  const setup = async (name: string) => {
    const M = await import("../src/mask.ts");
    const { createToken, Auth } = await import("../src/auth.ts");
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    createToken(dir);
    const auth = new Auth(dir, 0);
    M.setTokenHashSource(() => auth.currentTokenHash());
    const fresh = async () => { await Bun.sleep(5); return createToken(dir); };
    return { M, dir, auth, fresh };
  };
  test("R1: a token inside base64url runs of 8193 and 20000 characters is found and masked", async () => {
    const { M, fresh } = await setup("t16-long");
    try {
      for (const len of [8193, 20000]) {
        for (const at of [0, 4000, len - 43]) {
          const t = await fresh();
          const pad = "Zq9_".repeat(len).slice(0, len - 43);
          const run = pad.slice(0, at) + t + pad.slice(at);
          expect(run.length).toBe(len);
          expect(M.findLoginTokens(`x ${run} y`)).toEqual([[2 + at, 2 + at + 43]]);
          const t2 = await fresh(); // a fresh one for the masking call (a found token is remembered as an exact value)
          const run2 = pad.slice(0, at) + t2 + pad.slice(at);
          expect(maskExec(run2)).toBe(`${pad.slice(0, at)}[REDACTED]${pad.slice(at)}`);
          const t3 = await fresh();
          expect(maskAll(pad.slice(0, at) + t3 + pad.slice(at))).not.toContain(t3.slice(0, 20));
        }
      }
    } finally { M.setTokenHashSource(undefined); }
  }, 30000);
  test("(4.7k) the mask memo gives maskDeep's result and masks again after a new secret or a new login token", async () => {
    const M = await import("../src/mask.ts");
    const tok = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url").slice(0, 42) + "A";
    let hash: Uint8Array | undefined;
    M.setTokenHashSource(() => hash);
    try {
      const memo = M.createMaskMemo();
      const secret = `memo-secret-${tok()}`;
      const [t1, t2] = [tok(), tok()];
      const pad = "output line with ordinary words in it\n".repeat(4);
      const v = { a: `${pad} ${secret} end`, b: [`${pad} ${t1} x`, `${pad} ${t2} y`], short: "hi", n: 3 };
      // nothing to mask yet: as maskDeep, again from the memo
      expect(memo.deep(v)).toEqual(M.maskDeep(v));
      expect(memo.deep(v)).toEqual(v);
      expect(memo.size).toBe(3);
      // a new known secret: masked although the strings were remembered
      M.registerSecret(secret, "memo test");
      expect(memo.deep(v).a).toBe(`${pad} [REDACTED] end`);
      // a new login token (another hash, the set unchanged): masked too, t2 not
      hash = Bun.SHA256.hash(t1) as Uint8Array;
      const r = memo.deep(v);
      expect(r.b).toEqual([`${pad} [REDACTED] x`, `${pad} ${t2} y`]);
      expect(r).toEqual(M.maskDeep(v));
      // and the next token: t1 stays masked (now a known value), t2 is masked
      hash = Bun.SHA256.hash(t2) as Uint8Array;
      expect(memo.deep(v).b).toEqual([`${pad} [REDACTED] x`, `${pad} [REDACTED] y`]);
      // a string no longer given drops out
      memo.deep({ a: v.a });
      expect(memo.size).toBe(1);
    } finally { M.setTokenHashSource(undefined); }
  });
  // (Stage 10.6ay, wave 10.6 SW W4) at a budget of B = 15 000 hashes (src/mask.ts setTokenScanBudget: tests lower it, the
  // server's is TOKEN_SCAN_BUDGET): the same edge as 1.5 MB at the server's 1 500 000, a hundredth of the hashing (the
  // budget's time at full size is tests/timing.serial.test.ts's)
  test("R2: a token after 1.05 x B characters of 'A' padding: budget exhausted -> display/exec mask [UNSCANNED], tool call refused, input rejected, logged with lengths only", async () => {
    const { M, fresh } = await setup("t16-budget");
    const { sendMessage, InputRejected } = await import("../src/agent.ts");
    const logs: string[] = [];
    M.setMaskLog((l) => logs.push(l));
    const B = M.setTokenScanBudget(15_000); // (a new budget also starts the one-a-second notice throttle afresh)
    try {
      expect(B).toBe(15_000);
      const pad = "A".repeat(Math.ceil(B * 1.05)); // 'A' passes the prefilter: every window is hashed
      for (const sep of ["", " ", "\n"]) {
        const t = await fresh();
        const text = `${pad}${sep}${t}`;
        const r = M.scanLoginTokens(text);
        expect(r.found).toEqual([]);
        expect(r.unscannedFrom).toBe(B); // the window where the budget ran out
        expect(M.scanExhausted(text)).toBe(true);
        const e = maskExec(text);
        expect(e).not.toContain(t.slice(0, 10));
        expect(e).toBe(sep ? `${M.UNSCANNED}${sep}${M.UNSCANNED}` : M.UNSCANNED);
        // (Stage 7.8e: each of these spends the whole budget again; the separator changes only the scan's and
        // maskExec's output above, so the other ways are asked once, with the space)
        if (sep !== " ") continue;
        const d = maskAll(text);
        expect(d).not.toContain(t.slice(0, 10));
        expect(d.length).toBeLessThan(200); // nothing of the padding run is shown
        expect(M.containsKnownSecret(text)).toBe(true); // fail closed: refuse
        const msg: any = maskMessage({ content: [{ type: "toolCall", id: "x", name: "bash", arguments: { command: `echo ${text}` } }] } as any);
        expect(msg.content[0].piaynSecretRefused).toBe(true);
        expect(JSON.stringify(msg)).not.toContain(t.slice(0, 10));
        let err: unknown;
        try { await sendMessage(undefined as any, text); } catch (x) { err = x; }
        expect(err).toBeInstanceOf(InputRejected);
        expect((err as Error).message).toContain(`${text.length} characters cannot be fully scanned`);
      }
      // a short tail after the padding but no token: still refused (no content-based exceptions)
      expect(M.containsKnownSecret(`${pad} hello`)).toBe(true);
      // below the budget nothing is exhausted, and the token is found
      const t = await fresh();
      const below = Math.floor(B * 0.93);
      expect(M.scanExhausted(`${"A".repeat(below)}${t}`)).toBe(false);
      expect(M.findLoginTokens(`${"A".repeat(below)}${t}`)).toEqual([[below, below + 43]]);
      expect(logs.length).toBeGreaterThan(0);
      for (const l of logs) {
        expect(l).toMatch(new RegExp(`^token scan budget \\(${B} hashes\\) exhausted on a \\d+-char text at offset \\d+; the rest is treated as unscanned \\(fail closed\\)`));
        expect(l).not.toContain("AAAA");
      }
    } finally { M.setTokenHashSource(undefined); M.setMaskLog(undefined); M.setTokenScanBudget(undefined); }
  }, 60000);
  test("(10.6ay) setTokenScanBudget only lowers the budget: 1..TOKEN_SCAN_BUDGET, anything else (more, 0, a fraction, undefined) is TOKEN_SCAN_BUDGET", async () => {
    const M = await import("../src/mask.ts");
    try {
      expect([M.setTokenScanBudget(1), M.setTokenScanBudget(M.TOKEN_SCAN_BUDGET), M.setTokenScanBudget(M.TOKEN_SCAN_BUDGET + 1), M.setTokenScanBudget(0), M.setTokenScanBudget(-5), M.setTokenScanBudget(2.5), M.setTokenScanBudget(Number.NaN), M.setTokenScanBudget(Infinity), M.setTokenScanBudget(undefined)])
        .toEqual([1, M.TOKEN_SCAN_BUDGET, M.TOKEN_SCAN_BUDGET, M.TOKEN_SCAN_BUDGET, M.TOKEN_SCAN_BUDGET, M.TOKEN_SCAN_BUDGET, M.TOKEN_SCAN_BUDGET, M.TOKEN_SCAN_BUDGET, M.TOKEN_SCAN_BUDGET]);
      // at the server's budget 1.05 x 15 000 windows are all scanned; at 15 000 the same text is cut where the budget ran out
      const hash = Bun.SHA256.hash("x".repeat(43)) as Uint8Array;
      M.setTokenHashSource(() => hash);
      const text = "A".repeat(15_750);
      expect(M.scanLoginTokens(text).unscannedFrom).toBe(-1);
      M.setTokenScanBudget(15_000);
      expect([M.scanLoginTokens(text).unscannedFrom, M.containsKnownSecret(text), M.maskExec(text)]).toEqual([15_000, true, M.UNSCANNED]);
      M.setTokenScanBudget(undefined);
      expect([M.scanLoginTokens(text).unscannedFrom, M.containsKnownSecret(text)]).toEqual([-1, false]);
    } finally { M.setTokenHashSource(undefined); M.setTokenScanBudget(undefined); }
  });
  test("R2 minor: a text shorter than 43 characters never consults the hash source", async () => {
    const M = await import("../src/mask.ts");
    let calls = 0;
    M.setTokenHashSource(() => { calls++; return new Uint8Array(32); });
    try {
      for (const s of ["", "short", "x".repeat(42)]) { maskExec(s); M.containsKnownSecret(s); M.scanLoginTokens(s); }
      expect(calls).toBe(0);
      M.scanLoginTokens("x".repeat(43));
      expect(calls).toBe(1);
    } finally { M.setTokenHashSource(undefined); }
  });
  test("R3: a 64 KB stream without whitespace never emits a token prefix at the forced flush", async () => {
    const { M, fresh } = await setup("t16-stream");
    const { randomBytes } = await import("node:crypto");
    try {
      const F = 64 * 1024;
      for (const kind of ["random", "AAAA"]) {
        // (Stage 11.4g) the edges of a 43-character token at the flush (-21, 20, 1000 were between them; 4096 moved only
        // where the flush falls, as 97 and 70000 do)
        for (const off of [-43, -42, -1, 0, 1, 42, 43]) {
          for (const size of [97, 70000]) {
            const t = await fresh();
            const n1 = F + off;
            // (Stage 10.6ay, wave 10.6 SW W4) a 1 KB tail (was 3 x F): the forced flushes that can cut the token are the
            // ones while it is held (the text reaches F around it); the tail's own later flushes only rescanned 'A's
            const n2 = 1024;
            const fill = (n: number) => kind === "AAAA" ? "A".repeat(n) : randomBytes(Math.ceil(n * 0.75) + 3).toString("base64url").slice(0, n);
            const a = fill(n1), b = fill(n2);
            const text = a + t + b;
            const chunks: string[] = [];
            const m = new M.StreamMasker((x) => chunks.push(x));
            for (let i = 0; i < text.length; i += size) m.push(text.slice(i, i + size));
            const beforeFlush = chunks.length;
            m.flush();
            expect(beforeFlush).toBeGreaterThan(0); // forced flushes happened (no whitespace at all)
            for (const c of chunks) for (let k = 4; k <= 43; k += 13) expect(c.endsWith(t.slice(0, k))).toBe(false);
            expect(chunks.join("")).toBe(`${a}[REDACTED]${b}`);
          }
        }
      }
    } finally { M.setTokenHashSource(undefined); }
  }, 120000);
  test("R4: the read tool's 50KB cut: a trailing base64url run that may be a token prefix is masked", async () => {
    const { M, fresh } = await setup("t16-read");
    const { createReadTool } = await import("@earendil-works/pi-durable/tools");
    const { readCutTail } = await import("../src/agent.ts");
    const env: any = createConfinedEnv(ws, sh, { fs: fsPool });
    const tool: any = createReadTool();
    const LIMIT = 50 * 1024;
    mkdirSync(join(ws, "cut"), { recursive: true });
    try {
      for (const [label, filler] of [["spaces", "x "], ["glued", "Q"]] as const) {
        for (const inToken of [1, 20, 42]) {
          const t = await fresh();
          const head = filler.repeat(LIMIT).slice(0, LIMIT - inToken);
          const f = join(ws, "cut", `${label}-${inToken}.txt`);
          writeFileSync(f, `${head}${t} tail\nsecond line\n`);
          const call = { name: "read", arguments: { path: f } };
          const raw: any = await tool.execute({ path: f }, { env }, ctx);
          expect(raw.details.truncation.firstLineExceedsLimit).toBe(true);
          expect(raw.output[0].text.endsWith(t.slice(0, inToken))).toBe(true); // control: the cut splits the token
          const seen: any = readCutTail(call, maskExecDeep(raw)); // what afterTool stores and the model sees
          const text = seen.output[0].text as string;
          expect(text.endsWith("[CUT-REDACTED]")).toBe(true);
          const shown = text.slice(0, -"[CUT-REDACTED]".length);
          expect((head + t.slice(0, inToken)).startsWith(shown)).toBe(true); // a prefix of what was read...
          expect(shown.length).toBeLessThanOrEqual(LIMIT - inToken); // ...ending before the token starts
          expect(shown.length).toBeGreaterThan(LIMIT - 64); // only the tail of the run is masked
          if (inToken >= 8) expect(JSON.stringify(seen)).not.toContain(t.slice(0, 8));
        }
      }
      // not cut mid-line: unchanged byte for byte (whole lines never split a token)
      const f = join(ws, "cut", "lines.txt");
      const body = Array.from({ length: 3000 }, (_, i) => `line ${i} ${"Zq9_".repeat(11)}`).join("\n");
      writeFileSync(f, body);
      const raw: any = await tool.execute({ path: f }, { env }, ctx);
      expect(raw.details.truncation.truncated).toBe(true);
      expect(raw.details.truncation.firstLineExceedsLimit).toBe(false);
      expect(readCutTail({ name: "read" }, raw)).toEqual(raw);
      // other tools are never touched
      expect(readCutTail({ name: "bash" }, { output: [{ type: "text", text: "abcQQQQ" }], details: { truncation: { firstLineExceedsLimit: true } } }).output[0].text).toBe("abcQQQQ");
      expect(M.maskCutTail("x abc")).toBe("x [CUT-REDACTED]");
      expect(M.maskCutTail(`x ${"Q".repeat(50)}`)).toBe(`x ${"Q".repeat(8)}[CUT-REDACTED]`);
      expect(M.maskCutTail("ends with space ")).toBe("ends with space ");
    } finally { M.setTokenHashSource(undefined); }
  }, 30000);
  // (Stage 5.4e) how long these take (maskAll on each, maskSecrets on 1 MiB of the run: once quadratic) is
  // tests/timing.serial.test.ts's, on CPU time; here: what they give
  test("display masking past the 1 MiB cut is bounded (10 MiB, linear patterns: timing.serial) and never cuts inside a base64url run", async () => {
    const { DISPLAY_MAX_CHARS } = await import("../src/mask.ts");
    const { displayTenMiB } = await import("./helpers/timing-cases.ts");
    const { prose, b64 } = displayTenMiB(2); // (Stage 11.4g: 2 MiB, past the cut; timing.serial keeps 10)
    const outP = maskAll(prose), outB = maskAll(b64);
    expect(outP.length).toBeLessThan(DISPLAY_MAX_CHARS + 100);
    expect(outP).toMatch(/\n\[\.\.\. \d+ more characters not shown\]$/);
    expect(outB).toBe(`\n[... ${b64.length} more characters not shown]`); // the whole text is one run: nothing of it shown
  }, 60000);
  test("auth: unparsable auth.json keeps the previous hash; writes are atomic (unique temp, renamed, 600); mask check at most once per second", async () => {
    const { createToken, Auth } = await import("../src/auth.ts");
    const { readdirSync } = await import("node:fs");
    const dir = join(tmp, "t16-auth");
    mkdirSync(dir, { recursive: true });
    const t1 = createToken(dir);
    const auth = new Auth(dir, 0);
    const h1 = Buffer.from(auth.currentTokenHash()!).toString("hex");
    for (const bad of ["{not json", "", JSON.stringify({ tokenSha256: "zz" }), JSON.stringify({ other: 1 })]) {
      writeFileSync(join(dir, "auth.json"), bad);
      expect(Buffer.from(auth.currentTokenHash()!).toString("hex")).toBe(h1);
      expect(auth.checkToken(t1)).toBe(true);
    }
    await Bun.sleep(5);
    const t2 = createToken(dir);
    expect(Buffer.from(auth.currentTokenHash()!).toString("hex")).not.toBe(h1); // a valid file is picked up again
    expect(auth.checkToken(t2)).toBe(true);
    expect(auth.checkToken(t1)).toBe(false);
    for (let i = 0; i < 5; i++) createToken(dir);
    expect(readdirSync(dir).filter((f) => f.includes(".tmp"))).toEqual([]);
    expect(statSync(join(dir, "auth.json")).mode & 0o777).toBe(0o600);
    // rotation race (QA section 8 flake): the server sees the new auth.json while sessions.json still lists an old
    // session (or it re-saved one mid-rotation): a new token hash drops every session and rewrites sessions.json
    const srv = new Auth(dir, 0);
    const ck = srv.newSession();
    expect(srv.checkSession(ck)).toBe(true);
    const stale = readFileSync(join(dir, "sessions.json"), "utf8");
    await Bun.sleep(5);
    createToken(dir);
    writeFileSync(join(dir, "sessions.json"), stale);
    let closed = 0;
    srv.onChange(() => closed++);
    srv.reload();
    expect(closed).toBe(1);
    expect(srv.checkSession(ck)).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, "sessions.json"), "utf8"))).toEqual({});
    expect(new Auth(dir, 0).checkSession(ck)).toBe(false); // nor after a restart
    // default rate limit: a rotation is seen by the masking path within ~1 s, not on every call
    // (Stage 10.7d: on an injected clock stepped past the second, not a sleep of it)
    let clock = 1_000_000;
    const limited = new Auth(dir, undefined, () => clock);
    const a = Buffer.from(limited.currentTokenHash()!).toString("hex");
    await Bun.sleep(5);
    createToken(dir);
    expect(Buffer.from(limited.currentTokenHash()!).toString("hex")).toBe(a);
    clock += 999;
    expect(Buffer.from(limited.currentTokenHash()!).toString("hex")).toBe(a);
    clock += 51;
    expect(Buffer.from(limited.currentTokenHash()!).toString("hex")).not.toBe(a);
  });
  test("partials: a tool call counts as complete only after its toolcall_end (a later block starting is not enough)", async () => {
    registerSecret("partial-end-secret-97531864");
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    const c0 = { type: "toolCall", id: "a", name: "bash", arguments: { command: "echo partial-end-secret-97531864" } };
    const txt = { type: "text", text: "hello" };
    const fake = {
      streamSimple: () => {
        const s = createAssistantMessageEventStream();
        (async () => {
          s.push({ type: "toolcall_delta", contentIndex: 0, delta: "x", partial: { role: "assistant", content: [c0] } } as any);
          s.push({ type: "text_start", contentIndex: 1, partial: { role: "assistant", content: [c0, txt] } } as any); // no toolcall_end yet
          s.push({ type: "text_delta", contentIndex: 1, delta: "hello", partial: { role: "assistant", content: [c0, txt] } } as any);
          s.push({ type: "toolcall_end", contentIndex: 0, toolCall: c0, partial: { role: "assistant", content: [c0, txt] } } as any);
          s.push({ type: "text_delta", contentIndex: 1, delta: "!", partial: { role: "assistant", content: [c0, txt] } } as any);
          const m: any = { role: "assistant", content: [c0, txt], stopReason: "toolUse" };
          s.push({ type: "done", reason: "toolUse", message: m } as any);
          s.end(m);
        })();
        return s;
      },
    };
    const seen: any[] = [];
    for await (const e of (maskingModels(fake) as any).streamSimple()) { expect(JSON.stringify(e)).not.toContain("partial-end-secret"); seen.push(e); }
    const end = seen.findIndex((e) => e.type === "toolcall_end");
    const before = seen.slice(0, end).filter((e) => e.partial && e.contentIndex === 1); // a later block is streaming
    expect(before.length).toBeGreaterThan(0);
    for (const e of before) expect(e.partial.content[0].arguments).toEqual({});
    const after = seen.slice(end).filter((e) => e.partial);
    expect(after.length).toBeGreaterThanOrEqual(2);
    for (const e of after) expect(e.partial.content[0].arguments).toEqual({ command: "echo [REDACTED]" });
  });
  test("(Stage 11.4o, AU1 #5) partials: a completed call is masked once while it stays the same; a new known secret or login token masks it again", async () => {
    registerSecret("partial-once-secret-24681357");
    const M = await import("../src/mask.ts");
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    const token = `${"t".repeat(42)}A`, later = "partial-later-secret-11223344";
    let reads = 0; // the call's arguments read (masking walks them)
    const args = { get command() { reads++; return `echo partial-once-secret-24681357 ${later} ${token}`; } };
    const c0 = { type: "toolCall", id: "a", name: "bash", arguments: args };
    const txt = { type: "text", text: "" };
    let step: (i: number) => void = () => {};
    const fake = { streamSimple: () => {
      const s = createAssistantMessageEventStream();
      (async () => {
        s.push({ type: "toolcall_end", contentIndex: 0, toolCall: c0, partial: { role: "assistant", content: [c0] } } as any);
        for (let i = 0; i < 60; i++) {
          step(i);
          txt.text += "w ";
          s.push({ type: "text_delta", contentIndex: 1, delta: "w ", partial: { role: "assistant", content: [c0, txt] } } as any);
          await Bun.sleep(0);
        }
        const m: any = { role: "assistant", content: [c0, txt], stopReason: "toolUse" };
        s.push({ type: "done", reason: "toolUse", message: m } as any);
        s.end(m);
      })();
      return s;
    } };
    const shown: string[] = [];
    let readsBefore = 0;
    step = (i) => {
      if (i === 20) registerSecret(later); // a new known secret (the set grew)
      if (i === 40) M.setTokenHashSource(() => Bun.SHA256.hash(token) as Uint8Array); // a login token
      if (i === 59) readsBefore = reads;
    };
    try {
      for await (const e of (maskingModels(fake) as any).streamSimple()) if (e.type === "text_delta") shown.push(e.partial.content[0].arguments.command);
    } finally { M.setTokenHashSource(undefined); }
    const at = (i: number) => shown[i];
    expect(shown.length).toBe(60);
    expect(new Set(shown.slice(0, 20))).toEqual(new Set([`echo [REDACTED] ${later} ${token}`]));
    expect(new Set(shown.slice(20, 40))).toEqual(new Set([`echo [REDACTED] [REDACTED] ${token}`]));
    expect(new Set(shown.slice(40))).toEqual(new Set(["echo [REDACTED] [REDACTED] [REDACTED]"]));
    expect(at(59)).toBe(maskExec(args.command));
    // the 60 partials masked the call 4 times, not 60 (at the start, the new secret, the token, the token then known as
    // a value), 2 reads each (the check, the masking), and the toolcall_end event's own call once
    expect(readsBefore).toBeLessThanOrEqual(10);
  });
});
