// Display regexes stay linear, cut points, read hints, auth warnings, incremental StreamingPrefix (Stage 1.6 finish),
// whitespace secrets in streams (1.6 review 3), PEM shown as is and bounded stream holding (Stage 1.9).
// Run: bun test tests/unit-mask-streams.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and project runner).
import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { maskAll, maskExec, registerSecret } from "../src/mask.ts";
import { maskingModels } from "../src/models.ts";
import { createConfinedEnv } from "../src/confined-env.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { testRunner } from "./helpers/runner.ts";
import { piaynCli } from "./helpers/server.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_PORT is taken from the caller; ambient provider credentials are removed.
cleanEnv();
// (Stage 13.0g, D669) the masking itself: on for the whole file (off by default; tests/mask-switch.test.ts is the switch's)
maskingOn();

// Port for the `cli(["serve", ...])` checks that are refused before they serve: PIAYN_TEST_PORT if set, else 0, which
// probes no port (a picked one could be taken by a parallel test worker, and the refusal would turn into exit 4).
const TEST_PORT = Number(process.env.PIAYN_TEST_PORT) || 0;
const tmp = tmpHome("piayn-qa-");
const cli = (args: string[], env: Record<string, string | undefined> = {}) => piaynCli(args, env, tmp);
// A project exactly like the server's (tests/helpers/runner.ts testRunner): the default project (workspace) inside a fake
// PIAYN_HOME under tmp. Only the project folder is bound; nothing inside it is hidden (no path masks).
const { home, ws, sh, fsPool } = await testRunner(tmp);

