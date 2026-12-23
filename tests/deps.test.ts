// (Stage 9.7a, D454) piayn's dependencies against its bun.lock (src/deps.ts): the check, the install (a fake program
// only: PIAYN_DEPS_INSTALL with PIAYN_STUB=1 — never the real bun install or a registry), a start whose node_modules
// differ (bin/piayn.ts, in a stand-in checkout: a copy of bin/piayn.ts, src linked, a one-package bun.lock), and
// Settings > General > Restart server (POST /api/restart under --supervise), which restarts only once the new process
// could come up and otherwise leaves the running server alone. Run:
//   bun run t tests/deps.test.ts
import { describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkDeps, checkPackageDeps, DEPS_DETAIL_MAX, depsError, depsLine, detailOf, ensureDeps, INSTALL_ARGS, installCommand, installEnv, lockHash, lockKeyDir, packageDepsError, prepareRestart, runChild } from "../src/deps.ts";
import { installKind } from "../src/install-kind.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
import { spawnServe } from "./helpers/server.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-deps-");
let n = 0;
const fresh = (name: string) => { const d = join(tmp, `${name}-${++n}`); mkdirSync(d, { recursive: true }); return d; };
/** (Stage 10.9s) A stand-in checkout: a folder with a .git (src/install-kind.ts) — only a checkout installs. */
const checkout = (name: string) => { const d = fresh(name); mkdirSync(join(d, ".git")); return d; };

/** A bun.lock (JSONC: trailing commas) and package.json for `deps` (name → version) with `packages` (key → [spec, meta]). */
function writeLock(root: string, deps: Record<string, string>, packages: Record<string, [string, Record<string, unknown>?]>) {
  const pk = Object.entries(packages).map(([k, [spec, meta]]) => `    ${JSON.stringify(k)}: [${JSON.stringify(spec)}, "", ${JSON.stringify(meta ?? {})}, "sha512-x"],\n`).join("\n");
  const dl = Object.entries(deps).map(([k, v]) => `        ${JSON.stringify(k)}: ${JSON.stringify(v)},\n`).join("");
  writeFileSync(join(root, "bun.lock"), `{\n  "lockfileVersion": 1,\n  "workspaces": {\n    "": {\n      "name": "x",\n      "dependencies": {\n${dl}      },\n    },\n  },\n  "packages": {\n${pk}  },\n}\n`);
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "x", dependencies: deps }));
}
const installed = (root: string, key: string, version: string) => {
  const d = lockKeyDir(root, key);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "package.json"), JSON.stringify({ name: key.split("/").at(-1), version }));
};
/** One package, left-pad@want in the lock, left-pad@have (or none) installed. */
const onePackage = (root: string, want: string, have?: string) => {
  writeLock(root, { "left-pad": want }, { "left-pad": [`left-pad@${want}`] });
  if (have) installed(root, "left-pad", have);
};

/**
 * The fake install program (tests only): beside it `count` (one line per run), `argv`, `cwd`, `env`; `mode` says what
 * it does (fail: output and exit 1, slow: 1 s first, held: first until a file `go` is there (at most 60 s), hang: no
 * end); else it installs left-pad@<want file> in its cwd.
 */
function fakeInstall(): { prog: string; dir: string; runs: () => number; set: (mode: string, want?: string) => void } {
  const dir = fresh("fake");
  const prog = join(dir, "fake-bun");
  writeFileSync(prog, `#!/bin/sh
d=$(dirname "$0")
echo run >> "$d/count"
printf '%s\\n' "$*" > "$d/argv"; pwd > "$d/cwd"; env | sort > "$d/env"
mode=$(cat "$d/mode" 2>/dev/null)
case "$mode" in *slow*) sleep 1;; esac
case "$mode" in *held*) i=0; while [ ! -e "$d/go" ] && [ $i -lt 1200 ]; do sleep 0.05; i=$((i+1)); done;; esac
case "$mode" in
  fail*) echo "error: GET https://registry.npmjs.org/left-pad - 503"; echo "piayn-test: install failed" >&2; exit 1;;
  hang) exec sleep 30;;
esac
mkdir -p node_modules/left-pad && printf '{"name":"left-pad","version":"%s"}\\n' "$(cat "$d/want")" > node_modules/left-pad/package.json
echo "1 package installed"
`);
  chmodSync(prog, 0o755);
  return {
    prog, dir,
    runs: () => (existsSync(join(dir, "count")) ? readFileSync(join(dir, "count"), "utf8").trim().split("\n").length : 0),
    set: (mode, want) => { writeFileSync(join(dir, "mode"), mode); if (want) writeFileSync(join(dir, "want"), want); },
  };
}
const quiet = () => { const lines: string[] = []; return { lines, log: (l: string) => void lines.push(l) }; };

