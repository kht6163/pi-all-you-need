// Fragment directories (Stage 3.0h, src/static.ts assetBody / fragmentFiles): app.js, lib.js and app.css are served
// with public/app.d/*.js, lib.d/*.js and css.d/*.css appended in the byte order of their names; without fragments the
// asset is the file's bytes. The guards on the real public/: every script parses, no top-level name is declared twice
// across the page's scripts and their fragments (git merges two branches that each add one without a conflict), a
// lib.d fragment declares no top-level names. Run:
//   bun test tests/fragments.test.ts
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, brotliDecompressSync } from "node:zlib";
import { assetBody, assetHash, FRAGMENT_DIRS, fragmentFiles, I18N_LOCALES, loadStatic, minifyScript } from "../src/static.ts";
import { ROOT, tmpHome } from "./helpers/env.ts";
import { loadTimeReads } from "./helpers/load-order.ts";
import { appSource, libSource, loadLib, pageScripts, publicSource } from "./helpers/source.ts";

const PUBLIC = join(ROOT, "public");
const tmp = tmpHome("piayn-frag-");

/** A copy of public/ without any fragment directory. */
function publicCopy(name: string): string {
  const dir = join(tmp, name);
  cpSync(PUBLIC, dir, { recursive: true });
  for (const d of Object.values(FRAGMENT_DIRS)) rmSync(join(dir, d), { recursive: true, force: true });
  return dir;
}
/** The served asset for a public/ file name (one loadStatic per state: it reads and hashes every asset). */
async function served(serve: ReturnType<typeof loadStatic>, name: string, enc = "") {
  const page = await serve(new Request("http://x/"), "/")!.text();
  const dot = name.lastIndexOf(".");
  const url = new RegExp(`/assets/${name.slice(0, dot)}\\.[0-9a-f]{12}\\${name.slice(dot)}`).exec(page)![0];
  const r = serve(new Request(`http://x${url}`, { headers: enc ? { "accept-encoding": enc } : {} }), url)!;
  return { url, r, bytes: Buffer.from(await r.arrayBuffer()) };
}
const hash12 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex").slice(0, 12);
/** What the server serves for source text `s` of asset `name`: a script without its whitespace and comments (Stage 5.7t1, D308). */
const servedOf = async (name: string, s: string) => (name.endsWith(".js") ? await minifyScript(s) : s);

