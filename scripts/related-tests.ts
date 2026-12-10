// `bun run related [--run] [--failed] [--base <ref>]` (Stage 7.8g): the test files a change touches, for the runs while
// working (AGENTS.md 1b: the whole suite once, before the commit). The change: what differs from the merge base with
// main (or --base), the working tree's edits and the untracked files. A test is picked when
//   - it is a changed test file itself (a changed tests/e2e.d module: that module's steps, `-t '<module>: '`),
//   - it imports a changed file, directly or through other files (src/, bin/, scripts/, web/, tests/helpers/),
//   - it changed together with a changed file in the last 400 commits (finds the tests that use a server only over HTTP),
//   - its name is the changed file's (public/app.d/teams.js: tests/ui-teams.test.ts, tests/teams.test.ts, e2e module
//     teams), or it names a changed fixture, script or vendored file,
//   - it is a whole-tree guard of the changed area (reads every src/ or public/ file: a new file there is checked too).
// A hub (src/server.ts, src/agent.ts, web/core/boot.ts, web/lib/core.ts, a dictionary, tests/helpers/, package.json, ...) reaches
// most of the suite: it is said so, and the whole suite is the run to make. --run runs what was picked (bun test
// --parallel, then the e2e modules); --failed adds the files that failed in the last `bun run test` (its junit reports,
// scripts/test-run.ts). --recall N: how many of the last N Stage commits' own test files the pick of their other files
// finds (the check of these rules; each commit sees only the history before it).
// The picking is pure functions over file lists and texts (tests/related-tests.test.ts); git and the file system are
// read only in main().
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, normalize } from "node:path";
import { cappedCommand, runPlan } from "./capped.ts";

const ROOT = join(import.meta.dir, "..");

/** Files whose change reaches most tests: the whole suite is the run to make. */
export const HUBS: RegExp[] = [
  /^src\/(server|agent|session-base|transcript|static|config|paths)\.ts$/,
  /^public\/index\.html$/, /^web\/core\/(boot|Shell)\.tsx?$/, /^web\/lib\/(core|index)\.ts$/, // (Stage 8.1g: lib.js is web/lib)
  /^tests\/helpers\//, /^(package\.json|bun\.lock|bunfig\.toml|tsconfig\.json)$/,
];
/** How many commits back the co-change looks. */
export const HISTORY = 400;
/** A commit that changed more test files than this says nothing of which tests a file has (a sweep, a rename). */
export const COMMIT_TESTS = 10;
/** A test changed with a file in this share of the file's commits (one at least) goes with it. */
export const CO_SHARE = 0.125;
/** How many import steps a test may be from a changed file (a deep chain reaches half the suite through src/). */
export const IMPORT_DEPTH = 2;
/** A pick this large is the whole suite in all but name: said as a hub is. */
export const TOO_MANY = 120;

/** Repository-relative paths a file's text imports (relative specifiers only), resolved against the files that exist. */
export function importsOf(file: string, text: string, exists: (p: string) => boolean): string[] {
  const out = new Set<string>();
  const specs = new Set<string>();
  for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["'](\.{1,2}\/[^"']+)["']/gm)) specs.add(m[1]!);
  for (const s of specs) {
    const base = normalize(join(dirname(file), s));
    for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, join(base, "index.ts")]) if (exists(c)) { out.add(c); break; }
  }
  return [...out];
}

/** Every file that reaches one of `targets` through imports (`graph`: file -> what it imports), the targets included. */
export function dependents(graph: Map<string, string[]>, targets: Iterable<string>, through: (f: string) => boolean = () => true, depth = Infinity): Set<string> {
  const rev = new Map<string, string[]>();
  for (const [f, deps] of graph) for (const d of deps) (rev.get(d) ?? rev.set(d, []).get(d)!).push(f);
  const seen = new Set<string>(targets);
  let ring = [...seen];
  for (let d = 0; d < depth && ring.length; d++) {
    const next: string[] = [];
    for (const g of ring) for (const f of rev.get(g) ?? []) if (!seen.has(f)) { seen.add(f); if (through(f)) next.push(f); }
    ring = next;
  }
  return seen;
}

/** A test file path's kind: "file" (tests/<x>.test.ts or .tsx) or "e2e" (a tests/e2e.d module), else null. */
export function testKind(p: string): { kind: "file" | "e2e"; name: string } | null {
  if (/^tests\/[^/]+\.test\.tsx?$/.test(p)) return { kind: "file", name: p };
  const m = /^tests\/e2e\.d\/([\w-]+)\.ts$/.exec(p);
  return m ? { kind: "e2e", name: m[1]! } : null;
}

