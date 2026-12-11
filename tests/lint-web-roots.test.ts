// related: whole-tree web/ tests/
// Stage 8.9i (D438; design 8.9 S1 §5.3): the app is one React root. web/core/bridge.ts and its islands are gone; a
// feature's part is part(place, C) in that root (web/core/places.tsx), the page calls the features through
// web/core/ports.ts, the e2e reads what they expose (web/core/test-window.ts). Read with the TypeScript parser
// (tests/helpers/code-ast.ts: comments and strings are not code). The runtime side: tests/web-app-root.test.tsx "one root".
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { code, tsFiles } from "./helpers/code-ast.ts";
import { ROOT } from "./helpers/env.ts";

const web = tsFiles("web");
const testFiles = tsFiles("tests");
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

  test("window.PiaynBridge: only web/core/test-window-late.ts names it (its { provided }: the exposed names)", () => {
    expect(webPer.filter(({ c }) => c.names.has("PiaynBridge")).map(({ f }) => f)).toEqual(["web/core/test-window-late.ts"]);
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

  test("(Stage 9.0b) a feature imports another feature's names: lent never forwards a name to the port of that name, and the six names it lent until 9.0b are not in PageApi, lent or Ports", () => {
    const members = (file: string, alias: string): string[] => {
      const sf = ts.createSourceFile(file, readFileSync(join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true);
      const out: string[] = [];
      sf.forEachChild((n) => {
        if (ts.isTypeAliasDeclaration(n) && n.name.text === alias && ts.isTypeLiteralNode(n.type)) for (const m of n.type.members) if (m.name && ts.isIdentifier(m.name)) out.push(m.name.text);
      });
      return out;
    };
    const lentFile = "web/core/page/lent.ts";
    const sf = ts.createSourceFile(lentFile, readFileSync(join(ROOT, lentFile), "utf8"), ts.ScriptTarget.Latest, true);
    const lentKeys: string[] = [], forwards: string[] = [];
    const visit = (n: ts.Node): void => {
      if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name)) {
        lentKeys.push(n.name.text);
        const key = n.name.text;
        const look = (m: ts.Node): void => {
          if (ts.isCallExpression(m) && ts.isIdentifier(m.expression) && m.expression.text === "callPort" && m.arguments[0] && ts.isStringLiteral(m.arguments[0]) && m.arguments[0].text === key) forwards.push(key);
          ts.forEachChild(m, look);
        };
        look(n.initializer);
      } else if ((ts.isGetAccessor(n) || ts.isMethodDeclaration(n)) && ts.isIdentifier(n.name)) lentKeys.push(n.name.text);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(lentKeys.length).toBeGreaterThan(50);
    expect(forwards).toEqual([]); // (a feature's name: the other feature imports it)
    const six = ["extEventBody", "extSwitches", "openExtension", "pnlNote", "renderConfirm", "showProject"];
    const pageApi = members("web/core/page-ref.ts", "PageApi"), ports = members("web/core/ports.ts", "Ports");
    expect(pageApi.length).toBeGreaterThan(50);
    expect(six.filter((n) => lentKeys.includes(n) || pageApi.includes(n) || ports.includes(n))).toEqual([]);
    // no web file reads them off the page (page.extSwitches, page.has("pnlNote"), ...)
    const off = webPer.filter(({ c }) => c.calls.some((x) => six.some((n) => x.callee === `page.${n}` || (x.callee === "page.has" && x.args[0] === n)))).map(({ f }) => f);
    expect(off).toEqual([]);
  });

  test("tests/helpers: no island stand-ins left (W.partsKept, W.partsIn, W.shell draw parts)", () => {
    expect(existsSync(join(ROOT, "tests", "helpers", "web-kept.ts"))).toBe(false);
    const helper = code(["tests/helpers/web.ts"]);
    expect(["resetBridge", "mountComponent", "unmountAll", "islands"].filter((n) => helper.names.has(n))).toEqual([]);
  });
});
