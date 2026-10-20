// Display regexes stay linear, cut points, read hints, auth warnings, incremental StreamingPrefix (Stage 1.6 finish),
// whitespace secrets in streams (1.6 review 3), PEM shown as is and bounded stream holding (Stage 1.9).
// Run: bun test tests/unit-mask-streams.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and sandbox).
import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { maskAll, maskExec, registerSecret } from "../src/mask.ts";
import { maskingModels } from "../src/models.ts";
import { createConfinedEnv } from "../src/sandbox.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { freePort } from "./helpers/server.ts";
import { testSandbox } from "./helpers/sandbox.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_NET, PIAYN_TEST_PORT and PIAYN_BWRAP are taken
// from the caller; ambient provider credentials are removed.
cleanEnv();

// Port for the `cli(["serve", ...])` checks that are refused before binding: PIAYN_TEST_PORT if set, else a free
// loopback port picked once. No hardcoded port: a busy fixed port made runs fail at random.
const TEST_PORT = Number(process.env.PIAYN_TEST_PORT) || freePort();
const tmp = tmpHome("piayn-qa-");
const BUN = process.execPath;
const cli = (args: string[], env: Record<string, string | undefined> = {}) => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...env })) if (v !== undefined) e[k] = v;
  const r = Bun.spawnSync([BUN, join(ROOT, "bin/piayn.ts"), ...args], { env: e, cwd: tmp });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};
// A sandbox exactly like the server's (tests/helpers/sandbox.ts): the default project (workspace) inside a fake
// PIAYN_HOME under tmp. Only the project folder is bound; nothing inside it is hidden (no path masks).
const { home, ws, sh, sfs } = await testSandbox(tmp);