describe("checkDeps", () => {
  test("every package of bun.lock against node_modules: the same, another version, missing, nested, another platform's, optional, a non-version source", () => {
    const r = fresh("check");
    writeLock(r, { a: "1.0.0", "@s/b": "2.0.0" }, {
      a: ["a@1.0.0", { dependencies: { c: "^1" }, optionalDependencies: { opt: "1" } }],
      "@s/b": ["@s/b@2.0.0"],
      c: ["c@1.2.0"],
      "a/c": ["c@2.0.0"],
      "@s/b/@s/d": ["@s/d@3.0.0"],
      fsevents: ["fsevents@2.3.3", { os: "darwin" }],
      opt: ["opt@1.0.0"],
      g: ["g@github:o/g#abc"],
    });
    for (const [k, v] of [["a", "1.0.0"], ["@s/b", "2.0.0"], ["c", "1.2.0"], ["a/c", "2.0.0"], ["@s/b/@s/d", "3.0.0"], ["g", "0.0.1"]]) installed(r, k!, v!);
    expect(lockKeyDir(r, "@s/b/@s/d")).toBe(join(r, "node_modules/@s/b/node_modules/@s/d"));
    expect(checkDeps(r)).toEqual({ ok: true, checked: 8 });
    // another version, a nested one gone, a new transitive one never installed (pi-images in v2026.12.6)
    installed(r, "c", "1.1.0");
    rmSync(lockKeyDir(r, "a/c"), { recursive: true });
    writeLock(r, { a: "1.0.0", "@s/b": "2.0.0" }, { a: ["a@1.0.0"], "@s/b": ["@s/b@2.0.0"], c: ["c@1.2.0"], "a/c": ["c@2.0.0"], "@s/b/@s/d": ["@s/d@3.0.0"], "@s/new": ["@s/new@0.1.1"] });
    const c = checkDeps(r);
    expect(c).toEqual({ ok: false, kind: "modules", checked: 6, problems: [{ name: "c", have: "1.1.0", want: "1.2.0" }, { name: "a/c", have: null, want: "2.0.0" }, { name: "@s/new", have: null, want: "0.1.1" }] });
    expect(depsLine(c)).toBe("c 1.1.0 → 1.2.0, a/c (not installed) → 2.0.0, @s/new (not installed) → 0.1.1");
    expect(depsLine(c, 1)).toBe("c 1.1.0 → 1.2.0, and 2 more");
    expect(depsError(r, c)).toBe(`dependencies differ from bun.lock: c 1.1.0 → 1.2.0, a/c (not installed) → 2.0.0, @s/new (not installed) → 0.1.1 — run \`bun install --frozen-lockfile\` in ${r}`);
  });

  test("package.json against bun.lock's workspace; no bun.lock: not checked; the hash changes with either file", () => {
    const r = fresh("manifest");
    expect(checkDeps(r)).toEqual({ ok: true, checked: 0, skipped: "no bun.lock" });
    onePackage(r, "1.0.0", "1.0.0");
    const h = lockHash(r);
    writeFileSync(join(r, "package.json"), JSON.stringify({ name: "x", dependencies: { "left-pad": "1.1.0", zz: "1" } }));
    const c = checkDeps(r);
    expect(c).toEqual({ ok: false, kind: "manifest", problems: ["left-pad (package.json 1.1.0, bun.lock 1.0.0)", "zz (package.json 1, bun.lock none)"] });
    expect(depsError(r, c)).toContain("package.json and bun.lock disagree");
    expect(lockHash(r)).not.toBe(h);
  });

  test("this checkout's node_modules is its bun.lock's", () => {
    const c = checkDeps(ROOT);
    expect([c.ok, depsLine(c)]).toEqual([true, ""]);
    expect((c as { checked: number }).checked).toBeGreaterThan(100);
  });
});

