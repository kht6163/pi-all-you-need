// related: whole-tree src/ bin/
// Stage 11.8m (FX7): a tests' knob is read on a stub server only (AGENTS "Test knobs only under PIAYN_STUB=1"). Every
// read of a PIAYN_<X> variable under src/ and bin/ is one of:
// - a setting the owner sets, or a pin (OPS below, each with why);
// - PIAYN_STUB itself;
// - under a stub guard in the same expression: the right side of `&&` / `||`, or a branch of `?:` / `if`, whose condition
//   reads PIAYN_STUB, calls stubEnv, or names `stub` / `knobs` (a flag made of PIAYN_STUB=1: bin/piayn.ts opts.stub,
//   src/server.ts knobs);
// - read through src/stub-env.ts stubEnv(name, env);
// - in KNOWN: guarded somewhere else, with why.
// A read: `process.env.X`, `Bun.env.X`, `<…>env.X`, and `<obj>[key]` where key names a PIAYN_<X> (any object: src/ssh/binary.ts
// reads its `from`) or obj is `<…>env`. (Stage 11.8r, FX7b) The key's name is followed: a string, a string constant, a
// value of a constant object (`SSH_ENV.self`; `CTL_OVERRIDE[p]` is every value) of the same file or of a file it imports
// relatively, both branches of `?:`, a template by its head (`PIAYN_MCP_${n}` is MCP_*). A function of the same file that
// takes the name (src/pip.ts envCap(name): its parameter is an env key or stubEnv's name) is a read at each call with a
// PIAYN_<X> argument — passed when the function's own reads are all guarded, else judged at the call.
// Not seen: a name passed through another file's function, or built anywhere but the key.
// Before 11.8m (main b8c19483) this check named 55 reads of 36 names (8 of them guarded in another statement). Before
// 11.8r (main ec35ff35) the names it follows newly named 11 reads of 6 names: the SSH_ENV and CTL_OVERRIDE tables' pins
// and PIAYN_MCP_<NAME> (pins: OPS). And SSH_ENV.self (read through the table twice and by name once) is a tests' knob
// (D167): now stubEnv.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import ts from "typescript";
import { mayName, parsed } from "./helpers/ast-cache.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

