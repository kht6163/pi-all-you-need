// Stage 7.8g: scripts/related-tests.ts (`bun run related`) picks the tests a change touches, and scripts/test-run.ts
// (`bun run test`) runs the suite with a TMPDIR of its own that must be empty at the end (D410: what
// tests/ssh-remote-leak.test.ts checked for one file). Pure functions only: no git, no run of the suite.
// Run: bun test tests/related-tests.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commitsOf, dependents, e2ePattern, failedFiles, importsOf, pick, stem, testKind, type Input } from "../scripts/related-tests.ts";
import { E2E_APART, isReport, leftAtEnd, listing, shardsOf, steps, TEST_WEB_CACHE } from "../scripts/test-run.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-related-");

describe("scripts/related-tests.ts", () => {
  const graphOf = (files: Record<string, string>) => {
    const have = new Set(Object.keys(files));
    return new Map(Object.entries(files).map(([f, t]) => [f, importsOf(f, t, (p) => have.has(p))]));
  };

  test("importsOf: relative specifiers of from, import(), require and a bare import, resolved to the files that exist (.ts, .js, index.ts)", () => {
    const have = new Set(["src/a.ts", "src/b.js", "src/c/index.ts", "tests/helpers/env.ts"]);
    const text = `import { a } from "./a.ts";\nimport "./b";\nconst c = await import("./c");\nrequire('../tests/helpers/env.ts');\nimport x from "node:fs";\nimport y from "./gone.ts";`;
    expect(importsOf("src/main.ts", text, (p) => have.has(p)).sort()).toEqual(["src/a.ts", "src/b.js", "src/c/index.ts", "tests/helpers/env.ts"]);
  });

  test("dependents: whoever reaches a target through imports, never past a file `through` refuses, `depth` steps at most", () => {
    const g = new Map([["t1", ["mid"]], ["mid", ["leaf"]], ["t2", ["hub"]], ["hub", ["leaf"]], ["t3", ["t1"]]]);
    expect([...dependents(g, ["leaf"])].sort()).toEqual(["hub", "leaf", "mid", "t1", "t2", "t3"]);
    expect([...dependents(g, ["leaf"], (f) => f !== "hub")].sort()).toEqual(["hub", "leaf", "mid", "t1", "t3"]); // (hub itself, none behind it)
    expect([...dependents(g, ["leaf"], () => true, 2)].sort()).toEqual(["hub", "leaf", "mid", "t1", "t2"]);
  });

  test("testKind and stem: a test file, an e2e module, anything else; the name a match uses", () => {
    expect([testKind("tests/teams.test.ts"), testKind("tests/e2e.d/phone-keyboard.ts"), testKind("tests/helpers/env.ts"), testKind("src/a.ts")])
      .toEqual([{ kind: "file", name: "tests/teams.test.ts" }, { kind: "e2e", name: "phone-keyboard" }, null, null]);
    expect(["public/app.d/teams.js", "src/features/push-http.ts", "tests/ui-pip.test.ts", "tests/fixtures/fake-ssh"].map(stem)).toEqual(["teams", "push-http", "ui-pip", "fake-ssh"]);
  });

  const base = (over: Partial<Input>): Input => {
    const tests = ["tests/teams.test.ts", "tests/ui-teams.test.ts", "tests/teams-models.test.ts", "tests/push.test.ts", "tests/mask.test.ts",
      "tests/ui-sources.test.ts", "tests/src-modules.test.ts", "tests/ssh.test.ts", "tests/other.test.ts"];
    const texts: Record<string, string> = {
      "tests/ui-sources.test.ts": "for (const s of uiCode()) check(s);",
      "tests/src-modules.test.ts": 'readdirSync(join(ROOT, "src"), { recursive: true })',
      "tests/ssh.test.ts": 'const bin = join(ROOT, "tests", "fixtures", "fake-ssh");',
    };
    const graph = graphOf({
      "tests/mask.test.ts": 'import { mask } from "../src/mask.ts";',
      "tests/push.test.ts": 'import { startServer } from "./helpers/server.ts";',
      "tests/helpers/server.ts": 'import { x } from "../../src/mask.ts";',
      "tests/other.test.ts": 'import "../src/uses-mask.ts";',
      "src/uses-mask.ts": 'import "./mask.ts";',
      "src/mask.ts": "", "src/server.ts": 'import "./mask.ts";',
    });
    return { changed: [], tests, e2e: ["teams", "teams-drawer", "pip"], graph, commits: [], text: (t) => texts[t] ?? "", ...over };
  };
  const names = (p: ReturnType<typeof pick>) => [...p.files, ...p.e2e.map((m) => `e2e:${m}`)];

  test("pick: a changed test is picked, a changed e2e module is its steps; a deleted one is not", () => {
    const p = pick(base({ changed: ["tests/push.test.ts", "tests/e2e.d/pip.ts", "tests/gone.test.ts", "tests/e2e.d/gone.ts"] }));
    expect([names(p), p.hubs, p.why.get("e2e:pip")]).toEqual([["tests/push.test.ts", "e2e:pip"], [], "changed"]);
  });

  test("pick: a file's name picks its tests and e2e modules (ui-<x>, <x>-*), the area's guards come too; imports never through a test helper", () => {
    const p = pick(base({ changed: ["public/app.d/teams.js"] }));
    expect(names(p)).toEqual(["tests/teams-models.test.ts", "tests/teams.test.ts", "tests/ui-sources.test.ts", "tests/ui-teams.test.ts", "e2e:teams", "e2e:teams-drawer"]);
    const q = pick(base({ changed: ["src/mask.ts"] }));
    // mask.test imports it, other.test through src/uses-mask.ts; push.test only through tests/helpers/server.ts (a hub): not
    expect(names(q)).toEqual(["tests/mask.test.ts", "tests/other.test.ts", "tests/src-modules.test.ts"]);
    expect(q.why.get("tests/other.test.ts")).toBe("imports");
  });

  test("pick: the tests changed with a file in the history (a commit of many tests says nothing; an often changed file needs them more often)", () => {
    const many = ["src/x.ts", ...Array.from({ length: 11 }, (_, i) => `tests/t${i}.test.ts`)];
    const p = pick(base({ changed: ["src/x.ts"], commits: [["src/x.ts", "tests/push.test.ts", "GUIDE.md"], many, ["src/y.ts", "tests/ssh.test.ts"]] }));
    expect([names(p), p.why.get("tests/push.test.ts")]).toEqual([["tests/push.test.ts", "tests/src-modules.test.ts"], "changed with src/x.ts"]);
    // changed 9 times, with push.test once: under its share (1 of 8 commits at least), so not picked; ssh.test twice: picked
    const often = [...Array.from({ length: 7 }, (_, i) => ["src/x.ts", i < 2 ? "tests/ssh.test.ts" : `docs${i}`]), ["src/x.ts", "tests/push.test.ts"], ["src/x.ts"]];
    expect(names(pick(base({ changed: ["src/x.ts"], commits: often })))).toEqual(["tests/src-modules.test.ts", "tests/ssh.test.ts"]);
    // a test file that no longer exists is not picked
    expect(names(pick(base({ changed: ["src/x.ts"], commits: [["src/x.ts", "tests/gone.test.ts"]] })))).toEqual(["tests/src-modules.test.ts"]);
  });

  test("pick: a fixture, script or vendored file picks the tests that name it", () => {
    expect(names(pick(base({ changed: ["tests/fixtures/fake-ssh"] })))).toEqual(["tests/ssh.test.ts"]);
  });

  test("pick: a hub is said (the whole suite is the run), and nothing is picked through it; a pick past TOO_MANY is said as a hub", () => {
    const p = pick(base({ changed: ["src/server.ts", "public/app.js", "tests/helpers/env.ts"] }));
    expect(p.hubs).toEqual(["src/server.ts", "public/app.js", "tests/helpers/env.ts"]);
    expect(names(p)).toEqual(["tests/src-modules.test.ts", "tests/ui-sources.test.ts"]); // (only the areas' guards)
    const lots = Array.from({ length: 130 }, (_, i) => `tests/xyz-${i}.test.ts`);
    expect(pick(base({ changed: ["src/xyz.ts"], tests: lots })).hubs).toEqual(["(130 files picked)"]);
    expect(pick(base({ changed: ["src/xyz.ts"], tests: lots.slice(0, 100) })).hubs).toEqual([]);
  });

  test("failedFiles: the files a junit report names with failures (its top-level suites), from both steps' reports", () => {
    const a = `<testsuites><testsuite name="tests/a.test.ts" file="tests/a.test.ts" tests="2" failures="1"><testsuite name="d" file="tests/a.test.ts" failures="1"></testsuite></testsuite>`
      + `<testsuite name="tests/b.test.ts" file="tests/b.test.ts" tests="2" failures="0"></testsuite></testsuites>`;
    const b = `<testsuites><testsuite name="tests/c.serial.test.ts" file="tests/c.serial.test.ts" tests="1" assertions="0" failures="2"></testsuite></testsuites>`;
    expect(failedFiles(a, b)).toEqual(["tests/a.test.ts", "tests/c.serial.test.ts"]);
  });

  test("e2ePattern: a module's steps only, not those of a module whose name ends with it", () => {
    const r = new RegExp(e2ePattern(["pip", "phone-keyboard"]));
    expect(["browser e2e modules (file 1 of 3, headless Chrome) pip: a step", "x > phone-keyboard: b", "ui-pip: c", "pip-long: d", "pip:x"].map((s) => r.test(s)))
      .toEqual([true, true, false, false, false]);
  });

  test("commitsOf: git log --name-only with a NUL before each commit", () => {
    expect(commitsOf("\0abc Stage 1.2: x y\n\nsrc/a.ts\ntests/a.test.ts\n\0def Stage 1.3: z\n\nREADME.md\n"))
      .toEqual([{ hash: "abc", subject: "Stage 1.2: x y", files: ["src/a.ts", "tests/a.test.ts"] }, { hash: "def", subject: "Stage 1.3: z", files: ["README.md"] }]);
  });
});

