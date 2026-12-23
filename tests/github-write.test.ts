// GitHub writes (Stage 3.5a, D115; src/github-write.ts, src/github.ts createGhChecks), without a server and without
// GitHub (the fake gh tests/fixtures/fake-gh, copied into a temp folder, and tiny scripts):
// - the one write argv (ghWriteArgs.issueComment: github.com only), allowedGhWriteArgs (exactly that argv, rebuilt), and
//   the two allowlists refusing each other's argv;
// - the write runner: a refused argv / payload never spawned, the body on gh's stdin only (never its argv or gh.log),
//   gh's built environment and working folder, the hourly budget, one at a time, the answer's cap, no signal, and what a
//   failure means (GhWriteError.sent: "no" before gh ran or on GitHub's 4xx or gh's exit 4, "maybe" otherwise);
// - the server's ONE set of checks shared by the read and the write runner: gh's config, gh's file (logged once; Stage
//   6.5j, D354: no project list, no latch);
// - checkCommentBody: every refusal (C1 triggers in code blocks and any case, slash lines, images, hidden markup,
//   characters nobody sees with no state between calls, secrets, mentions: user decision 2 (B)), the limits at their
//   edges, line ends, the link warnings (listed 10, counted all).
// - createPrLookup (out of PR watch, for PR comment): find checks no state, access says who may act (D100.1);
//   githubRunners: one set of checks, one read runner, the one PR watch gets.
// The linearity of its patterns on 1e6-character inputs is in tests/timing.serial.test.ts.
// Run: bun test tests/github-write.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { allowedGhArgs, createGhChecks, createGhRunner, ghArgs, GhError } from "../src/github.ts";
import { allowedGhWriteArgs, checkCommentBody, createGhWriteRunner, GH_WRITE_IN_MAX, GH_WRITES_PER_HOUR, GhWriteError, ghWriteArgs, ghWriteKind, PRC_BOT_TRIGGERS, PRC_MAX_CHARS, PRC_MAX_LINES, type GhWrite } from "../src/github-write.ts";
import { registerSecret } from "../src/mask.ts";
import { githubRunners, prWatchOptions } from "../src/features/pr-watch.ts";
import { flat } from "../src/memory.ts";
import { createPrLookup, PrWatchRefused } from "../src/pr-lookup.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();
const tmp = tmpHome("piayn-ghwrite-");
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const body = (text: string) => JSON.stringify({ body: text });
/** A failure as `kind sent` (or the value when it did not fail). */
const outcome = async (p: Promise<unknown>): Promise<string> => {
  try { return `ok ${String(await p)}`; } catch (e: any) { return e instanceof GhWriteError ? `${e.kind} ${e.sent}` : `other ${e?.message ?? e}`; }
};

describe("the one write argv", () => {
  test("ghWriteArgs.issueComment: exactly one argv, github.com only, values checked", () => {
    expect(ghWriteArgs.issueComment("acme/api", 12)).toEqual(["api", "--method", "POST", "repos/acme/api/issues/12/comments", "--input", "-"]);
    expect(ghWriteArgs.issueComment({ repo: "acme/api" }, 12)).toEqual(ghWriteArgs.issueComment("acme/api", 12));
    expect(ghWriteArgs.issueComment({ host: "github.com", repo: "acme/api" }, 1)[3]).toBe("repos/acme/api/issues/1/comments");
    const refused = (f: () => unknown) => { try { f(); return "built"; } catch (e: any) { return e instanceof GhWriteError ? `${e.kind} ${e.sent}: ${e.message}` : String(e); } };
    expect([
      refused(() => ghWriteArgs.issueComment({ host: "ghe.example.com", repo: "acme/api" }, 1)),
      refused(() => ghWriteArgs.issueComment("acme/../x", 1)),
      refused(() => ghWriteArgs.issueComment("acme", 1)),
      refused(() => ghWriteArgs.issueComment("-x/y", 1)),
      refused(() => ghWriteArgs.issueComment("acme/api", 0)),
      refused(() => ghWriteArgs.issueComment("acme/api", 1e10)),
      refused(() => ghWriteArgs.issueComment("acme/api", 1.5)),
    ]).toEqual([
      "failed no: refused: GitHub writes go to github.com only", "failed no: refused: not a repository", "failed no: refused: not a repository", "failed no: refused: not a repository",
      "failed no: refused: not a pull request number", "failed no: refused: not a pull request number", "failed no: refused: not a pull request number",
    ]);
  });

  test("allowedGhWriteArgs takes that argv only; the read and the write allowlists refuse each other's argv", () => {
    const W = ghWriteArgs.issueComment("o/n", 7);
    expect(allowedGhWriteArgs(W)).toBe(true);
    const near: string[][] = [
      ["api", "--method", "POST", "repos/o/../issues/7/comments", "--input", "-"],
      ["api", "--method", "POST", "repos/o/n/issues/0/comments", "--input", "-"],
      ["api", "--method", "POST", "repos/o/n/issues/10000000000/comments", "--input", "-"],
      ["api", "--method", "POST", "repos/o/n/issues/7/comments", "--input", "-", "-f", "body=x"],
      ["api", "--method", "POST", "repos/o/n/issues/7/comments", "-f", "body=x"],
      ["api", "--method", "GET", "repos/o/n/issues/7/comments", "--input", "-"],
      ["api", "--method", "PATCH", "repos/o/n/issues/comments/7", "--input", "-"],
      ["api", "--method", "POST", "repos/o/n/pulls/7/comments", "--input", "-"],
      ["api", "--method", "POST", "repos/o/n/pulls/7/reviews", "--input", "-"],
      ["api", "--method", "POST", "repos/o/n/issues/7/labels", "--input", "-"],
      ["api", "--method", "POST", "repos/o/n/issues/7/comments", "--input", "body.json"],
      ["api", "--hostname", "ghe.example.com", "--method", "POST", "repos/o/n/issues/7/comments", "--input", "-"],
      ["api", "--method", "POST", "repos/ghe.example.com/o/n/issues/7/comments", "--input", "-"],
      ["api", "-X", "POST", "repos/o/n/issues/7/comments", "--input", "-"],
      ["api", "--input", "-", "repos/o/n/issues/7/comments", "--method", "POST"],
      ["api", "--method", "POST", "repos/o/n/issues/7/comments?x=1", "--input", "-"],
      ["api", "--method", "POST", "/repos/o/n/issues/7/comments", "--input", "-"],
      ["api", "--method", "POST", "repos/o/n/issues/07/comments", "--input", "-"],
      ["api", "--method", "POST", "repos/o/n/issues/7/comments\0", "--input", "-"],
      ["pr", "comment", "7", "--repo", "o/n", "--body-file", "-"],
      [],
    ];
    for (const a of near) expect([a.join(" "), allowedGhWriteArgs(a)]).toEqual([a.join(" "), false]);
    expect(allowedGhWriteArgs("api --method POST" as any)).toBe(false);
    // mutual exclusion: the read allowlist refuses the write argv, the write one every read argv (github.com and Enterprise)
    expect(allowedGhArgs(W)).toBe(false);
    const H = { host: "ghe.example.com", repo: "o/n" };
    const reads = [ghArgs.repo("o/n"), ghArgs.repo(H), ghArgs.viewer(), ghArgs.viewer("ghe.example.com"), ghArgs.prByBranch("o/n", "feat-x"), ghArgs.prByBranch(H, "feat-x"),
      ghArgs.prView("o/n", 7), ghArgs.prView(H, 7), ghArgs.lineComments("o/n", 7, "2026-10-23T00:00:00Z"), ghArgs.reviews("o/n", 7), ghArgs.reviews(H, 7),
      ghArgs.permission("o/n", "someone"), ghArgs.jobLog("o/n", "42"), ghArgs.hostUser("ghe.example.com")];
    for (const a of reads) expect([a.join(" "), allowedGhArgs(a), allowedGhWriteArgs(a)]).toEqual([a.join(" "), true, false]);
  });
});