describe("Stage 1.6 finish (linear display regexes, cut points, hints, auth warnings, incremental streaming)", () => {
  // (Stage 5.4e) the time each display regex takes on its 1 MiB worst cases (every pattern prefix repeated: glued,
  // spaced, line-separated; tests/helpers/timing-cases.ts displayRegexWorst) is tests/timing.serial.test.ts's, on CPU
  // time; here: the regexes it times are the known ones, and each runs on every worst case (64 KiB here)
  test("F1: EVERY display regex and maskAll run on every worst case (their time at 1 MiB: tests/timing.serial.test.ts)", async () => {
    const { DISPLAY_REGEXES } = await import("../src/mask.ts");
    const { displayRegexWorst } = await import("./helpers/timing-cases.ts");
    expect(Object.keys(DISPLAY_REGEXES).sort()).toEqual(["AIza", "AKIA", "BEARER", "JWT", "URL_SECRET", "URL_USERINFO", "gh", "github_pat", "glpat", "sk", "sk-ant", "xox"].sort());
    const inputs = displayRegexWorst(64 * 1024);
    expect(inputs.length).toBeGreaterThan(190);
    for (const [, text] of inputs) {
      for (const re of Object.values(DISPLAY_REGEXES)) expect(typeof text.replace(re, "x")).toBe("string");
      expect(typeof maskAll(text)).toBe("string");
    }
  }, 60000);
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
    const { readCutTail } = await import("../src/agent.ts");
    const dir = join(tmp, "t16f-hint");
    mkdirSync(dir, { recursive: true });
    const auth = new Auth(dir, 0);
    createToken(dir);
    M.setTokenHashSource(() => auth.currentTokenHash());
    const env: any = createConfinedEnv(ws, sh, { fs: fsPool });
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
        const seen: any = readCutTail({ name: "read" }, raw);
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
  // (Stage 12.1m) StreamingPrefix keeps a window of its own text and is told what each text added (get(text, added)):
  // its output is the pre-12.1m one (oldStreamingPrefix, the code as it was) at every step, given the whole text or the
  // added part, on random chunk sizes (surrogate pairs split), secrets of every shape across the cuts, long stretches
  // without whitespace, texts that do not extend the last one, a reader behind the writer (an event's text already holds
  // later deltas, which still come as their own events: stretches of same-length deltas, as the 12.1m review's leak),
  // and longer secrets registered mid-stream (the window must reach back further, the cut moves back).
  test("S4b (Stage 12.1m): StreamingPrefix, given the text or what it added, equals the pre-12.1m StreamingPrefix and maskedStreamingPrefix at every step", async () => {
    const M = (await import(`../src/mask.ts?eq-${crypto.randomUUID()}`)) as typeof import("../src/mask.ts"); // a known set of its own
    M.setMasking(true);
    const known: string[] = [];
    const add = (s: string) => { expect(M.registerSecret(s)).toBe(true); known.push(s); };
    const SECRETS = ["eq-plain-secret-0123456789", "Bearer eq-header-value-998877665544", "eq tab\tand space secret 42", " eq-leading-space-secret-77", "eq-\u{1F511}-surrogate-\u{1D11E}-secret-99", `eq-long ${"L".repeat(150)} secret`, "\teq-leading-tab-secret-88"];
    for (const s of SECRETS) add(s);
    const LATER = [`eq-later ${"m".repeat(200)} secret`, `eq-latest\n${"n".repeat(260)}\nsecret`]; // longer than all before
    let seed = 12101;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
    const piece = () => {
      const r = rnd(), secs = [...SECRETS, ...LATER];
      if (r < 0.12) return pick(secs);
      if (r < 0.2) { const s = pick(secs); return s.slice(0, 1 + Math.floor(rnd() * (s.length - 1))); } // a secret's start only
      if (r < 0.25) return "x".repeat(200 + Math.floor(rnd() * 3000)); // no whitespace for a while
      if (r < 0.3) return "\u{1F600}\u{1D11E}\u00e9".repeat(1 + Math.floor(rnd() * 20));
      return pick(["word ", "two words ", "\n", "\t", "  ", "end.\n\n", "a", "Bearer ", "eq tab\t", "\u{1F600} "]).repeat(1 + Math.floor(rnd() * 8));
    };
    const mask = M.maskExec;
    const counts = { steps: 0, notExtension: 0, ahead: 0, behind: 0, registered: 0 };
    for (let round = 0; round < 40; round++) {
      // Starts with a secret that starts with whitespace (space or tab). Before 12.3l the cut went to after that
      // whitespace (lastIndexOf at the negative position -1 looks at index 0) and the rest of the secret streamed out
      // unmasked; the reference has the same fix, and the definition below must hold in these rounds too.
      const leading = round % 10 === 3;
      let learned = false;
      let text = leading ? `${SECRETS[round % 20 === 3 ? 3 : 6]}${"x".repeat(200)}` : ""; // no other whitespace past the hold-back
      while (text.length < (round % 4 === 0 ? 20000 : 3000)) text += piece();
      const ref = oldStreamingPrefix(mask, known, M.HOLD_BACK), whole = new M.StreamingPrefix(mask), told = new M.StreamingPrefix(mask);
      const check = (cur: string, added?: string) => {
        const want = ref.get(cur);
        expect(whole.get(cur)).toBe(want);
        expect(told.get(cur, added)).toBe(want);
        // The definition; not after a value is learned mid-round: its earlier occurrences may be out already (old and new).
        if (!learned) expect(M.maskedStreamingPrefix(cur, mask)).toBe(want);
        expect(whole.held).toBe(ref.held);
        expect(told.held).toBe(ref.held);
        counts.steps++;
      };
      check(""); // text_start
      // len: the deltas told so far; cur: the caller's text (the writer's), as one string object until it grows.
      let len = 0, cur = "";
      const show = (n: number) => { n = Math.min(text.length, n); if (n !== cur.length) cur = text.slice(0, n); return cur; };
      let behind: { size: number; lag: number; left: number } | undefined; // a stretch of same-length deltas, the reader `lag` events behind
      while (len < text.length) {
        if (!behind && rnd() < 0.03) behind = { size: pick([1 + Math.floor(rnd() * 40), 64, 170, 300]), lag: 1 + Math.floor(rnd() * 4), left: 3 + Math.floor(rnd() * 25) };
        const size = behind ? behind.size : 1 + Math.floor(rnd() ** 3 * 400);
        const next = Math.min(text.length, len + size);
        const r = rnd();
        if (!behind && r < 0.01 && len > 300) { // not an extension: one character anywhere before changes (released or held)
          const k = Math.floor(rnd() * len);
          text = `${text.slice(0, k)}${text[k] === "Z" ? "Y" : "Z"}${text.slice(k + 1)}`;
          cur = "";
          check(show(Math.max(next, len))); // models.ts gives no `added` but for a delta event
          len = cur.length;
          counts.notExtension++;
          continue;
        } else if (!behind && r < 0.015 && len > 300) { // another text altogether, shorter
          text = text.slice(Math.floor(len / 2));
          cur = "";
          check(show(next));
          len = cur.length;
          counts.notExtension++;
          continue;
        }
        // The writer is `lag` deltas (of this size) past this one, or a stretch of a random length once in a while.
        const writer = behind ? next + behind.lag * size : r < 0.04 ? next + 1 + Math.floor(rnd() * 300) : next;
        if (cur.length > next) counts.behind++; // this delta was in the text already
        if (writer > next) counts.ahead++;
        const was = cur.length;
        check(show(Math.max(cur.length, writer)), text.slice(len, next));
        if (behind && --behind.left === 0) behind = undefined; // the writer stops; the reader catches up delta by delta
        // The same text again or grown (another block's event: no `added`; or a delta event with an empty delta).
        if (rnd() < 0.05) { const grow = rnd() < 0.5; check(show(cur.length + (grow ? Math.floor(rnd() * 200) : 0)), grow || rnd() < 0.5 ? undefined : ""); }
        // Registered right after the writer's text first reaches the middle (as a tool result learns a value mid-answer).
        if ((round === 20 || round === 33) && was < text.length / 2 && cur.length >= text.length / 2) { add(LATER[round === 20 ? 0 : 1]!); counts.registered++; learned = true; }
        len = next;
      }
      if (cur.length < text.length) check(show(text.length)); // text_end
      expect(M.knownSecretCount()).toBe(known.length); // nothing learned behind the reference's back
    }
    // The review's leak, as it found it: the reader one event behind, and a delta as long as the next one. The 12.1m
    // commit appended d2 again (the text's length was the copy's plus d2's): the copy got X's first half but not its
    // rest, and released it unmasked (only X known: the hold-back is 128).
    const N = (await import(`../src/mask.ts?late-${crypto.randomUUID()}`)) as typeof import("../src/mask.ts");
    N.setMasking(true);
    const X = "sk-live-0123456789abcdefghijklmnopqrstuv";
    expect(N.registerSecret(X)).toBe(true);
    const P0 = "start ", d1 = "one ", d2 = `${"word ".repeat(30)}${X.slice(0, 20)}`, d3 = `${X.slice(20)} ${"tail ".repeat(29)}xxxx`;
    expect(d3.length).toBe(d2.length);
    const late = new N.StreamingPrefix(N.maskExec), lateRef = oldStreamingPrefix(N.maskExec, [X], N.HOLD_BACK);
    for (const [cur, added] of [["", undefined], [P0, P0], [P0 + d1 + d2, d1], [P0 + d1 + d2 + d3, d2], [P0 + d1 + d2 + d3, d3]] as [string, string | undefined][]) {
      const got = late.get(cur, added);
      expect(got).toBe(lateRef.get(cur));
      expect(got).toBe(N.maskedStreamingPrefix(cur, N.maskExec));
      expect(got).not.toContain(X.slice(0, 20));
    }
    expect(late.get(P0 + d1 + d2 + d3)).toContain("[REDACTED]");
    // `added` is believed when nothing is ahead and the lengths agree: the caller's text is not read then (an object that
    // only has a length), so a wrong `added` shows the masked text it was told, not the caller's. That is the price of
    // not reading a rope; models.ts gives `added` only for pi-ai's delta events (the contract in StreamingPrefix's head).
    const liar = new M.StreamingPrefix(mask);
    liar.get("");
    const said = "honest words ".repeat(40), other = `${SECRETS[0]} ${"q".repeat(said.length - SECRETS[0]!.length - 1)}`;
    expect(liar.get(other, said)).toBe(M.maskedStreamingPrefix(said, mask));
    const lengthOnly = (n: number) => ({ length: n }) as unknown as string;
    const blind = new M.StreamingPrefix(mask);
    blind.get("");
    let t = "";
    for (let i = 0; i < 2000; i++) { const d = i % 7 ? "ab" : "c "; t += d; expect(blind.get(lengthOnly(t.length), d)).toBe(M.maskedStreamingPrefix(t, mask)); }
    console.log(`S4b: ${counts.steps} steps, ${counts.notExtension} not extensions, ${counts.ahead} with the writer ahead, ${counts.behind} deltas already in their text, ${counts.registered} registered mid-stream`);
    expect(counts.notExtension).toBeGreaterThan(5);
    expect(counts.ahead).toBeGreaterThan(100);
    expect(counts.behind).toBeGreaterThan(100);
    expect(counts.registered).toBe(2);
  }, 60000);
  // The writer runs ahead of the reader by `lag` events (0-4, in stretches of same-length deltas): pi-ai's EventStream
  // queues events whose partial is one shared message, so event k's text can hold the deltas of k + 1.. (the review's
  // leak needs exactly that and a delta as long as the next). The inner stream applies the writes when masking pulls.
  test("S4b (Stage 12.1m): maskingModels' partials are maskedStreamingPrefix of each block's text when read, deltas or not (a writer ahead of the reader by same-length deltas, a replaced text at text_end, two blocks)", async () => {
    const { maskedStreamingPrefix } = await import("../src/mask.ts");
    const sec = "Bearer models-eq-secret-24681357";
    registerSecret(sec);
    let seed = 777;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const th = { type: "thinking", thinking: "" }, tx = { type: "text", text: "" };
    const m: any = { role: "assistant", content: [th, tx], stopReason: "stop" };
    const plan: { block: 0 | 1; delta: string; lag: number }[] = [];
    // (Stage 12.3l) Both blocks start with a secret that starts with whitespace, then no whitespace past the hold-back:
    // before, the cut went to after that space and the rest of the secret streamed out unmasked in the next partials.
    const lead = " models-lead-secret-97531";
    registerSecret(lead);
    for (const block of [0, 1] as const) plan.push({ block, delta: `${lead}${"z".repeat(150)}`, lag: 0 });
    for (let total = 0; total < 24000;) {
      const size = [1 + Math.floor(rnd() * 30), 64, 170, 300][Math.floor(rnd() * 4)]!, lag = Math.floor(rnd() * 5);
      for (let k = 3 + Math.floor(rnd() * 20); k > 0; k--) {
        let d = "";
        while (d.length < size) d += rnd() < 0.15 ? ` ${sec} ` : rnd() < 0.6 ? "some words " : `x${"y".repeat(Math.floor(rnd() * 60))}\n`;
        plan.push({ block: rnd() < 0.3 ? 0 : 1, delta: d.slice(0, size), lag }); // a cut secret too
        total += size;
      }
    }
    const want: { thinking: string; text: string }[] = []; // each event's blocks as the masking reads them
    const inner = {
      async *[Symbol.asyncIterator]() {
        let applied = 0;
        for (const [j, e] of plan.entries()) {
          for (; applied < Math.min(plan.length, j + 1 + e.lag); applied++) { const w = plan[applied]!; if (w.block === 0) th.thinking += w.delta; else tx.text += w.delta; }
          want.push({ thinking: th.thinking, text: tx.text });
          yield { type: e.block === 0 ? "thinking_delta" : "text_delta", contentIndex: e.block, delta: e.delta, partial: m };
        }
        tx.text = `${"replaced ".repeat(300)}${sec} end`; // openai-responses: the done item's text replaces the deltas'
        want.push({ thinking: th.thinking, text: tx.text });
        yield { type: "text_end", contentIndex: 1, content: tx.text, partial: m };
        yield { type: "done", reason: "stop", message: m };
      },
      result: async () => m,
    };
    expect(plan.length).toBeGreaterThan(150);
    const fake = { streamSimple: () => inner };
    const got: { thinking: string; text: string }[] = [];
    for await (const e of (maskingModels(fake) as any).streamSimple()) if (e.type !== "done") got.push({ thinking: e.partial.content[0].thinking, text: e.partial.content[1].text });
    expect(got.length).toBe(want.length);
    got.forEach((g, i) => {
      expect(g.thinking).toBe(maskedStreamingPrefix(want[i]!.thinking));
      expect(g.text).toBe(maskedStreamingPrefix(want[i]!.text));
    });
    expect(got[got.length - 1]!.text).toContain("replaced");
  });
});

