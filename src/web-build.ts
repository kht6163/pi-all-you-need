// The React frontend's build (Stage 8.1b, D414): the server bundles web/ in-process with Bun.build when it starts, and
// serves what it built until it ends (pinned, like the SSH helper bundle, D172: a project at the piayn checkout that
// edits web/ changes nothing on screen before a restart). Nothing built is committed.
//   (1) web/main.tsx: ESM for the browser, split into chunks, minified, files named <name>-<hash>.js, NODE_ENV
//       "production". The page loads it as a module (src/static.ts, index.html's {{WEB_MODULES}} line), with a
//       modulepreload for each chunk it imports statically. (Stage 8.8o, D433) It holds web/lib, the i18n runtime and
//       the page modules too (web/core/boot.ts): the classic IIFE lib.js, a second build of web/lib with
//       web/core/i18n-page.ts and early.ts, is gone.
//   (3) (Stage 8.8h, D430) web/icons.svg, the icons' sprite: without its comments (the license's kept) and the white
//       space between tags, named icons.<hash>.svg; src/static.ts serves it as
//       /assets/icons.<hash>.svg and names it on the page (its preload, the markup's <use href>).
//   The virtual module "virtual:features" imports every web/features/<name>/index.ts, names in byte order: a new
//   feature adds its folder and edits no list.
//   (3) (Stage 8.8l, D432) the stylesheet: cssFiles (web/styles/tokens.css, base.css, shell.css, then every
//       web/features/<f>/<f>.css, folders in byte order: the cascade order, which was public/app.css then css.d/*.css)
//       as minified files: the first one styles-<hash>.css, given whole as text. Never imported from JS: Bun
//       1.4.3 puts a lazy chunk's imported CSS into the entry's CSS too. The page links `css.first` in its head
//       (src/static.ts {{WEB_CSS}}); `css.features` names the file that holds each feature's lazy rules (`first`
//       when it has none).
//   (Stage 8.8w, D432) a feature whose code calls loadCss("<f>") / withCss("<f>", …) (cssLoaders) gets a file of its
//       own, css-<f>-<hash>.css, of its rules only its lazy chunks draw (cssSplit; the rest stays in the first file, in
//       order); the first file names them on :root (cssVars), web/core/css.ts links one before its chunk draws.
//   (4) (Stage 8.8n, D432) the UI's dictionaries (public/i18n/<locale>.js, which stay the source: the tests read them)
//       in two parts per language, dict-<l>-<hash>.js (the first part) and dict-<l>-rest-<hash>.js (the rest), classic
//       scripts that add to globalThis.PiaynLocales[<l>] (dictParts). The first part holds the keys of the first
//       screen's code (firstScreenKeys over the inputs of (1)'s entry with the chunks it imports statically
//       (web/lib's declarations that code reaches: libReach) and index.html): every string literal that is a key, every key a template literal of
//       that code makes (`x.${y}` -> x.<a name>, `x.${y}.z` -> x.<a name>.z), and DICT_FIRST (err.*: a request's error
//       right after boot, wave 8.8 decision 3; think.hint.*; lang.name). The page names its language's first part
//       (D309); the runtime fetches the rest when the page is idle, a lazy chunk waits for it (web/core/i18n.ts).
//   (Stage 8.8b, D431) `extra` (the server's PIAYN_WEB_EXTRA, read once when it starts; tests only: the e2e's fixture
//   feature tests/fixtures/web-feature) is one more feature folder, imported last; production builds have none.
// The cache: <cache root>/<source hash>/ holds the built files, their .gz (9) and .br (11) and manifest.json; the cache
// root is PIAYN_WEB_CACHE when set (the test runs: scripts/test-run.ts builds once, tests/helpers/server.ts serverEnv
// names the folder), else $PIAYN_HOME/data/cache/web. The source hash covers web/**, src/shared/**, this file, bun.lock
// and Bun's version: a restart with the same sources reads the folder (ms) and its compressed forms are already made
// (no first-request wait after a restart). A folder is made once, under a lock file (a server that finds another
// process making it waits for it), in a temporary folder renamed into place; the newest KEEP folders are kept.
// (Stage 12.1k) A test run's servers take the hash scripts/test-run.ts computed for its build (`knownHash`, the stub
// server's PIAYN_WEB_HASH, webHashKnob): every test server read all those sources again to name the folder it built.
// Only for the root it was computed for and without `extra`; a server of another checkout (a copied root) hashes its own.
// A failed build is logged; the last good bundle of the cache (its `last` file) is served then, or none (the page
// without its modules: the plain scripts still run). /api/me says which (`webBuild`).
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { brotliCompress, constants as zc, gzip } from "node:zlib";
import type { BunPlugin } from "bun";
import { errLine } from "./mask.ts";
import { I18N_LOCALES } from "./page-basics.ts";

/** One built file: its name (hashed already: "main-h3zrq4e0.js"), its bytes and compressed forms. */
export type WebFile = { name: string; body: Uint8Array; gz?: Uint8Array; br?: Uint8Array };
/** A bundle: the files, the entry, the chunks it imports statically (modulepreload), its stylesheets, the sprite, the dictionaries' parts. */
export type WebBundle = { hash: string; files: WebFile[]; main: string; preload: string[]; css: WebCss; icons?: WebFile; dict?: WebDict };
/** (Stage 8.8n) Each language's dictionary parts: file names of the bundle's `files`. */
export type WebDict = Record<string, { first: string; rest: string }>;
/** (Stage 8.8l) The bundle's stylesheets: the page's first one (none without CSS sources) and, per feature folder with a <f>.css, the file holding its rules. */
export type WebCss = { first?: string; features: Record<string, string> };
/** What the server serves: the bundle (absent when none could be built or read), whether this source built, why not. */
export type WebBuild = { ok: boolean; error?: string; bundle?: WebBundle; from: "cache" | "build" | "last" | "none"; ms: number; compressed: Promise<void>; older?: Map<string, string> };

/** Changes when this file's output changes in a way the hash of its own bytes would not show (it is hashed too). */
const BUILD_MARK = "web3";
/** Cache folders kept (the newest by use). */
export const KEEP = 3;
/** How long a server waits for another process making the same folder, ms. */
const LOCK_WAIT_MS = 120_000;

/** Every file under `dir` (relative to `root`), dot files and node_modules left out, sorted by bytes. */
function filesUnder(root: string, dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    let names: string[];
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      if (n.startsWith(".") || n === "node_modules") continue;
      const p = join(d, n);
      const st = statSync(p, { throwIfNoEntry: false });
      if (st?.isDirectory()) walk(p);
      else if (st?.isFile()) out.push(relative(root, p));
    }
  };
  walk(join(root, dir));
  return out.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}

/**
 * (Stage 8.8b, D431) An extra feature folder's entry: `dir` must be an absolute path holding an index.ts. Throws
 * otherwise (a server given a wrong PIAYN_WEB_EXTRA serves no bundle rather than one without the folder).
 */
