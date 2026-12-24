// related: whole-tree src/ bin/
// Linux-only dependencies stay out of the server (Stage 10.5d c2, D517; plan A §1.5, stage-2-3 §5): the code of src/ and
// bin/ (comments taken out with the TypeScript parser) names no /proc, setpriv, setsid, bun:ffi, `stat -c`, libc.so or
// prlimit — but in the exact files listed below, each with its reason; an exception whose file no longer holds the word
// fails too (the list only shrinks). And a synchronous ps (src/platform/proc.ts psRun, psTable, src/reap.ts procStat,
// reapAll ... — 20-50 ms of a stalled event loop each) is imported only where no request waits on it. The tracks' own
// file lints (tests/quiet-bounds, platform-path-env, mcp-macos, ssh-platform, sync-ps, lifeline-marks) stay: they pin
// more than these words. Run:
//   bun test tests/platform-lint.test.ts
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { cached } from "./helpers/ast-cache.ts";
import { CODE_OF_VERSION, codeOf, codeOfSource, codeSource } from "./helpers/code-of.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

/** Every code file under src/ and bin/ (relative to the root). */
function codeFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx|mts|js|mjs|cjs)$/.test(e.name)) out.push(relative(ROOT, p));
    }
  };
  for (const d of ["src", "bin"]) walk(join(ROOT, d));
  return out.sort();
}

const FORBIDDEN: [string, RegExp][] = [
  ["/proc", /(?<![\w.])\/proc(?![\w.])/],
  ["setpriv", /\bsetpriv\b/],
  ["setsid", /\bsetsid\b/],
  ["bun:ffi", /\bbun:ffi\b/],
  ["stat -c", /\bstat\b["',\s]+-c\b/],
  ["libc.so", /\blibc\.so\b/],
  ["prlimit", /\bprlimit\b/],
  // (Stage 11.7q from tests/lifeline-marks.test.ts 6) a parent-death signal (Linux's PR_SET_PDEATHSIG; host-launch's requirePdeath)
  ["pdeath", /pdeath/i],
];
/** The files whose code may hold a word, and why (now on main; 10.6 empties this). */
const EXCEPTIONS: Record<string, { words: string[]; why: string }> = {
  "src/service-cgroup.ts": { words: ["/proc"], why: "systemd's branch: a pid's cgroup, the parent's comm (Linux service only)" },
  "src/ssh/remote-os.ts": { words: ["/proc"], why: "the SSH helper, run on the remote host: its Linux branch (macOS: ps)" },
  "src/ssh/remote-fs.ts": { words: ["/proc"], why: "the SSH helper, run on the remote host: /proc/self/fd where there is one" },
  "src/ssh/remote-tree.ts": { words: ["/proc"], why: "the SSH helper, run on the remote host: its Linux process table" },
  "src/agy-worker/pre-tool-use.mjs": { words: ["setsid"], why: "a word the hook refuses in the agent's commands, not one it runs" },
};

/** The names that ask ps synchronously (src/platform/proc.ts, src/reap.ts, the SSH helper's tree over a sync table). */
const SYNC_PS = new Set(["psRun", "psTable", "psProblem", "groupHasMembers", "rssTreeKb", "parentPid", "argsOf", "startupEnvNames",
  "hostTree", "procStat", "ownPgid", "reapAll", "reapFiles", "reapProcessGroups", "reapHostSessions", "endTree"]);
const SYNC_FROM = /(^|\/)(platform\/proc|reap|ssh\/remote-tree)\.ts$/;
/** Who may import them, and why no request waits there. */
const SYNC_OK: Record<string, string> = {
  "src/platform/proc.ts": "the layer itself",
  "src/reap.ts": "the reaper (boot, the lifeline, the reap worker)",
  "src/reap-async.ts": "runs them in the worker; the prune only over a table read without blocking",
  "src/reap-worker.ts": "the worker thread (off the event loop)",
  "src/lifeline.ts": "its own process",
  "src/server.ts": "the start: the boot reap and the ps check, before any request",
  "src/lock.ts": "the start: who holds the lock",
  "src/service.ts": "the CLI",
  "src/service-launchd.ts": "the CLI and the launchd supervisor",
  "src/supervise.ts": "the supervisor's start",
  "src/ssh/run.ts": "ownPgid: this process's group, asked once and kept",
};

/** A file's imports as written: the module and the names it takes as values (`import type` and type-only names left out). */
function valueImportsOf(sf: ts.SourceFile): { from: string; names: string[] }[] {
  const out: { from: string; names: string[] }[] = [];
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const b = s.importClause?.namedBindings;
    out.push({ from: s.moduleSpecifier.text, names: b && ts.isNamedImports(b) ? b.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text) : [] });
  }
  return out;
}