/**
 * (Stage 12.1m) StreamingPrefix as it was before 12.1m (src/mask.ts at d51e5248), over an explicit list of known values,
 * with 12.3l's fix: no whitespace before position 0 (lastIndexOf takes -1 as 0, which let a block that starts with a
 * whitespace-led secret release that whitespace alone and then the rest of the secret unmasked).
 */
function oldStreamingPrefix(mask: (s: string) => string, known: string[], HOLD_BACK: number) {
  const safeCut = (text: string) => {
    const limit = text.length - Math.max(HOLD_BACK, Math.max(0, ...known.map((s) => s.length)) - 1);
    if (limit <= 0) return 0;
    const wsBefore = (i: number) => i < 0 ? 0 : Math.max(text.lastIndexOf(" ", i), text.lastIndexOf("\n", i), text.lastIndexOf("\t", i)) + 1;
    let cut = wsBefore(limit);
    for (let prev = -1; cut > 0 && cut !== prev;) {
      prev = cut;
      for (const sec of known) {
        const from = Math.max(0, cut - sec.length + 1);
        const i = text.slice(from, cut + sec.length - 1).indexOf(sec);
        if (i >= 0) cut = wsBefore(from + i - 1);
      }
    }
    return Math.max(0, cut);
  };
  let src = "", out = "", last = 0;
  return {
    get held() { return last - src.length; },
    get(text: string) {
      if (src && !text.startsWith(src)) { src = ""; out = ""; }
      last = text.length;
      let cut = safeCut(text);
      if (cut < src.length) { src = ""; out = ""; cut = safeCut(text); }
      if (cut > src.length) { out += mask(text.slice(src.length, cut)); src = text.slice(0, cut); }
      return out;
    },
  };
}