export function extraEntry(dir: string): string {
  if (!isAbsolute(dir)) throw new Error(`PIAYN_WEB_EXTRA must be an absolute path: ${dir}`);
  const f = join(dir, "index.ts");
  if (!existsSync(f)) throw new Error(`PIAYN_WEB_EXTRA has no index.ts: ${dir}`);
  return f;
}

/**
 * The source hash (24 hex) of checkout `root`'s web build: web/**, src/shared/**, this file, bun.lock, Bun's version;
 * with `extra`, its folder's path and files too.
 */
export function webSourceHash(root: string, extra?: string): string {
  const h = createHash("sha256").update(`${BUILD_MARK}\0${Bun.version}\0`);
  if (extra) {
    extraEntry(extra);
    h.update(`extra\0${extra}\0`);
    for (const f of filesUnder(extra, ".")) { const b = readFileSync(join(extra, f)); h.update(`${f}\0${b.length}\0`).update(b); }
  }
  h.update(readFileSync(import.meta.path)).update("\0");
  for (const f of ["bun.lock"]) if (existsSync(join(root, f))) h.update(f).update("\0").update(readFileSync(join(root, f))).update("\0");
  // (Stage 8.8n) (4)'s sources: the dictionaries and the page's classic scripts and markup it scans for keys
  const page = PAGE_SOURCES.filter((f) => existsSync(join(root, f)));
  for (const f of [...filesUnder(root, "web"), ...filesUnder(root, join("src", "shared")), ...filesUnder(root, join("public", "i18n")), ...page]) {
    const b = readFileSync(join(root, f));
    h.update(`${f}\0${b.length}\0`).update(b);
  }
  return h.digest("hex").slice(0, 24);
}

/** The web/features/<name>/index.ts files of `root`, names in byte order (the "virtual:features" module's imports). */
export function featureEntries(root: string): string[] {
  const dir = join(root, "web", "features");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => !n.startsWith(".") && existsSync(join(dir, n, "index.ts")))
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map((n) => join(dir, n, "index.ts"));
}

/**
 * web/styles/ in cascade order (Stage 8.8l): the tokens (the three theme blocks), the reset, the app's frame (Stage 9.8b,
 * D457: only the frame — the rest of what it held went to parts.css and the features' own files), the shared parts, the
 * frame's glass (Stage 9.8d, D459: its tokens and its opaque fallbacks).
 */
export const STYLE_FILES = ["tokens.css", "base.css", "shell.css", "parts.css", "glass.css"] as const;

/**
 * (Stage 8.8l, D432) The stylesheet's sources in cascade order: web/styles/STYLE_FILES (feature ""), then each
 * web/features/<f>/<f>.css (folders in byte order, with or without an index.ts), then `extra`'s *.css (feature: its
 * folder's name; names in byte order). A rule later in this list wins over an earlier one of equal specificity.
 */
export function cssFiles(root: string, extra?: string): { feature: string; file: string }[] {
  const out: { feature: string; file: string }[] = [];
  for (const n of STYLE_FILES) { const f = join(root, "web", "styles", n); if (existsSync(f)) out.push({ feature: "", file: f }); }
  const dir = join(root, "web", "features");
  const names = existsSync(dir) ? readdirSync(dir).filter((n) => !n.startsWith(".")).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))) : [];
  for (const n of names) { const f = join(dir, n, `${n}.css`); if (existsSync(f)) out.push({ feature: n, file: f }); }
  if (extra) for (const f of filesUnder(extra, ".")) if (f.endsWith(".css") && !f.includes("/")) out.push({ feature: extra.split("/").filter(Boolean).at(-1)!, file: join(extra, f) });
  return out;
}

/**
 * (Stage 8.8w, D432) The features whose code loads its own stylesheet: a call `loadCss("<f>")` or `withCss("<f>", …)`
 * (web/core/css.ts) in a source under web/features/<f>/ (the name is its own folder's). Their lazy rules (cssSplit) are
 * a file of their own, linked by that call before what it loads shows; no list to edit.
 */