describe("scripts/test-run.ts (bun run test)", () => {
  test("package.json test runs it with the bun that ran `bun run`, inside the memory cap (Stage 8.8y5, D436); related too, e2e and t capped", () => {
    const s = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts;
    const B = "${npm_execpath:-bun}", CAP = `${B} scripts/capped.ts`;
    expect([s.test, s.related]).toEqual([`${CAP} ${B} scripts/test-run.ts`, `${B} scripts/related-tests.ts`]);
    expect([s.e2e, s.t, s.capped]).toEqual([`${CAP} ${B} test --parallel tests/e2e`, `${CAP} ${B} test`, CAP]);
    // (related --run: each of its bun test runs through the cap)
    expect(readFileSync(join(ROOT, "scripts", "related-tests.ts"), "utf8")).toContain("runPlan(cappedCommand([bun, \"test\", ...argv], env), ROOT)");
  });

  test("steps: --parallel (PIAYN_TEST_JOBS, 8 by default) with tests/timings.json, never rewritten, no pinned port, the *.serial.test.ts files left out; then those alone; both with the run's TMPDIR and a junit report", () => {
    const [par, ser] = steps("/b/bun", { PIAYN_TEST_PORT: "4100", HOME: "/h" }, "/tmp/pt-1", "/r");
    expect(par).toEqual({
      argv: ["/b/bun", "test", "--parallel=8", "--timings=tests/timings.json", "--path-ignore-patterns=**/*.serial.test.ts", "--reporter=junit", "--reporter-outfile=/r/last.xml"],
      env: { PIAYN_TEST_PORT: "", HOME: "/h", TMPDIR: "/tmp/pt-1", PIAYN_WEB_CACHE: TEST_WEB_CACHE },
    });
    expect(ser).toEqual({ argv: ["/b/bun", "test", ".serial.test.ts", "--reporter=junit", "--reporter-outfile=/r/last-serial.xml"], env: { PIAYN_TEST_PORT: "4100", HOME: "/h", TMPDIR: "/tmp/pt-1", PIAYN_WEB_CACHE: TEST_WEB_CACHE } });
    // (Stage 8.1b) the web build cache the run made (a caller's own PIAYN_WEB_CACHE wins)
    expect(steps("bun", { PIAYN_WEB_CACHE: "/w" }, "/t", "/r").map((x) => x.env.PIAYN_WEB_CACHE)).toEqual(["/w", "/w"]);
    expect(steps("bun", { PIAYN_TEST_JOBS: "3" }, "/t", "/r")[0]!.argv[2]).toBe("--parallel=3");
    expect(steps("bun", { PIAYN_TEST_JOBS: "" }, "/t", "/r")[0]!.argv[2]).toBe("--parallel=8");
    // (Stage 10.6o) PIAYN_TEST_IGNORE: one more glob left out of the first step (CI's macOS job: the browser e2e)
    expect(steps("bun", { PIAYN_TEST_IGNORE: "**/e2e*.test.ts" }, "/t", "/r").map((x) => x.argv.filter((a) => a.startsWith("--path-ignore"))))
      .toEqual([["--path-ignore-patterns=**/*.serial.test.ts", "--path-ignore-patterns=**/e2e*.test.ts"], []]);
    // (Stage 10.6u) PIAYN_TEST_E2E_APART=1: the browser e2e in a step of their own between the two (the same --parallel,
    // their own report); the first step leaves them out. Without it: the two steps as above
    expect(bare(steps("bun", { PIAYN_TEST_E2E_APART: "1", PIAYN_TEST_JOBS: "3" }, "/t", "/r"))).toEqual([
      ["--parallel=3", "--path-ignore-patterns=**/*.serial.test.ts", "--path-ignore-patterns=**/e2e*.test.ts", "--reporter-outfile=/r/last.xml"],
      ["--parallel=3", "--path-ignore-patterns=**/*.serial.test.ts", "tests/e2e", "--reporter-outfile=/r/last-e2e.xml"],
      [".serial.test.ts", "--reporter-outfile=/r/last-serial.xml"],
    ]);
    expect(steps("bun", { PIAYN_TEST_E2E_APART: "" }, "/t", "/r").length).toBe(2);
    // the e2e step's filter and the glob the first step leaves out name the same files (tests/e2e*.test.ts), and some
    const files = require("node:fs").readdirSync(join(ROOT, "tests")).filter((f: string) => /\.test\.tsx?$/.test(f)).map((f: string) => `tests/${f}`);
    const byFilter = files.filter((f: string) => f.includes(E2E_APART.filter)), byGlob = files.filter((f: string) => new Bun.Glob(E2E_APART.glob).match(f));
    expect([byFilter.length > 1, byFilter]).toEqual([true, byGlob]);
    // (the serial files exist: the second step runs some)
    expect(require("node:fs").readdirSync(join(ROOT, "tests")).some((f: string) => f.endsWith(".serial.test.ts"))).toBe(true);
    const t = JSON.parse(readFileSync(join(ROOT, "tests", "timings.json"), "utf8"));
    expect(t.version).toBe(1);
    for (const [f, ms] of Object.entries(t.files)) expect([f, f.startsWith("tests/") && /\.test\.tsx?$/.test(f), typeof ms === "number" && ms >= 0]).toEqual([f, true, true]);
  });

  // (Stage 10.6aw, D530) CI's jobs split the suite: the e2e part, the main part's shards, the serial step in one of them
  const bare = (s: { argv: string[] }[]) => s.map((x) => x.argv.slice(2).filter((a) => !a.startsWith("--timings") && !a.startsWith("--reporter=")));
  const IGN = ["--path-ignore-patterns=**/*.serial.test.ts", "--path-ignore-patterns=**/e2e*.test.ts"];

  test("steps: PIAYN_TEST_SHARD adds --shard to the parallel step (several one after the other, each its own report); PIAYN_TEST_SERIAL=0 leaves the serial step out", () => {
    expect(bare(steps("bun", { PIAYN_TEST_SHARD: "2/3", PIAYN_TEST_JOBS: "3" }, "/t", "/r"))).toEqual([
      ["--parallel=3", "--path-ignore-patterns=**/*.serial.test.ts", "--shard=2/3", "--reporter-outfile=/r/last.xml"],
      [".serial.test.ts", "--reporter-outfile=/r/last-serial.xml"],
    ]);
    expect(bare(steps("bun", { PIAYN_TEST_SHARD: "1/3, 2/3", PIAYN_TEST_SERIAL: "0", PIAYN_TEST_JOBS: "3" }, "/t", "/r"))).toEqual([
      ["--parallel=3", "--path-ignore-patterns=**/*.serial.test.ts", "--shard=1/3", "--reporter-outfile=/r/last.xml"],
      ["--parallel=3", "--path-ignore-patterns=**/*.serial.test.ts", "--shard=2/3", "--reporter-outfile=/r/last-2of3.xml"],
    ]);
    // with the e2e apart, the shards are of the other files; the e2e step is whole
    expect(bare(steps("bun", { PIAYN_TEST_E2E_APART: "1", PIAYN_TEST_SHARD: "3/3", PIAYN_TEST_SERIAL: "0", PIAYN_TEST_JOBS: "3" }, "/t", "/r"))).toEqual([
      ["--parallel=3", ...IGN, "--shard=3/3", "--reporter-outfile=/r/last.xml"],
      ["--parallel=3", "--path-ignore-patterns=**/*.serial.test.ts", "tests/e2e", "--reporter-outfile=/r/last-e2e.xml"],
    ]);
    // (any other PIAYN_TEST_SERIAL keeps it; the steps' env is the caller's, as before)
    expect(steps("bun", { PIAYN_TEST_SERIAL: "1", PIAYN_TEST_SHARD: "1/2" }, "/t", "/r").map((s) => s.argv[2])).toEqual(["--parallel=8", ".serial.test.ts"]);
    expect([shardsOf(undefined), shardsOf(""), shardsOf("1/1"), shardsOf("1/3,2/3")]).toEqual([[], [], ["1/1"], ["1/3", "2/3"]]);
    for (const v of ["0/3", "4/3", "1", "a/b", "1/3;2/3"]) expect(() => shardsOf(v)).toThrow("PIAYN_TEST_SHARD");
    expect(["last.xml", "last-e2e.xml", "last-serial.xml", "last-2of3.xml", "last.json", "first.xml", "last-.xml"].map(isReport)).toEqual([true, true, true, true, false, false, false]);
  });

  test("steps: PIAYN_TEST_PART=e2e is the browser e2e step alone (no serial, no shard); =main every step but it; another value throws", () => {
    expect(bare(steps("bun", { PIAYN_TEST_PART: "e2e", PIAYN_TEST_SHARD: "1/2", PIAYN_TEST_JOBS: "3" }, "/t", "/r"))).toEqual([
      ["--parallel=3", "--path-ignore-patterns=**/*.serial.test.ts", "tests/e2e", "--reporter-outfile=/r/last-e2e.xml"],
    ]);
    expect(bare(steps("bun", { PIAYN_TEST_PART: "main", PIAYN_TEST_SHARD: "1/2", PIAYN_TEST_JOBS: "3", PIAYN_TEST_IGNORE: "**/x*.test.ts" }, "/t", "/r"))).toEqual([
      ["--parallel=3", "--path-ignore-patterns=**/*.serial.test.ts", "--path-ignore-patterns=**/x*.test.ts", "--path-ignore-patterns=**/e2e*.test.ts", "--shard=1/2", "--reporter-outfile=/r/last.xml"],
      [".serial.test.ts", "--reporter-outfile=/r/last-serial.xml"],
    ]);
    expect(bare(steps("bun", { PIAYN_TEST_PART: "main" }, "/t", "/r"))).toEqual([["--parallel=8", ...IGN, "--reporter-outfile=/r/last.xml"], [".serial.test.ts", "--reporter-outfile=/r/last-serial.xml"]]);
    expect(() => steps("bun", { PIAYN_TEST_PART: "rest" }, "/t", "/r")).toThrow("PIAYN_TEST_PART");
  });

  // What bun's --shard picks beside --parallel, --path-ignore-patterns and --timings (design-test-speed-2.md §5: not
  // checked before): each system's jobs in .github/workflows/ci.yml (its matrix), their steps run by this bun in a folder
  // of small test files, together run every file once; the smoke runs in one job of each.
  test("steps run by bun: CI's jobs on each system (Linux: e2e, main 1/2 with serial, 2/2; macOS: main 1/3,2/3, then 3/3 with e2e and serial) run every test file once", async () => {
    const ci = Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8")) as any;
    const matrix: Record<string, any>[] = ci.jobs.suite.strategy.matrix.include;
    const run = ci.jobs.suite.steps.find((s: any) => s.name === "bun run test");
    expect(run.env).toEqual({ PIAYN_TEST_JOBS: "3", PIAYN_TEST_PART: "${{ matrix.part }}", PIAYN_TEST_E2E_APART: "${{ matrix.apart }}", PIAYN_TEST_SHARD: "${{ matrix.shard }}", PIAYN_TEST_SERIAL: "${{ matrix.serial }}" });
    expect(ci.jobs.suite.steps.find((s: any) => s.name === "smoke").if).toBe("${{ !cancelled() && matrix.smoke }}");
    const sets: Record<string, Record<string, string>[]> = {};
    for (const m of matrix) {
      const os = m.os.startsWith("macos") ? "mac" : "linux";
      (sets[os] ??= []).push({ PIAYN_TEST_PART: m.part, PIAYN_TEST_E2E_APART: m.apart, PIAYN_TEST_SHARD: m.shard, PIAYN_TEST_SERIAL: m.serial });
    }
    expect(Object.keys(sets).sort()).toEqual(["linux", "mac"]);
    for (const os of ["ubuntu", "macos"]) expect([os, matrix.filter((m) => m.os.startsWith(os) && m.smoke === true).length]).toEqual([os, 1]);
    expect(sets).toEqual({
      linux: [{ PIAYN_TEST_PART: "e2e", PIAYN_TEST_E2E_APART: "", PIAYN_TEST_SHARD: "", PIAYN_TEST_SERIAL: "0" }, { PIAYN_TEST_PART: "main", PIAYN_TEST_E2E_APART: "", PIAYN_TEST_SHARD: "1/2", PIAYN_TEST_SERIAL: "" },
        { PIAYN_TEST_PART: "main", PIAYN_TEST_E2E_APART: "", PIAYN_TEST_SHARD: "2/2", PIAYN_TEST_SERIAL: "0" }],
      mac: [{ PIAYN_TEST_PART: "main", PIAYN_TEST_E2E_APART: "", PIAYN_TEST_SHARD: "1/3,2/3", PIAYN_TEST_SERIAL: "0" }, { PIAYN_TEST_PART: "", PIAYN_TEST_E2E_APART: "1", PIAYN_TEST_SHARD: "3/3", PIAYN_TEST_SERIAL: "" }],
    });
    const dir = join(tmp, "shards");
    mkdirSync(join(dir, "tests", "sub"), { recursive: true });
    const body = 'import { expect, test } from "bun:test";\ntest("one", () => expect(1).toBe(1));\n';
    const names = [...Array.from({ length: 13 }, (_, i) => `tests/a${i + 1}.test.ts`), "tests/sub/b.test.ts", "tests/web-c.test.tsx",
      "tests/e2e.test.ts", "tests/e2e-1.test.ts", "tests/e2e-2.test.ts", "tests/e2e-3.test.ts", "tests/x.serial.test.ts", "tests/y.serial.test.ts"];
    for (const n of names) writeFileSync(join(dir, n), body);
    // (known times for some, none for the others: as tests/timings.json, which lacks the newer files)
    writeFileSync(join(dir, "tests", "timings.json"), JSON.stringify({ version: 1, files: { "tests/a1.test.ts": 9000, "tests/a2.test.ts": 5000, "tests/a3.test.ts": 4000, "tests/e2e-1.test.ts": 90000 } }));
    const files = (xml: string) => [...new Set([...xml.matchAll(/<testsuite name="[^"]*" file="([^"]+)"/g)].map((m) => m[1]!.replace(/^\.\//, "")))];
    const ran: Record<string, string[][]> = {};
    for (const [os, jobs] of Object.entries(sets)) {
      ran[os] = [];
      for (const [j, job] of jobs.entries()) {
        const reports = join(dir, `r-${os}-${j}`);
        mkdirSync(reports);
        for (const s of steps(process.execPath, { PATH: process.env.PATH, HOME: dir, PIAYN_TEST_JOBS: "2", ...job }, tmp, reports)) {
          const p = Bun.spawnSync(s.argv, { cwd: dir, env: { PATH: s.env.PATH, HOME: dir, TMPDIR: tmp } as Record<string, string>, stdout: "pipe", stderr: "pipe" });
          expect([s.argv.slice(2).join(" "), p.exitCode]).toEqual([s.argv.slice(2).join(" "), 0]);
          const report = s.argv.find((a) => a.startsWith("--reporter-outfile="))!.slice("--reporter-outfile=".length);
          ran[os]!.push(files(readFileSync(report, "utf8")).sort());
        }
      }
    }
    for (const [os, lists] of Object.entries(ran)) {
      const all = lists.flat();
      expect([os, all.length, [...new Set(all)].sort()]).toEqual([os, names.length, [...names].sort()]); // (every file, none twice)
      expect([os, lists.every((l) => l.length > 0)]).toEqual([os, true]); // (no step without a file: a shard of none)
    }
    // the e2e step of each set is the four browser e2e files; the shards of a set split the others
    expect(ran.linux![0]).toEqual(["tests/e2e-1.test.ts", "tests/e2e-2.test.ts", "tests/e2e-3.test.ts", "tests/e2e.test.ts"]);
    expect(ran.mac![3]).toEqual(ran.linux![0]!);
  });

  test("leftAtEnd: an empty folder that stays empty is []; one emptied while it waits is []; one written again late, or never emptied, says what is there", async () => {
    const d = join(tmp, "run");
    mkdirSync(d);
    expect(await leftAtEnd(d, 300, 50)).toEqual([]);
    writeFileSync(join(d, "going"), "");
    setTimeout(() => rmSync(join(d, "going")), 100);
    expect(await leftAtEnd(d, 2000, 50)).toEqual([]);
    setTimeout(() => mkdirSync(join(d, "late", "a", "b", "c"), { recursive: true }), 20);
    expect(await leftAtEnd(d, 300, 200)).toEqual(["late", "late/a", "late/a/b"]); // (three levels)
    expect(await leftAtEnd(d, 100, 10)).toEqual(["late", "late/a", "late/a/b"]);
    for (let i = 0; i < 30; i++) writeFileSync(join(d, `f${String(i).padStart(2, "0")}`), "");
    expect(listing(d).length).toBe(20);
  });
});
