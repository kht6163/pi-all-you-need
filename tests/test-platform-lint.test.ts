// related: whole-tree tests/ eval/
// The tests run on macOS too (Stage 10.6o, design .wt/notes/10.6/design-mac-tests.md §4; user decision 2026-12-08: the
// whole suite on macOS, a blocking CI job). tests/platform-lint.test.ts keeps Linux-only words out of the server; this
// keeps them out of the tests, their helpers and fixtures and the test runner (scripts/test-run.ts, scripts/capped.ts),
// and (Stage 12.6l) out of the agent eval (eval/: its code and each task's scripts and commands, which
// tests/eval-harness.test.ts runs — a task's `sed -i` broke the macOS job, CI run 49737139548),
// so that a test written on Linux does not first break on the macOS job:
//   L1 the code (comments taken out: the TypeScript parser; a shell or perl fixture's `#` lines) names no Linux-only
//      tool, option or path — but in the files listed in EXCEPTIONS, each with its kind and reason; an exception whose
//      file no longer holds the word fails too (the list only shrinks).
//   L2 a `linux-only` file skips on other systems in one shape — `skipIf(` on `process.platform`, saying so:
//        // Linux only: <why>
//        const LINUX_ONLY = process.platform === "linux";
//        if (!LINUX_ONLY) console.warn(`tests/<file>: <what> skipped on ${process.platform} (Linux only: <why>)`);
//        describe.skipIf(!LINUX_ONLY)("…", …);   // or test.skipIf(!LINUX_ONLY)
//      and no other file skips on Linux alone (no hidden skip: only the listed files, with their reason). On Linux
//      nothing is skipped.
//   L3 a test file that runs the service CLI (bin/piayn.ts service …) or a function of src/service*.ts that runs
//      launchctl, systemctl or journalctl names the fake ones (NO_LAUNCHCTL / PIAYN_LAUNCHCTL and NO_SYSTEMCTL /
//      PIAYN_SYSTEMCTL) or passes its own `program` — on macOS a test once ran the real `launchctl bootstrap` (§1a).
// A word lint: a command built at run time or a GNU-only output it expects is the macOS job's to find. Run:
//   bun test tests/test-platform-lint.test.ts
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { codeOf, scriptCodeOf } from "./helpers/code-of.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

const SELF = "tests/test-platform-lint.test.ts";

/** Is this file a script (`#!` first) with no extension or a .sh (a fixture, an eval task's)? Then it is read as one. */
const isScript = (rel: string, text: string) => (rel.endsWith(".sh") || !/\.[A-Za-z0-9]+$/.test(rel)) && text.startsWith("#!");

/** The files the lint reads (relative to the root): tests/ (.ts, .tsx, .mjs; the fixtures' scripts too), the runner and
 * eval/ (.ts and the tasks' .sh). */
function targetFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      const rel = relative(ROOT, p);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs)$/.test(e.name)) out.push(rel);
      else if (rel.startsWith("tests/fixtures/") && isScript(rel, readFileSync(p, "utf8").slice(0, 2))) out.push(rel);
    }
  };
  walk(join(ROOT, "tests"));
  const walkEval = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walkEval(p);
      else if (/\.(ts|tsx|mjs|sh)$/.test(e.name)) out.push(relative(ROOT, p));
    }
  };
  walkEval(join(ROOT, "eval"));
  out.push("scripts/test-run.ts", "scripts/capped.ts");
  return out.filter((f) => f !== SELF).sort(); // (this file holds the words' own list)
}

/** The code of a file: a script's lines without its comments, a TypeScript file without its comments. */
function codeOfFile(rel: string, text: string): string {
  if (isScript(rel, text)) return /^#!.*\bbun\b/.test(text.split("\n", 1)[0]!) ? codeOf(`${rel}.ts`, text) : scriptCodeOf(text);
  return codeOf(rel, text);
}

