// related: whole-tree tests/ src/ bin/ public/
// The shared test helpers (Stage 3.0a, tests/helpers/): cleanEnv, tmpHome, the source readers (the same bytes
// src/static.ts serves), freePort, and startServer's port retry (a picked port taken before the
// server binds is replaced; a fixed port or PIAYN_TEST_PORT never is); testRunner (testSandbox until 6.6t) and the fake DOM (Stage 3.0b);
// spawnServe's port retry and the parallel run's setup (Stage 3.0c: package.json "test", tests/timings.json, no test
// file picking its own server port); loadLib and the fragment-aware readers (Stage 3.0h; Stage 12.1a: the lint that no test
// file reads public/lib.js / app.js / app.css by path went with the files, gone since 8.8m–8.8o); missingFrom (Stage 3.0k: the
// ordered-subsequence check for append-only lists); the HTTP client, waitReply / runTools and piaynCli (Stage 3.0q); the
// browser e2e step modules tests/e2e.d/*.ts and their loader (Stage 3.3b: their shape is checked here, without Chrome,
// and the scans below read them too); withLocale (Stage 3.3k: the one way a test switches the shared i18n locale, so a
// serial `bun test` gets every file's locale back); sseState (Stage 3.5u: an open /events stream and its waits);
// Page.key's typed text (Stage 3.5x); launchBrowser's navigation-rate-limit flag (Stage 3.6c:
// with Page.key, the two tests here that use Chrome, sharing one launch, skipped without it; Stage 3.7r: a TMPDIR too long
// for Chrome's singleton socket, its own launch); NO_MCP (Stage 3.7a: every
// test server's MCP runtimes do not exist, remote MCP loopback only, no registry; what a test may give instead);
// NO_SSH (Stage 3.9a: every test server's ssh and sftp do not exist, no agent socket; only tests/helpers/ssh.ts sshEnv
// gives a server an ssh, and PIAYN_SSH_SELF stays out of the CLI and the UI); poll / steady, stateOf / pollState /
// newSession / send and waitLog (Stage 5.4i: the one wait loop and the session helpers; no test file keeps a copy);
// sseEvents, hostGitFor, client's del and MemStorage (Stage 5.4k: likewise for SSE readers, git, clients, storage);
// missingKeys (Stage 5.4m: a feature's keys there; the languages' parity is one whole-dictionary test); a test server's
// HOME and login session (Stage 6.3a–6.3b: hostHomeEnv, NO_SESSION, serverEnv) and testHostRunner (Stage 6.3d; testHostSandbox until 6.6t).
// Run:
//   bun test tests/helpers.test.ts
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { LINUX_PATH } from "../src/platform/path-env.ts";
import { I18N_LOCALES, loadStatic, minifyScript, STATIC_ASSETS } from "../src/static.ts";
import { cssFiles } from "../src/web-build.ts";
import { ACCOUNT_DIR_VARS, cleanEnv, ROOT, SESSION_VARS, TAG, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";
import { freePort, hostHomeOf, NO_ACCOUNT_DIRS, NO_ENDPOINTS, NO_LSP, NO_MCP, NO_PI_DIR, NO_PRICES, NO_PUSH, NO_SESSION, NO_SKILLS, NO_SSH, NO_UPDATE, NO_WEB, piaynCli, serverEnv, spawnServe, startServer, TEST_PATH, TEST_PROJECT, TEST_WEB_CACHE, waitLog, type Srv } from "./helpers/server.ts";
import { client, newSession, pollState, send, sseEvents, sseState, stateOf, waitReply } from "./helpers/http.ts";
import { hostGitFor } from "./helpers/git.ts";
import { poll, steady, tail } from "./helpers/poll.ts";
import { cssSource, libSource, loadLib, missingFrom, missingKeys, publicSource, withLocale } from "./helpers/source.ts";
import { cssRules, normSel, pageDoc, parseCss } from "./helpers/sheet.ts";
import { HOST_RUNNER_PROJECT, testHostRunner, testRunner } from "./helpers/runner.ts";
import { webLibFiles } from "./helpers/web-lib.ts";
import { FakeEl, fakeDoc, MemStorage, ser } from "./helpers/fakedom.ts";
import { CLOSE_MS, findChrome, holdRequests, launchBrowser, snapWrapped, type Browser, type Page } from "./helpers/browser.ts";
import { E2E_DIR, E2E_MODULE_NAME, E2E_RECOVER_MS, E2E_STEP_MS, e2eServerEnv, guardPage, lagSummary, leave, loadE2ESteps, pruneHistory, recoverAfterFailure, reportedErrors, runStep, serverActivity, serverErrors, takeErrors, viewport, type E2ECtx } from "./helpers/e2e.ts";
import { E2E_FEATURE, E2E_FEATURE_ENV, E2E_FILES, E2E_MAIN_WEIGHT, E2E_MAIN_WEIGHT_LINUX, E2E_WEIGHT_NEW, E2E_WEIGHTS, E2E_WEIGHTS_LINUX, e2eModuleName, e2eShare, e2eWeightTable, e2eWeights } from "./helpers/e2e-suite.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();

const tmp = tmpHome("piayn-helpers-");
/** (Stage 10.6g) Whether `pid` runs and is not a zombie, by ps (Linux and macOS; was /proc/<pid>/stat). */
const procAlive = (pid: number) => { const r = Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)]); const st = r.stdout.toString().trim(); return r.exitCode === 0 && st !== "" && !st.startsWith("Z"); };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });

/**
 * The test sources the scans below read, as paths under tests/: the top-level files ending in one of `ext` but this one, then
 * the browser e2e step modules tests/e2e.d/*.ts (Stage 3.3b: test code that is not a *.test.ts file).
 */
const testSources = (...ext: string[]) => [
  ...readdirSync(join(ROOT, "tests")).filter((f) => ext.some((x) => f.endsWith(x)) && f !== "helpers.test.ts"),
  ...readdirSync(E2E_DIR).filter((f) => f.endsWith(".ts")).map((f) => `e2e.d/${f}`),
];
/** testSources(".ts") and tests/helpers/*.ts (`helpers/<name>`). */
const withHelpers = () => [...testSources(".ts"), ...readdirSync(join(ROOT, "tests", "helpers")).filter((f) => f.endsWith(".ts")).map((f) => `helpers/${f}`)];
/** (Stage 12.1a) A file's text under tests/, read once for all the scans of this file (each read the tree again). */
const texts = new Map<string, string>();
const testText = (f: string) => { let s = texts.get(f); if (s === undefined) texts.set(f, (s = readFileSync(join(ROOT, "tests", f), "utf8"))); return s; };

/**
 * (Stage 12.1a) A stand-in for bin/piayn.ts serve, as startServer's / spawnServe's `bin`, for the tests of the helpers'
 * own work (a port picked again, a fixed one not, a test server's tracking and its parent-death signal), where a real
 * server's start (bun loading the app, ~0.4 CPU-s each) checked nothing more: it binds --host/--port (exit 4 and the
 * server's "already in use" when taken: tests/cli.test.ts pins the real server's), answers /api/version, prints
 * "piayn listening", and on SIGTERM exits after FAKE_SERVE_STOP_MS (a server writing its home as it stops) — with
 * FAKE_SERVE_HOLD set, only when GET /fake-exit asks (a stop held until the test lets it end, Stage 12.3j). Its command
 * line has `serve --home <home>` as a server's. Every start appends its port to FAKE_SERVE_LOG when set.
 */
