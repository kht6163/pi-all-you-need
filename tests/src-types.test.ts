// related: whole-tree src/ bin/
// (Stage 11.8x) The server's type check: `tsc --noEmit -p src/tsconfig.json` (strict, src/ and bin/, Bun's types from
// the dev dependency @types/bun), incremental like tests/web-types.test.ts (build info src.tsbuildinfo in
// node_modules/.cache/piayn-tsc). Bun runs the files without checking them, so a wrong literal passed where a table's
// key type is asked (D590 lint rule 6, `code: McpErrorCode`) is caught here and nowhere else.
// The errors left when the check came are a debt counted per file and capped by src-types.caps.json (one line a file in
// name order, like lint-source-text.caps.json): over its cap or an error in a file not listed fails; a commit that lowers
// a count lowers its line (a file at 0 leaves the list).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { tscBuildInfo, tscIncremental } from "./helpers/tsc.ts";

const CAPS_FILE = join(ROOT, "tests", "src-types.caps.json");
const TSCONFIG = join(ROOT, "src", "tsconfig.json");

test("tsc --noEmit -p src/tsconfig.json (strict): each file's errors within tests/src-types.caps.json", async () => {
  const cfg = JSON.parse(readFileSync(TSCONFIG, "utf8"));
  expect([cfg.compilerOptions.strict, cfg.compilerOptions.noEmit, cfg.compilerOptions.types]).toEqual([true, true, ["bun"]]);
  const r = await tscIncremental(TSCONFIG, tscBuildInfo("src"));
  const lines = r.out.split("\n").filter((l) => / error TS\d+:/.test(l) || l.startsWith("error TS"));
  const counts: Record<string, number> = {};
  const unplaced: string[] = [];
  for (const l of lines) {
    const m = /^(\S[^(]*)\(\d+,\d+\): error TS/.exec(l);
    if (m) counts[m[1]!] = (counts[m[1]!] ?? 0) + 1; else unplaced.push(l);
  }
  expect(unplaced).toEqual([]); // a config or tsc error with no file
  expect(r.code === 0 || lines.length > 0 ? "" : r.out).toBe(""); // tsc failed without an error line (crashed)
  const caps: Record<string, number> = JSON.parse(readFileSync(CAPS_FILE, "utf8"));
  const over = Object.entries(counts).filter(([f, n]) => n > (caps[f] ?? 0));
  if (over.length) throw new Error(
    `tsc -p src/tsconfig.json: more errors than tests/src-types.caps.json allows (Stage 11.8x). Fix the new error; a count that went down lowers its line in the same commit.\n` +
    over.map(([f, n]) => `${f}: ${n} (cap ${caps[f] ?? "none"})\n${lines.filter((l) => l.startsWith(`${f}(`)).map((l) => `  ${l}`).join("\n")}`).join("\n"));
  // the caps file: name order, one line a file, no zero
  const sorted = Object.fromEntries(Object.entries(caps).filter(([, n]) => n > 0).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  expect(readFileSync(CAPS_FILE, "utf8")).toBe(`${JSON.stringify(sorted, null, 2)}\n`);
}, 120_000);
