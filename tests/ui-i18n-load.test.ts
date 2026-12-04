// A language whose dictionary is not on the page (Stage 5.7t2, D309; public/i18n.js load / setLocale / init / ready,
// public/app.js pickLang and boot): the runtime fetches its script (the URL on i18n.js's own tag, data-<locale>) and
// switches when it has come; only the latest pick switches; one that fails leaves the language as it is and puts the
// pickers back. The choice is kept in localStorage and in a cookie of the same name (Path=/, a year, SameSite=Lax),
// which the server picks the page's dictionary by. The picker shows each language's own name before its dictionary is
// loaded (NAMES = the dictionaries' "lang.name"). Each test runs public/i18n.js on a root of its own with a fake page.
// Run: bun test tests/ui-i18n-load.test.ts
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES, loadStatic, normalizeLocale, pageLocale } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { MemStorage } from "./helpers/fakedom.ts";
import { appSource, fnBody, publicSource } from "./helpers/source.ts";

type Script = { src: string; onload?: () => void; onerror?: () => void };
/** A page with the dictionaries `have` loaded, i18n.js's tag naming every dictionary's URL, and the scripts added. */
function page(have: string[], o: { stored?: string; languages?: string[]; cookie?: string } = {}) {
  const root: any = { localStorage: new MemStorage(), navigator: { languages: o.languages ?? ["ko-KR"] } };
  if (o.stored) root.localStorage.setItem("piayn-lang", o.stored);
  const added: Script[] = [], cookies: string[] = [];
  let jar = o.cookie ?? "";
  const tag = { getAttribute: (a: string) => (/^data-(ko|en|ja|zh-cn)$/.test(a) ? `/assets/i18n/${a.slice(5)}.x.js` : null) };
  root.document = {
    currentScript: tag,
    documentElement: { lang: "" },
    querySelectorAll: () => [],
    createElement: () => ({}) as Script,
    head: { append: (s: Script) => added.push(s) },
    get cookie() { return jar; },
    set cookie(v: string) { cookies.push(v); jar = v.split(";")[0]!; },
  };
  const dict = (l: string) => new Function("window", publicSource(`i18n/${l}.js`))(root);
  for (const l of have) dict(l);
  new Function("window", publicSource("i18n.js"))(root);
  const I18N = root.PiaynI18n;
  const changes: string[] = [];
  I18N.onChange((l: string) => changes.push(l));
  /** The added script for locale l: its dictionary arrives (or fails). */
  const arrive = (l: string, ok = true) => {
    const s = added.find((x) => x.src === `/assets/i18n/${l.toLowerCase()}.x.js` && !(x as any).done)!;
    (s as any).done = true;
    if (ok) { dict(l); s.onload!(); } else s.onerror!();
  };
  return { root, I18N, added, cookies, changes, arrive };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("a dictionary fetched when picked (Stage 5.7t2, D309)", () => {
  test("NAMES: each locale's own name, its dictionary's lang.name; the picker names a language before its dictionary is loaded", () => {
    const p = page(["ko"]);
    for (const l of I18N_LOCALES) {
      const root: any = {};
      new Function("window", publicSource(`i18n/${l}.js`))(root);
      expect([l, p.I18N.NAMES[l]]).toEqual([l, root.PiaynLocales[l]["lang.name"]]);
      expect(p.I18N.nameOf(l)).toBe(p.I18N.NAMES[l]); // only ko is loaded here
    }
    expect(Object.keys(p.I18N.NAMES)).toEqual([...I18N_LOCALES]);
  });

  test("init: the saved language's dictionary missing: the page starts in one it has, fetches it, switches when it comes; the cookie says the choice", async () => {
    const p = page(["ko"], { stored: "en" });
    expect(p.I18N.init()).toBe("ko");
    expect(p.added.map((s) => s.src)).toEqual(["/assets/i18n/en.x.js"]);
    expect(p.cookies).toEqual(["piayn-lang=en; Path=/; Max-Age=31536000; SameSite=Lax"]);
    const ready = p.I18N.ready();
    expect(p.I18N.locale()).toBe("ko");
    p.arrive("en");
    expect(await ready).toBe(true);
    expect([p.I18N.locale(), p.root.document.documentElement.lang, p.changes, p.I18N.t("login.submit")]).toEqual(["en", "en", ["en"], "Sign in"]);
    // nothing saved by init (the browser's languages may change later), and the cookie is not written again
    const q = page(["ja"], { languages: ["ja-JP"], cookie: "piayn-lang=ja" });
    expect([q.I18N.init(), q.added.length, q.cookies, q.root.localStorage.getItem("piayn-lang")]).toEqual(["ja", 0, [], null]);
    expect(await q.I18N.ready()).toBe(true);
    // a page without ko starts in the first one it has
    const z = page(["zh-CN"], { stored: "ja" });
    expect(z.I18N.init()).toBe("zh-CN");
    expect(z.added.map((s) => s.src)).toEqual(["/assets/i18n/ja.x.js"]);
  });

  test("setLocale: a loaded dictionary switches at once; a missing one when it comes, saved then; the latest pick wins", async () => {
    const p = page(["ko", "en"]);
    p.I18N.init();
    expect(p.I18N.setLocale("en")).toBe(true);
    expect([p.I18N.locale(), p.root.localStorage.getItem("piayn-lang"), p.cookies.at(-1)]).toEqual(["en", "en", "piayn-lang=en; Path=/; Max-Age=31536000; SameSite=Lax"]);
    expect(await p.I18N.ready()).toBe(true);
    // ja is fetched; ko picked meanwhile (loaded: at once); ja arriving late does not switch
    expect(p.I18N.setLocale("ja")).toBe(true);
    const ja = p.I18N.ready();
    expect(p.I18N.locale()).toBe("en");
    p.I18N.setLocale("ko");
    expect(p.I18N.locale()).toBe("ko");
    p.arrive("ja");
    expect(await ja).toBe(false);
    expect([p.I18N.locale(), p.root.localStorage.getItem("piayn-lang"), p.changes]).toEqual(["ko", "ko", ["en", "ko"]]);
    // two missing ones: the later pick wins whichever comes first; a dictionary loaded once is not fetched again
    const q = page(["ko"]);
    q.I18N.init();
    q.I18N.setLocale("en");
    const en = q.I18N.ready();
    q.I18N.setLocale("zh-CN");
    const zh = q.I18N.ready();
    q.arrive("zh-CN");
    expect(await zh).toBe(true);
    q.arrive("en");
    expect([await en, q.I18N.locale(), q.changes]).toEqual([false, "zh-CN", ["zh-CN"]]);
    q.I18N.setLocale("en");
    expect([q.I18N.locale(), q.added.length]).toEqual(["en", 2]);
    // not persisted: neither localStorage nor the cookie
    const r = page(["ko"]);
    r.I18N.init();
    const before = r.cookies.length;
    r.I18N.setLocale("ja", { persist: false });
    r.arrive("ja");
    expect(await r.I18N.ready()).toBe(true);
    expect([r.I18N.locale(), r.root.localStorage.getItem("piayn-lang"), r.cookies.length]).toEqual(["ja", null, before]);
  });

  test("a dictionary that cannot be fetched: the language stays, nothing saved; a later pick fetches it again", async () => {
    const p = page(["ko"]);
    p.I18N.init();
    const saved = p.cookies.length;
    p.I18N.setLocale("ja");
    p.arrive("ja", false);
    expect(await p.I18N.ready()).toBe(false);
    expect([p.I18N.locale(), p.root.localStorage.getItem("piayn-lang"), p.cookies.length, p.changes]).toEqual(["ko", null, saved, []]);
    p.I18N.setLocale("ja");
    expect(p.added.length).toBe(2);
    p.arrive("ja");
    expect([await p.I18N.ready(), p.I18N.locale()]).toEqual([true, "ja"]);
    // a script that loads but registers nothing counts as failed
    const q = page(["ko"]);
    q.I18N.init();
    q.I18N.setLocale("en");
    q.added[0]!.onload!();
    expect([await q.I18N.ready(), q.I18N.locale()]).toEqual([false, "ko"]);
  });

  test("app.js: a pick in a picker puts every picker back on the shown language when its dictionary did not come; boot waits for ready()", async () => {
    const app = appSource();
    let locale = "ko", answer: (ok: boolean) => void = () => {};
    const I18N = {
      LOCALES: [...I18N_LOCALES], nameOf: (c: string) => c, locale: () => locale,
      setLocale: () => true, ready: () => new Promise<boolean>((r) => { answer = r; }),
    };
    const sel = () => ({ options: [] as any[], value: "", append(o: any) { this.options.push(o); } });
    const pickers = [sel(), sel()];
    const document = { querySelectorAll: (s: string) => (s === "#login .lang-select" ? pickers : []) }; // (the login card's: Settings > General's is React since Stage 8.7g, tests/web-general.test.tsx)
    const el = (_t: string, _c: string, text: string) => ({ text });
    const pickLang = new Function("I18N", "document", "el", `${fnBody(app, "syncLangPickers")}\n}\n${fnBody(app, "pickLang")}\n}\nreturn [syncLangPickers, pickLang];`)(I18N, document, el);
    pickLang[0]();
    expect(pickers.map((p) => [p.value, p.options.length])).toEqual([["ko", 4], ["ko", 4]]);
    pickers[0]!.value = "ja";
    pickLang[1](pickers[0]);
    expect(pickers[0]!.value).toBe("ja"); // until the answer
    answer(false);
    await tick();
    expect(pickers.map((p) => p.value)).toEqual(["ko", "ko"]);
    // the boot: /api/me asked first, the screen after the dictionary (or its failure)
    const boot = app.slice(app.lastIndexOf("\nqueueMicrotask(async () => {"));
    expect(boot.indexOf('fetch("/api/me"')).toBeLessThan(boot.indexOf("await Promise.all([I18N.ready(), window.PiaynBridge.ready]);"));
    expect(boot.indexOf("await Promise.all([I18N.ready(), window.PiaynBridge.ready]);")).toBeLessThan(boot.indexOf("showApp()"));
    expect(boot.indexOf("await Promise.all([I18N.ready(), window.PiaynBridge.ready]);")).toBeLessThan(boot.indexOf("showLogin()"));
  });
});

// The server's side (Stage 5.7t3, D309; src/static.ts pageLocale / loadStatic): one page per language, carrying that
// language's dictionary only, picked by the piayn-lang cookie, else Accept-Language (by q, mapped as i18n.js normalize
// maps), else ko; Vary: Accept-Encoding, Cookie, Accept-Language; each page its own ETag.
describe("the page's dictionary (Stage 5.7t3, D309)", () => {
  test("pageLocale: the cookie when it names a language, else Accept-Language by q, else ko; normalize as i18n.js's", () => {
    const cases: [string | null, string | null, string][] = [
      [null, null, "ko"], ["", "", "ko"],
      ["piayn-lang=en", "ja", "en"], ["a=1; piayn-lang=zh-CN; b=2", null, "zh-CN"], ["piayn_session=x;piayn-lang=ja", "en", "ja"],
      ["piayn-lang=fr", "ja-JP,ja;q=0.9", "ja"], ["piayn-lang=EN", null, "ko"], ["piayn-lang=", "en", "en"], ["xpiayn-lang=en", null, "ko"],
      [null, "fr-CH, fr;q=0.9, en;q=0.8, de;q=0.7, *;q=0.5", "en"], [null, "en;q=0.5, ja;q=0.8", "ja"], [null, "ja;q=0, en", "en"],
      [null, "*", "ko"], [null, "zh-Hant-TW", "zh-CN"], [null, "en;q=abc, ja", "ja"], [null, "en;q=2, ja;q=1", "ja"], [null, "de, fr", "ko"],
      [null, "EN-gb;Q=0.9, ko;q=0.1", "en"], [null, `${"x,".repeat(40)}en`, "ko"], // the first 32 tags only
    ];
    for (const [cookie, al, want] of cases) expect([cookie, al, pageLocale(cookie, al)]).toEqual([cookie, al, want]);
    const root: any = {};
    new Function("window", publicSource("i18n.js"))(root);
    for (const tag of ["ko-KR", "EN-gb", "ja", "zh-TW", "zh-Hans-CN", "zh", "fr", "", "  en  ", "en_US", "x-klingon", "*", "koko", "zh_CN"])
      expect([tag, normalizeLocale(tag)]).toEqual([tag, root.PiaynI18n.normalize(tag)]);
  });

  test("one page per language: its own dictionary's tag only, all four on i18n.js's tag; Vary; each page its own ETag; a 304 for the page asked", async () => {
    const serve = loadStatic(join(ROOT, "public"));
    const get = (headers: Record<string, string>, path = "/") => serve(new Request(`http://x${path}`, { headers }), path)!;
    const etags = new Set<string>();
    for (const l of I18N_LOCALES) {
      const r = get({ cookie: `piayn-lang=${l}` });
      const html = await r.text();
      const dicts = [...html.matchAll(/<script src="\/assets\/i18n\/([\w-]+)\.[0-9a-f]{12}\.js" defer>/g)].map((m) => m[1]);
      expect([l, dicts]).toEqual([l, [l]]);
      expect(html).toMatch(/<script src="\/assets\/i18n\.[0-9a-f]{12}\.js" data-ko="\/assets\/i18n\/ko\.[0-9a-f]{12}\.js" data-en="\/assets\/i18n\/en\.[0-9a-f]{12}\.js" data-ja="\/assets\/i18n\/ja\.[0-9a-f]{12}\.js" data-zh-cn="\/assets\/i18n\/zh-CN\.[0-9a-f]{12}\.js" defer>/);
      expect([l, r.headers.get("vary"), r.headers.get("cache-control")]).toEqual([l, "Accept-Encoding, Cookie, Accept-Language", "no-cache"]);
      etags.add(r.headers.get("etag")!);
      // /index.html is the same page
      expect(await get({ cookie: `piayn-lang=${l}` }, "/index.html").text()).toBe(html);
    }
    expect(etags.size).toBe(4);
    const ko = get({}).headers.get("etag")!, en = get({ "accept-language": "en-US" }).headers.get("etag")!;
    expect(ko).not.toBe(en);
    expect(get({ "if-none-match": ko }).status).toBe(304);
    expect(get({ "if-none-match": ko, cookie: "piayn-lang=en" }).status).toBe(200); // another language's page: not the one cached
    expect(get({ "if-none-match": en, "accept-language": "en" }).status).toBe(304);
    // a script asset does not vary by language
    const url = /\/assets\/app\.[0-9a-f]{12}\.js/.exec(await get({}).text())![0];
    expect(get({}, url).headers.get("vary")).toBe("Accept-Encoding");
  });
});
