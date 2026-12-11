// related: whole-tree tests/
// (Stage 10.8b) A beforeAll that starts a server gives its own time limit (the second argument). startServer waits up to
// 30 s for the server's "listening" line and then fails with the server's output; bun's default hook limit is 5 s, and
// a hook that runs over it ends as "(fail) (unnamed) … a beforeEach/afterEach hook timed out", the describe's tests not
// reported and nothing about what it waited for (Stage 10.7e counted 44 such hooks and gave them 40 s). This lint keeps
// it so: a beforeAll whose function calls startServer or spawnServe — directly, through a function of the same file
// (a declaration or a `const f = () => …`, through others in turn), or given such a function by name — has a second
// argument. Read with the TypeScript parser (comments and strings are not code); a file whose text names neither is
// not parsed, and each file's result is kept by its text (tests/helpers/ast-cache.ts).
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { cached, mayName, parsed } from "./helpers/ast-cache.ts";
import { ROOT, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";

const STARTERS = ["startServer", "spawnServe"];
type Hook = { line: number; via: string; limited: boolean };

/** The beforeAll hooks of a parsed file that start a server: their line, the call that does, and whether a limit is given. */
function serverHooks(sf: ts.SourceFile): Hook[] {
  const callsOf = (n: ts.Node, names: Set<string>): string | undefined => {
    let hit: string | undefined;
    const v = (x: ts.Node): void => {
      if (hit) return;
      if (ts.isCallExpression(x) && ts.isIdentifier(x.expression) && names.has(x.expression.text)) { hit = x.expression.text; return; }
      ts.forEachChild(x, v);
    };
    v(n);
    return hit;
  };
  // the file's functions that start a server, through others in turn (until none is added)
  const starters = new Set<string>(STARTERS);
  for (let grew = true; grew;) {
    grew = false;
    const visit = (n: ts.Node): void => {
      let name: string | undefined, body: ts.Node | undefined;
      if (ts.isFunctionDeclaration(n) && n.name) { name = n.name.text; body = n.body; }
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) { name = n.name.text; body = n.initializer.body; }
      if (name && body && !starters.has(name) && callsOf(body, starters)) { starters.add(name); grew = true; }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  const out: Hook[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "beforeAll" && n.arguments.length >= 1) {
      const fn = n.arguments[0]!;
      const via = ts.isIdentifier(fn) && starters.has(fn.text) ? fn.text : callsOf(fn, starters);
      if (via) out.push({ line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, via, limited: n.arguments.length >= 2 });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** The files this lint reads under `root`: tests/*.test.ts(x) and tests/helpers/*.ts. */
const filesOf = (root: string): string[] => [
  ...readdirSync(join(root, "tests")).filter((f) => /\.test\.tsx?$/.test(f)).map((f) => `tests/${f}`),
  ...readdirSync(join(root, "tests", "helpers")).filter((f) => /\.tsx?$/.test(f)).map((f) => `tests/helpers/${f}`),
].sort();

/** Every server-starting beforeAll under `root`, as "<file>:<line> <via>" with or without a limit. `keep`: the on-disk cache. */
function lint(root: string, keep: boolean): { unlimited: string[]; limited: string[] } {
  const unlimited: string[] = [], limited: string[] = [];
  for (const f of filesOf(root)) {
    const text = readFileSync(join(root, f), "utf8");
    if (!mayName(text, STARTERS)) continue;
    const hooks = keep ? cached("server-hooks", `${STARTERS}\n${serverHooks}`, f, text, () => serverHooks(parsed(f, text))) : serverHooks(parsed(join(root, f), text));
    for (const h of hooks) (h.limited ? limited : unlimited).push(`${f}:${h.line} ${h.via}`);
  }
  return { unlimited, limited };
}

const tmp = tmpHome("piayn-lint-server-hooks-");
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("(Stage 10.8b) a beforeAll that starts a server gives a time limit", () => {
  test("none in tests/ without one (and the lint sees the ones with a limit: over 50)", () => {
    const { unlimited, limited } = lint(ROOT, true);
    expect(unlimited).toEqual([]);
    expect(limited.length).toBeGreaterThan(50);
  }, TREE_LINT_MS);

  test("planted: direct, through a function or a const of the file (in turn), by name, a \\u escape; a limit, another describe's hook, no server", () => {
    const root = join(tmp, "tree");
    mkdirSync(join(root, "tests", "helpers"), { recursive: true });
    const put = (f: string, text: string) => writeFileSync(join(root, "tests", f), text);
    put("a.test.ts", [
      "beforeAll(async () => { srv = await startServer({ home }); });",
      "beforeAll(async () => { srv = await startServer({ home }); }, 40_000);",
      "async function up() { return startServer({}); }",
      "const again = async () => { await up(); };",
      "describe(\"x\", () => { beforeAll(async () => { await again(); }); });",
      "beforeAll(up);",
      "beforeAll(async () => { child = spawnServe([\"--port\", \"0\"]); });",
      "beforeAll(async () => { mkdirSync(home); }); // no server",
      "// beforeAll(async () => { await startServer({}); }); a comment",
      "const s = \"beforeAll(() => startServer({}))\";",
    ].join("\n"));
    put("b.test.tsx", "beforeAll(async () => { await startSer\\u0076er({}); });\nconst el = <div />;\n");
    put("c.test.ts", "beforeAll(async () => { await open(); });\n");
    put("helpers/h.ts", "export function boot() { beforeAll(async () => { await startServer({}); }); }\n");
    put("helpers/readme.md", "beforeAll(async () => { await startServer({}); });\n");
    expect(lint(root, false)).toEqual({
      unlimited: ["tests/a.test.ts:1 startServer", "tests/a.test.ts:5 again", "tests/a.test.ts:6 up", "tests/a.test.ts:7 spawnServe", "tests/b.test.tsx:1 startServer", "tests/helpers/h.ts:1 startServer"],
      limited: ["tests/a.test.ts:2 startServer"],
    });
  }, TREE_LINT_MS);
});