/** The stem a name match uses: public/app.d/teams.js -> teams, src/features/push-http.ts -> push-http, src/ssh/remote.ts -> remote. */
export const stem = (p: string) => basename(p).replace(/\.(test\.)?[^.]+$/, "");

export type Input = {
  /** the changed files (repository-relative) */
  changed: string[];
  /** every test file tests/*.test.ts(x) */
  tests: string[];
  /** every e2e module name (tests/e2e.d/<name>.ts) */
  e2e: string[];
  /** file -> files it imports (tests, helpers, src, bin, scripts) */
  graph: Map<string, string[]>;
  /** the history, newest first: each commit's files */
  commits: string[][];
  /** test file -> its text (for the guards and the names of fixtures it uses) */
  text: (test: string) => string;
};
export type Pick = { files: string[]; e2e: string[]; hubs: string[]; why: Map<string, string> };

const SRC_GUARD = /readdirSync\(join\(ROOT, "(src|bin)"\)|\bsrcFiles\(|git", "ls-files/;
const PUBLIC_GUARD = /\buiCode\(\)|readdirSync\(join\(ROOT, "public"\)|\bfragmentFiles\(/;
/** A lint that reads the web files a change is in: the page's (pageFiles(): web/core/) or a folder's (tsFiles("web"), tsFiles("web/lib")). */
const webGuard = (x: string, web: string[]) => (/\bpageFiles\(\)/.test(x) && web.some((p) => p.startsWith("web/core/")))
  || [...x.matchAll(/\btsFiles\("([^"]+)"\)/g)].some((m) => web.some((p) => p.startsWith(`${m[1]}/`)));

/** The tests a change touches (see the top of this file). */
export function pick(inp: Input): Pick {
  const files = new Set<string>(), e2e = new Set<string>(), why = new Map<string, string>();
  const add = (t: string, reason: string) => {
    const k = testKind(t);
    if (!k) return;
    const set = k.kind === "file" ? files : e2e;
    if (set.has(k.name)) return;
    set.add(k.name);
    why.set(k.kind === "file" ? k.name : `e2e:${k.name}`, reason);
  };
  const hubs = inp.changed.filter((p) => HUBS.some((r) => r.test(p)));
  const other = inp.changed.filter((p) => !testKind(p));
  // the changed tests themselves
  for (const p of inp.changed) if (testKind(p) && existsIn(inp, p)) add(p, "changed"); // (not a deleted one)
  // imports: tests that reach a changed file (a test file or an e2e module through tests/e2e-<n>.test.ts's suite)
  // (not through a hub: a file that reaches server.ts or a test helper would reach most of the suite)
  const isHub = (f: string) => HUBS.some((r) => r.test(f));
  const reach = dependents(inp.graph, other.filter((p) => !isHub(p)), (f) => !isHub(f), IMPORT_DEPTH);
  for (const t of inp.tests) if (reach.has(t)) add(t, "imports");
  for (const m of inp.e2e) if (reach.has(`tests/e2e.d/${m}.ts`)) add(`tests/e2e.d/${m}.ts`, "imports");
  // co-change, names, mentions: for the changed files that are not tests and not hubs
  const own = other.filter((p) => !hubs.includes(p));
  for (const p of own) {
    const withIt = inp.commits.filter((c) => c.includes(p) && c.filter((f) => testKind(f)).length <= COMMIT_TESTS);
    const count = new Map<string, number>();
    for (const c of withIt) for (const t of c) if (testKind(t) && existsIn(inp, t)) count.set(t, (count.get(t) ?? 0) + 1);
    // a file changed often: the tests changed with it more than now and then (CO_SHARE of its commits)
    const need = Math.max(1, Math.ceil(withIt.length * CO_SHARE));
    for (const [t, n] of count) if (n >= need) add(t, `changed with ${p}`);
  }
  for (const p of own) {
    // (a web/features/<name>/ file is also its folder's: tests/web-<name>*.test.tsx)
    for (const s of new Set([stem(p), /^web\/features\/([\w-]+)\//.exec(p)?.[1] ?? ""])) {
      if (s.length < 3) continue;
      for (const t of inp.tests) { const n = stem(t); if (["", "ui-", "web-"].some((x) => n === `${x}${s}` || n.startsWith(`${x}${s}-`))) add(t, `named ${s}`); }
      for (const m of inp.e2e) if (m === s || m.startsWith(`${s}-`)) add(`tests/e2e.d/${m}.ts`, `named ${s}`);
    }
    if (/^(tests\/fixtures|scripts|vendor)\//.test(p)) for (const t of inp.tests) if (inp.text(t).includes(basename(p))) add(t, `names ${basename(p)}`);
  }
  // whole-tree guards of the changed areas
  const srcArea = other.some((p) => /^(src|bin)\//.test(p)), pubArea = other.some((p) => /^public\//.test(p)), web = other.filter((p) => /^web\//.test(p));
  for (const t of inp.tests) {
    const x = (srcArea || pubArea || web.length) ? inp.text(t) : "";
    if ((srcArea && SRC_GUARD.test(x)) || (pubArea && PUBLIC_GUARD.test(x)) || webGuard(x, web)) add(t, "guard");
  }
  const tooMany = files.size + e2e.size > TOO_MANY;
  return { files: [...files].sort(), e2e: [...e2e].sort(), hubs: tooMany && !hubs.length ? [`(${files.size + e2e.size} files picked)`] : hubs, why };
}
const existsIn = (inp: Input, t: string) => {
  const k = testKind(t)!;
  return k.kind === "file" ? inp.tests.includes(t) : inp.e2e.includes(k.name);
};

/** The test files the junit reports of the last run name as failed (top-level suites: one per file). */
export function failedFiles(...xml: string[]): string[] {
  const out = new Set<string>();
  for (const x of xml) for (const m of x.matchAll(/<testsuite name="(tests\/[^"]+)" file="\1"[^>]*?\bfailures="(\d+)"/g)) if (Number(m[2]) > 0) out.add(m[1]!);
  return [...out].sort();
}

/** The -t pattern that runs these e2e modules' steps (a test is named "<module>: <step>"). */
/**
 * (Stage 11.3a, D569) The `bun test` runs --run makes for a pick (each later wrapped in a memory-capped scope): the
 * files --parallel (PIAYN_TEST_JOBS, 8), the *.serial.test.ts ones one after another with --isolate (fresh globals and
 * modules per file, as --parallel's own processes give), then the e2e modules.
 */
export function testRuns(p: Pick, jobs = "8"): string[][] {
  const par = p.files.filter((f) => !f.endsWith(".serial.test.ts")), ser = p.files.filter((f) => f.endsWith(".serial.test.ts"));
  return [
    ...(par.length ? [["test", `--parallel=${jobs}`, ...par.map((f) => `./${f}`)]] : []),
    ...(ser.length ? [["test", "--isolate", ...ser.map((f) => `./${f}`)]] : []),
    ...(p.e2e.length ? [["test", "--parallel=3", "tests/e2e-", "-t", e2ePattern(p.e2e)]] : []),
  ];
}

export const e2ePattern = (mods: string[]) => `(^| )(${mods.map((m) => m.replace(/[-]/g, "\\-")).join("|")}): `;

/** One commit of `git log --name-only --format=%x00%H %s` output: its hash, subject and files. */
export function commitsOf(log: string): { hash: string; subject: string; files: string[] }[] {
  return log.split("\0").filter((c) => c.trim()).map((c) => {
    const [head = "", ...rest] = c.split("\n");
    const sp = head.indexOf(" ");
    return { hash: head.slice(0, sp), subject: head.slice(sp + 1), files: rest.map((l) => l.trim()).filter(Boolean) };
  });
}

// ---------------------------------------------------------------------------------------------------------------------

function git(args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
}

function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) {
      const p = `${d}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== "fixtures") walk(p); } else if (/\.(tsx?|js|mjs)$/.test(e.name)) out.push(p);
    }
  };
  for (const d of ["src", "bin", "scripts", "tests", "web"]) walk(d);
  return out;
}

function world(): Omit<Input, "changed" | "commits"> {
  const files = sourceFiles();
  const have = new Set(files);
  const texts = new Map<string, string>();
  const text = (f: string) => texts.get(f) ?? texts.set(f, readFileSync(join(ROOT, f), "utf8")).get(f)!;
  const graph = new Map(files.map((f) => [f, importsOf(f, text(f), (p) => have.has(p))]));
  // the e2e module files import nothing that names them: tests/e2e-<n>.test.ts loads tests/e2e.d/*.ts at run time
  const e2e = readdirSync(join(ROOT, "tests", "e2e.d")).filter((f) => f.endsWith(".ts")).map((f) => f.replace(/\.ts$/, "")).sort();
  for (const n of [1, 2, 3]) { const t = `tests/e2e-${n}.test.ts`; if (graph.has(t)) graph.get(t)!.push(...e2e.map((m) => `tests/e2e.d/${m}.ts`)); }
  const tests = files.filter((f) => testKind(f)?.kind === "file").sort();
  return { tests, e2e, graph, text };
}

function changedFiles(base: string): string[] {
  const mb = git(["merge-base", base, "HEAD"]).trim();
  const lines = [git(["diff", "--name-only", mb]), git(["ls-files", "--others", "--exclude-standard"])].join("\n");
  return [...new Set(lines.split("\n").map((l) => l.trim()).filter(Boolean))].sort();
}

function history(from: string, n: number) {
  return commitsOf(git(["log", "-n", String(n), "--format=%x00%H %s", "--name-only", from]));
}

function recall(n: number) {
  const w = world();
  const all = history("HEAD", n + HISTORY);
  let want = 0, found = 0, covered = 0, cases = 0, hubCases = 0, picked = 0, wantOwn = 0, foundOwn = 0;
  const reasons = new Map<string, number>();
  const misses: string[] = [];
  for (let i = 0; i < all.length && cases < n; i++) {
    const c = all[i]!;
    if (!/^Stage \d/.test(c.subject) || /: release /.test(c.subject)) continue;
    const tests = c.files.filter((f) => testKind(f) && existsSync(join(ROOT, f)));
    const other = c.files.filter((f) => !f.startsWith("tests/") && existsSync(join(ROOT, f)));
    if (!tests.length || !other.length) continue;
    cases++;
    const p = pick({ ...w, changed: other, commits: all.slice(i + 1, i + 1 + HISTORY).map((x) => x.files) });
    const hub = p.hubs.length > 0;
    if (hub) hubCases++;
    picked += p.files.length + p.e2e.length;
    for (const r of p.why.values()) { const k = r.split(" ")[0]!; reasons.set(k, (reasons.get(k) ?? 0) + 1); }
    for (const t of tests) {
      want++;
      const k = testKind(t)!;
      const got = k.kind === "file" ? p.files.includes(t) : p.e2e.includes(k.name);
      if (!hub) { wantOwn++; if (got) foundOwn++; }
      if (got || hub) covered++;
      if (got) found++; else misses.push(`${c.hash.slice(0, 9)}${hub ? "" : " (no hub)"} ${t}`);
    }
  }
  const pc = (a: number, b: number) => `${a}/${b} = ${(100 * a / Math.max(1, b)).toFixed(1)}%`;
  console.log(`over ${cases} Stage commits (${hubCases} changed a hub: "run it whole"): picked ${pc(found, want)}, picked or a hub ${pc(covered, want)}`);
  console.log(`commits without a hub: picked ${pc(foundOwn, wantOwn)}; ${(picked / Math.max(1, cases)).toFixed(1)} files picked on average`);
  console.log(`reasons: ${[...reasons].map(([k, v]) => `${k} ${v}`).join(", ")}`);
  if (misses.length) console.log(`missed:\n  ${misses.join("\n  ")}`);
}

async function main(argv: string[]) {
  const flag = (f: string) => argv.includes(f);
  const value = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  if (flag("--recall")) return recall(Number(value("--recall") ?? 50));
  const w = world();
  const changed = changedFiles(value("--base") ?? "main");
  const p = pick({ ...w, changed, commits: history("HEAD", HISTORY).map((c) => c.files) });
  if (flag("--failed")) {
    const dir = join(ROOT, "node_modules", ".cache", "piayn-test");
    // (every step's report: last.xml, last-e2e.xml, last-serial.xml, a further shard's last-<k>of<n>.xml — scripts/test-run.ts isReport)
    const xml = (existsSync(dir) ? readdirSync(dir) : []).filter((f) => /^last(-[\w-]+)?\.xml$/.test(f)).sort().map((f) => readFileSync(join(dir, f), "utf8"));
    for (const f of failedFiles(...xml)) if (!p.files.includes(f)) { p.files.push(f); p.why.set(f, "failed last run"); }
  }
  console.log(`changed: ${changed.length} file(s)${changed.length ? `\n  ${changed.join("\n  ")}` : ""}`);
  if (p.hubs.length) console.log(`\nhub: ${p.hubs.join(", ")} - most of the suite: run it whole (bun run test)`);
  console.log(`\ntests: ${p.files.length} file(s), ${p.e2e.length} e2e module(s)`);
  for (const f of p.files) console.log(`  ${f}  (${p.why.get(f)})`);
  for (const m of p.e2e) console.log(`  e2e ${m}  (${p.why.get(`e2e:${m}`)})`);
  if (!flag("--run") || (!p.files.length && !p.e2e.length)) return;
  const bun = process.execPath, env = { ...process.env, PIAYN_TEST_PORT: "" };
  let code = 0;
  // (Stage 8.8y5, D436) each run in a memory-capped scope (scripts/capped.ts)
  for (const argv of testRuns(p, process.env.PIAYN_TEST_JOBS || "8")) code ||= await runPlan(cappedCommand([bun, ...argv], env), ROOT);
  process.exit(code);
}

if (import.meta.main) await main(process.argv.slice(2));
