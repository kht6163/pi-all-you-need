// related: whole-tree src/ bin/ scripts/
// piayn leaves the umask alone (Stage 11.3f, D571, the user's decision 2026-12-10: "umask 아예 안건들게"): the server,
// the file helper, the projects' entry script, the language-server and SSH helper installs and the scripts set none, so
// what piayn writes as an ordinary file (a skill, a project's file) takes the login's default mode, as a terminal's
// would; what must stay private (data/, logs/, the lock and key files) gets its 600/700 from the mode it is made with
// (and a chmod), whatever the umask. Run:
//   bun run t tests/no-umask.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { ensureDirs, resolvePaths } from "../src/home.ts";
import { codeOf, codeSource, scriptCodeOf } from "./helpers/code-of.ts";
import { ROOT, tmpHome } from "./helpers/env.ts";
import { commitSkillRepo, gitHttpRemote, HTTP_BACKEND, type GitHttpRemote } from "./helpers/git-remote.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

const tmp = tmpHome("piayn-no-umask-");
const modeOf = (p: string) => statSync(p).mode & 0o777;
const oct = (m: number) => m.toString(8).padStart(3, "0");

/** Every code and shell file under src/, bin/ and scripts/ (relative to the root). */
function files(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      // (Stage 11.3h) a script with no extension too (read as a shell script)
      else if (/\.(ts|tsx|mts|js|mjs|cjs|sh)$/.test(e.name) || (!/\.[A-Za-z0-9]+$/.test(e.name) && readFileSync(p, "utf8").startsWith("#!"))) out.push(relative(ROOT, p));
    }
  };
  for (const d of ["src", "bin", "scripts"]) walk(join(ROOT, d));
  return out.sort();
}
/**
 * (Stage 11.3h, review SR17 F6) The words that set a umask, in a file's code (comments blanked; strings kept, so a
 * shell command in a string is caught): a shell's umask with a mode of any length, a symbolic one (u=rwx,go=, go-rwx,
 * =rx) or one from a variable or a quote ($m, "$m", a template's ${m}); a systemd unit's UMask=; a launchd plist's Umask key.
 * `umask` alone or `umask -S` (they only print it) and prose ("the umask as it was") are not.
 */