describe("the install", () => {
  test("argv: the server's bun with fixed arguments; PIAYN_DEPS_INSTALL off, or a fake only for a stub server", () => {
    expect(INSTALL_ARGS).toEqual(["install", "--frozen-lockfile", "--no-progress"]);
    expect(installCommand({}, "/b/bun")).toEqual({ argv: ["/b/bun", "--no-env-file", "install", "--frozen-lockfile", "--no-progress"] });
    expect(installCommand({ PIAYN_DEPS_INSTALL: "off" }, "/b/bun")).toEqual({ off: "PIAYN_DEPS_INSTALL=off" });
    expect(installCommand({ PIAYN_DEPS_INSTALL: "/t/fake", PIAYN_STUB: "1" }, "/b/bun")).toEqual({ argv: ["/t/fake", "install", "--frozen-lockfile", "--no-progress"] });
    expect("off" in installCommand({ PIAYN_DEPS_INSTALL: "/t/fake" }, "/b/bun")).toBe(true);
    expect("off" in installCommand({ PIAYN_DEPS_INSTALL: "fake", PIAYN_STUB: "1" }, "/b/bun")).toBe(true);
  });

  test("its environment is made: the account, locale, caches, proxies and CAs; PATH's absolute entries; nothing else", () => {
    const e = installEnv({ HOME: "/h", USER: "u", LANG: "C", HTTPS_PROXY: "http://p:1", no_proxy: "x", SSL_CERT_FILE: "/c", BUN_INSTALL_CACHE_DIR: "/cache", PATH: "./bin:/usr/bin::rel:/bin", BUN_OPTIONS: "--preload /x.ts", NODE_OPTIONS: "--require x", CLIPROXYAPI_API_KEY: "k", LD_PRELOAD: "/x.so", TMPDIR: "" });
    expect(e).toEqual({ HOME: "/h", USER: "u", LANG: "C", HTTPS_PROXY: "http://p:1", no_proxy: "x", SSL_CERT_FILE: "/c", BUN_INSTALL_CACHE_DIR: "/cache", PATH: "/usr/bin:/bin", NO_COLOR: "1" });
    expect(installEnv({}).PATH).toBe("/usr/bin:/bin");
  });

  test("(Stage 10.9w, SR13 O6) runChild ends what the child left holding its pipes: at the time limit (the group), and after a child that exited", async () => {
    const dir = fresh("pipes");
    const script = (name: string, rest: string) => { const p = join(dir, name); writeFileSync(p, `#!/bin/sh\nsleep 30 &\necho $! > ${join(dir, `${name}.gc`)}\necho started\n${rest}\n`); chmodSync(p, 0o755); return p; };
    const alive = (name: string) => { const pid = Number(readFileSync(join(dir, `${name}.gc`), "utf8")); try { process.kill(pid, 0); return pid; } catch { return 0; } };
    const gone = async (name: string) => { for (let i = 0; i < 100 && alive(name); i++) await Bun.sleep(20); return alive(name); };
    try {
      let t0 = Date.now();
      const slow = await runChild([script("slow", "sleep 30")], { cwd: dir, env: { PATH: "/usr/bin:/bin" }, ms: 300 });
      expect([slow.timedOut, slow.out.includes("started")]).toEqual([true, true]);
      expect(Date.now() - t0).toBeLessThan(6000);
      expect(await gone("slow")).toBe(0);
      t0 = Date.now();
      const quick = await runChild([script("quick", "echo done\nexit 0")], { cwd: dir, env: { PATH: "/usr/bin:/bin" }, ms: 20_000 });
      expect([quick.code, quick.timedOut, quick.out.includes("done")]).toEqual([0, undefined, true]);
      expect(Date.now() - t0).toBeLessThan(6000);
      expect(await gone("quick")).toBe(0);
    } finally {
      for (const n of ["slow", "quick"]) { const p = existsSync(join(dir, `${n}.gc`)) ? alive(n) : 0; if (p) try { process.kill(p, "SIGKILL"); } catch {} }
    }
  }, 30_000);

  test("detailOf: the end, masked", () => {
    maskingOn();
    const long = `${"x".repeat(DEPS_DETAIL_MAX)}\nthe end ghp_${"a".repeat(36)}\n`;
    const d = detailOf(long);
    expect(d.length).toBeLessThanOrEqual(DEPS_DETAIL_MAX + 1);
    expect(d.startsWith("…")).toBe(true);
    expect(d).toContain("the end");
    expect(d).not.toContain(`ghp_${"a".repeat(36)}`);
  });

  test("ensureDeps: nothing to do; off says why; a fake install in the checkout with the made environment; a failure, not tried again by a start for a while, by a person a minute later (Stage 10.9u); a time limit; one at a time", async () => {
    const f = fakeInstall();
    const env = { PIAYN_STUB: "1", PIAYN_DEPS_INSTALL: f.prog, HOME: "/h", PATH: process.env.PATH, BUN_OPTIONS: "--smol" };
    const r = checkout("ensure"), data = join(r, "data");
    onePackage(r, "1.0.0", "1.0.0");
    const o = (more: object = {}) => { const q = quiet(); return { q, opts: { dataDir: data, env, execPath: "/nonexistent/bun", log: q.log, ...more } }; };
    let x = o();
    expect(await ensureDeps(r, x.opts)).toEqual({ ok: true, installed: false, check: { ok: true, checked: 1 } });
    expect([f.runs(), x.q.lines]).toEqual([0, []]);

    onePackage(r, "1.1.0");
    x = o({ env: { ...env, PIAYN_DEPS_INSTALL: "off" } });
    expect(await ensureDeps(r, x.opts)).toEqual({ ok: false, installed: false, error: `dependencies differ from bun.lock: left-pad 1.0.0 → 1.1.0 — run \`bun install --frozen-lockfile\` in ${r}`, detail: "" });
    expect([f.runs(), x.q.lines]).toEqual([0, [`dependencies differ from bun.lock: left-pad 1.0.0 → 1.1.0 — run \`bun install --frozen-lockfile\` in ${r} (no install: PIAYN_DEPS_INSTALL=off)`]]);

    f.set("ok", "1.1.0");
    x = o();
    expect(await ensureDeps(r, x.opts)).toEqual({ ok: true, installed: true, check: { ok: true, checked: 1 } });
    expect(f.runs()).toBe(1);
    expect(readFileSync(join(f.dir, "argv"), "utf8")).toBe("install --frozen-lockfile --no-progress\n");
    expect(readFileSync(join(f.dir, "cwd"), "utf8").trim()).toBe(r);
    const seen = readFileSync(join(f.dir, "env"), "utf8");
    expect([seen.includes("HOME=/h\n"), seen.includes("NO_COLOR=1\n"), seen.includes("BUN_OPTIONS"), seen.includes("PIAYN_")]).toEqual([true, true, false, false]);
    expect(x.q.lines[0]).toBe(`dependencies differ from bun.lock (1: left-pad 1.0.0 → 1.1.0): running bun install --frozen-lockfile --no-progress in ${r}`);
    expect(x.q.lines[1]).toMatch(/^bun install finished in \d+\.\d s \(exit 0\)$/);
    expect(JSON.parse(readFileSync(join(data, "deps-install.json"), "utf8"))).toMatchObject({ lock: lockHash(r), ok: true });

    // a failed install: the reason and the output's end; a start within DEPS_RETRY_MS does not run it again
    onePackage(r, "1.2.0");
    f.set("fail");
    x = o();
    const failed = await ensureDeps(r, x.opts);
    expect(failed).toEqual({ ok: false, installed: true, error: `dependencies differ from bun.lock: left-pad 1.1.0 → 1.2.0 — run \`bun install --frozen-lockfile\` in ${r} (bun install exited 1)`, detail: expect.stringContaining("error: GET https://registry.npmjs.org/left-pad - 503") });
    expect((failed as { detail: string }).detail).toContain("piayn-test: install failed");
    expect(f.runs()).toBe(2);
    x = o();
    const again = await ensureDeps(r, x.opts);
    expect([again.ok, f.runs(), (again as { error: string }).error]).toEqual([false, 2, expect.stringMatching(/\(an install for this bun\.lock failed at \S+; a start tries again after 10 minutes\)$/)]);
    x = o({ now: () => Date.now() + 600_001 });
    expect((await ensureDeps(r, x.opts)).ok).toBe(false);
    expect(f.runs()).toBe(3);
    x = o({ person: true, now: () => Date.now() + 600_001 + 60_001 });
    f.set("ok", "1.2.0");
    expect(await ensureDeps(r, x.opts)).toMatchObject({ ok: true, installed: true });
    expect(f.runs()).toBe(4);

    // the time limit
    onePackage(r, "1.3.0");
    f.set("hang");
    x = o({ installMs: 300 });
    const t0 = Date.now();
    expect(await ensureDeps(r, x.opts)).toMatchObject({ ok: false, installed: true, error: expect.stringContaining("(bun install did not finish within 0.3 s)") });
    expect(Date.now() - t0).toBeLessThan(10_000);

    // one at a time: the second waits for the first and finds nothing to do
    onePackage(r, "1.3.1"); // (1.3.0's install failed a moment ago: a person waits a minute for that bun.lock)
    f.set("slow-ok", "1.3.1");
    const runs = f.runs();
    const [a, b] = await Promise.all([ensureDeps(r, o({ person: true }).opts), ensureDeps(r, o({ person: true }).opts)]);
    expect([a.ok, a.installed, b.ok, b.installed, f.runs() - runs]).toEqual([true, true, true, false, 1]);
  }, 30_000);

  test("prepareRestart: the dependencies, then the code on disk (src/start-check.ts in a child bun): what failed and its output", async () => {
    const f = fakeInstall();
    const r = checkout("prepare");
    mkdirSync(join(r, "src"));
    const check = join(r, "src", "start-check.ts");
    onePackage(r, "1.0.0", "1.0.0");
    const opts = () => ({ dataDir: join(r, "data"), env: { ...process.env, PIAYN_STUB: "1", PIAYN_DEPS_INSTALL: f.prog }, execPath: process.execPath, log: quiet().log });
    writeFileSync(check, `if (process.env.PIAYN_SUPERVISED !== "") process.exit(9);\nprocess.exit(0);\n`);
    expect(await prepareRestart(r, opts())).toEqual({ ok: true, installed: false });
    writeFileSync(check, `import "@earendil-works/pi-durable/images/pi-images/not-there";\n`);
    const bad = await prepareRestart(r, opts());
    expect(bad).toEqual({ ok: false, code: "restart_start", installed: false, error: "the server's code on disk does not load (exit 1); the running server goes on", detail: expect.stringContaining("pi-images/not-there") });
    onePackage(r, "1.1.0");
    f.set("fail");
    expect(await prepareRestart(r, opts())).toMatchObject({ ok: false, code: "restart_deps", installed: true, detail: expect.stringContaining("503") });
    onePackage(r, "1.1.1");
    f.set("ok", "1.1.1");
    expect(await prepareRestart(r, opts())).toMatchObject({ ok: false, code: "restart_start", installed: true, error: expect.stringContaining("; the dependencies were installed;") });
  }, 30_000);
});