// (Stage 10.6bb) one parse per file for both (codeOf's), each file's result kept in tests/helpers/ast-cache.ts's cache
const files = codeFiles();
const read = files.map((f) => {
  const text = readFileSync(join(ROOT, f), "utf8");
  return [f, cached("platform-lint", `${CODE_OF_VERSION}\n${valueImportsOf}`, f, text, () => {
    const sf = codeSource(f, text);
    return { code: codeOfSource(sf), imports: valueImportsOf(sf) };
  })] as const;
});
const code = new Map(read.map(([f, r]) => [f, r.code]));
const imports = new Map(read.map(([f, r]) => [f, r.imports]));

describe("no Linux-only dependency in the server's code", () => {
  test("the comment stripper keeps the code and drops comments (strings, templates, regexes, JSX)", () => {
    const t = codeOf("x.tsx", "#!/usr/bin/env bun\n// setsid\nconst a = \"/proc/1\"; /* setpriv */ const b = `${a}//x`; const r = /\\/proc/; const j = <a>{/* prlimit */}</a>;\n");
    expect([/setsid|setpriv|prlimit|env bun/.test(t), t.includes("\"/proc/1\""), t.includes("`${a}//x`"), t.includes("/\\/proc/")]).toEqual([false, true, true, true]);
    for (const [w, re] of FORBIDDEN) expect([w, re.test(`x ${w === "stat -c" ? "[\"stat\", \"-c\"]" : w} y`)]).toEqual([w, true]);
    expect(FORBIDDEN[0]![1].test("import x from \"../platform/proc.ts\"")).toBe(false);
  });

  test("src/ and bin/: only the listed files hold a forbidden word in their code, and each listed file still does", () => {
    const found: string[] = [];
    for (const [f, c] of code) for (const [w, re] of FORBIDDEN) if (re.test(c)) found.push(`${f}: ${w}`);
    const listed = Object.entries(EXCEPTIONS).flatMap(([f, e]) => e.words.map((w) => `${f}: ${w}`));
    expect(found.filter((x) => !listed.includes(x))).toEqual([]); // a new use: take it out (src/platform/proc.ts) or list it here with its reason
    expect(listed.filter((x) => !found.includes(x))).toEqual([]); // a stale exception: remove it
    expect(files.length).toBeGreaterThan(300);
  }, TREE_LINT_MS);

  test("a synchronous ps is imported only where no request waits on it", () => {
    const importers = new Map<string, string[]>();
    for (const f of files) {
      for (const s of imports.get(f)!) {
        if (!SYNC_FROM.test(s.from)) continue;
        const sync = s.names.filter((n) => SYNC_PS.has(n));
        if (sync.length) importers.set(f, [...(importers.get(f) ?? []), ...sync]);
      }
    }
    expect([...importers.keys()].filter((f) => !(f in SYNC_OK)).map((f) => `${f}: ${importers.get(f)!.join(", ")}`)).toEqual([]); // use the Async twin
    expect(Object.keys(SYNC_OK).filter((f) => f !== "src/platform/proc.ts" && !importers.has(f) && !/\bpsRun\b|\bpsTable\(/.test(code.get(f) ?? ""))).toEqual([]); // stale
  }, TREE_LINT_MS);
});