describe("Stage 1.6 review 3 (whitespace secrets in streams)", () => {
  // (Stage 12.3l) The last three start with whitespace (space, tab, CRLF); some texts start with one of them (a block's or
  // bash output's first characters): before 12.3l the cut went to after that whitespace and the rest of the secret was
  // released unmasked (StreamingPrefix, and StreamMasker once its held text started with one).
  const WS_SECRETS = ["Bearer ws-secret-token-0123456789abcdef", "correct horse battery staple 9f8e7d", "tab\tseparated\tsecret-value-42", "two line\nsecret value-77x", " lead space secret-5150x", "\tlead-tab-secret-6060", "\r\nlead-crlf-secret-7070"];
  const buildText = (rnd: () => number, start = "") => {
    let t = start;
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
      const text = buildText(rnd, round % 5 === 0 ? WS_SECRETS[4 + ((round / 5) % 3)]! : "");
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
    // (Stage 12.3l) Bash output: a release cut right before a whitespace-led secret leaves the held text starting with
    // it; the next cut must not split off that whitespace (before: " " released, then the rest unmasked).
    const out = `${"words ".repeat(30)}${WS_SECRETS[4]}${"y".repeat(200)} end`;
    for (const size of [1, 7, 64]) {
      const chunks: string[] = [];
      const m = new StreamMasker((x) => chunks.push(x));
      for (let i = 0; i < out.length; i += size) m.push(out.slice(i, i + size));
      m.flush();
      expect(chunks.join("")).toBe(maskExec(out));
    }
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
        // sampled after a full GC: what the masker keeps, not garbage a busy process has not collected yet (in a serial
        // `bun test`, after a hundred files in one process, an uncollected heap read +217 MiB here: Stage 3.3k)
        if ((fed & ((16 << 20) - 1)) < chunk) { Bun.gc(true); maxRss = Math.max(maxRss, process.memoryUsage().rss); }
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

  // "1 MiB of prose in 64-character chunks streams in < 1 s" runs serially: tests/timing.serial.test.ts (Stage 3.0c)

  test("live display = final display (summarize no longer hides trailing base64 runs while live)", async () => {
    const { summarize } = await import("../src/agent.ts");
    const b64 = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ejAxMjM0NTY3ODk=";
    const live = { entries: [{ kind: "pi.assistant", model: [{ content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "base64 x" } }] }] }], docs: { "pi.live": { run: {}, generation: { message: { content: [{ type: "text", text: `here:\n${b64}` }] } }, tools: [{ callId: "c1", status: "running", output: `out\n${b64}` }] } } };
    const s = summarize(live);
    expect(s.items.find((x: any) => x.type === "tool").output).toBe(`out\n${b64}`);
    expect(s.items.find((x: any) => x.type === "assistant").text).toBe(`here:\n${b64}`);
  });
});