describe("a person's install and the restart's checks (Stage 10.9u)", () => {
  test("after a failed install of the same bun.lock a person waits DEPS_PERSON_RETRY_MS (the time left, 409 restart_deps_wait); another bun.lock at once; a success of another keeps that failure; a start keeps its ten minutes; retryMs 0 (an update's roll back) at once; two at once install once", async () => {
    const f = fakeInstall();
    const env = { PIAYN_STUB: "1", PIAYN_DEPS_INSTALL: f.prog, PATH: process.env.PATH };
    const r = checkout("person"), data = join(r, "data");
    let t = 1_800_000_000_000;
    const o = (more: object = {}) => ({ dataDir: data, env, execPath: "/nonexistent/bun", log: quiet().log, person: true, now: () => t, ...more });
    onePackage(r, "1.1.0", "1.0.0");
    f.set("fail");
    expect((await ensureDeps(r, o())).ok).toBe(false);
    expect(f.runs()).toBe(1);
    t += 15_000;
    const wait = await ensureDeps(r, o());
    expect(wait).toEqual({ ok: false, installed: false, retryInSec: 45, error: expect.stringMatching(/\(an install for this bun\.lock failed at \S+; try again in 45 s\)$/), detail: "" });
    expect(await prepareRestart(r, o())).toEqual({ ok: false, code: "restart_deps_wait", installed: false, retryInSec: 45, error: (wait as { error: string }).error, detail: "" });
    expect(f.runs()).toBe(1);
    t += 45_000;
    f.set("ok", "1.1.0");
    expect(await ensureDeps(r, o())).toMatchObject({ ok: true, installed: true });
    expect(f.runs()).toBe(2);

    // another bun.lock (an update moved the checkout): at once, whatever failed before
    onePackage(r, "1.2.0");
    f.set("fail");
    expect((await ensureDeps(r, o())).ok).toBe(false);
    onePackage(r, "1.3.0");
    f.set("ok", "1.3.0");
    t += 1000;
    expect(await ensureDeps(r, o())).toMatchObject({ ok: true, installed: true });
    expect(f.runs()).toBe(4);
    // back at 1.2.0 within the minute (an update that failed, was rolled back and is asked for again): still waits
    onePackage(r, "1.2.0");
    expect(await ensureDeps(r, o())).toMatchObject({ ok: false, installed: false, retryInSec: 59 });
    expect(f.runs()).toBe(4);
    expect(((await ensureDeps(r, o({ person: false }))) as { error: string }).error).toMatch(/; a start tries again after 10 minutes\)$/);
    f.set("ok", "1.2.0");
    expect(await ensureDeps(r, o({ retryMs: 0 }))).toMatchObject({ ok: true, installed: true });
    expect(f.runs()).toBe(5);

    // two at once: the second waits for the first, which failed, and does not install again
    onePackage(r, "1.4.0");
    f.set("fail-slow");
    const [a, b] = await Promise.all([ensureDeps(r, o()), ensureDeps(r, o())]);
    expect([a.ok, a.installed, b.ok, b.installed, (b as { retryInSec?: number }).retryInSec, f.runs()]).toEqual([false, true, false, false, 60, 6]);
  }, 30_000);

  test("(Stage 11.4m, AU2 #5) the start check loads what bin/piayn.ts loads: a module only the supervisor imports (src/env-files.ts) that does not load stops it", () => {
    const d = fresh("broken-module"), plugin = join(d, "broken.ts");
    writeFileSync(plugin, `Bun.plugin({ name: "broken", setup(b) { b.onLoad({ filter: /src.env-files\\.ts$/ }, () => ({ loader: "ts", contents: "throw new Error('piayn-test: env-files does not load');" })); } });\n`);
    const r = Bun.spawnSync({ cmd: [process.execPath, "--no-env-file", "--preload", plugin, join(ROOT, "src", "start-check.ts")], env: { ...process.env, PIAYN_DEPS_INSTALL: "off" }, stdout: "pipe", stderr: "pipe" });
    expect([r.exitCode === 0, r.stderr.toString()]).toEqual([false, expect.stringContaining("piayn-test: env-files does not load")]); // (before: 0, never imported)
  }, 60_000);

  test("prepareRestart asks what a start asks of the home (src/start-check.ts --home, --auth): a broken models.json, --auth token without a login token: restart_start with the reason", async () => {
    const r = standIn("1.0.0", "1.0.0"); // src: the checkout's, so the real start check
    const home = join(r, "home"), data = join(home, "data");
    mkdirSync(data, { recursive: true });
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== "PIAYN_STUB" && k !== "PIAYN_MODELS_JSON" && k !== "PIAYN_HOME") env[k] = v;
    env.PIAYN_DEPS_INSTALL = "off";
    const opts = (auth: "off" | "token", more: Record<string, string> = {}) => ({ dataDir: data, env: { ...env, ...more }, execPath: process.execPath, log: quiet().log, start: { home, auth } });
    expect(await prepareRestart(r, opts("off"))).toEqual({ ok: true, installed: false });
    writeFileSync(join(home, "models.json"), "{ not json");
    const bad = await prepareRestart(r, opts("off"));
    expect(bad).toMatchObject({ ok: false, code: "restart_start", installed: false, error: expect.stringMatching(/^the new server would not start: model config: .+; the running server goes on$/) });
    // a stub server's start does not ask models.json, nor does its check
    expect(await prepareRestart(r, opts("off", { PIAYN_STUB: "1" }))).toEqual({ ok: true, installed: false });
    rmSync(join(home, "models.json"));
    expect(await prepareRestart(r, opts("token"))).toMatchObject({ ok: false, code: "restart_start", error: "the new server would not start: no login token yet: run `piayn token` first (or serve without --auth token); the running server goes on" });
  }, 60_000);
});