describe("Stage 1.6 finish (linear display regexes, cut points, hints, auth warnings, incremental streaming)", () => {
  // Worst cases: every pattern prefix repeated (glued, spaced, line-separated), plus plain runs, at 1 MiB.
  const PREFIXES = ["sk-ant-", "sk-", "sk-proj-", "ghp_", "github_pat_", "xoxb-", "AKIA", "AIza", "glpat-", "eyJ", "eyJ-", "eyJa.", "eyJaaaaaaaaaaa.", "eyJaaaaaaaaaaa.bbbbbbbbbbbb.", "\\neyJ", "\\nsk-", "-----BEGIN PRIVATE KEY-----", "-----BEGIN RSA PRIVATE KEY-----\n", "-----BEGIN ", "-----BEGIN AAAA", "-----END PRIVATE KEY-----", "Bearer ", "Basic\t", "Bearer", "a://b:", "http://", "x://", "?token=", "&key=", "token=", "a.token=", "--password=", "api-key:", "x-", "a.", "a", "-", "_", "9", "-1-1", "1-1", "---a", "-a=", "1.2_3-a.b_", "9a:x", 'a"=', "-----begin private key-----", "-----BEGIN PGP PRIVATE KEY BLOCK-----", "MIIBVAIBADAN\n-----END PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----\nMIIB", "-----BEGIN PRIVATE KEY-----\\nMIIB", "+-----END PRIVATE KEY-----", "  -----END PRIVATE KEY-----", "MIIB\\n-----END PRIVATE KEY-----", "Proc-Type: 4,ENCRYPTED\n", "-----BEGIN PRIVATE KEY----- AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "     1\tMIIEvQIBADANBgkqhkiG9w0B", "> MIIEvQIBADANBgkqhkiG9w0B", "a b c", "=AbCd\n-----END PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----\n\n", "MIIEvQIBADANBgkqhkiG9w0B -----END PRIVATE KEY-----", "x\\nMIIEvQIBADANBgkqhkiG9w0B\\n-----END PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0B\n"];
  const worstInputs = (n: number): Array<[string, string]> => {
    const out: Array<[string, string]> = [];
    for (const p of PREFIXES) for (const [sep, label] of [["", "glued"], [" ", "spaced"], ["\n", "lines"]] as const) {
      const unit = p + sep;
      out.push([`${JSON.stringify(p)} ${label}`, unit.repeat(Math.ceil(n / unit.length)).slice(0, n)]);
    }
    out.push(["'A' run", "A".repeat(n)], ["'a ' words", "a ".repeat(n / 2)]);
    return out;
  };
  test("F1: EVERY display regex stays under 1 s on every 1 MiB worst case; maskAll too", async () => {
    const { DISPLAY_REGEXES } = await import("../src/mask.ts");
    const MiB = 1024 * 1024;
    const inputs = worstInputs(MiB);
    const worst: Record<string, [number, string]> = {};
    const note = (name: string, ms: number, label: string) => { if (!worst[name] || ms > worst[name][0]) worst[name] = [ms, label]; };
    const fns: Array<[string, (s: string) => unknown]> = [...Object.entries(DISPLAY_REGEXES).map(([k, re]) => [k, (s: string) => s.replace(re, "x")] as [string, (s: string) => unknown]), ["maskAll", (s: string) => maskAll(s)]];
    expect(Object.keys(DISPLAY_REGEXES).sort()).toEqual(["AIza", "AKIA", "BEARER", "JWT", "URL_SECRET", "URL_USERINFO", "gh", "github_pat", "glpat", "sk", "sk-ant", "xox"].sort());
    for (const [label, text] of inputs) {
      for (const [name, fn] of fns) {
        const t = performance.now(); fn(text); const ms = performance.now() - t;
        note(name, ms, label);
        if (ms >= 1000) throw new Error(`${name} took ${Math.round(ms)} ms on ${label} (1 MiB)`);
      }
    }
    console.log(`display regex worst cases at 1 MiB (${inputs.length} inputs): ${Object.entries(worst).map(([k, [ms, l]]) => `${k} ${ms.toFixed(1)}ms (${l})`).join("; ")}`);
    for (const [, [ms]] of Object.entries(worst)) expect(ms).toBeLessThan(1000);
  }, 180000);
  test("F1: JWTs are still masked where they start a token (text start, after space, =, :, quote, \\n escape)", async () => {
    const { maskSecrets } = await import("../src/mask.ts");
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXNpZ25hdHVyZQ";
    for (const ctx of [`${jwt}`, `a ${jwt} b`, `token=${jwt}`, `"jwt":"${jwt}"`, `Authorization: ${jwt}`, `line\\n${jwt}`, `(${jwt})`]) expect(maskSecrets(ctx).text).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(maskSecrets(`x-${jwt}`).text).toContain("eyJhbGciOiJIUzI1NiJ9"); // inside a longer run: not a JWT start (documented)
  });
  test("2.0a: no key=value guessing on display; vendor keys, Bearer, URL passwords, JWTs and known secrets are still masked", async () => {
    const { maskSecrets } = await import("../src/mask.ts");
    const asIs = [
      'fetch("/api/me", { credentials: "same-origin" })', 'credentials: "same-origin"', "password = hunter2-like-value",
      "--password=hunter2xyz", "run --db-password hunter2 --api-key=abcdef123456", "9x_token: abcdef12",
      "cfg.db.password = 'sekrit-value'", `${"long_name_".repeat(30)}token=abc123xyz`, '"client_secret": "not-a-vendor-shape-123"',
      "max_tokens=4096", "author: someone-else", "const token = getToken();",
    ];
    for (const t of asIs) { expect(maskSecrets(t).text).toBe(t); expect(maskAll(t)).toBe(t); }
    registerSecret("known-secret-value-2a-778899");
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    const masked: Array<[string, string]> = [
      [`key sk-ant-api03-${"A".repeat(30)}`, "AAAAAAAAAA"], [`ghp_${"b".repeat(36)}`, "bbbbbbbbbb"], [`AKIA${"C".repeat(16)}`, "CCCCCCCCCC"],
      ["Authorization: Bearer abcdefghijklmnopqrstu", "abcdefghijklmnopqrstu"], ["https://user:hunter2pass@db.example/x", "hunter2pass"],
      [`token=${jwt}`, "eyJhbGciOiJIUzI1NiJ9"], ["value known-secret-value-2a-778899 here", "known-secret-value-2a-778899"],
    ];
    for (const [t, leak] of masked) { const out = maskAll(t); expect(out).toContain("[REDACTED]"); expect(out).not.toContain(leak); }
    // the execution path is unchanged: only the known secret is masked, everything else verbatim
    expect(maskExec('credentials: "same-origin" known-secret-value-2a-778899')).toBe('credentials: "same-origin" [REDACTED]');
  });
  test("2.0c: vendor rules match real key shapes only: package names / hyphen-joined words stay visible, fake keys masked", () => {
    const shown = [
      "npm i sk-slider-component-for-react-native", "pip install sk-learn-utils-extra-tools", "sk-ant-design-system-icons-pack",
      "sk-admin-dashboard-components-lib", "github_pat_token_expiry_warning_message_text", "xoxb-my-slack-bot-name-here",
      'const KEY_PREFIX = "sk-ant-";', "ANTHROPIC_API_KEY=sk-ant-xxxxxxxxxxxxxxxxxxxxxxxx", ".sk-folding-cube-animation-wrapper { display: grid; }",
    ];
    for (const t of shown) expect(maskAll(t)).toBe(t);
    // fakes are assembled at runtime (no key-shaped literal in the repo); deterministic pseudo-random payloads
    const AL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const r = (n: number, al = AL, seed = 7) => Array.from({ length: n }, (_, i) => al[(i * seed + 3 + (i % 5) * 11) % al.length]).join("");
    const fakes = [
      ["sk", "ant", "api03", r(93, AL + "-_")].join("-"), ["sk", "ant", "admin01", r(40)].join("-"), `sk-${r(48)}`,
      `sk-proj-${r(60)}_${r(40, AL, 5)}-${r(30, AL, 3)}`, `sk-svcacct-${r(64)}`, `sk-admin-${r(64)}`, ["github", "pat", r(22), r(59)].join("_"),
      ["xoxb", "1".repeat(11), "2".repeat(12), r(24)].join("-"), `gh${"p"}_${r(36)}`, `AKIA${r(16, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}`, `AIza${r(35)}`, `glpat-${r(20)}`,
    ];
    for (const f of fakes) { const out = maskAll(`key ${f} end`); expect(out).toBe("key [REDACTED] end"); }
    // a fake key glued after hyphenated words in one run is still masked (the whole run)
    expect(maskAll(`sk-learn-utils-${r(30)}`)).toBe("[REDACTED]");
    // the execution level never applies vendor rules
    for (const f of fakes) expect(maskExec(f)).toBe(f);
  });
  test("R-B: maskAll's 1 MiB cut and maskCutTail never leave a known secret's prefix (secrets with . / + too)", async () => {
    const { DISPLAY_MAX_CHARS, cutTail } = await import("../src/mask.ts");
    const sec = "pass.word/with+chars-24680";
    registerSecret(sec);
    for (const back of [1, 5, 12, sec.length - 1]) {
      const text = `${"x ".repeat(DISPLAY_MAX_CHARS)}`.slice(0, DISPLAY_MAX_CHARS - back) + sec + " tail ".repeat(10);
      const shown = maskAll(text);
      expect(shown).not.toContain(sec.slice(0, back)); // the cut moved back to before the secret
      expect(shown).toMatch(/\n\[\.\.\. \d+ more characters not shown\]$/);
      expect(shown.length).toBeLessThan(DISPLAY_MAX_CHARS + 60);
    }
    for (const k of [1, 4, 5, 10, sec.length - 1]) {
      const c = cutTail(`abc ${sec.slice(0, k)}`);
      expect(c.text).toBe("abc [CUT-REDACTED]");
      expect(c.removed).toBe(sec.slice(0, k));
    }
    expect(cutTail("abc pass.zzz/").text).toBe("abc pass.zzz/"); // not a prefix of a known secret, no base64url run
    expect(cutTail(maskExec(`x ${sec}`)).text).toBe("x [REDACTED]"); // a whole secret: exec-masked first (as agent.ts does)
  });
  test("S1: the read hint's `tail -c +N` starts at the masked bytes, so continuing shows them", async () => {
    const M = await import("../src/mask.ts");
    const { createToken, Auth } = await import("../src/auth.ts");
    const { createReadTool } = await import("@earendil-works/pi-durable/tools");
    const { cutTail } = await import("../src/agent.ts");
    const dir = join(tmp, "t16f-hint");
    mkdirSync(dir, { recursive: true });
    const auth = new Auth(dir, 0);
    createToken(dir);
    M.setTokenHashSource(() => auth.currentTokenHash());
    const env: any = createConfinedEnv(ws, sh, { fs: sfs });
    const tool: any = createReadTool();
    const LIMIT = 50 * 1024;
    mkdirSync(join(ws, "cut"), { recursive: true });
    try {
      for (const [filler, inToken] of [["x ", 20], ["Q", 20], ["é ", 7]] as const) {
        await Bun.sleep(5);
        const t = createToken(dir);
        const headBytes = LIMIT - inToken;
        let head = "";
        while (Buffer.byteLength(head) < headBytes) head += filler;
        while (Buffer.byteLength(head) > headBytes) head = head.slice(0, -1);
        const pad = headBytes - Buffer.byteLength(head); // é is 2 bytes: fill to the exact byte offset
        head += "x".repeat(pad);
        const line = `${head}${t} rest of line`;
        const f = join(ws, "cut", `hint-${inToken}-${filler.length}.txt`);
        writeFileSync(f, `${line}\nnext\n`);
        const raw: any = await tool.execute({ path: f }, { env }, ctx);
        const seen: any = cutTail({ name: "read" }, raw);
        const shown: string = seen.output[0].text.slice(0, -"[CUT-REDACTED]".length);
        const msg = seen.diagnostics.find((d: any) => /tail -c \+\d+/.test(d.message)).message as string;
        const n = Number(/tail -c \+(\d+)/.exec(msg)![1]);
        expect(n).toBe(Buffer.byteLength(shown) + 1);
        expect(msg).toContain("bytes shown were masked as [CUT-REDACTED]");
        // what `sed -n 1p | tail -c +N` prints, glued after what was shown, is the whole line again
        const rest = Buffer.from(line).subarray(n - 1).toString();
        expect(shown + rest).toBe(line);
        expect(Buffer.byteLength(shown)).toBeLessThanOrEqual(headBytes); // what is shown ends before the token
        expect(rest).toContain(t.slice(0, inToken));
      }
    } finally { M.setTokenHashSource(undefined); }
  }, 30000);
  test("S3: corrupt auth.json: warned once per version (no content), previous token kept; serve refuses with its own message", async () => {
    const { createToken, Auth } = await import("../src/auth.ts");
    const dir = join(tmp, "t16f-corrupt");
    mkdirSync(dir, { recursive: true });
    const t = createToken(dir);
    const warns: string[] = [];
    const auth = new Auth(dir, 0);
    auth.onWarn = (m) => warns.push(m);
    writeFileSync(join(dir, "auth.json"), "{ CONTENT-MARKER-xyz");
    for (let i = 0; i < 5; i++) expect(auth.checkToken(t)).toBe(true);
    expect(auth.corrupt).toBe(true);
    expect(warns.length).toBe(1);
    expect(warns[0]).toContain("keeping the previous login token");
    expect(warns[0]).not.toContain("CONTENT-MARKER");
    await Bun.sleep(5);
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ tokenSha256: "nothex" }));
    auth.reload(); auth.reload();
    expect(warns.length).toBe(2);
    const fresh = new Auth(dir, 0);
    expect(fresh.corrupt).toBe(true);
    expect(fresh.configured).toBe(false);
    await Bun.sleep(5);
    createToken(dir);
    auth.reload();
    expect(auth.corrupt).toBe(false);
    // serve: a corrupt auth.json is not "no login token yet"
    const h = join(tmp, "t16f-serve");
    expect(cli(["token", "--home", h]).code).toBe(0);
    writeFileSync(join(h, "data", "auth.json"), "not json");
    const r = cli(["serve", "--home", h, "--host", "127.0.0.1", "--port", String(TEST_PORT), "--auth", "token"], { PIAYN_STUB: "1" });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("auth.json exists but cannot be used");
    expect(r.out).not.toContain("no login token yet");
    rmSync(join(h, "data", "auth.json"));
    const r2 = cli(["serve", "--home", h, "--host", "127.0.0.1", "--port", String(TEST_PORT), "--auth", "token"], { PIAYN_STUB: "1" });
    expect(r2.out).toContain("no login token yet");
  }, 30000);
  test("S4: StreamingPrefix (incremental) equals maskedStreamingPrefix at every step, and is linear", async () => {
    const { StreamingPrefix, maskedStreamingPrefix } = await import("../src/mask.ts");
    registerSecret("incremental-secret-13579-abc");
    const text = `${"w ".repeat(100)}one incremental-secret-13579-abc two\n{"type": "service_account", "private_key_id": "0123abcd", "client_email": "x@example.iam"}\n${"z y ".repeat(200)}incremental-secret-13579-abc end ${"q ".repeat(100)}`;
    for (const step of [1, 3, 17, 200]) {
      const sp = new StreamingPrefix();
      for (let i = 1; i <= text.length; i += step) expect(sp.get(text.slice(0, i))).toBe(maskedStreamingPrefix(text.slice(0, i)));
      expect(sp.get(text)).toBe(maskedStreamingPrefix(text));
    }
    const sp = new StreamingPrefix();
    expect(sp.get("abc ".repeat(100))).toBe(maskedStreamingPrefix("abc ".repeat(100)));
    expect(sp.get("different text ".repeat(30))).toBe(maskedStreamingPrefix("different text ".repeat(30))); // not an extension: restart
    // 1 MiB streamed in 4 KB steps: incremental vs recomputing every prefix. Linear is checked by the characters handed
    // to the mask (each one once vs every prefix again), not by the time ratio: a mask's cost per character depends on
    // how many secrets earlier tests registered (with few known, recomputing took ~20 ms vs ~10 ms incremental).
    const big = "lorem ipsum dolor sit amet ".repeat(40000);
    const time = (f: () => void) => { const t = performance.now(); f(); return Math.round(performance.now() - t); };
    const masked = { inc: 0, full: 0 };
    const counting = (k: "inc" | "full") => (s: string) => { masked[k] += s.length; return maskExec(s); };
    const inc = time(() => { const s = new StreamingPrefix(counting("inc")); for (let i = 4096; i <= big.length; i += 4096) s.get(big.slice(0, i)); });
    const full = time(() => { for (let i = 4096; i <= big.length; i += 4096) maskedStreamingPrefix(big.slice(0, i), counting("full")); });
    console.log(`streaming prefix, 1 MiB in 4 KB steps: incremental ${inc} ms (${masked.inc} chars masked), full recompute ${full} ms (${masked.full})`);
    expect(masked.inc).toBeLessThanOrEqual(big.length); // every character masked at most once
    expect(masked.inc * 100).toBeLessThan(masked.full); // recomputing masks every prefix again (~128x here)
    expect(inc).toBeLessThan(1000);
  }, 60000);
});


