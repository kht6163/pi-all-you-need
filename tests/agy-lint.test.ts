// related: whole-tree src/ bin/ scripts/ tests/ web/
// (Stage 9.5i, D451) Tests and smokes never run a real agy (the Antigravity CLI) nor reach Google, and the server runs
// agy only through src/agy.ts's builders (design .wt/notes/9.5/design-agy.md §8):
//  - every test server gets NO_AGY (PIAYN_AGY a path that does not exist: agyBinary takes it over PATH);
//  - no src or bin file but src/agy.ts names agy as a program; no test or script spawns a program named agy;
//  - no test, script, src or web file holds a Google address agy talks to, and none reads ~/.gemini through homedir().
// Patterns are built here so this file does not match itself.
// Run: bun run t tests/agy-lint.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NO_AGY } from "./helpers/agy.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";
import { serverEnv } from "./helpers/server.ts";

const files = (dir: string, pattern = "**/*.{ts,tsx,js,mjs,sh}") => [...new Bun.Glob(pattern).scanSync({ cwd: join(ROOT, dir), dot: false })].map((f) => `${dir}/${f}`);
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const SELF = "tests/agy-lint.test.ts";
const NAME = "a" + "gy";

describe("agy lint (Stage 9.5i)", () => {
  test("every test server gets NO_AGY: a PIAYN_AGY that does not exist, unless the test passes the fake", () => {
    expect(NO_AGY).toEqual({ PIAYN_AGY: "/nonexistent/piayn-test-agy" });
    expect(serverEnv(join(ROOT, "nonexistent-home")).PIAYN_AGY).toBe(NO_AGY.PIAYN_AGY);
    expect(serverEnv(join(ROOT, "nonexistent-home"), { PIAYN_AGY: "/x/fake" }).PIAYN_AGY).toBe("/x/fake");
  });

  test("only src/agy.ts names agy as a program in the server (src, bin)", () => {
    const named = new RegExp(`["'\`](?:/[^"'\`\\s]*)?/?${NAME}["'\`]`);
    const where = [...files("src"), ...files("bin")].filter((f) => named.test(read(f)));
    expect(where.sort()).toEqual(["src/agy.ts"]);
  }, TREE_LINT_MS);

  test("no test or script spawns a program named agy (the fake is tests/fixtures/fake-agy, through PIAYN_AGY)", () => {
    const spawned = new RegExp(`(?:spawn(?:Sync)?|\\$)\\s*\\(?\\s*\\[?\\s*["'\`]${NAME}["'\`\\s]|\\bexec(?:Sync|File)?\\(\\s*["'\`]${NAME}\\b`);
    const where = [...files("tests"), ...files("scripts")].filter((f) => f !== SELF && spawned.test(read(f)));
    expect(where).toEqual([]);
    // (the pattern does catch one)
    expect(spawned.test(`Bun.spawn(["${NAME}", "models"])`)).toBe(true);
  }, TREE_LINT_MS);

  test("no Google address agy talks to, and no ~/.gemini through homedir(), in src, bin, web, tests or scripts", () => {
    const google = new RegExp(`https?://[^\\s"'\`]*(?:${"antigravity"}\\.google|google${"apis"}\\.com|cloudcode-pa)`, "i");
    const all = [...files("src"), ...files("bin"), ...files("web"), ...files("tests"), ...files("scripts")].filter((f) => f !== SELF);
    expect(all.filter((f) => google.test(read(f)))).toEqual([]);
    const gemini = "." + "gemini";
    expect(all.filter((f) => { const t = read(f); return t.includes(gemini) && /\bhomedir\(\)/.test(t); })).toEqual([]);
    expect(google.test(`fetch("https://cloudcode-pa.google${"apis"}.com/v1")`)).toBe(true);
  }, TREE_LINT_MS);
});