describe("Stage 6.2h (D345): line cuts of a known value that holds line breaks", () => {
  // synthetic (not a real key): a PEM-like value in a secret env value, its lines alone unrecognizable by exact match;
  // at most 42 characters (a token's end; the known set never shrinks: the files after this one in a serial run keep
  // it), registered when this block runs
  // (each line with 8 letters or digits: a shorter part, a JSON credential's "}", is no secret and is common in code)
  const PEM = "Q62hBEGINx\nMq3Mq3Mq3\nVx7Vx7Vx7\nQ62hENDxx";
  const LINES = PEM.split("\n");
  // the review's cases: a JSON credential (its "{" and "}" lines), a value holding another known value (masked first), a
  // value ending in a line break
  const JSONV = '{\n "k": "Zq8Wv4Lm2Np6"\n}', INNER = "Kq62hInner123456", OUTER = `Q62hOUTER\nsec=${INNER}\nNn7tail8x`, TRAIL = "Q62hTrailA1\nQ62hTrailB2\n";
  beforeAll(() => {
    for (const v of [PEM, JSONV, INNER, OUTER, TRAIL]) { expect(v.length).toBeLessThanOrEqual(42); registerSecret(v, "test value with line breaks"); }
  });
  /** The value's 6-character pieces that are in `o` (not only dashes or spaces). */
  const parts = (o: string) => Array.from({ length: PEM.length - 5 }, (_, i) => PEM.slice(i, i + 6)).filter((p) => /[^-\s]/.test(p) && !p.includes("\n") && o.includes(p));

  test("lineCut: the value's end at a cut start, its start at a cut end, all of a text inside it; else the text as it is", async () => {
    const { lineCut, lineCutAt } = await import("../src/mask.ts");
    const tail3 = LINES.slice(2).join("\n"), head3 = LINES.slice(0, 2).join("\n");
    expect(lineCut(`${tail3}\nafter\nmore`, "start")).toBe("[CUT-REDACTED]\nafter\nmore");
    expect(lineCut(`before\nkey = ${head3}`, "end")).toBe("before\nkey = [CUT-REDACTED]"); // (a value may start inside a line)
    expect(lineCut(`before\n${head3}\n`, "end")).toBe("before\n[CUT-REDACTED]"); // its line break kept
    expect(lineCut(LINES.slice(1, 3).join("\n"), "both")).toBe("[CUT-REDACTED]");
    expect(lineCut(`${LINES.slice(1, 3).join("\n")}\n`, "both")).toBe("[CUT-REDACTED]");
    expect(lineCut(`${tail3}\nmid\n${head3}`, "both")).toBe("[CUT-REDACTED]\nmid\n[CUT-REDACTED]");
    // a side that was not cut is not judged; nothing of the value: as it is; a whole value is exec-masked before
    expect([lineCut(`${tail3}\nafter`, "end"), lineCut(`before\n${head3}`, "start"), lineCut("plain\ntext", "both"), lineCut("[REDACTED]\nx", "both")]).toEqual([`${tail3}\nafter`, `before\n${head3}`, "plain\ntext", "[REDACTED]\nx"]);
    // a line inside the value but not a whole line of it (not where a line cut lands), and \r\n lines
    expect(lineCut(LINES[2]!.slice(1), "both")).toBe(LINES[2]!.slice(1));
    expect(lineCutAt("x", "both")).toEqual({ head: 0, tail: 0, whole: false });
    // (review) a JSON credential's "}" or "{" line is code too: kept; its key line is not
    expect([lineCut("}\nfoo();\n", "start"), lineCut("const x = {", "end"), lineCut(' "k": "Zq8Wv4Lm2Np6"\n}\nnext', "start")]).toEqual(["}\nfoo();\n", "const x = {", "[CUT-REDACTED]\nnext"]);
    // (review) another known value inside the split one is exec-masked before: the part still goes (before: "Nn7tail8x")
    expect(lineCut(maskExec(`sec=${INNER}\nNn7tail8x\nmore`), "start")).toBe("[CUT-REDACTED]\nmore");
    // (review) a text that ends where the value's end does, before its own last line break (gh's stderr trimmed)
    expect(lineCut("Q62hTrailB2", "start")).toBe("[CUT-REDACTED]");
  });

  test("the read tool: offset, limit and the line limit inside the value show none of its lines (before: they were the model's)", async () => {
    const { createReadTool } = await import("@earendil-works/pi-durable/tools");
    const { readCutTail } = await import("../src/agent.ts");
    const { maskExecDeep } = await import("../src/mask.ts");
    const env: any = createConfinedEnv(ws, sh, { fs: fsPool });
    const tool: any = createReadTool();
    mkdirSync(join(ws, "lines62h"), { recursive: true });
    const f = join(ws, "lines62h", "env.txt");
    // the value from line 11 to line 14; 2000 lines (the read's line limit) end inside it with 1997 before it
    const before = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n");
    writeFileSync(f, `${before}\nKEY=${PEM}\nafter 1\nafter 2\n`);
    const big = join(ws, "lines62h", "big.txt");
    writeFileSync(big, `${Array.from({ length: 1997 }, (_, i) => `row ${i}`).join("\n")}\n${PEM}\nend\n`);
    const read = async (path: string, args: Record<string, unknown> = {}) => {
      const raw: any = await tool.execute({ path, ...args }, { env }, ctx);
      return { raw: raw.output[0].text as string, seen: readCutTail({ name: "read", arguments: { path, ...args } }, maskExecDeep(raw)) as any };
    };
    const cases: [string, Record<string, unknown>, string][] = [
      [f, { offset: 13 }, "[CUT-REDACTED]\nafter 1\nafter 2\n"], // starts inside it
      [f, { limit: 12 }, `${before}\nKEY=[CUT-REDACTED]`], // ends inside it
      [f, { offset: 12, limit: 2 }, "[CUT-REDACTED]"], // inside it
      [f, { offset: 12, limit: 4 }, "[CUT-REDACTED]\nafter 1"], // its end, then a line
      // (second review) a fractional limit or offset: read.js's diagnostic prints them as given ("4.5 more lines … 13.5")
      [f, { limit: 12.5 }, `${before}\nKEY=[CUT-REDACTED]`],
      [f, { offset: 12.5, limit: 2 }, "[CUT-REDACTED]"],
      [big, {}, `${Array.from({ length: 1997 }, (_, i) => `row ${i}`).join("\n")}\n[CUT-REDACTED]`], // the 2000-line limit
    ];
    for (const [path, args, want] of cases) {
      const { raw, seen } = await read(path, args);
      expect([JSON.stringify(args), parts(raw).length > 0]).toEqual([JSON.stringify(args), true]); // control: the cut split it
      expect([JSON.stringify(args), seen.output[0].text, seen.structuredOutput, parts(JSON.stringify(seen))]).toEqual([JSON.stringify(args), want, want, []]);
    }
    // the whole file, and a range that cuts no value: the read as it is, byte for byte (the value masked whole)
    for (const args of [{}, { offset: 2, limit: 3 }, { offset: 15 }]) {
      const raw: any = await tool.execute({ path: f, ...args }, { env }, ctx);
      expect(readCutTail({ name: "read", arguments: { path: f, ...args } }, maskExecDeep(raw))).toEqual(maskExecDeep(raw));
    }
    rmSync(join(ws, "lines62h"), { recursive: true, force: true });
  });

  test("the lsp tool's source line: a line of the value shows none of it (before: the line itself); other lines as before", async () => {
    const { sourceLine } = await import("../src/lsp/tool.ts");
    const { maskClip } = await import("../src/mask.ts");
    const old = (s: string) => maskClip(s.trim(), 200, { exec: true });
    for (const l of LINES.slice(1)) expect([l.slice(0, 8), sourceLine(l), parts(old(l)).length > 0]).toEqual([l.slice(0, 8), "[CUT-REDACTED]", true]);
    expect(sourceLine(`${LINES[3]}  // end`)).toBe("[CUT-REDACTED]  // end");
    expect(sourceLine(`const k = \`${LINES[0]}`)).toBe("const k = `[CUT-REDACTED]");
    for (const l of ["  export function foo(x: number) {", "x".repeat(500), "", `  ${"é".repeat(300)}`]) expect(sourceLine(l)).toBe(old(l));
  });

  test("gh's last stderr line (said): the end of the value shows none of it (before: its last line); a plain one as before", async () => {
    const { said } = await import("../src/github.ts");
    expect([said(`gh: failed to read the config:\nkey = ${PEM}\n`), said(`warning: x\n${LINES[3]} (then)`), said("a\nHTTP 404: Not Found\n"), said(`gh: error\n${TRAIL}`)]).toEqual(["[CUT-REDACTED]", "[CUT-REDACTED] (then)", "HTTP 404: Not Found", "[CUT-REDACTED]"]);
  });

  test("property: lines of a text with values in it, cut anywhere at line breaks: each split value's part (by position) is [CUT-REDACTED], the rest as exec masking whole shows it; maskClip's lines the same, then cut", async () => {
    const { clipMasked, lineCut, maskAll, maskClip } = await import("../src/mask.ts");
    const { lines: fuzz, VALUES } = lineFuzz();
    let split = 0;
    for (let k = 0; k < 1500; k++) {
      const c = fuzz(k);
      const want = c.expected();
      if (want !== maskExec(c.piece)) split++;
      expect([k, lineCut(maskExec(c.piece), c.side)]).toEqual([k, want]);
      for (const n of [40, 300, 100_000]) {
        expect([k, n, maskClip(c.piece, n, { exec: true, lines: c.side })]).toEqual([k, n, clipMasked(want, n)]);
        expect([k, n, maskClip(c.piece, n, { lines: c.side })]).toEqual([k, n, clipMasked(maskAll(want), n)]);
      }
    }
    expect(VALUES.length).toBeGreaterThan(3);
    expect(split).toBeGreaterThan(200); // most cases split one
  });
});