// (names without PIAYN_: tests/helpers.test.ts holds the tests that name a pin, e.g. PIAYN_LAUNCHCTL, to a few files)
const OPS: Record<string, string> = {
  // settings: the owner's (GUIDE.md / README.md; src/service.ts SERVICE_ENV copies them into the service unit)
  HOME: "guide", HOST: "guide, unit", PORT: "guide, unit", AUTH: "guide, unit", ALLOW_HOST: "guide, unit",
  ALLOWED_HOSTS: "guide, unit", ALLOWED_ORIGINS: "guide, unit", SECURE_COOKIE: "guide, unit", MODEL: "guide, unit",
  THINKING: "guide, unit", CODE_MODE: "guide, unit", MODELS_JSON: "guide, unit", SESSION_CACHE: "unit (off: no device copy)",
  CACHE_KEEPER: "guide (off)", CODEMODE_WORKERS: "guide (1–16)", UPDATE_SOURCE: "guide (off, or a fork's repository)",
  // settings: the supervisor tells its child (bin/piayn.ts, src/supervise.ts)
  SUPERVISED: "the supervisor's child", SUPERVISED_UNIT: "the supervisor's child, as a service",
  // pins — the exception to "a tests' knob under PIAYN_STUB=1": another program or folder, a loopback target, or a host
  // action / egress off. It is what keeps a test (and a smoke run, and a CLI run: runCli gives no PIAYN_STUB) off the real
  // gh, git, ssh, systemctl, launchctl, agy, MCP runtimes, network, ~/Library, HOME. Read without PIAYN_STUB, so a test
  // that forgot PIAYN_STUB still goes to the fake; under PIAYN_STUB it would go to the real one. Some (GH, GIT, SSH, SFTP,
  // SSH_CONFIG, MCP_*) the owner may also set: another program.
  GH: "pin", GIT: "pin", AGY: "pin", SERVICE_UNIT: "pin (scripts/service-check.sh's transient unit)",
  SYSTEMCTL: "pin (src/service-ctl.ts CTL_OVERRIDE)", JOURNALCTL: "pin (src/service-ctl.ts CTL_OVERRIDE)",
  SERVICE_LABEL: "pin (launchd label)", LAUNCH_AGENTS_DIR: "pin (launchd folder)", LAUNCHCTL: "pin",
  SSH: "pin (src/ssh/types.ts SSH_ENV.bin: the fake ssh)", SFTP: "pin (SSH_ENV.sftp)", SSH_CONFIG: "pin (SSH_ENV.config: the test's config)",
  "MCP_*": "pin (src/mcp/config.ts PIAYN_MCP_<NAME>: a runtime's program — tests: the fakes, NO_MCP: none)",
  MCP_NET: "pin (loopback only)", MCP_REGISTRY: "pin (off / loopback registry)", ENDPOINT_NET: "pin (loopback only)",
  PUSH_REMOTE: "pin (pushes to a loopback remote, said in the log)", LSP_DIR: "pin (language servers' folder; no download)",
  LSP_BIN_MANIFEST: "pin (a manifest file, no network)", DEPS_INSTALL: "pin (off; a fake program only with PIAYN_STUB)",
  SKILLS_CHECK: "pin (off)", PRICES_URL: "pin (NO_PRICES)", UPDATE_ROOT: "pin (NO_UPDATE)", UPDATE_BUN: "pin (NO_UPDATE)",
  UPDATE_NPM: "pin (NO_UPDATE)", HOST_HOME: "pin (the commands' HOME: hostHomeEnv)", ARCHIFY_DIR: "pin (vendor/archify elsewhere)",
  WEB_CACHE: "pin (the web build's cache folder, shared by a test run)",
  WEB_NET: "pin (off; loopback ports with PIAYN_STUB only: src/webtools/limits.ts webNet)",
  WEB_RENDERER_MANIFEST: "pin (a manifest file, loopback URLs, no network: src/webtools/install.ts rendererManifest)",
};
/** Read where it is not guarded, but is guarded where it comes from: `file name` → why. */
const KNOWN: Record<string, string> = {
  "src/lifeline.ts LIFELINE_NO_MARKS": "the lifeline child's: its environment is built by the server, which passes it with PIAYN_STUB=1 only",
  "src/lifeline.ts LIFELINE_PS": "the lifeline child's: passed by the server with PIAYN_STUB=1 only (testPs)",
  "src/lifeline.ts LIFELINE_PS_MS": "the lifeline child's: passed by the server with PIAYN_STUB=1 only",
  "src/stub-models.ts STUB_SECRET": "the stub model's: there with PIAYN_STUB=1 only (src/agent.ts opts.stub → createStubModels)",
  "src/stub-models.ts STUB_TPS": "the stub model's: registered with PIAYN_STUB=1 only (createStubModels)",
  "src/stub-models.ts STUB_CACHE_TTL": "the stub providers': with PIAYN_STUB_PROVIDERS=1 (and PIAYN_STUB=1) only",
  "src/stub-models.ts CLOCK_OFFSET_MS": "the stub model's replies' clock (stubReply, stubLimitHoldOf): the stub model is there with PIAYN_STUB=1 only",
};

const ENVISH = /^(process\.env|Bun\.env)$|(^|\.)env$/;
const named = (n: ts.Node, sf: ts.SourceFile): boolean => ts.isIdentifier(n) && /^(stub|knobs)$/.test(n.text)
  || ts.isPropertyAccessExpression(n) && (n.name.text === "PIAYN_STUB" || /^(stub|knobs)$/.test(n.name.text))
  || ts.isCallExpression(n) && n.expression.getText(sf) === "stubEnv"
  || ts.isElementAccessExpression(n) && ts.isStringLiteral(n.argumentExpression) && n.argumentExpression.text === "PIAYN_STUB";
const mentionsStub = (n: ts.Node, sf: ts.SourceFile): boolean => named(n, sf) || !!ts.forEachChild(n, (c) => mentionsStub(c, sf) || undefined);