describe("serving (src/static.ts)", () => {
  test("no fragments (no directory, or only a README.md): app.js, lib.js and app.css are served as the files' bytes (a script's printed without whitespace and comments)", async () => {
    const dir = publicCopy("none");
    const serve = loadStatic(dir);
    for (const name of Object.keys(FRAGMENT_DIRS)) {
      const s = await served(serve, name);
      const file = readFileSync(join(dir, name));
      expect([name, s.bytes.toString("utf8") === await servedOf(name, file.toString("utf8")), s.url.includes(`.${assetHash(name, file)}.`)]).toEqual([name, true, true]);
      expect(fragmentFiles(dir, name)).toEqual([]);
    }
    expect(assetHash("app.css", Buffer.from("x"))).toBe(hash12(Buffer.from("x"))); // a style sheet's: its bytes'
    // a fragment directory with only its README.md: still the file's bytes (the same hash)
    for (const d of Object.values(FRAGMENT_DIRS)) { mkdirSync(join(dir, d)); writeFileSync(join(dir, d, "README.md"), "# notes\n"); }
    for (const name of Object.keys(FRAGMENT_DIRS)) {
      expect(fragmentFiles(dir, name)).toEqual([]);
      expect([name, assetBody(dir, name).equals(readFileSync(join(dir, name)))]).toEqual([name, true]);
    }
    // the real public/, whatever its fragments: the readers return the served bytes (tests/helpers.test.ts serves them)
    expect(appSource()).toBe(assetBody(PUBLIC, "app.js").toString("utf8"));
  }, 20000);

  test("fragments: appended in the byte order of their names (not the locale's), a newline between parts that lack one and a \";\" line between scripts; other files, dot files, directories and dangling links ignored", async () => {
    const dir = publicCopy("some");
    for (const d of Object.values(FRAGMENT_DIRS)) mkdirSync(join(dir, d));
    const w = (f: string, body: string) => writeFileSync(join(dir, f), body);
    w("app.d/a.js", "// a\n");
    w("app.d/B.js", "// B (uppercase sorts first)\n");
    w("app.d/10-x.js", "// 10-x, no newline at the end");
    w("app.d/9-y.js", "// 9-y\n");
    w("app.d/notes.md", "not js\n");
    w("app.d/a.css", "/* not for app.js */\n");
    w("app.d/.hidden.js", "throw 1;\n");
    symlinkSync(join(dir, "no-such-file"), join(dir, "app.d", ".#a.js")); // an editor's lock link: never read
    mkdirSync(join(dir, "app.d", "x.js")); // a directory named like a fragment
    symlinkSync(join(dir, "no-such-file"), join(dir, "app.d", "y.js")); // a dangling link
    symlinkSync(join(dir, "app.d", "9-y.js"), join(dir, "app.d", "9-z.js")); // a link to a file: read
    // a base file without a final newline gets one before its first fragment
    const lib = readFileSync(join(dir, "lib.js"), "utf8").trimEnd();
    w("lib.js", lib);
    w("lib.d/x.js", "// x\n");
    // app.css takes css.d/*.css, after its own rules
    w("css.d/feature.css", ".feature{color:red}\n");
    w("css.d/feature.js", "// not css\n");
    expect(fragmentFiles(dir, "app.js")).toEqual(["app.d/10-x.js", "app.d/9-y.js", "app.d/9-z.js", "app.d/B.js", "app.d/a.js"]);
    expect([fragmentFiles(dir, "lib.js"), fragmentFiles(dir, "app.css")]).toEqual([["lib.d/x.js"], ["css.d/feature.css"]]);
    for (const name of ["theme.js", "i18n.js", "i18n/ko.js", "index.html"]) expect(fragmentFiles(dir, name)).toEqual([]); // no fragment directory
    const base = readFileSync(join(dir, "app.js"));
    const want = base.toString("utf8") + ";\n// 10-x, no newline at the end\n;\n// 9-y\n;\n// 9-y\n;\n// B (uppercase sorts first)\n;\n// a\n";
    expect(assetBody(dir, "app.js").toString("utf8")).toBe(want);
    const serve = loadStatic(dir);
    const plain = await served(serve, "app.js");
    const printed = await minifyScript(want); // (Stage 5.7t1) the whole, printed without whitespace and comments
    expect(plain.bytes.toString("utf8")).toBe(printed);
    const hash = assetHash("app.js", Buffer.from(want));
    expect(plain.url).toBe(`/assets/app.${hash}.js`); // the hash of the whole, not of app.js
    expect(plain.url).not.toContain(assetHash("app.js", base));
    expect([plain.r.headers.get("etag"), plain.r.headers.get("cache-control")]).toEqual([`"${hash}"`, "public, max-age=31536000, immutable"]);
    // the compressed bodies are the same bytes
    const gz = await served(serve, "app.js", "gzip");
    expect([gz.r.headers.get("content-encoding"), gunzipSync(gz.bytes).toString("utf8")]).toEqual(["gzip", printed]);
    // (Stage 4.1k) br is made in the background on its first request, which gets gzip; then br
    let br = await served(serve, "app.js", "gzip, br");
    expect([br.r.headers.get("content-encoding"), br.r.headers.get("etag")]).toEqual(["gzip", `"${hash}-gz"`]);
    for (const until = Date.now() + 10_000; br.r.headers.get("content-encoding") !== "br" && Date.now() < until; await Bun.sleep(15)) br = await served(serve, "app.js", "gzip, br");
    expect([br.r.headers.get("content-encoding"), brotliDecompressSync(br.bytes).toString("utf8")]).toEqual(["br", printed]);
    expect((await served(serve, "lib.js")).bytes.toString("utf8")).toBe(await minifyScript(lib + "\n;\n// x\n"));
    expect((await served(serve, "app.css")).bytes.toString("utf8")).toBe(readFileSync(join(dir, "app.css"), "utf8") + ".feature{color:red}\n");
  }, 20000);

  test("a fragment whose last statement has no semicolon does not run into the next one's leading \"(\" (the \";\" line)", () => {
    const dir = publicCopy("asi");
    mkdirSync(join(dir, "app.d"));
    writeFileSync(join(dir, "app.js"), '"use strict";\nconst order = [];\nfunction featA() { order.push("a"); return 1; }\n');
    writeFileSync(join(dir, "app.d", "a.js"), "const fa = featA()"); // no semicolon, no newline
    writeFileSync(join(dir, "app.d", "b.js"), '(function () { order.push("b"); })()\n'); // an IIFE first
    writeFileSync(join(dir, "app.d", "c.js"), '[1].forEach(() => order.push("c"))'); // an array literal first
    writeFileSync(join(dir, "app.d", "d.js"), '`${order.push("d")}`\n'); // a template literal first
    const body = assetBody(dir, "app.js").toString("utf8");
    expect(new Function(`${body}\nreturn order;`)()).toEqual(["a", "b", "c", "d"]);
    // joined with a newline only, featA's result would be called: the case the ";" line is for
    expect(() => new Function(`${body.replaceAll("\n;\n", "\n")}\nreturn order;`)()).toThrow("is not a function");
  });

  test("loadLib: lib.js, then its lib.d fragments in order (each adds to PiaynLib)", () => {
    const dir = publicCopy("lib");
    mkdirSync(join(dir, "lib.d"));
    const frag = (name: string) => `"use strict";\n(function (root) {\n  const api = root.PiaynLib;\n  Object.assign(api, { fragOrder: (api.fragOrder || "") + "${name}" });\n})(typeof window !== "undefined" ? window : globalThis);\n`;
    writeFileSync(join(dir, "lib.d", "b.js"), frag("b"));
    writeFileSync(join(dir, "lib.d", "a.js"), frag("a"));
    const prev = (globalThis as any).PiaynLib; // one process may run every test file: the real lib comes back after
    try {
      const lib = loadLib(dir);
      expect(lib.fragOrder).toBe("ab");
      expect(typeof lib.registerCommand).toBe("function"); // lib.js's own exports are there
    } finally {
      (globalThis as any).PiaynLib = prev;
    }
  });
});

