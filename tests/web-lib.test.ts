// The page's helpers as TypeScript (Stage 8.1f, wave 8.1 track L): web/lib/core.ts (public/lib.js) and one module per
// lib.d fragment, each an install(root) that adds to PiaynLib; web/lib/index.ts installs them in the byte order of their
// file names (the order src/static.ts served lib.d in) and exports the object.
// - web/lib passes the strict TypeScript check of web/lib/tsconfig.json.
// - index.ts lists every module of the folder, in that order (a new file is not left out silently).
// - index.ts makes the object once per page: imported again where root.PiaynLib exists (the IIFE bundle ran first),
//   it returns that object.
// (Stage 8.1g) The page gets index.ts built as a classic IIFE in lib.js's place (src/web-build.ts); public/lib.js and
// lib.d are gone.
// Run: bun test tests/web-lib.test.ts
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { ROOT } from "./helpers/env.ts";
import { loadLib } from "./helpers/source.ts";

const LIB = join(ROOT, "web", "lib");
const byteOrder = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));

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

  test("index.ts installs core, then every other module of web/lib in the byte order of its file name", () => {
    const want = readdirSync(LIB).filter((f) => f.endsWith(".ts") && f !== "index.ts" && f !== "core.ts").sort(byteOrder).map((f) => f.slice(0, -3));
    const sf = ts.createSourceFile("index.ts", readFileSync(join(LIB, "index.ts"), "utf8"), ts.ScriptTarget.ESNext, true);
    const imported = new Map<string, string>(); // local name -> module
    let list: string[] = [];
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
        const named = st.importClause?.namedBindings;
        if (named && ts.isNamedImports(named)) for (const e of named.elements) imported.set(e.name.text, st.moduleSpecifier.text.replace(/^\.\//, ""));
      }
      if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === "FEATURES" && d.initializer && ts.isArrayLiteralExpression(d.initializer))
          list = d.initializer.elements.map((e) => imported.get(e.getText(sf)) ?? `?${e.getText(sf)}`);
      }
    }
    expect(imported.get("core")).toBe("core");
    expect(list).toEqual(want);
    expect(want.length).toBeGreaterThan(40);
  });

  test("one object per page: index.ts returns the root.PiaynLib that is there", async () => {
    const lib = loadLib();
    const m = await import("../web/lib/index.ts");
    expect(m.PiaynLib).toBe(lib);
    expect(m.default).toBe(lib);
    expect(typeof lib.registerCommand).toBe("function");
    expect(typeof lib.heldItems).toBe("function"); // a fragment's export
  });
});