describe("Stage 1.6 review 3 (whitespace secrets in streams)", () => {
  const WS_SECRETS = ["Bearer ws-secret-token-0123456789abcdef", "correct horse battery staple 9f8e7d", "tab\tseparated\tsecret-value-42", "two line\nsecret value-77x"];
  const buildText = (rnd: () => number) => {
    let t = "";
    for (let i = 0; i < 40; i++) {
      const r = rnd();
      if (r < 0.2) t += WS_SECRETS[Math.floor(rnd() * WS_SECRETS.length)];
      else if (r < 0.3) t += WS_SECRETS[Math.floor(rnd() * WS_SECRETS.length)].slice(0, 5 + Math.floor(rnd() * 10)); // a mere prefix (not a secret)
      else t += ["word ", "  ", "\n", "x", "Bearer ", "correct horse ", "tab\t", "two line\n"][Math.floor(rnd() * 8)].repeat(1 + Math.floor(rnd() * 20));
    }
    return t;
  };
  const N = 8; // no emitted piece may contain this many leading characters of a secret... beyond what the full text shows
  test("F-1: whitespace-containing known secrets never leak from StreamingPrefix / maskedStreamingPrefix / StreamMasker (fuzz, many chunk sizes)", async () => {
    const { StreamingPrefix, maskedStreamingPrefix, StreamMasker } = await import("../src/mask.ts");
    for (const sec of WS_SECRETS) expect(registerSecret(sec)).toBe(true);
    let seed = 99;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let checked = 0;
    for (let round = 0; round < 60; round++) {
      const text = buildText(rnd);
      const full = maskExec(text);
      for (const sec of WS_SECRETS) expect(full).not.toContain(sec);
      // what a correct prefix may show: only what the fully masked text shows (prefix-only fragments are not secrets)
      const allowedPrefix = (shown: string) => full.startsWith(shown);
      for (const size of [1, 2, 3, 5, 7, 11, 16, 31, 64, 127, 300]) {
        const sp = new StreamingPrefix();
        let last = "";
        for (let i = size; i < text.length + size; i += size) {
          const part = text.slice(0, Math.min(i, text.length));
          const a = sp.get(part);
          const b = maskedStreamingPrefix(part);
          expect(a).toBe(b);
          for (const sec of WS_SECRETS) expect(a).not.toContain(sec);
          if (!allowedPrefix(a)) throw new Error(`partial is not a prefix of the masked text (round ${round}, size ${size})`);
          expect(a.startsWith(last)).toBe(true); // never revised: what was shown stays shown
          last = a;
          checked++;
        }
        // live bash output
        const chunks: string[] = [];
        const m = new StreamMasker((x) => chunks.push(x));
        for (let i = 0; i < text.length; i += size) m.push(text.slice(i, i + size));
        m.flush();
        for (const c of chunks) {
          for (const sec of WS_SECRETS) {
            expect(c).not.toContain(sec);
            for (let k = N; k < sec.length; k++) if (c.endsWith(sec.slice(0, k)) && !full.includes(c)) throw new Error(`chunk ends with a ${k}-char secret prefix`);
          }
        }
        expect(chunks.join("")).toBe(full);
      }
    }
    expect(checked).toBeGreaterThan(5000);
  }, 120000);
  test("F-1: a Bearer header value split right at the space never shows up in a model stream (maskingModels)", async () => {
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    const sec = "Bearer hdr-value-55443322110099887766";
    registerSecret(sec);
    const text = `${"pad ".repeat(60)}auth is ${sec} ok ${"tail ".repeat(60)}`;
    const fake = { streamSimple: () => { const s = createAssistantMessageEventStream(); (async () => {
      let t = "";
      for (const ch of text.match(/.{1,3}/gs)!) { t += ch; s.push({ type: "text_delta", contentIndex: 0, delta: ch, partial: { role: "assistant", content: [{ type: "text", text: t }] } } as any); await Bun.sleep(0); }
      const m: any = { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" };
      s.push({ type: "done", reason: "stop", message: m } as any); s.end(m);
    })(); return s; } };
    let n = 0;
    for await (const e of (maskingModels(fake) as any).streamSimple()) {
      const j = JSON.stringify(e);
      expect(j).not.toContain("hdr-value-5544");
      n++;
    }
    expect(n).toBeGreaterThan(100);
  });
  test("stall: a forced flush hashes the streamed text once (only a window around the cut for the straddle check)", async () => {
    const M = await import("../src/mask.ts");
    const { randomBytes } = await import("node:crypto");
    const h = randomBytes(32); // never matches: every candidate window is hashed
    M.setTokenHashSource(() => new Uint8Array(h));
    const orig = Bun.SHA256.hash;
    let n = 0;
    (Bun.SHA256 as any).hash = (...a: any[]) => { n++; return (orig as any).apply(Bun.SHA256, a); };
    try {
      const text = randomBytes(300_000).toString("base64url"); // 400 000 characters, no whitespace
      n = 0;
      M.maskExec(text);
      const once = n;
      for (const size of [4096, 180_224, text.length]) {
        n = 0;
        const out: string[] = [];
        const m = new M.StreamMasker((x) => out.push(x));
        for (let i = 0; i < text.length; i += size) m.push(text.slice(i, i + size));
        m.flush();
        expect(out.join("")).toBe(text);
        expect(n).toBeLessThan(once * 1.05 + 100); // before: about twice `once` (whole pending scanned, then masked)
      }
    } finally { (Bun.SHA256 as any).hash = orig; M.setTokenHashSource(undefined); }
  }, 60000);
});


describe("Stage 1.9 (PEM private-key display masking removed; streams hold only for known secrets and the token)", () => {
  test("PEM blocks are shown as they are (display and execution); known secrets inside them are still masked", async () => {
    const { maskAll, maskExec, registerSecret: reg } = await import("../src/mask.ts");
    const D = "-----", K = "PRIVATE KEY"; // headers built from parts
    const body = Array.from({ length: 6 }, (_, i) => `MIIEvQIBADANBgkqhkiG9w0BAQEFAASC${String(i).repeat(32)}`);
    const pem = [`${D}BEGIN ${K}${D}`, ...body, `${D}END ${K}${D}`].join("\n");
    expect(maskAll(pem)).toBe(pem);
    expect(maskExec(pem)).toBe(pem);
    expect(maskAll(`x ${body.join("\n")}\n${D}END ${K}${D}`)).toContain(body[2]!); // orphan bodies too
    reg("pem-embedded-known-secret-0042");
    expect(maskAll(`${pem}\npem-embedded-known-secret-0042`)).toBe(`${pem}\n[REDACTED]`);
    expect(maskExec(`${body[0]} pem-embedded-known-secret-0042`)).toBe(`${body[0]} [REDACTED]`);
    // the 1 MiB display cut keeps known-secret and base64url-run rules only (no PEM handling)
    const long = `${"a ".repeat(600_000)}${pem}`;
    expect(maskAll(long)).toContain("more characters not shown");
  });

  test("256 MiB of key-like output (lines, no END) and 64 MiB without whitespace: held <= 64 KiB + chunk, output flows from the start, RSS bounded", async () => {
    const { maskExec, setTokenHashSource, STREAM_HOLD_MAX, StreamMasker, StreamingPrefix } = await import("../src/mask.ts");
    setTokenHashSource(undefined); // auth off without a stored token: no hash scan (exact known secrets only)
    expect(STREAM_HOLD_MAX).toBe(64 * 1024);
    const line = `${randomBytesHex(24)}${"QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo"}\n`; // 84-char body-like line
    const report: string[] = [];
    for (const [label, unit, total, chunk] of [["lines", line, 256 << 20, 64 << 10], ["no whitespace", "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo", 64 << 20, 64 << 10], ["lines, 4 KiB chunks", line, 32 << 20, 4096]] as const) {
      Bun.gc(true);
      const rss0 = process.memoryUsage().rss;
      const piece = unit.repeat(Math.ceil(chunk / unit.length) + 1);
      let out = 0, maxHeld = 0, firstAt = -1, fed = 0, maxRss = rss0;
      const t = performance.now();
      const sm = new StreamMasker((x) => { out += x.length; }, maskExec);
      for (let off = 0; fed < total; off = (off + chunk) % unit.length) {
        const c = piece.slice(off % unit.length, off % unit.length + chunk);
        sm.push(c); fed += c.length;
        maxHeld = Math.max(maxHeld, sm.held);
        if (firstAt < 0 && out > 0) firstAt = fed;
        if ((fed & ((16 << 20) - 1)) < chunk) maxRss = Math.max(maxRss, process.memoryUsage().rss);
      }
      sm.flush();
      const ms = performance.now() - t;
      const grow = Math.round((maxRss - rss0) / (1 << 20));
      report.push(`${label}: ${total >> 20} MiB in ${ms.toFixed(0)}ms, held <= ${maxHeld}, first output after ${firstAt} bytes, RSS +${grow} MiB`);
      expect(out).toBe(fed);
      expect(maxHeld).toBeLessThanOrEqual(STREAM_HOLD_MAX + chunk);
      expect(firstAt).toBeLessThanOrEqual(STREAM_HOLD_MAX + 2 * chunk);
      expect(grow).toBeLessThan(150);
    }
    // StreamingPrefix (model text) on the same key-like lines: never revised, progresses, holds ~128 characters
    const text = line.repeat(Math.ceil((512 << 10) / line.length));
    const sp = new StreamingPrefix(maskExec);
    let prev = "";
    for (let i = 4096; i <= text.length; i += 4096) { const cur = sp.get(text.slice(0, i)); expect(cur.startsWith(prev)).toBe(true); prev = cur; }
    expect(sp.held).toBeLessThanOrEqual(128 + line.length);
    console.log(`1.9 streams: ${report.join("; ")}`);
  }, 180000);

  test("1 MiB of prose in 64-character chunks streams in < 1 s (StreamMasker and StreamingPrefix, exec and display masks)", async () => {
    const { maskExec, maskAll, StreamMasker, StreamingPrefix } = await import("../src/mask.ts");
    const prose = "the quick brown fox jumps over the lazy dog, then naps in the sun for a while\n".repeat(Math.ceil((1 << 20) / 80));
    const out: string[] = [];
    for (const mask of [maskExec, maskAll]) {
      let t = performance.now();
      const sm = new StreamMasker(() => {}, mask);
      for (let i = 0; i < prose.length; i += 64) sm.push(prose.slice(i, i + 64));
      sm.flush();
      const a = performance.now() - t;
      t = performance.now();
      const sp = new StreamingPrefix(mask);
      for (let i = 64; i <= prose.length; i += 64) sp.get(prose.slice(0, i));
      const b = performance.now() - t;
      out.push(`${mask === maskExec ? "exec" : "all"}: StreamMasker ${a.toFixed(0)}ms, StreamingPrefix ${b.toFixed(0)}ms`);
      expect(a).toBeLessThan(1000);
      expect(b).toBeLessThan(1000);
    }
    console.log(`1.9 1 MiB prose, 64-char steps: ${out.join("; ")}`);
  }, 60000);

  test("live display = final display (summarize no longer hides trailing base64 runs while live)", async () => {
    const { summarize } = await import("../src/agent.ts");
    const b64 = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ejAxMjM0NTY3ODk=";
    const live = { entries: [{ kind: "pi.assistant", model: [{ content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "base64 x" } }] }] }], docs: { "pi.live": { run: {}, generation: { message: { content: [{ type: "text", text: `here:\n${b64}` }] } }, tools: [{ callId: "c1", status: "running", output: `out\n${b64}` }] } } };
    const s = summarize(live);
    expect(s.items.find((x: any) => x.type === "tool").output).toBe(`out\n${b64}`);
    expect(s.items.find((x: any) => x.type === "assistant").text).toBe(`here:\n${b64}`);
  });
});
const randomBytesHex = (n: number) => require("node:crypto").randomBytes(n).toString("hex").slice(0, n * 2);