function guarded(read: ts.Node, sf: ts.SourceFile): boolean {
  for (let c: ts.Node = read, p = c.parent; p && !ts.isFunctionLike(c) && !ts.isSourceFile(p); c = p, p = p.parent) {
    if (ts.isBinaryExpression(p) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind) && c === p.right && mentionsStub(p.left, sf)) return true;
    if (ts.isConditionalExpression(p) && c !== p.condition && mentionsStub(p.condition, sf)) return true;
    if (ts.isIfStatement(p) && c !== p.expression && mentionsStub(p.expression, sf)) return true;
  }
  return false;
}

/** A constant's value: a name (a template: its head and `*`) or a table of names. */
type Val = string | Record<string, string>;
const strip = (n: ts.Expression): ts.Expression =>
  ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isParenthesizedExpression(n) ? strip(n.expression) : n;
function valOf(init: ts.Expression): Val | undefined {
  const e = strip(init);
  if (ts.isStringLiteralLike(e)) return e.text;
  if (ts.isTemplateExpression(e)) return `${e.head.text}*`;
  if (!ts.isObjectLiteralExpression(e)) return undefined;
  const t: Record<string, string> = {};
  for (const p of e.properties) {
    if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) continue;
    const v = strip(p.initializer);
    if (ts.isStringLiteralLike(v)) t[p.name.text] = v.text;
  }
  return Object.keys(t).length ? t : undefined;
}
/** The constants a file declares (`exported`: only its exported top-level ones). */
function constsOf(sf: ts.SourceFile, exported: boolean): Map<string, Val> {
  const out = new Map<string, Val>();
  const scan = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) { const v = valOf(n.initializer); if (v !== undefined) out.set(n.name.text, v); }
    if (!exported) ts.forEachChild(n, scan);
  };
  if (!exported) scan(sf);
  else for (const s of sf.statements) if (ts.isVariableStatement(s) && s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) s.declarationList.declarations.forEach(scan);
  return out;
}
/**
 * (Stage 13.1s) The exported constants of a file others import, once per file and text: before, every import line parsed
 * its file again (2,202 parses for the tree's 401 files, 6.4 of the check's 8.9 CPU-s; 31 s of wall at load 38 on 12
 * cores). A file without a PIAYN_ name exports none that counts (only values that start with PIAYN_ are judged).
 */
const exportsSeen = new Map<string, { text: string; consts: Map<string, Val> }>();
function exportsOf(file: string, text: string): Map<string, Val> {
  const hit = exportsSeen.get(file);
  if (hit && hit.text === text) return hit.consts;
  const consts = mayName(text, NAMED) ? constsOf(parsed(file, text), true) : new Map<string, Val>();
  exportsSeen.set(file, { text, consts });
  return consts;
}
/** A text with none of these spells no PIAYN_ name (an escape may). */
const NAMED = ["PIAYN_", "\\x"];
/** Written or deleted, not read. */
const written = (n: ts.Node) => { const p = n.parent; return !!p && (ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken || ts.isDeleteExpression(p)); };
const fromRoot = (f: string) => { const p = join(ROOT, f); return existsSync(p) ? readFileSync(p, "utf8") : undefined; };

