// related: whole-tree web/ public/
// Stage 8.1b (D414): the web build (src/web-build.ts) and how src/static.ts serves it. The checkout's own build, a
// fixture checkout (React, zustand, a lazy chunk, features, web/lib) for the chunks, the virtual module (no lib IIFE since 8.8o),
// the cache (reuse, one build under the lock, a stale lock, a failed build served by the last good one, pruning), the
// page's tags, the lints (no eval / new Function in the output; no HTML-parsing props or calls in web/; no inline script
// or style on the page) and the first screen's size budget.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { brotliCompressSync, constants as zc, gunzipSync } from "node:zlib";
import ts from "typescript";
import { loadStatic, SECURITY_HEADERS } from "../src/static.ts";
import { vendorPackages } from "../src/vendor.ts";
import { buildWeb, cssFiles, cssLoaders, extraEntry, specificity, featureEntries, iconsFile, iconsMin, iconsName, KEEP, webBundle, webHashKnob, webPlugin, webSourceHash, type WebBundle } from "../src/web-build.ts";
import { E2E_FEATURE, E2E_FEATURE_ENV } from "./helpers/e2e-suite.ts";
import { callsIn } from "./helpers/fn-ast.ts";
import { ROOT, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";
import { startServer, TEST_WEB_CACHE } from "./helpers/server.ts";

/**
 * The first screen's size budget, gzip (level 9) KB: every asset the page names (its scripts, stylesheet, the web
 * build's entry with its modulepreload chunks and, since Stage 8.8h, the icons' sprite it preloads) and the page itself (KB = 1024 bytes). Measured at Stage 8.1b: 507.4 KB
 * before the web build (app.js 241.5, lib.js 111.5, app.css 69.4, ko dictionary 64.7, page 17.3, i18n.js 2.6, theme.js
 * 0.3); the web build may add WEB_FIRST_KB (React with react-dom and zustand: 65.2 in this file's fixture). While the frontend moves to React the
 * total may not grow past this; the goal once it has moved (wave 8.8) is FIRST_SCREEN_GOAL_KB. Stage 8.3x (integrator):
 * after wave 8.2 the total was 534.9 KB and the web build's first JS 91.7 KB. The parts on the first screen (chips,
 * the sidebar, the transcript, the composer) move to React next, so the web build's first JS grows while app.js
 * shrinks by more: WEB_FIRST_KB is now the goal's JS (200), and FIRST_SCREEN_KB comes down to 560 so the total keeps
 * shrinking.
 *
 * 8.8 end, measured and the road left (Stage 8.8x, wave 8.8 Z9, on 8.8w3 f56b148, ko page): the first screen 334.2 KB
 * (8.7's end 474.6; +54.2 over the goal 280), the web build's first JS 264.5 KB (+64.5 over the goal 200), the first
 * stylesheet 34.0 (budget 40), the first dictionary part 30.6 (budget 40). Each budget is now ceil(measured) + 5: it may
 * not grow past where wave 8.8 left it. The road to the goals (Z1e's and Z1f's records): web/lib/core.ts (about 91 KB
 * raw in the main chunk: every feature's helpers; its pane-only helpers in core-*.ts as X-first.ts did for 17 modules: done in 8.9a),
 * react-dom (about 65 gzip, stays), the first screen's features (transcript about 24 raw, sidebar 19, composer 13,
 * model-chip 11, ctx 10, background 9), the eager stores of ssh, background and design (as 8.8w3 did MCP's and Running's).
 * Stage 8.9a (D437, wave 8.9 K9): core.ts by topic (names used together) into core-*.ts, what only panes use in
 * core-pane.ts / core-pane-providers.ts out of the first chunk: core's raw in the first JS 91.2 -> 83.8 KB (the first
 * screen uses most of it: the transcript's Markdown, highlighting and tool cards, the sidebar, the composer), the first
 * screen 334.2 -> 331.7,
 * the first JS 264.5 -> 262.2; both budgets ceil + 5 again. Stage 8.9i (D438, one React root; web/core/bridge.ts gone):
 * 331.4 (ceil + 5 = 337, the same).
 * Wave 9.1 (D442, design .wt/notes/design-9.1-size.md): what the first screen does not show is lazy, preloaded once
 * the first screen is drawn (9.1f: Settings > General, the session and project menus' bodies, the fork menu, the usage
 * sheet's requests), the conditional features' stores keep their state and load their requests later (9.1g: ssh,
 * background, design, session tags), the highlighting grammars come after the first draw (9.1h: plain text first,
 * painted in place). Measured on bf7de3a5: 318.0 (ceil + 5 = 323). The road left (the design's 3.2/3.3): file by file
 * about 300 / 235 at the end (peek, the sheets' frames); 280 needs a late stage for whole feature folders (D432 turned,
 * a D443 candidate), 200 needs another runtime than react-dom (64.7 KB of the first JS).
 */
export const FIRST_SCREEN_KB = 319; // (Stage 12.1e, W9: 316.5 -> 311.8 measured, lowered by as much; Stage 9.9a, D464: 323 once the top chips went into the lazy overview; was 325 for a while, user 2026-12-06 Q11)
/**
 * The web build's own first-screen JS (entry + its static chunks), gzip KB. 8.8 interim budget (wave-8.8 decision 1):
 * 320 since Stage 8.8o (D433), when lib.js (web/lib, the i18n runtime and the page, 133.1) moved into the entry
 * (177.9 -> 309.7) while the first screen went down (385.2 -> 384.1); wave 8.8's L2b (web/lib by named import, tree
 * shaken) brings it down. Stage 8.8x (wave 8.8's end): 264.5 measured, so ceil + 5; Stage 8.9a: 262.2, ceil + 5 again;
 * Stage 8.9i (D438): 261.9, ceil + 5 = 267; wave 9.1 (D442): 249.6, ceil + 5 = 255; Stage 12.1e (W9: the background,
 * teams, PiP, SSH and design parts not on the first screen lazy): 252.5 -> 248.8, lowered by as much (252); the goal 200
 * is WEB_FIRST_GOAL_KB (not reached: the road in FIRST_SCREEN_KB's note).
 */
export const WEB_FIRST_KB = 252;
/** (wave 8.8, React runtime: JS ≤ 200, CSS ≤ 40, dictionary ≤ 40, page) the first screen's goal, gzip KB. */
export const FIRST_SCREEN_GOAL_KB = 280;
/** (wave 8.8) the goal of the web build's own first JS, gzip KB: a goal, not asserted (the test prints how far). */
export const WEB_FIRST_GOAL_KB = 200;
/**
 * (Stage 8.8x, wave-8.8 decisions 3 and 10) the first stylesheet the page links and the first dictionary part it
 * carries, each at most this, gzip KB (8.8 end: 34.0 and 32.6 in ko). The dictionary is 40, not 32: err.* is in its
 * first part so an error right after boot reads in the page's language.
 */
export const FIRST_CSS_KB = 40;
export const FIRST_DICT_KB = 40;

const gz = (b: Uint8Array) => Bun.gzipSync(b, { level: 9 }).length;
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const write = (root: string, rel: string, s: string) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), s); };

/** A checkout with web/ only (node_modules linked to the real one's). */
function fixture(root: string): string {
  mkdirSync(root, { recursive: true });
  symlinkSync(join(ROOT, "node_modules"), join(root, "node_modules"));
  write(root, "web/main.tsx", `import "virtual:features";
import { createRoot } from "react-dom/client";
import { createStore } from "zustand/vanilla";
const store = createStore(() => ({ n: 1 }));
export function show(el: HTMLElement) { createRoot(el).render(<b>{store.getState().n}</b>); return import("./lazy.tsx"); }
`);
  write(root, "web/lazy.tsx", `import { useState } from "react";\nexport function Lazy() { const [n] = useState(0); return <i>{n}</i>; }\n`);
  for (const n of ["b", "a9", "A", "a10"]) write(root, `web/features/${n}/index.ts`, `console.log("feat-${n}");\n`);
  write(root, "web/features/.hidden/index.ts", `console.log("feat-hidden");\n`);
  mkdirSync(join(root, "web/features/empty"), { recursive: true });
  write(root, "web/lib/core.ts", `export const one = "fixture-lib-one";\nexport function two(): number { return 2; }\n`);
  write(root, "web/icons.svg", `<svg xmlns="http://www.w3.org/2000/svg"><symbol id="i-a" viewBox="0 0 24 24"><path d="M1 1h2"/></symbol></svg>\n`);
  return root;
}

