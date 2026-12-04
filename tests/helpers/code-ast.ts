// (Stage 8.9d, D439) What the web code names and calls, read with the TypeScript parser: comments never count, a
// string literal is a string (not code), a call is its callee and its literal arguments. For the "X is gone" lints that
// replaced the page source-text checks (wave 8.9, R2b) - not for pinning code as written.
import ts from "typescript";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";

/** A call as written: `callee` the called expression without spaces ("document.querySelectorAll"), `name` its last name, `args` each literal argument's value (null for any other). */
export type Call = { callee: string; name: string; args: (string | null)[] };
export type Code = { names: Set<string>; strings: Set<string>; calls: Call[] };

/** Every .ts / .tsx file under web/ (or `dir` under the root), as root-relative paths, in name order. */
export function webFiles(dir = "web"): string[] {
  return (readdirSync(join(ROOT, dir), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).sort().map((f) => `${dir}/${f}`);
}
/** The page (what was app.js with its app.d fragments): web/core/page/*.ts, the head, the boot and window.__piayn. */
export function pageFiles(): string[] {
  return [...webFiles("web/core/page"), "web/core/page-head.ts", "web/core/boot.ts", "web/core/test-window.ts"];
}
const literal = (n: ts.Node): string | null => (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : null);
const cache = new Map<string, Code>();
/** The identifiers (and property names), string literals and calls of `files` (root-relative), one set for all. */
export function code(files: readonly string[]): Code {
  const key = files.join("\n");
  const hit = cache.get(key);
  if (hit) return hit;
  const out: Code = { names: new Set(), strings: new Set(), calls: [] };
  for (const f of files) {
    const sf = ts.createSourceFile(f, readFileSync(join(ROOT, f), "utf8"), ts.ScriptTarget.Latest, true, f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) out.names.add(n.text);
      const s = literal(n);
      if (s !== null) out.strings.add(s);
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText(sf).replace(/\s+/g, "");
        out.calls.push({ callee, name: callee.slice(callee.lastIndexOf(".") + 1), args: n.arguments.map(literal) });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  cache.set(key, out);
  return out;
}
/** The calls of `name` (the callee's last name) in `c` whose first literal arguments are `args`. */
export const callsOf = (c: Code, name: string, ...args: string[]): Call[] => c.calls.filter((x) => x.name === name && args.every((a, i) => x.args[i] === a));