describe("a package install or an unpacked archive (Stage 10.9s, D550)", () => {
  /** <t>/bun/install/global/node_modules/pi-all-you-need with spec, package.json's dependencies, its packages hoisted beside it. */
  const globalPkg = (spec: string, deps: Record<string, string>) => {
    const G = join(fresh("global"), "bun", "install", "global"), r = join(G, "node_modules", "pi-all-you-need");
    mkdirSync(r, { recursive: true });
    writeFileSync(join(G, "package.json"), JSON.stringify({ dependencies: { "pi-all-you-need": spec } }));
    writeFileSync(join(r, "package.json"), JSON.stringify({ name: "pi-all-you-need", version: "2026.12.10", dependencies: deps }));
    return { G, r };
  };
  const hoisted = (G: string, name: string, version: string) => { mkdirSync(join(G, "node_modules", name), { recursive: true }); writeFileSync(join(G, "node_modules", name, "package.json"), JSON.stringify({ name, version })); };

  test("checkPackageDeps: the direct dependencies by node's lookup (hoisted or nested), their versions; a reason with the command that installs piayn again", () => {
    const { G, r } = globalPkg("2026.12.10", { "left-pad": "1.1.0", "@s/b": "2.0.0", g: "github:o/g" });
    hoisted(G, "left-pad", "1.1.0");
    mkdirSync(join(r, "node_modules", "@s", "b"), { recursive: true });
    writeFileSync(join(r, "node_modules", "@s", "b", "package.json"), JSON.stringify({ version: "2.0.0" }));
    hoisted(G, "g", "0.0.1");
    expect(checkPackageDeps(r)).toEqual({ ok: true, checked: 3 });
    hoisted(G, "left-pad", "1.0.0");
    rmSync(join(r, "node_modules"), { recursive: true });
    const c = checkPackageDeps(r);
    expect(c).toEqual({ ok: false, kind: "modules", checked: 3, problems: [{ name: "left-pad", have: "1.0.0", want: "1.1.0" }, { name: "@s/b", have: null, want: "2.0.0" }] });
    expect(packageDepsError(installKind(r), c)).toBe("piayn's packages are incomplete or changed: left-pad 1.0.0 → 1.1.0, @s/b (not installed) → 2.0.0 — install piayn again: `bun install -g pi-all-you-need@2026.12.10`");
    const gh = globalPkg("github:kht6163/pi-all-you-need#v2026.12.10", { zz: "1.0.0" });
    expect(packageDepsError(installKind(gh.r), checkPackageDeps(gh.r))).toBe("piayn's packages are incomplete or changed: zz (not installed) → 1.0.0 — install piayn again: `bun install -g github:kht6163/pi-all-you-need#v2026.12.10`");
    const tree = fresh("tree");
    writeFileSync(join(tree, "package.json"), JSON.stringify({ version: "1.0.0", dependencies: { zz: "1.0.0" } }));
    expect(packageDepsError(installKind(tree), checkPackageDeps(tree))).toBe(`piayn's packages are incomplete or changed: zz (not installed) → 1.0.0 — run \`bun install --production\` in ${tree}`);
  });

  test("ensureDeps never installs there, its bun.lock (a GitHub install's) aside: the check only, a log line that says so", async () => {
    const f = fakeInstall();
    f.set("ok", "1.1.0");
    const { G, r } = globalPkg("github:kht6163/pi-all-you-need#v2026.12.10", { "left-pad": "1.1.0" });
    writeLock(r, { "left-pad": "1.1.0" }, { "left-pad": ["left-pad@1.1.0"] }); // the repository's bun.lock and package.json, with no node_modules
    writeFileSync(join(r, "package.json"), JSON.stringify({ name: "pi-all-you-need", version: "2026.12.10", dependencies: { "left-pad": "1.1.0" } }));
    hoisted(G, "left-pad", "1.1.0");
    const q = quiet();
    const opts = { dataDir: join(r, "..", "..", "data"), env: { PIAYN_STUB: "1", PIAYN_DEPS_INSTALL: f.prog }, execPath: "/nonexistent/bun", log: q.log };
    expect(await ensureDeps(r, opts)).toEqual({ ok: true, installed: false, check: { ok: true, checked: 1 } });
    expect(q.lines).toEqual(["dependencies: 1 of piayn's own packages found (a GitHub install: piayn installs none itself)"]);
    hoisted(G, "left-pad", "1.0.0");
    expect(await ensureDeps(r, { ...opts, person: true })).toEqual({ ok: false, installed: false, error: "piayn's packages are incomplete or changed: left-pad 1.0.0 → 1.1.0 — install piayn again: `bun install -g github:kht6163/pi-all-you-need#v2026.12.10`", detail: "" });
    expect([f.runs(), existsSync(join(r, "node_modules"))]).toEqual([0, false]);
  });
});