export function cssLoaders(root: string): Set<string> {
  const out = new Set<string>();
  for (const f of filesUnder(root, join("web", "features"))) {
    if (!/\.tsx?$/.test(f)) continue;
    const own = f.split("/")[2]!;
    for (const m of readFileSync(join(root, f), "utf8").matchAll(/\b(?:loadCss|withCss)\(\s*"([\w-]+)"/g)) if (m[1] === own) out.add(own);
  }
  return out;
}

/** A stylesheet's parts (comments left out): a rule (`wrap`: its @media / @supports, or ""), or another at-rule whole. */
export type CssPart = { wrap: string; sel: string; body: string } | { text: string };
/** `src`'s parts in order (one level of @media / @supports; no nesting in web/'s CSS). */
export function cssParts(src: string): CssPart[] {
  const s = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: CssPart[] = [];
  const close = (from: number) => {
    let d = 1, j = from, q = "";
    for (; j < s.length && d; j++) {
      const c = s[j];
      if (q) { if (c === "\\") j++; else if (c === q) q = ""; } else if (c === '"' || c === "'") q = c; else if (c === "{") d++; else if (c === "}") d--;
    }
    return j;
  };
  const rules = (from: number, to: number, wrap: string) => {
    let i = from;
    while (i < to) {
      const open = s.indexOf("{", i);
      if (open < 0 || open >= to) break;
      const pre = s.slice(i, open).trim();
      const end = close(open + 1);
      if (pre.startsWith("@")) {
        if (!wrap && /^@(?:media|supports)\b/.test(pre)) rules(open + 1, end - 1, pre);
        else out.push({ text: wrap ? `${wrap}{${s.slice(i, end).trim()}}` : s.slice(i, end).trim() });
      } else out.push({ wrap, sel: pre, body: s.slice(open + 1, end - 1).trim() });
      i = end;
    }
  };
  rules(0, s.length, "");
  return out;
}
const partText = (p: CssPart) => "text" in p ? `${p.text}\n` : p.wrap ? `${p.wrap}{${p.sel}{${p.body}}}\n` : `${p.sel}{${p.body}}\n`;

/** `s` split at top-level `sep` (not inside brackets or parentheses). */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let d = 0, at = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(" || c === "[") d++; else if (c === ")" || c === "]") d--; else if (c === sep && !d) { out.push(s.slice(at, i)); at = i + 1; }
  }
  out.push(s.slice(at));
  return out.map((x) => x.trim()).filter(Boolean);
}
const unwrapped = (sel: string) => { let s = sel.replace(/\[[^\]]*\]/g, ""); for (let n = 0; n < 9 && /\([^()]*\)/.test(s); n++) s = s.replace(/\([^()]*\)/g, ""); return s; };
/** The class and id names a selector names (".a", "#b"), its :not() / :is() arguments too. */
const selNames = (sel: string) => [...sel.replace(/\[[^\]]*\]/g, "").matchAll(/[.#](-?[A-Za-z_][\w-]*)/g)].map((m) => m[0]);
/** A selector's subject (its last compound): names and type. */
function subject(sel: string): { names: string[]; tag: string; spec: number } {
  const last = unwrapped(sel).trim().split(/\s*[>+~]\s*|\s+/).at(-1) ?? "";
  const base = last.replace(/::?[\w-]+/g, "");
  return { names: [...base.matchAll(/[.#](-?[A-Za-z_][\w-]*)/g)].map((m) => m[0]), tag: /^(?:[A-Za-z][\w-]*|\*)/.exec(base)?.[0] ?? "", spec: specificity(sel) };
}
/** A selector's specificity as one number (ids, then classes / attributes / pseudo-classes, then types / pseudo-elements). */
export function specificity(sel: string): number {
  let s = sel.replace(/\[[^\]]*\]/g, "[]"), a = 0, b = 0, c = 0;
  // :not() / :is() / :has(): their most specific argument; :where(): none
  for (let n = 0; n < 20; n++) {
    const m = /:(not|is|has|matches|where)\(/.exec(s);
    if (!m) break;
    let d = 1, j = m.index + m[0].length;
    for (; j < s.length && d; j++) { if (s[j] === "(") d++; else if (s[j] === ")") d--; }
    const inner = s.slice(m.index + m[0].length, j - 1);
    const best = m[1] === "where" ? 0 : Math.max(0, ...splitTop(inner, ",").map(specificity));
    a += Math.floor(best / 1e6); b += Math.floor(best / 1e3) % 1e3; c += best % 1e3;
    s = s.slice(0, m.index) + s.slice(j);
  }
  s = s.replace(/\([^()]*\)/g, "");
  a += (s.match(/#-?[A-Za-z_][\w-]*/g) ?? []).length;
  b += (s.match(/\.-?[A-Za-z_][\w-]*/g) ?? []).length + (s.match(/\[\]/g) ?? []).length;
  const pe = (s.match(/::[\w-]+|:(?:before|after|first-line|first-letter)\b/g) ?? []).length;
  b += (s.match(/(?<!:):(?!:)[\w-]+/g) ?? []).length - (s.match(/(?<!:):(?:before|after|first-line|first-letter)\b/g) ?? []).length;
  c += pe + (s.match(/(?:^|[\s>+~])[A-Za-z][\w-]*/g) ?? []).length;
  return a * 1e6 + b * 1e3 + c;
}
/** The properties a declaration block sets ("margin", "--x"). */
const propsOf = (body: string) => body.split(";").map((d) => d.split(":")[0]!.trim().toLowerCase()).filter(Boolean);
const FAMILY: Record<string, string> = { inset: "top right bottom left", gap: "row-gap column-gap", "place-items": "align-items justify-items", "place-content": "align-content justify-content", "place-self": "align-self justify-self" };
const propsMeet = (a: string[], b: string[]) => a.some((p) => b.some((q) => p === "all" || q === "all" || p === q || p.startsWith(`${q}-`) || q.startsWith(`${p}-`) || (FAMILY[p] ?? "").split(" ").includes(q) || (FAMILY[q] ?? "").split(" ").includes(p)));

/**
 * (Stage 8.8w, D432) The stylesheets: the first one (`first`: an @import per source, `rest` the rules left of one with a
 * lazy file: piayn-css:rest-<f>) and per
 * feature of `lazy` its lazy rules (`files`). A rule is lazy when each of its selectors names a class or id that
 * `seen(feature)` does not hold (no code but that feature's lazy chunks draws it: the build's other JS, web/lib, the
 * page). A lazy file is linked after the first one, so a lazy rule that could meet a rule of the first file later in
 * the cascade order (the same subject name — or a subject with none — and a property in common) stays in the first
 * file: the order in which rules win is the one cssFiles gives.
 */
export function cssSplit(sources: { feature: string; file: string }[], lazy: Set<string>, seen: (feature: string) => (name: string) => boolean): { first: string; files: Map<string, string>; rest: Map<string, string> } {
  type Item = { feature: string; part: CssPart; lazy: boolean; alts?: { names: string[]; tag: string; spec: number }[]; props?: string[] };
  const items: Item[] = [];
  const whole = new Map<string, string>();
  for (const s of sources) {
    const src = readFileSync(s.file, "utf8");
    if (!lazy.has(s.feature)) { whole.set(s.file, src.endsWith("\n") ? src : `${src}\n`); continue; }
    const has = seen(s.feature);
    for (const part of cssParts(src)) {
      if ("text" in part) { items.push({ feature: s.feature, part, lazy: false }); continue; }
      const sels = splitTop(part.sel, ",");
      const isLazy = sels.length > 0 && sels.every((x) => selNames(x).some((n) => !has(n)));
      items.push({ feature: s.feature, part, lazy: isLazy, alts: sels.map(subject), props: propsOf(part.body) });
    }
  }
  // the first file's rules in cascade order (the sources' order; a whole file's parsed only to check against)
  const order: Item[] = [];
  for (const s of sources) {
    if (whole.has(s.file)) for (const part of cssParts(whole.get(s.file)!)) order.push("text" in part ? { feature: s.feature, part, lazy: false } : { feature: s.feature, part, lazy: false, alts: splitTop(part.sel, ",").map(subject), props: propsOf(part.body) });
    else order.push(...items.filter((i) => i.feature === s.feature));
  }
  // (of equal specificity only: otherwise the more specific one wins wherever it is)
  const meet = (r: Item, s: Item) => !!(r.alts && s.alts && propsMeet(r.props!, s.props!) && r.alts.some((a) => s.alts!.some((b) => a.spec === b.spec && (
    a.names.some((n) => b.names.includes(n)) || ((!b.names.length || !a.names.length) && (!a.tag || !b.tag || a.tag === "*" || b.tag === "*" || a.tag === b.tag))))));
  // (the rules a rule may meet: those with one of its subject names, and those whose subject has none)
  const byName = new Map<string, number[]>(), plain: number[] = [];
  order.forEach((it, j) => {
    for (const a of it.alts ?? []) {
      if (!a.names.length) { if (plain.at(-1) !== j) plain.push(j); continue; }
      for (const n of a.names) { const l = byName.get(n) ?? []; if (l.at(-1) !== j) l.push(j); byName.set(n, l); }
    }
  });
  const near = (r: Item) => (r.alts!.some((a) => !a.names.length) ? order.map((_, j) => j) : [...new Set([...plain, ...r.alts!.flatMap((a) => a.names.flatMap((n) => byName.get(n) ?? []))])]);
  for (let changed = true, n = 0; changed && n < 50; n++) {
    changed = false;
    for (let i = 0; i < order.length; i++) {
      const r = order[i]!;
      if (!r.lazy) continue;
      for (const j of near(r)) if (j > i && !order[j]!.lazy && meet(r, order[j]!)) { r.lazy = false; changed = true; break; }
    }
  }
  const files = new Map<string, string>(), rest = new Map<string, string>();
  for (const i of items) if (i.lazy) files.set(i.feature, (files.get(i.feature) ?? "") + partText(i.part));
  for (const s of sources) if (files.has(s.feature)) rest.set(s.feature, items.filter((i) => i.feature === s.feature && !i.lazy).map((i) => partText(i.part)).join(""));
  // (the first file: each source whole, or the rules left of a feature with a lazy file; one @import each, as Bun
  // merges rules within a file but not across @imports)
  const first = sources.map((s) => (rest.has(s.feature) ? `@import "piayn-css:rest-${s.feature}";\n` : `@import ${JSON.stringify(s.file)};\n`)).join("");
  return { first, files, rest };
}

/**
 * The Bun plugin of the virtual modules: "virtual:features" (with `extra`'s index.ts last) and the stylesheet's
 * "piayn:styles". Also for a test's Bun.plugin.
 */
export function webPlugin(root: string, extra?: string): BunPlugin {
  const extraFile = extra ? extraEntry(extra) : undefined;
  return {
    name: "piayn-web",
    setup(b) {
      b.onResolve({ filter: /^virtual:features$/ }, () => ({ path: "features", namespace: "piayn-virtual" }));
      b.onResolve({ filter: /^piayn:styles$/ }, () => ({ path: "styles", namespace: "piayn-virtual" }));
      b.onLoad({ filter: /.*/, namespace: "piayn-virtual" }, (a) => a.path === "styles" ? {
        loader: "css",
        contents: cssFiles(root, extra).map((f) => `@import ${JSON.stringify(f.file)};\n`).join(""),
      } : ({
        loader: "js",
        contents: [...featureEntries(root), ...(extraFile ? [extraFile] : [])].map((f) => `import ${JSON.stringify(f)};\n`).join("") || "export {};\n",
      }));
    },
  };
}

export { I18N_LOCALES }; // (Stage 11.9l: src/page-basics.ts's)
/** (Stage 8.8n) The page's own files (4) scans besides the build's inputs: the markup (the vanilla app.js went in Stage 8.8m: web/core/page/app.ts is the build's input). */
const PAGE_SOURCES = [join("public", "index.html")];
/** (Stage 8.8n) Keys always in a dictionary's first part: request errors (wave 8.8 decision 3), the thinking hints, the language's own name. */
export const DICT_FIRST = [/^err\./, /^think\.hint\./, /^lang\.name$/];
/** Checkout `root`'s dictionary of locale `l` (public/i18n/<l>.js run on an object of its own), keys in file order. */
export function readDict(root: string, l: string): Record<string, string> {
  const r: { PiaynLocales?: Record<string, Record<string, string>> } = {};
  new Function("window", readFileSync(join(root, "public", "i18n", `${l}.js`), "utf8"))(r);
  const d = r.PiaynLocales?.[l];
  if (!d) throw new Error(`public/i18n/${l}.js registers no dictionary ${l}`);
  return d;
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * (Stage 8.8n, D432) The keys of `keys` the code `sources` (their texts) names: a string literal ('k', "k", `k`)
 * that is a key, and a template literal whose text before its first ${...} starts like a key ("x.") made into a
 * pattern (each ${...} one name: letters, digits, "_", "-"), plus DICT_FIRST.
 */
export function firstScreenKeys(keys: Iterable<string>, sources: Iterable<string>): Set<string> {
  const all = [...keys], known = new Set(all), out = new Set<string>(), made: RegExp[] = [...DICT_FIRST];
  const seen = new Set<string>();
  for (const src of sources) {
    for (const m of src.matchAll(/["'`]([\w.-]+)["'`]/g)) if (known.has(m[1]!)) out.add(m[1]!);
    for (const m of src.matchAll(/`((?:[\w.-]|\$\{[^`{}]*\})*\$\{[^`{}]*\}(?:[\w.-]|\$\{[^`{}]*\})*)`|`([\w.-]*)\$\{/g)) {
      const parts = m[1] !== undefined ? m[1].split(/\$\{[^`{}]*\}/) : [m[2]!];
      if (!/^[A-Za-z][\w-]*\./.test(parts[0]!)) continue;
      // (a whole template: its pattern; one this cannot read to its end (a ${...} with braces): what starts like it)
      const re = parts.map(escapeRe).join("[\\w-]+") + (m[1] !== undefined ? "$" : "");
      if (!seen.has(re)) { seen.add(re); made.push(new RegExp(`^${re}`)); }
    }
  }
  for (const k of all) if (!out.has(k) && made.some((r) => r.test(k))) out.add(k);
  return out;
}
/** A dictionary part as a classic script: adds `entries` to globalThis.PiaynLocales[l]. */
export function dictScript(l: string, entries: [string, string][]): string {
  return `"use strict";(function(r){var L=r.PiaynLocales=r.PiaynLocales||{};L[${JSON.stringify(l)}]=Object.assign(L[${JSON.stringify(l)}]||{},${JSON.stringify(Object.fromEntries(entries))})})(typeof window!=="undefined"?window:globalThis);\n`;
}
/**
 * The source files of `outputs` (a build's metafile outputs, by name) `names` (paths relative to the build's cwd) that are
 * root's own: virtual modules and packages left out. (Stage 10.9s, D550) A package is a node_modules under root or a
 * file outside it, not any path with node_modules in it: a bun global install's root is <G>/node_modules/pi-all-you-need, and
 * every input was dropped (the first screen's keys went to the dictionary's rest).
 */
function inputsOf(outputs: Record<string, { inputs: Record<string, unknown> }>, names: Iterable<string>, root: string): string[] {
  const out = new Set<string>();
  for (const n of names) {
    for (const i of Object.keys(outputs[n]?.inputs ?? {})) {
      if (i.includes(":")) continue;
      const abs = resolve(i), rel = relative(root, abs);
      if (!rel || rel.startsWith("..") || isAbsolute(rel) || rel.split(/[\\/]/).includes("node_modules")) continue;
      out.add(abs);
    }
  }
  return [...out];
}
/**
 * (Stage 8.8n) The parts of web/lib's modules (`files`; the first chunks hold them all) the first screen's code `others` can
 * reach: a top-level declaration whose name that code or a module's top-level statements (install: its registrations,
 * its Object.assign(api, { ... }) lists left out) name, then every declaration a reached one names (names across
 * modules, by identifier: more is kept, never less); plus the top-level statements. A helper only a lazy chunk calls
 * (a settings pane's) is not reached: its keys go to the rest, which the chunk waits for. TypeScript's parser; without
 * it (never: a dependency) the whole files.
 */
async function libReach(files: string[], others: string[]): Promise<string[]> {
  let ts: typeof import("typescript");
  try { ts = (await import("typescript")).default; } catch { return files.map((f) => readFileSync(f, "utf8")); }
  const ASSIGN = /Object\.assign\(api,\s*\{[^}]*\}\)/g;
  const ident = (s: string) => s.match(/[A-Za-z_$][\w$]*/g) ?? [];
  const decls = new Map<string, string[]>(), tops: string[] = [];
  for (const f of files) {
    const sf = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    for (const st of sf.statements) {
      const names: string[] = [];
      if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name && st.name.text !== "install") names.push(st.name.text);
      else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) names.push(d.name.text);
      const text = st.getText(sf);
      if (!names.length) { tops.push(text.replace(ASSIGN, "")); continue; }
      for (const n of names) decls.set(n, [...(decls.get(n) ?? []), text]);
    }
  }
  const out = [...tops], done = new Set<string>();
  const queue = [...new Set([...others, ...tops].flatMap(ident))].filter((n) => decls.has(n));
  for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
    if (done.has(n)) continue;
    done.add(n);
    for (const text of decls.get(n)!) { out.push(text); for (const m of ident(text)) if (decls.has(m) && !done.has(m)) queue.push(m); }
  }
  return out;
}
/**
 * (Stage 8.8n, D432) (4): each locale's dictionary split by firstScreenKeys over the first screen's code: the files
 * `code` (the builds' inputs; web/lib's through libReach) and PAGE_SOURCES; the parts as bundle files.
 * None without public/i18n/ko.js.
 */
export async function dictParts(root: string, code: string[]): Promise<{ files: WebFile[]; dict: WebDict } | undefined> {
  if (!existsSync(join(root, "public", "i18n", "ko.js"))) return undefined;
  const page = PAGE_SOURCES.map((f) => join(root, f));
  const libDir = join(root, "web", "lib") + "/";
  const all = [...new Set([...code, ...page])].filter((f) => existsSync(f));
  const others = all.filter((f) => !f.startsWith(libDir)).map((f) => readFileSync(f, "utf8"));
  const texts = [...others, ...(await libReach(all.filter((f) => f.startsWith(libDir)), others))];
  const source = readDict(root, "ko");
  const first = firstScreenKeys(Object.keys(source), texts);
  const files: WebFile[] = [], dict: WebDict = {};
  const file = (stem: string, s: string): string => {
    const body = new TextEncoder().encode(s);
    const name = `${stem}-${createHash("sha256").update(body).digest("hex").slice(0, 10)}.js`;
    files.push({ name, body });
    return name;
  };
  for (const l of I18N_LOCALES) {
    const entries = Object.entries(l === "ko" ? source : readDict(root, l));
    dict[l] = { first: file(`dict-${l}`, dictScript(l, entries.filter(([k]) => first.has(k)))), rest: file(`dict-${l}-rest`, dictScript(l, entries.filter(([k]) => !first.has(k)))) };
  }
  return { files, dict };
}

/** The icons' sprite file name of `body` (Stage 8.8h): icons.<sha256, 12 hex>.svg. */
export const iconsName = (body: Uint8Array) => `icons.${createHash("sha256").update(body).digest("hex").slice(0, 12)}.svg`;
/** The sprite as served: its comments but the license's ("License" in it) and the white space between tags left out. */
export const iconsMin = (svg: string) => svg.replace(/<!--[\s\S]*?-->/g, (c) => (c.includes("License") ? c : "")).replace(/>\s+</g, "><").trim() + "\n";
/** Checkout `root`'s web/icons.svg as a built file (iconsMin; none: undefined). Also src/static.ts's when there is no bundle. */
export function iconsFile(root: string): WebFile | undefined {
  const p = join(root, "web", "icons.svg");
  if (!existsSync(p)) return undefined;
  const body = new TextEncoder().encode(iconsMin(readFileSync(p, "utf8")));
  return { name: iconsName(body), body };
}

/** A failed build's error, masked whole and cut (its first three messages: Bun.build throws an AggregateError). */
const errText = (e: any) => errLine(Array.isArray(e?.errors) && e.errors.length ? e.errors.slice(0, 3).map(String).join("; ") : e, 600);

/** The chunks `entry` imports statically, transitively (not itself, not the dynamic ones), in first-seen order. */
function staticChunks(entry: string, text: Map<string, string>): string[] {
  const scan = new Bun.Transpiler({ loader: "js" });
  const seen = new Set<string>([entry]);
  const out: string[] = [];
  const visit = (name: string) => {
    for (const i of scan.scanImports(text.get(name) ?? "")) {
      if (i.kind !== "import-statement") continue;
      const n = i.path.replace(/^\.\//, "");
      if (seen.has(n) || !text.has(n)) continue;
      seen.add(n);
      out.push(n);
      visit(n);
    }
  };
  visit(entry);
  return out;
}

/** Builds checkout `root`'s web/ (and `extra`'s feature) in memory (no compressed forms). Throws when a build fails. */
export async function buildWeb(root: string, hash = webSourceHash(root), extra?: string): Promise<WebBundle> {
  const plugins = [webPlugin(root, extra)];
  const define = { "process.env.NODE_ENV": '"production"' };
  const built = await Bun.build({ entrypoints: [join(root, "web", "main.tsx")], splitting: true, format: "esm", target: "browser", minify: true, naming: "[name]-[hash].[ext]", define, plugins, metafile: true } as Parameters<typeof Bun.build>[0]);
  if (!built.success) throw new Error(built.logs.map(String).join("; ") || "the build failed");
  const files: WebFile[] = [];
  const text = new Map<string, string>();
  let main = "";
  for (const o of built.outputs) {
    const name = o.path.replace(/^\.\//, "");
    if (name.includes("/") || !/^[\w.-]+$/.test(name)) throw new Error(`unexpected output name ${o.path}`);
    const body = new Uint8Array(await o.arrayBuffer());
    files.push({ name, body });
    if (name.endsWith(".js")) text.set(name, new TextDecoder().decode(body));
    if (o.kind === "entry-point" && name.endsWith(".js")) main = name;
  }
  if (!main) throw new Error("no entry in the build's output");
  if (files.some((f) => f.name.endsWith(".css"))) throw new Error("a web/ module imports CSS (a feature's <f>.css is the stylesheet's, never imported: src/web-build.ts (3))");
  const css: WebCss = { features: {} };
  const sources = cssFiles(root, extra);
  if (sources.length) {
    // (Stage 8.8w) the lazy features' own files first: the first one names them (cssVars)
    const preloaded = new Set([main, ...staticChunks(main, text)]);
    const { first, files: lazyTexts, rest } = cssSplit(sources, cssLoaders(root), seenBy(root, (built as any).metafile, text, preloaded, pageSources(root)));
    const texts = new Map<string, string>([...lazyTexts].map(([f, t]) => [`css-${f}`, t]));
    for (const [f, t] of rest) texts.set(`rest-${f}`, t);
    const own = new Map<string, string>();
    if (lazyTexts.size) {
      const l = await Bun.build({ entrypoints: [...lazyTexts.keys()].map((f) => `piayn-css:css-${f}`), target: "browser", minify: true, naming: "[name]-[hash].[ext]", plugins: [cssPlugin(texts)] });
      if (!l.success) throw new Error(l.logs.map(String).join("; ") || "a feature stylesheet's build failed");
      for (const o of l.outputs) {
        const name = o.path.replace(/^\.\//, "").replace(/^piayn-css:/, "");
        const f = /^css-([\w-]+)-[0-9a-z]+\.css$/.exec(name)?.[1];
        if (!f || !lazyTexts.has(f)) throw new Error(`unexpected stylesheet output ${o.path}`);
        files.push({ name, body: new Uint8Array(await o.arrayBuffer()) });
        own.set(f, name);
      }
    }
    texts.set("styles", first + cssVars(sources, own));
    const s = await Bun.build({ entrypoints: ["piayn-css:styles"], target: "browser", minify: true, naming: "[name]-[hash].[ext]", plugins: [cssPlugin(texts)] });
    if (!s.success) throw new Error(s.logs.map(String).join("; ") || "the stylesheet's build failed");
    const o = s.outputs.find((x) => x.path.endsWith(".css"));
    const name = o?.path.replace(/^\.\//, "").replace(/^piayn-css:/, "") ?? "";
    if (!o || !/^styles-[0-9a-z]+\.css$/.test(name)) throw new Error(`unexpected stylesheet output ${o?.path}`);
    files.push({ name, body: new Uint8Array(await o.arrayBuffer()) });
    css.first = name;
    for (const f of sources) if (f.feature) css.features[f.feature] = own.get(f.feature) ?? name;
  }
  type Meta = { metafile?: { outputs: Record<string, { inputs: Record<string, unknown> }> } };
  const preload = staticChunks(main, text);
  // (Stage 8.8n) the first screen's code: the entry's and its static chunks' inputs (the metafile names outputs as the build's cwd sees them)
  const outs = (built as Meta).metafile?.outputs ?? {};
  const firstNames = new Set([main, ...preload]);
  const code = inputsOf(outs, Object.keys(outs).filter((o) => firstNames.has(o.replace(/^.*\//, ""))), root);
  const parts = await dictParts(root, code);
  if (parts) files.push(...parts.files);
  return { hash, files, main, preload, css, icons: iconsFile(root), ...(parts ? { dict: parts.dict } : {}) };
}

/** (Stage 8.8w) A plugin giving stylesheets as text: `piayn-css:<name>` is `texts.get(name)`. */
const cssPlugin = (texts: Map<string, string>): BunPlugin => ({
  name: "piayn-css",
  setup(b) {
    b.onResolve({ filter: /^piayn-css:/ }, (a) => ({ path: a.path.slice("piayn-css:".length), namespace: "piayn-css" }));
    b.onLoad({ filter: /.*/, namespace: "piayn-css" }, (a) => ({ loader: "css", contents: texts.get(a.path) ?? "" }));
  },
});

/**
 * (Stage 8.8w) The first stylesheet's names of the lazy files: `:root{--piayn-css-<f>:"<its place in cssFiles> <file>"}`
 * (web/core/css.ts loadCss reads it: no script on the page, no map in the JS that would make its hash the CSS's).
 */
export const cssVars = (sources: { feature: string }[], own: Map<string, string>): string =>
  own.size ? `:root{${sources.map((s, i) => (own.has(s.feature) ? `--piayn-css-${s.feature}:"${i} ${own.get(s.feature)}";` : "")).join("")}}\n` : "";

/** The page's own scripts and markup under public/ (what draws without the build). */
function pageSources(root: string): string {
  const pub = join(root, "public");
  return ["index.html", "theme.js"].map((n) => (existsSync(join(pub, n)) ? readFileSync(join(pub, n), "utf8") : "")).join("\n");
}

/**
 * (Stage 8.8w) Whether a class / id (".x", "#y") is named by code other than feature `f`'s lazy chunks that come with
 * its stylesheet: the first chunks, every other chunk, web/lib's sources, the page. f's own chunks: those its
 * `withCss("f", import("./X"))` loads (the chunk whose entry is X) and the chunks they import statically, when all
 * their web/features inputs are f's (a chunk f loads without withCss — an actions.ts, a lazyPart without it — is
 * not: its classes keep their rules in the first file). A word of the code, or one a word ending in "-" begins
 * (`x-${state}`).
 */
function seenBy(root: string, meta: { outputs: Record<string, { entryPoint?: string; imports?: { path: string; kind: string }[]; inputs: Record<string, unknown> }> } | undefined, text: Map<string, string>, preloaded: Set<string>, page: string): (f: string) => (name: string) => boolean {
  const words = (s: string) => new Set(s.split(/[^\w-]+/).filter(Boolean));
  const outs = meta?.outputs ?? {};
  const base = (k: string) => k.replace(/^\.\//, "").split("/").at(-1)!;
  const featsOf = (k: string) => new Set(Object.keys(outs[k]?.inputs ?? {}).map((i) => /(?:^|\/)web\/features\/([^/]+)\//.exec(i)?.[1]).filter((x): x is string => !!x));
  // the chunks each feature's withCss loads, with their static imports
  const covered = new Map<string, string>();
  for (const f of filesUnder(root, join("web", "features"))) {
    if (!/\.tsx?$/.test(f)) continue;
    const own = f.split("/")[2]!;
    for (const m of readFileSync(join(root, f), "utf8").matchAll(/\bwithCss\(\s*"([\w-]+)"\s*,\s*import\(\s*"(\.{1,2}\/[^"]+)"\s*\)/g)) {
      if (m[1] !== own) continue;
      const target = join(dirname(f), m[2]!);
      const visit = (k: string) => {
        if (covered.has(k) || !outs[k] || preloaded.has(base(k))) return;
        const feats = featsOf(k);
        if (feats.size !== 1 || !feats.has(own)) return;
        covered.set(k, own);
        for (const i of outs[k]!.imports ?? []) if (i.kind === "import-statement") visit(Object.keys(outs).find((o) => base(o) === base(i.path)) ?? "");
      };
      for (const k of Object.keys(outs)) if ((outs[k]!.entryPoint ?? "").replace(/^\.\//, "").endsWith(target)) visit(k);
    }
  }
  const chunks = [...text].map(([name, t]) => {
    const k = Object.keys(outs).find((o) => base(o) === name) ?? "";
    return { owner: covered.get(k) ?? "", words: words(t) };
  });
  const libSrc = filesUnder(root, join("web", "lib")).map((f) => readFileSync(join(root, f), "utf8")).join("\n");
  const common = words(`${page}\n${libSrc}`);
  return (f) => {
    const sets = [common, ...chunks.filter((c) => c.owner !== f).map((c) => c.words)];
    const prefixes = sets.flatMap((s) => [...s].filter((w) => w.length >= 3 && /^[A-Za-z][\w-]*-$/.test(w)));
    return (name) => { const n = name.slice(1); return sets.some((s) => s.has(n)) || prefixes.some((p) => n.startsWith(p)); };
  };
}


type Manifest = { v: 1 | 2; hash: string; main: string; preload: string[]; css: WebCss | string[]; files: string[]; icons?: string; dict?: WebDict };
/** (Stage 8.8n) A manifest's dictionary parts when every one names a file of its list (else none: the page carries the whole dictionaries). */
function manifestDict(m: Manifest): WebDict | undefined {
  const d = m.dict;
  if (!d || typeof d !== "object") return undefined;
  const ok = I18N_LOCALES.every((l) => typeof d[l]?.first === "string" && typeof d[l]?.rest === "string" && m.files.includes(d[l].first) && m.files.includes(d[l].rest));
  return ok ? Object.fromEntries(I18N_LOCALES.map((l) => [l, { first: d[l]!.first, rest: d[l]!.rest }])) : undefined;
}
/** A manifest's css (v1, before Stage 8.8l: the entry's imported stylesheets, a list). */
const manifestCss = (c: Manifest["css"]): WebCss => Array.isArray(c) ? { first: c[0], features: {} } : { first: c?.first, features: { ...(c?.features ?? {}) } };
/** A sprite file name of a manifest (anything else: none). */
const ICONS_NAME = /^icons\.[0-9a-f]{12}\.svg$/;

/** Reads the cache folder `dir` (undefined when it is not a whole one). Its compressed forms as far as they are made. */
function readCached(dir: string): WebBundle | undefined {
  try {
    const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Manifest;
    if (m.v !== 1 && m.v !== 2) return undefined;
    const read = (name: string): WebFile => {
      const f: WebFile = { name, body: new Uint8Array(readFileSync(join(dir, name))) };
      for (const z of ["gz", "br"] as const) if (existsSync(join(dir, `${name}.${z}`))) f[z] = new Uint8Array(readFileSync(join(dir, `${name}.${z}`)));
      return f;
    };
    const now = new Date();
    try { utimesSync(dir, now, now); } catch {} // (in use: pruned last)
    const icons = typeof m.icons === "string" && ICONS_NAME.test(m.icons) ? read(m.icons) : undefined;
    const dict = manifestDict(m);
    return { hash: m.hash, files: m.files.map(read), main: m.main, preload: m.preload, css: manifestCss(m.css), icons, ...(dict ? { dict } : {}) };
  } catch {
    return undefined;
  }
}

/** Writes `b` as cache folder `dir` (a temporary folder renamed into place; a folder there already wins). */
function writeCached(cacheRoot: string, dir: string, b: WebBundle): void {
  const tmp = join(cacheRoot, `.tmp-${b.hash}-${process.pid}-${randomBytes(4).toString("hex")}`);
  try {
    mkdirSync(tmp, { recursive: true, mode: 0o700 });
    for (const f of extras(b)) writeFileSync(join(tmp, f.name), f.body);
    const m: Manifest = { v: 2, hash: b.hash, main: b.main, preload: b.preload, css: b.css, files: b.files.map((f) => f.name), ...(b.icons ? { icons: b.icons.name } : {}), ...(b.dict ? { dict: b.dict } : {}) };
    writeFileSync(join(tmp, "manifest.json"), JSON.stringify(m));
    try { renameSync(tmp, dir); } catch { /* another process put it there first */ }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** All of a bundle's files: the build's, the sprite. */
const extras = (b: WebBundle): WebFile[] => [...b.files, ...(b.icons ? [b.icons] : [])];

/** The bundle's files without a compressed form get them (zlib's thread pool), each written next to its file. */
async function compressMissing(dir: string, b: WebBundle, brQuality: number): Promise<void> {
  const z = (f: (cb: (e: Error | null, out: Buffer) => void) => void) => new Promise<Uint8Array | undefined>((done) => f((e, out) => done(e ? undefined : new Uint8Array(out))));
  const put = (name: string, bytes: Uint8Array) => {
    const tmp = join(dir, `.${name}.${process.pid}.tmp`);
    try { writeFileSync(tmp, bytes); renameSync(tmp, join(dir, name)); } catch { rmSync(tmp, { force: true }); }
  };
  for (const f of extras(b)) {
    if (!f.gz) { const g = await z((cb) => gzip(f.body, { level: 9 }, cb)); if (g && !f.gz) { f.gz = g; put(`${f.name}.gz`, g); } }
    if (!f.br) { const r = await z((cb) => brotliCompress(f.body, { params: { [zc.BROTLI_PARAM_QUALITY]: brQuality } }, cb)); if (r && !f.br) { f.br = r; put(`${f.name}.br`, r); } }
  }
}

/** Keeps the newest KEEP cache folders (and `keep`); removes the others and temporary folders over an hour old. */
function prune(cacheRoot: string, keep: string): void {
  let names: string[];
  try { names = readdirSync(cacheRoot); } catch { return; }
  const hour = Date.now() - 3_600_000;
  const dirs: { n: string; t: number }[] = [];
  for (const n of names) {
    const st = statSync(join(cacheRoot, n), { throwIfNoEntry: false });
    if (!st?.isDirectory()) continue;
    if (n.startsWith(".tmp-")) { if (st.mtimeMs < hour) rmSync(join(cacheRoot, n), { recursive: true, force: true }); continue; }
    if (/^[0-9a-f]{24}$/.test(n)) dirs.push({ n, t: st.mtimeMs });
  }
  dirs.sort((a, b) => b.t - a.t);
  for (const d of dirs.slice(KEEP)) if (d.n !== keep) rmSync(join(cacheRoot, d.n), { recursive: true, force: true });
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; } };

/**
 * The lock file `path` held: its process alive, or (RV2 #12) still empty and made within 5 s — its taker has not
 * written its pid yet (src/reap.ts beingWritten's rule). Gone: not held.
 */
function held(path: string): boolean {
  try {
    const text = readFileSync(path, "utf8").trim();
    if (!text) return Math.abs(Date.now() - statSync(path).mtimeMs) < 5_000;
    const pid = Number(text);
    return Number.isInteger(pid) && pid > 0 && alive(pid);
  } catch { return false; }
}

/**
 * Takes the lock file `path` (its content: this pid): true; false when it is held (see held). A lock not held any more
 * is taken over.
 */
function takeLock(path: string): boolean {
  for (let i = 0; i < 3; i++) {
    try { const fd = openSync(path, "wx", 0o600); writeFileSync(fd, String(process.pid)); closeSync(fd); return true; } catch (e: any) { if (e?.code !== "EEXIST") throw e; }
    if (held(path)) return false;
    try { unlinkSync(path); } catch {}
  }
  return false;
}

export type WebBundleOptions = {
  /** The checkout (web/, src/shared/, bun.lock). */
  root: string;
  /** The cache root (PIAYN_WEB_CACHE, else $PIAYN_HOME/data/cache/web). */
  cacheRoot: string;
  /** (Stage 8.8b, D431; tests only) One more feature folder (absolute, with an index.ts): PIAYN_WEB_EXTRA. */
  extra?: string;
  log?: (line: string) => void;
  /** (Stage 11.8c; the test run's cache) The brotli quality of the compressed forms it makes: 11 when not given. */
  brQuality?: number;
  /** (tests) The build in place of buildWeb. */
  build?: (root: string, hash: string, extra?: string) => Promise<WebBundle>;
  /** (Stage 12.1k; a test run's servers: PIAYN_WEB_HASH) webHashKnob's value: `root`'s source hash, not computed again. */
  knownHash?: string;
};
/** (Stage 12.1k) PIAYN_WEB_HASH's value for a test run's servers: `root`'s source hash `hash` (webBundle's knownHash). */
export const webHashKnob = (root: string, hash: string): string => `${hash}:${resolve(root)}`;
/** knownHash's hash when it names `root` (and is a source hash), else undefined. */
function knownHashOf(v: string | undefined, root: string): string | undefined {
  const i = v?.indexOf(":") ?? -1;
  if (!v || i < 0) return undefined;
  const hash = v.slice(0, i);
  return /^[0-9a-f]{24}$/.test(hash) && v.slice(i + 1) === resolve(root) ? hash : undefined;
}

/**
 * The server's bundle for `root` (see the file's head): the cache folder of its source hash, else a build written
 * there (under its lock), else the last good one, else none. `compressed`: the compressed forms still to make, made
 * after (never awaited by the server; the test run's build waits for it).
 */
export async function webBundle(o: WebBundleOptions): Promise<WebBuild> {
  const t0 = performance.now();
  const log = o.log ?? (() => {});
  const done = (r: Omit<WebBuild, "ms" | "compressed">, dir?: string): WebBuild => {
    const ms = Math.round(performance.now() - t0);
    const compressed = r.bundle && dir ? compressMissing(dir, r.bundle, o.brQuality ?? 11).catch(() => {}) : Promise.resolve();
    return { ...r, ms, compressed, ...(r.bundle ? { older: olderWebFiles(o.cacheRoot, r.bundle) } : {}) };
  };
  if (!existsSync(join(o.root, "web", "main.tsx"))) return done({ ok: true, from: "none" });
  let hash: string;
  try { hash = (o.extra ? undefined : knownHashOf(o.knownHash, o.root)) ?? webSourceHash(o.root, o.extra); } catch (e) { log(`web: cannot read the sources: ${errText(e)}`); return done({ ok: false, error: errText(e), from: "none" }); }
  const dir = join(o.cacheRoot, hash);
  mkdirSync(o.cacheRoot, { recursive: true, mode: 0o700 });
  let cached = readCached(dir);
  if (cached) return done({ ok: true, bundle: cached, from: "cache" }, dir);
  const lock = `${dir}.lock`;
  let mine = takeLock(lock);
  if (!mine) {
    const until = Date.now() + LOCK_WAIT_MS;
    while (!(cached = readCached(dir)) && Date.now() < until && held(lock)) await Bun.sleep(50);
    if (cached) return done({ ok: true, bundle: cached, from: "cache" }, dir);
    mine = takeLock(lock);
  }
  try {
    if ((cached = readCached(dir))) return done({ ok: true, bundle: cached, from: "cache" }, dir);
    let b: WebBundle;
    try {
      b = await (o.build ?? buildWeb)(o.root, hash, o.extra);
    } catch (e) {
      const error = errText(e);
      log(`web: the build failed: ${error}`);
      let last: string | undefined;
      try { last = readFileSync(join(o.cacheRoot, "last"), "utf8").trim(); } catch {}
      const prev = last && /^[0-9a-f]{24}$/.test(last) ? readCached(join(o.cacheRoot, last)) : undefined;
      if (prev) log(`web: serving the last good build (${last})`);
      return done({ ok: false, error, bundle: prev, from: prev ? "last" : "none" }, prev ? join(o.cacheRoot, last!) : undefined);
    }
    writeCached(o.cacheRoot, dir, b);
    const kept = readCached(dir) ?? b;
    try { writeFileSync(join(o.cacheRoot, `.last.${process.pid}`), hash); renameSync(join(o.cacheRoot, `.last.${process.pid}`), join(o.cacheRoot, "last")); } catch {}
    prune(o.cacheRoot, hash);
    log(`web: built ${hash} in ${Math.round(performance.now() - t0)} ms (${kept.files.length} file(s))`);
    return done({ ok: true, bundle: kept, from: "build" }, existsSync(dir) ? dir : undefined);
  } finally {
    if (mine) try { unlinkSync(lock); } catch {}
  }
}

/**
 * (Stage 8.8d, D435) The files of the other bundles the cache keeps (at most KEEP - 1 of them): a name not in `b`'s own
 * list -> the folder that has it. A tab opened before a restart (its page names the old hash's files) asks for a lazy
 * chunk of its own bundle later; src/static.ts serves it from here under /assets/web/ (the names carry their hash: no
 * two bundles share a name with other bytes). A folder pruned meanwhile: that request is a 404, the page's import
 * failure says "a new version" (web/core/chunk.ts). (Stage 8.8h) Their icons' sprites too (icons.<hash>.svg: the old
 * page's markup and preload name it; src/static.ts serves it under /assets/).
 */
export function olderWebFiles(cacheRoot: string, b: WebBundle): Map<string, string> {
  const out = new Map<string, string>();
  const own = new Set(b.files.map((f) => f.name));
  let names: string[];
  try { names = readdirSync(cacheRoot); } catch { return out; }
  for (const n of names.sort()) {
    if (!/^[0-9a-f]{24}$/.test(n) || n === b.hash) continue;
    try {
      const m = JSON.parse(readFileSync(join(cacheRoot, n, "manifest.json"), "utf8")) as Manifest;
      if ((m.v !== 1 && m.v !== 2) || !Array.isArray(m.files)) continue;
      for (const f of m.files) if (typeof f === "string" && /^[\w-]+-[0-9a-z]+\.(?:js|css)$/.test(f) && !own.has(f) && !out.has(f)) out.set(f, join(cacheRoot, n));
      if (typeof m.icons === "string" && ICONS_NAME.test(m.icons) && m.icons !== b.icons?.name && !out.has(m.icons)) out.set(m.icons, join(cacheRoot, n));
    } catch {}
  }
  return out;
}

/** The cache root of a server: PIAYN_WEB_CACHE when set, else <data>/cache/web. */
export function webCacheRoot(data: string, env: Record<string, string | undefined> = process.env): string {
  return env.PIAYN_WEB_CACHE ? env.PIAYN_WEB_CACHE : join(data, "cache", "web");
}
