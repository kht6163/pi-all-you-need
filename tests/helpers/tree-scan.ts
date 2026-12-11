// Where a test file lists a folder of the checkout, read with TypeScript's parser (Stage 11.8y, FX11b). One finder for
// the two guards that ask it: tests/related-tests.test.ts (such a file carries a `// related: whole-tree` mark) and
// tests/lint-tests.test.ts (such a test in a marked file gives TREE_LINT_MS).
// A listing: readdirSync / readdir / a Bun.Glob's scan of an area's folder (src, bin, scripts, web, public, tests,
// tests/e2e.d) or of any checkout folder recursively, a local function that lists (in turn), a helper of tests/helpers/
// that lists (tsFiles, pageFiles, ...) called with ROOT or literals, git ls-files with ROOT.
import ts from "typescript";

const AREA = /^join\((?:ROOT|root|import\.meta\.dir, "\.\."), (?:"(?:src|bin|scripts|web|public|tests|tests\/e2e\.d)"|[a-z]\w*)\)$/;
const each = (n: ts.Node, f: (n: ts.Node) => void) => { f(n); n.forEachChild((c) => each(c, f)); };
const callsIn = (n: ts.Node) => { const out: (ts.CallExpression | ts.NewExpression)[] = []; each(n, (c) => { if (ts.isCallExpression(c) || ts.isNewExpression(c)) out.push(c); }); return out; };
const callee = (c: ts.CallExpression | ts.NewExpression) => ts.isIdentifier(c.expression) ? c.expression.text : ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : "";
const fnName = (n: ts.Node) => ts.isFunctionDeclaration(n) && n.name ? n.name.text
  : (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name) ? n.parent.name.text : null;
const flat = (n: ts.Node) => n.getText().replace(/\s+/g, " ");

export type TreeScan = {
  /** the functions that hold a listing (what a helper file gives to `helpers`) */
  fns: Set<string>;
  /** the listing calls' texts */
  hits: string[];
  /** whether `n` lists: holds a listing, or names a function of the file that does (in turn) or a helper */
  lists: (n: ts.Node) => boolean;
};

/** The listings of `sf` (parsed with parent links); `helpers`: the functions of tests/helpers/ that list. */
export function treeScan(sf: ts.SourceFile, helpers: ReadonlySet<string>): TreeScan {
  const listers = new Set(["readdirSync", "readdir", "scanSync", "scan"]), fns = new Set<string>(), hits: string[] = [], at = new Set<ts.Node>();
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
      const where = cwd && ts.isPropertyAssignment(cwd) ? value(cwd.initializer) : value(args[0]);
      const deep = glob || (name !== "readdirSync" && name !== "readdir" && recursive(name)) || args.slice(1).some((o) => /\brecursive: true/.test(flat(o)));
      hit = AREA.test(where) || (deep && /\bROOT\b|import\.meta\.dir/.test(where) && !where.includes("node_modules"));
    }
    if (!hit && args.some((a) => /^\[?"git", "ls-files"/.test(flat(a))) && /\bROOT\b/.test(flat(c))) hit = true;
    if (!hit) continue;
    hits.push(flat(c).slice(0, 80));
    at.add(c);
    for (let p: ts.Node | undefined = c.parent; p; p = p.parent) { const f = fnName(p); if (f) fns.add(f); }
  }
  const names = new Set([...fns, ...helpers]);
  const named = (n: ts.Node) => ts.isIdentifier(n) && names.has(n.text) && !((ts.isVariableDeclaration(n.parent) || ts.isFunctionDeclaration(n.parent)) && n.parent.name === n);
  const lists = (n: ts.Node): boolean => at.has(n) || named(n) || !!ts.forEachChild(n, (c) => lists(c) || undefined);
  for (let more = true; more;) {
    more = false;
    each(sf, (n) => { const f = fnName(n); if (f && !names.has(f) && lists(n)) { names.add(f); more = true; } });
  }
  return { fns, hits, lists };
}

/** The functions of the helper files (tests/helpers/*.ts, parsed) that list, in turn across the files. */
export function treeHelpers(files: ts.SourceFile[]): Set<string> {
  const helpers = new Set<string>();
  for (let more = true; more;) { more = false; for (const sf of files) for (const f of treeScan(sf, helpers).fns) if (!helpers.has(f)) { helpers.add(f); more = true; } }
  return helpers;
}