/**
 * (Stage 6.2h) Cases for the line-cut property (also run outside the suite at a larger count): a raw text of filler lines
 * (some long, for maskClip's cut first) with known values that hold line breaks placed in it (a value may start inside
 * a line and end inside one), a random range of its lines as the piece, and what lineCut must give by position: for
 * every value occurrence across the piece's start or end, its part in the piece is [CUT-REDACTED] (all of it, one, when
 * an occurrence holds the whole piece), the rest exec-masked whole.
 */
function lineFuzz() {
  let seed = 0x62e;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = (n: number) => Math.floor(rnd() * n);
  const word = (n: number) => Array.from({ length: n }, () => "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"[pick(56)]).join("");
  // values of 2-3 lines of random words (16 to 42 characters: see the block's PEM), one with \r\n
  const VALUES = Array.from({ length: 6 }, (_, i) => Array.from({ length: 2 + (i % 2) }, () => `v${i}${word(6 + pick(5))}`).join(i === 3 ? "\r\n" : "\n"));
  for (const v of VALUES) { expect(v.length).toBeLessThanOrEqual(42); expect(registerSecret(v, "line-cut fuzz value")).toBe(true); }
  const lines = (k: number) => {
    seed = 0x62e + k * 7919;
    let raw = "";
    const at: [number, number][] = [];
    const nLines = 3 + pick(30);
    for (let i = 0; i < nLines; i++) {
      if (i) raw += "\n";
      const r = rnd();
      if (r < 0.3) { const v = VALUES[pick(VALUES.length)]!; const pre = rnd() < 0.3 ? `k${i}=` : ""; raw += pre; at.push([raw.length, raw.length + v.length]); raw += v + (rnd() < 0.3 ? ` # ${word(4)}` : ""); }
      else raw += rnd() < 0.1 ? `${word(6)} `.repeat(800 + pick(200)) : `line ${i} ${word(pick(12))}`;
    }
    const all = raw.split("\n");
    const a = pick(all.length), b = a + 1 + pick(all.length - a);
    let ps = 0;
    for (let i = 0; i < a; i++) ps += all[i]!.length + 1;
    let piece = all.slice(a, b).join("\n");
    let pe = ps + piece.length;
    // the end sometimes with its line break (as a read of whole lines may give)
    if (b < all.length && rnd() < 0.3) { piece += "\n"; pe += 1; }
    const side = a > 0 && b < all.length ? "both" as const : a > 0 ? "start" as const : b < all.length ? "end" as const : "both" as const;
    const cutStart = a > 0, cutEnd = b < all.length;
    const expected = () => {
      let head = 0, tail = 0;
      for (const [s, e] of at) {
        if (cutStart && s < ps && e > ps) { if (e >= pe) return "[CUT-REDACTED]"; head = Math.max(head, e - ps); }
        if (cutEnd && s < pe && e > pe) { if (s <= ps) return "[CUT-REDACTED]"; tail = Math.max(tail, pe - s); }
      }
      if (head + tail >= piece.length && (head || tail)) return "[CUT-REDACTED]";
      return `${head ? "[CUT-REDACTED]" : ""}${maskExec(piece.slice(head, piece.length - tail))}${tail ? "[CUT-REDACTED]" : ""}`;
    };
    return { piece, side, expected };
  };
  return { lines, VALUES };
}
const randomBytesHex = (n: number) => require("node:crypto").randomBytes(n).toString("hex").slice(0, n * 2);
