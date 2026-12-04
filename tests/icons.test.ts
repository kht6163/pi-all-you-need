// Stage 8.8h (D430): the icons' sprite is a file (web/icons.svg, served as /assets/icons.<hash>.svg). Every icon name the
// sources use is a <symbol> of that file: the page's markup (<use href="{{ICONS_SVG}}#i-x">), and the names the web/
// and public/ scripts hand to an icon (TypeScript's AST: a string in an icon call's argument, an Icon's / I's name, an
// `icon` property, a variable, constant or function whose name says icon). The e2e step (tests/e2e.d/icons.ts) checks
// the drawn ones in Chrome.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { ROOT } from "./helpers/env.ts";
import { appSource, htmlSource, spriteSource } from "./helpers/source.ts";

const ICONISH = /icon/i;
/** The icon names `src` hands to an icon (see the head). */
export function iconNames(file: string, src: string): Set<string> {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : file.endsWith(".js") ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, kind);
  const out = new Set<string>();
  const nameOf = (n: ts.Node): string => {
    const x = (n as any).name;
    return x && (ts.isIdentifier(x) || ts.isStringLiteral(x)) ? x.text : "";
  };
  /** Is literal `lit` (a value, not a compared operand or a key) inside an icon context? */
  const inIconContext = (lit: ts.Node): boolean => {
    let child: ts.Node = lit;
    for (let n = lit.parent, hops = 0; n && hops < 8; child = n, n = n.parent, hops++) {
      if (ts.isBinaryExpression(n) && child !== n.right) return false; // (`name === "bash"`: compared, not shown)
      if (ts.isBinaryExpression(n) && /=/.test(n.operatorToken.getText(sf)) && n.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
      if (ts.isElementAccessExpression(n) && child === n.argumentExpression) return false;
      if (ts.isPropertyAssignment(n) && child === n.name) return false;
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText(sf);
        // (the name: icon(doc, name, cls) / icon(name, cls) / iconNode(name, cls) / iconHref(name))
        if (/(?:^|\.)(?:icon|iconHref|iconNode)$/.test(callee)) return child === n.arguments[n.arguments.length > 1 && !ts.isStringLiteral(n.arguments[0]!) && !ts.isConditionalExpression(n.arguments[0]!) ? 1 : 0];
        if (/\.act$/.test(callee) && n.arguments[1] === child) return true; // (the launcher's act(label, icon, run))
        if (!ICONISH.test(callee)) return false;
      }
      if (ts.isJsxAttribute(n)) {
        const tag = (n.parent.parent as ts.JsxOpeningLikeElement).tagName.getText(sf);
        const attr = n.name.getText(sf);
        return (tag === "Icon" && attr === "name") || (tag === "I" && attr === "n") || attr === "icon";
      }
      if ((ts.isPropertyAssignment(n) || ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isPropertyDeclaration(n)) && ICONISH.test(nameOf(n))) return true;
      if (ts.isBlock(n) || ts.isSourceFile(n)) return false;
    }
    return false;
  };
  const visit = (n: ts.Node) => {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && /^[a-z][a-z0-9-]*$/.test(n.text) && inIconContext(n)) out.add(n.text);
    for (const m of n.getText(sf).matchAll(/#i-([a-z0-9-]+)/g)) if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isJsxText(n)) out.add(m[1]!);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const files = (dir: string, re: RegExp): string[] => {
  const out: string[] = [];
  const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (re.test(n)) out.push(p); } };
  walk(dir);
  return out;
};

describe("the icons' sprite (web/icons.svg)", () => {
  const ids = new Set([...spriteSource().matchAll(/<symbol id="i-([a-z0-9-]+)" viewBox="0 0 24 24">/g)].map((m) => m[1]!));
  test("a standalone SVG of <symbol>s, each id once; the page has none inline, its markup names the file", () => {
    const svg = spriteSource();
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg">')).toBe(true);
    expect(svg).toContain("ISC License");
    expect([...svg.matchAll(/<symbol /g)].length).toBe(ids.size);
    expect(ids.size).toBeGreaterThan(70);
    const html = htmlSource();
    expect([/<symbol\b/.test(html), /href="#i-/.test(html), html.includes('<link rel="preload" id="icons" href="{{ICONS_SVG}}" as="image" type="image/svg+xml">')]).toEqual([false, false, true]);
  });
  test("the names helper: icon calls, Icon / I props, icon properties and variables; not compared operands or keys", () => {
    const got = iconNames("x.tsx", `
      const a = icon(document, "check", "cls"); lib.icon(doc, "copy"); iconNode("message"); iconHref(ok ? "plus" : "minus");
      const b = <Icon name={x ? "sun" : "moon"} cls="not-an-icon" />; const c = <I n="star" />;
      menu.item({ act: "rename", icon: "pencil", label: "menu.rename" }); Lr.act(t("x"), "terminal", () => {});
      const toolIcon = (name: string) => (name === "bash" ? "wrench" : "file");
      const CHIP_ICON = { use: "users" }; const ICONS = { general: "settings" }; const s = ICONS["general"];
      const u = <use href="#i-x" />; const label = "folder";`);
    expect([...got].sort()).toEqual(["check", "copy", "file", "message", "minus", "moon", "pencil", "plus", "settings", "star", "sun", "terminal", "users", "wrench", "x"]);
  });
  test("every icon name the page's markup, web/ and public/ scripts use is a symbol of the sprite", () => {
    const used = new Map<string, string>();
    for (const f of files(join(ROOT, "web"), /\.tsx?$/)) for (const n of iconNames(f, readFileSync(f, "utf8"))) if (!used.has(n)) used.set(n, f.slice(ROOT.length + 1));
    for (const n of iconNames("app.js", appSource())) if (!used.has(n)) used.set(n, "public/app.js (+ app.d)");
    for (const m of htmlSource().matchAll(/\{\{ICONS_SVG\}\}#i-([a-z0-9-]+)/g)) if (!used.has(m[1]!)) used.set(m[1]!, "public/index.html");
    expect(used.size).toBeGreaterThan(50);
    expect([...used].filter(([n]) => !ids.has(n))).toEqual([]);
  });
});