// ---- the guards
type Unit = { name: string; src: string };
/**
 * The page's scripts in index.html's order (derived: tests/helpers/source.ts pageScripts, Stage 3.0t), each followed by
 * its fragments, each fragment its own unit (tests/unit-ui-lib.test.ts pins that order; tests/ui-sources.test.ts checks
 * that it holds every script asset).
 */
function pageUnits(dir = PUBLIC): Unit[] {
  return pageScripts(dir).flatMap((base) => [base, ...fragmentFiles(dir, base)]).map((f) => ({ name: f, src: readFileSync(join(dir, f), "utf8") }));
}
const FUNCTION = /^(?:async\s+)?function\s*\*?\s*([\w$]+)/gm;
const TOP_DECL = /^(?:(?:async\s+)?function\b|(?:const|let|var|class)\b)/m;
const STRICT = /^(?:\s*\/\/[^\n]*\n)*\s*"use strict";/;
/** The sections of app.js moved into fragments (Stage 5.7, D302, review R8 F7): the fragment, some functions it defines. */
const MOVED: [string, string[]][] = [
  ["app.d/changes.js", ["openChanges", "renderChanges", "revertChange", "syncChangesAfter"]],
  ["app.d/viewer.js", ["openFileViewer", "loadFileView", "fileViewBody", "renderFileViewer", "openPathFrom"]],
  ["app.d/find.js", ["openFind", "closeFind", "runFind", "findNode", "findGo", "paintFind", "findMove"]],
  ["app.d/launcher.js", ["syncLaunchBtn", "launcherItems", "launcherSessions", "renderLauncher", "openLauncher", "runLauncher", "renderKeys", "openKeys", "closeKeys"]],
  ["app.d/attachments.js", ["attMeta", "attachmentChip", "chipFor", "putInComposer", "renderAttachments", "restoreAttached", "ensureSession", "addFiles", "upload", "insertPaste"]],
  ["app.d/settings-projects.js", ["loadSettingsProjects", "spRow", "spModelPanel", "setProjectModel", "renderSettingsProjects", "recolorProject", "renameProjectInRow", "deleteProject"]],
  ["app.d/fork.js", ["closeForkMenu", "openForkMenu", "forkFrom", "openResendMenu", "showResendModels", "resendFrom", "editAndResend", "lookupLineage", "syncForked"]],
  ["app.d/plan.js", ["planOn", "setPlan", "syncPlan", "planGoalRow", "rememberGoal", "postGoal", "editGoal"]],
  ["app.d/picker.js", ["openPicker", "closePicker", "pickerGo", "showListing", "renderPlaces", "renderPicker", "syncPickerFoot", "pickerSelect", "pickerMkdir", "pickerTypeAhead"]],
  ["app.d/mentions.js", ["loadFileList", "closeMention", "updateMention", "renderMention", "pickMention", "mentionKey"]],
  ["app.d/drafts.js", ["scheduleDraft", "flushDraft", "showNewDraft", "pruneStaleDrafts", "sessionSent", "historyKey"]],
  ["app.d/commands.js", ["loadCommands", "closeCommands", "updateCommands", "renderCommands", "commandKey", "runCommand", "clearCommandText", "submitCommand"]],
  ["app.d/ctx-dialog.js", ["renderCtxDialog", "openCtxDialog", "editInstructions", "watchCompaction", "compactDialog", "runCompact", "resetDialog", "runReset"]],
];
/**
 * Load-time reads loadTimeReads() reports that never run (Stage 5.7a): setBusyMode(busyMode) at load reaches
 * syncComposer, which calls blockText only while providerReady is false; it is true until /api/me answers.
 */
