// related: whole-tree src/ bin/
// The bun processes the server starts for itself on this computer read no .env of the folder they start in (Stage
// 7.4g, D386; D381's and D383's rule for the language servers and the helpers): bun fills the variables it was not
// given from .env, .env.<NODE_ENV> and .env.local there, and a tool's environment is the server's own making (the
// askpass's token; Archify's ARCHIFY_CHROME always "").
// - the ssh askpass (src/ssh/askpass.ts, run by ssh in data/run/ssh): a .env there with an attempt's token, ssh's env
//   without one — the question reaches nobody, the askpass exits 1;
// - lint: every argv in src/ and bin/ that starts this bun (process.execPath in an array) has the no-.env argument
//   right after it (src/bun-env.ts NO_ENV_FILE, or noEnvFileArgs).
// Run: bun test tests/bun-launch-env.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { AskpassRelay } from "../src/ssh/askpass.ts";
import { mayName, parsed } from "./helpers/ast-cache.ts";
import { cleanEnv, ROOT, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-bun-launch-");
const relays: AskpassRelay[] = [];
afterAll(() => { for (const r of relays) r.close(); });

describe("the ssh askpass", () => {
  test("a .env in its folder does not give it a token ssh did not: refused at once, no question shown", async () => {
    const run = join(tmp, "run-ssh");
    mkdirSync(run, { recursive: true, mode: 0o700 });
    const asked: unknown[] = [];
    const relay = new AskpassRelay({ run, log: () => {}, notify: (e) => asked.push(e), onAsk: () => {}, onAnswered: () => {}, onGiveUp: () => {} });
    relays.push(relay);
    relay.start();
    const a = relay.attempt("h1");
    writeFileSync(join(run, ".env"), `PIAYN_SSH_ASKPASS_TOKEN=${a.env.PIAYN_SSH_ASKPASS_TOKEN}\n`);
    // (as ssh runs it: in data/run/ssh, here without the token in its environment)
    const p = Bun.spawn([relay.program, "Password:"], { cwd: run, env: { PATH: "/usr/bin:/bin" }, stdout: "pipe", stderr: "pipe" });
    const ended = await Promise.race([p.exited, Bun.sleep(3000).then(() => "still waiting")]);
    if (ended === "still waiting") { a.end(); await p.exited; }
    expect([ended, await new Response(p.stdout as any).text(), asked.map((e: any) => e.prompt ?? e)]).toEqual([1, "", []]);
    a.end();
    expect(readFileSync(relay.program, "utf8")).toBe(`#!/bin/sh\nexec '${process.execPath}' --no-env-file '${join(run, "askpass.js")}' "$@"\n`);
  }, 15_000);
});

/**
 * The launches of this bun in a source file (TypeScript's parser): `found` and those without the no-.env argument
 * (`bad`), as "<line>". This bun is process.execPath, a name declared from it (`const b = x ?? process.execPath`) or from
 * Bun.which("bun"). An argv (an array) that holds it needs NO_ENV_FILE or ...noEnvFileArgs(...) right after it; a
 * shell line written as a template that execs it (a script's `exec '${bun}' ...`) needs NO_ENV_FILE or noEnvFileArgs(...)
 * in one of its slots (a template that only names it, a log line, is no launch).
 */
function bunLaunches(name: string, text: string): { found: number[]; bad: number[] } {
  // (Stage 10.6bb) this bun is named only through `execPath` or `Bun.which`: a file without either is not parsed
  if (!mayName(text, ["execPath", "Bun.which"])) return { found: [], bad: [] };
  const src = parsed(name, text);
  const isExecPath = (n: ts.Node) => ts.isPropertyAccessExpression(n) && n.name.text === "execPath" && ts.isIdentifier(n.expression) && n.expression.text === "process";
  const isWhichBun = (n: ts.Node) => ts.isCallExpression(n) && n.expression.getText(src) === "Bun.which" && !!n.arguments[0] && ts.isStringLiteral(n.arguments[0]) && n.arguments[0].text === "bun";
  const isNoEnv = (n: ts.Node) => (ts.isIdentifier(n) && n.text === "NO_ENV_FILE") || (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "noEnvFileArgs");
  const holders = new Set<string>();
  const holds = (n: ts.Node): boolean => isExecPath(n) || isWhichBun(n) || (ts.isIdentifier(n) && holders.has(n.text))
    || (ts.isBinaryExpression(n) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(n.operatorToken.kind) && (holds(n.left) || holds(n.right)))
    || ((ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n)) && holds(n.expression));
  const mentions = (n: ts.Node): boolean => holds(n) || !!ts.forEachChild(n, (c) => (mentions(c) ? true : undefined));
  const collect = (n: ts.Node) => { if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && holds(n.initializer)) holders.add(n.name.text); ts.forEachChild(n, collect); };
  collect(src);
  const found: number[] = [], bad: number[] = [];
  const line = (n: ts.Node) => src.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const walk = (n: ts.Node) => {
    if (ts.isArrayLiteralExpression(n)) n.elements.forEach((e, i) => {
      if (!holds(e)) return;
      found.push(line(e));
      const next = n.elements[i + 1];
      if (!next || !isNoEnv(ts.isSpreadElement(next) ? next.expression : next)) bad.push(line(e));
    });
    // (the text before a slot that names this bun ends in a shell's exec)
    const before = (t: ts.TemplateExpression, i: number) => (i === 0 ? t.head.text : t.templateSpans[i - 1]!.literal.text);
    if (ts.isTemplateExpression(n) && n.templateSpans.some((s, i) => mentions(s.expression) && /(^|\s)exec\s+['"]?$/.test(before(n, i)))) {
      found.push(line(n));
      if (!n.templateSpans.some((s) => isNoEnv(s.expression))) bad.push(line(n));
    }
    ts.forEachChild(n, walk);
  };
  walk(src);
  return { found, bad };
}

test("the lint's own cases: what it takes for a launch of this bun, and what passes", () => {
  const lint = (text: string) => bunLaunches("x.ts", text);
  for (const t of [
    'Bun.spawn([process.execPath, "x.js"]);',
    'const b = o.bun ?? process.execPath; Bun.spawn([b, "x.js"]);',
    'const b = Bun.which("bun"); spawn([b!, "x.js"].filter(Boolean) as string[]);',
    "const bun = o.bun ?? process.execPath; write(`#!/bin/sh\\nexec '${bun.replace(/'/g, \"x\")}' 'x.js'`);",
    'Bun.spawn([process.execPath, ...other(), "x.js"]);',
  ]) expect([t, lint(t).bad.length]).toEqual([t, 1]);
  for (const t of [
    'Bun.spawn([process.execPath, NO_ENV_FILE, "x.js"]);',
    'Bun.spawn([...pre(), process.execPath, ...noEnvFileArgs("bun", v, "posix"), "x.js"]);',
    "const bun = o.bun ?? process.execPath; write(`exec '${bun}' ${NO_ENV_FILE} 'x.js'`);",
    "const r = { runtime: process.execPath };", // (not a launch: an object's field)
    "log(`bun ${Bun.version}, execPath ${process.execPath}`);", // (nor a log line)
  ]) expect([t, lint(t).bad]).toEqual([t, []]);
});

/** The lint over `root`'s src/ and bin/: the files with a launch, and each launch without the no-.env argument ("<file>:<line>"). */
function lintTree(root: string): { found: string[]; bad: string[] } {
  const found: string[] = [], bad: string[] = [];
  for (const dir of ["src", "bin"]) for (const f of new Bun.Glob("**/*.{ts,mjs,js}").scanSync({ cwd: join(root, dir) })) {
    const r = bunLaunches(`${dir}/${f}`, readFileSync(join(root, dir, f), "utf8"));
    if (r.found.length) found.push(`${dir}/${f}`);
    for (const l of r.bad) bad.push(`${dir}/${f}:${l}`);
  }
  return { found: found.sort(), bad: bad.sort() };
}

test("(Stage 10.6bb) over a tree the lint still finds what the cut before parsing must not skip: process.execPath, Bun.which, a \\u escape", () => {
  const root = join(tmp, "tree");
  mkdirSync(join(root, "src", "sub"), { recursive: true });
  mkdirSync(join(root, "bin"), { recursive: true });
  writeFileSync(join(root, "src", "a.ts"), 'Bun.spawn([process.execPath, "x.js"]);\n');
  writeFileSync(join(root, "src", "sub", "b.mjs"), 'const b = Bun.which("bun");\nspawn([b, "x.js"]);\n');
  writeFileSync(join(root, "src", "c.ts"), '// bun\nBun.spawn([process.exec\\u0050ath, "x.js"]);\n');
  writeFileSync(join(root, "src", "ok.ts"), 'Bun.spawn([process.execPath, NO_ENV_FILE, "x.js"]);\n');
  writeFileSync(join(root, "src", "none.ts"), 'Bun.spawn(["git", "status"]);\n');
  writeFileSync(join(root, "bin", "p.ts"), "const bun = process.execPath;\nwrite(`exec '${bun}' x.js`);\n");
  expect(lintTree(root)).toEqual({
    found: ["bin/p.ts", "src/a.ts", "src/c.ts", "src/ok.ts", "src/sub/b.mjs"],
    bad: ["bin/p.ts:2", "src/a.ts:1", "src/c.ts:2", "src/sub/b.mjs:2"],
  });
}, TREE_LINT_MS);

test("lint: every launch of this bun in src/ and bin/ loads no .env (NO_ENV_FILE or noEnvFileArgs with it)", () => {
  const { found, bad } = lintTree(ROOT);
  expect(bad).toEqual([]);
  // (the lint sees them: the supervisor's server, the file helpers, Archify, the askpass — design mode's check runs in a
  // piayn tab since Stage 10.5h; a new
  // one is checked too)
  expect(found).toEqual(expect.arrayContaining(["bin/piayn.ts", "src/features/archify.ts", "src/fs-pool.ts", "src/ssh/askpass.ts"]));
}, TREE_LINT_MS);
