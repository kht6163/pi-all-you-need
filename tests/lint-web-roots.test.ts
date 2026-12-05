// Stage 8.9i (D438; design 8.9 S1 §5.3): the app is one React root. web/core/bridge.ts and its islands are gone; a
// feature's part is part(place, C) in that root (web/core/places.tsx), the page calls the features through
// web/core/ports.ts, the e2e reads what they expose (web/core/test-window.ts). Read with the TypeScript parser
// (tests/helpers/code-ast.ts: comments and strings are not code). The browser side: tests/e2e.d/one-root.ts.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { code, webFiles } from "./helpers/code-ast.ts";
import { ROOT } from "./helpers/env.ts";

const web = webFiles();
const testFiles = webFiles("tests");
const per = (files: string[]) => files.map((f) => ({ f, c: code([f]) }));
const webPer = per(web);
/** The files of `list` whose code calls `name` (the callee's last name). */
const calling = (list: { f: string; c: ReturnType<typeof code> }[], name: string | RegExp) =>
  list.filter(({ c }) => c.calls.some((x) => (typeof name === "string" ? x.name === name : name.test(x.callee)))).map(({ f }) => f);

describe("Stage 8.9i: one React root", () => {
  test("web/core/bridge.ts is gone and nothing imports it (web, tests)", () => {
    expect(existsSync(join(ROOT, "web", "core", "bridge.ts"))).toBe(false);
    const importsIt = [...web, ...testFiles].filter((f) => /from\s+["'][./]*(?:web\/)?core\/bridge(?:\.ts)?["']|import\(\s*["'][./]*(?:web\/)?core\/bridge(?:\.ts)?["']\s*\)|from\s+["']\.\/bridge\.ts["']/.test(readFileSync(join(ROOT, f), "utf8")));
    expect(importsIt).toEqual([]);
  });

  test("no island, no mount by name, no provide: registerIsland, sheetIsland, mount*, unmount(el), provide, providedFn, bridgeCall are 0 in web/", () => {
    const gone = ["registerIsland", "sheetIsland", "mount", "mountNow", "mountById", "mountComponent", "mountComponentNow", "unmountAll", "resetBridge", "provide", "providedFn", "bridgeCall", "bridged"];
    const all = code(web);
    expect(gone.filter((n) => all.names.has(n))).toEqual([]);
  });

  test("createRoot only in web/core/app-root.tsx (the app) and web/core/dom-root.ts (the log cards' small roots), once each", () => {
    const at = webPer.flatMap(({ f, c }) => c.calls.filter((x) => x.name === "createRoot").map(() => f));
    expect(at).toEqual(["web/core/app-root.tsx", "web/core/dom-root.ts"]);
  });

  test("window.PiaynBridge: only web/core/test-window.ts names it (its { provided }: the exposed names)", () => {
    expect(webPer.filter(({ c }) => c.names.has("PiaynBridge")).map(({ f }) => f)).toEqual(["web/core/test-window.ts"]);
  });

  test("the ports: only web/core calls them (a feature imports another feature); fill only in web/features", () => {
    expect(calling(webPer, /^(callPort|port)$/).filter((f) => !f.startsWith("web/core/"))).toEqual([]);
    expect(calling(webPer, /^fill$/).filter((f) => !f.startsWith("web/features/") && f !== "web/core/ports.ts")).toEqual([]); // (the callee `fill` itself, not COMPOSER.fill)
  });

  test("every Ports member is filled by exactly one feature, and nothing else is filled", () => {
    const src = readFileSync(join(ROOT, "web/core/ports.ts"), "utf8");
    const sf = ts.createSourceFile("ports.ts", src, ts.ScriptTarget.Latest, true);
    const members: string[] = [];
    sf.forEachChild((n) => {
      if (ts.isTypeAliasDeclaration(n) && n.name.text === "Ports" && ts.isTypeLiteralNode(n.type)) for (const m of n.type.members) if (m.name && ts.isIdentifier(m.name)) members.push(m.name.text);
    });
    expect(members.length).toBeGreaterThan(50);
    expect(members).toEqual([...members].sort()); // (one line each, by name)
    const filled: Record<string, string[]> = {};
    for (const f of web.filter((x) => x.startsWith("web/features/"))) {
      const s = ts.createSourceFile(f, readFileSync(join(ROOT, f), "utf8"), ts.ScriptTarget.Latest, true, f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "fill" && n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0])) {
          for (const p of n.arguments[0].properties) if (p.name && ts.isIdentifier(p.name)) (filled[p.name.text] ??= []).push(f);
        }
        ts.forEachChild(n, visit);
      };
      visit(s);
    }
    // (web/features/composer/commands.ts has a function of its own named fill: its calls fill the / popup, not a port)
    delete filled.name;
    expect(members.filter((m) => (filled[m] ?? []).length !== 1).map((m) => [m, filled[m] ?? []])).toEqual([]);
    expect(Object.keys(filled).filter((k) => !members.includes(k))).toEqual([]);
  });

  test("tests/helpers: no island stand-ins left (W.partsKept, W.partsIn, W.shell draw parts)", () => {
    expect(existsSync(join(ROOT, "tests", "helpers", "web-kept.ts"))).toBe(false);
    const helper = code(["tests/helpers/web.ts"]);
    expect(["resetBridge", "mountComponent", "unmountAll", "islands"].filter((n) => helper.names.has(n))).toEqual([]);
  });
});