const LOAD_READS_OK = [/^app\.js: setBusyMode\(\) -> (?:setInterrupt\(\) -> )?syncModeButtons\(\) -> syncComposer\(\) -> blockText\(\) -> /];
/**
 * The problems of a list of scripts that share one global scope: one that does not parse; a let/const/class name
 * declared twice (all scripts up to it in one function body: JSC names the duplicate); a function declared twice
 * (that parses: the later one silently wins), found by the declarations at column 0 (the code's style for top-level
 * functions); a top-level var (it could shadow a function silently too); a lib.d fragment with a top-level declaration.
 * (Stage 5.1n) The scripts are parsed together once; only when that fails is every prefix parsed to name the unit: a
 * prefix for each unit is quadratic (about 165 MB of parsing for the page's 2.7 MB at 96 units, 1.6 s alone and past
 * bun's 5 s under load). `parse` is for the test that counts the work.
 */
function problems(units: Unit[], parse: (src: string) => unknown = (src) => new Function(src)): string[] {
  const out: string[] = [];
  const joined = (u: Unit) => u.src + (u.src.endsWith("\n") ? "" : "\n") + ";\n"; // joined as assetBody joins them
  const alone = units.map((u) => { try { parse(u.src); return null; } catch (e: any) { return e.message as string; } });
  // a duplicate declaration fails every prefix that holds both: when the whole parses, every prefix does
  let together = true;
  try { parse(units.filter((_, i) => alone[i] === null).map(joined).join("")); } catch { together = false; }
  let acc = "";
  const seen = new Map<string, string>();
  for (const [i, u] of units.entries()) {
    if (alone[i] !== null) { out.push(`${u.name}: ${alone[i]}`); continue; }
    if (!together) try { parse(acc + u.src); } catch (e: any) { out.push(`${u.name}: ${e.message} (with the scripts before it)`); }
    acc += joined(u);
    for (const m of u.src.matchAll(FUNCTION)) {
      const other = seen.get(m[1]!);
      if (other !== undefined) out.push(`${u.name}: function ${m[1]} is declared in ${other} too`);
      else seen.set(m[1]!, u.name);
    }
    if (/^var\s/m.test(u.src)) out.push(`${u.name}: a top-level var`);
    if (u.name.startsWith("lib.d/") && TOP_DECL.test(u.src)) out.push(`${u.name}: a top-level declaration (a lib.d fragment is one IIFE)`);
    // strict in the page (lib.js's "use strict" covers the whole asset); loadLib() runs a fragment as its own module
    if (u.name.startsWith("lib.d/") && !STRICT.test(u.src)) out.push(`${u.name}: no "use strict" at the top (loadLib would run it sloppy)`);
  }
  return out;
}

