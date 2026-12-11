// related: whole-tree tests/
// Stage 7.8g: scripts/related-tests.ts (`bun run related`) picks the tests a change touches, and scripts/test-run.ts
// (`bun run test`) runs the suite with a TMPDIR of its own that must be empty at the end (D410: what
// tests/ssh-remote-leak.test.ts checked for one file). Pure functions only: no git, no run of the suite.
// Run: bun test tests/related-tests.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mayName } from "./helpers/ast-cache.ts";
import { join } from "node:path";
import ts from "typescript";
import { commitsOf, dependents, e2ePattern, failedFiles, importsOf, pick, stem, testKind, testRuns, treeMark, type Input } from "../scripts/related-tests.ts";
import { E2E_APART, e2eFiles, e2eOutcome, e2eShort, isReport, isTimings, leftAtEnd, listing, runSteps, shardsOf, stepName, steps, TEST_WEB_CACHE, timingsOf, E2E_WEB_EXTRA, webBuilds } from "../scripts/test-run.ts";
import { E2E_FEATURE, E2E_FEATURE_ENV } from "./helpers/e2e-suite.ts";
import { TEST_WEB_CACHE as HELPER_WEB_CACHE } from "./helpers/server.ts";
import { matrixJobs, mean, merge, osOfJob, partsIn, reportFiles } from "../scripts/ci-timings.ts";
import { tRuns } from "../scripts/test-files.ts";
import { cleanEnv, ROOT, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";
import { setupLog } from "./helpers/setup-log.ts";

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
    expect([testKind("tests/teams.test.ts"), testKind("tests/web-files.test.tsx"), testKind("tests/e2e.d/phone-keyboard.ts"), testKind("tests/helpers/env.ts"), testKind("src/a.ts")])
      .toEqual([{ kind: "file", name: "tests/teams.test.ts" }, { kind: "file", name: "tests/web-files.test.tsx" }, { kind: "e2e", name: "phone-keyboard" }, null, null]);
    expect(["public/app.d/teams.js", "src/features/push-http.ts", "tests/ui-pip.test.ts", "tests/fixtures/fake-ssh"].map(stem)).toEqual(["teams", "push-http", "ui-pip", "fake-ssh"]);
  });

  const base = (over: Partial<Input>): Input => {
    const tests = ["tests/teams.test.ts", "tests/ui-teams.test.ts", "tests/teams-models.test.ts", "tests/push.test.ts", "tests/mask.test.ts",
      "tests/ui-sources.test.ts", "tests/src-modules.test.ts", "tests/ssh.test.ts", "tests/other.test.ts"];
    const texts: Record<string, string> = {
      "tests/ui-sources.test.ts": "// related: whole-tree public/\nfor (const s of uiCode()) check(s);",
      "tests/src-modules.test.ts": '// related: whole-tree src/ bin/\nreaddirSync(join(ROOT, "src"), { recursive: true })',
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

  test("pick (Stage 11.4g): a web/ file picks its .tsx tests (imports, a .tsx import, its feature folder's name) and the lints that read web/; a test .tsx itself", () => {
    const tests = ["tests/web-trash.test.tsx", "tests/web-trash-card.test.tsx", "tests/web-pip.test.tsx", "tests/ui-panels.test.ts", "tests/lint-roots.test.ts", "tests/lint-lib.test.ts", "tests/other.test.ts"];
    const graph = graphOf({
      "tests/web-pip.test.tsx": 'const m = await import("../web/features/pip/index.ts");',
      "web/features/pip/index.ts": 'import { Pip } from "./Pip";', "web/features/pip/Pip.tsx": "", "web/features/trash/TrashBody.tsx": "",
    });
    // the lints (their marks): every web file, the page's (web/core/), one folder's
    const texts: Record<string, string> = { "tests/ui-panels.test.ts": "// related: whole-tree web/core/", "tests/lint-roots.test.ts": "// related: whole-tree web/", "tests/lint-lib.test.ts": "// related: whole-tree web/lib/" };
    const text = (t: string) => texts[t] ?? "";
    const p = pick(base({ changed: ["web/features/pip/Pip.tsx", "web/features/trash/TrashBody.tsx"], tests, graph, text }));
    expect([names(p), p.why.get("tests/web-pip.test.tsx"), p.why.get("tests/web-trash.test.tsx"), p.why.get("tests/lint-roots.test.ts")])
      .toEqual([["tests/lint-roots.test.ts", "tests/web-pip.test.tsx", "tests/web-trash-card.test.tsx", "tests/web-trash.test.tsx", "e2e:pip"], "imports", "named trash", "guard"]);
    expect(names(pick(base({ changed: ["web/core/page/render.ts"], tests, graph, text })))).toEqual(["tests/lint-roots.test.ts", "tests/ui-panels.test.ts"]);
    expect(names(pick(base({ changed: ["web/lib/core-ui.ts"], tests, graph, text })))).toEqual(["tests/lint-lib.test.ts", "tests/lint-roots.test.ts"]);
    expect(names(pick(base({ changed: ["tests/web-pip.test.tsx"], tests, graph })))).toEqual(["tests/web-pip.test.tsx"]);
    expect(pick(base({ changed: ["web/core/boot.ts"], tests, graph })).hubs).toEqual(["web/core/boot.ts"]);
  });

  test("(Stage 11.6m) treeMark and the guards: a mark's prefixes, none for any change; a changed test or e2e module reaches a mark on tests/", () => {
    expect([treeMark("x\n// related: whole-tree src/ bin/\ny"), treeMark("// related: whole-tree"), treeMark("// related: whole-trees"), treeMark(" // related: whole-tree src/"), treeMark("")])
      .toEqual([["src/", "bin/"], [], null, null, null]);
    const tests = ["tests/any.test.ts", "tests/e2e-lint.test.ts", "tests/other.test.ts"];
    const texts: Record<string, string> = { "tests/any.test.ts": "// related: whole-tree", "tests/e2e-lint.test.ts": "// related: whole-tree tests/e2e.d/" };
    const at = (changed: string[]) => names(pick(base({ changed, tests, text: (t) => texts[t] ?? "" })));
    expect([at(["GUIDE.md"]), at(["tests/e2e.d/pip.ts"]), at([])]).toEqual([["tests/any.test.ts"], ["tests/any.test.ts", "tests/e2e-lint.test.ts", "e2e:pip"], []]);
  });

  // (Stage 11.6m, RV1 F2) The guards are found by their marks, not by how they list (a lint with a walk of its own was
  // missed and turned red only in the merge lane): every test that lists a repository folder itself — an area's folder
  // (src, bin, scripts, web, public, tests, tests/e2e.d), or any of the checkout's folders recursively — or through a
  // helper that does (tsFiles, pageFiles, ...) carries one. Read with TypeScript's parser: calls of readdirSync,
  // readdir, a Bun.Glob's scan, a local function that calls one, a helper of tests/helpers/ that lists, git ls-files.
  test("(Stage 11.6m) every test that lists a whole folder of the checkout carries a `// related: whole-tree` mark", () => {
    const AREA = /^join\((?:ROOT|root|import\.meta\.dir, "\.\."), (?:"(?:src|bin|scripts|web|public|tests|tests\/e2e\.d)"|[a-z]\w*)\)$/;
    const each = (n: ts.Node, f: (n: ts.Node) => void) => { f(n); n.forEachChild((c) => each(c, f)); };
    const callsIn = (n: ts.Node) => { const out: (ts.CallExpression | ts.NewExpression)[] = []; each(n, (c) => { if (ts.isCallExpression(c) || ts.isNewExpression(c)) out.push(c); }); return out; };
    const callee = (c: ts.CallExpression | ts.NewExpression) => ts.isIdentifier(c.expression) ? c.expression.text : ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : "";
    const fnName = (n: ts.Node) => ts.isFunctionDeclaration(n) && n.name ? n.name.text
      : (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name) ? n.parent.name.text : null;
    const flat = (n: ts.Node) => n.getText().replace(/\s+/g, " ");
    /** the listings of a file: [function names that list (for a helper), the listing calls' texts] */
    const scan = (sf: ts.SourceFile, helpers: Set<string>): [Set<string>, string[]] => {
      const listers = new Set(["readdirSync", "readdir", "scanSync", "scan"]), fns = new Set<string>(), hits: string[] = [];
      for (let more = true; more;) {
        more = false;
        each(sf, (n) => { const f = fnName(n); if (f && !listers.has(f) && callsIn(n).some((c) => listers.has(callee(c)))) { listers.add(f); more = true; } });
      }
      // an argument as its last declaration before it (const SRC = join(ROOT, "src"); readdirSync(SRC))
      const value = (a: ts.Expression) => {
        let v: ts.Node = a;
        if (ts.isIdentifier(a)) each(sf, (n) => { if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === a.text && n.initializer && n.pos < a.pos) v = n.initializer; });
        return flat(v);
      };
      const recursive = (f: string) => callsIn(sf).some((c) => callee(c) === f && (() => { for (let p: ts.Node | undefined = c.parent; p; p = p.parent) if (fnName(p) === f) return true; return false; })());
      for (const c of callsIn(sf)) {
        const name = callee(c), args = c.arguments ?? [];
        let hit = helpers.has(name) && args.every((a) => /\bROOT\b|^"/.test(flat(a)));
        if (!hit && listers.has(name) && args[0]) {
          const glob = name === "scanSync" || name === "scan";
          const cwd = glob && ts.isObjectLiteralExpression(args[0]) ? args[0].properties.find((p) => p.name?.getText() === "cwd") : undefined;
          const at = cwd && ts.isPropertyAssignment(cwd) ? value(cwd.initializer) : value(args[0]);
          const deep = glob || (name !== "readdirSync" && name !== "readdir" && recursive(name)) || args.slice(1).some((o) => /\brecursive: true/.test(flat(o)));
          hit = AREA.test(at) || (deep && /\bROOT\b|import\.meta\.dir/.test(at) && !at.includes("node_modules"));
        }
        if (!hit && args.some((a) => /^\[?"git", "ls-files"/.test(flat(a))) && /\bROOT\b/.test(flat(c))) hit = true;
        if (!hit) continue;
        hits.push(flat(c).slice(0, 80));
        for (let p: ts.Node | undefined = c.parent; p; p = p.parent) { const f = fnName(p); if (f) fns.add(f); }
      }
      return [fns, hits];
    };
    const WORDS = ["readdir", "scan", "ls-files"];
    const parse = (f: string) => ts.createSourceFile(f, readFileSync(join(ROOT, f), "utf8"), ts.ScriptTarget.Latest, true);
    const helperFiles = readdirSync(join(ROOT, "tests", "helpers")).filter((f) => f.endsWith(".ts")).map((f) => parse(`tests/helpers/${f}`));
    const helpers = new Set<string>();
    for (let more = true; more;) { more = false; for (const sf of helperFiles) for (const f of scan(sf, helpers)[0]) if (!helpers.has(f)) { helpers.add(f); more = true; } }
    expect([...helpers]).toEqual(expect.arrayContaining(["tsFiles", "pageFiles", "serverFiles"])); // (the check sees the helpers)
    const unmarked: string[] = [];
    for (const f of readdirSync(join(ROOT, "tests")).filter((f) => /\.test\.tsx?$/.test(f)).sort()) {
      const text = readFileSync(join(ROOT, "tests", f), "utf8");
      if (treeMark(text) || !mayName(text, [...WORDS, ...helpers])) continue;
      const hits = scan(parse(`tests/${f}`), helpers)[1];
      if (hits.length) unmarked.push(`tests/${f}: ${hits[0]}`);
    }
    expect(unmarked).toEqual([]);
  }, TREE_LINT_MS);

  test("pick: a fixture, script or vendored file picks the tests that name it", () => {
    expect(names(pick(base({ changed: ["tests/fixtures/fake-ssh"] })))).toEqual(["tests/ssh.test.ts"]);
  });

  test("pick: a hub is said (the whole suite is the run), and nothing is picked through it; a pick past TOO_MANY is said as a hub", () => {
    const p = pick(base({ changed: ["src/server.ts", "public/index.html", "tests/helpers/env.ts"] }));
    expect(p.hubs).toEqual(["src/server.ts", "public/index.html", "tests/helpers/env.ts"]);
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
    expect([s.test, s.related, s.t]).toEqual([`${CAP} ${B} scripts/test-run.ts`, `${B} scripts/related-tests.ts`, `${B} scripts/test-files.ts`]);
    // (Stage 11.3a, D569) test:serial runs files one after another with --isolate (t: scripts/test-files.ts, Stage 11.6q, D580)
    expect([s.e2e, s["test:serial"], s.capped]).toEqual([`${CAP} ${B} test --parallel tests/e2e`, `${CAP} ${B} test --isolate`, CAP]);
    // (related --run: each of its bun test runs through the cap, scripts/test-report.ts runReported; Stage 11.8u)
    expect(readFileSync(join(ROOT, "scripts", "related-tests.ts"), "utf8")).toContain("runReported(\"last-related\", testRuns(p, ");
  });

  test("bun run t's runs: the files --parallel with the options, the named serial ones after them --isolate, each passing when -t matches only in the other (Stage 11.6q, D580)", () => {
    expect(tRuns(["tests/a.test.ts", "-t", "x y", "tests/timing.serial.test.ts", "--timeout=9000", "tests/c.test.tsx"], "3")).toEqual([
      ["test", "--parallel=3", "--pass-with-no-tests", "-t", "x y", "--timeout=9000", "tests/a.test.ts", "tests/c.test.tsx"],
      ["test", "--isolate", "--pass-with-no-tests", "-t", "x y", "--timeout=9000", "tests/timing.serial.test.ts"],
    ]);
    // (one file is the same run; a serial file alone has only its own; no file: bun's whole suite --parallel)
    expect(tRuns(["tests/a.test.ts", "-t", "b"])).toEqual([["test", "--parallel=8", "-t", "b", "tests/a.test.ts"]]);
    expect(tRuns(["./tests/timing.serial.test.ts"])).toEqual([["test", "--isolate", "./tests/timing.serial.test.ts"]]);
    expect(tRuns([])).toEqual([["test", "--parallel=8"]]);
  });

  test("related --run's runs: the files --parallel, the serial ones --isolate, then the e2e modules (Stage 11.3a, D569)", () => {
    const p = { files: ["tests/a.test.ts", "tests/b.serial.test.ts", "tests/c.test.tsx"], e2e: ["teams"], hubs: [], why: new Map() };
    expect(testRuns(p, "3")).toEqual([
      ["test", "--parallel=3", "./tests/a.test.ts", "./tests/c.test.tsx"],
      ["test", "--isolate", "./tests/b.serial.test.ts"],
      ["test", "--parallel=3", "tests/e2e-", "-t", e2ePattern(["teams"])],
    ]);
    expect(testRuns({ ...p, files: [], e2e: [] })).toEqual([]);
  });

  test("steps: --parallel (PIAYN_TEST_JOBS, 8 by default) with tests/timings.json, never rewritten, no pinned port, the *.serial.test.ts files left out; then those alone; both with the run's TMPDIR and a junit report", () => {
    const [par, ser] = steps("/b/bun", { PIAYN_TEST_PORT: "4100", HOME: "/h" }, "/tmp/pt-1", "/r");
    expect(par).toEqual({
      argv: ["/b/bun", "test", "--parallel=8", "--timings=tests/timings.json", "--path-ignore-patterns=**/*.serial.test.ts", "--reporter=junit", "--reporter-outfile=/r/last.xml"],
      env: { PIAYN_TEST_PORT: "", HOME: "/h", TMPDIR: "/tmp/pt-1", PIAYN_WEB_CACHE: TEST_WEB_CACHE },
    });
    expect(ser).toEqual({ argv: ["/b/bun", "test", "--isolate", ".serial.test.ts", "--reporter=junit", "--reporter-outfile=/r/last-serial.xml"], env: { PIAYN_TEST_PORT: "4100", HOME: "/h", TMPDIR: "/tmp/pt-1", PIAYN_WEB_CACHE: TEST_WEB_CACHE } });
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
      ["--isolate", ".serial.test.ts", "--reporter-outfile=/r/last-serial.xml"],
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
  }, TREE_LINT_MS);

  // (Stage 10.6aw, D530) CI's jobs split the suite: the e2e part, the main part's shards, the serial step in one of them
  const bare = (s: { argv: string[] }[]) => s.map((x) => x.argv.slice(2).filter((a) => !a.startsWith("--timings") && !a.startsWith("--reporter=")));
  const IGN = ["--path-ignore-patterns=**/*.serial.test.ts", "--path-ignore-patterns=**/e2e*.test.ts"];

  test("steps: PIAYN_TEST_SHARD adds --shard to the parallel step (several one after the other, each its own report); PIAYN_TEST_SERIAL=0 leaves the serial step out", () => {
    expect(bare(steps("bun", { PIAYN_TEST_SHARD: "2/3", PIAYN_TEST_JOBS: "3" }, "/t", "/r"))).toEqual([
      ["--parallel=3", "--path-ignore-patterns=**/*.serial.test.ts", "--shard=2/3", "--reporter-outfile=/r/last.xml"],
      ["--isolate", ".serial.test.ts", "--reporter-outfile=/r/last-serial.xml"],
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
    expect(steps("bun", { PIAYN_TEST_SERIAL: "1", PIAYN_TEST_SHARD: "1/2" }, "/t", "/r").map((s) => s.argv[2])).toEqual(["--parallel=8", "--isolate"]);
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
      ["--isolate", ".serial.test.ts", "--reporter-outfile=/r/last-serial.xml"],
    ]);
    expect(bare(steps("bun", { PIAYN_TEST_PART: "main" }, "/t", "/r"))).toEqual([["--parallel=8", ...IGN, "--reporter-outfile=/r/last.xml"], ["--isolate", ".serial.test.ts", "--reporter-outfile=/r/last-serial.xml"]]);
    expect(() => steps("bun", { PIAYN_TEST_PART: "rest" }, "/t", "/r")).toThrow("PIAYN_TEST_PART");
  });

  test("(Stage 10.8b) webBuilds: the e2e fragment server's build beside the test servers' when the run has the browser e2e — E2E_FEATURE_ENV's folder and cache; CI's web build step makes them by its matrix part", () => {
    // (Stage 11.8c) br at quality 5 (the run waits for it; the server's own build: 11)
    const e2e = { cacheRoot: "/w-e2e", extra: join(ROOT, "tests", "fixtures", "web-feature"), brQuality: 5 };
    const own = { cacheRoot: "/w", brQuality: 5 };
    expect([webBuilds({}, "/w"), webBuilds({ PIAYN_TEST_PART: "e2e" }, "/w"), webBuilds({ PIAYN_TEST_PART: "main" }, "/w"), webBuilds({ PIAYN_TEST_E2E_APART: "1" }, "/w")])
      .toEqual([[own, e2e], [own, e2e], [own], [own, e2e]]);
    expect(E2E_WEB_EXTRA).toBe(E2E_FEATURE);
    expect(webBuilds({}, HELPER_WEB_CACHE.PIAYN_WEB_CACHE)[1]).toEqual({ cacheRoot: E2E_FEATURE_ENV.PIAYN_WEB_CACHE, extra: E2E_FEATURE_ENV.PIAYN_WEB_EXTRA, brQuality: 5 });
    const ci = Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8")) as any;
    const build = ci.jobs.suite.steps.find((s: any) => s.name === "the web build");
    expect([build.env, build.run.includes("webBuilds(process.env, TEST_WEB_CACHE)")]).toEqual([{ PIAYN_TEST_PART: "${{ matrix.part }}" }, true]);
  });

  // What bun's --shard picks beside --parallel, --path-ignore-patterns and --timings (design-test-speed-2.md §5: not
  // checked before): each system's jobs in .github/workflows/ci.yml (its matrix), their steps run by this bun in a folder
  // of small test files, together run every file once; the smoke runs in one job of each.
  test("steps run by bun: CI's jobs on each system (Linux: e2e, main 1/2, 2/2 with serial; macOS: main 1/3,2/3, then 3/3 with e2e and serial) run every test file once", async () => {
    const ci = Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8")) as any;
    const matrix: Record<string, any>[] = ci.jobs.suite.strategy.matrix.include;
    const run = ci.jobs.suite.steps.find((s: any) => s.name === "bun run test");
    expect(run.env).toEqual({ PIAYN_TEST_JOBS: "3", PIAYN_TEST_PART: "${{ matrix.part }}", PIAYN_TEST_E2E_APART: "${{ matrix.apart }}", PIAYN_TEST_SHARD: "${{ matrix.shard }}", PIAYN_TEST_SERIAL: "${{ matrix.serial }}",
      PIAYN_TEST_TIMINGS: "tests/timings-ci-${{ runner.os == 'macOS' && 'mac' || 'linux' }}.json", PIAYN_TEST_UPDATE_TIMINGS: "1", PIAYN_TEST_KEEP_GOING: "1", PIAYN_TEST_SETUP_LOG: "1",
      PIAYN_AST_CACHE: "1" });
    // (Stage 10.9e) the AST lints' cache is kept between runs, before the tests, keyed by the lint code it holds results of
    const astCache = ci.jobs.suite.steps.find((s: any) => s.name === "the AST lints' cache");
    expect([astCache.with.path, ci.jobs.suite.steps.indexOf(astCache) < ci.jobs.suite.steps.indexOf(run),
      ["bun.lock", "tests/helpers/ast-cache.ts", "tests/helpers/src-names.ts"].every((f) => astCache.with.key.includes(`'${f}'`))]).toEqual(["node_modules/.cache/piayn-ast", true, true]);
    // (Stage 10.6bc) CI's timings files are there, one per system, and name test files only
    for (const os of ["linux", "mac"]) {
      const t = JSON.parse(readFileSync(join(ROOT, "tests", `timings-ci-${os}.json`), "utf8"));
      expect([os, t.version, Object.keys(t.files).length > 100]).toEqual([os, 1, true]);
      for (const [f, ms] of Object.entries(t.files)) expect([f, f.startsWith("tests/") && /\.test\.tsx?$/.test(f), typeof ms === "number" && ms >= 0]).toEqual([f, true, true]);
    }
    // each job uploads its measured times (scripts/ci-timings.ts reads timings-<job id>), hidden folder included
    const up = ci.jobs.suite.steps.find((s: any) => s.name === "the measured times");
    expect([up.if, up.with.name, up.with["include-hidden-files"]]).toEqual(["${{ !cancelled() }}", "timings-${{ matrix.id }}", true]);
    expect(matrixJobs()).toEqual({ linux: matrix.filter((m) => m.os.startsWith("ubuntu")).map((m) => m.id), mac: matrix.filter((m) => m.os.startsWith("macos")).map((m) => m.id) });
    expect(ci.jobs.suite.steps.find((s: any) => s.name === "smoke").if).toBe("${{ !cancelled() && matrix.smoke }}");
    // (Stage 11.6r) one Linux job's tests run in a time zone off the whole hour, set before them
    const tz = ci.jobs.suite.steps.find((s: any) => s.name === "the time zone");
    expect([tz.if, tz.run, ci.jobs.suite.steps.indexOf(tz) < ci.jobs.suite.steps.indexOf(run), matrix.filter((m) => m.tz).map((m) => [m.id, m.tz])])
      .toEqual(["matrix.tz", 'echo "TZ=${{ matrix.tz }}" >> "$GITHUB_ENV"', true, [["linux-2of2", "America/St_Johns"]]]);
    const sets: Record<string, Record<string, string>[]> = {};
    for (const m of matrix) {
      const os = m.os.startsWith("macos") ? "mac" : "linux";
      (sets[os] ??= []).push({ PIAYN_TEST_PART: m.part, PIAYN_TEST_E2E_APART: m.apart, PIAYN_TEST_SHARD: m.shard, PIAYN_TEST_SERIAL: m.serial });
    }
    expect(Object.keys(sets).sort()).toEqual(["linux", "mac"]);
    for (const os of ["ubuntu", "macos"]) expect([os, matrix.filter((m) => m.os.startsWith(os) && m.smoke === true).length]).toEqual([os, 1]);
    expect(sets).toEqual({
      linux: [{ PIAYN_TEST_PART: "e2e", PIAYN_TEST_E2E_APART: "", PIAYN_TEST_SHARD: "", PIAYN_TEST_SERIAL: "0" }, { PIAYN_TEST_PART: "main", PIAYN_TEST_E2E_APART: "", PIAYN_TEST_SHARD: "1/2", PIAYN_TEST_SERIAL: "0" },
        { PIAYN_TEST_PART: "main", PIAYN_TEST_E2E_APART: "", PIAYN_TEST_SHARD: "2/2", PIAYN_TEST_SERIAL: "" }],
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
    const measured: Record<string, Record<string, number>> = {};
    for (const [os, jobs] of Object.entries(sets)) {
      ran[os] = [];
      const parts: { job: string; timings: any; report: string }[] = [];
      for (const [j, job] of jobs.entries()) {
        const reports = join(dir, `r-${os}-${j}`);
        mkdirSync(reports);
        // (Stage 10.6bc) as CI: each parallel step writes its measured times beside its report
        for (const s of steps(process.execPath, { PATH: process.env.PATH, HOME: dir, PIAYN_TEST_JOBS: "2", ...job, PIAYN_TEST_UPDATE_TIMINGS: "1" }, tmp, reports)) {
          const p = Bun.spawnSync(s.argv, { cwd: dir, env: { PATH: s.env.PATH, HOME: dir, TMPDIR: tmp } as Record<string, string>, stdout: "pipe", stderr: "pipe" });
          expect([s.argv.slice(2).join(" "), p.exitCode]).toEqual([s.argv.slice(2).join(" "), 0]);
          const report = s.argv.find((a) => a.startsWith("--reporter-outfile="))!.slice("--reporter-outfile=".length);
          ran[os]!.push(files(readFileSync(report, "utf8")).sort());
          const t = report.replace(/\.xml$/, ".timings.json");
          if (s.argv.includes("--update-timings")) parts.push({ job: `${os}-${j}`, timings: JSON.parse(readFileSync(t, "utf8")), report: readFileSync(report, "utf8") });
        }
      }
      measured[os] = merge(parts).files;
    }
    // what scripts/ci-timings.ts makes of a system's steps: every file but the serial ones, once
    for (const os of Object.keys(sets)) expect([os, Object.keys(measured[os]!).sort()]).toEqual([os, names.filter((n) => !n.endsWith(".serial.test.ts")).sort()]);
    for (const [os, lists] of Object.entries(ran)) {
      const all = lists.flat();
      expect([os, all.length, [...new Set(all)].sort()]).toEqual([os, names.length, [...names].sort()]); // (every file, none twice)
      expect([os, lists.every((l) => l.length > 0)]).toEqual([os, true]); // (no step without a file: a shard of none)
    }
    // the e2e step of each set is the four browser e2e files; the shards of a set split the others
    expect(ran.linux![0]).toEqual(["tests/e2e-1.test.ts", "tests/e2e-2.test.ts", "tests/e2e-3.test.ts", "tests/e2e.test.ts"]);
    expect(ran.mac![3]).toEqual(ran.linux![0]!);
  });

  // (Stage 10.6bc) CI's own timings and every step run
  test("steps: PIAYN_TEST_TIMINGS is the parallel steps' --timings; PIAYN_TEST_UPDATE_TIMINGS=1 writes each one's measured times beside its report (bun's --update-timings, its own file first)", () => {
    const tim = (s: { argv: string[] }[]) => s.map((x) => x.argv.filter((a) => a.startsWith("--timings") || a === "--update-timings"));
    expect(tim(steps("bun", { PIAYN_TEST_TIMINGS: "tests/timings-ci-mac.json", PIAYN_TEST_E2E_APART: "1", PIAYN_TEST_SHARD: "3/3" }, "/t", "/r"))).toEqual([
      ["--timings=tests/timings-ci-mac.json"], ["--timings=tests/timings-ci-mac.json"], []]);
    expect(tim(steps("bun", { PIAYN_TEST_TIMINGS: "tests/timings-ci-mac.json", PIAYN_TEST_UPDATE_TIMINGS: "1", PIAYN_TEST_PART: "main", PIAYN_TEST_SHARD: "1/3,2/3", PIAYN_TEST_SERIAL: "0" }, "/t", "/r"))).toEqual([
      ["--timings=/r/last.timings.json", "--timings=tests/timings-ci-mac.json", "--update-timings"],
      ["--timings=/r/last-2of3.timings.json", "--timings=tests/timings-ci-mac.json", "--update-timings"]]);
    expect(tim(steps("bun", { PIAYN_TEST_UPDATE_TIMINGS: "1", PIAYN_TEST_PART: "e2e" }, "/t", "/r"))).toEqual([["--timings=/r/last-e2e.timings.json", "--timings=tests/timings.json", "--update-timings"]]);
    expect(tim(steps("bun", { PIAYN_TEST_UPDATE_TIMINGS: "0", PIAYN_TEST_TIMINGS: "" }, "/t", "/r"))).toEqual([["--timings=tests/timings.json"], []]);
    expect([timingsOf({}), timingsOf({ PIAYN_TEST_TIMINGS: "x.json" })]).toEqual(["tests/timings.json", "x.json"]);
    expect(steps("bun", { PIAYN_TEST_E2E_APART: "1", PIAYN_TEST_SHARD: "1/2,2/2" }, "/t", "/r").map(stepName)).toEqual(["last", "last-2of2", "last-e2e", "last-serial"]);
    expect(["last.timings.json", "last-2of3.timings.json", "last-e2e.timings.json", "last.xml", "timings.json", "last.timings.xml"].map(isTimings)).toEqual([true, true, true, false, false, false]);
    expect(["last.timings.json"].map(isReport)).toEqual([false]);
  });

  test("runSteps: the first failure ends the run, or with keepGoing every step runs; the exit code is the first failure's, the failed steps named", async () => {
    const step = (name: string, exit: number) => ({ argv: [process.execPath, "-e", `require("node:fs").appendFileSync(${JSON.stringify(join(tmp, "ran"))}, "${name} "); process.exit(${exit})`, `--reporter-outfile=/r/${name}.xml`], env: { PATH: process.env.PATH } });
    const list = [step("last", 0), step("last-2of3", 3), step("last-e2e", 0), step("last-serial", 1)];
    const ran = () => { const r = readFileSync(join(tmp, "ran"), "utf8").trim(); rmSync(join(tmp, "ran")); return r; };
    expect(await runSteps(list, tmp, false, () => {}, "ignore")).toEqual({ code: 3, failed: ["last-2of3 (exit 3)"] });
    expect(ran()).toBe("last last-2of3");
    expect(await runSteps(list, tmp, true, () => {}, "ignore")).toEqual({ code: 3, failed: ["last-2of3 (exit 3)", "last-serial (exit 1)"] });
    expect(ran()).toBe("last last-2of3 last-e2e last-serial");
    expect(await runSteps([list[0]!, list[2]!], tmp, true, () => {}, "ignore")).toEqual({ code: 0, failed: [] });
    expect(ran()).toBe("last last-e2e");
  });

  test("scripts/ci-timings.ts: a system's file from its jobs' artifacts, each file's time from the step whose report names it", () => {
    const xml = (...fs: string[]) => `<testsuites>${fs.map((f) => `<testsuite name="${f}" file="./${f}" tests="1"><testcase name="t"/></testsuite>`).join("")}</testsuites>`;
    expect(reportFiles(xml("tests/a.test.ts", "tests/b.test.ts"))).toEqual(["tests/a.test.ts", "tests/b.test.ts"]);
    expect([osOfJob("linux-e2e"), osOfJob("macos-a"), osOfJob("windows")]).toEqual(["linux", "mac", undefined]);
    // a step without --shard writes what it read too (c's 9): only its report's files are taken
    expect(merge([
      { job: "macos-a", timings: { files: { "tests/a.test.ts": 1200.4, "tests/b.test.ts": 50 } }, report: xml("tests/a.test.ts", "tests/b.test.ts") },
      { job: "macos-b", timings: { files: { "tests/c.test.ts": 3000, "tests/a.test.ts": 9 } }, report: xml("tests/c.test.ts") },
    ])).toEqual({ version: 1, files: { "tests/c.test.ts": 3000, "tests/a.test.ts": 1200, "tests/b.test.ts": 50 } });
    const dir = join(tmp, "artifacts");
    for (const [job, base, files] of [["linux-e2e", "last-e2e", { "tests/e.test.ts": 5 }], ["macos-b", "last", { "tests/m.test.ts": 7 }], ["macos-b", "last-serial", {}], ["other", "last", { "tests/o.test.ts": 1 }]] as const) {
      mkdirSync(join(dir, `timings-${job}`), { recursive: true });
      writeFileSync(join(dir, `timings-${job}`, `${base}.xml`), xml(...Object.keys(files)));
      if (Object.keys(files).length) writeFileSync(join(dir, `timings-${job}`, `${base}.timings.json`), JSON.stringify({ version: 1, files }));
    }
    const p = partsIn(dir);
    expect([p.linux.jobs, p.mac.jobs, merge(p.linux.parts).files, merge(p.mac.parts).files]).toEqual([["linux-e2e"], ["macos-b"], { "tests/e.test.ts": 5 }, { "tests/m.test.ts": 7 }]);
    // several runs: each file's mean over the runs that have it, slowest first
    expect(mean([{ files: { "tests/a.test.ts": 100, "tests/b.test.ts": 10 } }, { files: { "tests/a.test.ts": 301 } }])).toEqual({ version: 1, files: { "tests/a.test.ts": 201, "tests/b.test.ts": 10 } });
  });

  // (Stage 10.7e) one `bun run test` is the merge lane's whole check: it runs the browser e2e files among the others
  test("e2eOutcome: the browser e2e files' top-level suites in a run's reports, summed; e2eShort (PIAYN_TEST_E2E_REQUIRED=1) names a file that did not run, or skipped tests", () => {
    const suite = (f: string, n: number, skipped: number, failures = 0) =>
      `<testsuite name="${f}" file="${f}" tests="${n}" assertions="3" failures="${failures}" skipped="${skipped}" time="1.5" hostname="h">` +
      `<testsuite name="a describe" file="${f}" line="3" tests="${n}" assertions="3" failures="0" skipped="0" time="1" hostname="h"><testcase name="t" /></testsuite></testsuite>`;
    const all = ["tests/e2e-1.test.ts", "tests/e2e-2.test.ts", "tests/e2e.test.ts"];
    const o = e2eOutcome([
      `<testsuites>${suite("tests/e2e-1.test.ts", 90, 0)}${suite("tests/unit-x.test.ts", 5, 1)}${suite("tests/e2e-2.test.ts", 80, 0, 1)}</testsuites>`,
      `<testsuites>${suite("tests/e2e.test.ts", 10, 0)}</testsuites>`,
    ]);
    expect(o).toEqual({ files: all, tests: 180, skipped: 0, failures: 1 });
    expect(e2eShort(o, all)).toBe("");
    expect(e2eShort(o, [...all, "tests/e2e-3.test.ts"])).toBe("the browser e2e files did not run: tests/e2e-3.test.ts");
    expect(e2eShort(e2eOutcome([suite("tests/e2e-1.test.ts", 1, 1)]), ["tests/e2e-1.test.ts"])).toBe("1 browser e2e test(s) skipped (no Chrome? set CHROME_BIN)");
    expect(e2eOutcome([suite("tests/unit-x.test.ts", 5, 0)])).toEqual({ files: [], tests: 0, skipped: 0, failures: 0 });
    // the checkout's: E2E_APART's glob, the e2e step's files
    const glob = new Bun.Glob(E2E_APART.glob);
    expect([e2eFiles().length > 1, e2eFiles().every((f) => glob.match(f) && f.includes(E2E_APART.filter)), e2eFiles().includes("tests/e2e.test.ts")]).toEqual([true, true, true]);
  });

  // (Stage 10.7e, design-test-speed-2 P0) tests/helpers/setup-log.ts through the repository's preload
  test("PIAYN_TEST_SETUP_LOG=1: a file's load and hooks before its first test and its teardown, a second or more, are piayn-setup lines (none without it); a server start still waiting at the file's end is named, always", () => {
    const fx = join(tmp, "setup-fx");
    mkdirSync(fx);
    writeFileSync(join(fx, "slow.test.ts"), [
      `import { afterAll, beforeAll, expect, test } from "bun:test";`,
      `beforeAll(() => Bun.sleep(1100));`,
      `afterAll(() => Bun.sleep(1100));`,
      `test("one", () => { expect(1).toBe(1); });`,
      `test("two", () => { expect(2).toBe(2); });`,
    ].join("\n"));
    writeFileSync(join(fx, "stuck.test.ts"), [
      `import { beforeAll, test } from "bun:test";`,
      `import { startsInFlight } from ${JSON.stringify(join(ROOT, "tests", "helpers", "setup-log.ts"))};`,
      `beforeAll(async () => { startsInFlight().add({ what: "startServer", home: "/h/x", port: 4242, since: Date.now(), out: () => "piayn starting\\n" }); await new Promise(() => {}); }, 300);`,
      `test("never", () => {});`,
    ].join("\n"));
    const run = (file: string, log: boolean) => {
      const env: Record<string, string | undefined> = { ...process.env, PIAYN_TEST_SETUP_LOG: log ? "1" : undefined };
      for (const k of ["BUN_TEST_WORKER_ID", ...(log ? [] : ["PIAYN_TEST_SETUP_LOG"])]) delete env[k];
      const r = Bun.spawnSync([process.execPath, "test", join(fx, file)], { cwd: ROOT, env, stdout: "pipe", stderr: "pipe" });
      const lines = (r.stdout.toString() + r.stderr.toString()).split("\n").filter((l) => l.startsWith("piayn-setup "));
      return { code: r.exitCode, lines: lines.map((l) => l.replace(/^piayn-setup \S*\.test\.ts: /, "")), ms: lines.map((l) => Number(/ (\d+) ms$/.exec(l)?.[1] ?? 0)) };
    };
    const slow = run("slow.test.ts", true);
    expect([slow.code, slow.lines.map((l) => l.replace(/\d+ ms$/, "N ms"))]).toEqual([0, ["load and hooks before the first test N ms", "teardown after the last test N ms"]]);
    expect(slow.ms.every((ms) => ms >= 1100)).toBe(true);
    expect(run("slow.test.ts", false)).toEqual({ code: 0, lines: [], ms: [] });
    const stuck = run("stuck.test.ts", false);
    expect([stuck.code, stuck.lines.map((l) => l.replace(/after \d+ ms/, "after N ms"))]).toEqual([1, [`a startServer still waiting for its "listening" line at the file's end, after N ms (home /h/x, port 4242); its output so far: "piayn starting"`]]);
    // setupLog itself: a second or more, with the variable only
    expect([setupLog("x", 999, true), setupLog("x", 1000, false), setupLog("startServer", 1000.4, true)?.replace(/^piayn-setup \S+: /, "")])
      .toEqual([undefined, undefined, "startServer 1000 ms"]);
    // a file that calls cleanEnv() at load (most do: it removes every PIAYN_ variable) still gets its lines
    writeFileSync(join(fx, "clean.test.ts"), [
      `import { beforeAll, expect, test } from "bun:test";`,
      `import { cleanEnv } from ${JSON.stringify(join(ROOT, "tests", "helpers", "env.ts"))};`,
      `cleanEnv();`,
      `beforeAll(() => Bun.sleep(1100));`,
      `test("one", () => { expect(process.env.PIAYN_TEST_SETUP_LOG).toBeUndefined(); });`,
    ].join("\n"));
    expect(run("clean.test.ts", true).lines.map((l) => l.replace(/\d+ ms$/, "N ms"))).toEqual(["load and hooks before the first test N ms"]);
  }, 30_000);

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