// ---- bin/piayn.ts in a stand-in checkout ---------------------------------------------------------------------------
/** A stand-in checkout: bin/piayn.ts copied (its import.meta.dir is the stand-in's), src linked, left-pad in its lock. */
function standIn(want: string, have?: string): string {
  const r = checkout("checkout");
  mkdirSync(join(r, "bin"));
  copyFileSync(join(ROOT, "bin", "piayn.ts"), join(r, "bin", "piayn.ts"));
  symlinkSync(join(ROOT, "src"), join(r, "src"));
  onePackage(r, want, have);
  return r;
}
const listening = (out: string) => [...out.matchAll(/\[pid (\d+)\] piayn listening/g)].map((m) => Number(m[1]));
const me = async (base: string) => { try { const r = await fetch(`${base}/api/me`); return r.ok ? await r.json() : null; } catch { return null; } };
const restart = (base: string) => fetch(`${base}/api/restart`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: "{}" }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));

describe("a start whose node_modules differ from bun.lock", () => {
  test("without an install: a clear reason, exit 1, before the server's modules; a failed install: its output, and the next start does not run it again; a good one: the server starts", async () => {
    const f = fakeInstall();
    const r = standIn("1.1.0", "1.0.0");
    const home = join(r, "home");
    const off = await spawnServe({ home, script: join(r, "bin", "piayn.ts") });
    expect(await off.p.exited).toBe(1);
    expect(off.out()).toContain(`piayn: dependencies differ from bun.lock: left-pad 1.0.0 → 1.1.0 — run \`bun install --frozen-lockfile\` in ${r}\n`);
    expect(off.out()).not.toContain("piayn listening");

    // (Stage 11.9l, D595) the port is open while it installs: "starting" with the phase deps; the install fails, the
    // process exits 1 at once and the port is closed with it (no page stays behind a start that cannot come up)
    f.set("fail held");
    const env = { PIAYN_DEPS_INSTALL: f.prog };
    const failed = await spawnServe({ home, script: join(r, "bin", "piayn.ts"), env, readyLine: "running bun install" });
    const during = await fetch(`${failed.base}/api/version`);
    expect([during.status, await during.json()]).toEqual([503, { error: "piayn is starting", code: "server_starting", phase: "deps" }]);
    const page = await (await fetch(`${failed.base}/`, { headers: { "accept-language": "en" } })).text();
    expect(page).toContain("piayn is checking and installing its dependencies");
    writeFileSync(join(f.dir, "go"), "");
    expect(await failed.p.exited).toBe(1);
    expect(await fetch(`${failed.base}/api/version`).then(() => "answered", () => "refused")).toBe("refused");
    rmSync(join(f.dir, "go"));
    expect(failed.out()).toContain(`running bun install --frozen-lockfile --no-progress in ${r}`);
    expect(failed.out()).toContain("(bun install exited 1)\n");
    expect(failed.out()).toContain("error: GET https://registry.npmjs.org/left-pad - 503");
    const second = await spawnServe({ home, script: join(r, "bin", "piayn.ts"), env });
    expect(await second.p.exited).toBe(1);
    expect(second.out()).toMatch(/an install for this bun\.lock failed at \S+; a start tries again after 10 minutes/);
    expect(f.runs()).toBe(1);

    f.set("ok", "1.1.0");
    rmSync(join(home, "data", "deps-install.json"));
    const good = await spawnServe({ home, script: join(r, "bin", "piayn.ts"), env });
    try {
      expect(listening(good.out()).length).toBe(1);
      expect(good.out()).toMatch(/bun install finished in \d+\.\d s \(exit 0\)/);
      expect(f.runs()).toBe(2);
    } finally { good.p.kill("SIGTERM"); await good.p.exited; }
  }, 90_000);
});