describe("guards", () => {
  test("public/: the page's scripts and their fragments parse, no top-level name twice, lib.d declares none", () => {
    const units = pageUnits();
    expect(units.map((u) => u.name)).toEqual(["theme.js", ...I18N_LOCALES.map((l) => `i18n/${l}.js`), "i18n.js",
      "lib.js", ...fragmentFiles(PUBLIC, "lib.js"), "app.js", ...fragmentFiles(PUBLIC, "app.js")]);
    expect(problems(units)).toEqual([]);
    // the served (concatenated) app.js and lib.js parse on their own too
    expect(() => new Function(appSource())).not.toThrow();
    expect(() => new Function(libSource())).not.toThrow();
    expect(publicSource("app.css").length).toBeGreaterThan(0);
  });

  test("css.d (Stage 5.3a): a class's own rule (\".x{\" at the line's start) is in one fragment only (think-chip's .tm-head won over teams' and stacked a team message's head)", () => {
    // fragments are appended in their names' order, so a later one's rule for the same class wins property by property
    const owner = new Map<string, string[]>();
    for (const f of fragmentFiles(PUBLIC, "app.css")) {
      for (const line of readFileSync(join(PUBLIC, f), "utf8").split("\n")) {
        const m = /^([^@/{}\s][^{]*)\{/.exec(line);
        if (!m) continue;
        for (const sel of m[1]!.split(",")) {
          const c = /^\.([\w-]+)$/.exec(sel.trim())?.[1];
          if (c && !(owner.get(c) ?? []).includes(f)) owner.set(c, [...(owner.get(c) ?? []), f]);
        }
      }
    }
    expect(owner.size).toBeGreaterThan(100);
    expect([...owner].filter(([, fs]) => fs.length > 1).map(([c, fs]) => `.${c}: ${fs.join(", ")}`)).toEqual([]);
  });

  test("boot runs after every fragment: app.js ends with the queued boot, no immediately invoked one (without Chrome too)", () => {
    // tests/e2e.test.ts checks it in a browser, but it is skipped when there is no Chrome
    const base = readFileSync(join(PUBLIC, "app.js"), "utf8").trimEnd();
    const boot = base.lastIndexOf("\nqueueMicrotask(async () => {");
    expect(boot).toBeGreaterThan(0);
    expect(base.endsWith("});")).toBe(true);
    expect(base.slice(boot)).toContain('fetch("/api/me"');
    expect(base.indexOf("\n});", boot)).toBe(base.length - 4); // its closing line is the file's last
    expect(base).not.toMatch(/^\(async \(\) => \{/m);
  });

  test("problems(): catches a name declared twice across a base file and a fragment, across fragments, and across lib and app", () => {
    const app = { name: "app.js", src: '"use strict";\nlet current = null;\nconst { a, b } = window.PiaynLib;\nfunction render() {}\n' };
    expect(problems([app, { name: "app.d/x.js", src: "function helper() {}\n" }])).toEqual([]);
    expect(problems([app, { name: "app.d/x.js", src: "let current;\n" }])).toEqual(["app.d/x.js: Cannot declare a let variable twice: 'current'. (with the scripts before it)"]);
    expect(problems([app, { name: "app.d/x.js", src: "const { b } = window.PiaynLib;\n" }])[0]).toContain("'b'");
    expect(problems([app, { name: "app.d/x.js", src: "function current() {}\n" }])[0]).toContain("'current'");
    expect(problems([app, { name: "app.d/x.js", src: "async function render() {}\n" }])).toEqual(["app.d/x.js: function render is declared in app.js too"]);
    expect(problems([app, { name: "app.d/x.js", src: "function f() {}\n" }, { name: "app.d/y.js", src: "function f() {}\n" }])).toEqual(["app.d/y.js: function f is declared in app.d/x.js too"]);
    expect(problems([{ name: "lib.d/x.js", src: '"use strict";\nconst shared = 1;\n' }, app, { name: "app.d/z.js", src: "const shared = 2;\n" }]))
      .toEqual(["lib.d/x.js: a top-level declaration (a lib.d fragment is one IIFE)", "app.d/z.js: Cannot declare a const variable twice: 'shared'. (with the scripts before it)"]);
    const iife = '(function (root) {\n  const api = root.PiaynLib;\n  function inner() {}\n})(globalThis);\n';
    expect(problems([{ name: "lib.d/x.js", src: `// x: a feature\n"use strict";\n${iife}` }])).toEqual([]);
    expect(problems([{ name: "lib.d/x.js", src: iife }])).toEqual(['lib.d/x.js: no "use strict" at the top (loadLib would run it sloppy)']);
    expect(problems([app, { name: "app.d/v.js", src: "var render;\n" }])).toEqual(["app.d/v.js: a top-level var"]);
    expect(problems([app, { name: "app.d/bad.js", src: "function (\n" }])[0]).toStartWith("app.d/bad.js: ");
    // a duplicate after a script that does not parse: still named, the broken one left out of the prefix
    expect(problems([app, { name: "app.d/bad.js", src: "function (\n" }, { name: "app.d/x.js", src: "let current;\n" }]).slice(1))
      .toEqual(["app.d/x.js: Cannot declare a let variable twice: 'current'. (with the scripts before it)"]);
  });

  test("load order (Stage 5.7a, D302): no top-level code of app.js or a fragment reads a let / const / class before its declaration ran, in the served order", () => {
    // a section moved from app.js into a fragment declares its names after app.js and the fragments named before it
    const units = (["app.js", ...fragmentFiles(PUBLIC, "app.js")]).map((f) => ({ name: f, src: readFileSync(join(PUBLIC, f), "utf8") }));
    expect(loadTimeReads(units).filter((l) => !LOAD_READS_OK.some((ok) => ok.test(l)))).toEqual([]);
  });

  test("moved sections (Stage 5.7b-, D302): each section of app.js moved into a fragment defines its functions there, and app.js no longer does", () => {
    const base = readFileSync(join(PUBLIC, "app.js"), "utf8");
    const defines = (src: string, fn: string) => new RegExp(`^(?:async )?function ${fn}\\(`, "m").test(src);
    for (const [f, fns] of MOVED) {
      const frag = readFileSync(join(PUBLIC, f), "utf8");
      for (const fn of fns) expect([f, fn, defines(frag, fn), defines(base, fn)]).toEqual([f, fn, true, false]);
    }
  });

  test("loadTimeReads(): direct reads and the calls made at load, followed; what only defines a function, a local of the same name and a read after the declaration are not reads", () => {
    const app = (src: string) => ({ name: "app.js", src });
    const frag = (src: string) => ({ name: "app.d/y.js", src });
    expect(loadTimeReads([app("syncY();\nfunction syncY() { return y + 1; }\n"), frag("const y = 2;\n")])).toEqual(["app.js: syncY() -> y (declared in app.d/y.js)"]);
    expect(loadTimeReads([app("const a = y;\n"), frag("let y = 2;\n")])).toEqual(["app.js: y (declared in app.d/y.js)"]);
    // transitively, through a const bound to a function, an immediately invoked one, a callback run at once, a class
    expect(loadTimeReads([app("const h = () => g();\nfunction g() { return [y]; }\nh();\n"), frag("const y = 2;\n")])).toEqual(["app.js: h() -> g() -> y (declared in app.d/y.js)"]);
    expect(loadTimeReads([app("(() => { y; })();\n"), frag("const y = 2;\n")])).toEqual(["app.js: y (declared in app.d/y.js)"]);
    expect(loadTimeReads([app("[1].forEach(() => y);\nconst m = new Promise(() => Y);\n"), frag("const y = 2;\nclass Y {}\n")])).toEqual(["app.js: y (declared in app.d/y.js)", "app.js: Y (declared in app.d/y.js)"]);
    expect(loadTimeReads([app("const o = { y };\n"), frag("const y = 2;\n")])).toEqual(["app.js: y (declared in app.d/y.js)"]);
    expect(loadTimeReads([app("const a = a + 1;\n")])).toEqual(["app.js: a (declared in app.js)"]);
    // not reads at load: a function defined, a callback for later, a local or a parameter named the same, a property
    expect(loadTimeReads([app([
      "function later() { return y; }", "const f = () => y;", "addEventListener(\"load\", () => y);", "setTimeout(later);",
      "function own(y) { const z = y; return z; }", "function local() { const y = 1; return y; }", "own(1); local();",
      "const p = { y: 1 }; p.y; queueMicrotask(async () => { y; });", "",
    ].join("\n")), frag("const y = 2;\nlater(); f();\n")])).toEqual([]);
    // the boot's order: a fragment reads what app.js declared, after it
    expect(loadTimeReads([app("const x = 1;\n"), frag("const y = x;\n")])).toEqual([]);
  });

  test("loadTimeReads() on the page: app.js's composer section cut into a fragment would be caught (its const text, read while the page's scripts before it load)", () => {
    const base = readFileSync(join(PUBLIC, "app.js"), "utf8");
    const from = base.indexOf("\n// ---- composer:"), to = base.indexOf("\n// ---- ", from + 1); // (to the next section's head)
    expect([from > 0, to > from]).toEqual([true, true]);
    const frags = fragmentFiles(PUBLIC, "app.js");
    const units = [{ name: "app.js", src: base.slice(0, from + 1) + base.slice(to + 1) },
      ...[...frags, "app.d/composer.js"].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
        .map((f) => ({ name: f, src: f === "app.d/composer.js" ? base.slice(from + 1, to + 1) : readFileSync(join(PUBLIC, f), "utf8") }))];
    const got = loadTimeReads(units).filter((l) => !LOAD_READS_OK.some((ok) => ok.test(l)));
    // (app.js or a fragment named before it: attachments.js's paste listener, for one)
    expect(got.filter((l) => /(?:: | -> )text \(declared in app\.d\/composer\.js\)$/.test(l)).length).toBeGreaterThan(0);
  });

  test("problems(): the parsing grows with the page, not with its square (Stage 5.1n: the public/ guard ran past 5 s under load)", () => {
    const units: Unit[] = Array.from({ length: 100 }, (_, i) => ({ name: `app.d/f${i}.js`, src: `function f${i}() { return ${"1 + ".repeat(200)}1; }\n` }));
    const total = units.reduce((n, u) => n + u.src.length, 0);
    let parsed = 0;
    const counting = (src: string) => { parsed += src.length; return new Function(src); };
    expect(problems(units, counting)).toEqual([]);
    expect(parsed / total).toBeLessThan(3); // each alone, then all together once (a prefix per unit: about 50 times)
    // a duplicate still costs the prefixes, and is named
    parsed = 0;
    expect(problems([...units, { name: "app.d/dup.js", src: "function g() {}\nlet f0;\n" }], counting)).toEqual(["app.d/dup.js: Cannot declare a let variable twice: 'f0'. (with the scripts before it)"]);
  });
});
