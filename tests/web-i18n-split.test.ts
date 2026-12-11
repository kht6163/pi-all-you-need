// related: whole-tree web/core/
// Stage 8.8n (D432): the dictionaries in two parts. The web build (src/web-build.ts (4) dictParts) splits each
// public/i18n/<locale>.js into a first part (the keys of the first screen's code: firstScreenKeys) and the rest; the
// page carries its language's first part (D309) and names every part on <meta id="i18n">; the runtime
// (web/core/i18n.ts) fetches the rest when the page is idle, a lazy chunk waits for it (web/core/chunk.ts dictRest), and
// a language picked switches when both its parts have come (the latest pick wins).
// Run: bun test tests/web-i18n-split.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { I18N_LOCALES, loadStatic } from "../src/static.ts";
import { DICT_FIRST, firstScreenKeys, readDict, webBundle, webPlugin, type WebBundle } from "../src/web-build.ts";
import { installI18n } from "../web/core/i18n.ts";
import { ROOT } from "./helpers/env.ts";
import { MemStorage } from "./helpers/fakedom.ts";
import { pageDoc } from "./helpers/sheet.ts";
import { pageFiles } from "./helpers/ast-names.ts";
import { TEST_WEB_CACHE } from "./helpers/server.ts";

/** wave 8.8 decision 3: err.* in the first part, the dictionary's first part at most this, gzip KB (every language). */
const DICT_FIRST_KB = 40;
const gz = (b: Uint8Array) => Bun.gzipSync(b, { level: 9 }).length;
/** A part's entries (the script run on an object of its own). */
const entries = (b: WebBundle, name: string, l: string): Record<string, string> => {
  const r: any = {};
  new Function("window", new TextDecoder().decode(b.files.find((f) => f.name === name)!.body))(r);
  return r.PiaynLocales[l];
};
/** The key literals of a source: '…', "…", `…` that are keys of `keys`. */
const literalKeys = (src: string, keys: Set<string>) => [...src.matchAll(/["'`]([\w.-]+)["'`]/g)].map((m) => m[1]!).filter((k) => keys.has(k));

describe("the build's parts", () => {
  let b: WebBundle;
  test("every language: its first part and its rest are its dictionary (disjoint, the same values), the same keys in every language; err.*, think.hint.* and lang.name first; the first part at most 40 KB gzip", async () => {
    const r = await webBundle({ root: ROOT, cacheRoot: TEST_WEB_CACHE.PIAYN_WEB_CACHE });
    b = r.bundle!;
    expect(Object.keys(b.dict!)).toEqual([...I18N_LOCALES]);
    const firstKeys = Object.keys(entries(b, b.dict!.ko!.first, "ko"));
    const sizes: string[] = [];
    for (const l of I18N_LOCALES) {
      const d = readDict(ROOT, l), first = entries(b, b.dict![l]!.first, l), rest = entries(b, b.dict![l]!.rest, l);
      expect([l, Object.keys(first).filter((k) => k in rest)]).toEqual([l, []]);
      expect([l, { ...first, ...rest }]).toEqual([l, d]);
      expect([l, Object.keys(first)]).toEqual([l, firstKeys]);
      const kb = gz(b.files.find((f) => f.name === b.dict![l]!.first)!.body);
      sizes.push(`${l} ${(kb / 1024).toFixed(1)}`);
      expect([l, kb <= DICT_FIRST_KB * 1024]).toEqual([l, true]);
    }
    console.log(`dictionary first parts (gzip KB, budget ${DICT_FIRST_KB}): ${sizes.join(", ")}; keys ${firstKeys.length} first, ${Object.keys(readDict(ROOT, "ko")).length - firstKeys.length} rest`);
    const ko = Object.keys(readDict(ROOT, "ko"));
    for (const k of ko) if (DICT_FIRST.some((re) => re.test(k))) expect([k, firstKeys.includes(k)]).toEqual([k, true]);
    expect(ko.filter((k) => k.startsWith("err.")).length).toBeGreaterThan(50);
    expect(Object.keys(entries(b, b.dict!.ko!.rest, "ko")).length).toBeGreaterThan(500); // (a real rest)
  });

  test("the main module's key literals (the entry and the chunks it imports statically), app.js's and the markup's are all in the first part; a lazy chunk's need not be", async () => {
    const built: any = await Bun.build({ entrypoints: [join(ROOT, "web", "main.tsx")], splitting: true, format: "esm", target: "browser", minify: true, define: { "process.env.NODE_ENV": '"production"' }, plugins: [webPlugin(ROOT)], metafile: true } as any);
    expect(built.success).toBe(true);
    const outputs = built.metafile.outputs as Record<string, { entryPoint?: string; imports: { path: string; kind: string }[]; inputs: Record<string, unknown> }>;
    const entry = Object.keys(outputs).find((o) => outputs[o]!.entryPoint?.endsWith("main.tsx"))!;
    const firstChunks = new Set<string>();
    const visit = (o: string) => { if (firstChunks.has(o) || !outputs[o]) return; firstChunks.add(o); for (const i of outputs[o]!.imports) if (i.kind !== "dynamic-import") visit(i.path); };
    visit(entry);
    const inputs = (os: Iterable<string>) => new Set([...os].flatMap((o) => Object.keys(outputs[o]!.inputs)).filter((i) => !i.includes(":") && !i.includes("node_modules")).map((i) => resolve(i)));
    const eager = inputs(firstChunks);
    expect(eager.size).toBeGreaterThan(100);
    const keys = new Set(Object.keys(readDict(ROOT, "ko")));
    const first = new Set(Object.keys(entries(b, b.dict!.ko!.first, "ko")));
    // (Stage 8.8o, D433: web/lib is in the entry since lib.js went; its keys follow libReach, what the first screen's code
    // reaches, as when it was lib.js: a helper only a lazy chunk calls has its keys in the rest)
    const libDir = join(ROOT, "web", "lib") + "/";
    const sources: [string, string][] = [...eager].filter((f) => !f.startsWith(libDir)).map((f) => [f, readFileSync(f, "utf8")] as [string, string]);
    // (Stage 11.7e, D585) the markup parsed (tests/helpers/sheet.ts pageDoc): a key there is an attribute's whole value
    const markupKeys = [...pageDoc().querySelectorAll("*")].flatMap((e) => [...e.attributes].map((a) => a.value)).filter((v) => keys.has(v));
    for (const k of markupKeys) expect(["index.html", k, first.has(k)]).toEqual(["index.html", k, true]);
    // (Stage 8.9c: what was app.js - web/core/page/*.ts, the head, the boot, window.__piayn - is in the first chunks
    // itself, so read once there; it was read again as one source text)
    for (const f of pageFiles()) expect([f, eager.has(join(ROOT, f))]).toEqual([f, true]);
    let n = 0;
    for (const [f, src] of sources) for (const k of literalKeys(src, keys)) { n++; expect([f, k, first.has(k)]).toEqual([f, k, true]); }
    expect(n).toBeGreaterThan(500);
    // the lazy chunks' own keys are the rest's (their loader waits for it): some there
    const lazy = inputs(Object.keys(outputs).filter((o) => !firstChunks.has(o)));
    const lazyOnly = [...lazy].filter((f) => !eager.has(f)).flatMap((f) => literalKeys(readFileSync(f, "utf8"), keys)).filter((k) => !first.has(k));
    expect(lazyOnly.length).toBeGreaterThan(100);
  });

  test("firstScreenKeys: key literals, a template literal's keys by its pattern (each ${…} one name), one it cannot read to its end by what starts it; DICT_FIRST", () => {
    const keys = ["a.b", "a.c.d", "x.one", "x.two.three", "y.k.title", "y.k.desc", "y.k.v.title", "z.q", "err.x", "err.y.z", "think.hint.low", "lang.name", "send", "w.a", "w.b"];
    const got = firstScreenKeys(keys, [`t("a.b"); t('send'); t(\`x.\${n}\`); t(\`y.\${id}.title\`); t(\`w.\${f({ a })}\`); t(\`\${p}.q\`); // "z.q" in a comment counts too`]);
    expect([...got].sort()).toEqual(["a.b", "err.x", "err.y.z", "lang.name", "send", "think.hint.low", "w.a", "w.b", "x.one", "y.k.title", "z.q"].sort());
  });

  test("the page: its language's first part as its dictionary script before the module bundle, every part on the meta; the parts named as olderWebFiles keeps them for an old tab (D435)", async () => {
    const serve = loadStatic(join(ROOT, "public"), { web: b });
    for (const l of I18N_LOCALES) {
      const page = await serve(new Request("http://x/", { headers: { cookie: `piayn-lang=${l}` } }), "/")!.text();
      const dicts = [...page.matchAll(/<script src="\/assets\/web\/(dict-[\w-]+\.js)" defer><\/script>/g)].map((m) => m[1]);
      expect([l, dicts]).toEqual([l, [b.dict![l]!.first]]);
      expect([page.includes("/assets/lib."), page.indexOf(b.dict![l]!.first) < page.indexOf('<script type="module"')]).toEqual([false, true]);
      const meta = /<meta id="i18n" ([^>]*)>/.exec(page)![1]!;
      expect(meta).toBe(I18N_LOCALES.map((o) => `data-${o.toLowerCase()}="/assets/web/${b.dict![o]!.first}" data-${o.toLowerCase()}-rest="/assets/web/${b.dict![o]!.rest}"`).join(" "));
      expect(page.indexOf("<meta id=\"i18n\"")).toBeLessThan(page.indexOf("</head>"));
      const rest = serve(new Request(`http://x/assets/web/${b.dict![l]!.rest}`), `/assets/web/${b.dict![l]!.rest}`)!;
      expect([rest.status, rest.headers.get("content-type"), rest.headers.get("cache-control")]).toEqual([200, "text/javascript; charset=utf-8", "public, max-age=31536000, immutable"]);
    }
    // the parts' names are the kind src/web-build.ts olderWebFiles keeps for an old tab
    for (const p of Object.values(b.dict!)) for (const n of [p.first, p.rest]) expect([n, /^[\w-]+-[0-9a-z]+\.(?:js|css)$/.test(n)]).toEqual([n, true]);
  });
});

type Script = { src: string; onload?: () => void; onerror?: () => void; done?: boolean };
/**
 * A built page in language `have` (its first part registered, as the page's script did), the meta naming every part:
 * part p of locale l is "/w/<l>[-rest].js"; arrive(l, part) runs it (the real part's keys) and its onload.
 */
function page(have: string, o: { stored?: string } = {}) {
  const root: any = { localStorage: new MemStorage(), navigator: { languages: ["ko-KR"] } };
  if (o.stored) root.localStorage.setItem("piayn-lang", o.stored);
  const added: Script[] = [];
  const idle: (() => void)[] = [];
  root.requestIdleCallback = (f: () => void) => idle.push(f);
  const meta = { getAttribute: (a: string) => { const m = /^data-(ko|en|ja|zh-cn)(-rest)?$/.exec(a); return m ? `/w/${m[1]}${m[2] ?? ""}.js` : null; } };
  root.document = {
    readyState: "complete",
    getElementById: (id: string) => (id === "i18n" ? meta : null),
    documentElement: { lang: "" },
    querySelectorAll: () => [],
    createElement: () => ({}) as Script,
    head: { append: (s: Script) => added.push(s) },
    cookie: "",
  };
  const parts = new Map<string, { first: Record<string, string>; rest: Record<string, string> }>();
  const ko = Object.keys(readDict(ROOT, "ko"));
  const firstKeys = firstScreenKeys(ko, [`"login.submit" "session.new"`]);
  const split = (l: string) => {
    if (!parts.has(l)) { const d = readDict(ROOT, l); const e = Object.entries(d); parts.set(l, { first: Object.fromEntries(e.filter(([k]) => firstKeys.has(k))), rest: Object.fromEntries(e.filter(([k]) => !firstKeys.has(k))) }); }
    return parts.get(l)!;
  };
  const register = (l: string, part: "first" | "rest") => { const L = (root.PiaynLocales ??= {}); L[l] = Object.assign(L[l] ?? {}, split(l)[part]); };
  register(have, "first");
  const I18N = installI18n(root);
  const changes: string[] = [];
  I18N.onChange((l: string) => changes.push(l));
  const arrive = (l: string, part: "first" | "rest", ok = true) => {
    const s = added.find((x) => x.src === `/w/${l.toLowerCase()}${part === "rest" ? "-rest" : ""}.js` && !x.done)!;
    s.done = true;
    if (ok) { register(l, part); s.onload!(); } else s.onerror!();
  };
  return { root, I18N, added, idle, changes, arrive, restKey: ko.find((k) => !firstKeys.has(k))! };
}
const srcs = (p: { added: Script[] }) => p.added.map((s) => s.src);

describe("the runtime with parts (web/core/i18n.ts)", () => {
  test("the rest comes when the page is idle (once); a rest key is its key until then; rest() is that load", async () => {
    const p = page("ko");
    expect([p.I18N.locale(), srcs(p), p.idle.length]).toEqual(["ko", [], 1]);
    expect(p.I18N.t(p.restKey)).toBe(p.restKey);
    const before = p.I18N.rest();
    p.idle[0]!();
    expect(srcs(p)).toEqual(["/w/ko-rest.js"]); // (rest() asked first: the same load)
    p.arrive("ko", "rest");
    expect([await before, await p.I18N.rest(), srcs(p).length]).toEqual([true, true, 1]);
    expect(p.I18N.t(p.restKey)).toBe(readDict(ROOT, "ko")[p.restKey]);
    expect(p.changes).toEqual([]); // (the locale did not change)
    // a rest that fails: false, and the next rest() tries again
    const q = page("ko");
    const r1 = q.I18N.rest();
    q.arrive("ko", "rest", false);
    expect(await r1).toBe(false);
    void q.I18N.rest();
    expect(srcs(q)).toEqual(["/w/ko-rest.js", "/w/ko-rest.js"]);
  });

  test("a language picked: both its parts are fetched, it switches when both have come; the latest pick wins", async () => {
    const p = page("ko");
    expect(p.I18N.setLocale("en")).toBe(true);
    const en = p.I18N.ready();
    expect(srcs(p)).toEqual(["/w/en.js", "/w/en-rest.js"]);
    p.arrive("en", "first");
    await Promise.resolve();
    expect(p.I18N.locale()).toBe("ko"); // (its rest not here yet)
    p.arrive("en", "rest");
    expect([await en, p.I18N.locale(), p.changes, p.root.localStorage.getItem("piayn-lang"), p.I18N.t(p.restKey)]).toEqual([true, "en", ["en"], "en", readDict(ROOT, "en")[p.restKey]]);
    // ja then zh-CN: zh-CN's parts come first and it switches; ja's coming late does not switch back
    p.I18N.setLocale("ja");
    const ja = p.I18N.ready();
    p.I18N.setLocale("zh-CN");
    const zh = p.I18N.ready();
    p.arrive("zh-CN", "rest");
    p.arrive("zh-CN", "first");
    expect(await zh).toBe(true);
    p.arrive("ja", "first");
    p.arrive("ja", "rest");
    expect([await ja, p.I18N.locale(), p.changes]).toEqual([false, "zh-CN", ["en", "zh-CN"]]);
    // back to en: both parts here, at once, nothing fetched again
    const n = srcs(p).length;
    p.I18N.setLocale("en");
    expect([p.I18N.locale(), srcs(p).length]).toEqual(["en", n]);
    // the page's own language with its rest not here yet: a pick back to it waits for that rest
    const q = page("ko", { stored: "ko" });
    q.I18N.setLocale("en");
    q.arrive("en", "first");
    q.arrive("en", "rest");
    await q.I18N.ready();
    q.I18N.setLocale("ko");
    expect([q.I18N.locale(), srcs(q).at(-1)]).toEqual(["en", "/w/ko-rest.js"]);
    q.arrive("ko", "rest");
    expect([await q.I18N.ready(), q.I18N.locale()]).toEqual([true, "ko"]);
  });

  test("init: a saved language not on the page starts in the page's and switches when both its parts come", async () => {
    const p = page("ko", { stored: "ja" });
    expect([p.I18N.locale(), srcs(p)]).toEqual(["ko", ["/w/ja.js", "/w/ja-rest.js"]]);
    p.arrive("ja", "first");
    p.arrive("ja", "rest");
    expect([await p.I18N.ready(), p.I18N.locale()]).toEqual([true, "ja"]);
  });
});

describe("a lazy chunk waits for the rest (web/core/chunk.ts)", () => {
  test("chunk(import) settles when the import and the rest have; without a runtime at once", async () => {
    const { chunk } = await import("../web/core/chunk.ts");
    const g = globalThis as any, was = g.PiaynI18n;
    try {
      let done!: (v: boolean) => void;
      let asked = 0;
      g.PiaynI18n = { ...(was ?? {}), rest: () => { asked++; return new Promise<boolean>((r) => { done = r; }); } };
      let got: unknown = "no";
      const p = chunk(Promise.resolve({ Part: 1 })).then((m) => { got = m; });
      for (let i = 0; i < 5; i++) await Promise.resolve();
      expect([got, asked]).toEqual(["no", 1]); // the module is here, its texts are not
      done(true);
      await p;
      expect(got).toEqual({ Part: 1 });
      // a rest that could not be fetched: the part draws anyway (with its keys' fallback)
      g.PiaynI18n = { ...(was ?? {}), rest: () => Promise.resolve(false) };
      expect(await chunk(Promise.resolve(2))).toBe(2);
      g.PiaynI18n = undefined;
      expect(await chunk(Promise.resolve(3))).toBe(3);
    } finally {
      g.PiaynI18n = was;
    }
  });
});