const FAKE_SERVE = join(tmp, "fake-serve");
writeFileSync(`${FAKE_SERVE}.ts`, `import { appendFileSync } from "node:fs";
const a = process.argv, at = (k: string) => a[a.indexOf(k) + 1]!;
const host = at("--host"), port = Number(at("--port"));
if (process.env.FAKE_SERVE_LOG) appendFileSync(process.env.FAKE_SERVE_LOG, port + "\\n");
const answer = (path: string) => {
  if (path === "/fake-exit") { setTimeout(() => process.exit(0), 0); return new Response(""); }
  return new Response(path === "/api/version" ? "{}" : "", { status: path === "/api/version" ? 200 : 404 });
};
try { Bun.serve({ hostname: host, port, fetch: (r) => answer(new URL(r.url).pathname) }); }
catch { process.stderr.write("piayn: port " + port + " on " + host + " is already in use\\n"); process.exit(4); }
process.on("SIGTERM", () => { if (!process.env.FAKE_SERVE_HOLD) setTimeout(() => process.exit(0), Number(process.env.FAKE_SERVE_STOP_MS ?? 0)); });
console.log("piayn listening on http://" + host + ":" + port);
`);
writeFileSync(FAKE_SERVE, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(`${FAKE_SERVE}.ts`)} "$@"\n`, { mode: 0o755 });

describe("env", () => {
  test("cleanEnv: PIAYN_* and ambient credentials go; PIAYN_TEST_PORT and CLIPROXYAPI_* stay (Stage 6.6t: PIAYN_TEST_NET goes too)", () => {
    const set = { PIAYN_STUB: "1", PIAYN_HOME: "/x", PIAYN_PRICES_URL: "https://x.invalid/api.json", ANTHROPIC_API_KEY: "k", AWS_REGION: "r", GH_TOKEN: "t", PIAYN_TEST_NET: "1", CLIPROXYAPI_API_KEY: "c", PATHLIKE_VALUE: "v" };
    const before = { ...process.env };
    try {
      Object.assign(process.env, set);
      cleanEnv();
      expect(Object.keys(set).filter((k) => k in process.env).sort()).toEqual(["CLIPROXYAPI_API_KEY", "PATHLIKE_VALUE"]);
    } finally {
      for (const k of Object.keys(set)) delete process.env[k];
      for (const [k, v] of Object.entries(before)) if (k in set) process.env[k] = v;
    }
  });

  test("(Stage 6.3b) the login session's variables: cleanEnv drops them from the test process; every test server's environment (NO_SESSION) and piaynCli's unset them; a test may give its own; (Stage 10.6b) the account's XDG base folders the same (NO_ACCOUNT_DIRS)", () => {
    // the variables gh's keyring (D-Bus), systemctl --user (XDG_RUNTIME_DIR), an ssh agent and tmux are reached through
    expect(missingFrom([...SESSION_VARS], ["XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "SSH_AUTH_SOCK", "TMUX"])).toEqual([]);
    expect(NO_SESSION).toEqual(Object.fromEntries(SESSION_VARS.map((k) => [k, undefined])));
    expect(NO_ACCOUNT_DIRS).toEqual({ XDG_CONFIG_HOME: undefined, XDG_CACHE_HOME: undefined, XDG_DATA_HOME: undefined, XDG_STATE_HOME: undefined });
    const all = [...SESSION_VARS, ...ACCOUNT_DIR_VARS];
    const set = Object.fromEntries(all.map((k) => [k, `/session/${k}`]));
    const before = Object.fromEntries(all.map((k) => [k, process.env[k]]));
    try {
      Object.assign(process.env, set);
      const e = serverEnv(join(tmp, "session-env"));
      expect(all.filter((k) => k in e)).toEqual([]);
      expect(serverEnv(join(tmp, "session-env"), { XDG_RUNTIME_DIR: "/run/user/own" }).XDG_RUNTIME_DIR).toBe("/run/user/own");
      expect(serverEnv(join(tmp, "session-env"), { XDG_CONFIG_HOME: "/own/.config" }).XDG_CONFIG_HOME).toBe("/own/.config");
      const probe = join(tmp, "session-env-keys.ts");
      writeFileSync(probe, 'process.stderr.write(`env-keys: ${JSON.stringify(Object.keys(process.env))}\\n`);\n');
      const cli = piaynCli(["nope"], { BUN_OPTIONS: `--preload ${probe}` });
      const keys = JSON.parse(/^env-keys: (.*)$/m.exec(cli.out)?.[1] ?? "null") as string[];
      expect([cli.code, keys.includes("PATH"), all.filter((k) => keys.includes(k))]).toEqual([2, true, []]);
      cleanEnv();
      expect(all.filter((k) => k in process.env)).toEqual([]);
    } finally {
      for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });

  test("tmpHome: a realpath under the OS temp dir; TAG: digits, this process's pid then six random digits", () => {
    expect(existsSync(tmp)).toBe(true);
    expect(tmp.split("/").pop()!.startsWith("piayn-helpers-")).toBe(true);
    expect(TAG).toMatch(/^\d{7,13}$/);
    expect(TAG.slice(0, -6)).toBe(String(process.pid));
    expect(existsSync(join(ROOT, "bin", "piayn.ts"))).toBe(true);
  });

  // (Stage 5.8f) bun runs a file's or a describe's beforeAll / afterAll only when a test of it runs, and a test process
  // runs no "exit" handler: a folder made when tmpHome was called (at load) and removed by its afterAll stayed behind in
  // every scope a -t filter left out (`bun test tests/e2e -t '<module>:'` loads the four e2e files; the three without the
  // module each left an empty piayn-e2e-* folder, some 5,500 of them in /tmp). The run here has the repository's
  // bunfig.toml (its preload, tests/helpers/preload.ts), as every bun test started at the root.
  test("tmpHome (Stage 5.8f): a file or describe a -t filter leaves out leaves no folder; one that runs has its folder in its tests and removes it after them; a filtered run of the e2e files leaves none", () => {
    const fx = join(tmp, "tmphome-fx");
    mkdirSync(fx);
    writeFileSync(join(fx, "fx.test.ts"), [
      `import { describe, expect, test } from "bun:test";`,
      `import { existsSync } from "node:fs";`,
      `import { tmpHome } from ${JSON.stringify(join(ROOT, "tests", "helpers", "env.ts"))};`,
      `const top = tmpHome("piayn-fx-top-");`,
      `describe("kept", () => { const d = tmpHome("piayn-fx-kept-"); test("kept: its folders are there", () => { expect([existsSync(top), existsSync(d)]).toEqual([true, true]); }); });`,
      `describe("left out", () => { tmpHome("piayn-fx-out-"); test("left out: a test", () => {}); });`,
    ].join("\n"));
    // (its own temp folder: what a run leaves is seen there alone; a parallel worker's id is not passed on)
    const run = (name: string, cwd: string, ...files: string[]) => {
      const t = join(tmp, `tmphome-${name}`);
      mkdirSync(t);
      const env: Record<string, string | undefined> = { ...process.env, TMPDIR: t };
      delete env.BUN_TEST_WORKER_ID;
      const r = Bun.spawnSync([process.execPath, "test", ...files], { cwd, env, stdout: "pipe", stderr: "pipe" });
      return { name, code: r.exitCode, left: readdirSync(t).sort(), out: r.exitCode === 0 ? "" : tail(r.stderr.toString(), 800) };
    };
    const fxFile = join(fx, "fx.test.ts");
    expect(run("kept", ROOT, fxFile, "-t", "kept:")).toEqual({ name: "kept", code: 0, left: [], out: "" });
    expect(run("none", ROOT, fxFile, "-t", "no such test").left).toEqual([]);
    // (with tests/e2e.d/ssh.ts's folder, made when the modules load; without Chrome the e2e files skip and make none)
    expect(run("e2e", ROOT, "tests/e2e", "-t", "no such e2e step").left).toEqual([]);
    // no test file calls it in a hook (tests/render.test.ts did: its afterAll ran as soon as the beforeAll ended, and
    // the server's home was removed under it)
    expect(testSources(".ts").filter((f) => /\b(beforeAll|beforeEach|afterEach)\([^\n]*\btmpHome\(/.test(testText(f)))).toEqual([]);
  }, 60_000);

  // (Stage 11.9g) Stage 11.9f's race: an afterAll that called a server's stop() without awaiting it let tmpHome's
  // removal run while the server wrote its home as it stopped; macOS' rmSync then left the folder (CI only)
  test("tmpHome (Stage 11.9g): a test server whose home is in its folder stopping (stop() not awaited) at the removal fails the file, on every OS, also when its process is gone and the stop() still at work; an awaited stop() or a SIGKILL does not, nor one a later afterAll of the scope stops (the folder is removed after the file's hooks)", () => {
    const fx = join(tmp, "tmphome-srv");
    mkdirSync(fx);
    const helpers = (f: string) => JSON.stringify(join(ROOT, "tests", "helpers", f));
    // (bun runs a scope's afterAll hooks in the order they were registered: `end` before tmpHome's, or after it when `later`)
    // (Stage 12.1a) the servers are the stand-in (FAKE_SERVE), 300 ms from SIGTERM to its exit (a real server's start
    // was ~0.8 CPU-s each). (Stage 12.3j) The unawaited one holds its stop until the file's afterAll lets it end (after
    // the scopes' hooks): with 300 ms it had exited before tmpHome's ps looked under load (ps alone took 320–480 ms on one
    // busy CPU) and the file passed. `reaping`: a stand-in server already gone (its pid this process, no `serve`) whose
    // stop() is still at work (a real stop() reaps what the server left after its exit) — stopping all the same
    const scope = (name: string, end: string, later = false, env: Record<string, string> = { FAKE_SERVE_STOP_MS: "300" }) =>
      `describe(${JSON.stringify(name)}, () => { let s: any; ${later ? "" : `afterAll(${end}); `}const top = tmpHome("piayn-fx-srv-"); ${later ? `afterAll(${end}); ` : ""} beforeAll(async () => { s = await startServer({ home: join(top, ${JSON.stringify(name)}), bin: ${JSON.stringify(FAKE_SERVE)}, env: ${JSON.stringify(env)} }); }, 30_000); test("${name}: up", () => { expect(s.pid > 0).toBe(true); }); });`;
    writeFileSync(join(fx, "srv.test.ts"), [
      `import { afterAll, beforeAll, describe, expect, test } from "bun:test";`,
      `import { join } from "node:path";`,
      `import { tmpHome, trackServer, trackStop } from ${helpers("env.ts")};`,
      `import { startServer } from ${helpers("server.ts")};`,
      `const held: { s?: any; stop?: Promise<void>; release?: () => void; reaping?: Promise<void> } = {};`,
      `afterAll(async () => { await fetch(held.s.base + "/fake-exit").catch(() => {}); await held.stop; held.release!(); await held.reaping; });`,
      scope("unawaited", "() => { held.s = s; held.stop = s?.stop(); }", false, { FAKE_SERVE_HOLD: "1" }),
      `describe("reaping", () => { afterAll(() => { const t = trackServer(join(top, "reaping"), { pid: process.pid, exited: new Promise(() => {}) }); held.reaping = trackStop(t, () => new Promise<void>((r) => { held.release = r; })); }); const top = tmpHome("piayn-fx-srv-"); test("reaping: up", () => { expect(held.reaping).toBeUndefined(); }); });`,
      scope("awaited", "() => s?.stop()"),
      scope("killed", "() => { process.kill(s.pid, \"SIGKILL\"); }"),
      scope("later", "() => s?.stop()", true),
    ].join("\n"));
    const t = join(tmp, "tmphome-srv-tmp");
    mkdirSync(t);
    const env: Record<string, string | undefined> = { ...process.env, TMPDIR: t };
    delete env.BUN_TEST_WORKER_ID;
    const r = Bun.spawnSync([process.execPath, "test", join(fx, "srv.test.ts")], { cwd: ROOT, env, stdout: "pipe", stderr: "pipe", timeout: 50_000 });
    const err = r.stderr.toString();
    const said = [...err.matchAll(/a test server \(home \S+\/(\w+), pid \d+\) (was stopping|still running)/g)].map((m) => `${m[1]} ${m[2]}`);
    expect({ code: r.exitCode, said, pass: err.match(/^\(pass\) .*/gm)?.length, left: readdirSync(t) }).toEqual({ code: 1, said: ["unawaited was stopping", "reaping was stopping"], pass: 5, left: [] });
  }, 60_000);
});

describe("source", () => {
  test("the readers return the bytes the server serves, a script's before its whitespace and comments go (index.html: the template before its placeholders)", async () => {
    const serve = loadStatic(join(ROOT, "public"));
    // (Stage 5.7t1, D308) the server prints a script without whitespace and comments: the readers keep the source
    const minified = async (name: string) => (name.endsWith(".js") ? await minifyScript(publicSource(name)) : publicSource(name));
    const page = await serve(new Request("http://x/"), "/")!.text();
    const served = async (name: string) => {
      const dot = name.lastIndexOf(".");
      const re = new RegExp(`/assets/${name.slice(0, dot).replace(/[.]/g, "\\.")}\\.[0-9a-f]{12}\\${name.slice(dot)}`);
      const url = re.exec(page)?.[0];
      expect([name, !!url]).toEqual([name, true]);
      return await serve(new Request(`http://x${url}`), url!)!.text();
    };
    // (Stage 8.8o, D433) web/lib is the module bundle's (tests/web-build.test.ts): no lib.js asset, its source is libSource
    expect(page.includes("/assets/lib.")).toBe(false);
    expect(libSource()).toBe(webLibFiles().map((f) => readFileSync(f, "utf8")).join("\n"));
    expect(webLibFiles()[0]).toBe(join(ROOT, "web/lib/core.ts")); // (core.ts, then the other modules)
    // (Stage 8.8l) the stylesheet is the web build's (web/styles/, web/features/<f>/<f>.css: tests/web-build.test.ts);
    // cssSource is its files in cssFiles' order
    expect(cssSource()).toBe(cssFiles(ROOT).map((f) => readFileSync(f.file, "utf8")).map((s, i, a) => (i < a.length - 1 && !s.endsWith("\n") ? `${s}\n` : s)).join(""));
    expect(cssFiles(ROOT)[0]!.file).toBe(join(ROOT, "web/styles/tokens.css"));
    for (const name of STATIC_ASSETS) expect([name, await served(name)]).toEqual([name, await minified(name)]); // every hashed asset (src/static.ts)
    // (app.js went in Stage 8.8m, lib.js in 8.8o) no attribute of the template (htmlSource, parsed: Stage 11.7e, D585) names them
    const attrs = [...pageDoc().querySelectorAll("*")].flatMap((e) => [...e.attributes].map((a) => a.value));
    expect([attrs.some((v) => v.includes("{{ICONS_SVG}}")), attrs.filter((v) => /\{\{(?:LIB|APP)_JS\}\}/.test(v))]).toEqual([true, []]);
    expect(page).not.toContain("{{");
    // (Stage 3.0h) loadLib: one object, a feature module's export on it
    expect(loadLib()).toBe(loadLib());
    expect(typeof loadLib().heldItems).toBe("function");
  });

  test("missingKeys (Stage 5.4m): the keys the source dictionary lacks; no test file compares the languages' placeholders itself (tests/unit-ui-lib.test.ts parity does, for the whole dictionary)", () => {
    expect(missingKeys(["rename.failed", "sample.nokey", "stop"])).toEqual(["sample.nokey"]);
    const bad = testSources(".test.ts").filter((f) => /^\s*const holes = /m.test(testText(f)));
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("missingFrom: the wanted entries not found in order (an ordered subsequence: extras anywhere pass, a reorder or a removal fails)", () => {
    expect(missingFrom(["a", "x", "b", "c", "y"], ["a", "b", "c"])).toEqual([]);
    expect(missingFrom(["a", "b"], [])).toEqual([]);
    expect(missingFrom(["a", "c", "b"], ["a", "b", "c"])).toEqual(["c"]); // c only before b
    expect(missingFrom(["a", "c"], ["a", "b", "c"])).toEqual(["b", "c"]); // the rest from the first miss
    expect(missingFrom([[1, "a"], [2, "b"]], [[2, "b"]], (x, y) => x[0] === y[0] && x[1] === y[1])).toEqual([]);
  });

  test("(Stage 11.7e, D585) sheet.ts parseCss: comments and strings with braces, at-rules nested to any depth, a selector list split at its top-level commas, the last declaration wins; every stylesheet file parses to rules", () => {
    const css = `/* a { b } */ @import url("x.css"); .a > .b,.c:is(.d,.e) { color: red; content: "}{;"; color:blue }
      @media (max-width:899px){ @supports (display:grid){ .f{ display:grid } } .g{ margin:0 } }
      @keyframes k{ from{ opacity:0 } to{ opacity:1 } } @font-face{ font-family:X; src:url("a;b.woff2") }`;
    expect(parseCss(css).map((r) => [r.wrap, r.sels, r.decls])).toEqual([
      [[], [".a > .b", ".c:is(.d, .e)"], { color: "blue", content: '"}{;"' }],
      [["@media (max-width: 899px)", "@supports (display: grid)"], [".f"], { display: "grid" }],
      [["@media (max-width: 899px)"], [".g"], { margin: "0" }],
      [["@keyframes k"], ["from"], { opacity: "0" }],
      [["@keyframes k"], ["to"], { opacity: "1" }],
      [[], ["@font-face"], { "font-family": "X", src: 'url("a;b.woff2")' }],
    ]);
    expect([normSel("a>b ~c+ d"), normSel("[class~=x] :nth-child(2n+1)"), normSel(":is( .a ,.b )")]).toEqual(["a > b ~ c + d", "[class~=x] :nth-child(2n+1)", ":is(.a, .b)"]);
    // the whole stylesheet: every source file gives rules, none with an empty selector or a body left unparsed
    const rules = cssRules();
    expect(cssFiles(ROOT).filter((f) => !rules.some((r) => join(ROOT, "web", r.file) === f.file))).toEqual([]);
    expect(rules.filter((r) => !r.sels.length || r.sels.some((s) => /[{}]/.test(s)) || Object.values(r.decls).some((v) => /[{}]/.test(v)))).toEqual([]);
  });

  test("withLocale (Stage 3.3k): the locale for f only, put back also when f throws, nested; no test file switches the locale itself", () => {
    for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
    require("./helpers/i18n.ts");
    const I18N = (globalThis as any).PiaynI18n;
    const was = I18N.locale();
    const other = I18N_LOCALES.find((l) => l !== was)!;
    expect(withLocale(other, () => [I18N.locale(), withLocale(was, () => I18N.locale()), I18N.locale()])).toEqual([other, was, other]);
    expect(I18N.locale()).toBe(was);
    expect(() => withLocale(other, () => { throw new Error("boom"); })).toThrow("boom");
    expect(I18N.locale()).toBe(was);
    expect(() => withLocale("xx-unknown", () => 1)).toThrow("no locale xx-unknown");
    expect(() => withLocale(other, () => Promise.resolve(1))).toThrow("synchronous");
    expect(I18N.locale()).toBe(was);
    // the i18n runtime is one global for a whole serial run: a locale set and left (or set without a finally) changed
    // the texts of every later file (3.3k: ui-extensions' "en" failed unit-sessions' Korean texts). Allowed: an unknown
    // tag, which setLocale refuses without switching (unit-ui-lib tests that). Not scanned: the browser e2e files
    // (e2e.test.ts, e2e.d/*), whose page code switches the page's own runtime, and tests/ui-i18n-load.test.ts (Stage
    // 5.7t2) and tests/web-i18n-split.test.ts (8.8n), which run the runtime (web/core/i18n.ts installI18n) on roots of their own (never the global runtime).
    const switches = (line: string) => /\.setLocale\(/.test(line) && !/\.setLocale\("fr", \{ persist: false \}\)\)\.toBe\(false\)/.test(line);
    for (const l of ['    I18N.setLocale("en");', "  I18N.setLocale(l, { persist: false }); try {", "PiaynI18n.setLocale(was)"]) expect([l, switches(l)]).toEqual([l, true]);
    for (const l of ['    expect(I18N.setLocale("fr", { persist: false })).toBe(false);', 'withLocale("en", () => I18N.t("k"))']) expect([l, switches(l)]).toEqual([l, false]);
    const bad: string[] = [];
    for (const f of testSources(".test.ts").filter((f) => !f.startsWith("e2e") && f !== "ui-i18n-load.test.ts" && f !== "web-i18n-split.test.ts")) {
      testText(f).split("\n").forEach((line, i) => { if (switches(line)) bad.push(`${f}:${i + 1}`); });
    }
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);
});

describe("server", () => {
  test("(Stage 11.6o) serverEnv's PATH: bun's folder, git's, then the system's (none of the caller's), unless the test gives one", () => {
    const sys = process.platform === "darwin" ? ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] : LINUX_PATH.split(":");
    const git = Bun.which("git");
    expect(TEST_PATH.split(":")).toEqual([...new Set([dirname(process.execPath), ...(git ? [dirname(git)] : []), ...sys])]);
    expect(serverEnv(join(tmp, "path")).PATH).toBe(TEST_PATH);
    expect(serverEnv(join(tmp, "path"), { PATH: "/own" }).PATH).toBe("/own");
  });

  test("freePort: a loopback port nothing listens on", () => {
    const p = freePort();
    expect(p).toBeGreaterThan(0);
    const l = Bun.listen({ hostname: "127.0.0.1", port: p, socket: { data() {} } });
    l.stop(true);
  });

  test("startServer: a picked port that is taken is replaced (exit 4, a new port); a fixed one or PIAYN_TEST_PORT is not", async () => {
    // the caller's PIAYN_TEST_PORT (cleanEnv keeps it; one process runs every test file) is set aside and restored
    const prevPort = process.env.PIAYN_TEST_PORT;
    delete process.env.PIAYN_TEST_PORT;
    const busy = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    try {
      let picks = 0;
      const s = await startServer({ home: join(tmp, "retry"), env: { HOME: testHome }, pickPort: () => (++picks === 1 ? busy.port : freePort()) });
      try {
        expect(picks).toBe(2);
        expect(s.port).not.toBe(busy.port);
        expect(s.base).toBe(`http://127.0.0.1:${s.port}`);
        expect((await fetch(`${s.base}/api/version`)).status).toBe(200);
        expect(s.log()).toContain("piayn listening");
      } finally { await s.stop(); }
      // (Stage 12.1a) the no-retry cases with the stand-in (FAKE_SERVE): one start each, not ATTEMPTS (the real server's
      // exit 4 and its line: the retry above, tests/cli.test.ts)
      const log = join(tmp, "fixed-starts");
      await expect(startServer({ home: join(tmp, "fixed"), bin: FAKE_SERVE, env: { HOME: testHome, FAKE_SERVE_LOG: log }, port: busy.port })).rejects.toThrow("(exit 4)");
      process.env.PIAYN_TEST_PORT = String(busy.port);
      try {
        await expect(startServer({ home: join(tmp, "pinned"), bin: FAKE_SERVE, env: { HOME: testHome, FAKE_SERVE_LOG: log }, pickPort: () => busy.port })).rejects.toThrow("already in use");
      } finally { delete process.env.PIAYN_TEST_PORT; }
      expect(readFileSync(log, "utf8")).toBe(`${busy.port}\n${busy.port}\n`);
    } finally {
      busy.stop(true);
      if (prevPort === undefined) delete process.env.PIAYN_TEST_PORT; else process.env.PIAYN_TEST_PORT = prevPort;
    }
  }, 60000);
});

