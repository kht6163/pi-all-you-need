// related: whole-tree src/ bin/
// Stage 11.8m (FX7): a tests' knob is read on a stub server only (AGENTS "Test knobs only under PIAYN_STUB=1"). Every
// read of a PIAYN_<X> variable under src/ and bin/ — `process.env.X`, `Bun.env.X`, `<…>env.X`, `<…>env["X"]` and
// `<…>env[C]` with C a string constant of the same file — is one of:
// - a setting the owner sets (OPS below, each with why: the guide's, the service unit's, a run's own, or a pin that sends
//   a test to a fake program or keeps it off the network — under PIAYN_STUB a test that forgot it would reach the real one);
// - PIAYN_STUB itself;
// - under a stub guard in the same expression: the right side of `&&` / `||`, or a branch of `?:` / `if`, whose condition
//   reads PIAYN_STUB, calls stubEnv, or names `stub` / `knobs` (a flag made of PIAYN_STUB=1: bin/piayn.ts opts.stub,
//   src/server.ts knobs);
// - read through src/stub-env.ts stubEnv(name, env) (not a literal read: not seen here);
// - in KNOWN: guarded somewhere else, with why.
// Not seen: a name made at run time (src/mcp/config.ts `PIAYN_MCP_${name}`, the guide's runtime paths) or taken from a
// table in another file (src/ssh/types.ts SSH_ENV, src/service-ctl.ts CTL_OVERRIDE) — all OPS-kind pins.
// Before the fix (main b8c19483) this check named 55 reads of 36 names (8 of them guarded in another statement).
// Not named then, read without PIAYN_STUB too: the lifeline's LIFELINE_NO_MARKS, src/pip.ts envCap's three caps.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { ROOT } from "./helpers/env.ts";

// (names without PIAYN_: tests/helpers.test.ts holds the tests that name a pin, e.g. PIAYN_LAUNCHCTL, to a few files)
const OPS: Record<string, string> = {
  // the owner's settings (GUIDE.md / README.md; src/service.ts SERVICE_ENV copies them into the service unit)
  HOME: "guide", HOST: "guide, unit", PORT: "guide, unit", AUTH: "guide, unit", ALLOW_HOST: "guide, unit",
  ALLOWED_HOSTS: "guide, unit", ALLOWED_ORIGINS: "guide, unit", SECURE_COOKIE: "guide, unit", MODEL: "guide, unit",
  THINKING: "guide, unit", CODE_MODE: "guide, unit", MODELS_JSON: "guide, unit", SESSION_CACHE: "unit (off: no device copy)",
  CACHE_KEEPER: "guide (off)", CODEMODE_WORKERS: "guide (1–16)", UPDATE_SOURCE: "guide (off, or a fork's repository)",
  // the supervisor tells its child (bin/piayn.ts, src/supervise.ts)
  SUPERVISED: "the supervisor's child", SUPERVISED_UNIT: "the supervisor's child, as a service",
  // pins: another program or folder, or a host action / egress off — what keeps a test (and a smoke run) off the real
  // gh, git, systemctl, launchctl, agy, network, ~/Library, HOME. Under PIAYN_STUB a test that forgot it would reach them.
  GH: "pin", GIT: "pin", AGY: "pin", SERVICE_UNIT: "pin (scripts/service-check.sh's transient unit)",
  SERVICE_LABEL: "pin (launchd label)", LAUNCH_AGENTS_DIR: "pin (launchd folder)", LAUNCHCTL: "pin",
  MCP_NET: "pin (loopback only)", MCP_REGISTRY: "pin (off / loopback registry)", ENDPOINT_NET: "pin (loopback only)",
  PUSH_REMOTE: "pin (pushes to a loopback remote, said in the log)", LSP_DIR: "pin (language servers' folder; no download)",
  LSP_BIN_MANIFEST: "pin (a manifest file, no network)", DEPS_INSTALL: "pin (off; a fake program only with PIAYN_STUB)",
  SKILLS_CHECK: "pin (off)", PRICES_URL: "pin (NO_PRICES)", UPDATE_ROOT: "pin (NO_UPDATE)", UPDATE_BUN: "pin (NO_UPDATE)",
  UPDATE_NPM: "pin (NO_UPDATE)", HOST_HOME: "pin (the commands' HOME: hostHomeEnv)", ARCHIFY_DIR: "pin (vendor/archify elsewhere)",
  WEB_CACHE: "pin (the web build's cache folder, shared by a test run)",
  SSH_SELF: "pin (the test sshd on this computer: ssh to oneself allowed — also through SSH_ENV.self, not seen here)",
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

/** The PIAYN_<X> reads of one file not allowed above (`file:line name`); `known` gets the KNOWN keys it met. */
export function unguarded(file: string, text: string, known = new Set<string>()): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const consts = new Map<string, string>();
  const scan = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isStringLiteralLike(n.initializer)) consts.set(n.name.text, n.initializer.text);
    ts.forEachChild(n, scan);
  };
  scan(sf);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    let name: string | undefined;
    if (ts.isPropertyAccessExpression(n) && ENVISH.test(n.expression.getText(sf))) name = n.name.text;
    else if (ts.isElementAccessExpression(n) && ENVISH.test(n.expression.getText(sf))) {
      const a = n.argumentExpression;
      name = ts.isStringLiteralLike(a) ? a.text : ts.isIdentifier(a) ? consts.get(a.text) : undefined;
    }
    const p = n.parent;
    const written = p && ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    const bare = name?.startsWith("PIAYN_") ? name.slice(6) : undefined;
    if (bare && `${file} ${bare}` in KNOWN) known.add(`${file} ${bare}`);
    else if (bare && !written && bare !== "STUB" && !(bare in OPS) && !guarded(n, sf)) {
      out.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} ${name}`);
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

  test("src/ and bin/: every PIAYN_<X> read is a setting, or a tests' knob read with PIAYN_STUB=1 only", () => {
    const files = ["src", "bin"].flatMap((d) => [...new Bun.Glob(`${d}/**/*.{ts,tsx}`).scanSync(ROOT)]).sort();
    expect(files.length).toBeGreaterThan(300); // (the tree is read)
    const known = new Set<string>();
    const bad = files.flatMap((f) => unguarded(f, readFileSync(`${ROOT}/${f}`, "utf8"), known));
    if (bad.length) throw new Error(`A PIAYN_<X> variable read without PIAYN_STUB=1: a tests' knob is read with stubEnv (src/stub-env.ts) or under a PIAYN_STUB guard; a setting the owner sets goes in OPS (tests/lint-env-knobs.test.ts) with why.\n${bad.join("\n")}`);
    // every KNOWN line still names a read (a gone one leaves)
    expect(Object.keys(KNOWN).filter((k) => !known.has(k))).toEqual([]);
  }, 30_000);
});