/** The PIAYN_<X> reads of one file not allowed above (`file:line name`); `known` gets the KNOWN keys it met. `read`: another file's text (by path from the root). */
export function unguarded(file: string, text: string, known = new Set<string>(), read: (f: string) => string | undefined = fromRoot): string[] {
  const sf = parsed(file, text);
  const consts = constsOf(sf, false);
  let theirNames = false; // a constant came from an import that may name one
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || !s.moduleSpecifier.text.startsWith(".")) continue;
    const b = s.importClause?.namedBindings;
    if (!b || !ts.isNamedImports(b)) continue;
    const f = normalize(join(dirname(file), s.moduleSpecifier.text));
    const t = read(f);
    if (t === undefined) continue;
    const theirs = exportsOf(f, t);
    for (const e of b.elements) { const v = theirs.get((e.propertyName ?? e.name).text); if (v !== undefined && !consts.has(e.name.text)) { consts.set(e.name.text, v); theirNames = true; } }
  }
  if (!theirNames && !mayName(text, NAMED)) return []; // (no PIAYN_ name here or from an import: no read to judge)
  const table = (n: ts.Expression) => { const v = ts.isIdentifier(n) ? consts.get(n.text) : undefined; return typeof v === "object" ? v : undefined; };
  /** The names a key may be. */
  const namesOf = (k: ts.Expression): string[] => {
    const e = strip(k);
    if (ts.isStringLiteralLike(e) || ts.isTemplateExpression(e)) return [valOf(e) as string];
    if (ts.isIdentifier(e)) { const v = consts.get(e.text); return typeof v === "string" ? [v] : []; }
    if (ts.isPropertyAccessExpression(e)) { const t = table(e.expression); return t?.[e.name.text] !== undefined ? [t[e.name.text]!] : []; }
    if (ts.isElementAccessExpression(e)) {
      const t = table(e.expression);
      if (!t) return [];
      const a = e.argumentExpression;
      return ts.isStringLiteralLike(a) ? (t[a.text] !== undefined ? [t[a.text]!] : []) : Object.values(t);
    }
    if (ts.isConditionalExpression(e)) return [...namesOf(e.whenTrue), ...namesOf(e.whenFalse)];
    return [];
  };
  const piayn = (ns: string[]) => ns.filter((x) => x.startsWith("PIAYN_"));

  // the functions of this file that take a variable's name: `name` → [which argument, every read of it guarded]
  const takers = new Map<string, { at: number; guarded: boolean }>();
  const fnName = (f: ts.Node) => ts.isFunctionDeclaration(f) ? f.name?.text
    : (ts.isArrowFunction(f) || ts.isFunctionExpression(f)) && ts.isVariableDeclaration(f.parent) && ts.isIdentifier(f.parent.name) ? f.parent.name.text : undefined;
  for (let round = 0; round < 3; round++) {
    const look = (n: ts.Node) => {
      const name = ts.isFunctionLike(n) ? fnName(n) : undefined;
      if (name && !takers.has(name)) {
        (n as ts.SignatureDeclaration).parameters.forEach((p, at) => {
          if (!ts.isIdentifier(p.name)) return;
          const param = p.name.text;
          const uses: boolean[] = []; // guarded or not, per use
          const inner = (m: ts.Node) => {
            if (ts.isElementAccessExpression(m) && ENVISH.test(m.expression.getText(sf)) && ts.isIdentifier(m.argumentExpression) && m.argumentExpression.text === param && !written(m)) uses.push(guarded(m, sf));
            if (ts.isCallExpression(m) && ts.isIdentifier(m.expression)) {
              const callee = m.expression.text, arg = (i: number) => m.arguments[i];
              if (callee === "stubEnv" && arg(0) && ts.isIdentifier(arg(0)!) && (arg(0) as ts.Identifier).text === param) uses.push(true);
              const t = takers.get(callee);
              if (t && arg(t.at) && ts.isIdentifier(arg(t.at)!) && (arg(t.at) as ts.Identifier).text === param) uses.push(t.guarded || guarded(m, sf));
            }
            ts.forEachChild(m, inner);
          };
          ts.forEachChild(n, inner);
          if (uses.length && !takers.has(name)) takers.set(name, { at, guarded: uses.every(Boolean) });
        });
      }
      ts.forEachChild(n, look);
    };
    look(sf);
  }

  const out: string[] = [];
  const visit = (n: ts.Node) => {
    let names: string[] = [];
    if (ts.isPropertyAccessExpression(n) && ENVISH.test(n.expression.getText(sf))) names = [n.name.text];
    else if (ts.isElementAccessExpression(n)) {
      const ns = namesOf(n.argumentExpression);
      names = ENVISH.test(n.expression.getText(sf)) ? ns : piayn(ns);
    } else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const t = takers.get(n.expression.text);
      const a = t && n.arguments[t.at];
      if (t && a && !t.guarded) names = piayn(namesOf(a));
    }
    for (const name of names) {
      const bare = name.startsWith("PIAYN_") ? name.slice(6) : undefined;
      if (bare && `${file} ${bare}` in KNOWN) known.add(`${file} ${bare}`);
      else if (bare && !written(n) && bare !== "STUB" && !(bare in OPS) && !guarded(n, sf)) {
        out.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} ${name}`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("Stage 11.8m: a tests' PIAYN_<X> knob is read with PIAYN_STUB=1 only (FX7)", () => {
  test("the check: the reads it sees, the guards it takes", () => {
    const src = `
      const a = Number(process.env.PIAYN_A) > 0;            // no guard
      const b = env.PIAYN_STUB === "1" && env.PIAYN_B;      // a guard
      const c = o.env["PIAYN_C"]; const K = "PIAYN_D"; const d = this.env[K];
      const e = opts.stub && Number(Bun.env.PIAYN_E);       // opts.stub
      const f = knobs ? process.env.PIAYN_F : undefined;   // knobs
      if (process.env.PIAYN_STUB !== "1" || !process.env.PIAYN_G) return;
      if (stubEnv("PIAYN_H")) use(process.env.PIAYN_H);
      process.env.PIAYN_I = "1"; const home = process.env.PIAYN_HOME; const s = process.env.PIAYN_STUB;
      function g() { if (process.env.PIAYN_STUB !== "1") return; return process.env.PIAYN_J; } // (a guard in another statement: not taken)
      const k = stubEnv("PIAYN_K", env);`;
    expect(unguarded("src/x.ts", src).map((x) => x.split(" ")[1])).toEqual(["PIAYN_A", "PIAYN_C", "PIAYN_D", "PIAYN_J"]);
  });

  test("(Stage 11.8r) the names it follows: tables here and imported, ?: branches, templates by their head, functions that take a name", () => {
    const theirs = `export const T = { a: "PIAYN_TA", b: "PIAYN_TB", c: "PIAYN_HOME" } as const; const U = { u: "PIAYN_TU" };`;
    const src = `
      import { T } from "./t.ts"; import { U } from "./t.ts";
      const L = { l: "PIAYN_TL", m: "PIAYN_TM" }; const Z = "PIAYN_Z";
      const a = env[T.a]; const b = from[w ? T.b : T.c]; const u = env[U.u]; const ok = stubEnv(T.a, env);
      const l = o.env[L[p]]; const z = x[Z]; const y = msg(\`\${Z} is bad\`); const q = L.l;
      const t = env[\`PIAYN_TT_\${n}\`]; const g = knobs && env[T.b];
      const cap = (n: string) => Number(process.env[n]); const c1 = cap("PIAYN_CA"); const c2 = knobs ? cap("PIAYN_CB") : 0;
      const safe = (n: string, d: number) => Number(stubEnv(n)) || d; const s1 = safe("PIAYN_SA", 1);
      const twice = (k: string) => safe(k, 2); const s2 = twice("PIAYN_SB"); const raw = (k: string) => cap(k); const r = raw("PIAYN_RA");
      const put = (k: string, v: string) => { env[k] = v; delete env[k]; }; put("PIAYN_PW", "1"); delete env[T.a];`;
    const read = (f: string) => (f === "src/t.ts" ? theirs : undefined);
    expect(unguarded("src/x.ts", src, new Set(), read).map((x) => x.split(" ")[1]))
      .toEqual(["PIAYN_TA", "PIAYN_TB", "PIAYN_TL", "PIAYN_TM", "PIAYN_Z", "PIAYN_TT_*", "PIAYN_CA", "PIAYN_RA"]);
  });

  test("src/ and bin/: every PIAYN_<X> read is a setting, or a tests' knob read with PIAYN_STUB=1 only", () => {
    const files = ["src", "bin"].flatMap((d) => [...new Bun.Glob(`${d}/**/*.{ts,tsx}`).scanSync(ROOT)]).sort();
    expect(files.length).toBeGreaterThan(300); // (the tree is read)
    const known = new Set<string>();
    const bad = files.flatMap((f) => unguarded(f, readFileSync(`${ROOT}/${f}`, "utf8"), known));
    if (bad.length) throw new Error(`A PIAYN_<X> variable read without PIAYN_STUB=1: a tests' knob is read with stubEnv (src/stub-env.ts) or under a PIAYN_STUB guard; a setting the owner sets, or a pin, goes in OPS (tests/lint-env-knobs.test.ts) with why.\n${bad.join("\n")}`);
    // every KNOWN line still names a read (a gone one leaves)
    expect(Object.keys(KNOWN).filter((k) => !known.has(k))).toEqual([]);
  }, TREE_LINT_MS);
});
