// related: whole-tree scripts/
// Stage 11.3a (D569): a `bun test` run of several files is --parallel (each file its own process) or --isolate (one
// process, each file with fresh globals and a fresh module registry). A bare `bun test a b ...` runs the files one after
// another in one process with nothing made fresh: what a file left (happy-dom's globals, react-dom's timers of a closed
// window, a feature's registrations in the module cache) breaks the files after it (2026-12-10: 23 files serially, 42
// fail bare, 0 with --isolate). bunfig.toml's `[test] isolate = true` is ignored by bun 1.4.3, so the flag is on each
// command: package.json's scripts, scripts/*.sh's "$BUN" test, and every [bun, "test", ...] array scripts/*.ts makes
// (read with the TypeScript parser), plus the argv the runners build (scripts/test-run.ts steps). (Stage 11.6q, D580:
// `bun run t` is scripts/test-files.ts now, its files --parallel — the same fresh context per file, several files at once.)
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { steps } from "../scripts/test-run.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

/** --parallel (bun 1.4: it includes --isolate) or --isolate. */
const isolating = (a: string) => a === "--isolate" || a.startsWith("--parallel");

describe("Stage 11.3a: several test files in one run are --parallel or --isolate (D569)", () => {
  test("package.json: each script's bun test has --parallel or --isolate", () => {
    const scripts: Record<string, string> = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts;
    const runs = Object.entries(scripts).flatMap(([name, cmd]) =>
      [...cmd.matchAll(/(?:\bbun|\$\{npm_execpath:-bun\})\s+test\b([^&|;]*)/g)].map((m) => ({ name, args: m[1]!.trim().split(/\s+/) })));
    expect(runs.map((r) => r.name)).toContain("test:serial");
    expect(runs.filter((r) => !r.args.some(isolating)).map((r) => r.name)).toEqual([]);
  });

  test("scripts/*.sh: each \"$BUN\" test has --parallel or --isolate", () => {
    const bad: string[] = [];
    let seen = 0;
    for (const f of readdirSync(join(ROOT, "scripts")).filter((x) => x.endsWith(".sh"))) {
      for (const line of readFileSync(join(ROOT, "scripts", f), "utf8").split("\n")) {
        if (/^\s*#/.test(line)) continue;
        for (const m of line.matchAll(/"?\$\{?BUN\}?"?\s+test\b([^;&|>]*)/g)) {
          seen++;
          if (!m[1]!.trim().split(/\s+/).some(isolating)) bad.push(`${f}: ${line.trim()}`);
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("scripts/*.ts: every argv array with \"test\" (bun's subcommand) has a literal --parallel... or --isolate", () => {
    const bad: string[] = [];
    let seen = 0;
    const text = (e: ts.Expression) => ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? e.text : ts.isTemplateExpression(e) ? e.head.text : null;
    for (const f of readdirSync(join(ROOT, "scripts")).filter((x) => x.endsWith(".ts"))) {
      const src = ts.createSourceFile(f, readFileSync(join(ROOT, "scripts", f), "utf8"), ts.ScriptTarget.Latest, true);
      const visit = (n: ts.Node) => {
        if (ts.isArrayLiteralExpression(n)) {
          const els = n.elements;
          // "test" first (the argv after bun) or right after a bun that is not a literal ([bun, "test", ...])
          const at = els.findIndex((e) => ts.isStringLiteral(e) && e.text === "test");
          if (at === 0 || (at === 1 && !ts.isStringLiteralLike(els[0]!) && !ts.isSpreadElement(els[0]!))) {
            seen++;
            if (!els.some((e) => !ts.isSpreadElement(e) && isolating(text(e) ?? ""))) {
              const { line } = src.getLineAndCharacterOfPosition(n.getStart());
              bad.push(`scripts/${f}:${line + 1}: ${n.getText().slice(0, 80)}`);
            }
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(src);
    }
    expect(seen).toBeGreaterThan(2);
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);

  test("scripts/test-run.ts: every step's argv (serial, e2e apart, shards) has --parallel or --isolate", () => {
    const envs = [{}, { PIAYN_TEST_E2E_APART: "1" }, { PIAYN_TEST_SHARD: "1/2,2/2" }, { PIAYN_TEST_PART: "e2e", PIAYN_TEST_E2E_APART: "1" }];
    const all = envs.flatMap((e) => steps("bun", e, "/t", "/r"));
    expect(all.some((s) => s.argv.includes(".serial.test.ts"))).toBe(true);
    expect(all.filter((s) => !s.argv.slice(2).some(isolating)).map((s) => s.argv.join(" "))).toEqual([]);
  });
});