const USR_BIN_ONLY = "sleep|kill|ps|cat|ls|rm|mkdir|echo|date|cp|mv|ln|chmod|pwd|sh|bash|dd|hostname"; // macOS: /bin only
const BIN_ONLY = "true|false|env|grep|sed|awk|tr|cut|head|tail|sort|wc|xargs|id|touch|which|uname|git|perl|python3?|readlink|stat|ssh"; // macOS: /usr/bin only
/** What only Linux has: a tool, an option of GNU's, a path. A word is a name and the pattern that finds it. */
export const WORDS: [string, RegExp][] = [
  ["/proc", /(?<![\w.])\/proc(?![\w.])/],
  ["/sys", /(?<![\w.])\/sys\/(?:fs|class|kernel)\b/],
  // util-linux's setsid(1) and setpriv(1); not perl's POSIX::setsid(), a setsid() call, a key or a message's `setsid:`
  ["setsid", /(?<!::)\bsetsid\b(?!\s*[(:])/],
  ["setpriv", /\bsetpriv\b(?!\s*:)/],
  ["flock", /(?<![\w.-])flock\b(?!\s*\()/], // the command (util-linux), not a flock() call
  ["prlimit", /\bprlimit\b/],
  ["libc.so", /\blibc\.so\b/],
  ["systemd-run", /\bsystemd-run\b/],
  ["bwrap", /\bbwrap\b/],
  ["unshare", /\b(?:unshare|nsenter)\b/],
  ["stat -c", /\bstat\b["',\s]+-c\b/],
  ["readlink -f", /\breadlink\b["',\s]+-f\b/],
  ["sed -i", /\bsed\b["',\s]+-i(?![\w.])(?!["',\s]*(?:''|""))/], // GNU's in-place without a suffix (BSD's takes one: -i '' or -i.bak)
  ["xargs -r", /\bxargs\b["',\s]+-r\b/],
  ["date -d", /\bdate\b["',\s]+-d\b/],
  // GNU timeout(1): an argv's program ("timeout", then its duration or option), a shell line's (timeout 5 cmd, timeout -s KILL …)
  ["timeout", /\[\s*["'`](?:\/usr\/bin\/)?timeout["'`]\s*,\s*["'`](?:-|\d)|(?<![\w.-])timeout\s+(?:-[sk]\b|--\w|\d+[smh]?\s+\S)/],
  ["/usr/bin path", new RegExp(`(?<![\\w./-])/usr/bin/(?:${USR_BIN_ONLY})(?![\\w.-])`)],
  ["/bin path", new RegExp(`(?<![\\w./-])/bin/(?:${BIN_ONLY})(?![\\w.-])`)],
  ["/usr/lib/openssh", /(?<![\w.])\/usr\/lib\/openssh\b/],
  ["/run/user", /(?<![\w.])\/run\/user\//],
  ["/dev/shm", /(?<![\w.])\/dev\/shm\b/],
];

type Kind = "linux-only" | "data" | "where-present";
/**
 * The files whose code may hold a word:
 * - `linux-only`: a test of what only Linux has — a test file skips it elsewhere in L2's shape (words may be empty: the
 *   skip is the reason); a helper or fixture's Linux branch is reached only from such a test (its reason says who);
 * - `data`: the word is not run here (another lint's list, an argv or environment a pure function gets, a value the
 *   app writes or shows, a string the test says is absent, a test's name);
 * - `where-present`: run only where the machine has it (an existsSync, Bun.which or try in the same file), the same
 *   test going on without it elsewhere.
 * Now on main (Stage 10.6o); a track that adds a word makes it portable or lists it here.
 */
export const EXCEPTIONS: Record<string, { words: string[]; kind: Kind; why: string }> = {
  // linux-only
  "tests/service.test.ts": { words: ["flock", "systemd-run", "timeout", "/bin path"], kind: "linux-only",
    why: "systemd's CLI tests (systemdTest) skip off Linux; the words are the old lock's name, systemd-run in test names, scripts/service-check.sh's text and a unit's ExecStart" },
  "tests/service-cgroup.test.ts": { words: ["/proc", "systemd-run"], kind: "linux-only", why: "systemd's cgroup and /proc (the service's cgroup, its members)" },
  "tests/host-runner.test.ts": { words: ["setsid", "prlimit", "bwrap"], kind: "linux-only",
    why: "the file size limit test runs util-linux's prlimit; setsid is a wait's message (the child is own-session's), bwrap a word the shell script must not hold" },
  "tests/helpers.test.ts": { words: ["setpriv", "/run/user"], kind: "linux-only",
    why: "a test server outlives no test process: setpriv's parent-death signal; /run/user is a session variable the env helpers must drop" },
  "tests/helpers/systemctl.ts": { words: ["/proc", "flock", "systemd-run"], kind: "linux-only",
    why: "the fake systemd: its server's end (/proc cmdline, the flock wrapper) only for service.test.ts's systemd tests; systemd-run is a trap script's name" },
  "tests/fixtures/fake-systemctl": { words: ["setsid", "flock"], kind: "linux-only",
    why: "the fake systemd's start (setsid flock): only service.test.ts's systemd tests start a unit; service-ctl.test.ts reads its call log only" },
  // where-present
  "tests/helpers/server.ts": { words: ["setpriv"], kind: "where-present", why: "WITH_TEST: setpriv's parent-death signal in front of a test server where /usr/bin/setpriv is" },
  "eval/lib/server.ts": { words: ["setpriv"], kind: "where-present", why: "WITH_PDEATH: setpriv's parent-death signal in front of a trial's server where /usr/bin/setpriv is" },
  "tests/helpers/sshd.ts": { words: ["/usr/lib/openssh"], kind: "where-present", why: "sftp-server: Debian's path or macOS' /usr/libexec, the first that exists" },
  "scripts/capped.ts": { words: ["systemd-run"], kind: "where-present", why: "the run's memory cap through systemd-run --user --scope where Bun.which finds it, else bun as it is" },
  "tests/dom-print.test.ts": { words: ["/proc"], kind: "where-present", why: "the child's RSS from /proc/<pid>/status in a try (elsewhere the output and time caps only)" },
  // data
  "tests/platform-lint.test.ts": { words: ["/proc", "setsid", "setpriv", "prlimit", "libc.so", "stat -c"], kind: "data", why: "the server's word lint: its words" },
  "tests/mac-smoke-lint.test.ts": { words: ["/proc", "setsid", "setpriv", "stat -c", "readlink -f", "sed -i", "xargs -r", "timeout"], kind: "data",
    why: "the smoke's bash 3.2 lint: the words it refuses and its samples" },
  "tests/quiet-bounds.test.ts": { words: ["/proc", "stat -c"], kind: "data",
    why: "a lint of the files that dropped them; a probe runs GNU's and BSD's stat side by side to show the app needs neither" },
  "tests/platform-path-env.test.ts": { words: ["/proc", "setsid", "setpriv"], kind: "data", why: "a lint: the stage's files name none" },
  "tests/mcp-macos.test.ts": { words: ["/proc", "setsid", "setpriv"], kind: "data", why: "a lint of MCP's files; setsid'd in a test's name (the grandchild is own-session's)" },
  "tests/ssh-platform.test.ts": { words: ["/proc", "setsid", "setpriv"], kind: "data", why: "a lint of the SSH files; setsid in a test's name" },
  "tests/lifeline-marks.test.ts": { words: ["setsid", "setpriv", "/bin path"], kind: "data",
    why: "test names, hostArgv's argv (a pure function)" },
  "tests/lifeline.test.ts": { words: ["/proc", "setsid", "setpriv", "timeout"], kind: "data", why: "the lifeline script must hold none; ps fixture lines and a test's name" },
  "tests/bounds-c2.test.ts": { words: ["/proc"], kind: "data", why: "a lint: src/mcp/fetch.ts and src/bind.ts read no /proc" },
  "tests/unit-home.test.ts": { words: ["/proc", "libc.so"], kind: "data", why: "a lint: src/lock.ts holds none" },
  "tests/platform-proc.test.ts": { words: ["/proc", "/usr/bin path"], kind: "data", why: "a test's name; psBin's candidates (an exists function given)" },
  "tests/endpoints.test.ts": { words: ["/proc"], kind: "data", why: "a test's name (no /proc)" },
  "tests/ssh-helper-os.test.ts": { words: ["/proc", "/bin path"], kind: "data", why: "a test's name; the PATH lookup's expected candidates" },
  "tests/lsp-runtime-env.test.ts": { words: ["/proc"], kind: "data", why: "values the runtime path checks refuse" },
  "tests/agy-worker.test.ts": { words: ["setsid"], kind: "data", why: "a command the agy hook refuses" },
  "tests/mcp-fixtures.test.ts": { words: ["setsid"], kind: "data", why: "a test's name (the fake MCP server's grandchild)" },
  "tests/mcp-stdio.test.ts": { words: ["setsid"], kind: "data", why: "a test's name (the grandchild is the fake's)" },
  "tests/host-launch.test.ts": { words: ["setpriv", "prlimit", "/bin path"], kind: "data",
    why: "test names (no setpriv); hostArgv's prefix and argv (a pure function); /bin/true in calls refused before any spawn" },
  "tests/web-antigravity-settings.test.tsx": { words: ["setpriv"], kind: "data", why: "an argv the page shows" },
  "tests/capped.test.ts": { words: ["systemd-run", "/run/user"], kind: "data", why: "capped's plan from a given probe and environment (a pure function)" },
  "tests/git-host.test.ts": { words: ["bwrap", "/bin path", "/run/user"], kind: "data",
    why: "a test's name (no bwrap); /bin/false in git's config and environment the app writes; an environment the jail drops" },
  "tests/lsp.test.ts": { words: ["bwrap"], kind: "data", why: "an error message the language server state keeps" },
  "tests/mcp-import.test.ts": { words: ["timeout", "/bin path"], kind: "data", why: "command lines the import reads and servers it counts (none run)" },
  "tests/mcp-no-pins.test.ts": { words: ["/bin path"], kind: "data", why: "a command runtimeFound looks at (not run)" },
  "tests/mcp-remote-docker.test.ts": { words: ["/run/user"], kind: "data", why: "a remote Linux host's DOCKER_HOST" },
  "tests/host-mode.test.ts": { words: ["/run/user"], kind: "data", why: "session variables the host environment drops" },
  "tests/service-ctl.test.ts": { words: ["/run/user"], kind: "data", why: "session variables ctlEnv passes or drops" },
  "tests/pr-watch.test.ts": { words: ["/bin path", "/run/user"], kind: "data", why: "git's config the app writes (core.sshCommand=/bin/false); an environment it drops" },
  "tests/ssh-argv.test.ts": { words: ["/bin path"], kind: "data", why: "ssh's argv (ProxyCommand=/bin/false) the app builds" },
  "tests/ssh-fixtures.test.ts": { words: ["/bin path"], kind: "data", why: "ssh's argv (ProxyCommand=/bin/false) the app builds; a test's name" },
  "tests/ssh-transport.test.ts": { words: ["/bin path"], kind: "data", why: "ssh's argv (ProxyCommand=/bin/false) the app builds" },
  "tests/fixtures/fake-ssh": { words: ["/bin path"], kind: "data", why: "the fake reads ProxyCommand=/bin/false from the app's argv (never runs it)" },
  "tests/plan.test.ts": { words: ["sed -i"], kind: "data", why: "a command the plan mode classifies" },
};

/**
 * A skip on the platform being Linux: skipIf/if/todoIf whose condition names linux (LINUX_ONLY, "linux", isLinux …),
 * or a test that returns early off Linux (`if (process.platform !== "linux") return`, `if (!LINUX_ONLY) return`).
 */
function linuxSkips(rel: string, text: string, c: string): string[] {
  const early = [...c.matchAll(/if\s*\(\s*(?:process\.platform\s*!==?\s*["']linux["']|!\s*\w*LINUX\w*)\s*\)\s*\{?\s*return\b/gi)].map((m) => m[0]);
  if (!/linux/i.test(c) || !/\b(?:skipIf|if|todoIf)\s*\(/.test(c)) return early;
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^(skipIf|if|todoIf)$/.test(n.expression.name.text)
      && n.arguments.some((a) => /linux/i.test(a.getText(sf)))) out.push(n.getText(sf).slice(0, 80));
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return [...out, ...early];
}

/** The service runners (src/service*.ts) a test may call only with fakes. */
const SERVICE_RUNNERS = ["serviceCommand", "launchdCommand", "launchdSupervision", "launchdService", "runLaunchctl", "runSystemctl", "runJournalctl",
  "ownLaunchctl", "restartOwnUnit"];
/** Does the file run the service CLI or a service runner? */
function runsService(c: string): boolean {
  return new RegExp(`\\b(?:${SERVICE_RUNNERS.join("|")})\\s*\\(`).test(c) || /piayn\.ts\W{0,8}service\b/.test(c);
}
const isTestFile = (f: string) => /\.test\.tsx?$/.test(f);

const files = targetFiles();
const text = new Map(files.map((f) => [f, readFileSync(join(ROOT, f), "utf8")]));
const code = new Map(files.map((f) => [f, codeOfFile(f, text.get(f)!)]));
const wordsIn = (c: string) => WORDS.filter(([, re]) => re.test(c)).map(([w]) => w);

describe("the tests assume no Linux (L1-L3)", () => {
  test("the lint itself: comments go, the code stays; each word is found, its portable forms are not", () => {
    const t = codeOfFile("tests/x.test.ts", "// setsid\nconst a = \"/proc/1\"; /* setpriv */ const b = `${a}//x`; const r = /\\/proc/;\n");
    expect([/setsid|setpriv/.test(t), t.includes("\"/proc/1\""), t.includes("`${a}//x`"), t.includes("/\\/proc/")]).toEqual([false, true, true, true]);
    const sh = codeOfFile("tests/fixtures/fake-x", "#!/bin/bash\n# setsid flock\n  # /proc\nexec setsid \"$@\"\n");
    expect([wordsIn(sh), codeOfFile("tests/fixtures/fake-y", "#!/usr/local/bin/bun\n// setsid\nconst x = \"/proc\";\n").includes("setsid")]).toEqual([["setsid"], false]);
    // (Stage 12.6l) an eval task's .sh is read as a script: its `#` lines go, its sed -i stays
    expect(wordsIn(codeOfFile("eval/tasks/x/solution/solve.sh", "#!/usr/bin/env bash\n# timeout 5 x\nsed -i 's/a/b/g' src/*.ts\n"))).toEqual(["sed -i"]);
    const caught: Record<string, string> = {
      "/proc": "readFileSync(`/proc/${pid}/stat`)", "/sys": "\"/sys/fs/cgroup\"", setsid: "[\"setsid\", \"sh\"]", setpriv: "\"/usr/bin/setpriv\"",
      flock: "flock -n 9", prlimit: "prlimit --nofile=1", "libc.so": "dlopen(\"libc.so.6\")", "systemd-run": "systemd-run --user", bwrap: "[\"bwrap\"]",
      unshare: "nsenter -t 1", "stat -c": "[\"stat\", \"-c\", \"%s\"]", "readlink -f": "readlink -f x", "sed -i": "sed -i 's/a/b/' f",
      "xargs -r": "xargs -r kill", "date -d": "date -d @0", timeout: "spawnSync([\"timeout\", \"5\", \"x\"])", "/usr/bin path": "\"/usr/bin/sleep\"",
      "/bin path": "\"/bin/true\"", "/usr/lib/openssh": "\"/usr/lib/openssh/sftp-server\"", "/run/user": "\"/run/user/1000\"", "/dev/shm": "\"/dev/shm/x\"",
    };
    expect(WORDS.map(([w]) => [w, wordsIn(caught[w] ?? "")])).toEqual(WORDS.map(([w]) => [w, [w]]));
    for (const ok of ["import { psTable } from \"../src/platform/proc.ts\"", "/usr/bin/perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV'", "flock(fd)",
      "sed -i '' 's/a/b/' f", "[\"sed\", \"-i\", \"\", \"s/a/b/\"]", "sed -i.bak 's/a/b/' f", "perl -pi -e 's/a/b/' f", "\"/bin/sleep\"", "\"/usr/bin/env\"",
      "\"/usr/bin/true\"", "\"/bin/sh\"", "\"/usr/local/bin/git\"", "{ timeout: 5000 }", "expect(r.reason).toBe(\"timeout\")", "a timeout of 5 s",
      "\"/sys/x\"", "\"/proc.ts\"", "\"/run/x\"", "defined(POSIX::setsid()) or die \"x: setsid: $!\"", "{ setpriv: null }", "[\"ok\", \"timeout\", \"dns\"]"])
      expect([ok, wordsIn(ok)]).toEqual([ok, []]);
  });

  test("L1: only the listed files hold a Linux-only word in their code, and each listed file still does", () => {
    const found: string[] = [];
    for (const [f, c] of code) for (const w of wordsIn(c)) found.push(`${f}: ${w}`);
    const listed = Object.entries(EXCEPTIONS).flatMap(([f, e]) => e.words.map((w) => `${f}: ${w}`));
    // a new use: make it portable (src/platform/proc.ts, ps, /bin/sleep, a bun spawn's timeout, tests/fixtures/own-session …)
    // or list it in EXCEPTIONS with its kind and reason
    expect(found.filter((x) => !listed.includes(x))).toEqual([]);
    expect(listed.filter((x) => !found.includes(x))).toEqual([]); // a stale exception: remove it
    expect(files.length).toBeGreaterThan(400);
    expect(Object.entries(EXCEPTIONS).filter(([f, e]) => !e.why || (!e.words.length && !(e.kind === "linux-only" && isTestFile(f)))).map(([f]) => f)).toEqual([]);
    // where-present: the same file finds out whether the machine has it
    const unguarded = Object.entries(EXCEPTIONS).filter(([f, e]) => e.kind === "where-present" && !/\bexistsSync\(|\bBun\.which\(|\bcatch\b/.test(code.get(f) ?? ""));
    expect(unguarded.map(([f]) => f)).toEqual([]);
  }, TREE_LINT_MS);

  test("L2: a linux-only file skips elsewhere in the one shape and says so; no other file skips on Linux alone", () => {
    const only = Object.entries(EXCEPTIONS).filter(([, e]) => e.kind === "linux-only").map(([f]) => f);
    const shape = (c: string) => [/\bskipIf\(/.test(c), /process\.platform/.test(c), /console\.warn\([^;]*skipped on/.test(c)];
    const tests = only.filter(isTestFile);
    expect(tests.map((f) => [f, shape(code.get(f) ?? "")])).toEqual(tests.map((f) => [f, [true, true, true]]));
    const hidden = files.filter((f) => !tests.includes(f) && /\.(ts|tsx|mjs)$/.test(f)).flatMap((f) => linuxSkips(f, text.get(f)!, code.get(f)!).map((s) => `${f}: ${s}`));
    expect(hidden).toEqual([]); // list the file as linux-only (with its reason) or make the test portable
    const probe = "const LINUX_ONLY = process.platform === \"linux\";\ndescribe.skipIf(!LINUX_ONLY)(\"x\", () => {});\ntest(\"y\", () => { if (process.platform !== \"linux\") return; });\n";
    expect([linuxSkips("x.test.ts", probe, probe).length, linuxSkips("x.test.ts", "test.skipIf(!psBin())(\"z\", () => {});", "test.skipIf(!psBin())").length]).toEqual([2, 0]);
  }, TREE_LINT_MS);

  test("L3: a test that runs the service CLI or a service runner names the fake launchctl and systemctl (or its own program)", () => {
    const bad = [...code].filter(([f, c]) => f.startsWith("tests/") && runsService(c)
      && !(/\b(?:NO_LAUNCHCTL|PIAYN_LAUNCHCTL|program)\b/.test(c) && /\b(?:NO_SYSTEMCTL|PIAYN_SYSTEMCTL|program)\b/.test(c))).map(([f]) => f);
    expect(bad).toEqual([]);
    expect([runsService("Bun.spawn([bun, join(ROOT, \"bin/piayn.ts\"), \"service\", \"install\"])"), runsService("await launchdSupervision({ run })"), runsService("serviceArgs()")])
      .toEqual([true, true, false]);
  }, TREE_LINT_MS);
});
