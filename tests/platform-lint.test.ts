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
import { ROOT } from "./helpers/env.ts";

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
/** The file's text with every comment (and a shebang) blanked: the trivia before each node and token. */
function codeOf(file: string, text: string): string {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : /\.(m|c)?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const out = text.split("");
  const visit = (n: ts.Node) => {
    const s = n.getStart(sf);
    for (let i = n.pos; i < s; i++) if (out[i] !== "\n") out[i] = " ";
    for (const c of n.getChildren(sf)) visit(c);
  };
  visit(sf);
  return out.join("");
}

const FORBIDDEN: [string, RegExp][] = [
  ["/proc", /(?<![\w.])\/proc(?![\w.])/],
  ["setpriv", /\bsetpriv\b/],
  ["setsid", /\bsetsid\b/],
  ["bun:ffi", /\bbun:ffi\b/],
  ["stat -c", /\bstat\b["',\s]+-c\b/],
  ["libc.so", /\blibc\.so\b/],
  ["prlimit", /\bprlimit\b/],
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
const SYNC_PS = new Set(["psRun", "psTable", "psProblem", "groupHasMembers", "rssTreeKb", "parentPid", "argsOf", "startupEnvNames", "sweepMarked",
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

const files = codeFiles();
const code = new Map(files.map((f) => [f, codeOf(f, readFileSync(join(ROOT, f), "utf8"))]));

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
  });

  test("a synchronous ps is imported only where no request waits on it", () => {
    const importers = new Map<string, string[]>();
    for (const f of files) {
      const sf = ts.createSourceFile(f, readFileSync(join(ROOT, f), "utf8"), ts.ScriptTarget.Latest, false);
      for (const s of sf.statements) {
        if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || !SYNC_FROM.test(s.moduleSpecifier.text)) continue;
        const b = s.importClause?.namedBindings;
        const names = b && ts.isNamedImports(b) ? b.elements.filter((e) => !e.isTypeOnly).map((e) => (e.propertyName ?? e.name).text) : [];
        const sync = names.filter((n) => SYNC_PS.has(n));
        if (sync.length) importers.set(f, [...(importers.get(f) ?? []), ...sync]);
      }
    }
    expect([...importers.keys()].filter((f) => !(f in SYNC_OK)).map((f) => `${f}: ${importers.get(f)!.join(", ")}`)).toEqual([]); // use the Async twin
    expect(Object.keys(SYNC_OK).filter((f) => f !== "src/platform/proc.ts" && !importers.has(f) && !/\bpsRun\b|\bpsTable\(/.test(code.get(f) ?? ""))).toEqual([]); // stale
  });
});