describe("buildWeb", () => {
  const base = tmpHome("piayn-web-build-");
  const fx = fixture(join(base, "fx"));
  let b: WebBundle;
  test("the fixture: an ESM entry named by its hash, React in a chunk it preloads, the lazy chunk not preloaded; features in byte order", async () => {
    b = await buildWeb(fx);
    expect(b.hash).toBe(webSourceHash(fx));
    expect(b.hash).toMatch(/^[0-9a-f]{24}$/);
    expect(b.main).toMatch(/^main-[0-9a-z]+\.js$/);
    const names = b.files.map((f) => f.name);
    expect(names.every((n) => /^[\w-]+-[0-9a-z]+\.js$/.test(n))).toBe(true);
    expect(b.preload.length).toBe(1); // react, shared by the entry and the lazy chunk
    const files = new Map(b.files.map((f) => [f.name, text(f.body)]));
    expect(files.get(b.preload[0]!)).toContain("useState");
    expect(names.length).toBe(3); // entry, react's chunk, the lazy chunk
    const main = files.get(b.main)!;
    expect(featureEntries(fx).map((f) => f.split("/").at(-2))).toEqual(["A", "a10", "a9", "b"]);
    const at = ["A", "a10", "a9", "b"].map((n) => main.indexOf(`feat-${n}`));
    expect([at.every((i) => i >= 0), [...at].sort((x, y) => x - y)]).toEqual([true, at]);
    expect(main.includes("feat-hidden")).toBe(false);
    expect(b.css).toEqual({ features: {} }); // (no web/styles/, no <f>.css)
  });
  test("(Stage 8.8o, D433) no classic lib.js: web/lib is built only as what the entry imports (the fixture's entry does not)", () => {
    expect(["lib" in b, b.files.some((f) => /^lib\b/.test(f.name)), b.files.some((f) => text(f.body).includes("fixture-lib-one"))]).toEqual([false, false, false]);
  });
  test("(Stage 8.8h) web/icons.svg: the sprite without its comments (the license's kept) and the space between tags, named icons.<its sha256, 12 hex>.svg; no file: none", async () => {
    const body = new TextEncoder().encode(iconsMin(readFileSync(join(fx, "web/icons.svg"), "utf8")));
    expect([b.icons!.name, text(b.icons!.body)]).toEqual([iconsName(body), text(body)]);
    expect(iconsMin(`<svg>\n<!-- ISC License, Lucide -->\n  <symbol id="i-a"><path d="M1 1"/></symbol><!-- (Stage x) why -->\n  <!-- y -->\n</svg>\n`))
      .toBe(`<svg><!-- ISC License, Lucide --><symbol id="i-a"><path d="M1 1"/></symbol></svg>\n`);
    expect(b.icons!.name).toMatch(/^icons\.[0-9a-f]{12}\.svg$/);
    expect(iconsFile(join(base, "nothing"))).toBeUndefined();
  });
  // (Stage 10.6ap) the checkout's output is the run's own build (scripts/test-run.ts makes it into TEST_WEB_CACHE before
  // the tests; webBundle builds it with buildWeb when that cache is cold): a second production build here took 1.7-6.1 s
  // on macOS CI under the suite's load (run 48033203509: past its 5 s), the same bytes
  test("no eval or new Function in the output (React's production build with it; web/lib, the i18n runtime and the page in the entry since Stage 8.8o)", async () => {
    const w = await webBundle({ root: ROOT, cacheRoot: TEST_WEB_CACHE.PIAYN_WEB_CACHE });
    console.log(`web-build: the checkout's bundle from the ${w.from} in ${w.ms} ms`);
    expect([w.ok, w.from === "cache" || w.from === "build"]).toEqual([true, true]);
    const own = w.bundle!;
    for (const f of [...b.files, ...own.files]) expect([f.name, /\beval\s*\(|\bnew\s+Function\s*\(|\bFunction\s*\(\s*["'`]/.test(text(f.body))]).toEqual([f.name, false]);
    expect(own.main).toMatch(/^main-[0-9a-z]+\.js$/);
  });
  test("the source hash: same sources same hash; any file under web/ or src/shared/ changes it, dot files do not", () => {
    const h = webSourceHash(fx);
    write(fx, "web/.swp", "x");
    expect(webSourceHash(fx)).toBe(h);
    write(fx, "src/shared/a.ts", "export type A = 1;\n");
    const h2 = webSourceHash(fx);
    expect(h2).not.toBe(h);
    write(fx, "web/lazy.tsx", readFileSync(join(fx, "web/lazy.tsx"), "utf8") + "\n");
    expect(webSourceHash(fx)).not.toBe(h2);
  });
  test("licenses: the bundled packages (react, react-dom with scheduler, zustand) are in /vendor/NOTICES.txt's list", () => {
    const names = vendorPackages().map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(["react", "react-dom", "scheduler", "zustand"]));
  });
});

// (Stage 12.1e, TC#23) A fixture's webBundle here writes its compressed forms at brotli quality 5 (the test run's,
// scripts/test-run.ts): quality 11 took about 0.3 CPU-s per fixture bundle (React's chunk), most of this file's CPU and
// asserted only by "built once" (its first bundle keeps the default 11); a fixture's Bun.build takes about 0.03
describe("webBundle: the cache", () => {
  const base = tmpHome("piayn-web-cache-");
  const fx = fixture(join(base, "fx"));
  const cache = join(base, "cache");
  test("built once, then read from the cache with its gzip and br written next to each file; the `last` file names it", async () => {
    const lines: string[] = [];
    const r1 = await webBundle({ root: fx, cacheRoot: cache, log: (l) => lines.push(l) });
    expect([r1.ok, r1.from, lines.some((l) => l.startsWith(`web: built ${r1.bundle!.hash} in `))]).toEqual([true, "build", true]);
    await r1.compressed;
    const dir = join(cache, r1.bundle!.hash);
    for (const f of [...r1.bundle!.files, r1.bundle!.icons!]) {
      expect(new Uint8Array(gunzipSync(readFileSync(join(dir, `${f.name}.gz`))))).toEqual(f.body);
      expect(existsSync(join(dir, `${f.name}.br`))).toBe(true);
    }
    expect(readFileSync(join(cache, "last"), "utf8")).toBe(r1.bundle!.hash);
    // (Stage 11.8c) br at quality 11 when not given (the server's, src/server.ts); the test run's (brQuality 5) its own
    const main = r1.bundle!.files.find((f) => f.name === r1.bundle!.main)!;
    const br = (q: number) => new Uint8Array(brotliCompressSync(main.body, { params: { [zc.BROTLI_PARAM_QUALITY]: q } }));
    expect(new Uint8Array(readFileSync(join(dir, `${main.name}.br`)))).toEqual(br(11));
    const low = await webBundle({ root: fx, cacheRoot: join(base, "cache-q5"), brQuality: 5, build: async () => ({ ...r1.bundle!, files: r1.bundle!.files.map((f) => ({ name: f.name, body: f.body })), icons: undefined }) });
    await low.compressed;
    expect(new Uint8Array(readFileSync(join(base, "cache-q5", r1.bundle!.hash, `${main.name}.br`)))).toEqual(br(5));
    const r2 = await webBundle({ root: fx, brQuality: 5, cacheRoot: cache, build: () => { throw new Error("not built again"); } });
    expect([r2.ok, r2.from, r2.bundle!.main, r2.bundle!.preload, !!r2.bundle!.files[0]!.gz, !!r2.bundle!.files[0]!.br, r2.bundle!.icons!.name, !!r2.bundle!.icons!.gz]).toEqual([true, "cache", r1.bundle!.main, r1.bundle!.preload, true, true, r1.bundle!.icons!.name, true]);
    expect(readdirSync(cache).filter((n) => n.startsWith(".") || n.endsWith(".lock"))).toEqual([]);
    // (Stage 12.1k) a test run's servers (PIAYN_WEB_HASH): the hash given for this root names the folder, the sources are
    // not hashed again; given for another root, or with `extra`, it is not taken
    const named: string[] = [];
    const fake = "f".repeat(24), known = join(base, "cache-known");
    const build = async (_root: string, hash: string) => { named.push(hash); return { ...r1.bundle!, hash }; };
    await webBundle({ root: fx, brQuality: 5, cacheRoot: known, knownHash: webHashKnob(fx, fake), build });
    await webBundle({ root: fx, brQuality: 5, cacheRoot: known, knownHash: webHashKnob(join(base, "another"), fake), build: () => { throw new Error("no build"); } }).catch(() => {});
    await webBundle({ root: fx, brQuality: 5, cacheRoot: join(base, "cache-known2"), knownHash: webHashKnob(fx, fake), extra: join(base, "nothing"), build });
    expect(named).toEqual([fake]);
  });
  test("two at once: one builds under the lock, the other waits and reads its folder; a lock whose process is gone is taken over", async () => {
    write(fx, "web/features/c/index.ts", `console.log("feat-c");\n`);
    let builds = 0;
    const build = async (root: string, hash: string) => { builds++; await Bun.sleep(150); return buildWeb(root, hash); };
    const [a, b] = await Promise.all([webBundle({ root: fx, brQuality: 5, cacheRoot: cache, build }), webBundle({ root: fx, brQuality: 5, cacheRoot: cache, build })]);
    expect([builds, [a.from, b.from].sort(), a.bundle!.main === b.bundle!.main]).toEqual([1, ["build", "cache"], true]);
    write(fx, "web/features/d/index.ts", `console.log("feat-d");\n`);
    writeFileSync(join(cache, `${webSourceHash(fx)}.lock`), "999999999");
    const c = await webBundle({ root: fx, brQuality: 5, cacheRoot: cache });
    expect([c.from, existsSync(join(cache, `${c.bundle!.hash}.lock`))]).toEqual(["build", false]);
    // (RV2 #12) an empty lock made just now is held (its taker has not written its pid yet): waited for; one over 5 s
    // old is not
    write(fx, "web/features/lock1/index.ts", `console.log("lock1");\n`);
    const lock = join(cache, `${webSourceHash(fx)}.lock`);
    writeFileSync(lock, "");
    let startedAt = 0;
    const timed = async (root: string, hash: string) => { startedAt = Date.now(); return buildWeb(root, hash); };
    const waiting = webBundle({ root: fx, brQuality: 5, cacheRoot: cache, build: timed });
    await Bun.sleep(300);
    const freedAt = Date.now();
    unlinkSync(lock);
    expect([(await waiting).from, startedAt >= freedAt]).toEqual(["build", true]);
    write(fx, "web/features/lock2/index.ts", `console.log("lock2");\n`);
    const old = join(cache, `${webSourceHash(fx)}.lock`);
    writeFileSync(old, "");
    utimesSync(old, new Date(Date.now() - 10_000), new Date(Date.now() - 10_000));
    const t0 = Date.now();
    const g = await webBundle({ root: fx, brQuality: 5, cacheRoot: cache, build: async (root, hash) => { startedAt = Date.now(); return buildWeb(root, hash); } });
    expect([g.from, startedAt - t0 < 1000, existsSync(old)]).toEqual(["build", true, false]);
  });
  test("a failed build: logged, the last good bundle served (ok false, its error); with no good one, none", async () => {
    const good = (await webBundle({ root: fx, brQuality: 5, cacheRoot: cache })).bundle!;
    const was = readFileSync(join(fx, "web/lazy.tsx"), "utf8");
    write(fx, "web/lazy.tsx", "export const = ;\n");
    const lines: string[] = [];
    const r = await webBundle({ root: fx, brQuality: 5, cacheRoot: cache, log: (l) => lines.push(l) });
    expect([r.ok, r.from, r.bundle?.main, r.bundle?.hash, typeof r.error, r.error!.length > 0]).toEqual([false, "last", good.main, good.hash, "string", true]);
    const web = lines.filter((l) => l.startsWith("web: "));
    expect([web.length, web[0]!.startsWith("web: the build failed: "), web[1]]).toEqual([2, true, `web: serving the last good build (${good.hash})`]);
    const none = await webBundle({ root: fx, brQuality: 5, cacheRoot: join(base, "cache2") });
    expect([none.ok, none.from, none.bundle]).toEqual([false, "none", undefined]);
    write(fx, "web/lazy.tsx", was);
  });
  test("the newest KEEP folders stay; older ones and stale temporary folders go", async () => {
    const old = (h: number) => new Date(Date.now() - h * 3_600_000);
    for (let i = 0; i < 4; i++) { const d = join(cache, `${String(i).repeat(24)}`); mkdirSync(d, { recursive: true }); utimesSync(d, old(10 + i), old(10 + i)); }
    const tmp = join(cache, ".tmp-x"); mkdirSync(tmp); utimesSync(tmp, old(2), old(2));
    write(fx, "web/features/e/index.ts", `console.log("feat-e");\n`);
    const r = await webBundle({ root: fx, brQuality: 5, cacheRoot: cache });
    const dirs = readdirSync(cache).filter((n) => statSync(join(cache, n)).isDirectory());
    expect(dirs.length).toBe(KEEP);
    expect(dirs).toContain(r.bundle!.hash);
    expect(dirs.some((n) => n.startsWith("0000") || n.startsWith("3333") || n.startsWith("."))).toBe(false);
  });
  test("no web/main.tsx: no bundle, nothing to say", async () => {
    const r = await webBundle({ root: join(base, "nothing"), cacheRoot: cache });
    expect([r.ok, r.from, r.bundle]).toEqual([true, "none", undefined]);
  });
});

describe("an extra feature folder (Stage 8.8b, D431: PIAYN_WEB_EXTRA, the e2e's test feature)", () => {
  const base = tmpHome("piayn-web-extra-");
  const fx = fixture(join(base, "fx"));
  const extra = join(base, "extra");
  write(extra, "index.ts", `console.log("feat-extra");\n`);
  write(extra, "x.css", `:root{--x:"extra"}\n`);
  test("imported after every web/features folder, its stylesheet a file of the bundle; the source hash covers its path and files", async () => {
    const h = webSourceHash(fx);
    const he = webSourceHash(fx, extra);
    expect(he).not.toBe(h);
    const b = await buildWeb(fx, he, extra);
    const main = text(b.files.find((f) => f.name === b.main)!.body);
    const at = ["A", "a10", "a9", "b", "extra"].map((n) => main.indexOf(`feat-${n}`));
    expect([at.every((i) => i >= 0), [...at].sort((x, y) => x - y)]).toEqual([true, at]);
    expect(b.css).toEqual({ first: b.css.first, features: { extra: b.css.first! } });
    expect(text(b.files.find((f) => f.name === b.css.first)!.body)).toContain("--x");
    write(extra, "x.css", `:root{--x:"extra2"}\n`);
    expect(webSourceHash(fx, extra)).not.toBe(he);
    expect(webSourceHash(fx)).toBe(h);
  });
  test("refused: a relative path, a folder without index.ts; webBundle then serves none (not a bundle without it)", async () => {
    expect(() => extraEntry("tests/fixtures/web-feature")).toThrow("must be an absolute path");
    expect(() => extraEntry(join(base, "nothing"))).toThrow("has no index.ts");
    expect(extraEntry(E2E_FEATURE)).toBe(join(E2E_FEATURE, "index.ts"));
    const lines: string[] = [];
    const r = await webBundle({ root: fx, brQuality: 5, cacheRoot: join(base, "cache"), extra: join(base, "nothing"), log: (l) => lines.push(l) });
    expect([r.ok, r.from, r.bundle, lines.length]).toEqual([false, "none", undefined, 1]);
  });
  test("the checkout: the production bundle has nothing of the test feature; with it (the e2e's), its registrations and stylesheet", async () => {
    const has = (b: WebBundle) => b.files.some((f) => /e2e launcher entry|--e2e-fragment|e2eFragment/.test(text(f.body)));
    const prod = (await webBundle({ root: ROOT, cacheRoot: TEST_WEB_CACHE.PIAYN_WEB_CACHE })).bundle!;
    expect([has(prod), typeof prod.css.first]).toEqual([false, "string"]);
    // (Stage 10.6q) the bundle with the test feature is built here when its cache is cold: on macOS CI always (the e2e
    // files, which fill that cache, do not run there) — 1.3-5.5 s there under the suite's load (a build, not the cache)
    const w = await webBundle({ root: ROOT, cacheRoot: E2E_FEATURE_ENV.PIAYN_WEB_CACHE, extra: E2E_FEATURE });
    console.log(`web-build: the bundle with the test feature from the ${w.from} in ${w.ms} ms`);
    const e2e = w.bundle!;
    expect([has(e2e), e2e.css.first === prod.css.first, e2e.css.features["web-feature"] === e2e.css.first, e2e.hash === prod.hash]).toEqual([true, false, true, false]);
  }, 30_000);
});

describe("Stage 8.8l (D432): the stylesheet (web/styles/ and web/features/<f>/<f>.css)", () => {
  const base = tmpHome("piayn-web-css-");
  const fx = fixture(join(base, "fx"));
  for (const [n, body] of [["shell", ".z{color:red}\n"], ["tokens", ":root{--t:1}\n"], ["base", "*{box-sizing:border-box}\n"], ["parts", ".p{margin:0}\n"]]) write(fx, `web/styles/${n}.css`, body!);
  write(fx, "web/features/b/b.css", ".z{color:blue} /* b */\n.b{ -webkit-backdrop-filter:blur(2px); backdrop-filter:blur(2px) }\n");
  write(fx, "web/features/a10/a10.css", ".z{color:green}\n");
  write(fx, "web/features/empty/empty.css", ".e{color:gray}\n"); // (a folder without index.ts: its <f>.css is still the stylesheet's)
  write(fx, "web/features/a9/other.css", ".o{color:pink}\n"); // (not <f>.css: not a source; tests/ui-sources.test.ts refuses one in the checkout)
  test("cssFiles: tokens, base, shell, parts (Stage 9.8b), then each folder's <f>.css in byte order; one minified file, a rule later in the list after an earlier one, -webkit- kept; css.features names it per folder; the manifest keeps it", async () => {
    expect(cssFiles(fx).map((f) => [f.feature, f.file.slice(fx.length + 1)])).toEqual([["", "web/styles/tokens.css"], ["", "web/styles/base.css"], ["", "web/styles/shell.css"], ["", "web/styles/parts.css"], ["a10", "web/features/a10/a10.css"], ["b", "web/features/b/b.css"], ["empty", "web/features/empty/empty.css"]]);
    const r = await webBundle({ root: fx, brQuality: 5, cacheRoot: join(base, "cache") });
    const b = r.bundle!;
    expect(b.css.first).toMatch(/^styles-[0-9a-z]+\.css$/);
    expect(b.css.features).toEqual({ a10: b.css.first, b: b.css.first, empty: b.css.first });
    const css = text(b.files.find((f) => f.name === b.css.first)!.body);
    const at = ["--t:1", "box-sizing", "color:red", "color:green", "color:#00f", ".e{"].map((s) => css.indexOf(s));
    expect([at.every((i) => i >= 0), [...at].sort((x, y) => x - y)]).toEqual([true, at]);
    expect([css.includes("-webkit-backdrop-filter"), css.includes("/* b */"), css.includes(".o{"), css.trimEnd().includes("\n")]).toEqual([true, false, false, false]);
    const again = await webBundle({ root: fx, brQuality: 5, cacheRoot: join(base, "cache") }); // (read from the cache: manifest v2)
    expect([again.from, again.bundle!.css]).toEqual(["cache", b.css]);
    const serve = loadStatic(join(ROOT, "public"), { web: b });
    const page = await serve(new Request("http://x/"), "/")!.text();
    expect(page.slice(0, page.indexOf("</head>"))).toContain(`<link rel="stylesheet" href="/assets/web/${b.css.first}">`);
  });
  test("a web/ module that imports CSS fails the build (Bun would put a lazy chunk's CSS in the entry's: never imported)", async () => {
    const fy = fixture(join(base, "fy"));
    write(fy, "web/features/b/index.ts", `import "./b.css";\nconsole.log("feat-b");\n`);
    write(fy, "web/features/b/b.css", ".b{color:red}\n");
    await expect(buildWeb(fy)).rejects.toThrow("imports CSS");
  });
});

describe("Stage 8.8w (D432): a feature's lazy stylesheet", () => {
  const base = tmpHome("piayn-web-lazycss-");
  const fx = fixture(join(base, "fx"));
  write(fx, "web/styles/shell.css", ".s{color:red}\n");
  // x: its pane (lazy, loaded withCss) draws .x-pane and .x-row; its chip (the first chunk) .x-chip
  write(fx, "web/features/x/index.ts", `import { withCss } from "../../core/css.ts";\nexport const pane = () => withCss("x", import("./Pane.tsx"));\nconsole.log("x-chip");\n`);
  write(fx, "web/features/x/Pane.tsx", `export default function Pane() { return <div className="x-pane"><i className="x-row" /><b className="x-late" /></div>; }\n`);
  write(fx, "web/features/x/x.css", ".x-chip{color:blue}\n.x-pane{color:red;padding:1px}\n@media (max-width:600px){.x-pane .x-row{margin:0}}\n.x-late{color:pink}\n.x-pane .s{color:green}\n");
  // y, later in the cascade order and in the first file: a rule of the same subject and specificity as x's .x-late
  write(fx, "web/features/y/index.ts", `console.log("y");\n`);
  write(fx, "web/features/y/y.css", ".x-late{color:black}\n.y{color:gray}\n");
  write(fx, "web/core/css.ts", readFileSync(join(ROOT, "web/core/css.ts"), "utf8"));
  test("specificity: ids, classes / attributes / pseudo-classes, types / pseudo-elements; :not / :is their most specific argument, :where none", () => {
    expect([".a", ".a span", "#x .b:hover", ".a::before", ".a:not(.b, #c) > p", ":where(.a) b", "button[aria-checked=true]", "*"].map(specificity)).toEqual([1000, 1001, 1002000, 1001, 1001001, 1, 1001, 0]);
  });
  test("a feature whose code calls withCss(<f>) has its own file of the rules only its lazy chunks draw; the rest stays in the first file, in order; the first file names it; the manifest keeps it", async () => {
    expect([...cssLoaders(fx)]).toEqual(["x"]);
    const r = await webBundle({ root: fx, brQuality: 5, cacheRoot: join(base, "cache") });
    const b = r.bundle!;
    const own = b.css.features.x!;
    expect([own, b.css.features.y]).toEqual([expect.stringMatching(/^css-x-[0-9a-z]+\.css$/), b.css.first]);
    const first = text(b.files.find((f) => f.name === b.css.first)!.body), lazy = text(b.files.find((f) => f.name === own)!.body);
    // .x-chip: the first chunk names it; .x-late: y's later rule of the same subject would win over it in a later file
    expect([first.includes(".x-chip{"), first.includes(".x-late{color:pink"), first.includes(".x-pane"), first.includes(".x-row")]).toEqual([true, true, false, false]);
    expect([lazy.includes(".x-pane{"), lazy.includes(".x-row"), lazy.includes("@media"), lazy.includes(".x-pane .s{"), lazy.includes(".x-chip"), lazy.includes("x-late")]).toEqual([true, true, true, true, false, false]);
    expect(first).toContain(`--piayn-css-x:"1 ${own}"`); // (its place in cssFiles: shell, x, y)
    expect(first.indexOf(".x-late{color:pink")).toBeLessThan(first.indexOf(".x-late{color:#000"));
    const m = JSON.parse(readFileSync(join(base, "cache", b.hash, "manifest.json"), "utf8"));
    expect([m.files.includes(own), m.css.features.x]).toEqual([true, own]);
    const again = await webBundle({ root: fx, brQuality: 5, cacheRoot: join(base, "cache") });
    expect([again.from, again.bundle!.css]).toEqual(["cache", b.css]);
  });
  test("the checkout: the first stylesheet holds no lazy rule's class a pane or sheet body draws; each lazy file is in the manifest, named on :root, served under /assets/web/", async () => {
    const r = await webBundle({ root: ROOT, cacheRoot: TEST_WEB_CACHE.PIAYN_WEB_CACHE });
    const b = r.bundle!;
    const first = text(b.files.find((f) => f.name === b.css.first)!.body);
    const lazy = Object.entries(b.css.features).filter(([, n]) => n !== b.css.first);
    expect(lazy.length).toBeGreaterThan(15);
    for (const f of ["mcp", "ssh", "spend", "running", "webhooks"]) expect([f, b.css.features[f]]).toEqual([f, expect.stringMatching(new RegExp(`^css-${f}-[0-9a-z]+\\.css$`))]);
    const serve = loadStatic(join(ROOT, "public"), { web: b });
    for (const [f, n] of lazy) {
      expect([f, b.files.some((x) => x.name === n), first.includes(`--piayn-css-${f}:"`), first.includes(n)]).toEqual([f, true, true, true]);
      const body = text(b.files.find((x) => x.name === n)!.body);
      // the classes this file's rules name that no rule of the first file names: not in the first file at all
      const names = new Set([...body.replace(/\{[^{}]*\}/g, "{}").matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map((m) => m[1]!));
      const only = [...names].filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(first));
      expect([f, only.length > 0]).toEqual([f, true]);
      expect([f, (await serve(new Request(`http://x/assets/web/${n}`), `/assets/web/${n}`)!.text()).length > 0]).toEqual([f, true]);
    }
    // pane and sheet-body classes the first screen never draws
    // (Stage 10.0z) and the design canvas's and its System view's: each its own lazy chunk with its stylesheet (the
    // canvas's chunk holds the design feature's code only — the System view is not in it)
    for (const c of ["smc-add-btn", "sme-list", "dsn-top", "dsn-board", "dsn-cmp", "dss-badge", "dss-rs-list", "dss-sample"]) expect([c, new RegExp(`\\.${c}(?![\\w-])`).test(first)]).toEqual([c, false]);
    for (const f of ["design", "design-system"]) expect([f, b.css.features[f]]).toEqual([f, expect.stringMatching(new RegExp(`^css-${f}-[0-9a-z]+\\.css$`))]);
    const page = await serve(new Request("http://x/"), "/")!.text();
    expect([...page.matchAll(/rel="stylesheet"/g)].length).toBe(1); // (the page links the first one only)
  });
});

describe("src/static.ts with a web build", () => {
  const base = tmpHome("piayn-web-static-");
  const fx = fixture(join(base, "fx"));
  const req = (p: string, h: Record<string, string> = {}) => new Request(`http://x${p}`, { headers: h });
  test("the page names the entry as a module after the dictionary (app.js went in Stage 8.8m, lib.js in 8.8o), a modulepreload per static chunk; the files are immutable, their compressed forms the cache's", async () => {
    const r = await webBundle({ root: fx, brQuality: 5, cacheRoot: join(base, "cache") });
    await r.compressed;
    const b = r.bundle!;
    const serve = loadStatic(join(ROOT, "public"), { web: b });
    const page = await serve(req("/"), "/")!.text();
    expect([page.includes("/assets/lib."), page.includes("lib.js")]).toEqual([false, false]);
    const tail = page.slice(page.indexOf('<script src="/assets/i18n/ko.'));
    expect(tail.split("\n").slice(1, 3)).toEqual([`<link rel="modulepreload" href="/assets/web/${b.preload[0]}">`, `<script type="module" src="/assets/web/${b.main}"></script>`]);
    const m = serve(req(`/assets/web/${b.main}`, { "accept-encoding": "gzip" }), `/assets/web/${b.main}`)!;
    expect([m.status, m.headers.get("cache-control"), m.headers.get("content-type"), m.headers.get("content-encoding")]).toEqual([200, "public, max-age=31536000, immutable", "text/javascript; charset=utf-8", "gzip"]);
    expect(new Uint8Array(await m.arrayBuffer())).toEqual(b.files.find((f) => f.name === b.main)!.gz!);
    expect(serve(req("/assets/lib.js"), "/assets/lib.js")).toBeUndefined();
    expect(serve(req("/assets/web/nope.js"), "/assets/web/nope.js")).toBeUndefined();
  });
  test("(Stage 8.8h, D430) the icons' sprite: the bundle's, as /assets/icons.<hash>.svg (immutable SVG, its gzip the cache's), preloaded in the head as #icons and named by every <use href>; no inline sprite; without a build the checkout's web/icons.svg", async () => {
    const r = await webBundle({ root: fx, brQuality: 5, cacheRoot: join(base, "cache") });
    await r.compressed;
    const b = r.bundle!, url = `/assets/${b.icons!.name}`;
    const serve = loadStatic(join(ROOT, "public"), { web: b });
    const page = await serve(req("/"), "/")!.text();
    const head = page.slice(0, page.indexOf("</head>"));
    expect(head).toContain(`<link rel="preload" id="icons" href="${url}" as="image" type="image/svg+xml">`);
    expect([/<symbol\b/.test(page), /<svg class="sprite"/.test(page), /href="#i-/.test(page)]).toEqual([false, false, false]);
    const uses = [...page.matchAll(/<use href="([^"]*)"/g)].map((m) => m[1]!);
    expect(uses).toEqual([]); // (Stage 8.8t, D430: the frame is web/core/Shell.tsx's: its icons read #icons's href, tests/web-shell.test.tsx)
    const s = serve(req(url, { "accept-encoding": "gzip" }), url)!;
    expect([s.status, s.headers.get("cache-control"), s.headers.get("content-type"), s.headers.get("content-encoding"), s.headers.get("content-security-policy")]).toEqual([200, "public, max-age=31536000, immutable", "image/svg+xml", "gzip", SECURITY_HEADERS["content-security-policy"]]);
    expect(new Uint8Array(await s.arrayBuffer())).toEqual(b.icons!.gz!);
    const own = iconsFile(ROOT)!;
    const plain = loadStatic(join(ROOT, "public"));
    const ownUrl = `/assets/${own.name}`;
    expect((await plain(req("/"), "/")!.text()).includes(`id="icons" href="${ownUrl}"`)).toBe(true);
    expect(new Uint8Array(await plain(req(ownUrl), ownUrl)!.arrayBuffer())).toEqual(own.body);
  });
  test("without a build: the line is gone, no module script; a template without the line refuses a build", async () => {
    const page = await loadStatic(join(ROOT, "public"))(req("/"), "/")!.text();
    expect([page.includes("{{"), page.includes('type="module"'), page.includes("modulepreload")]).toEqual([false, false, false]);
    const pub = join(base, "pub");
    mkdirSync(pub);
    for (const f of readdirSync(join(ROOT, "public"))) symlinkSync(join(ROOT, "public", f), join(pub, f));
    const { unlinkSync } = await import("node:fs");
    unlinkSync(join(pub, "index.html"));
    writeFileSync(join(pub, "index.html"), readFileSync(join(ROOT, "public/index.html"), "utf8").replace("{{WEB_MODULES}}\n", ""));
    const b: WebBundle = { hash: "x", files: [{ name: "main-a.js", body: new Uint8Array() }], main: "main-a.js", preload: [], css: { features: {} } };
    expect(() => loadStatic(pub, { web: b })).toThrow("no {{WEB_MODULES}} line");
  }, TREE_LINT_MS);
});

/** The HTML-parsing and code-from-text uses in a web/ source (TypeScript's AST: comments and strings are not code). */
export function forbiddenIn(file: string, src: string): string[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const HTML = new Set(["dangerouslySetInnerHTML", "innerHTML", "outerHTML", "insertAdjacentHTML", "createContextualFragment", "srcdoc"]);
  const visit = (n: ts.Node) => {
    if ((ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) && HTML.has(n.text)) out.push(n.text);
    if (ts.isStringLiteral(n) && HTML.has(n.text) && n.parent && (ts.isElementAccessExpression(n.parent) || ts.isPropertyAssignment(n.parent))) out.push(n.text);
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "eval") out.push("eval");
    if ((ts.isNewExpression(n) || ts.isCallExpression(n)) && ts.isIdentifier(n.expression) && n.expression.text === "Function") out.push("Function");
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = (ts.isJsxElement(n) ? n.openingElement : n).tagName.getText(sf);
      if (tag === "script" || tag === "style") out.push(`<${tag}>`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("lints", () => {
  test("web/: no HTML parsing (dangerouslySetInnerHTML, innerHTML, ...), no eval / Function, no <script> / <style> elements", () => {
    expect(forbiddenIn("x.tsx", `const a = <div dangerouslySetInnerHTML={{ __html: s }} />; el.innerHTML = s; el["outerHTML"]; eval(s); new Function(s); const b = <style>{css}</style>;
      // innerHTML in a comment
      const ok = "innerHTML is a word";`)).toEqual(["dangerouslySetInnerHTML", "innerHTML", "outerHTML", "eval", "Function", "<style>"]);
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(n)) files.push(p); } };
    walk(join(ROOT, "web"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect([f, forbiddenIn(f, readFileSync(f, "utf8"))]).toEqual([f, []]);
  }, TREE_LINT_MS);
  test("the pages: every <script> loads a file (no inline script), no <style>, no style attribute", async () => {
    const r = await webBundle({ root: ROOT, cacheRoot: TEST_WEB_CACHE.PIAYN_WEB_CACHE });
    const serve = loadStatic(join(ROOT, "public"), { web: r.bundle });
    for (const lang of ["ko", "en", "ja", "zh-CN"]) {
      const page = await serve(new Request("http://x/", { headers: { cookie: `piayn-lang=${lang}` } }), "/")!.text();
      const scripts = [...page.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
      expect([lang, scripts.length > 0, scripts.every((s) => /\bsrc="\/assets\//.test(s)), [...page.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].every((m) => m[1] === "")]).toEqual([lang, true, true, true]);
      expect([lang, /<style\b/i.test(page), /\sstyle="/i.test(page)]).toEqual([lang, false, false]);
      if (r.bundle) expect(page).toContain(`<script type="module" src="/assets/web/${r.bundle.main}"></script>`);
    }
  });
});

describe("a server", () => {
  const home = tmpHome("piayn-web-srv-");
  test("serves the checkout's build (the test cache's), names it on the page; /api/me says webBuild ok", async () => {
    const s = await startServer({ home });
    try {
      const page = await (await fetch(`${s.base}/`)).text();
      const main = /<script type="module" src="(\/assets\/web\/main-[0-9a-z]+\.js)"><\/script>/.exec(page)?.[1];
      expect(typeof main).toBe("string");
      const r = await fetch(`${s.base}${main}`);
      expect([r.status, r.headers.get("cache-control")]).toEqual([200, "public, max-age=31536000, immutable"]);
      await r.arrayBuffer();
      const me = await (await fetch(`${s.base}/api/me`)).json();
      expect([me.webBuild, `/assets/web/${me.web}`]).toEqual([{ ok: true }, main]); // (Stage 11.9i, D593) web: the entry the page names
      // (Stage 8.8l) the stylesheet: the build's first one, in the head, immutable
      const css = /<link rel="stylesheet" href="(\/assets\/web\/styles-[0-9a-z]+\.css)">/.exec(page)?.[1];
      expect([typeof css, page.indexOf(css!) < page.indexOf("</head>"), [...page.matchAll(/rel="stylesheet"/g)].length]).toEqual(["string", true, 1]);
      const c = await fetch(`${s.base}${css}`);
      expect([c.status, c.headers.get("cache-control"), c.headers.get("content-type")]).toEqual([200, "public, max-age=31536000, immutable", "text/css; charset=utf-8"]);
      expect([(await c.text()).includes("--e2e-fragment")]).toEqual([false]); // (no test feature: PIAYN_WEB_EXTRA unset)
    } finally {
      await s.stop();
    }
  });
  test("(Stage 8.8b) PIAYN_WEB_EXTRA when it starts: the test feature's stylesheet named on the page, its code in the entry", async () => {
    const s = await startServer({ home: join(home, "extra"), env: E2E_FEATURE_ENV });
    try {
      const page = await (await fetch(`${s.base}/`)).text();
      const css = /<link rel="stylesheet" href="(\/assets\/web\/[\w-]+\.css)">/.exec(page)?.[1];
      expect(await (await fetch(`${s.base}${css}`)).text()).toContain("--e2e-fragment");
      const main = /<script type="module" src="(\/assets\/web\/main-[0-9a-z]+\.js)"><\/script>/.exec(page)![1]!;
      expect(await (await fetch(`${s.base}${main}`)).text()).toContain("e2e launcher entry");
    } finally {
      await s.stop();
    }
  });
});

describe("the first screen's size budget (gzip)", () => {
  const base = tmpHome("piayn-web-size-");
  test(`the page and what it names: at most ${FIRST_SCREEN_KB} KB; the web build's own first JS at most ${WEB_FIRST_KB} KB, React's fixture too`, async () => {
    const r = await webBundle({ root: ROOT, cacheRoot: TEST_WEB_CACHE.PIAYN_WEB_CACHE });
    expect(r.ok).toBe(true);
    const serve = loadStatic(join(ROOT, "public"), { web: r.bundle });
    const page = await serve(new Request("http://x/"), "/")!.text();
    let total = gz(new TextEncoder().encode(page));
    // (Stage 8.8h) each file once: the icons' sprite is named by its preload and by every <use href="…#i-x">
    for (const url of new Set([...page.matchAll(/(?:src|href)="(\/assets\/[^"#]+)/g)].map((m) => m[1]!))) total += gz(new Uint8Array(await serve(new Request(`http://x${url}`), url!)!.arrayBuffer()));
    const first = (b: WebBundle) => [b.main, ...b.preload].reduce((s, n) => s + gz(b.files.find((f) => f.name === n)!.body), 0);
    const fx = await buildWeb(fixture(join(base, "fx")));
    const kb = (n: number) => Math.round(n / 102.4) / 10;
    const js = r.bundle ? first(r.bundle) : 0;
    const off = (n: number, goal: number) => `${n > goal * 1024 ? "+" : ""}${kb(n - goal * 1024)} KB from the goal ${goal}`;
    console.log(`first screen ${kb(total)} KB gzip (budget ${FIRST_SCREEN_KB}, ${off(total, FIRST_SCREEN_GOAL_KB)}); web first JS ${kb(js)} KB (budget ${WEB_FIRST_KB}, ${off(js, WEB_FIRST_GOAL_KB)}), React fixture ${kb(first(fx))} KB`);
    expect(total).toBeLessThanOrEqual(FIRST_SCREEN_KB * 1024);
    expect(r.bundle ? first(r.bundle) : 0).toBeLessThanOrEqual(WEB_FIRST_KB * 1024);
    expect(first(fx)).toBeLessThanOrEqual(WEB_FIRST_KB * 1024);
  });
  test(`(Stage 8.8x) the first stylesheet at most ${FIRST_CSS_KB} KB, the page's first dictionary part at most ${FIRST_DICT_KB} KB, in every language`, async () => {
    const r = await webBundle({ root: ROOT, cacheRoot: TEST_WEB_CACHE.PIAYN_WEB_CACHE });
    expect(r.ok).toBe(true);
    const serve = loadStatic(join(ROOT, "public"), { web: r.bundle });
    const size = async (url: string) => gz(new Uint8Array(await serve(new Request(`http://x${url}`), url)!.arrayBuffer()));
    const kb = (n: number) => Math.round(n / 102.4) / 10;
    const seen: string[] = [];
    for (const lang of ["ko", "en", "ja", "zh-CN"]) {
      const page = await serve(new Request("http://x/", { headers: { cookie: `piayn-lang=${lang}` } }), "/")!.text();
      const css = [...page.matchAll(/<link rel="stylesheet" href="(\/assets\/[^"]+\.css)">/g)].map((m) => m[1]!);
      const dict = [...page.matchAll(/<script src="(\/assets\/web\/dict-[^"]+\.js)"/g)].map((m) => m[1]!);
      expect([lang, css.length, dict.length, dict[0]?.includes(`dict-${lang}-`)]).toEqual([lang, 1, 1, true]);
      const [c, d] = [await size(css[0]!), await size(dict[0]!)];
      seen.push(`${lang} css ${kb(c)} dict ${kb(d)}`);
      expect([lang, c <= FIRST_CSS_KB * 1024, d <= FIRST_DICT_KB * 1024]).toEqual([lang, true, true]);
    }
    console.log(`first stylesheet / dictionary part, KB gzip (budgets ${FIRST_CSS_KB} / ${FIRST_DICT_KB}): ${seen.join("; ")}`);
  });
  test("(Stage 10.3z) the switches' texts (ext.<id>.title / .desc: only Settings > Extensions, a lazy pane, draws them) are in the rest, not the first part", async () => {
    const r = await webBundle({ root: ROOT, cacheRoot: TEST_WEB_CACHE.PIAYN_WEB_CACHE });
    const text = (re: RegExp) => new TextDecoder().decode(r.bundle!.files.find((f) => re.test(f.name))!.body);
    const [first, rest] = [text(/^dict-ko-[0-9a-f]+\.js$/), text(/^dict-ko-rest-[0-9a-f]+\.js$/)];
    expect([first.includes('"ext.push.title"'), first.includes('"ext.lsp.desc"'), rest.includes('"ext.push.title"'), rest.includes('"ext.lsp.desc"')]).toEqual([false, false, true, true]);
  });
});

describe("Stage 8.8d (D435): a tab opened before a restart", () => {
  const base = tmpHome("piayn-web-older-");
  const fx = fixture(join(base, "fx"));
  const cache = join(base, "cache");
  const req = (p: string, h: Record<string, string> = {}) => new Request(`http://x${p}`, { headers: h });
  test("webBundle names the other kept bundles' files (not its own); static serves them under /assets/web/ (immutable, their gzip), a pruned one is a 404", async () => {
    write(fx, "web/styles/tokens.css", ":root{--old:1}\n");
    const a = await webBundle({ root: fx, brQuality: 5, cacheRoot: cache });
    await a.compressed;
    expect([...a.older!.keys()]).toEqual([]);
    write(fx, "web/lazy.tsx", readFileSync(join(fx, "web/lazy.tsx"), "utf8").replace("<i>", "<i className=\"z\">"));
    write(fx, "web/icons.svg", readFileSync(join(fx, "web/icons.svg"), "utf8").replace("M1 1h2", "M1 1h3"));
    write(fx, "web/styles/tokens.css", ":root{--new:1}\n");
    const b = await webBundle({ root: fx, brQuality: 5, cacheRoot: cache });
    const oldIcons = a.bundle!.icons!.name;
    expect([oldIcons === b.bundle!.icons!.name, b.older!.get(oldIcons)]).toEqual([false, join(cache, a.bundle!.hash)]);
    const old = a.bundle!.files.map((f) => f.name).filter((n) => !b.bundle!.files.some((f) => f.name === n));
    expect(old.length).toBeGreaterThan(0); // (the lazy chunk and the entry naming it, the stylesheet)
    expect(old).toContain(a.bundle!.css.first!); // (Stage 8.8l) the old tab's stylesheet too
    const oc = loadStatic(join(ROOT, "public"), { web: b.bundle, webOlder: b.older })(req(`/assets/web/${a.bundle!.css.first}`), `/assets/web/${a.bundle!.css.first}`)!;
    expect([oc.status, oc.headers.get("content-type"), (await oc.text()).includes("--old")]).toEqual([200, "text/css; charset=utf-8", true]);
    expect([...b.older!.keys()].sort()).toEqual([...old, oldIcons].sort());
    expect([...b.older!.values()].every((d) => d === join(cache, a.bundle!.hash))).toBe(true);
    const serve = loadStatic(join(ROOT, "public"), { web: b.bundle, webOlder: b.older });
    const name = old[0]!;
    const r = serve(req(`/assets/web/${name}`, { "accept-encoding": "gzip" }), `/assets/web/${name}`)!;
    expect([r.status, r.headers.get("cache-control"), r.headers.get("content-type"), r.headers.get("content-encoding")]).toEqual([200, "public, max-age=31536000, immutable", "text/javascript; charset=utf-8", "gzip"]);
    expect(new Uint8Array(gunzipSync(new Uint8Array(await r.arrayBuffer())))).toEqual(a.bundle!.files.find((f) => f.name === name)!.body);
    // (Stage 8.8h) the old page's icons' sprite too
    const oi = serve(req(`/assets/${oldIcons}`), `/assets/${oldIcons}`)!;
    expect([oi.status, oi.headers.get("cache-control"), oi.headers.get("content-type"), await oi.text()]).toEqual([200, "public, max-age=31536000, immutable", "image/svg+xml", text(a.bundle!.icons!.body)]);
    const page = await serve(req("/"), "/")!.text();
    expect([page.includes(name), page.includes(oldIcons), page.includes(b.bundle!.icons!.name)]).toEqual([false, false, true]); // (the page names the new bundle only)
    const { rmSync } = await import("node:fs");
    rmSync(join(cache, a.bundle!.hash), { recursive: true });
    const again = loadStatic(join(ROOT, "public"), { web: b.bundle, webOlder: b.older });
    expect([again(req(`/assets/web/${name}`), `/assets/web/${name}`), again(req("/assets/web/x-1.js"), "/assets/web/x-1.js"), again(req(`/assets/${oldIcons}`), `/assets/${oldIcons}`)]).toEqual([undefined, undefined, undefined]);
  });
});

/**
 * Registration calls (D432: an index.ts's, or a module it imports statically): a feature registers before boot, from the
 * first chunk. Not expose(): a name lent to the test window (wave 8.8 decision 6) may come with its pane's chunk
 * (webhooks/model.ts's, read once the tab is open).
 */
const REGISTERS = new Set(["entry", "hook", "sse", "overlay", "command", "onState", "onOpen", "onClose", "onForget", "part", "contribute", "settingsPane", "registerTranscriptView"]);
/** The registration calls in a web/ source (TypeScript's AST): `name(` with an imported name of REGISTERS. */
export function registersIn(file: string, src: string): string[] {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  // (an imported name only: a local `onOpen` prop is not the hub's)
  const imported = new Set<string>();
  for (const st of sf.statements) if (ts.isImportDeclaration(st)) { const b = st.importClause?.namedBindings; if (b && ts.isNamedImports(b)) for (const e of b.elements) imported.add(e.name.text); }
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const e = n.expression;
      if (ts.isIdentifier(e) && REGISTERS.has(e.text) && imported.has(e.text)) out.push(e.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

describe("Stage 8.8d (D432): lazy chunks", () => {
  test("every web/features module that registers (entry, hook, sse, overlay, command, ...) is in the first chunk (the entry or a chunk it preloads); the tab's and the dialog's own code is not", async () => {
    expect(registersIn("x.ts", `import { entry, hook } from "./e.ts";\nhook("a", 1, f); entry("m", 2, f); onOpen(); const sse = 1; x.command("y"); // sse("z")`)).toEqual(["hook", "entry"]);
    const built: any = await Bun.build({ entrypoints: [join(ROOT, "web", "main.tsx")], splitting: true, format: "esm", target: "browser", minify: true, define: { "process.env.NODE_ENV": '"production"' }, plugins: [webPlugin(ROOT)], metafile: true } as any);
    expect(built.success).toBe(true);
    const outputs = built.metafile.outputs as Record<string, { entryPoint?: string; imports: { path: string; kind: string }[]; inputs: Record<string, unknown> }>;
    const entry = Object.keys(outputs).find((o) => outputs[o]!.entryPoint?.endsWith("main.tsx"))!;
    const first = new Set<string>();
    const visit = (o: string) => { if (first.has(o) || !outputs[o]) return; first.add(o); for (const i of outputs[o]!.imports) if (i.kind !== "dynamic-import") visit(i.path); };
    visit(entry);
    const eager = new Set<string>();
    for (const o of first) for (const i of Object.keys(outputs[o]!.inputs)) eager.add(join(ROOT, i).replace(`${ROOT}/${ROOT}`, ROOT));
    const inFirst = (f: string) => eager.has(f) || [...eager].some((e) => e.endsWith(`/${f.slice(ROOT.length + 1)}`));
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(n)) files.push(p); } };
    walk(join(ROOT, "web", "features"));
    const registering = files.filter((f) => registersIn(f, readFileSync(f, "utf8")).length);
    expect(registering.length).toBeGreaterThan(40);
    for (const f of registering) expect([f, inFirst(f)]).toEqual([f, true]);
    // (Stage 8.8w3) stores whose requests and list merges are lazy (their state.ts / model.ts stays first)
    for (const f of ["web/features/ssh/edits.ts", "web/features/ssh/AskDialog.tsx", "web/features/ssh/SshPane.tsx", "web/features/mcp/store.ts", "web/features/running/requests.ts"]) expect([f, inFirst(join(ROOT, f))]).toEqual([f, false]);
    // (Stage 9.1f, D442) UI not on the first screen: Settings > General's pane (and its About card), the menus' inside
    // (the session and head menus' boxes, the project chooser), the fork menu, the Usage sheet's requests. Their frames
    // (ids, hidden) stay first; an opening shows once the chunk is here (web/core/after-boot.ts fetches it at idle)
    for (const f of ["web/features/general/GeneralPane.tsx", "web/features/about/AboutCard.tsx", "web/features/menus/Menus.tsx", "web/features/menus/ProjectMenu.tsx", "web/features/fork/ForkMenu.tsx", "web/features/spend/usage.ts"]) expect([f, inFirst(join(ROOT, f))]).toEqual([f, false]);
    // (Stage 10.9c) the first JS's headroom: find's search and moves (find/late.ts keeps Ctrl+F, findShows, findNode),
    // the context dialog and its flows (ctx/late.ts keeps watchCompaction and the caps) and the overview's breakdown, a
    // delete's worktree lines with the cleanup plan, the spend tab's and the Usage dialog's views (lib/spend.ts), PiP's
    // rows (lib/pip-rows.ts) and the session preview's lib (lib/peek.ts) leave the first chunk; their first-chunk side
    // fetches them at the first idle after boot (web/core/after-boot.ts) or when first used
    for (const f of ["web/features/find/logic.ts", "web/features/ctx/dialog.ts", "web/features/ctx/flows.ts", "web/features/ctx/panel.ts", "web/features/cleanup/lines.ts", "web/features/cleanup/plan.ts", "web/lib/pip-rows.ts", "web/lib/peek.ts"]) expect([f, existsSync(join(ROOT, f)), inFirst(join(ROOT, f))]).toEqual([f, true, false]);
    for (const f of ["web/features/find/late.ts", "web/features/ctx/late.ts"]) expect([f, inFirst(join(ROOT, f))]).toEqual([f, true]);
    // (Stage 12.1e, W9) the parts of the conditional features (their index.ts registers them as lazy parts): background's
    // panel frame, log row and row mark; a team message's row, the paused card and Continue; PiP's button, panel place and
    // quotes' buttons; SSH's picker group and projects line; the design pill
    for (const f of ["web/features/background/BgParts.tsx", "web/features/teams/Team.tsx", "web/features/pip/Host.tsx", "web/features/pip/QuoteParts.tsx", "web/features/ssh/Outside.tsx", "web/features/design/Pill.tsx"]) expect([f, existsSync(join(ROOT, f)), inFirst(join(ROOT, f))]).toEqual([f, true, false]);
    // (Stage 11.4i) the e2e's window.__piayn (its getters, window.PiaynLib) is its own chunk, put on by boot once it is
    // here; the registry the features call (expose) stays first
    expect([existsSync(join(ROOT, "web/core/test-window-late.ts")), inFirst(join(ROOT, "web/core/test-window-late.ts")), inFirst(join(ROOT, "web/core/test-window.ts"))]).toEqual([true, false, true]);
    // (Stage 8.8w2) a web/lib module X.ts with an X-first.ts (what the first screen takes of it: registrations, the eager
    // stores' names) stays out of the first chunk: a chunk takes a module whole, so one name imported from X.ts by a
    // first-screen module would bring all of X.ts back (import that name from X-first.ts, or move it there)
    const lib = readdirSync(join(ROOT, "web", "lib")).filter((n) => n.endsWith("-first.ts")).map((n) => n.slice(0, -"-first.ts".length));
    expect(lib.length).toBeGreaterThan(15);
    for (const m of lib) expect([m, inFirst(join(ROOT, "web/lib", `${m}-first.ts`)), inFirst(join(ROOT, "web/lib", `${m}.ts`))]).toEqual([m, true, false]);
    // (Stage 9.1g, D442) the conditional features' stores keep their state first; their requests (and the list merges that
    // only mean something once a list was read) are these lazy modules, which plug their handlers in as they load
    for (const f of ["web/features/ssh/list.ts", "web/features/background/requests.ts", "web/features/design/actions.ts", "web/features/design-system/actions.ts", "web/features/session-tags/edit.ts"]) expect([f, existsSync(join(ROOT, f)), inFirst(join(ROOT, f))]).toEqual([f, true, false]);
    // ... and the eager stores make no request themselves (TypeScript's AST: no call of api or api.*)
    for (const f of ["web/features/ssh/model.ts", "web/features/background/store.ts", "web/features/design/store.ts", "web/features/design-system/store.ts", "web/features/session-tags/store.ts"]) {
      const sf = ts.createSourceFile(f, readFileSync(join(ROOT, f), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      expect([f, inFirst(join(ROOT, f)), callsIn(sf).filter((c) => c === "api" || c.startsWith("api."))]).toEqual([f, true, []]);
    }
    // (Stage 8.9a, D437) web/lib/core.ts's helpers by topic: core-pane*.ts (what only panes and lazy chunks use) stays
    // out of the first chunk; a first-screen module that needs one of their names moves it to the topic's core-*.ts
    const panes = readdirSync(join(ROOT, "web", "lib")).filter((n) => /^core-pane(-[\w-]+)?\.ts$/.test(n));
    expect(panes.length).toBeGreaterThan(1);
    for (const n of panes) expect([n, inFirst(join(ROOT, "web/lib", n))]).toEqual([n, false]);
    // (Stage 9.1h, D442) the highlighting grammars (core-highlight-langs.ts: the language tables and the lexer) are
    // out of the first chunk: the page draws code plain and paints it when they come (web/core/highlight.ts). What the
    // build put in the first chunk holds none of a grammar's keywords; a later chunk does
    const texts = await Promise.all(built.outputs.map(async (a: any) => [a.path.slice(a.path.lastIndexOf("/") + 1), await a.text()] as [string, string]));
    const firstNames = new Set([...first].map((o) => o.slice(o.lastIndexOf("/") + 1)));
    const grammar = "precedencegroup"; // (swift's keywords, core-highlight-langs.ts)
    expect(texts.filter(([n]) => firstNames.has(n)).length).toBe(first.size);
    expect(texts.filter(([n, s]) => firstNames.has(n) && s.includes(grammar)).map(([n]) => n)).toEqual([]);
    expect(texts.some(([n, s]) => !firstNames.has(n) && s.includes(grammar))).toBe(true);
    expect([inFirst(join(ROOT, "web/lib/core-highlight.ts")), inFirst(join(ROOT, "web/lib/core-highlight-langs.ts"))]).toEqual([true, false]);
    expect(inFirst(join(ROOT, "web/lib/core-ui.ts"))).toBe(true);
  }, TREE_LINT_MS);
});
