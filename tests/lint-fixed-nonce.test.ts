// related: whole-tree tests/
// Stage 11.8u (FX10): a test never gives a fixed run marker. The reap (src/reap.ts, the lifeline, the supervisor's,
// the MCP runs' sweep) ends every process of this uid that carries a marker of its home — PIAYN_RUN=<nonce>,
// PIAYN_MCP_RUN=<nonce> — so two runs of one test at once (another worktree, the merge lane) that both wrote the same
// fixed nonce ended each other's processes (11.8s, FX8: tests/service-launchd.test.ts "stopped 5 processes"); and a test
// that gives a fixed nonce to a real process is ended by any other test's reap of that nonce. A server's nonces are
// random per run; a test's are too: randomBytes(16).toString("hex") (or src's newNonce) once per file or per run.
// Refused: a fixed 32-hex value — a string of 32 hex digits, `"ab".repeat(16)`, or a const of the same file holding one
// — as
//   - the value of a property `nonce`, `mark`, `PIAYN_RUN` or `PIAYN_MCP_RUN` (an option to the app, an environment), or
//   - a part of what writeFileSync writes, or of its path, when the path names a `nonces` file or a `runs` / runDir()
//     folder (the lifeline's nonces, an MCP run's data/run/mcp/runs/<nonce>.json: the reap sweeps that nonce).
// A pure test of a parser over fixed ps text (`PIAYN_RUN=${NONCE}` in a string, tests/fixtures/ps/) is not a marker place.
// Not seen: a value built at run time (`n.repeat(16)` of a parameter), a const of another file.
// Before 11.8u (main 96f37cc3) it named 50 places in 15 files; before 11.8s, also tests/service-launchd.test.ts's two.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { mayName, parsed } from "./helpers/ast-cache.ts";
import { ROOT } from "./helpers/env.ts";

const PLACES = new Set(["nonce", "mark", "PIAYN_RUN", "PIAYN_MCP_RUN"]);
const HEX32 = /^[0-9a-f]{32}$/i;

/** The places in a test file's text where a fixed 32-hex value is a run marker: "<line>: <what>". */
export function fixedMarkers(file: string, text: string): string[] {
  if (!mayName(text, ["nonce", "mark", "PIAYN_RUN", "PIAYN_MCP_RUN", "runs", "runDir"])) return [];
  const sf = parsed(file, text);
  const consts = new Map<string, ts.Expression>();
  const visitConsts = (n: ts.Node) => {
    if (ts.isVariableDeclarationList(n) && n.flags & ts.NodeFlags.Const) for (const d of n.declarations) if (ts.isIdentifier(d.name) && d.initializer) consts.set(d.name.text, d.initializer);
    ts.forEachChild(n, visitConsts);
  };
  visitConsts(sf);
  const fixed = (e: ts.Expression, depth = 0): boolean => {
    if (depth > 5) return false;
    if (ts.isParenthesizedExpression(e)) return fixed(e.expression, depth + 1);
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return HEX32.test(e.text);
    if (ts.isIdentifier(e)) { const c = consts.get(e.text); return !!c && fixed(c, depth + 1); }
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === "repeat" && e.arguments.length === 1) {
      const s = e.expression.expression, k = e.arguments[0]!;
      return (ts.isStringLiteral(s) || ts.isNoSubstitutionTemplateLiteral(s)) && ts.isNumericLiteral(k) && HEX32.test(s.text.repeat(Number(k.text)));
    }
    return false;
  };
  const holds = (n: ts.Node): boolean => (ts.isExpression(n) && fixed(n)) || !!ts.forEachChild(n, (c) => holds(c) || undefined);
  const out: string[] = [];
  const at = (n: ts.Node, what: string) => out.push(`${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: ${what}`);
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAssignment(n) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) && PLACES.has(n.name.text) && fixed(n.initializer)) at(n, `${n.name.text}: ${n.initializer.getText(sf)}`);
    else if (ts.isShorthandPropertyAssignment(n) && PLACES.has(n.name.text) && fixed(n.name)) at(n, `${n.name.text} (shorthand)`);
    else if (ts.isCallExpression(n) && /(^|\.)writeFileSync$/.test(n.expression.getText(sf)) && n.arguments.length >= 2
      && /\bnonces\b|\bruns\b|\brunDir\(/.test(n.arguments[0]!.getText(sf)) && n.arguments.slice(0, 2).some(holds)) at(n, `writeFileSync(${n.arguments[0]!.getText(sf)}, …)`);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function testFiles(dir = "tests"): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "fixtures" ? [] : testFiles(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("lint: no fixed run marker in a test (Stage 11.8u, FX10)", () => {
  test("the check finds the places it names, and not a nonce built at run time or a parser's fixed ps text", () => {
    const src = [
      `const N = "0123456789abcdef0123456789abcdef", R = randomBytes(16).toString("hex");`,
      `u({ nonce: N }); i({ mark: N });`, `u({ nonce: "ab".repeat(16) });`, `env({ PIAYN_MCP_RUN: "c".repeat(32) });`, `const nonce = N; u({ nonce });`,
      `writeFileSync(join(run, "lifeline", "nonces"), \`\${"ab".repeat(16)}\\n\`);`, `writeFileSync(join(run, "mcp", "runs", \`\${N}.json\`), "{}"); writeFileSync(join(runDir(h), \`\${"c".repeat(32)}.json\`), "{}");`,
      `u({ nonce: R }); u({ nonce: "ab".repeat(8) }); parse(\`1 x PIAYN_RUN=\${N}\`); writeFileSync(join(d, "x"), N);`,
    ].join("\n");
    expect(fixedMarkers("x.test.ts", src)).toEqual(["2: nonce: N", "2: mark: N", "3: nonce: \"ab\".repeat(16)", "4: PIAYN_MCP_RUN: \"c\".repeat(32)", "5: nonce (shorthand)",
      "6: writeFileSync(join(run, \"lifeline\", \"nonces\"), …)", "7: writeFileSync(join(run, \"mcp\", \"runs\", `${N}.json`), …)",
      "7: writeFileSync(join(runDir(h), `${\"c\".repeat(32)}.json`), …)"]);
  });

  test("no test file gives a fixed nonce, PIAYN_RUN or PIAYN_MCP_RUN", () => {
    const found = testFiles().flatMap((f) => fixedMarkers(f, readFileSync(join(ROOT, f), "utf8")).map((l) => `${f}:${l}`));
    expect(found).toEqual([]);
  }, 30_000);
});
