// Scripts served without whitespace and comments (Stage 5.7t1, D308; src/static.ts minifyScript): every script asset
// (STATIC_ASSETS' .js, app.js with its fragments; not lib.js, web/lib built since Stage 8.1g) is printed by Bun's transpiler without whitespace or
// comments on its first request, off the request path, then kept. Names stay, the program is the same: re-printing the
// source and the served bytes gives the same text up to whitespace, and the same top-level names (TypeScript's parser).
// The printer reads a module: "use strict" goes (back in front for a script strict as a whole), a top-level `this`
// becomes `exports` (refused: served as written), as does a script that does not parse. That the first request does
// not print on the calling thread is tests/timing.serial.test.ts'. Run: bun test tests/static-minify.test.ts
import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { assetHash, FRAGMENT_DIRS, loadStatic, MINIFY_MARK, minifyScript, STATIC_ASSETS } from "../src/static.ts";
import { ROOT, tmpHome } from "./helpers/env.ts";
import { publicSource } from "./helpers/source.ts";

const SCRIPTS = STATIC_ASSETS.filter((n) => n.endsWith(".js") && n !== "lib.js"); // (Stage 8.1g) lib.js: web/lib's build (tests/web-build.test.ts)
const tmp = tmpHome("piayn-minify-");
const req = (path: string, headers: Record<string, string> = {}, method = "GET") => new Request(`http://x${path}`, { method, headers });
/** The served bytes of every script asset of one loadStatic of public/ (its page names them). */
async function servedScripts(dir = join(ROOT, "public"), o: Parameters<typeof loadStatic>[1] = {}) {
  const serve = loadStatic(dir, o);
  const page = await serve(req("/"), "/")!.text();
  const out = new Map<string, { url: string; text: string }>();
  for (const name of SCRIPTS) {
    const dot = name.lastIndexOf(".");
    const url = new RegExp(`/assets/${name.slice(0, dot).replace(/[.]/g, "\\.")}\\.[0-9a-f]{12}\\.js`).exec(page)![0];
    out.set(name, { url, text: await serve(req(url), url)!.text() });
  }
  return { serve, out };
}
/** The text the transpiler prints for `src` (whitespace as it likes), whitespace taken out: equal for the same program. */
const PRINTER = new Bun.Transpiler({ loader: "js", deadCodeElimination: false });
const reprinted = (src: string) => PRINTER.transformSync(src).replace(/\s+/g, "");
/** The names a script declares at its top level (functions, classes, var / let / const), by TypeScript's parser. */
function topLevelNames(src: string): string[] {
  const f = ts.createSourceFile("x.js", src, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const names: string[] = [];
  const bind = (n: ts.BindingName) => {
    if (ts.isIdentifier(n)) names.push(n.text);
    else for (const e of n.elements) if (!ts.isOmittedExpression(e)) bind(e.name);
  };
  for (const s of f.statements) {
    if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) names.push(s.name.text);
    else if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) bind(d.name);
  }
  return names.sort();
}