describe("parallel runs (Stage 3.0c)", () => {
  test("spawnServe: a picked port that is taken is replaced; a fixed one is not (the process exits 4)", async () => {
    const prevPort = process.env.PIAYN_TEST_PORT; // set aside, as above
    delete process.env.PIAYN_TEST_PORT;
    const busy = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    try {
      let picks = 0;
      // (Stage 12.1a) with the stand-in (FAKE_SERVE): the real server's exit 4 is startServer's test above and tests/cli.test.ts's
      const log = join(tmp, "sp-starts");
      const s = await spawnServe({ home: join(tmp, "sp-retry"), bin: FAKE_SERVE, env: { HOME: testHome, FAKE_SERVE_LOG: log }, pickPort: () => (++picks === 1 ? busy.port : freePort()) });
      try {
        expect(picks).toBe(2);
        expect(s.port).not.toBe(busy.port);
        expect(s.base).toBe(`http://127.0.0.1:${s.port}`);
        expect(s.out()).toContain("piayn listening");
        expect((await fetch(`${s.base}/api/version`)).status).toBe(200);
      } finally { s.p.kill("SIGTERM"); await s.p.exited; }
      const fixed = await spawnServe({ home: join(tmp, "sp-fixed"), bin: FAKE_SERVE, env: { HOME: testHome, FAKE_SERVE_LOG: log }, port: busy.port });
      expect(await fixed.p.exited).toBe(4);
      expect(fixed.out()).toContain("already in use"); // stderr is in out() too
      expect(readFileSync(log, "utf8")).toBe(`${busy.port}\n${s.port}\n${busy.port}\n`); // (the fixed one: one start)
    } finally {
      busy.stop(true);
      if (prevPort === undefined) delete process.env.PIAYN_TEST_PORT; else process.env.PIAYN_TEST_PORT = prevPort;
    }
  }, 60000);

  test("no test file picks a server port itself or keeps its own server starter (startServer / spawnServe retry)", () => {
    const files = testSources(".test.ts");
    const bad: string[] = [];
    for (const f of files) {
      const src = testText(f);
      if (/\bfreePort\b/.test(src)) bad.push(`${f}: freePort`);
      if (/function (startServer|spawnServe|freePort|pickFreePort)\b/.test(src)) bad.push(`${f}: own server helper`);
    }
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("no test file keeps its own wait loop or session helper copies (Stage 5.4i): tests/helpers/poll.ts poll / steady, http.ts stateOf / pollState / newSession, server.ts waitLog", () => {
    // a named function whose body waits for a deadline (Date.now() + ...), sleeps in a loop and throws once time is up:
    // a copy of poll (a loop that ends without a throw, such as "the child's pid, 0 if none", is not one)
    const HEAD = /^(\s*)(?:export )?(?:async function\s+(\w+)|function\s+(\w+)|(?:const|let) (\w+) = (?:async\b|\(|<))/;
    const loops = (src: string): string[] => {
      const lines = src.split("\n"), out: string[] = [];
      for (let i = 0; i < lines.length; i++) {
        const m = HEAD.exec(lines[i]!);
        if (!m) continue;
        let depth = 0, started = false, body = "";
        for (let j = i; j < lines.length && j < i + 60; j++) {
          body += `${lines[j]}\n`;
          for (const ch of lines[j]!) { if (ch === "{") { depth++; started = true; } else if (ch === "}") depth--; }
          if (started && depth <= 0) break;
          if (!started && (j > i + 2 || /;\s*$/.test(lines[j]!))) break; // (a one-line definition without a body: ends there)
        }
        // (Stage 11.4g) or a count of tries: for (let i = 0; i < 300; i++)
        const deadline = /Date\.now\(\)\s*\+/.test(body) || /for \(let \w+ = 0; \w+ < \d+; \w+\+\+\)/.test(body);
        if (deadline && /Bun\.sleep\(/.test(body) && /\b(?:for|while)\b/.test(body) && /\bthrow\b/.test(body)) out.push(m[2] ?? m[3] ?? m[4]!);
      }
      return out;
    };
    expect(loops('async function until(f) {\n  const end = Date.now() + 5;\n  for (;;) { if (await f()) return; if (Date.now() > end) throw new Error("x"); await Bun.sleep(5); }\n}\n')).toEqual(["until"]);
    expect(loops('const w = async (f) => { for (const end = Date.now() + 5; Date.now() < end; await Bun.sleep(5)) if (await f()) return; throw new Error("t"); };\n')).toEqual(["w"]);
    expect(loops('const until = (f, ms = 5000) => poll("the condition", f, { ms });\n')).toEqual([]);
    expect(loops('const until = async (id) => {\n  for (let i = 0; i < 300; i++) { const st = await get(id); if (st) return st; await Bun.sleep(20); }\n  throw new Error("never");\n};\n')).toEqual(["until"]);
    expect(loops("async function childWith(m) {\n  for (const end = Date.now() + 1000; Date.now() < end; await Bun.sleep(1)) if (m()) return 1;\n  return 0;\n}\n")).toEqual([]);
    // a copy of stateOf (a definition whose whole body reads /state's j, or a field of it; a client's get or a local one)
    // or of newSession; (Stage 11.4g) of tests/helpers/agent-state.ts summarizedState (a durable view summarized, in one line)
    const STATE_COPY = /^\s*(?:const|let) \w+ = async \([^)]*\) => \(await (?:\w+\.)?get\(`\/api\/sessions\/\$\{\w+\}\/state`\)\)\.j(?:\.\w+)*;?$/m;
    expect(STATE_COPY.test("  const state = async (id: string) => (await c.get(`/api/sessions/${id}/state`)).j;")).toBe(true);
    expect(STATE_COPY.test("  const state = async () => (await get(`/api/sessions/${sid}/state`)).j.memory;")).toBe(true);
    expect(STATE_COPY.test("  const state = (id: string) => stateOf(c, id);")).toBe(false);
    const SUMMARY_COPY = /\bviewState\([^)]*\)[^\n]*\bsummarize\(|\bsummarize\(\(await viewState\(/;
    expect([SUMMARY_COPY.test("const s = async (c) => { const v = await viewState(c, ctx); const s = A.summarize(v.value); v.dispose?.(); return s; };"), SUMMARY_COPY.test("expect(summarize((await viewState(a, context)).value).items)"), SUMMARY_COPY.test("const s = await summarizedState(c);")])
      .toEqual([true, true, false]);
    const bad: string[] = [];
    for (const f of testSources(".test.ts", ".test.tsx").filter((f) => !f.startsWith("e2e.d/"))) {
      const src = testText(f);
      for (const n of loops(src)) bad.push(`${f}: ${n} (a wait loop: tests/helpers/poll.ts poll)`);
      if (STATE_COPY.test(src)) bad.push(`${f}: a copy of stateOf`);
      if (SUMMARY_COPY.test(src)) bad.push(`${f}: a copy of summarizedState`);
      if (/^\s*(?:const|let) newSession = |^\s*(?:async )?function newSession\b/m.test(src)) bad.push(`${f}: a copy of newSession`);
    }
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("no test file keeps its own SSE reader, git, client, CLI runner or storage (Stage 5.4k): http.ts sseState / sseEvents / client, git.ts hostGitFor, server.ts piaynCli, fakedom.ts MemStorage", () => {
    const bad: string[] = [];
    // (tests/e2e.test.ts and its header are left as they are: code rules §2)
    for (const f of testSources(".test.ts", ".test.tsx").filter((f) => !f.startsWith("e2e"))) {
      const src = testText(f);
      if (/fetch\(`[^`]*\/events/.test(src) && /\.getReader\(\)/.test(src)) bad.push(`${f}: an SSE reader of its own`);
      // (Stage 11.4g: Bun's or node:child_process's spawnSync, the argv as one array or "git" and the rest)
      if (/spawnSync\(\[?"git", \[?"-c", "user\.name=t"/.test(src)) bad.push(`${f}: a copy of hostGitFor`);
      if (/^(?:async )?function client\(/m.test(src)) bad.push(`${f}: a copy of client`);
      if (/Bun\.spawn(?:Sync)?\(\[[\w.]+, join\(ROOT, "bin\/piayn\.ts"\), \.\.\.args\]/.test(src)) bad.push(`${f}: a copy of piaynCli`);
      if (/^class MemStorage\b/m.test(src)) bad.push(`${f}: a copy of MemStorage`);
    }
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("no test file reads a server's log once for a line it expects (Stage 5.4j): the line can come after the answer, so waitLog polls for it; a line that must not be there is read as it is", () => {
    const ONCE = /expect\(\w+\.log\(\)\)\.(?:toContain|toMatch)\(/;
    expect([ONCE.test('expect(s.log()).toContain("x");'), ONCE.test('expect(s.log()).not.toContain("x");'), ONCE.test('await waitLog(s, "x");')]).toEqual([true, false, false]);
    const bad = testSources(".test.ts").filter((f) => !f.startsWith("e2e.d/") && ONCE.test(testText(f)));
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("NO_PRICES (Stage 3.4f, 3.7o): every test server gets PIAYN_PRICES_URL=off unless the test names its own; a test names only off or a loopback http: URL written out in full", () => {
    expect(NO_PRICES).toEqual({ PIAYN_PRICES_URL: "off" });
    const helper = readFileSync(join(ROOT, "tests/helpers/server.ts"), "utf8");
    expect(helper.match(/PIAYN_STUB: "1", \.\.\.STUB_FAST, \.\.\.TEST_TRANSPILER_CACHE, \.\.\.TEST_WEB_CACHE, \.\.\.NO_PS_CHECK, \.\.\.NO_GH, \.\.\.NO_PRICES, \.\.\.NO_CACHE_KEEPER, \.\.\.NO_MCP, \.\.\.NO_PUSH, \.\.\.NO_SSH, \.\.\.NO_SYSTEMCTL, \.\.\.NO_LAUNCHCTL, \.\.\.NO_SESSION, \.\.\.NO_ACCOUNT_DIRS, \.\.\.NO_LSP, \.\.\.hostHomeEnv\(home\), \.\.\.NO_ENDPOINTS, \.\.\.NO_PI_DIR, \.\.\.NO_AGY, \.\.\.NO_DEPS_INSTALL, \.\.\.NO_UPDATE, \.\.\.NO_SKILLS, \.\.\.NO_TMP_ALIAS, \.\.\.NO_WEB, \.\.\.env \}/g)?.length).toBe(1); // serverEnv, before the test's env
    expect(helper.match(/const e = serverEnv\(o\.home, o\.env\);/g)?.length).toBe(2); // (Stage 6.3a) startServer and spawnServe build theirs with it
    expect(serverEnv(join(tmp, "prices-env")).PIAYN_PRICES_URL).toBe("off");
    // (Stage 7.8a, D408) the stub answers at once and the servers share one absolute transpiler cache, unless the test says otherwise
    const fast = serverEnv(join(tmp, "prices-env"));
    expect([fast.PIAYN_STUB_TPS, fast.BUN_RUNTIME_TRANSPILER_CACHE_PATH]).toEqual(["0", join(ROOT, "node_modules", ".cache", "piayn-test-transpiler")]);
    // (Stage 8.1b, D414) and one web build cache, the run's (scripts/test-run.ts) or the checkout's
    expect(fast.PIAYN_WEB_CACHE).toBe(process.env.PIAYN_WEB_CACHE || join(ROOT, "node_modules", ".cache", "piayn-web"));
    // (Stage 12.1k) no start-up ps check unless the test unsets it
    expect([fast.PIAYN_NO_PS_CHECK, "PIAYN_NO_PS_CHECK" in serverEnv(join(tmp, "prices-env"), { PIAYN_NO_PS_CHECK: undefined })]).toEqual(["1", false]);
    expect(serverEnv(join(tmp, "prices-env"), { PIAYN_STUB_TPS: "400" }).PIAYN_STUB_TPS).toBe("400");
    expect(process.env.PIAYN_STUB_TPS).toBe("0"); // cleanEnv's, for an in-process agent
    // every value a test file or shared helper gives PIAYN_PRICES_URL (object key or assignment): "off" or a loopback http:
    // URL written out in full (http://127.0.0.1 / localhost / [::1], a template literal may put ${port} after the host; no
    // userinfo `@`; a variable such as fx.url is not read, write `http://127.0.0.1:${fx.port}/api.json`). Never undefined:
    // in startServer / spawnServe it unsets the variable, i.e. drops NO_PRICES, and a non-stub server (PIAYN_STUB: "" or
    // "0", as some tests start) would then fetch https://models.dev/api.json after listen. A value is a whole string literal
    // or one call when a terminator follows it, on that line or a later one (the source's end counts: no `m` flag); anything
    // else (`"off" || "https://..."`, also with the `||` on the next line) is read up to the next , ; ) } across lines and fails.
    // The key may be bracketed (env["PIAYN_PRICES_URL"] = ...).
    const values = (src: string) => [...src.matchAll(/PIAYN_PRICES_URL["']?\]?\s*(?:[:=](?!=)|,)\s*((?:(["'])(?:\\.|(?!\2)[^\\\n])*\2|`(?:\$\{[^}]*\}|[^`\\])*`|[\w.]+\([^()\n]*\))(?=\s*(?:[,;)}\]]|$))|[^,;)}]+)/g)].map((m) => m[1]!.trim());
    const ok = (v: string) => /^(?:(["'`])off\1|(["'`])http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::(?:\d+|\$\{[\w.]+\}))?\/[^"'`@\s$]*\2)$/.test(v);
    for (const [src, bad] of [
      ['{ PIAYN_PRICES_URL: "off" }', []], ["{ PIAYN_PRICES_URL: `http://127.0.0.1:${fx.port}/api.json` }", []],
      ['{ PIAYN_PRICES_URL: "http://localhost:4873/api.json", PIAYN_STUB: "" }', []], ["env.PIAYN_PRICES_URL = 'http://[::1]/api.json';", []],
      ['env.PIAYN_PRICES_URL = "https://models.dev/api.json";', ['"https://models.dev/api.json"']],
      ['{ PIAYN_PRICES_URL: url }', ["url"]], ['{ PIAYN_PRICES_URL: fx.url }', ["fx.url"]], ['{ "PIAYN_PRICES_URL": "http://example.com/x" }', ['"http://example.com/x"']],
      ['{ PIAYN_STUB: "", PIAYN_PRICES_URL: undefined }', ["undefined"]], ['{ PIAYN_PRICES_URL: "offline" }', ['"offline"']],
      ['{ PIAYN_PRICES_URL: "http://localhost:80@models.dev/api.json" }', ['"http://localhost:80@models.dev/api.json"']],
      ["{ PIAYN_PRICES_URL: `http://127.0.0.1:${p}@models.dev/api.json` }", ["`http://127.0.0.1:${p}@models.dev/api.json`"]],
      ['{ PIAYN_PRICES_URL: "http://localhost.models.dev/api.json" }', ['"http://localhost.models.dev/api.json"']],
      ['{ PIAYN_PRICES_URL: "http://127.0.0.1.nip.io/api.json" }', ['"http://127.0.0.1.nip.io/api.json"']],
      ["{ PIAYN_PRICES_URL: `http://127.0.0.1${host}/api.json` }", ["`http://127.0.0.1${host}/api.json`"]],
      ["{ PIAYN_PRICES_URL: `http://127.0.0.1:${p}/${path}` }", ["`http://127.0.0.1:${p}/${path}`"]],
      ['{ PIAYN_PRICES_URL: "http://127.0.0.1/a" + rest }', ['"http://127.0.0.1/a" + rest']],
      ['{ PIAYN_PRICES_URL: "off" || "https://models.dev/api.json" }', ['"off" || "https://models.dev/api.json"']],
      ['{ PIAYN_PRICES_URL: process.env.PIAYN_PRICES_URL ?? "off" }', ['process.env.PIAYN_PRICES_URL ?? "off"']],
      ['{ PIAYN_PRICES_URL: "off"\n  || "https://models.dev/api.json" }', ['"off"\n  || "https://models.dev/api.json"']],
      ['{ PIAYN_PRICES_URL: "http://127.0.0.1/a"\n  + rest }', ['"http://127.0.0.1/a"\n  + rest']],
      ['{\n  PIAYN_PRICES_URL: "off"\n}', []], ['env["PIAYN_PRICES_URL"] = "off";', []],
      ['env["PIAYN_PRICES_URL"] = "https://models.dev/api.json";', ['"https://models.dev/api.json"']],
    ] as const) expect(values(src).filter((v) => !ok(v))).toEqual([...bad]);
    expect(ok(JSON.stringify(NO_PRICES.PIAYN_PRICES_URL))).toBe(true);
    const bad: string[] = [];
    const sources = withHelpers();
    let seen = 0;
    for (const f of sources) for (const v of values(testText(f))) { seen++; if (!ok(v)) bad.push(`${f}: ${v}`); }
    expect(seen).toBeGreaterThanOrEqual(2); // the helper's own NO_PRICES and the price test's fixture URL: the scan reaches tests/helpers
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("NO_UPDATE (Stage 10.9o, D548): every test server and CLI run gets PIAYN_UPDATE_SOURCE=off unless the test names its own; a test names only off or a loopback http: URL written out in full", () => {
    expect(NO_UPDATE).toEqual({ PIAYN_UPDATE_SOURCE: "off" });
    const helper = readFileSync(join(ROOT, "tests/helpers/server.ts"), "utf8");
    expect(serverEnv(join(tmp, "update-env")).PIAYN_UPDATE_SOURCE).toBe("off");
    expect(serverEnv(join(tmp, "update-env"), { PIAYN_UPDATE_SOURCE: "http://127.0.0.1:1/o/n" }).PIAYN_UPDATE_SOURCE).toBe("http://127.0.0.1:1/o/n");
    expect(helper.match(/\.\.\.NO_LAUNCHCTL, \.\.\.NO_DEPS_INSTALL, \.\.\.NO_UPDATE, \.\.\.NO_SKILLS, \.\.\.env \}/g)?.length).toBe(1); // piaynCli: a CLI `serve` (no PIAYN_STUB) would check GitHub after a minute
    // every value a test file or shared helper gives PIAYN_UPDATE_SOURCE (read as in the NO_PRICES test above): "off", or
    // a loopback http: URL written out in full (tests/helpers/fake-github.ts; the server takes one on a stub server only).
    // Never undefined: it would drop NO_UPDATE, and a non-stub test server would ask api.github.com 60 s after listen.
    const values = (src: string) => [...src.matchAll(/PIAYN_UPDATE_SOURCE["']?\]?\s*(?:[:=](?!=)|,)\s*((?:(["'])(?:\\.|(?!\2)[^\\\n])*\2|`(?:\$\{[^}]*\}|[^`\\])*`|[\w.]+\([^()\n]*\))(?=\s*(?:[,;)}\]]|$))|[^,;)}]+)/g)].map((m) => m[1]!.trim());
    const ok = (v: string) => /^(?:(["'`])off\1|(["'`])http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::(?:\d+|\$\{[\w.]+\}))?\/[^"'`@\s$]*\2)$/.test(v);
    for (const [src, bad] of [
      ['{ PIAYN_UPDATE_SOURCE: "off" }', []], ["{ PIAYN_UPDATE_SOURCE: `http://127.0.0.1:${gh.port}/o/n` }", []],
      ['{ PIAYN_UPDATE_SOURCE: "kht6163/pi-all-you-need" }', ['"kht6163/pi-all-you-need"']], ['{ PIAYN_UPDATE_SOURCE: gh.source }', ["gh.source"]],
      ['{ PIAYN_UPDATE_SOURCE: undefined }', ["undefined"]], ['{ PIAYN_UPDATE_SOURCE: "" }', ['""']],
      ['env.PIAYN_UPDATE_SOURCE = "https://api.github.com/repos/o/n";', ['"https://api.github.com/repos/o/n"']],
    ] as const) expect(values(src).filter((v) => !ok(v))).toEqual([...bad]);
    const bad: string[] = [];
    const sources = withHelpers();
    let seen = 0;
    for (const f of sources) for (const v of values(testText(f))) { seen++; if (!ok(v)) bad.push(`${f}: ${v}`); }
    expect(seen).toBeGreaterThanOrEqual(2); // the helper's own NO_UPDATE and the update test's fake: the scan reaches tests/helpers
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("NO_SKILLS (Stage 11.1c, D560): every test server and CLI run fetches skills from loopback addresses only, checks no update by itself and runs no npx skills CLI; no test names another value", () => {
    expect(NO_SKILLS).toEqual({ PIAYN_SKILLS_GIT: "loopback", PIAYN_SKILLS_CHECK: "off", PIAYN_SKILLS_CLI: "off" });
    const e = serverEnv(join(tmp, "skills-env"));
    expect([e.PIAYN_SKILLS_GIT, e.PIAYN_SKILLS_CHECK, e.PIAYN_SKILLS_CLI]).toEqual(["loopback", "off", "off"]);
    // every value a test file or helper gives PIAYN_SKILLS_GIT / _CHECK: the helper's own only (a test that wants the
    // check passes its own option to the module, not the env); PIAYN_SKILLS_CLI is Stage 11.1d's (its fake's path)
    const sources = withHelpers();
    const where = sources.filter((f) => /PIAYN_SKILLS_(?:GIT|CHECK)["']?\]?\s*[:=](?!=)/.test(testText(f)));
    expect(where.sort()).toEqual(["helpers/server.ts", "skills-git.test.ts"]);
  }, TREE_LINT_MS);

  test("NO_MCP (Stage 3.7a): every test server's MCP runtimes do not exist, remote MCP is loopback only, no registry; a test names only /usr/local/bin/bun or a committed fake, loopback, off or a loopback http: registry", () => {
    expect(NO_MCP).toEqual({
      PIAYN_MCP_NODE: "/nonexistent/piayn-test-mcp-node", PIAYN_MCP_NPM: "/nonexistent/piayn-test-mcp-npm", PIAYN_MCP_UV: "/nonexistent/piayn-test-mcp-uv",
      PIAYN_MCP_DOCKER: "/nonexistent/piayn-test-mcp-docker", PIAYN_MCP_NPX: "/nonexistent/piayn-test-mcp-npx", PIAYN_MCP_UVX: "/nonexistent/piayn-test-mcp-uvx",
      PIAYN_MCP_NET: "loopback", PIAYN_MCP_REGISTRY: "off",
    });
    // every value a test file or shared helper gives a PIAYN_MCP_* setting (object key or assignment). Never undefined:
    // in startServer / spawnServe it unsets the variable, i.e. drops NO_MCP (the server would then find the host's node /
    // npm / uv / docker on PATH, reach public addresses and the registries). Runtimes: /usr/local/bin/bun (MCP_TEST_BUN),
    // the fake stdio server (FAKE_MCP), a committed fake (fakeBin("npm") -> tests/fixtures/fake-npm, or e2e.d/README.md
    // rule 10's join(import.meta.dir, "..", "fixtures", "fake-npm")), or /nonexistent/<one plain segment>. REGISTRY: "off"
    // or a loopback http: URL written out in full (a template literal may put ${port} after the host; no userinfo `@`;
    // a variable such as reg.url is not read, write `http://127.0.0.1:${reg.port}/`). A value is a whole string literal or
    // one call when a terminator follows it, on that line or a later one (the source's end counts: no `m` flag); anything else
    // (`"off" || "https://..."`, also with the `||` on the next line) is read up to the next , ; ) } across lines and fails.
    // The key may be bracketed (env["PIAYN_MCP_NODE"] = ...).
    const values = (src: string) => [...src.matchAll(/PIAYN_MCP_(NODE|NPM|UVX|UV|NPX|DOCKER|NET|REGISTRY)["']?\]?\s*(?:[:=](?!=)|,)\s*((?:(["'])(?:\\.|(?!\3)[^\\\n])*\3|`(?:\$\{[^}]*\}|[^`\\])*`|[\w.]+\([^()\n]*\))(?=\s*(?:[,;)}\]]|$))|[^,;)}]+)/g)].map((m) => [m[1]!, m[2]!.trim()] as const);
    const ok = ([k, v]: readonly [string, string]) =>
      k === "NET" ? /^(["'`])loopback\1$/.test(v)
      : k === "REGISTRY" ? /^(?:(["'`])off\1|(["'`])http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::(?:\d+|\$\{[\w.]+\}))?\/[^"'`@\s$]*\2)$/.test(v)
      : /^(?:(["'`])(?:\/usr\/local\/bin\/bun|\/nonexistent\/[A-Za-z0-9_-]+)\1|MCP_TEST_BUN|FAKE_MCP|fakeBin\((["'])[a-z]+\2\)|join\(import\.meta\.dir, "\.\.", "fixtures", "fake-[a-z]+(?:\.ts)?"\))$/.test(v);
    for (const [src, bad] of [
      ['{ PIAYN_MCP_NODE: "/usr/local/bin/bun", PIAYN_MCP_NPM: fakeBin("npm"), PIAYN_MCP_NET: "loopback", PIAYN_MCP_REGISTRY: `http://127.0.0.1:${p}/` }', []],
      ['export const serverEnv = { PIAYN_MCP_NPM: join(import.meta.dir, "..", "fixtures", "fake-npm"), PIAYN_MCP_UV: FAKE_MCP };', []],
      ['{ PIAYN_MCP_REGISTRY: "http://localhost:4873/npm/", PIAYN_MCP_DOCKER: "/nonexistent/x" }', []],
      ['{ PIAYN_MCP_NODE: process.execPath }', ["NODE process.execPath"]], ['{ PIAYN_MCP_NPM: "/usr/bin/npm" }', ['NPM "/usr/bin/npm"']],
      ['{ PIAYN_MCP_NODE: "/nonexistent/../usr/bin/node" }', ['NODE "/nonexistent/../usr/bin/node"']], ['{ PIAYN_MCP_UV: fakeBin(name) }', ["UV fakeBin(name)"]],
      ['{ PIAYN_MCP_NET: "public" }', ['NET "public"']], ['env.PIAYN_MCP_REGISTRY = "https://registry.npmjs.org";', ['REGISTRY "https://registry.npmjs.org"']],
      ['{ PIAYN_MCP_REGISTRY: "http://localhost:80@pypi.org/" }', ['REGISTRY "http://localhost:80@pypi.org/"']],
      ['{ PIAYN_MCP_REGISTRY: `http://127.0.0.1:${p}@registry.npmjs.org/` }', ['REGISTRY `http://127.0.0.1:${p}@registry.npmjs.org/`']],
      ['{ PIAYN_MCP_REGISTRY: "off" || "https://registry.npmjs.org" }', ['REGISTRY "off" || "https://registry.npmjs.org"']],
      ['{ PIAYN_MCP_REGISTRY: reg.url }', ["REGISTRY reg.url"]], ['{ PIAYN_STUB: "", PIAYN_MCP_DOCKER: undefined }', ["DOCKER undefined"]],
      ['{ PIAYN_MCP_REGISTRY: "off"\n  || "https://registry.npmjs.org" }', ['REGISTRY "off"\n  || "https://registry.npmjs.org"']],
      ['{\n  PIAYN_MCP_NET: "loopback"\n}', []], ["env['PIAYN_MCP_NPM'] = fakeBin(\"npm\");", []],
      ['env["PIAYN_MCP_NODE"] = "/usr/bin/node";', ['NODE "/usr/bin/node"']],
    ] as const) expect(values(src).filter((kv) => !ok(kv)).map(([k, v]) => `${k} ${v}`)).toEqual([...bad]);
    for (const [k, v] of Object.entries(NO_MCP)) expect([k, ok([k.slice("PIAYN_MCP_".length), JSON.stringify(v)])]).toEqual([k, true]);
    const bad: string[] = [];
    const sources = withHelpers();
    let seen = 0;
    for (const f of sources) for (const kv of values(testText(f))) { seen++; if (!ok(kv)) bad.push(`${f}: PIAYN_MCP_${kv[0]} ${kv[1]}`); }
    expect(seen).toBeGreaterThanOrEqual(Object.keys(NO_MCP).length); // the helper's own NO_MCP is read, so the scan reaches tests/helpers
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("NO_PUSH (Stage 3.5e, D116): every test server's PIAYN_PUSH_REMOTE is unset unless the test names a loopback git-http-backend, http://127.0.0.1:<port>/ written out in full", () => {
    expect(NO_PUSH).toEqual({ PIAYN_PUSH_REMOTE: undefined });
    // every value a test file or shared helper gives PIAYN_PUSH_REMOTE (object key or assignment): exactly
    // http://127.0.0.1:<digits or ${…}>/ (src/git-host.ts gitRemote takes nothing else: no localhost, no path, no
    // userinfo, never a file: remote, never GitHub). A variable (remote.base) is not read: write
    // `http://127.0.0.1:${remote.port}/`. The helper's own NO_PUSH (undefined: unset) is the one exception, in
    // tests/helpers/server.ts only. A value is read as in the NO_PRICES test (a whole literal or one call before a
    // terminator, else up to the next , ; ) } across lines).
    const values = (src: string) => [...src.matchAll(/PIAYN_PUSH_REMOTE["']?\]?\s*(?:[:=](?!=)|,)\s*((?:(["'])(?:\\.|(?!\2)[^\\\n])*\2|`(?:\$\{[^}]*\}|[^`\\])*`|[\w.]+\([^()\n]*\))(?=\s*(?:[,;)}\]]|$))|[^,;)}]+)/g)].map((m) => m[1]!.trim());
    const ok = (v: string) => /^(["'`])http:\/\/127\.0\.0\.1:(?:\d{1,5}|\$\{[\w.]+\})\/\1$/.test(v);
    for (const [src, bad] of [
      ["{ PIAYN_PUSH_REMOTE: `http://127.0.0.1:${remote.port}/` }", []], ['{ PIAYN_PUSH_REMOTE: "http://127.0.0.1:24680/" }', []],
      ["env.PIAYN_PUSH_REMOTE = `http://127.0.0.1:${PORT}/`;", []], ['{\n  PIAYN_PUSH_REMOTE: "http://127.0.0.1:1/"\n}', []],
      ['{ PIAYN_PUSH_REMOTE: remote.base }', ["remote.base"]], ['{ PIAYN_PUSH_REMOTE: undefined }', ["undefined"]],
      ['{ PIAYN_PUSH_REMOTE: "https://github.com/" }', ['"https://github.com/"']], ['{ PIAYN_PUSH_REMOTE: "file:///tmp/x" }', ['"file:///tmp/x"']],
      ['{ PIAYN_PUSH_REMOTE: "http://localhost:8080/" }', ['"http://localhost:8080/"']], ['{ PIAYN_PUSH_REMOTE: "http://[::1]:8080/" }', ['"http://[::1]:8080/"']],
      ['{ PIAYN_PUSH_REMOTE: "http://127.0.0.1:80@github.com/" }', ['"http://127.0.0.1:80@github.com/"']],
      ["{ PIAYN_PUSH_REMOTE: `http://127.0.0.1:${p}@github.com/` }", ["`http://127.0.0.1:${p}@github.com/`"]],
      ['{ PIAYN_PUSH_REMOTE: "http://127.0.0.1:8080/x/" }', ['"http://127.0.0.1:8080/x/"']], ['{ PIAYN_PUSH_REMOTE: "http://127.0.0.1/" }', ['"http://127.0.0.1/"']],
      ['{ PIAYN_PUSH_REMOTE: "http://127.0.0.1:1/" || "https://github.com/" }', ['"http://127.0.0.1:1/" || "https://github.com/"']],
      ['{ PIAYN_PUSH_REMOTE: "http://127.0.0.1:1/"\n  || "https://github.com/" }', ['"http://127.0.0.1:1/"\n  || "https://github.com/"']],
      ['env["PIAYN_PUSH_REMOTE"] = "https://github.com/";', ['"https://github.com/"']],
    ] as const) expect(values(src).filter((v) => !ok(v))).toEqual([...bad]);
    const bad: string[] = [];
    const sources = withHelpers();
    let seen = 0, own = 0;
    for (const f of sources) {
      for (const v of values(testText(f))) {
        seen++;
        if (f === "helpers/server.ts" && v === "undefined") { own++; continue; } // (NO_PUSH itself)
        if (!ok(v)) bad.push(`${f}: ${v}`);
      }
    }
    expect(own).toBe(1);
    expect(seen).toBeGreaterThanOrEqual(3); // NO_PUSH, the push HTTP test's and the e2e module's remotes: the scan reaches them
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("NO_SSH (Stage 3.9a, D167): every test server's ssh and sftp do not exist and it gets no agent socket; only tests/helpers/ssh.ts gives a server an ssh, a config or PIAYN_SSH_SELF", () => {
    expect(NO_SSH).toEqual({ PIAYN_SSH: "/nonexistent/piayn-test-ssh", PIAYN_SFTP: "/nonexistent/piayn-test-sftp", PIAYN_SSH_CONFIG: undefined, PIAYN_SSH_SELF: undefined, SSH_AUTH_SOCK: undefined });
    // every place a test file or shared helper gives PIAYN_SSH / PIAYN_SFTP / PIAYN_SSH_CONFIG / PIAYN_SSH_SELF a value
    // (object key or assignment, read as in the NO_PRICES test): only NO_SSH (tests/helpers/server.ts) and sshEnv
    // (tests/helpers/ssh.ts, which checks at run time that the target is a fake ssh's wrapper or a private sshd and its
    // config a test file under the OS temp folder). A test takes sshEnv(target) and never names its own ssh: a config
    // of the developer's or the system ssh pointed at a real host cannot slip in.
    const values = (src: string) => [...src.matchAll(/(PIAYN_SSH(?:_CONFIG|_SELF)?|PIAYN_SFTP)["']?\]?\s*(?:[:=](?!=)|,)\s*((?:(["'])(?:\\.|(?!\3)[^\\\n])*\3|`(?:\$\{[^}]*\}|[^`\\])*`|[\w.]+\([^()\n]*\))(?=\s*(?:[,;)}\]]|$))|[^,;)}]+)/g)].map((m) => [m[1]!, m[2]!.trim()] as const);
    for (const [src, want] of [
      ['{ PIAYN_SSH: "/usr/bin/ssh" }', [["PIAYN_SSH", '"/usr/bin/ssh"']]], ["env.PIAYN_SSH_CONFIG = cfg;", [["PIAYN_SSH_CONFIG", "cfg"]]],
      ['{ PIAYN_SSH_SELF: "allow", PIAYN_SFTP: x }', [["PIAYN_SSH_SELF", '"allow"'], ["PIAYN_SFTP", "x"]]], ['env["PIAYN_SSH"] = b;', [["PIAYN_SSH", "b"]]],
      ["expect(e.PIAYN_SSH).toBe(f.bin);", []], ["const { PIAYN_SSH_CONFIG } = sshEnv(f);", []],
    ] as const) expect(values(src)).toEqual(want.map(([k, v]) => [k, v]));
    const sources = withHelpers();
    const where = new Map<string, number>();
    for (const f of sources) for (const _ of values(testText(f))) where.set(f, (where.get(f) ?? 0) + 1);
    expect([...where.keys()].sort()).toEqual(["helpers/server.ts", "helpers/ssh.ts"]);
    expect(where.get("helpers/server.ts")).toBe(4); // NO_SSH itself
    expect(where.get("helpers/ssh.ts")).toBe(3); // sshEnv's answer
    // PIAYN_SSH_SELF (the target may be this machine: the fake and the private sshd are) is for tests only: named by
    // src/ssh/ alone, never by the CLI (bin/), the UI (public/) or the rest of src/
    const named: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) {
        const p = `${d}/${e.name}`;
        if (e.isDirectory()) { if (e.name !== "node_modules") walk(p); continue; }
        if (/\.(ts|js|html|css|md)$/.test(e.name) && readFileSync(join(ROOT, p), "utf8").includes("PIAYN_SSH_SELF")) named.push(p);
      }
    };
    for (const d of ["bin", "public", "src"]) walk(d);
    expect(named.filter((p) => !p.startsWith("src/ssh/"))).toEqual([]);
  }, TREE_LINT_MS);

  test("NO_LSP (Stage 3.9p, D176): every test server runs no language server; only tests/helpers/lsp.ts names a fixture of fake ones", () => {
    expect(NO_LSP).toEqual({ PIAYN_LSP_DIR: "off" });
    const sources = withHelpers();
    const where = sources.filter((f) => /PIAYN_LSP_DIR["']?\]?\s*[:=](?!=)/.test(testText(f)));
    expect(where.sort()).toEqual(["helpers/lsp.ts", "helpers/server.ts"]);    // the rust-analyzer download (Stage 3.9s): a manifest only from tests/helpers/lsp.ts rustRelease (loopback; lsp.test.ts sets its value for the hash check)
    expect(sources.filter((f) => /PIAYN_LSP_BIN_MANIFEST["']?\]?\s*[:=](?!=)/.test(testText(f))).sort()).toEqual(["helpers/lsp.ts", "lsp.test.ts"]);
  }, TREE_LINT_MS);

  test("hostHomeEnv (Stage 4.7c, D220; Stage 6.3a): a test server's HOME and its host-mode commands' are <home>/test-host-home, writable, never the developer's; no test names its own PIAYN_HOST_HOME (tests/host-mode.test.ts did until Stage 11.7q)", () => {
    const home = join(tmp, "host-home-env", "home");
    const want = join(home, "test-host-home");
    const e = serverEnv(home);
    expect([e.HOME, e.PIAYN_HOST_HOME, hostHomeOf(home), hostHomeOf(`${home}/x/..`)]).toEqual([want, want, want, want]);
    expect([e.HOME === userInfo().homedir, (statSync(want).mode & 0o777).toString(8)]).toEqual([false, "700"]);
    accessSync(want, constants.W_OK);
    // a test's own HOME is the server's; its host-mode commands' stays the test home's
    const own = serverEnv(home, { HOME: join(tmp, "own") });
    expect([own.HOME, own.PIAYN_HOST_HOME]).toEqual([join(tmp, "own"), want]);
    const sources = withHelpers();
    const where = sources.filter((f) => /PIAYN_HOST_HOME["']?\]?\s*[:=](?!=)/.test(testText(f)));
    expect(where.sort()).toEqual(["helpers/server.ts"]);
  }, TREE_LINT_MS);

  test("NO_PI_DIR (Stage 6.4t, D352): a test server's Pi folder is its own HOME's (the server reads it for the masking), never one the developer's PI_CODING_AGENT_DIR names", () => {
    expect(NO_PI_DIR).toEqual({ PI_CODING_AGENT_DIR: undefined });
    const saved = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = join(tmp, "developers-pi");
    try {
      const e = serverEnv(join(tmp, "pi-dir-env", "home"));
      expect(["PI_CODING_AGENT_DIR" in e, e.HOME]).toEqual([false, join(tmp, "pi-dir-env", "home", "test-host-home")]);
      expect(serverEnv(join(tmp, "pi-dir-env", "home"), { PI_CODING_AGENT_DIR: "/own" }).PI_CODING_AGENT_DIR).toBe("/own");
    } finally { if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = saved; }
  });

  test("NO_ENDPOINTS (Stage 4.7q, D229): every test server reaches loopback OpenAI-compatible endpoints only; only tests/endpoints.test.ts names the limit itself", () => {
    expect(NO_ENDPOINTS).toEqual({ PIAYN_ENDPOINT_NET: "loopback" });
    const sources = withHelpers();
    const where = sources.filter((f) => /PIAYN_ENDPOINT_NET["']?\]?\s*[:=](?!=)/.test(testText(f)));
    expect(where.sort()).toEqual(["endpoints.test.ts", "helpers/server.ts"]);
  }, TREE_LINT_MS);

  test("NO_WEB (Stage 12.4g, D637): every test server's web tools refuse every request; only tests/webtools-fetch.test.ts and (Stage 12.4h) tests/webtools-search.test.ts and (12.4l) tests/webtools-renderer.test.ts (no download without a manifest) name the limit themselves", () => {
    expect(NO_WEB).toEqual({ PIAYN_WEB_NET: "off" });
    const where = withHelpers().filter((f) => /PIAYN_WEB_NET["']?\]?\s*[:=](?!=)/.test(testText(f)));
    expect(where.sort()).toEqual(["helpers/server.ts", "webtools-fetch.test.ts", "webtools-renderer.test.ts", "webtools-search.test.ts"]);
  }, TREE_LINT_MS);

  test("(Stage 6.3e) no test names the production server's address or port: nothing keeps a test's command or request off the host's network (no sandbox from wave 6.3 on), so none may point at it", () => {
    // AGENTS.md section 3: the production server listens on that address and port (auth off). Built here, so this file's
    // own text has neither.
    const ADDRESS = ["100", "90", "71", "62"].join("."), PORT = String(8700 + 88);
    const found = (text: string) => [...text.matchAll(new RegExp(`(?<![\\d.])${ADDRESS.replaceAll(".", "\\.")}(?!\\d)|(?<!\\d)${PORT}(?!\\d)`, "g"))].map((m) => m[0]);
    for (const [text, n] of [
      [`curl -s http://${ADDRESS}:${PORT}/api/me`, 2], [`STUB_BASH:curl ${ADDRESS}`, 1], [`["serve", "--port", "${PORT}"]`, 1], [`{ PIAYN_PORT: "${PORT}" }`, 1],
      [`port: ${PORT},`, 1], [`"${PORT}x"`, 1], [`http://127.0.0.1:${PORT}/`, 1], [`1${PORT}`, 0], [`${PORT}9`, 0], [`${ADDRESS}0`, 0], [`1${ADDRESS}`, 0], [ADDRESS.slice(0, -1), 0],
    ] as const) expect([text, found(text).length]).toEqual([text, n]);
    // every text file under tests/ (test files, helpers, e2e.d, fixtures, scripts there; not a binary fixture, nor
    // tests/timings.json: run times in ms, no address) and the package's scripts (the test commands)
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) files.push(p); } };
    walk(join(ROOT, "tests"));
    const bad: string[] = [];
    let seen = 0;
    for (const f of files) {
      if (f === join(ROOT, "tests", "timings.json") || /\.(gz|tgz|png|jpe?g|gif|webp|ico|woff2?|sqlite)$/.test(f)) continue;
      const buf = readFileSync(f);
      if (buf.includes(0)) continue; // (binary)
      seen++;
      const hit = found(buf.toString("utf8"));
      if (hit.length) bad.push(`${f.slice(ROOT.length + 1)}: ${hit.join(", ")}`);
    }
    for (const [name, cmd] of Object.entries(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts as Record<string, string>)) if (found(cmd).length) bad.push(`package.json scripts.${name}`);
    expect(seen).toBeGreaterThan(300); // (the scan reaches tests/helpers, e2e.d and the fixtures)
    expect(files.filter((f) => f.endsWith("helpers/server.ts") || f.includes("/e2e.d/") || f.includes("/fixtures/")).length).toBeGreaterThan(50);
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("(Stage 7.1l) every ProjectRunners a test builds gets a hostHome: without one its commands' HOME is os.homedir(), the real one (git reads the real ~/.gitconfig)", () => {
    // AGENTS.md section 3: tests give the server and its commands no real HOME (6.3a-6.3e). Built here, so this file's
    // own text has no call. A call's arguments run to its balanced ")" (a call written in a template string counts too).
    const NEW = ["new", "ProjectRunners("].join(" ");
    const calls = (text: string) => {
      const out: string[] = [];
      for (let at = text.indexOf(NEW); at >= 0; at = text.indexOf(NEW, at + 1)) {
        let depth = 0, end = at + NEW.length - 1;
        for (; end < text.length; end++) { if (text[end] === "(") depth++; else if (text[end] === ")" && --depth === 0) break; }
        out.push(text.slice(at + NEW.length, end));
      }
      return out;
    };
    const lacking = (text: string) => calls(text).filter((args) => !/\bhostHome\b/.test(args)).length;
    for (const [text, n] of [
      [`${NEW}{ runDir, pgids: join(runDir, "pgids"), helperJs });`, 1], [`${NEW}{ runDir, pgids, helperJs, hostHome, hostEnv: (h) => hostToolEnv(h, {}) });`, 0],
      [`${NEW}{ runDir, helperJs: join(run, "fs-helper.js"), hostHome: d });`, 0], [`${NEW}{ runDir, pgids: join(a, "b") }); x({ hostHome })`, 1],
      [`${NEW}{ runDir })\n${NEW}{ runDir, hostHome })`, 1], [`${NEW}{ hostHomeDir })`, 1], ["no call", 0],
    ] as const) expect([text, lacking(text)]).toEqual([text, n]);
    const files: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile() && /\.(ts|js|mjs)$/.test(e.name)) files.push(p); } };
    walk(join(ROOT, "tests"));
    let seen = 0;
    const bad: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      seen += calls(text).length;
      if (lacking(text)) bad.push(`${f.slice(ROOT.length + 1)}: ${lacking(text)}`);
    }
    expect(seen).toBeGreaterThan(5); // (the scan reaches tests/helpers and the fixtures)
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  // (Stage 7.8g) package.json test runs scripts/test-run.ts: its steps are checked in tests/related-tests.test.ts
});

describe("test projects and fake DOM (Stage 3.0b)", () => {
  // (Stage 10.6g) "on this computer": a command sees this test process as this process sees itself (its start time by
  // ps): the same processes, no namespace of its own (was the pid namespace's /proc link, Linux's only)
  const seesMe = `TZ=UTC0 LC_ALL=C ps -o lstart= -p ${process.pid}`;
  const meSeen = () => { const r = Bun.spawnSync(["/bin/sh", "-c", seesMe]); const out = r.stdout.toString(); expect([r.exitCode, out.trim() !== ""]).toEqual([0, true]); return out; };
  test("testRunner: one project per root (own home, workspace and entry), on this computer, HOME the workspace (Stage 6.4e)", async () => {
    const a = await testRunner(join(tmp, "runner-a"));
    const b = await testRunner(join(tmp, "runner-b"));
    expect([a.home, a.ws, a.helperJs]).toEqual([join(tmp, "runner-a", "runner-home"), join(tmp, "runner-a", "runner-home", "workspace"), join(tmp, "runner-a", "runner-home", "data", "run", "fs-helper.js")]);
    expect(b.ws).not.toBe(a.ws);
    expect(readFileSync(join(a.home, "models.json"), "utf8")).toBe('{"secret":"in-home"}');
    writeFileSync(join(a.ws, "only-a.txt"), "a");
    expect(a.shell(`pwd; cat only-a.txt; echo; echo $HOME; ${seesMe}`).out).toBe(`${a.ws}\na\n${a.ws}\n${meSeen()}`);
    expect(b.shell("cat only-a.txt").code).not.toBe(0); // b's workspace is its own
    expect(existsSync(a.sh) && existsSync(b.sh)).toBe(true);
  }, 30000);

  test("testHostRunner (Stage 6.3d): testRunner's host-mode pair: on this computer in its workspace, a writable HOME of its own, none of the test process's variables; the file helper and the tool env on the host; what its sessions still run is killed with it", async () => {
    const leak = { XDG_RUNTIME_DIR: "/run/user/hostrunner", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/hostrunner/bus", HOST_RUNNER_SECRET: "leaked" };
    const before = Object.fromEntries(Object.keys(leak).map((k) => [k, process.env[k]]));
    Object.assign(process.env, leak); // (as a developer's shell has them, and a server secret)
    let child = 0;
    try {
      const h = await testHostRunner(join(tmp, "host-runner"));
      expect([h.home, h.ws, h.hostHome, h.project.id, h.sh]).toEqual([join(tmp, "host-runner", "host-runner-home"), join(tmp, "host-runner", "host-runner-home", "workspace"), join(tmp, "host-runner", "host-runner-home", "host-home"), HOST_RUNNER_PROJECT, join(h.runDir, "sh", HOST_RUNNER_PROJECT)]);
      const r = h.shell(`${seesMe}; pwd; echo "HOME=$HOME"; touch ~/w && echo wrote; env | cut -d= -f1 | sort | tr "\\n" " "`);
      const [me, pwd, home, wrote, names] = r.out.split("\n");
      expect([r.code, `${me}\n`, pwd, home, wrote]).toEqual([0, meSeen(), h.ws, `HOME=${h.hostHome}`, "wrote"]);
      // (Stage 10.5b) PIAYN_RUN: the runners' marker (src/project-runner.ts)
      expect(names!.trim().split(" ").filter((k) => !["PATH", "HOME", "LANG", "TERM", "TZ", "USER", "LOGNAME", "PIAYN_RUN", "PWD", "SHLVL", "_", "OLDPWD"].includes(k))).toEqual([]);
      expect((await h.run(["bash", "-c", 'echo "$HOME ${HOST_RUNNER_SECRET:-none}"'])).stdout).toBe(`${h.hostHome} none\n`);
      // the file helper on the host: no confinement, "~" is its HOME
      const env: any = h.env();
      expect([(await env.readTextFile(join(h.home, "models.json"), {})).value, (await env.readTextFile("~/w", {})).ok, env.piaynHostMode]).toEqual(['{"secret":"in-home"}', true, true]);
      expect((await h.fsPool.call("readTextFile", [join(h.home, "models.json")])).ok).toBe(true);
      // a background child left by a command whose shell has ended: killed when the entries stop (the scope's afterAll)
      child = Number(h.shell(`sleep 64.${TAG} > /dev/null 2>&1 & echo $!`).out.trim());
      const alive = () => procAlive(child);
      expect([child > 1, alive()]).toEqual([true, true]);
      await h.runners.stop();
      await poll("the background child killed", () => !alive(), { ms: 5000 });
      child = 0;
    } finally {
      if (child) try { process.kill(child, "SIGKILL"); } catch {}
      for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }, 30000);

  test("fake DOM: elements, text escaped by ser, attributes and class in order", () => {
    const el = fakeDoc.createElement("div") as FakeEl;
    el.setAttribute("title", "t");
    el.className = "c";
    el.append("a<b", fakeDoc.createElement("span"));
    expect(el.nodeName).toBe("DIV");
    expect(ser(el)).toBe('<div title="t" class="c">a&lt;b<span></span></div>');
    expect(el.textContent).toBe("a<b");
  });
});

describe("browser (Stage 3.0g)", () => {
  test("findChrome: $CHROME_BIN when it exists, null when it does not (tests/e2e.test.ts then skips)", () => {
    const before = process.env.CHROME_BIN;
    const fake = join(tmp, "fake-chrome");
    writeFileSync(fake, "");
    try {
      process.env.CHROME_BIN = fake;
      expect(findChrome()).toBe(fake);
      process.env.CHROME_BIN = join(tmp, "no-such-chrome");
      expect(findChrome()).toBeNull();
      // (Stage 10.6g) macOS: no name on PATH, the app bundle in /Applications; not on Linux
      delete process.env.CHROME_BIN;
      const app = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", at = (p: string) => p === app;
      expect([findChrome({ platform: "darwin", PATH: tmp, exists: at }), findChrome({ platform: "linux", PATH: tmp, exists: at }), findChrome({ platform: "darwin", PATH: tmp, exists: () => false })]).toEqual([app, null, null]);
    } finally {
      if (before === undefined) delete process.env.CHROME_BIN; else process.env.CHROME_BIN = before;
    }
  });

  test("snapWrapped: a snap Chromium is not picked from PATH (its private /tmp hides the profile)", () => {
    const dir = join(tmp, "snapcheck");
    mkdirSync(dir);
    const w = (name: string, body: string) => { writeFileSync(join(dir, name), body); return join(dir, name); };
    expect(snapWrapped("/snap/bin/chromium")).toBe(true); // by path, without touching the disk
    const snapBin = w("snap", "");
    symlinkSync(snapBin, join(dir, "chromium-link"));
    expect(snapWrapped(join(dir, "chromium-link"))).toBe(true); // /snap/bin/chromium -> /usr/bin/snap
    expect(snapWrapped(w("chromium-browser", "#!/bin/sh\nexec /snap/bin/chromium \"$@\"\n"))).toBe(true); // Ubuntu's transitional script
    expect(snapWrapped(w("google-chrome", "#!/bin/bash\nexec -a \"$0\" \"$HERE/chrome\" \"$@\"\n"))).toBe(false); // Chrome's own wrapper
    expect(snapWrapped(w("chromium", "\x7fELF..."))).toBe(false);
    expect(snapWrapped(join(dir, "missing"))).toBe(false);
  });

  // (Stage 10.6aj) macOS's runner under load: Chrome went on with the shutdown Browser.close started past 2 s, and the
  // SIGTERM after it (the same shutdown asked again) did not end it in 1.5 s more; tests/e2e.test.ts's afterAll (bun's
  // 5 s, its servers' stop after the close) ran out. A Chrome stand-in that answers DevTools, never ends on
  // Browser.close and ignores SIGTERM (writing down that it came): close() kills it without a SIGTERM, the profile goes
  test("launchBrowser's close (Stage 10.6aj): a Chrome that does not end on Browser.close is killed after CLOSE_MS, no SIGTERM first, its profile removed", async () => {
    const dir = join(tmp, "slow-chrome"), temp = join(dir, "tmp");
    mkdirSync(temp, { recursive: true });
    const script = join(dir, "chrome.ts"), bin = join(dir, "chrome"), term = join(dir, "term");
    writeFileSync(script, `import { writeFileSync } from "node:fs";
const profile = process.argv.find((a) => a.startsWith("--user-data-dir="))!.slice(16);
process.on("SIGTERM", () => writeFileSync(${JSON.stringify(term)}, "TERM"));
const srv = Bun.serve({ hostname: "127.0.0.1", port: 0,
  fetch(req, s) { if (new URL(req.url).pathname === "/json/list") return Response.json([{ type: "page", webSocketDebuggerUrl: \`ws://127.0.0.1:\${s.port}/page\` }]); return s.upgrade(req) ? undefined : new Response("", { status: 404 }); },
  websocket: { message(ws, m) { ws.send(JSON.stringify({ id: JSON.parse(String(m)).id, result: {} })); } } });
writeFileSync(profile + "/DevToolsActivePort", srv.port + "\\n/devtools/browser/x\\n");
`);
    writeFileSync(bin, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@"\n`, { mode: 0o755 });
    const was = process.env.TMPDIR;
    process.env.TMPDIR = temp;
    let b: Browser | undefined;
    try { b = await launchBrowser(bin, [], 10_000); } finally { if (was === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = was; }
    expect(await b.page.send("Runtime.evaluate", { expression: "1" })).toEqual({});
    const t0 = Date.now();
    await b.close();
    const took = Date.now() - t0;
    expect({ term: existsSync(term), left: readdirSync(temp) }).toEqual({ term: false, left: [] });
    expect(took).toBeGreaterThanOrEqual(CLOSE_MS - 50);
    expect(took).toBeLessThan(CLOSE_MS + 2000); // (before: 2 s, SIGTERM, 1.5 s, SIGKILL)
  }, 20_000);

  const chrome = findChrome();
  // one Chrome for the tests below (launched by the first that runs, closed after the describe)
  let browser: Promise<Browser> | undefined;
  const shared = () => (browser ??= launchBrowser(chrome!));
  afterAll(async () => { if (browser) await (await browser).close(); });
  test.skipIf(!chrome)("launchBrowser (Stage 3.6c): Chrome's navigation rate limit is off: 250 history writes in a row all land (with it, Chrome drops those after the 200th in 10 s without an error, and the e2e run crossed it)", async () => {
    const { page } = await shared();
    await page.send("Page.navigate", { url: "data:text/html,<p>history" });
    await page.until(`location.protocol === "data:" && document.readyState === "complete"`, "the data: page");
    expect(await page.eval(`(() => { for (let i = 0; i < 250; i++) { history.replaceState({ i }, ""); if (!history.state || history.state.i !== i) return i; } return 250; })()`)).toBe(250);
    expect(page.errors).toEqual([]);
  }, E2E_STEP_MS); // launchBrowser waits up to 15 s for a cold start; bun's default 5 s would fail with a bare timeout
  // (Stage 3.7r) a TMPDIR too long for Chrome's 107-byte singleton socket path: Chrome still starts (it gets /tmp; it
  // hung before). (Stage 6.6h) Chrome writes ~/.pki/nssdb, ~/.config/google-chrome/Crash Reports, ~/.cache/fontconfig
  // and ~/.local/share/applications into its HOME: that was this process's, the developer's own (and /tmp's when unset).
  // (Stage 11.4g: one Chrome for both, was two)
  test.skipIf(!chrome)("launchBrowser (Stage 3.7r, 6.6h): a TMPDIR too long for Chrome's singleton socket still starts it; Chrome has a HOME of its own: nothing in this process's HOME, XDG folders or TMPDIR, its own gone after close", async () => {
    const mine = join(tmp, "caller-home"), xdg = join(tmp, "caller-xdg"), long = join(tmp, `t${"x".repeat(Math.max(1, 120 - tmp.length))}`);
    for (const d of [mine, xdg, long]) mkdirSync(d, { recursive: true });
    expect(Buffer.byteLength(join(long, ".com.google.Chrome.XXXXXX", "SingletonSocket"))).toBeGreaterThan(107);
    const keys = ["HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "TMPDIR"] as const;
    const was = keys.map((k) => process.env[k]);
    Object.assign(process.env, { HOME: mine, XDG_CONFIG_HOME: join(xdg, "config"), XDG_CACHE_HOME: join(xdg, "cache"), TMPDIR: long });
    let b: Browser | undefined;
    try {
      b = await launchBrowser(chrome!, [], 8000);
      expect(await b.page.eval("1 + 1")).toBe(2);
      await b.page.send("Page.navigate", { url: "data:text/html,<p>home</p>" });
      await b.page.until(`document.readyState === "complete" && !!document.querySelector("p")`, "the data: page");
    } finally {
      keys.forEach((k, i) => { if (was[i] === undefined) delete process.env[k]; else process.env[k] = was[i]; });
      await b?.close();
    }
    // (before: .pki, .local in HOME, google-chrome and fontconfig in the XDG folders; the profile and Chrome's HOME, in
    // TMPDIR, gone with close; nothing of Chrome's left under the long TMPDIR)
    expect([readdirSync(mine), readdirSync(xdg), readdirSync(long)]).toEqual([[], [], []]);
  }, E2E_STEP_MS);
  test.skipIf(!chrome)("pruneHistory (Stage 5.4p): the history emptied also while a Back is under way (Chrome refuses that moment: \"History cannot be pruned\", freshSession's flake)", async () => {
    const { page } = await shared();
    // (Stage 6.6k) the traversal is held under way: Back to /a, whose document the server answers only once let go (no
    // back/forward cache for it: an unload handler; no-store). It raced a same-document Back to the call before, and
    // with this file's Chrome on bound cores busy with other work no try of ten met it once in 15 runs (refused 0). No
    // favicon (its request, made after a load, went out after the step's about:blank, from an opaque origin to loopback:
    // a console error that the later tests' checks met). (Stage 10.6b) Chrome 158 allows no unload handler unless the
    // document's Permissions-Policy does ("Permissions policy violation: unload is not allowed in this document", a
    // console line the later tests' checks met; the handler ignored, the page went into the cache and Back made no
    // request): the documents allow it for themselves.
    let hold = false, held = false, release = () => {};
    const doc = (s: string) => new Response(`<link rel="icon" href="data:,"><p>${s}</p><script>addEventListener("unload", () => {})</script>`, { headers: { "content-type": "text/html", "cache-control": "no-store", "permissions-policy": "unload=(self)" } });
    const srv = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      fetch: async (req) => {
        const p = new URL(req.url).pathname;
        if (p === "/a" && hold) { held = true; await new Promise<void>((r) => { release = r; }); }
        return p === "/a" || p === "/b" ? doc(p) : new Response(null, { status: 204 });
      },
    });
    try {
      for (const p of ["/a", "/b"]) {
        await page.send("Page.navigate", { url: `http://127.0.0.1:${srv.port}${p}` });
        await page.until(`location.pathname === ${JSON.stringify(p)} && document.readyState === "complete"`, p);
      }
      hold = true;
      await page.eval(`history.back()`);
      await poll("Back's request for /a, held", () => held);
      // the bare call is refused while the traversal is under way; pruneHistory tries again until it is not
      expect(await page.send("Page.resetNavigationHistory", {}).then(() => "pruned", (e) => String(e))).toContain("History cannot be pruned");
      let pruned = false;
      const pruning = pruneHistory(page).then(() => { pruned = true; });
      expect(await steady("pruneHistory, while Back is under way", () => pruned, 300)).toBe(false);
      release();
      await pruning;
      expect([await page.eval(`location.pathname`), (await page.send("Page.getNavigationHistory", {})).entries.length]).toEqual(["/a", 1]);
    } finally {
      release();
      await page.send("Page.navigate", { url: "about:blank" });
      await page.until(`location.href === "about:blank" && document.readyState === "complete"`, "about:blank");
      srv.stop(true);
    }
    expect(page.errors).toEqual([]);
  }, E2E_STEP_MS);
  test.skipIf(!chrome)("viewport (Stage 5.9a): after a size change it waits for the page's late resize and its media query change (innerWidth alone does not); an unchanged size waits for no resize", async () => {
    const { page } = await shared();
    // the page's listeners get the trusted resize and the media query change of its rendering update 400 ms late, in
    // one task: as after a tab's first phone emulation in headless Chrome (1.3-1.6 s, Stage 5.8c)
    const html = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><script>
      let pending = null; const queued = [], mq = matchMedia("(max-width: 899px)"); window.seen = [];
      addEventListener("resize", (e) => { if (!e.isTrusted) return; e.stopImmediatePropagation(); pending ??= setTimeout(() => { pending = null; dispatchEvent(new Event("resize")); for (const f of queued.splice(0)) f(); }, 400); }, true);
      addEventListener("resize", () => seen.push("resize " + innerWidth));
      mq.addEventListener("change", () => { const f = () => seen.push("phone " + mq.matches); if (pending) queued.push(f); else f(); });
    </script><p>sizes</p>`;
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(html, { headers: { "content-type": "text/html" } }) });
    const phone = { width: 390, height: 844, deviceScaleFactor: 1, mobile: true };
    try {
      await page.send("Page.navigate", { url: `http://127.0.0.1:${srv.port}/` });
      await page.until(`location.protocol === "http:" && document.readyState === "complete" && window.seen`, "the page");
      const own = await page.eval<number>("innerWidth");
      // the old wait: innerWidth is 390 at once, the page has seen nothing yet
      await page.send("Emulation.setDeviceMetricsOverride", phone);
      await page.until("innerWidth === 390", "390 px");
      expect(await page.eval("seen")).toEqual([]);
      await page.until("seen.length === 2", "the late resize");
      expect(await page.eval("seen.splice(0)")).toEqual(["resize 390", "phone true"]);
      // viewport(): back, and to a phone again, each seen in full when it returns (the until after it too)
      await viewport(page, null, { until: `innerWidth === ${own}`, what: "its own width" });
      expect(await page.eval("seen.splice(0)")).toEqual([`resize ${own}`, "phone false"]);
      await viewport(page, phone);
      expect(await page.eval("seen.splice(0)")).toEqual(["resize 390", "phone true"]);
      await viewport(page, phone); // (the same size: no resize to wait for)
      await viewport(page, null);
      await viewport(page, null);
      expect(await page.eval("seen")).toEqual([`resize ${own}`, "phone false"]);
      await expect(viewport(page, null, { until: "false", what: "never", ms: 200 })).rejects.toThrow(`the viewport at the window's own size (${own}x`);
    } finally {
      await page.send("Emulation.clearDeviceMetricsOverride", {});
      await page.send("Page.navigate", { url: "about:blank" });
      await page.until(`location.href === "about:blank" && document.readyState === "complete"`, "about:blank");
      srv.stop(true);
    }
    expect(page.errors).toEqual([]);
  }, E2E_STEP_MS);
  test.skipIf(!chrome)("leave (Stage 5.9b): the page stays while its manifest fetch is under way (a bare Page.reload goes at once), then goes, and leave returns on the new document", async () => {
    const { page } = await shared();
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => {
      const p = new URL(req.url).pathname;
      return p === "/m.webmanifest" ? new Response('{"name":"m"}', { headers: { "content-type": "application/manifest+json" } })
        : new Response(`<!doctype html><link rel="manifest" href="/m.webmanifest"><p>${p}</p>`, { headers: { "content-type": "text/html" } });
    } });
    const at = (p: string) => `http://127.0.0.1:${srv.port}${p}`;
    const hold = await holdRequests(page, "*/m.webmanifest");
    try {
      await page.send("Page.navigate", { url: at("/a") });
      await hold.paused(1);
      await page.until(`location.pathname === "/a" && document.readyState === "complete"`, "/a, its manifest fetch held");
      // the old way: a bare reload leaves at once, the fetch still held
      await page.eval(`window.__mark = 1`);
      await page.send("Page.reload", {});
      await page.until(`window.__mark === undefined && document.readyState === "complete"`, "/a again, at once");
      await hold.paused(2);
      // leave(): the page stays while the fetch is held; once let go it goes, and leave returns on the new document
      await page.eval(`window.__mark = 1`);
      const going = leave(page, at("/b"));
      going.catch(() => {}); // (awaited below)
      expect(await steady("the page while its manifest fetch is held", () => page.eval<boolean>(`window.__mark === 1`), 300)).toBe(true);
      await hold.release(2);
      await going;
      expect(await page.eval(`[window.__mark === undefined, location.pathname]`)).toEqual([true, "/b"]);
      // nothing held: a reload goes as soon as the fetch is done
      await page.until(`document.readyState === "complete"`, "/b loaded");
      await page.eval(`window.__mark = 1`);
      await leave(page);
      expect(await page.eval(`[window.__mark === undefined, location.pathname]`)).toEqual([true, "/b"]);
    } finally {
      await hold.release(Math.max(1, hold.ids.length), 500).catch(() => {});
      await page.send("Page.navigate", { url: "about:blank" });
      await page.until(`location.href === "about:blank" && document.readyState === "complete"`, "about:blank");
      srv.stop(true);
    }
    expect(page.errors).toEqual([]);
  }, E2E_STEP_MS);
  test.skipIf(!chrome)("Page.key (Stage 3.5x): text is what the keyDown types (a letter; \"\\r\" with Enter submits an <input>'s form); without it only key handlers see the press", async () => {
    const { page } = await shared();
    // (Stage 10.6g) a document of its own, loaded (on the mac runner the shared page's about:blank lost the form after
    // the first key press: a document that was still being replaced)
    await page.send("Page.navigate", { url: "data:text/html,<p>keys" });
    await page.until(`location.protocol === "data:" && document.readyState === "complete"`, "the data: page");
    await page.eval(`document.body.innerHTML = '<form><input id="in"></form>'; window.seen = []; document.forms[0].addEventListener("submit", (e) => { e.preventDefault(); seen.push("submit"); }); document.getElementById("in").addEventListener("keydown", (e) => seen.push(e.key)); document.getElementById("in").focus(); true`);
    await page.key("a", "KeyA", 65);
    expect(await page.eval(`[document.getElementById("in").value, seen.join()]`)).toEqual(["", "a"]); // seen, not typed
    await page.key("a", "KeyA", 65, "a");
    await page.key("Enter", "Enter", 13);
    expect(await page.eval(`[document.getElementById("in").value, seen.join()]`)).toEqual(["a", "a,a,Enter"]); // no submit without text
    await page.key("Enter", "Enter", 13, "\r");
    await page.until(`seen.includes("submit")`, "the form's submit");
    expect(await page.eval(`[document.getElementById("in").value, seen.join()]`)).toEqual(["a", "a,a,Enter,Enter,submit"]);
    expect(page.errors).toEqual([]);
  }, E2E_STEP_MS);
  test.skipIf(!chrome)("page.eval (Stage 9.2d): a .then() promise that settles while a microtask ahead of the wait allocates is still its value (Runtime.evaluate's awaitPromise held it weakly: \"Promise was collected\", 10 of 10 here, teams 3.6a once); objects by value, a rejection and a throw name the expression", async () => {
    const { page } = await shared();
    // (the fulfilled promise is held by nothing between its settling and the inspector's reaction job; the queued
    // microtask's allocation brings a major GC into that gap, as an app's work under load did)
    const late = `new Promise((r) => setTimeout(r, 5)).then(() => { queueMicrotask(() => { let keep = []; for (let i = 0; i < 40; i++) { keep.push(new Array(250000).fill(i)); if (keep.length > 4) keep.shift(); } }); return 7; })`;
    const got: unknown[] = [];
    for (let i = 0; i < 10; i++) got.push(await page.eval(late).catch((e: Error) => e.message.slice(0, 60)));
    expect(got).toEqual(Array(10).fill(7));
    expect(await page.eval(`[1, { a: [2] }, "s", null]`)).toEqual([1, { a: [2] }, "s", null]);
    expect(await page.eval(`Promise.resolve({ b: 1 })`)).toEqual({ b: 1 });
    expect([await page.eval(`undefined`), await page.eval(`1 + 1`), await page.eval(`window.__e2eX = 3; __e2eX * 2`)]).toEqual([undefined, 2, 6]);
    expect(await page.eval(`Promise.reject(new Error("boom"))`).catch((e: Error) => e.message)).toStartWith(`eval Promise.reject(new Error("boom")): Error: boom`);
    expect(await page.eval(`(() => { throw new TypeError("t"); })()`).catch((e: Error) => e.message)).toStartWith(`eval (() => { throw new TypeError("t"); })(): TypeError: t`);
    await page.until(`globalThis.__e2eHeld.size === 0`, "the held promises let go");
    expect(page.errors).toEqual([]); // (the rejection handled: no "Uncaught (in promise)")
  }, E2E_STEP_MS);
  test.skipIf(!chrome)("page.events (Stage 4.8b): a crashed renderer is recorded with its time, and a navigation brings the page back (what runStep's report and clean-up rely on)", async () => {
    const { page } = await shared();
    const before = page.events.length;
    // (Stage 12.8d) the renderer ends itself by chrome://kill (a SIGTERM to itself), not Page.crash: Page.crash's crash is
    // a hardware exception that Chrome's crash handler (chrome_crashpad_handler) takes first, writing a minidump, and the
    // renderer stays in its exit until that is done (macOS runner: state "U<E" while the handler ran at 34–57 % CPU, the
    // notice 0.73 s after vs chrome://kill's 0.24 s, CI run 50698987738; with the handler stopped on Linux: no notice in
    // 5 s, chrome://kill's in 20 ms). On a macOS VM 2 minutes up at load 34 the handler took over a minute: no notice in
    // 5 s, and the dead page answered nothing until Chrome closed (holdRequests next: 60 s, run 50697394116). What is
    // tested is the page's side (Inspector.targetCrashed for a renderer gone, page.events, a navigation back), the same
    // for a killed renderer; Linux's core-dump wait (Stage 10.6b, launchBrowser's ulimit) was the same kind of delay
    void page.send("Page.navigate", { url: "chrome://kill" }).catch(() => {}); // (its renderer goes before it loads)
    const end = Date.now() + 5000;
    while (!page.events.slice(before).some((e) => e.endsWith("the page's renderer crashed")) && Date.now() < end) await Bun.sleep(20);
    expect(page.events.slice(before).map((e) => e.replace(/^\S+ /, ""))).toContain("the page's renderer crashed");
    expect(page.events.at(-1)).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z /);
    await page.send("Page.navigate", { url: "about:blank" });
    await page.until(`document.readyState === "complete"`, "the page back after the crash");
    expect(await page.eval("1 + 1")).toBe(2);
  }, E2E_STEP_MS);
  test.skipIf(!chrome)("holdRequests (Stage 4.8c): a held stream let go right as its request starts still opens, load after load (Fetch.disable at that moment left some hung for good)", async () => {
    const { page } = await shared();
    // a page that opens an event stream at once; the stream says "hi" and ends (no reconnect for 10 minutes: a stream
    // left open would hold one of Chrome's 6 connections to the host after the page has gone, a continued request is not
    // ended by the next navigation at once)
    const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => new URL(req.url).pathname === "/sse"
      ? new Response("retry: 600000\ndata: hi\n\n", { headers: { "content-type": "text/event-stream" } })
      : new Response(`<script>new EventSource("/sse?" + location.search.slice(1)).onmessage = (e) => { window.got = e.data; };</script>`, { headers: { "content-type": "text/html" } }) });
    let hold: Awaited<ReturnType<typeof holdRequests>> | null = null, released: Promise<void> | null = null;
    // the release goes out the moment the stream's request starts: before Chrome has paused it, most loads
    const off = page.on("Network.requestWillBeSent", (p) => { if (p.request.url.includes("/sse?") && hold) released ??= hold.release(); });
    await page.send("Network.enable", {});
    try {
      for (let i = 0; i < 15; i++) {
        hold = await holdRequests(page, "*/sse?*");
        released = null;
        await page.send("Page.navigate", { url: `http://127.0.0.1:${srv.port}/?${i}` });
        await page.until(`window.got === "hi" && location.search === "?${i}"`, `load ${i}'s stream`, 4000);
        await released;
        expect(hold.ids.length).toBe(1);
      }
    } finally {
      off();
      await page.send("Network.disable", {});
      await page.send("Fetch.disable", {});
      srv.stop(true);
    }
    expect(page.errors).toEqual([]);
  }, 60_000);
});

describe("e2e step recovery (Stage 4.8b)", () => {
  // a stand-in for the CDP page: records what it was sent
  const fakePage = () => {
    const sent: string[] = [];
    const page: Page = {
      errors: [], events: [],
      send: async (method) => { sent.push(method); return {}; },
      eval: async (expr) => (expr.startsWith("!!(") ? true : expr === "[location.href, document.readyState, (history.state && history.state.piaynLayers) || 0]" ? ["about:blank", "complete", 0] : 1),
      until: async () => {},
      key: async () => {},
      on: () => () => {},
    };
    return { page, sent };
  };

  test("guardPage: the page's calls pass until end(); then every call (until's loop too) refuses; errors and events are the page's", async () => {
    const { page, sent } = fakePage();
    const g = guardPage(page);
    expect(g.page.errors).toBe(page.errors);
    expect(g.page.events).toBe(page.events);
    expect(await g.page.eval("x")).toBe(1);
    await g.page.until("x", "x");
    await g.page.send("Page.reload");
    expect(sent).toEqual(["Page.reload"]);
    g.end();
    for (const call of [() => g.page.eval("x"), () => g.page.send("Page.reload"), () => g.page.key("a", "KeyA", 65), () => g.page.until("x", "x")]) await expect(call()).rejects.toThrow("a late page call refused");
    expect(sent).toEqual(["Page.reload"]);
  });

  test("runStep's page errors (Stage 4.8f): an error fails the step it came in (a late one: the step under way), once; the steps after it start with none", async () => {
    const { page } = fakePage();
    const none = { base: "http://127.0.0.1:1", log: () => "" } as unknown as Srv; // (the report's server checks fail at once)
    const ctx = { page, srv: none, fragSrv: none, tmp, projDir: tmp, sid: "1" } as E2ECtx;
    const quiet = console.error;
    console.error = () => {};
    try {
      await runStep(ctx, "a: clean", async () => {}, 1000);
      // an error that comes in during a step that checks nothing fails that step
      await expect(runStep(ctx, "a: stray", async (cx) => { cx.page.errors.push("log (network): 404 /api/sessions/9/changes"); }, 1000)).rejects.toThrow("page errors during this step (1)");
      expect(page.errors).toEqual([]);
      // the steps after it: their own checks see none, and they pass
      await runStep(ctx, "b: checks", async (cx) => { expect(cx.page.errors).toEqual([]); }, 1000);
      // one that came in between two steps lands on the next; a step that fails on its own takes its errors too
      page.errors.push("late");
      await expect(runStep(ctx, "b: fails", async () => { throw new Error("its own"); }, 1000)).rejects.toThrow("its own");
      expect(page.errors).toEqual([]);
      // (the recovery's own, taken at the module boundary)
      page.errors.push("aborted by the reset");
      expect(takeErrors(page, "b: fails (its recovery)")).toEqual(["aborted by the reset"]);
      await runStep(ctx, "c: clean", async (cx) => { expect(cx.page.errors).toEqual([]); }, 1000);
      expect(reportedErrors(page)).toEqual(["a: stray: log (network): 404 /api/sessions/9/changes", "b: fails: late", "b: fails (its recovery): aborted by the reset"]);
      expect(reportedErrors(guardPage(page).page)).toBe(reportedErrors(page)); // (a step's guarded page: the same record)
    } finally { console.error = quiet; }
  });

  test("runStep's emulation (Stage 6.2s): a failed step's device and touch emulation is undone at once (its own finally, a late page call, is refused); a step that passes leaves it to its own finally", async () => {
    const { page, sent } = fakePage();
    const none = { base: "http://127.0.0.1:1", log: () => "" } as unknown as Srv;
    const ctx = { page, srv: none, fragSrv: none, tmp, projDir: tmp, sid: "1" } as E2ECtx;
    const quiet = console.error;
    console.error = () => {};
    try {
      await runStep(ctx, "a: passes", async (cx) => { await cx.page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await cx.page.send("Emulation.clearDeviceMetricsOverride", {}); }, 1000);
      expect(sent).toEqual(["Emulation.setDeviceMetricsOverride", "Emulation.clearDeviceMetricsOverride"]);
      sent.length = 0;
      // a step that runs out of time at a phone's size (it ends only once runStep gave up on it): its finally's late
      // call is refused, runStep undoes what it set
      let late: unknown, release = () => {};
      const hung = new Promise<void>((r) => { release = r; });
      await expect(runStep(ctx, "a: runs over", async (cx) => {
        await cx.page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await cx.page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
        try { await hung; } finally { try { await cx.page.send("Emulation.clearDeviceMetricsOverride", {}); late = "ran"; } catch (e: any) { late = e.message; } }
      }, 300)).rejects.toThrow("the step did not finish in 300 ms");
      release();
      for (const end = Date.now() + 3000; late === undefined && Date.now() < end;) await Bun.sleep(20);
      expect(String(late)).toContain("a late page call refused");
      // (Stage 10.6n) the OS's media settings back to OS_MEDIA too (a step that asked for reduced motion and failed)
      expect(sent).toEqual(["Emulation.setDeviceMetricsOverride", "Emulation.setTouchEmulationEnabled", "Emulation.clearDeviceMetricsOverride", "Emulation.setTouchEmulationEnabled", "Emulation.setEmulatedMedia"]);
      // one that throws: the same, nothing else (no navigation, no Fetch: the module's next steps see its page)
      sent.length = 0;
      await expect(runStep(ctx, "a: throws", async () => { throw new Error("its own"); }, 1000)).rejects.toThrow("its own");
      expect(sent).toEqual(["Emulation.clearDeviceMetricsOverride", "Emulation.setTouchEmulationEnabled", "Emulation.setEmulatedMedia"]);
    } finally { console.error = quiet; }
  });

  // (Stage 6.6j) wave 6.5's e2e push step failed once on a GET /changes 500 that nothing explained: the server and its
  // log went with the run
  test("serverErrors and runStep's report (Stage 6.6j): a server's 500s, from its log, in a failed step's report", async () => {
    const log = "2026-12-01T10:00:00.000Z piayn listening\n2026-12-01T10:00:01.000Z request error: not a folder in the project: undefined\n" +
      "2026-12-01T10:00:02.000Z session 7: changes: git status failed: fatal: unable to read tree\n2026-12-01T10:00:03.000Z session 7: deleted\n";
    expect([serverErrors("piayn listening\n"), serverErrors(log), serverErrors(log, 1)]).toEqual(["none",
      JSON.stringify(["2026-12-01T10:00:01.000Z request error: not a folder in the project: undefined", "2026-12-01T10:00:02.000Z session 7: changes: git status failed: fatal: unable to read tree"]),
      JSON.stringify(["2026-12-01T10:00:02.000Z session 7: changes: git status failed: fatal: unable to read tree"])]);
    const { page } = fakePage();
    const srv = { base: "http://127.0.0.1:1", log: () => "" } as unknown as Srv, frag = { base: "http://127.0.0.1:1", log: () => log } as unknown as Srv;
    const said: string[] = [], quiet = console.error;
    console.error = (...a: unknown[]) => { said.push(a.map(String).join(" ")); };
    try {
      await expect(runStep({ page, srv, fragSrv: frag, tmp, projDir: tmp, sid: "1" } as E2ECtx, "a: 500", async (cx) => { cx.page.errors.push("log (network): Failed to load resource: the server responded with a status of 500 ()"); }, 1000)).rejects.toThrow("page errors during this step (1)");
    } finally { console.error = quiet; }
    expect(said.join("\n")).toContain(`[e2e]   500s in the logs: main none; fragment ${serverErrors(log)}`);
  });

  test("lagSummary: the lag probe's lines in a server log", () => {
    expect(lagSummary("piayn listening\n")).toBe("no event-loop stall of 200 ms or more");
    expect(lagSummary("piayn listening\npiayn-lag 250 ms at 2026-11-03T09:00:00.100Z\nx\npiayn-lag 1200 ms at 2026-11-03T09:00:05.250Z\n")).toBe("2 event-loop stalls of 200 ms or more, worst 1200 ms; last: 250 ms at 09:00:00.100, 1200 ms at 09:00:05.250");
  });

  test("a failed step's clean-up: a run left waiting for a provider's limit closes the stub model for every session (4.7v's cascade after limits); recoverAfterFailure stops it and drops the gate, and the next session is answered; runStep's own deadline ends a step that runs over and refuses its late page calls", async () => {
    const s = await startServer({ home: join(tmp, "recover"), env: { HOME: testHome }, seedProject: true, lagProbe: true });
    try {
      const c = client(s.base);
      const session = async () => String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
      const a = await session();
      expect((await c.post(`/api/sessions/${a}/messages`, { text: `STUB_LIMIT:${JSON.stringify({ until: Date.now() + 15 * 60_000 })}` })).status).toBe(202);
      for (const end = Date.now() + 10_000; !(await serverActivity(s)).limited.includes(a);) { if (Date.now() > end) throw new Error("the run never waited"); await Bun.sleep(50); }
      // the gate is the stub model's: another session's request parks behind it
      const b = await session();
      expect((await c.post(`/api/sessions/${b}/messages`, { text: "parked" })).status).toBe(202);
      for (const end = Date.now() + 10_000; !(await serverActivity(s)).limited.includes(b);) { if (Date.now() > end) throw new Error("the second run never parked"); await Bun.sleep(50); }
      const { page, sent } = fakePage();
      const ctx = { page, srv: s, fragSrv: s, tmp, projDir: tmp, sid: a } as E2ECtx;
      const said = await recoverAfterFailure(ctx);
      expect(said).toContain("stopped");
      expect(said).toContain("limit gates dropped");
      expect(said).not.toContain("still going");
      expect(sent).toEqual(["Emulation.clearDeviceMetricsOverride", "Emulation.setTouchEmulationEnabled", "Emulation.setEmulatedMedia", "Fetch.disable", "Page.navigate"]); // (media: Stage 10.6n)
      expect(await serverActivity(s)).toEqual({ busy: [], limited: [] });
      expect((await c.get("/api/limits")).j.hours).toBe(6); // (back where it was)
      const d = await session();
      expect((await c.post(`/api/sessions/${d}/messages`, { text: "after" })).status).toBe(202);
      expect((await waitReply(c, d, "stub reply: after")).text).toContain("stub reply: after");
      expect(s.log()).toContain("piayn listening"); // (the probe's preload did not get in the way of the start)

      // runStep: a step past its timeout fails at its own deadline (bun's is E2E_RECOVER_MS later), the report and the
      // clean-up run, and the step's late page call is refused
      let late: unknown;
      const t0 = Date.now();
      const quiet = console.error;
      console.error = () => {};
      try {
        // (Stage 7.9e: a 300 ms step limit and a 600 ms step; were 1000 and 1500)
        await expect(runStep(ctx, "x: a slow step", async (cx) => { await Bun.sleep(600); try { await cx.page.eval("late"); late = "ran"; } catch (e: any) { late = e.message; } }, 300)).rejects.toThrow("the step did not finish in 300 ms");
      } finally { console.error = quiet; }
      expect(Date.now() - t0).toBeLessThan(300 + E2E_RECOVER_MS);
      for (const end = Date.now() + 3000; late === undefined && Date.now() < end;) await Bun.sleep(20);
      expect(String(late)).toContain("a late page call refused");
      await runStep(ctx, "x: a quick step", async (cx) => { expect(await cx.page.eval("y")).toBe(1); }, 1000);
    } finally { await s.stop(); }
  }, 60_000);
});

describe("browser e2e step modules (Stage 3.3b)", () => {
  // `src` with every comment and the inside of every string, template and regex literal blanked (newlines kept), so prose
  // in a comment or a step name is not code; a template's `${…}` stays code. A `/` after a name, `)` or `]` is division.
  const codeText = (src: string) => {
    let out = "", q = "", prev = "";
    const holes: number[] = []; // brace depth of each open template `${`
    for (let i = 0; i < src.length; i++) {
      const c = src[i]!, blank = (n: number) => { for (let k = 0; k < n; k++) out += src[i + k] === "\n" ? "\n" : " "; i += n - 1; };
      if (q === "//") { if (c === "\n") { q = ""; out += c; } else out += " "; continue; }
      if (q === "/*") { if (c === "*" && src[i + 1] === "/") { q = ""; blank(2); } else blank(1); continue; }
      if (q === "/" || q === "[") { // a regex literal, `[` = inside a character class
        if (c === "\\") blank(2); else if (q === "[" && c === "]") { q = "/"; out += " "; } else if (q === "/" && c === "[") { q = "["; out += " "; }
        else if (q === "/" && c === "/") { q = ""; out += c; prev = c; } else blank(1);
        continue;
      }
      if (q) { // a string or template
        if (c === "\\") blank(2); else if (c === q) { q = ""; out += c; prev = c; }
        else if (q === "`" && c === "$" && src[i + 1] === "{") { holes.push(0); q = ""; out += "${"; i++; prev = "{"; } else blank(1);
        continue;
      }
      if (c === "/" && src[i + 1] === "/") { q = "//"; blank(2); continue; }
      if (c === "/" && src[i + 1] === "*") { q = "/*"; blank(2); continue; }
      if (c === "/" && !/[\w$)\]]/.test(prev)) { q = "/"; out += c; continue; }
      if (c === '"' || c === "'" || c === "`") q = c;
      else if (holes.length && c === "{") holes[holes.length - 1]!++;
      else if (holes.length && c === "}") { if (holes[holes.length - 1] === 0) { holes.pop(); q = "`"; } else holes[holes.length - 1]!--; }
      out += c;
      if (!/\s/.test(c)) prev = c;
    }
    return out;
  };
  // The calls a module must not make (they would register outside the browser describe or start something at load),
  // in code only (codeText); a method of that name (`/x/.test(s)`) is not one.
  const forbidden = (src: string) => [...codeText(src).matchAll(/(?<![.\w$])(test|it|describe|beforeAll|afterAll|beforeEach|afterEach|startServer|spawnServe|launchBrowser|tmpHome|freePort)\b(?:\.\w+)?\s*\(/g)].map((m) => m[1]);
  // (README rule 12, Stage 5.9a) a module changes the page's size through viewport() (it waits for the resize event and
  // the frames after it), never by the Emulation commands themselves; incoming.ts keeps its own wait (Stage 5.8c)
  const sendsSize = (src: string) => /["'`]Emulation\.(?:set|clear)DeviceMetricsOverride["'`]/.test(src);
  const OWN_SIZE_WAIT = new Set(["incoming.ts"]);
  // (README rule 14, Stage 5.9b) a module leaves its page through leave() (the manifest fetch first, then the new document)
  const leavesPage = (src: string) => /["'`]Page\.(?:reload|navigate)["'`]/.test(src);
  // (README rule 15, Stage 10.6n) a module sets the OS's media settings through osMedia() (`features: []` would be the
  // OS's own again: a Mac's Reduce motion / transparency)
  const setsMedia = (src: string) => /["'`]Emulation\.setEmulatedMedia["'`]/.test(src);

  test("tests/e2e.d: every module loads with a valid shape (steps named once, serverEnv without conflicts), starts with freshSession, calls no test() / server / Chrome and takes only expect from bun:test", () => {
    for (const [s, want] of [["test(\"x\", () => {});", ["test"]], ["describe.skip(\"x\", f)", ["describe"]], ["await startServer({})", ["startServer"]], ["/^#\\d+$/.test(location.hash)", []],
      ["// the test (in a comment)", []], ["const latest = 1; contest(1)", []], ["f(); // it (x)", []], ["/* a\n describe (b) */ f()", []],
      ['{ name: "it (the pill) opens", run }', []], ["page.eval(`it (x) ${it(1)}`)", ["it"]], ["const u = \"http://x\"; test(u)", ["test"]],
      ["const r = /[/]it (x)/.test(s); a / b; it(2)", ["it"]], ["x(`${f({ a: 1 })} test (`); describe()", ["describe"]]] as const) expect([s, forbidden(s)]).toEqual([s, [...want]]);
    expect(codeText("a(\"//\"); // c\n/* d\ne */ b")).toBe("a(\"  \");     \n    \n     b"); // lines and code columns kept
    expect([sendsSize(`await page.send("Emulation.setDeviceMetricsOverride", { width: 390 })`), sendsSize("p.send('Emulation.clearDeviceMetricsOverride', {})"),
      sendsSize("await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await viewport(page, null)")]).toEqual([true, true, false]);
    expect([leavesPage(`await page.send("Page.reload", {})`), leavesPage("p.send('Page.navigate', { url })"), leavesPage("await leave(page); await leave(page, url); location.reload")]).toEqual([true, true, false]);
    expect([setsMedia(`await page.send("Emulation.setEmulatedMedia", { features: [] })`), setsMedia("await osMedia(page, [{ name, value }]); await osMedia(page)")]).toEqual([true, false]);
    const all = readdirSync(E2E_DIR);
    // a .ts that the loader would skip (its name) is a mistake, not a silent no-op; README.md is the only other file
    expect(all.filter((f) => f !== "README.md" && !E2E_MODULE_NAME.test(f))).toEqual([]);
    const mods = loadE2ESteps();
    expect(mods.map((m) => m.file)).toEqual(all.filter((f) => E2E_MODULE_NAME.test(f)).sort());
    expect(missingFrom(mods.map((m) => m.file), ["memory-call.ts", "subagents.ts", "webhooks.ts"])).toEqual([]); // the 3.2 steps moved here
    const bad: string[] = [];
    for (const m of mods) {
      const src = readFileSync(join(E2E_DIR, m.file), "utf8");
      for (const name of forbidden(src)) bad.push(`${m.file}: calls ${name}(`);
      if (sendsSize(src) && !OWN_SIZE_WAIT.has(m.file)) bad.push(`${m.file}: sends Emulation.*DeviceMetricsOverride itself (README rule 12: viewport())`);
      if (leavesPage(src)) bad.push(`${m.file}: sends Page.reload / Page.navigate itself (README rule 14: leave())`);
      if (setsMedia(src)) bad.push(`${m.file}: sends Emulation.setEmulatedMedia itself (README rule 15: osMedia())`);
      for (const [, names] of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']bun:test["']/g))
        for (const n of names!.split(",").map((x) => x.trim()).filter(Boolean)) if (n !== "expect" && !n.startsWith("type ")) bad.push(`${m.file}: imports ${n} from bun:test`);
      if (/import\s+(?!type\b)[^{;]*from\s*["']bun:test["']/.test(src)) bad.push(`${m.file}: a default or namespace import of bun:test`);
      // the entry contract (README rule 2): the first thing the module's first step waits for is freshSession(ctx[, server])
      const run = String(m.steps[0]!.run);
      if (!run.slice(run.search(/\bawait\b/)).startsWith("await freshSession(ctx")) bad.push(`${m.file}: its first step does not start with freshSession(ctx)`);
    }
    expect(bad).toEqual([]);
    expect(e2eServerEnv(mods).PIAYN_SUBAGENT_GATHER_MS).toBe("50"); // subagents.ts asks it of the fragment server
  });

  test("the module files (Stage 4.6g): exactly tests/e2e-1..E2E_FILES.test.ts, each runs its own share and nothing else; the shares hold every module once; tests/e2e.test.ts runs none", () => {
    const want = Array.from({ length: E2E_FILES }, (_, i) => `e2e-${i + 1}.test.ts`);
    expect(readdirSync(join(ROOT, "tests")).filter((f) => /^e2e-.*\.test\.ts$/.test(f)).sort()).toEqual([...want].sort());
    want.forEach((f, i) => {
      const calls = [...codeText(testText(f)).matchAll(/(?<![.\w$])(\w+)\s*\(([^)]*)\)/g)].map((m) => `${m[1]}(${m[2]})`);
      expect([f, calls]).toEqual([f, [`e2eModuleFile(${i + 1})`]]);
    });
    // the main file keeps its own steps only (a module run there too would run twice)
    expect(codeText(readFileSync(join(ROOT, "tests", "e2e.test.ts"), "utf8"))).not.toMatch(/loadE2ESteps|e2eModuleFile/);
    const files = loadE2ESteps().map((m) => m.file);
    const shares = want.map((_, i) => e2eShare(files, i + 1));
    expect(shares.flat().sort()).toEqual([...files].sort());
    expect(shares.map((s) => s.length > 0)).toEqual(want.map(() => true));
    expect(e2eShare(["a", "b", "c", "d", "e"], 2, 3)).toEqual(["b", "e"]); // (none weighed: E2E_WEIGHT_NEW each, by name)
    for (const bad of [0, E2E_FILES + 1, 1.5]) expect(() => e2eShare(files, bad)).toThrow("not one of 1..");
    // (Stage 5.4n) by weight: the heaviest first, each to the lightest file so far; a file keeps byte order
    const w = { a: 5, b: 1, c: 1, d: 3 };
    expect([1, 2].map((n) => e2eShare(["a", "b", "c", "d"], n, 2, w))).toEqual([["a"], ["b", "c", "d"]]);
    expect(e2eShare([{ file: "b.ts" }, { file: "a.ts" }], 1, 2, { a: 1, b: 2 })).toEqual([{ file: "b.ts" }]);
    // the real table: every module listed (a stale table is refreshed with timings.json), and the shares within one
    // module of each other (what the greedy order promises)
    // (Stage 12.1h, D612) both tables: macOS's and Linux's (e2eWeightTable picks one by the platform)
    expect([e2eWeightTable("darwin"), e2eWeightTable("linux")]).toEqual([{ weights: E2E_WEIGHTS, head: E2E_MAIN_WEIGHT }, { weights: E2E_WEIGHTS_LINUX, head: E2E_MAIN_WEIGHT_LINUX }]);
    for (const [os, table] of [["darwin", E2E_WEIGHTS], ["linux", E2E_WEIGHTS_LINUX]] as const) {
      expect([os, files.map(e2eModuleName).filter((m) => !(m in table))]).toEqual([os, []]);
      const sums = want.map((_, i) => e2eShare(files, i + 1, E2E_FILES, table).reduce((t, f) => t + (table[e2eModuleName(f)] ?? E2E_WEIGHT_NEW), 0));
      expect([os, Math.max(...sums) - Math.min(...sums) <= Math.max(...Object.values(table))]).toEqual([os, true]);
    }
    expect(e2eWeights("tests/e2e-1.test.ts:\n(pass) browser e2e modules (file 1 of 3, headless Chrome) > pip: one [1.20s]\n(pass) browser e2e modules (file 1 of 3, headless Chrome) > pip: two [349.60ms]\n(fail) browser e2e modules (file 1 of 3, headless Chrome) > ask: x [9.00s]\n(pass) browser e2e (headless Chrome) > a step [5.00s]\n(pass) browser e2e modules (file 2 of 3, headless Chrome) > all-designs: x [10.00ms]\n")).toEqual({ "all-designs": 100, pip: 1500 });
    // (Stage 8.8b, D431) the fragment server builds the test feature folder in (no fragments in a copy of public/ any more)
    expect([existsSync(join(E2E_FEATURE, "index.ts")), E2E_FEATURE_ENV.PIAYN_WEB_EXTRA, E2E_FEATURE_ENV.PIAYN_WEB_CACHE === TEST_WEB_CACHE.PIAYN_WEB_CACHE]).toEqual([true, E2E_FEATURE, false]);
  }, TREE_LINT_MS);

  test("loadE2ESteps: byte order, README and other names skipped, serverEnv merged; a bad module throws naming its file", () => {
    let n = 0;
    const dir = (files: Record<string, string>) => {
      const d = join(tmp, `e2e-mods-${++n}`);
      mkdirSync(d);
      for (const [f, body] of Object.entries(files)) writeFileSync(join(d, f), body);
      return d;
    };
    const step = (name: string, extra = "") => `{ name: ${JSON.stringify(name)}, run: async () => {}${extra} }`;
    const ok = loadE2ESteps(dir({
      "b-sample.ts": `export const serverEnv = { SAMPLE_A: "1" };\nexport default [${step("b one")}, ${step("b two", ", timeout: 30000")}];\n`,
      "a-sample.ts": `export const serverEnv = { SAMPLE_A: "1", SAMPLE_B: "x" };\nexport default [${step("a one")}];\n`,
      "README.md": "# not a module\n", "Upper.ts": "throw new Error('loaded');\n", "_draft.ts": "throw new Error('loaded');\n",
    }));
    expect(ok.map((m) => [m.file, m.steps.map((s) => s.name), m.steps.map((s) => s.timeout)])).toEqual([["a-sample.ts", ["a one"], [undefined]], ["b-sample.ts", ["b one", "b two"], [undefined, 30000]]]);
    expect(e2eServerEnv(ok)).toEqual({ SAMPLE_A: "1", SAMPLE_B: "x" });
    expect(loadE2ESteps(dir({}))).toEqual([]);
    const throws = (files: Record<string, string>, msg: string) => expect(() => loadE2ESteps(dir(files))).toThrow(msg);
    throws({ "sample.ts": "export const x = 1;\n" }, "tests/e2e.d/sample.ts: the default export must be a non-empty array");
    throws({ "sample.ts": "export default [];\n" }, "sample.ts: the default export must be a non-empty array");
    throws({ "sample.ts": `export default [{ name: "", run: async () => {} }];\n` }, "sample.ts: a step without a name");
    throws({ "sample.ts": `export default [{ name: "s" }];\n` }, 'sample.ts: step "s": run is not a function');
    throws({ "sample.ts": `export default [${step("s", ", timeout: 500")}];\n` }, 'step "s": timeout must be an integer from 1000 to 120000');
    throws({ "sample.ts": `export default [${step("s", ", timeout: 1500.5")}];\n` }, "timeout must be an integer");
    throws({ "sample.ts": `export default [${step("s")}, ${step("s")}];\n` }, 'sample.ts: step name "s" is used twice (also in sample.ts)');
    throws({ "a-sample.ts": `export default [${step("same")}];\n`, "b-sample.ts": `export default [${step("same")}];\n` }, 'b-sample.ts: step name "same" is used twice (also in a-sample.ts)');
    throws({ "sample.ts": `export const serverEnv = { SAMPLE_A: 1 };\nexport default [${step("s")}];\n` }, "sample.ts: serverEnv.SAMPLE_A must be a string");
    throws({ "sample.ts": `export const serverEnv = ["x"];\nexport default [${step("s")}];\n` }, "sample.ts: serverEnv must be an object");
    throws({ "a-sample.ts": `export const serverEnv = { SAMPLE_A: "1" };\nexport default [${step("a")}];\n`, "b-sample.ts": `export const serverEnv = { SAMPLE_A: "2" };\nexport default [${step("b")}];\n` },
      'b-sample.ts: serverEnv.SAMPLE_A = "2" conflicts with a-sample.ts\'s "1"');
  });
});

describe("HTTP client and CLI (Stage 3.0q)", () => {
  test("client: JSON or {} per body, every body kept, POST with Origin + JSON by default; waitReply gives up after its cap", async () => {
    const seen: string[] = [];
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
      seen.push(`${req.method} ${req.headers.get("origin")} ${req.headers.get("content-type")} ${req.headers.get("x-extra")}`);
      const u = new URL(req.url);
      if (u.pathname === "/text") return new Response("plain", { status: 418 });
      if (u.pathname.endsWith("/state")) return Response.json({ busy: false, items: [{ type: "assistant", text: "not yet" }] });
      return Response.json({ echo: req.method === "POST" ? await req.json() : null });
    } });
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const c = client(base, { "x-extra": "1" });
      expect(await c.get("/text")).toEqual({ status: 418, j: {} });
      expect(await c.post("/x", { a: 1 })).toEqual({ status: 200, j: { echo: { a: 1 } } });
      expect(seen).toEqual(["GET null null 1", `POST ${base} application/json 1`]);
      expect(c.bodies).toEqual(["plain", '{"echo":{"a":1}}']);
      const t0 = Date.now();
      expect(await waitReply(c, "7", "done", 100).catch((e) => String(e))).toContain("no reply containing done");
      expect(Date.now() - t0).toBeLessThan(2000);
    } finally { srv.stop(true); }
  });

  test("poll and steady (Stage 5.4i): the first truthy value (or one ok holds for), a timeout saying what and the last value, a throw passes through; steady fails the moment a value changes", async () => {
    const err = (p: Promise<unknown>) => p.then(() => "resolved", (e) => String(e));
    let n = 0;
    expect(await poll("three", () => ++n >= 3 && n, { every: 1 })).toBe(3);
    expect(await poll("zero", () => 0, { ok: (v) => v === 0 })).toBe(0);
    const t0 = Date.now();
    expect(await err(poll("the thing", () => false, { ms: 30 }))).toBe("Error: the thing: not within 30 ms; last: false");
    expect(await err(poll("the thing", () => undefined, { ms: 0, last: () => ({ busy: true }) }))).toBe('Error: the thing: not within 0 ms; last: {"busy":true}');
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(await err(poll("x", () => { throw new Error("boom"); }))).toBe("Error: boom");
    expect(tail("x".repeat(10), 4)).toBe("…xxxx");
    let v = 1;
    expect(await steady("v", () => v, 40, 5)).toBe(1);
    setTimeout(() => { v = 2; }, 20);
    expect(await err(steady("v", () => v, 2000, 5))).toMatch(/^Error: v: changed after \d+ ms: 1 -> 2$/);
  });

  test("stateOf, pollState, newSession, send (Stage 5.4i) and waitLog", async () => {
    const posts: string[] = [];
    let reads = 0;
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
      const u = new URL(req.url);
      if (req.method === "POST") posts.push(`${u.pathname} ${await req.text()}`);
      if (u.pathname === "/api/sessions") return Response.json({ id: 7 }, { status: 201 });
      if (u.pathname === "/api/sessions/7/messages") return Response.json({ id: 9 }, { status: 202 });
      if (u.pathname === "/api/sessions/8/messages") return Response.json({ code: "busy" }, { status: 409 });
      return Response.json({ n: ++reads });
    } });
    try {
      const c = client(`http://127.0.0.1:${srv.port}`);
      expect(await newSession(c)).toBe("7");
      expect(await newSession(c, { projectId: "p2", name: "x" })).toBe("7");
      expect(await send(c, "7", "hi", { whenBusy: "steer" })).toBe("9");
      expect(posts).toEqual([`/api/sessions {"projectId":"${TEST_PROJECT}"}`, '/api/sessions {"projectId":"p2","name":"x"}', '/api/sessions/7/messages {"text":"hi","whenBusy":"steer"}']);
      expect(await send(c, "8", "hi").then(() => "sent", () => "refused")).toBe("refused");
      expect(await stateOf(c, "7")).toEqual({ n: 1 });
      expect(await pollState(c, "7", (st) => st.n >= 3 && st.n)).toBe(3);
      expect(await pollState(c, "7", () => false, { ms: 0, what: "never" }).catch(String)).toMatch(/^Error: never: not within 0 ms; last: \{"n":\d+\}$/);
      expect(await pollState(c, "7", () => false, { ms: 0 }).catch(String)).toStartWith("Error: session 7's state: not within 0 ms");
    } finally { srv.stop(true); }
    let log = "piayn listening\n";
    setTimeout(() => { log += "late line 42\n"; }, 30);
    expect(await waitLog({ log: () => log }, "late line")).toContain("late line 42");
    expect(await waitLog({ log: () => log }, /line \d+/)).toContain("late line 42");
    expect(await waitLog({ log: () => log }, "never", 0).catch(String)).toStartWith("Error: the log line never: not within 0 ms; last: piayn listening");
  });

  test("sseState (Stage 3.5u): unnamed data blocks are states, until tests every push, quiet skips the attach snapshot, caps, a stream that ends, close()", async () => {
    const enc = new TextEncoder();
    let ctl: ReadableStreamDefaultController<Uint8Array> | undefined;
    let cancelled = false;
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
      if (new URL(req.url).pathname !== "/api/sessions/7/events") return Response.json({ error: "no such session" }, { status: 404 });
      return new Response(new ReadableStream<Uint8Array>({
        start(c) { ctl = c; c.enqueue(enc.encode('event: sessions\ndata: {"busy":[],"ended":{"3":1}}\n\ndata: {"n":0}\n\n')); },
        cancel() { cancelled = true; },
      }), { headers: { "content-type": "text/event-stream" } });
    } });
    const push = (s: string) => ctl!.enqueue(enc.encode(s));
    const err = (p: Promise<unknown>) => p.then(() => "resolved", (e) => String(e));
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      expect(await err(sseState(base, "8", () => true, 2000))).toContain("(stream ended)");
      const sse = await sseState(base, "7");
      expect(sse.state).toEqual({ n: 0 });
      // a match, a named event and a non-match in one chunk: the match is still found; named events are not states
      const one = sse.until((s) => s.n === 1, 2000);
      push('data: {"n":1}\n\nevent: other\ndata: {"n":99}\n\ndata: {"n":2}\n\n');
      expect(await one).toEqual({ n: 1 });
      expect(await sse.until((s) => s.n === 2, 2000)).toEqual({ n: 2 });
      expect(sse.state).toEqual({ n: 2 });
      const t0 = Date.now();
      expect(await err(sse.until(() => false, 100))).toContain("no matching state");
      // the attach snapshot's ended does not count; a later one does, unless the latest says busy
      expect(await err(sse.quiet(["3"], 100))).toContain("no sessions event told 3 ended");
      expect(Date.now() - t0).toBeLessThan(2000);
      push('event: sessions\ndata: {"busy":["3"],"ended":{"3":1}}\n\n');
      expect(await err(sse.quiet(["3"], 100))).toContain("no sessions event told 3 ended");
      push('event: sessions\ndata: {"busy":[]}\n\n');
      expect(await err(sse.quiet(["3"], 2000))).toBe("resolved");
      sse.close();
      expect(await err(sse.until(() => false, 2000))).toContain("(stream ended)");
      for (const end = Date.now() + 2000; !cancelled && Date.now() < end; ) await Bun.sleep(10);
      expect(cancelled).toBe(true);
    } finally { srv.stop(true); }
  });

  test("sseEvents (Stage 5.4k): every block in order (a named event, a state), the raw text, each, until over the events, a stream that ends, close() and a signal; sseState's states", async () => {
    const enc = new TextEncoder();
    let ctl: ReadableStreamDefaultController<Uint8Array> | undefined;
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
      if (new URL(req.url).pathname === "/short") return new Response('data: {"n":1}\n\n', { headers: { "content-type": "text/event-stream" } });
      return new Response(new ReadableStream<Uint8Array>({ start(c) { ctl = c; c.enqueue(enc.encode('event: sessions\ndata: {"busy":[]}\n\ndata: {"n":0}\n\n')); } }), { headers: { "content-type": "text/event-stream" } });
    } });
    const err = (p: Promise<unknown>) => p.then(() => "resolved", (e) => String(e));
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      const each: string[] = [];
      const sse = await sseEvents(`${base}/events`, { each: (e) => each.push(e.event ?? "state") });
      expect(sse.status).toBe(200);
      expect(await sse.until("the state", (ev) => ev.find((e) => e.event === undefined)?.data)).toBe('{"n":0}');
      expect(sse.events).toEqual([{ event: "sessions", data: '{"busy":[]}' }, { data: '{"n":0}' }]);
      ctl!.enqueue(enc.encode('event: gone\ndata: {}\n\n'));
      expect(await sse.until("gone", (_, text) => text.includes("event: gone"))).toBe(true);
      expect(each).toEqual(["sessions", "state", "gone"]);
      expect(await err(sse.until("never", () => false, 50))).toContain("never: not within 50 ms");
      sse.close();
      await poll("ended", () => sse.ended, { ms: 2000 });
      const short = await sseEvents(`${base}/short`);
      expect(await err(short.until("more", (ev) => ev.length > 1, 2000))).toContain("more: the stream ended");
      const ac = new AbortController();
      const third = await sseEvents(`${base}/events`, { signal: ac.signal });
      ac.abort();
      await poll("ended by the signal", () => third.ended, { ms: 2000 });
      const st = await sseState(base, "x"); // (every path but /short is this stream)
      expect(st.states).toEqual([{ n: 0 }]);
      st.close();
    } finally { srv.stop(true); }
  });

  test("hostGitFor, MemStorage and client's del (Stage 5.4k)", async () => {
    const dir = join(tmp, "git-for");
    mkdirSync(dir, { recursive: true });
    const git = hostGitFor(testHome), trimmed = hostGitFor(testHome, { trim: true });
    git(dir, ["init", "-q"]);
    writeFileSync(join(dir, "a.txt"), "a");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-qm", "one"]);
    expect(git(dir, ["log", "--format=%an %ae %s"])).toBe("t t@example.com one\n");
    expect(trimmed(dir, ["branch", "--show-current"])).toBe("main");
    expect(trimmed(dir, ["log", "--format=%cd", "--date=unix"], { GIT_COMMITTER_DATE: "1700000000 +0000" })).not.toBe("");
    expect(() => git(dir, ["nosuchcommand"])).toThrow("git nosuchcommand:");
    // (Stage 5.5j) the caller's git env never reaches it: a full run from the shell of AGENTS.md 1c's merge (the
    // author / committer identity and GIT_EDITOR exported) kept that identity and failed the line above (5.5d, 5.5i)
    const parent = { GIT_AUTHOR_NAME: "Parent", GIT_AUTHOR_EMAIL: "parent@example.com", GIT_COMMITTER_NAME: "Parent", GIT_COMMITTER_EMAIL: "parent@example.com", GIT_EDITOR: "piayn-parent-editor", GIT_AUTHOR_DATE: "1600000000 +0000" };
    const was = Object.fromEntries(Object.keys(parent).map((k) => [k, process.env[k]]));
    try {
      Object.assign(process.env, parent);
      writeFileSync(join(dir, "b.txt"), "b");
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-qm", "two"]);
      expect(git(dir, ["log", "-1", "--format=%an %ae %cn %ce %s"])).toBe("t t@example.com t t@example.com two\n");
      expect(trimmed(dir, ["log", "-1", "--format=%ad", "--date=unix"])).not.toBe("1600000000");
      // (Stage 10.6b) git's own fallback, not the parent's: EDITOR / VISUAL given (without them git var fails where TERM is
      // unset, as on GitHub's runner: "Terminal is dumb, but EDITOR unset")
      expect(trimmed(dir, ["var", "GIT_EDITOR"], { EDITOR: "piayn-own-editor", VISUAL: "piayn-own-editor" })).toBe("piayn-own-editor");
      // the caller's own env still goes over it
      expect(trimmed(dir, ["var", "GIT_EDITOR"], { GIT_EDITOR: "mine" })).toBe("mine");
    } finally {
      for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    const m = new MemStorage();
    m.setItem("a", 1 as any);
    expect([m.getItem("a"), m.getItem("b"), m.length, m.key(0), m.key(1)]).toEqual(["1", null, 1, "a", null]);
    m.removeItem("a");
    expect(m.length).toBe(0);
    const seen: string[] = [];
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) { seen.push(`${req.method} ${req.headers.get("origin")}`); return Response.json({ ok: true }); } });
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      expect(await client(base).del("/x")).toEqual({ status: 200, j: { ok: true } });
      expect(seen).toEqual([`DELETE ${base}`]);
    } finally { srv.stop(true); }
  });

  test("piaynCli: bin/piayn.ts with env over process.env (undefined unsets), cwd, its exit code and output", () => {
    const r = piaynCli(["nope"]);
    expect(r.code).toBe(2);
    expect(r.out).toContain('unknown command "nope"');
    const base = join(tmp, "cli");
    const ambient = join(base, "ambient-home"), fakeHome = join(base, "fake-home"), cwd = join(base, "cwd");
    for (const d of [fakeHome, cwd]) mkdirSync(d, { recursive: true });
    const saved = process.env.PIAYN_HOME;
    process.env.PIAYN_HOME = ambient; // inherited unless the env argument unsets it
    try {
      // HOME from env wins over process.env's; PIAYN_HOME: undefined drops the inherited one, so ~/.piayn is fakeHome's
      const t = piaynCli(["token"], { HOME: fakeHome, PIAYN_HOME: undefined });
      expect(t.code).toBe(0);
      expect(existsSync(join(fakeHome, ".piayn", "data", "auth.json"))).toBe(true);
      expect(existsSync(ambient)).toBe(false);
      // a relative --home resolves against cwd
      expect(piaynCli(["token", "--home", "rel"], { HOME: fakeHome }, cwd).code).toBe(0);
      expect(existsSync(join(cwd, "rel", "data", "auth.json"))).toBe(true);
      expect(existsSync(ambient)).toBe(false);
    } finally {
      if (saved === undefined) delete process.env.PIAYN_HOME; else process.env.PIAYN_HOME = saved;
    }
  });
});

// (Stage 6.4g) a test server goes with the test process that started it, whatever ends that process: two servers of
// tests/server-projects-http.test.ts were left running for an hour after a failed run (started in its first test,
// stopped in its last, which the failure skipped). tests/helpers/server.ts starts each under setpriv's parent-death
// signal (SIGTERM), so even a test process killed outright takes its servers with it. (Stage 12.1a: the servers are the
// stand-in FAKE_SERVE, which ends on SIGTERM as a server does: the parent-death signal is the helpers' launch.)
// Linux only: util-linux's setpriv (tests/helpers/server.ts WITH_TEST, only where the machine has it) — macOS has no
// parent-death signal; there a test server killed with its test process outright stays (tests/test-platform-lint.test.ts L2).
const LINUX_ONLY = process.platform === "linux";
if (!LINUX_ONLY) console.warn(`tests/helpers.test.ts: "a test server outlives no test process" skipped on ${process.platform} (Linux only: setpriv's parent-death signal)`);
describe.skipIf(!LINUX_ONLY)("a test server outlives no test process (Stage 6.4g)", () => {
  test("its test process SIGKILLed: the server it started (startServer) and one spawnServe started go too", async () => {
    const dir = join(tmp, "orphan-servers");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "child.ts"), `
      import { spawnServe, startServer } from ${JSON.stringify(join(ROOT, "tests/helpers/server.ts"))};
      const a = await startServer({ home: ${JSON.stringify(join(dir, "home-a"))}, bin: ${JSON.stringify(FAKE_SERVE)} });
      const b = await spawnServe({ home: ${JSON.stringify(join(dir, "home-b"))}, bin: ${JSON.stringify(FAKE_SERVE)} });
      console.log("pids " + a.pid + " " + b.p.pid);
      setInterval(() => {}, 1 << 30);
    `);
    const child = Bun.spawn([process.execPath, join(dir, "child.ts")], { stdout: "pipe", stderr: "ignore", env: process.env });
    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
    let out = "";
    const pids = await poll("the child's servers", async () => { const { value } = await reader.read(); out += new TextDecoder().decode(value ?? new Uint8Array()); return /pids (\d+) (\d+)/.exec(out)?.slice(1).map(Number); }, { ms: 30_000 });
    const alive = procAlive;
    expect(pids.map(alive)).toEqual([true, true]);
    child.kill("SIGKILL");
    await child.exited;
    try { await poll("both servers gone", () => !pids.some(alive), { ms: 10_000, last: () => pids.filter(alive) }); } finally { for (const p of pids) if (alive(p)) try { process.kill(p, "SIGKILL"); } catch {} }
  }, 60_000);
});
