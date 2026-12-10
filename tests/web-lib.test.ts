// The page's helpers as TypeScript (Stage 8.1f, wave 8.1 track L): web/lib/core.ts (public/lib.js) and one module per
// lib.d fragment, each helper a named export (Stage 8.8c–8.8f; the one object web/lib/index.ts made of them went in
// Stage 11.4s: tests import from the modules, tests/helpers/web-lib.ts libObject).
// - web/lib passes the strict TypeScript check of web/lib/tsconfig.json.
// Run: bun test tests/web-lib.test.ts
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import ts from "typescript";
import { ROOT } from "./helpers/env.ts";

const LIB = join(ROOT, "web", "lib");

describe("web/lib (Stage 8.1f)", () => {
  test("strict TypeScript: no errors (web/lib/tsconfig.json)", () => {
    const cfg = ts.readConfigFile(join(LIB, "tsconfig.json"), ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, LIB);
    expect(parsed.options.strict).toBe(true);
    const prog = ts.createProgram(parsed.fileNames, parsed.options);
    const errors = ts.getPreEmitDiagnostics(prog).map((d) => {
      const at = d.file && d.start !== undefined ? `${d.file.fileName.slice(ROOT.length + 1)}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1} ` : "";
      return `${at}TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
    });
    expect(errors).toEqual([]);
  }, 60_000);
});