describe("Settings > General > Restart server (POST /api/restart under --supervise)", () => {
  test("a failed install or code that does not load: 409 with the reason, the server goes on; else the restart (bun install first when needed)", async () => {
    const f = fakeInstall();
    const r = standIn("1.0.0", "1.0.0");
    // the code on disk does not load while `marker` is there (a preload of the server and of the check it runs)
    const marker = join(r, "broken"), preload = join(r, "broken.ts");
    writeFileSync(preload, `import { existsSync } from "node:fs";\nif (process.argv[1]?.endsWith("start-check.ts") && existsSync(${JSON.stringify(marker)})) throw new Error("piayn-test: the new code does not load");\n`);
    const s = await spawnServe({ home: join(r, "home"), script: join(r, "bin", "piayn.ts"), args: ["--supervise"], env: { PIAYN_DEPS_INSTALL: f.prog, PIAYN_SUPERVISE_BACKOFF_MS: "50", BUN_OPTIONS: `--preload ${preload}` } });
    try {
      await poll("the first start", () => listening(s.out()).length === 1, { ms: 30_000, every: 50 });
      const first = (await me(s.base))!;
      expect(first.supervised).toBe(true);

      // new dependencies whose install fails (slowly: a second POST meanwhile is busy)
      onePackage(r, "1.1.0");
      f.set("fail-slow");
      const [a, b] = await Promise.all([restart(s.base), Bun.sleep(300).then(() => restart(s.base))]);
      expect(b).toEqual({ status: 409, j: { error: "a restart is being prepared already", code: "restart_busy" } });
      expect(a.status).toBe(409);
      expect(a.j).toMatchObject({ code: "restart_deps", error: expect.stringContaining("left-pad 1.0.0 → 1.1.0"), params: { installed: true, detail: expect.stringContaining("registry.npmjs.org/left-pad - 503") } });
      // (the log line goes out before the answer, but this process reads the server's output on its own time)
      await poll("the log line", () => s.out().includes("restart requested from the web UI, not made: dependencies differ from bun.lock"), { ms: 10_000, every: 20 });
      // (Stage 10.9u) asked again and again: no install for that bun.lock within the minute, the time left
      const runsAfter = f.runs();
      for (let i = 0; i < 3; i++) {
        const again = await restart(s.base);
        const left = again.j.params?.retryInSec; // (read first: bun's toMatchObject puts an asymmetric matcher in its place)
        expect([typeof left, left > 0 && left <= 60]).toEqual(["number", true]);
        expect(again).toMatchObject({ status: 409, j: { code: "restart_deps_wait", params: { installed: false, retryInSec: left } } });
        expect(again.j.error).toEndWith(`; try again in ${left} s)`);
      }
      expect(f.runs()).toBe(runsAfter);

      // installed (another bun.lock: at once), but the code does not load
      writeFileSync(marker, "");
      onePackage(r, "1.1.1");
      f.set("ok", "1.1.1");
      const c = await restart(s.base);
      expect(c).toMatchObject({ status: 409, j: { code: "restart_start", params: { installed: true, detail: expect.stringContaining("piayn-test: the new code does not load") } } });
      expect(c.j.error).toBe("the server's code on disk does not load (exit 1); the dependencies were installed; the running server goes on");
      await Bun.sleep(300);
      expect([listening(s.out()).length, (await me(s.base))?.boot]).toEqual([1, first.boot]);

      // fixed, and newer dependencies again: installed, then the restart
      rmSync(marker);
      onePackage(r, "1.2.0");
      f.set("ok", "1.2.0");
      const runs = f.runs();
      expect(await restart(s.base)).toEqual({ status: 200, j: { ok: true, installed: true } });
      expect(f.runs()).toBe(runs + 1);
      await poll("the restart", () => listening(s.out()).length === 2, { ms: 30_000, every: 50 });
      await poll("the new process to answer", async () => { const m = await me(s.base); return !!m && m.boot !== first.boot; }, { ms: 30_000, every: 50 });
      expect(s.out()).toContain("restart requested from the web UI (dependencies installed)");
      // nothing to install: the restart as before
      expect(await restart(s.base)).toEqual({ status: 200, j: { ok: true } });
      await poll("the second restart", () => listening(s.out()).length === 3, { ms: 30_000, every: 50 });
      expect(f.runs()).toBe(runs + 1);
      s.p.kill("SIGTERM");
      expect(await s.p.exited).toBe(0);
    } finally { s.p.kill("SIGKILL"); await s.p.exited; }
  }, 120_000);

  test("(Stage 10.9u) supervised, not a stub: a broken models.json is 409 restart_start and the server goes on; a .env changed since the start: the restart's log names its keys, never a value", async () => {
    const r = standIn("1.0.0", "1.0.0");
    writeFileSync(join(r, ".env"), "PIAYN_TEST_NOTE_A=first-a\nPIAYN_TEST_NOTE_B=same-b\n");
    const home = join(r, "home");
    const s = await spawnServe({ home, script: join(r, "bin", "piayn.ts"), cwd: r, args: ["--supervise"], env: { PIAYN_STUB: undefined } }); // (not a stub: no tests' knob is read)
    try {
      await poll("the first start", () => listening(s.out()).length === 1, { ms: 30_000, every: 50 });
      const first = (await me(s.base))!;
      writeFileSync(join(home, "models.json"), "{ not json");
      const bad = await restart(s.base);
      expect(bad).toMatchObject({ status: 409, j: { code: "restart_start", error: expect.stringMatching(/^the new server would not start: model config: .+; the running server goes on$/) } });
      await Bun.sleep(300);
      expect([listening(s.out()).length, (await me(s.base))?.boot]).toEqual([1, first.boot]);

      rmSync(join(home, "models.json"));
      writeFileSync(join(r, ".env"), "PIAYN_TEST_NOTE_A=changed-a-value\nPIAYN_TEST_NOTE_B=same-b\nexport PIAYN_TEST_NOTE_C='new-c'\n");
      expect(await restart(s.base)).toEqual({ status: 200, j: { ok: true } });
      await poll("the restart", () => listening(s.out()).length === 2, { ms: 30_000, every: 50 });
      expect(s.out()).toContain("a .env file changed since piayn started (PIAYN_TEST_NOTE_A, PIAYN_TEST_NOTE_C): the restarted server keeps the environment of that start; stop piayn (Ctrl+C) and start it again to use the change");
      expect([s.out().includes("changed-a-value"), s.out().includes("new-c")]).toEqual([false, false]);
      s.p.kill("SIGTERM");
      expect(await s.p.exited).toBe(0);
    } finally { s.p.kill("SIGKILL"); await s.p.exited; }
  }, 120_000);
});