const SETS_UMASK = [
  /\bumask\s+(?:-S\s+)?(?:[0-7]{1,4}\b|[ugoa]+[=+-]|[=+-][rwxst,]|["'$`])/,
  /\bUMask\s*=/,
  /<key>\s*Umask\s*<\/key>/i,
];
/**
 * (Stage 11.3h, SR17 F6) The JS / TS ways to reach process.umask, from the syntax tree: a property `.umask` (process.umask(,
 * process.umask?.(, Reflect.apply(process.umask, ...)), an element ["umask"] (or `umask`), an import of the name umask
 * (from node:process or anywhere) and a destructuring that takes it (const { umask } = process). Each as "line: what".
 */
function umaskUses(file: string, text: string): string[] {
  const sf = codeSource(file, text);
  const out: string[] = [];
  const at = (n: ts.Node, what: string) => out.push(`${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: ${what}`);
  const isUmask = (n: ts.Node | undefined) => !!n && (ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isPrivateIdentifier(n)) && n.text === "umask";
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAccessExpression(n) && n.name.text === "umask") at(n, "property .umask");
    else if (ts.isElementAccessExpression(n) && isUmask(n.argumentExpression)) at(n, 'element ["umask"]');
    else if (ts.isImportSpecifier(n) && (isUmask(n.name) || isUmask(n.propertyName))) at(n, "import of umask");
    else if (ts.isBindingElement(n) && (isUmask(n.propertyName) || (!n.propertyName && isUmask(n.name)))) at(n, "destructuring of umask");
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("no umask anywhere in piayn's code (D571)", () => {
  test("the patterns catch what they are for (comments are not code)", () => {
    const shell = (t: string) => SETS_UMASK.some((re) => re.test(t));
    // (Stage 11.3h, SR17 F6) every form the review found the first patterns missed
    const sets = [
      "x; umask 022; y", "'umask 077; mkdir'", "umask 0022", "umask 77", "umask 7", "umask go-rwx", "umask u=rwx,go=", "umask a=rx", "umask =rx",
      'umask "$m"', "umask $m", "umask '077'", "`umask ${m}; mkdir x`", "umask -S 077", "umask -S u=rwx", "[Service]\nUMask=0077\n", "UMask = 077",
      "<key>Umask</key><integer>63</integer>", "<key> Umask </key>",
    ];
    expect(sets.filter((t) => !shell(t))).toEqual([]);
    const not = ["const umask = 1", "whatever the umask)", "umasked", "the server's umask as it was started", "umask", "umask -S", "umask; echo", "a umask of its own"];
    expect(not.filter(shell)).toEqual([]);
    const js = (code: string) => umaskUses("x.ts", code).length > 0;
    const uses = [
      "process.umask(0o077);", "process.umask?.(0o77);", 'process["umask"](0o77);', "process[`umask`](0o77);", "const { umask } = process; umask(0o77);",
      "const { umask: u } = process; u(0o77);", 'import { umask } from "node:process";\numask(0o77);', 'import { umask as u } from "process";\nu(0o77);',
      "Reflect.apply(process.umask, process, [0o77]);", "const p = process; p.umask(0o77);", "globalThis.process.umask(0o77);", "function f({ umask }: any) { umask(1); }",
    ];
    expect(uses.filter((c) => !js(c))).toEqual([]);
    const fine = ['const umask = 1;', 'const s = "the umask";', "// process.umask(0o077)\nconst a = 1;", 'import { env } from "node:process";', "const { pid } = process;", "o.umaskOf;"];
    expect(fine.filter(js)).toEqual([]);
    expect(codeOf("x.ts", "// process.umask(0o077)\nconst a = 1;\n")).not.toContain("umask");
  });

  test("src/, bin/ and scripts/ set no umask: no process.umask in any form, no shell umask command, no UMask= or Umask key", () => {
    const found: string[] = [];
    const all = files();
    for (const f of all) {
      const text = readFileSync(join(ROOT, f), "utf8");
      const script = !/\.(ts|tsx|mts|js|mjs|cjs)$/.test(f);
      const code = script ? scriptCodeOf(text) : codeOf(f, text);
      for (const re of SETS_UMASK) if (re.test(code)) found.push(`${f}: ${re}`);
      if (!script) for (const u of umaskUses(f, text)) found.push(`${f}:${u}`);
    }
    expect(found).toEqual([]); // a mode that must be private: give it at creation (mode: 0o600 / 0o700) and chmod
    expect(all.length).toBeGreaterThan(300);
  }, 30_000);

  test("the home's folders are made 700 without changing this process's umask", () => {
    const before = process.umask();
    const p = resolvePaths(join(tmp, "dirs"));
    ensureDirs(p);
    expect(oct(process.umask())).toBe(oct(before));
    expect([p.data, p.logs, p.run, p.pgids, p.spill, p.homes].map((d) => [relative(p.root, d), oct(modeOf(d))])).toEqual([p.data, p.logs, p.run, p.pgids, p.spill, p.homes].map((d) => [relative(p.root, d), "700"]));
  });
});

describe.skipIf(!HTTP_BACKEND)("a server under the login's umask (D571)", () => {
  const home = join(tmp, "home");
  const um = process.umask(); // (the test's own: the server is started with it)
  let s: Srv, c: Client, remote: GitHttpRemote;
  beforeAll(async () => {
    remote = gitHttpRemote(join(tmp, "remote"), null);
    commitSkillRepo(remote, "o/r", {
      "skills/alpha/SKILL.md": "---\nname: alpha\ndescription: the alpha skill\n---\nbody\n",
      "skills/alpha/run.sh": { text: "#!/bin/sh\necho hi\n", exec: true },
      "skills/alpha/ref/notes.md": "notes",
    });
    s = await startServer({ home });
    c = client(s.base);
  }, 60_000);
  afterAll(async () => { await s?.stop(); remote?.stop(); });

  test("the server keeps its umask: a git skill's files and folders take it (644/755 less the umask); data/, logs/ and the lock stay 700/600", async () => {
    expect((await c.post("/api/extensions", { id: "skills-install", on: true })).status).toBe(200);
    const p = await c.post("/api/skills/preview", { source: `${remote.base}o/r.git` });
    expect(p.status).toBe(200);
    expect(await c.post("/api/skills/install", { previewId: p.j.previewId, pick: ["alpha"] })).toMatchObject({ status: 200, j: { ok: true } });
    await waitLog(s, "skills: installed alpha from");
    const a = join(home, "skills", "alpha");
    expect([["SKILL.md"], ["ref/notes.md"], ["run.sh"], ["."], ["ref"]].map(([f]) => [f, oct(modeOf(join(a, f!)))])).toEqual([
      ["SKILL.md", oct(0o644 & ~um)], ["ref/notes.md", oct(0o644 & ~um)], ["run.sh", oct(0o755 & ~um)], [".", oct(0o755 & ~um)], ["ref", oct(0o755 & ~um)],
    ]);
    // what is private stays so by the mode it is made with, not by a umask
    const priv = [["data", 0o700], ["logs", 0o700], ["data/run", 0o700], ["data/skill-lock.json", 0o600], ["logs/server.log", 0o600]] as const;
    expect(priv.map(([f]) => [f, oct(modeOf(join(home, f)))])).toEqual(priv.map(([f, m]) => [f, oct(m)]));
  }, 30_000);
});