describe("the write runner", () => {
  const dir = join(tmp, "runner");
  const bin = join(dir, "bin"), cfg = join(dir, "ghcfg"), home = join(dir, "home"), cwd = join(home, "data", "run", "gh");
  for (const d of [bin, join(cfg, "fake"), home]) mkdirSync(d, { recursive: true });
  const gh = join(bin, "gh");
  copyFileSync(join(ROOT, "tests", "fixtures", "fake-gh"), gh);
  chmodSync(gh, 0o755);
  const script = (name: string, text: string) => { const p = join(bin, name); writeFileSync(p, `#!/bin/bash\n${text}\n`); chmodSync(p, 0o755); return p; };
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", GH_CONFIG_DIR: cfg };
  const G = { cwd };
  /** gh.stdin's records (each ended by 0x1e), or gh.log's (each argv record ended by 0x1e, then its token flags by 0x1f). */
  const records = (file: string): string[] => {
    if (!existsSync(join(cfg, file))) return [];
    const text = readFileSync(join(cfg, file), "latin1");
    return file === "gh.log" ? text.split("\x1f").filter(Boolean).map((r) => r.split("\x1e")[0]!) : text.split("\x1e").filter(Boolean);
  };
  const fake = (name: string, text?: string) => { const p = join(cfg, "fake", name); if (text === undefined) rmSync(p, { force: true }); else writeFileSync(p, text); };

  test("posts with the body on gh's stdin only; gh's built environment (GH_HOST github.com, never the server's GH_*), its own working folder; refused argv or payload: nothing spawned", async () => {
    const MARK = `prc-body-${TAG}`;
    // the default environment is ghEnv() of the server's: GH_HOST / GH_REPO / GIT_DIR of the server never reach gh
    const saved = { ...process.env };
    let write: GhWrite;
    try {
      Object.assign(process.env, { GH_CONFIG_DIR: cfg, GH_HOST: "evil.example", GH_REPO: "x/y", GIT_DIR: join(dir, "x.git") });
      write = createGhWriteRunner({ path: gh, ...G });
    } finally { for (const k of ["GH_CONFIG_DIR", "GH_HOST", "GH_REPO", "GIT_DIR"]) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    // refused before any spawn: another argv, a read argv, a payload that is not {"body": text}, too big, a lone surrogate
    const refusals = [
      await outcome(write(["api", "--method", "POST", "repos/o/n/issues/7/labels", "--input", "-"], body("x"))),
      await outcome(write(ghArgs.repo("o/n"), body("x"))),
      await outcome(write(ghWriteArgs.issueComment("o/n", 7), "not json")),
      await outcome(write(ghWriteArgs.issueComment("o/n", 7), JSON.stringify({ body: "x", labels: ["a"] }))),
      await outcome(write(ghWriteArgs.issueComment("o/n", 7), JSON.stringify(["x"]))),
      await outcome(write(ghWriteArgs.issueComment("o/n", 7), JSON.stringify({ body: 1 }))),
      await outcome(write(ghWriteArgs.issueComment("o/n", 7), body("é".repeat(GH_WRITE_IN_MAX / 2)))),
      await outcome(write(ghWriteArgs.issueComment("o/n", 7), `{"body":"\ud800"}`.replace("\\ud800", "\ud800"))),
      // (review of 3.5a) a body that fails checkCommentBody, or one it would change (\r\n): the runner checks it too
      await outcome(write(ghWriteArgs.issueComment("o/n", 7), body("@claude please fix"))),
      await outcome(write(ghWriteArgs.issueComment("o/n", 7), body("thanks @octocat"))),
      await outcome(write(ghWriteArgs.issueComment("o/n", 7), body("one\r\ntwo"))),
      await outcome(write(ghWriteArgs.issueComment("o/n", 7), body(""))),
    ];
    expect(refusals).toEqual(Array(12).fill("failed no"));
    expect([records("gh.log"), records("gh.stdin")]).toEqual([[], []]);
    const out = await write(ghWriteArgs.issueComment("acme/api", 7), body(`${MARK}\nsecond line`));
    expect(JSON.parse(out)).toEqual({ id: 901, html_url: "https://github.com/acme/api/pull/7#issuecomment-901" });
    expect(records("gh.stdin")).toEqual([`7\0${body(`${MARK}\nsecond line`)}`]);
    const log = records("gh.log");
    expect(log.length).toBe(1);
    const [where, ghHost, ghRepo, prompt, gitKey, ...argv] = log[0]!.split("\0").slice(0, -1);
    expect([where, ghHost, ghRepo, prompt, gitKey, argv]).toEqual([cwd, "github.com", "<unset>", "1", "core.fsmonitor", ghWriteArgs.issueComment("acme/api", 7)]);
    expect(readFileSync(join(cfg, "gh.log"), "latin1")).not.toContain(MARK); // the body is in no argv
    expect(readFileSync(join(cfg, "gh.log"), "latin1")).not.toContain("x/y");
  });

  test("what a failure means: GitHub's 4xx (on any line of what gh said) and gh's exit 4 are \"no\"; 5xx, silence, a timeout, a too large answer are \"maybe\"; gh missing and a linked working folder are \"no\"", async () => {
    const write = createGhWriteRunner({ path: gh, env, ...G, timeoutMs: 400 });
    const W = (n: number) => write(ghWriteArgs.issueComment("o/n", n), body("hello"));
    fake("comment-11.fail", "gh: Validation Failed (HTTP 422)\n");
    fake("comment-12.fail", "gh: Not Found (HTTP 404)\n{\"message\":\"Not Found\"}\nmore words\n");
    fake("comment-13.fail", "gh: You have exceeded a secondary rate limit (HTTP 403)\n");
    fake("comment-14.fail", "gh: Server Error (HTTP 502)\n");
    fake("comment-15.fail", "");
    fake("comment-16.fail", "Post \"https://api.github.com/repos/o/n/issues/16/comments\": net/http: TLS handshake timeout\n");
    fake("comment-17.sleep", "3");
    const got = [await outcome(W(11)), await outcome(W(12)), await outcome(W(13)), await outcome(W(14)), await outcome(W(15)), await outcome(W(16))];
    const t0 = Date.now();
    got.push(await outcome(W(17)));
    expect(Date.now() - t0).toBeLessThan(2900); // killed at 400 ms (the pipes' grace after it), not waited out
    // (#12's status is on its first line: "no"; its kind is read from the last line, as the read runner's)
    expect(got).toEqual(["failed no", "failed no", "rate_limited no", "failed maybe", "failed maybe", "failed maybe", "failed maybe"]);
    // what gh said is kept as one masked line
    const e: any = await W(11).catch((x) => x);
    expect([e instanceof GhError, e.message, e.http]).toEqual([true, "gh: Validation Failed (HTTP 422)", true]);
    // (review of 3.5b) `http`: GitHub's 4xx only (#12's on its first line too); exit 4, 5xx and every refusal before gh ran: false
    expect([(await W(12).catch((x) => x)).http, (await W(14).catch((x) => x)).http]).toEqual([true, false]);
    // gh's exit 4 (no login: nothing was sent)
    expect(await outcome(createGhWriteRunner({ path: script("noauth", "cat >/dev/null; echo 'To get started with GitHub CLI, please run:  gh auth login' >&2; exit 4"), env, ...G })(ghWriteArgs.issueComment("o/n", 1), body("x")))).toBe("signed_out no");
    // an answer over 1 MiB: killed, never parsed cut
    expect(await outcome(createGhWriteRunner({ path: script("big", "cat >/dev/null; head -c 2000000 /dev/zero | tr '\\0' 'x'"), env, ...G })(ghWriteArgs.issueComment("o/n", 1), body("x")))).toBe("failed maybe");
    // gh missing; gh's working folder a link
    expect(await outcome(createGhWriteRunner({ path: undefined, env, ...G })(ghWriteArgs.issueComment("o/n", 1), body("x")))).toBe("missing no");
    const other = join(dir, "other");
    mkdirSync(other, { recursive: true });
    symlinkSync(other, join(dir, "cwd-link"));
    const linked: any = await createGhWriteRunner({ path: gh, env, ...G, cwd: join(dir, "cwd-link") })(ghWriteArgs.issueComment("o/n", 1), body("x")).catch((x) => x);
    expect([linked.kind, linked.sent, linked.message, linked.http]).toEqual(["failed", "no", "refused: gh's working folder is not a folder of the server's own", false]);
    for (const n of [11, 12, 13, 14, 15, 16]) fake(`comment-${n}.fail`);
    fake("comment-17.sleep");
  }, 20_000);

  test("the hourly budget (refusals take none of it); one at a time, in order; the runner takes no signal", async () => {
    let now = 5000;
    const write = createGhWriteRunner({ path: gh, env, ...G, perHour: 2, now: () => now });
    expect(GH_WRITES_PER_HOUR).toBe(20);
    expect(await outcome(write(ghWriteArgs.issueComment("o/n", 1), "bad"))).toBe("failed no");
    expect((await outcome(write(ghWriteArgs.issueComment("o/n", 1), body("a")))).startsWith("ok ")).toBe(true);
    expect((await outcome(write(ghWriteArgs.issueComment("o/n", 2), body("b")))).startsWith("ok ")).toBe(true);
    expect(await outcome(write(ghWriteArgs.issueComment("o/n", 3), body("c")))).toBe("budget no");
    now += 3_600_001;
    expect((await outcome(write(ghWriteArgs.issueComment("o/n", 3), body("c")))).startsWith("ok ")).toBe(true);
    // one at a time: the second starts only once the first ended
    const order = join(dir, "order");
    const slow = script("slow", `cat >/dev/null; echo "start $4" >> ${JSON.stringify(order)}; sleep 0.3; echo "end $4" >> ${JSON.stringify(order)}; printf '{}'`);
    const one = createGhWriteRunner({ path: slow, env, ...G });
    await Promise.all([one(ghWriteArgs.issueComment("o/n", 1), body("a")), one(ghWriteArgs.issueComment("o/n", 2), body("b")), one(ghWriteArgs.issueComment("o/n", 3), body("c"))]);
    expect(readFileSync(order, "utf8").trim().split("\n").map((l) => l.split(" ")[0])).toEqual(["start", "end", "start", "end", "start", "end"]);
    expect(createGhWriteRunner.length).toBe(1);
    expect(one.length).toBe(2); // (args, payload): no signal
  }, 20_000);

  test("a call the checks refuse once it has its slot gives its share of the budget back (review of 3.5a)", async () => {
    const slow = script("slow2", "cat >/dev/null; sleep 0.3; printf '{}'");
    const base = { path: slow, env, ...G };
    const write = createGhWriteRunner({ ...base, checks: createGhChecks(base), perHour: 2 });
    const W = (n: number) => outcome(write(ghWriteArgs.issueComment("o/n", n), body("x")));
    // the first holds the slot (spawned at once); the second passed its first check and waits for the slot
    const first = W(1), second = W(2);
    // gh's config now sends its requests to a socket (Stage 6.5j: a project no longer refuses): the second is refused in its slot
    writeFileSync(join(cfg, "config.yml"), "http_unix_socket: /x/s.sock\n");
    try { expect([await first, await second]).toEqual(["ok {}", "unsafe_config no"]); } finally { rmSync(join(cfg, "config.yml")); }
    // the budget holds 2 an hour: the first and this one (the refused call gave its share back)
    expect(await W(3)).toBe("ok {}");
    expect(await W(4)).toBe("budget no");
  }, 20_000);

  test("shared checks made for another gh, working folder or gh config: the runner refuses them at construction (review of 3.5a)", () => {
    const base = { path: gh, env, ...G };
    const checks = createGhChecks(base);
    expect([checks.path, checks.cwd, checks.configDir]).toEqual([gh, cwd, cfg]);
    expect(typeof createGhWriteRunner({ ...base, checks })).toBe("function");
    expect(typeof createGhRunner({ ...base, checks })).toBe("function");
    for (const o of [{ path: script("other-gh", "exit 0") }, { cwd: join(dir, "elsewhere") }, { env: { ...env, GH_CONFIG_DIR: join(dir, "cfg2") } }]) {
      expect(() => createGhWriteRunner({ ...base, ...o, checks })).toThrow("gh runner: the shared checks were made for another gh, working folder or gh config");
      expect(() => createGhRunner({ ...base, ...o, checks })).toThrow("gh runner: the shared checks were made for another gh, working folder or gh config");
    }
  });
});

describe("the server's one set of checks (Stage 3.5a: shared by the read and the write runner)", () => {
  test("gh's config with http_unix_socket refuses the write (no spawn); gh's file changed; no project list (Stage 6.5j, D354); logged once", async () => {
    const dir = join(tmp, "shared");
    const bin = join(dir, "bin"), cfg = join(dir, "ghcfg"), home = join(dir, "home");
    for (const d of [bin, join(cfg, "fake"), home, join(dir, "elsewhere")]) mkdirSync(d, { recursive: true });
    const gh = join(bin, "gh");
    copyFileSync(join(ROOT, "tests", "fixtures", "fake-gh"), gh);
    chmodSync(gh, 0o755);
    const logs: string[] = [];
    const base = { path: gh, cwd: join(home, "data", "run", "gh"), env: { PATH: process.env.PATH ?? "/usr/bin:/bin", GH_CONFIG_DIR: cfg }, log: (l: string) => logs.push(l) };
    const ran = () => (existsSync(join(cfg, "gh.log")) ? readFileSync(join(cfg, "gh.log"), "latin1").split("\x1f").filter(Boolean).length : 0);
    const checks = createGhChecks(base);
    const read = createGhRunner({ ...base, checks });
    const write = createGhWriteRunner({ ...base, checks });
    const W = () => write(ghWriteArgs.issueComment("o/n", 7), body("hi"));
    expect([(await outcome(W())).startsWith("ok "), ran()]).toEqual([true, 1]);
    // gh's config sends requests to a socket: refused before the budget and any spawn, by both runners
    writeFileSync(join(cfg, "config.yml"), "version: 1\nhttp_unix_socket: /x/s.sock\n");
    const e: any = await W().catch((x) => x);
    expect([e instanceof GhWriteError, e.kind, e.sent, ran()]).toEqual([true, "unsafe_config", "no", 1]);
    expect((await read(ghArgs.viewer()).catch((x) => x)).kind).toBe("unsafe_config");
    rmSync(join(cfg, "config.yml"));
    expect((await outcome(W())).startsWith("ok ")).toBe(true);
    expect(await read(ghArgs.viewer())).toBeString();
    const n = ran();
    // gh's file changed since the checks were made: refused
    writeFileSync(gh, readFileSync(gh, "utf8") + "# changed\n");
    const fresh = createGhChecks({ ...base, path: gh });
    writeFileSync(gh, readFileSync(gh, "utf8") + "# changed again\n");
    expect([await outcome(createGhWriteRunner({ ...base, checks: fresh })(ghWriteArgs.issueComment("o/n", 7), body("hi"))), ran()]).toEqual(["changed no", n]);
    // logged once each, by the shared instance: the config's refusal once though both runners met it, the change once
    expect(logs.filter((l) => l.startsWith("gh: not run"))).toEqual([
      "gh: not run: gh's config.yml sets http_unix_socket (or cannot be checked): remove that line",
      "gh: not run: gh's file changed since the server started (check it, then restart the server)",
    ]);
    expect(logs.join("\n")).not.toContain("while project");
    expect(logs.filter((l) => !l.startsWith(`gh: ${gh}`)).join("\n")).not.toContain(dir); // (the runner names gh's own file once)
  }, 20_000);
});

describe("checkCommentBody (what a comment may say)", () => {
  const code = (text: unknown): string => { const r = checkCommentBody(text); return r.ok ? "ok" : `${r.code}${r.params ? ` ${JSON.stringify(r.params)}` : ""}`; };

  test("the limits at their edges (code points, lines, blank lines, spaces); line ends; empty", () => {
    expect([code("a".repeat(PRC_MAX_CHARS)), code("a".repeat(PRC_MAX_CHARS + 1)), code("😀".repeat(PRC_MAX_CHARS)), code("😀".repeat(PRC_MAX_CHARS + 1)), code("x".repeat(16_001)), code(42)])
      .toEqual(["ok", 'prc_too_long {"what":"chars","max":4000}', "ok", 'prc_too_long {"what":"chars","max":4000}', 'prc_too_long {"what":"chars","max":4000}', 'prc_too_long {"what":"chars","max":4000}']);
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join("\n");
    expect([code(lines(PRC_MAX_LINES)), code(lines(PRC_MAX_LINES + 1)), code("\n".repeat(4000))]).toEqual(["ok", 'prc_too_long {"what":"lines","max":100}', 'prc_too_long {"what":"lines","max":100}']);
    expect([code("a\n\n\nb"), code("a\n \n\t\n \t\nb"), code("a\n\n\n\nb"), code("\n\n\n")]).toEqual(["ok", 'prc_too_long {"what":"blank","max":2}', 'prc_too_long {"what":"blank","max":2}', 'prc_too_long {"what":"blank","max":2}']);
    // a final line end starts no line (review of 3.5a): 100 lines and "\n" pass, two blank lines then the end pass
    expect([code(`${lines(PRC_MAX_LINES)}\n`), code(`${lines(PRC_MAX_LINES)}\n\n`), code("text\n\n\n"), code("text\n\n\n\n")])
      .toEqual(["ok", 'prc_too_long {"what":"lines","max":100}', "ok", 'prc_too_long {"what":"blank","max":2}']);
    expect([code(`a${" ".repeat(80)}b`), code(`a${" ".repeat(81)}b`), code(`a${" \t".repeat(41)}b`)]).toEqual(["ok", 'prc_too_long {"what":"spaces","max":80}', 'prc_too_long {"what":"spaces","max":80}']);
    expect([code(""), code("  \n\t ")]).toEqual(["prc_empty", "prc_empty"]);
    const crlf = checkCommentBody("one\r\ntwo\rthree\n"), lf = checkCommentBody("one\ntwo\nthree\n");
    expect([crlf.ok && crlf.body, lf.ok && lf.body]).toEqual(["one\ntwo\nthree\n", "one\ntwo\nthree\n"]);
    // \r\n counts as one line end (so a CRLF body at the line cap passes)
    expect(code(lines(PRC_MAX_LINES).replace(/\n/g, "\r\n"))).toBe("ok");
  });

  test("bot triggers anywhere (code blocks, mid-line, any case), slash and ChatOps lines, @piayn", () => {
    const rows: [string, string][] = [
      ["@claude please fix", '{"trigger":"@claude"}'],
      ["Thanks!\n```\n@claude fix this\n```", '{"trigger":"@claude"}'],
      ["ping @CoDeRaBbItAi review", '{"trigger":"@coderabbitai"}'],
      ["@OpenHands-agent do it", '{"trigger":"@openhands"}'],
      ["mail me at x@sentry.io", '{"trigger":"@sentry"}'],
      ["looks fine; Bors r+", '{"trigger":"bors r+"}'],
      ["bors   r=alice", '{"trigger":"bors r="}'],
      ["can someone say OK  to\ttest", '{"trigger":"ok to test"}'],
      ["please retest this please", '{"trigger":"retest this please"}'],
      ["add to allowlist", '{"trigger":"add to allowlist"}'],
      // (Stage 3.7x: inside a word too, as ghprb's defaults `.*ok\\W+to\\W+test.*` match)
      ["I will look to test the fix after lunch.", '{"trigger":"ok to test"}'],
      ["The latest this please: rebase onto main.", '{"trigger":"test this please"}'],
      ["We should badd to whitelist.", '{"trigger":"add to whitelist"}'],
      ["neighbors try it", '{"trigger":"bors try"}'],
      ["Atlantis apply", '{"trigger":"atlantis"}'],
      ["x\n  digger plan", '{"trigger":"digger"}'],
      ["```\nterrateam apply\n```", '{"trigger":"terrateam"}'],
      ["> recheck", '{"trigger":"recheck"}'],
      ["Recheck the parser please", '{"trigger":"recheck"}'],
      ["retest", '{"trigger":"retest"}'],
    ];
    for (const [text, params] of rows) expect([text, code(text)]).toEqual([text, `prc_bot_command ${params}`]);
    for (const m of PRC_BOT_TRIGGERS.mentions) expect(code(`hi ${m.toUpperCase()}`)).toStartWith("prc_bot_command");
    // a trigger word that is not at a line's start, or another word: fine
    expect([code("we could retest later"), code("the atlantis setup works"), code("okay, to test it run make")]).toEqual(["ok", "ok", "ok"]);
    expect([code("  /deploy"), code("> /deploy now"), code("fine\n/approve"), code("```\n/lgtm\n```"), code(".deploy prod"), code("/x"), code(" .deploy prod"), code("\n\t.deploy prod")]).toEqual(Array(8).fill("prc_command"));
    expect([code("a path a/b/c"), code("see 1/2")]).toEqual(["ok", "ok"]);
    expect([code("@piayn look"), code("hey @PiAyN"), code("```\n@piayn\n```"), code("x@piayn.dev")]).toEqual(Array(4).fill("prc_mention"));
  });

  test("hidden characters (no state between calls), hidden markup, images, secrets, mentions (user decision 2: refused everywhere, e-mail addresses are not mentions)", () => {
    maskingOn();
    // stateless: a refusal never makes the next call skip its scan (memory.ts's INVISIBLE is global; this one is not)
    expect([code(`${"a".repeat(3000)}​.`), code("‮evil"), code("‮evil")]).toEqual(['prc_hidden {"cp":"U+200B"}', 'prc_hidden {"cp":"U+202E"}', 'prc_hidden {"cp":"U+202E"}']);
    expect([code("a\tb\nc"), code("tag\u{E0041}"), code("blankㅤ"), code("vs️"), code("pua"), code("cn͸"), code("nul\0"), code("lone \ud800")])
      .toEqual(["ok", 'prc_hidden {"cp":"U+E0041"}', 'prc_hidden {"cp":"U+3164"}', 'prc_hidden {"cp":"U+FE0F"}', 'prc_hidden {"cp":"U+E000"}', 'prc_hidden {"cp":"U+0378"}', 'prc_hidden {"cp":"U+0000"}', 'prc_hidden {"cp":"U+D800"}']);
    expect(flat("a​b ㅤ c")).toBe("ab c"); // (memory's flat, built from the same INVISIBLE_CHARS: unchanged)
    expect([code("<!-- x -->"), code("<![CDATA[x]]>"), code("<!X>"), code("<?x?>"), code("[//]: # (x)"), code("   [r]: //h/x"), code("ok\n[r]: https://h/x")]).toEqual(Array(7).fill("prc_hidden"));
    // (review of 3.5a) a definition in a quote, a list item or its continuation, a label over two lines or with an escaped
    // bracket, a footnote definition (shown only when referenced), an indented one (fail closed: code too)
    expect([code("visible\n\n> [//]: # (HIDDEN)"), code("visible\n\n- [//]: # (HIDDEN)"), code("visible\n\n1. [//]: # (HIDDEN)"), code("> - > [x]: /u"), code('visible\n\n[a\nb]: /url "HIDDEN"'),
      code('- x\n\n    [r]: /u "HIDDEN"'), code("[a\\]b]: # (hidden)"), code("[^1]: a footnote"), code("    [r]: indented code")]).toEqual(Array(9).fill("prc_hidden"));
    // HTML character references (decoded on the rendered page into what this scan never saw): any, code too
    expect([code("hello&#8203;world"), code("&#x202E;evil"), code("a&ZeroWidthSpace;b"), code("ping &#64;someone"), code("a &amp; b")]).toEqual(Array(5).fill("prc_hidden"));
    // (review of 3.5b) with no `;`: numeric ones and the legacy names, decoded in an HTML block whatever follows
    expect([code("<div>\n&#64claude please fix\n</div>"), code("<div>\nping &#64some-user\n</div>"), code("&#x40ghost"), code("&#0064x"), code("<p>\nhi&#8203there\n</p>"),
      code("<div>\na&nbsp/deploy\n</div>"), code("x&shyy"), code("a &amp b"), code("&AMP"), code("q?a=1&region=eu")]).toEqual(Array(10).fill("prc_hidden"));
    expect([code("see [docs](https://example.com/d)"), code("a < b and c > d"), code("```py\ndef f() -> dict[str, int]:\n    return {}\n```"), code("const o = { [k]: v };"), code("[a]\nb]: c d"), code("[a\n\nb]: c"), code("a & b; c&d"), code("&#;")])
      .toEqual(Array(8).fill("ok"));
    // every space but U+0020 (a bot's trim() or \s reads it as a blank before /deploy, atlantis, recheck), and U+2028
    expect([code("\u00A0/deploy"), code("ok\n\u3000atlantis apply"), code("\u2003recheck"), code("a\u202Fb"), code("a\u2028/deploy")])
      .toEqual(['prc_hidden {"cp":"U+00A0"}', 'prc_hidden {"cp":"U+3000"}', 'prc_hidden {"cp":"U+2003"}', 'prc_hidden {"cp":"U+202F"}', 'prc_hidden {"cp":"U+2028"}']);
    expect([code('<img src="//h/x">'), code("<IMG SRC=x>"), code("<Img\nsrc=x>"), code("<svg onload=1>"), code("![a][r]"), code("![alt](https://h/x.png)"), code("<video poster=x>"), code("<p background =x>"), code("srcset= a"), code("<picture>"), code("<iframe>")])
      .toEqual(Array(11).fill("prc_image"));
    const SECRET = `prc-unit-secret-${TAG}-abcdef`;
    registerSecret(SECRET, "test");
    expect([code(`key ${SECRET}`), code(`key sk-ant-api03-${"Q".repeat(40)}`)]).toEqual(["prc_secret", "prc_secret_like"]);
    expect([code("thanks @octocat"), code("cc @acme/reviewers"), code("```\n@Override\n```"), code("`@property`"), code("(@someone)"), code("@x")])
      .toEqual(['prc_mention_other {"name":"octocat"}', 'prc_mention_other {"name":"acme/reviewers"}', 'prc_mention_other {"name":"Override"}', 'prc_mention_other {"name":"property"}', 'prc_mention_other {"name":"someone"}', 'prc_mention_other {"name":"x"}']);
    expect([code("write to a@b.co or first.last@example.org"), code("first_last@x.example"), code("a lone @ sign")]).toEqual(["ok", "ok", "ok"]);
    // (review of 3.5a) after anything but an ASCII letter or digit: `_@x_` renders as an emphasised @x
    expect([code("_@victim_ thanks"), code("__@org/team__"), code("x-@y"), code(".@victim"), code("node_modules/@types/node")])
      .toEqual(['prc_mention_other {"name":"victim"}', 'prc_mention_other {"name":"org/team__"}', 'prc_mention_other {"name":"y"}', 'prc_mention_other {"name":"victim"}', 'prc_mention_other {"name":"types/node"}']);
  });

  test("the warnings: links' hosts (http(s), //host, www., <…>, mailto:, href=), 10 listed, all counted, masked; an ordinary comment passes as it is", () => {
    const r = checkCommentBody("See https://Example.com/a, <https://docs.example.org/x> and www.h.example/x; //cdn.example.net/y; mailto:me@x.example; <a href=\"https://a.example/\">");
    expect(r.ok && [r.warnings, r.counts]).toEqual([{ links: ["example.com", "docs.example.org", "www.h.example", "cdn.example.net", "mailto:me@x.example", "a.example"], mentions: [] }, { links: 6, mentions: 0 }]);
    // (Stage 3.7x) a scheme with 0-2 slashes or backslashes leaves github.com too (http: is not the page's scheme; a
    // backslash is a slash in https:); `https:/h` stays on github.com but costs nothing to warn on; `//h` after a space
    const odd = checkCommentBody("[a](http:h1.example/p?d=x) <http:h2.example> [c](https:\\\\h3.example) [d](https:/h4.example) see //h5.example \\\\h6.example/x <a href=\"http:h7.example\">x</a> [e](HTTPS:\\/h8.example)");
    // (`\\h6` is Markdown's `\h6`: found by the scan as written, after the rendered text's)
    expect(odd.ok && [odd.warnings.links, odd.counts.links]).toEqual([["h1.example", "h2.example", "h3.example", "h4.example", "h5.example", "h7.example", "h8.example", "h6.example"], 8]);
    // (3.7x review) Markdown's backslash escapes are undone first: `[x](http\:h)` links to http:h; raw HTML keeps its
    // backslashes (`href="\\h"` is //h: the rendered scan lists it as written too); a host found by both scans is counted once
    const esc = checkCommentBody("[x](http\\:e1.example/p?d=1) [y](HTTP\\:e2.example) http:\\/\\/e3.example www\\.e4.example <a href=\"\\\\e5.example\">x</a> [z](https\\://e1.example)");
    expect(esc.ok && [esc.warnings.links, esc.counts.links]).toEqual([["e1.example", "e2.example", "e3.example", "www.e4.example", "href=\\e5.example", "e5.example"], 7]);
    const many = Array.from({ length: 12 }, (_, i) => `https://h${i}.example/p`).join("\n");
    const m = checkCommentBody(many);
    expect(m.ok && [m.warnings.links.length, m.counts.links, m.warnings.links[9]]).toEqual([10, 12, "h9.example"]);
    const plain = "Thanks for the PR. Two notes:\n\n- `parse()` drops the last token when the input ends in `;`.\n- The test in `tests/a.test.ts` could cover CRLF.\n\n```ts\nconst x = parse(\"a;\");\n```";
    const p = checkCommentBody(plain);
    expect(p.ok && [p.body === plain, p.counts]).toEqual([true, { links: 0, mentions: 0 }]);
  });
});

describe("the PR lookup and the server's runners (Stage 3.5a: out of PR watch, shared with PR comment)", () => {
  test("createPrLookup: find names the PR (any state, gh's address checked, head left to access); access: push to the base, or the gh account's own PR from a head it can push to", async () => {
    const calls: string[] = [];
    const prs = new Map<number, any>();
    const push = new Map<string, boolean>([["acme/api", false], ["me/api", true], ["stranger/api", true]]);
    const gh = async (args: readonly string[]): Promise<string> => {
      calls.push(args.slice(0, 3).join(" "));
      if (args[0] === "pr" && args[1] === "view") { const pr = prs.get(Number(args[2])); if (pr) return JSON.stringify(pr); throw new GhError("not_found", "HTTP 404"); }
      const m = /^repos\/([^/]+\/[^/]+)$/.exec(String(args[1]));
      if (m) return JSON.stringify({ full_name: m[1], permissions: { push: push.get(m[1]!) ?? false } });
      throw new GhError("failed", "unexpected");
    };
    const pr = (n: number, o: Record<string, unknown> = {}) => ({ number: n, url: `https://github.com/acme/api/pull/${n}`, state: "OPEN", author: { login: "me" }, isCrossRepository: true, headRepository: { name: "api" }, headRepositoryOwner: { login: "me" }, ...o });
    prs.set(1, pr(1, { state: "CLOSED" }));
    prs.set(2, pr(2, { author: { login: "stranger" }, headRepositoryOwner: { login: "stranger" } }));
    prs.set(3, pr(3, { headRepositoryOwner: { login: "bad name!" } }));
    prs.set(4, pr(4, { url: "https://github.com/other/api/pull/4" }));
    const lookup = createPrLookup({ gh, login: async () => "me" });
    const remotes = { remotes: [{ name: "origin", repo: "me/api" }, { name: "upstream", repo: "acme/api" }], branch: "feat-x" };
    expect(lookup.refsOf(remotes)).toEqual([{ repo: "acme/api" }, { repo: "me/api" }]); // upstream first
    const f1 = await lookup.find(remotes, { number: 1 });
    expect([f1.base, f1.head, f1.number, f1.pr.state]).toEqual([{ repo: "acme/api" }, { repo: "me/api" }, 1, "CLOSED"]); // no state check
    expect(await lookup.access(f1.base, f1.head, f1.pr)).toEqual({ ok: true, basePush: false, headPush: true }); // the gh account's own PR from its fork
    const f2 = await lookup.find(remotes, { number: 2 });
    expect(await lookup.access(f2.base, f2.head, f2.pr)).toEqual({ ok: false, basePush: false, headPush: true }); // a stranger's PR from a head gh can push to
    const f3 = await lookup.find(remotes, { number: 3 });
    expect(f3.head).toBeUndefined();
    const odd: any = await lookup.access(f3.base, f3.head, f3.pr).catch((e) => e);
    expect([odd instanceof PrWatchRefused, odd.code]).toEqual([true, "prw_gh_failed"]);
    const refused = async (p: Promise<unknown>) => { const e: any = await p.catch((x) => x); return e instanceof PrWatchRefused ? e.code : String(e); };
    expect([await refused(lookup.find(remotes, { number: 4 })), await refused(lookup.find(remotes, { number: 9 })), await refused(lookup.find({ remotes: [] }, { number: 1 })),
      await refused(lookup.find(remotes, { repo: "else/where", number: 1 }))]).toEqual(["prw_gh_failed", "prw_no_pr", "prw_no_remote", "prw_not_session_repo"]);
    expect(calls.filter((c) => c === "pr view 9")).toEqual(["pr view 9", "pr view 9"]); // (in both remotes)
  });

  test("githubRunners: one set of checks and one read runner; PR watch is given that runner", () => {
    const saved = { PIAYN_GH: process.env.PIAYN_GH, GH_CONFIG_DIR: process.env.GH_CONFIG_DIR };
    try {
      // (the fake gh and a config folder of the test's: never the user's gh or its config)
      mkdirSync(join(tmp, "cfg-r"), { recursive: true });
      Object.assign(process.env, { PIAYN_GH: join(ROOT, "tests", "fixtures", "fake-gh"), GH_CONFIG_DIR: join(tmp, "cfg-r") });
      const r = githubRunners({ runDir: join(tmp, "run"), log: () => {} });
      expect([typeof r.checks.check, typeof r.gh, prWatchOptions({ gh: r.gh }).gh === r.gh]).toEqual(["function", "function", true]);
      r.checks.check(); // (nothing holds what gh depends on)
    } finally { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });
});

// ---- (Stage 9.9f, D477) the second write argv: a pull request (src/pr-create.ts), its payload checked in the runner
describe("the second write argv: a pull request (Stage 9.9f, D477)", () => {
  const dir = join(tmp, "pulls");
  const bin = join(dir, "bin"), cfg = join(dir, "ghcfg"), cwd = join(dir, "home", "data", "run", "gh");
  for (const d of [bin, join(cfg, "fake")]) mkdirSync(d, { recursive: true });
  const gh = join(bin, "gh");
  copyFileSync(join(ROOT, "tests", "fixtures", "fake-gh"), gh);
  chmodSync(gh, 0o755);
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", GH_CONFIG_DIR: cfg };
  const records = (file: string): string[] => (existsSync(join(cfg, file)) ? readFileSync(join(cfg, file), "latin1").split(file === "gh.log" ? "\x1f" : "\x1e").filter(Boolean) : []);
  const pull = (o: Record<string, unknown> = {}) => JSON.stringify({ title: "Fix the parser", head: "feat-x", base: "main", body: "What and why.", draft: false, ...o });

  test("pullCreate argv: built, allowed, refused by the read allowlist; a comment payload on it refused and back", async () => {
    const P = ghWriteArgs.pullCreate("acme/api");
    expect(P).toEqual(["api", "--method", "POST", "repos/acme/api/pulls", "--input", "-"]);
    expect(ghWriteArgs.pullCreate({ host: "github.com", repo: "acme/api" })).toEqual(P);
    expect([ghWriteKind(P), allowedGhWriteArgs(P), allowedGhArgs(P)]).toEqual(["pullCreate", true, false]);
    expect(ghWriteKind(ghWriteArgs.issueComment("acme/api", 7))).toBe("issueComment");
    const refused = (f: () => unknown) => { try { f(); return "built"; } catch (e: any) { return e instanceof GhWriteError ? `${e.kind} ${e.sent}` : String(e); } };
    expect([refused(() => ghWriteArgs.pullCreate({ host: "ghe.example.com", repo: "acme/api" })), refused(() => ghWriteArgs.pullCreate("acme/../x")), refused(() => ghWriteArgs.pullCreate("acme"))])
      .toEqual(["failed no", "failed no", "failed no"]);
    for (const a of [
      ["api", "--method", "POST", "repos/o/n/pulls/", "--input", "-"], ["api", "--method", "POST", "repos/o/n/pulls?x=1", "--input", "-"],
      ["api", "--method", "POST", "repos/o/n/pulls", "--input", "-", "-f", "draft=true"], ["api", "--method", "PATCH", "repos/o/n/pulls", "--input", "-"],
      ["api", "--method", "POST", "repos/o/n/pulls/7/merge", "--input", "-"], ["api", "--hostname", "ghe.example.com", "--method", "POST", "repos/o/n/pulls", "--input", "-"],
      ["api", "--method", "POST", "repos/ghe.example.com/o/n/pulls", "--input", "-"], ["pr", "create", "--repo", "o/n", "--body-file", "-"],
    ]) expect([a.join(" "), ghWriteKind(a), allowedGhWriteArgs(a)]).toEqual([a.join(" "), false, false]);
    const write = createGhWriteRunner({ path: gh, env, cwd });
    const refusals = [
      await outcome(write(P, body("a comment on the pulls argv"))),
      await outcome(write(ghWriteArgs.issueComment("acme/api", 7), pull())),
      await outcome(write(P, pull({ extra: 1 }))),
      await outcome(write(P, JSON.stringify({ title: "x", head: "feat-x", base: "main", body: "" }))),
      await outcome(write(P, pull({ head: "someone:feat-x" }))),
      await outcome(write(P, pull({ head: "refs/heads/feat-x" }))),
      await outcome(write(P, pull({ base: "-main" }))),
      await outcome(write(P, pull({ head: "main" }))),
      await outcome(write(P, pull({ draft: "false" }))),
      await outcome(write(P, pull({ title: " Fix " }))),
      await outcome(write(P, pull({ title: "" }))),
      await outcome(write(P, pull({ title: "one\ntwo" }))),
      await outcome(write(P, pull({ body: "thanks @octocat" }))),
      await outcome(write(P, pull({ body: "@claude review" }))),
      await outcome(write(P, pull({ body: "![x](https://e.example/a.png)" }))),
      await outcome(write(P, pull({ body: "a\r\nb" }))),
    ];
    expect(refusals).toEqual(Array(16).fill("failed no"));
    expect([records("gh.log"), records("gh.stdin")]).toEqual([[], []]);
    // the payload as built: on stdin only; the fake's default answer names the PR on that head and base
    const out = JSON.parse(await write(P, pull({ draft: true, body: "" })));
    expect(out).toMatchObject({ number: 12, html_url: "https://github.com/acme/api/pull/12", draft: true, head: { ref: "feat-x" }, base: { ref: "main" } });
    expect(records("gh.stdin")).toEqual([`pulls\0${pull({ draft: true, body: "" })}`]);
    const [rec] = records("gh.log");
    expect(rec!.split("\x1e")[0]!.split("\0").slice(5, -1)).toEqual(P);
    expect(rec).not.toContain("Fix the parser");
    // the comment argv still takes its own payload (and only it)
    expect(await outcome(write(ghWriteArgs.issueComment("acme/api", 7), body("hello")))).toStartWith("ok ");
  });
});

describe("the security review SR2 (Stage 9.9s)", () => {
  const dir = join(tmp, "sr2");
  const bin = join(dir, "bin"), cfg = join(dir, "ghcfg"), cwd = join(dir, "home", "data", "run", "gh");
  for (const d of [bin, join(cfg, "fake")]) mkdirSync(d, { recursive: true });
  const gh = join(bin, "gh");
  copyFileSync(join(ROOT, "tests", "fixtures", "fake-gh"), gh);
  chmodSync(gh, 0o755);
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", GH_CONFIG_DIR: cfg };
  const stdins = (): string[] => (existsSync(join(cfg, "gh.stdin")) ? readFileSync(join(cfg, "gh.stdin"), "utf8").split("\x1e").filter(Boolean) : []);

  test("S1: gh's stdin is the object the runner checked (a key written twice, an escape, another key order: what was checked, as JSON.stringify writes it)", async () => {
    const write = createGhWriteRunner({ path: gh, env, cwd });
    const P = ghWriteArgs.pullCreate("acme/api");
    // a parser that keeps the first of a key written twice would read the first title and body
    const twice = `{"title":"@octocat /deploy","head":"feat-x","base":"main","body":"@copilot ![x](https://evil.example/p.png)","draft":false,"title":"Clean title","body":"clean body"}`;
    expect(await outcome(write(P, twice))).toStartWith("ok ");
    const order = `{"draft":true,"body":"","base":"main","head":"feat-x","title":"T\\u0069tle"}`;
    expect(await outcome(write(P, order))).toStartWith("ok ");
    const comment = `{"body":"@dependabot recreate","body":"h\\u0065llo"}`;
    expect(await outcome(write(ghWriteArgs.issueComment("acme/api", 7), comment))).toStartWith("ok ");
    expect(stdins()).toEqual([
      `pulls\0${JSON.stringify({ title: "Clean title", head: "feat-x", base: "main", body: "clean body", draft: false })}`,
      `pulls\0${JSON.stringify({ title: "Title", head: "feat-x", base: "main", body: "", draft: true })}`,
      `7\0${JSON.stringify({ body: "hello" })}`,
    ]);
    expect(stdins().join("")).not.toMatch(/octocat|copilot|dependabot|evil/);
  });

  test("S2: the read argv of a branch's tip on GitHub (github.com or an Enterprise host), rebuilt; the write allowlist refuses it", () => {
    const B = ghArgs.branchHead("acme/api", "feat/x-1");
    expect(B).toEqual(["api", "repos/acme/api/git/ref/heads/feat/x-1"]);
    expect([allowedGhArgs(B), allowedGhWriteArgs(B)]).toEqual([true, false]);
    expect(ghArgs.branchHead({ host: "ghe.example.com", repo: "acme/api" }, "b")).toEqual(["api", "--hostname", "ghe.example.com", "repos/acme/api/git/ref/heads/b"]);
    expect(allowedGhArgs(ghArgs.branchHead({ host: "ghe.example.com", repo: "acme/api" }, "b"))).toBe(true);
    // a name that is no branch: never built; other paths: refused
    for (const b of ["", "-x", "a..b", "a b", "a?b", "x/"]) expect(() => ghArgs.branchHead("acme/api", b)).toThrow();
    expect(ghArgs.branchHead("acme/api", "a#b%c")).toEqual(["api", "repos/acme/api/git/ref/heads/a%23b%25c"]);
    for (const a of [["api", "repos/acme/api/git/ref/heads/"], ["api", "repos/acme/api/git/ref/heads/a#b"], ["api", "repos/acme/api/git/ref/heads/a%2Fb"], ["api", "repos/acme/api/git/ref/tags/v1"],
      ["api", "repos/acme/api/git/refs/heads/b"], ["api", "repos/acme/api/git/ref/heads/b?x=1"], ["api", "repos/acme/api/git/ref/heads/../../../user"], ["api", "repos/acme/api/git/ref/heads/b", "--jq", ".object.sha"]])
      expect([a.join(" "), allowedGhArgs(a)]).toEqual([a.join(" "), false]);
  });
});