describe("scripts served without whitespace and comments (Stage 5.7t1, D308)", () => {
  test("every script asset: \"use strict\" first, smaller (app.js by 30% or more), the same program and top-level names", async () => {
    const { out } = await servedScripts();
    for (const name of SCRIPTS) {
      const src = publicSource(name);
      const got = out.get(name)!.text;
      // the page's scripts are all strict as a whole (tests/fragments.test.ts: lib.d's too): the directive is back
      expect([name, got.startsWith('"use strict";')]).toEqual([name, true]);
      expect([name, got.length < src.length]).toEqual([name, true]);
      if (name === "app.js") expect([name, got.length <= src.length * 0.7]).toEqual([name, true]);
      expect([name, reprinted(got) === reprinted(src)]).toEqual([name, true]);
      expect([name, (got.match(/\bexports\b/g) ?? []).length]).toEqual([name, 0]);
      expect([name, got.includes("// ----")]).toEqual([name, false]); // the sections' comments are gone
    }
    // the names the page and the e2e steps call stay (app.js: hundreds of top-level functions, fewer as wave 8.x moves
    // them to React — Stage 8.6d went under a thousand)
    const names = topLevelNames(out.get("app.js")!.text);
    expect(names).toEqual(topLevelNames(publicSource("app.js")));
    expect(names.length).toBeGreaterThan(100); // (292 after Stage 8.7e; 204 after Stage 8.8i: /api/me, the send gate and the composer's names are web/core/page's; 8.8j: the lists' and the session's too)
    expect(names).toContain("openSession");
  }, 30000);

  test("minifyScript: the program kept (an if (false) block, literals printed the printer's way); refused: a top-level this, a \"use strict\" out of the prologue, a syntax error", async () => {
    const strict = '// head\n"use strict";\nconst x = 0x10; /* gone */\nfunction f() { if (false) { g(); } return "\\x41\\ud800"; }\n';
    const got = await minifyScript(strict);
    expect(got).toBe('"use strict";const x=16;function f(){if(false){g()}return"A\\uD800"}');
    expect(new Function(`${got}; return [x, f()];`)()).toEqual([16, "A\ud800"]);
    // a script that is not strict stays so (no directive added)
    expect(await minifyScript("var a = 1;\n")).toBe("var a=1;");
    // the printer would turn these into another program: thrown, so the asset is served as written
    await expect(minifyScript("var self = this;\n")).rejects.toThrow("a top-level this");
    await expect(minifyScript('function f() { "use strict"; return this; }\n')).rejects.toThrow("not in the prologue");
    await expect(minifyScript("function (\n")).rejects.toThrow();
    // a strict script may say "use strict" again inside (a lib.d fragment's IIFE): the whole is strict anyway
    expect(await minifyScript('"use strict";\n(function () { "use strict"; return 1; })();\n')).toBe('"use strict";(function(){return 1})();');
  });

  test("a script that cannot be printed is served as written, with one log line; its hash covers the printer (a Bun upgrade names it anew)", async () => {
    const dir = join(tmp, "public");
    cpSync(join(ROOT, "public"), dir, { recursive: true });
    for (const d of Object.values(FRAGMENT_DIRS)) rmSync(join(dir, d), { recursive: true, force: true });
    mkdirSync(join(dir, "app.d"));
    const broken = "function broken( {\n";
    writeFileSync(join(dir, "app.d", "x.js"), broken);
    const lines: string[] = [];
    const { out } = await servedScripts(dir, { log: (l) => lines.push(l) });
    expect(out.get("app.js")!.text.endsWith(broken)).toBe(true); // the source, comments and all
    expect(out.get("app.js")!.text).toContain("// piayn web UI");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith("static: app.js served as written (not minified: ");
    expect(out.get("i18n/ko.js")!.text.startsWith('"use strict";')).toBe(true); // the others still are
    expect(MINIFY_MARK).toBe(`min1 ${Bun.version}\0`);
    const b = Buffer.from("x");
    expect(assetHash("a.js", b)).not.toBe(assetHash("a.css", b));
  }, 30000);

  test("the first request: its headers at once, its body when printed; requests meanwhile share the printing; a HEAD and a 304 wait for nothing", async () => {
    const serve = loadStatic(join(ROOT, "public"));
    const page = await serve(req("/"), "/")!.text();
    const url = /\/assets\/theme\.[0-9a-f]{12}\.js/.exec(page)![0];
    const head = serve(req(url, {}, "HEAD"), url)!;
    expect([head.status, head.body]).toEqual([200, null]);
    const etag = head.headers.get("etag")!;
    expect(serve(req(url, { "if-none-match": etag }), url)!.status).toBe(304);
    const a = serve(req(url), url)!, b = serve(req(url), url)!, gz = serve(req(url, { "accept-encoding": "gzip" }), url)!;
    for (const r of [a, b, gz]) expect([r.status, r.headers.get("cache-control")]).toEqual([200, "public, max-age=31536000, immutable"]);
    const [ta, tb] = [await a.text(), await b.text()];
    expect(ta).toBe(await minifyScript(publicSource("theme.js")));
    expect(tb).toBe(ta);
    expect(Bun.gunzipSync(new Uint8Array(await gz.arrayBuffer())).length).toBe(Buffer.byteLength(ta));
    // printed: a later answer carries it whole
    expect(await serve(req(url), url)!.text()).toBe(ta);
  }, 30000);
});
