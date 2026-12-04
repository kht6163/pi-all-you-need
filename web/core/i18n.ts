// The UI's translations (Stage 8.8n, D432; was public/i18n.js, a classic script): the runtime (t(key, params), the
// active locale, setLocale, data-i18n* applied to the DOM) and the React side's useT / useLocale (Stage 8.1d, D415).
// Dictionaries are plain scripts that register themselves in globalThis.PiaynLocales; the dictionary format is
// documented at the top of public/i18n/ko.js (the source locale). With a web build each dictionary is served in two
// parts (src/web-build.ts dictParts): the first part, the keys of the first screen's code, is on the language's page
// (D309: the page names its own language's only); the rest comes after boot, when the page is idle, and a lazy chunk
// waits for it (dictRest(), web/core/chunk.ts). A locale picked whose parts are not loaded yet is fetched (both
// parts; the URLs are on the page's <meta id="i18n">, data-<locale> and data-<locale>-rest) and the locale switches
// when they have come (the latest pick wins). Without a build the page carries the whole dictionary (no -rest URL).
// The choice is kept in localStorage and in a cookie of the same name (the server picks the page's dictionary by it).
// DOM-only: text goes in as textContent / attribute values, never HTML.
// installI18n(root) makes the global window.PiaynI18n (the vanilla app, web/lib and the e2e read it; P3 moves the
// e2e's to the test window): lib.js runs it first (web/core/i18n-page.ts, before app.js), so the module bundle and
// lib.js share one runtime; this module's t / useT read that global. Under bun (the unit tests: no document, no
// navigator.languages, no localStorage) everything that touches those is guarded, and the locale stays the source
// locale (ko) until init() or setLocale() picks another.
import { useSyncExternalStore } from "react";
import { i18nApi } from "./globals.ts";

const SOURCE = "ko";
/** Supported locales, in picker order (= src/static.ts I18N_LOCALES). */
const LOCALES = ["ko", "en", "ja", "zh-CN"];
const STORE_KEY = "piayn-lang";
/** Each locale's own name (the picker shows it before its dictionary is loaded; = its dictionary's "lang.name"). */
const NAMES: Record<string, string> = { ko: "한국어", en: "English", ja: "日本語", "zh-CN": "简体中文" };
/** A key every first part (and every whole dictionary) has: the locale's first part is registered. */
const FIRST_MARK = "lang.name";

type Dict = Record<string, string>;
type Params = Record<string, unknown> | undefined;
type ScriptEl = { src: string; onload: (() => void) | null; onerror: (() => void) | null };
/** What the runtime reads of its global object (window, or a test's fake page). */
export type I18nRoot = {
  PiaynLocales?: Record<string, Dict>;
  PiaynI18n?: unknown;
  document?: any;
  localStorage?: { getItem(k: string): string | null; setItem(k: string, v: string): void };
  navigator?: { languages?: readonly string[]; language?: string };
  console?: { error(...a: unknown[]): void };
  addEventListener?: (type: string, f: () => void, o?: { once?: boolean }) => void;
  requestIdleCallback?: (f: () => void, o?: { timeout: number }) => unknown;
  setTimeout?: (f: () => void, ms: number) => unknown;
};

const own = (o: object | undefined, k: string): boolean => !!o && Object.prototype.hasOwnProperty.call(o, k);

/** One supported locale for a BCP 47 tag ("ko-KR" -> "ko", "zh-TW" / "zh-Hans" -> "zh-CN", "en-GB" -> "en"), or "". */
function normalize(tag: unknown): string {
  const t = String(tag || "").trim().toLowerCase();
  if (!t) return "";
  const base = t.split(/[-_]/)[0];
  if (base === "ko") return "ko";
  if (base === "en") return "en";
  if (base === "ja") return "ja";
  if (base === "zh") return "zh-CN";
  return "";
}
/** The first supported locale of a navigator.languages-like list; the source locale when none matches. */
function detect(langs: unknown): string {
  for (const l of Array.isArray(langs) ? langs : []) { const n = normalize(l); if (n) return n; }
  return SOURCE;
}
/**
 * Finds the end of a "{...}" group starting at text[i] === "{" (nested braces counted), or -1. Linear in the group.
 */
function groupEnd(text: string, i: number): number {
  let depth = 0;
  for (let k = i; k < text.length; k++) {
    if (text[k] === "{") depth++;
    else if (text[k] === "}" && --depth === 0) return k;
  }
  return -1;
}
/** Native name of a locale for the picker (Stage 5.7t2: a fixed list, its dictionary may not be loaded). */
const nameOf = (code: string): string => (own(NAMES, code) ? NAMES[code]! : code);

/** Makes root.PiaynI18n (the page's runtime); with a page (root.document.documentElement), init() applies it now. */
export function installI18n(root: I18nRoot) {
  let locale = SOURCE;
  const listeners: ((l: string) => void)[] = [];
  const dicts = (): Record<string, Dict> => root.PiaynLocales || {};
  /** The page's <meta id="i18n"> (its data-<locale> and data-<locale>-rest attributes name the parts' URLs). */
  const meta = (): { getAttribute(a: string): string | null } | null => {
    try { return root.document?.getElementById?.("i18n") ?? null; } catch { return null; }
  };
  const url = (n: string, part: "" | "-rest") => meta()?.getAttribute(`data-${n.toLowerCase()}${part}`) || "";

  function stored(): string { try { return normalize(root.localStorage && root.localStorage.getItem(STORE_KEY)); } catch { return ""; } }
  function browserLangs(): readonly string[] {
    const n = root.navigator;
    if (!n) return [];
    return Array.isArray(n.languages) && n.languages.length ? n.languages : n.language ? [n.language] : [];
  }
  /** The raw dictionary value: active locale, then the source locale, then undefined. */
  function lookup(key: string): string | undefined {
    const d = dicts();
    if (own(d[locale], key)) return d[locale]![key];
    if (own(d[SOURCE], key)) return d[SOURCE]![key];
    return undefined;
  }

  const nfCache = new Map<string, Intl.NumberFormat>(), prCache = new Map<string, Intl.PluralRules>();
  const dtfCache = new Map<string, Intl.DateTimeFormat>(), rtfCache = new Map<string, Intl.RelativeTimeFormat>();
  const cached = <V>(map: Map<string, V>, key: string, make: () => V): V => { let v = map.get(key); if (!v) { v = make(); map.set(key, v); } return v; };
  /** 1234567 -> "1,234,567" in the active locale (falls back to plain grouping without Intl). */
  function number(n: unknown): string {
    const v = Number(n);
    if (!Number.isFinite(v)) return String(n);
    try { return cached(nfCache, locale, () => new Intl.NumberFormat(locale)).format(v); } catch { return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  }
  function pluralCat(n: number): string {
    try { return cached(prCache, locale, () => new Intl.PluralRules(locale)).select(Number(n)); } catch { return "other"; }
  }
  /** Date / time with Intl.DateTimeFormat options (formatter cached per locale and options). */
  function dateTime(d: Date | number, opts?: Intl.DateTimeFormatOptions): string {
    const k = `${locale}|${JSON.stringify(opts)}`;
    return cached(dtfCache, k, () => new Intl.DateTimeFormat(locale, opts)).format(d);
  }
  /** "5 minutes ago": Intl.RelativeTimeFormat (numeric always) for a negative or positive count of a unit. */
  function relative(n: number, unit: Intl.RelativeTimeFormatUnit): string {
    return cached(rtfCache, locale, () => new Intl.RelativeTimeFormat(locale, { numeric: "always" })).format(n, unit);
  }

  const fmtParam = (v: unknown) => (typeof v === "number" ? number(v) : String(v));
  /** "{count, plural, one {# file} other {# files}}" -> the form for params.count ("#" = the formatted count). */
  function plural(body: string, params: Params): string | null {
    const m = /^\s*(\w+)\s*,\s*plural\s*,/.exec(body);
    if (!m) return null;
    const n = Number(params ? params[m[1]!] : NaN);
    const forms: Record<string, string> = {};
    let i = m[0].length;
    while (i < body.length) {
      const sel = /\s*(=\d+|zero|one|two|few|many|other)\s*\{/y;
      sel.lastIndex = i;
      const s = sel.exec(body);
      if (!s) break;
      const open = sel.lastIndex - 1, close = groupEnd(body, open);
      if (close < 0) break;
      forms[s[1]!] = body.slice(open + 1, close);
      i = close + 1;
    }
    const form = own(forms, `=${n}`) ? forms[`=${n}`] : own(forms, pluralCat(n)) ? forms[pluralCat(n)] : forms.other;
    if (form === undefined) return null;
    return interpolate(form.replace(/#/g, Number.isFinite(n) ? number(n) : "#"), params);
  }
  /** {name} -> params.name (numbers formatted for the locale); plural groups resolved; unknown names left as they are. */
  function interpolate(text: string, params?: Params): string {
    let out = "", i = 0;
    while (i < text.length) {
      const c = text[i];
      if (c !== "{") { out += c; i++; continue; }
      const end = groupEnd(text, i);
      if (end < 0) { out += text.slice(i); break; }
      const body = text.slice(i + 1, end);
      if (/^\s*\w+\s*,\s*plural\s*,/.test(body)) { const p = plural(body, params); out += p === null ? text.slice(i, end + 1) : p; }
      else {
        const name = body.trim();
        out += /^\w+$/.test(name) && params && own(params, name) && params[name] !== undefined && params[name] !== null ? fmtParam(params[name]) : text.slice(i, end + 1);
      }
      i = end + 1;
    }
    return out;
  }
  /** The text for key in the active locale (falling back to ko, then to the key itself), with params filled in. */
  function t(key: string, params?: Params): string {
    const v = lookup(key);
    return typeof v === "string" ? interpolate(v, params) : key;
  }
  /** Whether a key exists in the source dictionary. */
  const has = (key: string) => typeof lookup(key) === "string";

  /**
   * Applies the data-i18n* attributes under el: data-i18n (textContent; an element with [data-slot] children keeps
   * them and gets text around them: "{path}" in the text is the child with data-slot="path"), data-i18n-placeholder,
   * data-i18n-title, data-i18n-aria-label (attributes).
   */
  function applyDom(el: any): void {
    if (!el || typeof el.querySelectorAll !== "function") return;
    for (const n of el.querySelectorAll("[data-i18n]")) {
      const slots = n.querySelectorAll("[data-slot]");
      if (!slots.length) { const v = t(n.dataset.i18n); if (n.textContent !== v) n.textContent = v; continue; }
      const byName = new Map<string, unknown>([...slots].map((s: any) => [s.dataset.slot, s]));
      const parts: unknown[] = [], found = lookup(n.dataset.i18n), raw: string = typeof found === "string" ? found : n.dataset.i18n;
      let last = 0;
      for (const m of raw.matchAll(/\{(\w+)\}/g)) {
        if (!byName.has(m[1]!)) continue;
        parts.push(raw.slice(last, m.index), byName.get(m[1]!));
        last = m.index! + m[0].length;
      }
      parts.push(raw.slice(last));
      n.replaceChildren(...parts.filter((p) => p !== ""));
    }
    for (const [attr, data] of [["placeholder", "i18nPlaceholder"], ["title", "i18nTitle"], ["aria-label", "i18nAriaLabel"]] as const) {
      for (const n of el.querySelectorAll(`[data-i18n-${attr}]`)) n.setAttribute(attr, t(n.dataset[data]));
    }
  }

  function setHtmlLang(): void { try { if (root.document && root.document.documentElement) root.document.documentElement.lang = locale; } catch {} }
  /** (Stage 5.7t2) The cookie the server picks the page's dictionary by (the same name as the localStorage key; a year). */
  function cookie(n: string): void {
    try { if (root.document && !String(root.document.cookie).split("; ").includes(`${STORE_KEY}=${n}`)) root.document.cookie = `${STORE_KEY}=${n}; Path=/; Max-Age=31536000; SameSite=Lax`; } catch {}
  }
  /** Keeps a pick: localStorage and the cookie. */
  function remember(n: string): void {
    try { root.localStorage && root.localStorage.setItem(STORE_KEY, n); } catch {}
    cookie(n);
  }
  /** A script's load: true when it ran (`check` then says whether it registered what it should). */
  function script(src: string): Promise<boolean> {
    return new Promise((done) => {
      const s = root.document.createElement("script") as ScriptEl;
      s.src = src;
      s.onload = () => done(true);
      s.onerror = () => done(false);
      root.document.head.append(s);
    });
  }
  // locale -> the promise of a part's script (dropped when it failed: a later pick or dictRest tries again)
  const loadingFirst: Record<string, Promise<boolean>> = {}, loadingRest: Record<string, Promise<boolean>> = {};
  const restDone = new Set<string>();
  /** Locale n's first part (or its whole dictionary) is registered. */
  const firstHere = (n: string) => own(dicts()[n], FIRST_MARK);
  /** (Stage 5.7t2) Loads locale n's first part (its URL from the page's meta): true once it is registered. */
  function loadFirst(n: string): Promise<boolean> {
    if (firstHere(n)) return Promise.resolve(true);
    const src = url(n, "");
    if (!src || !root.document) return Promise.resolve(false);
    return (loadingFirst[n] ??= script(src).then((ran) => {
      const ok = ran && firstHere(n);
      if (!ok) delete loadingFirst[n];
      return ok;
    }));
  }
  /**
   * (Stage 8.8n) Loads locale n's rest (the keys not on the first screen): true once it is merged; true at once when
   * the page names no rest for n (a whole dictionary: no build, or a test's page).
   */
  function loadRest(n: string): Promise<boolean> {
    if (restDone.has(n)) return Promise.resolve(true);
    const src = url(n, "-rest");
    if (!src) return Promise.resolve(true);
    if (!root.document) return Promise.resolve(false);
    return (loadingRest[n] ??= script(src).then((ran) => {
      if (ran) restDone.add(n);
      else delete loadingRest[n];
      return ran;
    }));
  }
  /** Both parts of locale n. */
  const load = (n: string) => Promise.all([loadFirst(n), loadRest(n)]).then(([a, b]) => a && b);
  /** Switches to locale n (its dictionary there): <html lang>, the DOM, the listeners when it changed. */
  function apply(n: string, persist: boolean): void {
    const changed = n !== locale;
    locale = n;
    if (persist) remember(n);
    setHtmlLang();
    if (root.document) applyDom(root.document);
    if (changed) for (const f of listeners.slice()) { try { f(n); } catch (e) { root.console?.error(e); } }
  }
  /** Both parts of n are here (a locale switches to them at once). */
  const whole = (n: string) => firstHere(n) && (restDone.has(n) || !url(n, "-rest"));
  let seq = 0, pending: Promise<boolean> = Promise.resolve(true);
  /**
   * Switch the locale (normalized; unsupported tags are ignored: false), remember it, update <html lang> and the DOM,
   * notify. A locale whose parts are not loaded yet (Stage 5.7t2, D309; 8.8n both parts) switches when they have come;
   * until then the page stays as it is, and only the latest pick switches (a quick pick and pick back is not undone by
   * the first one arriving late). One that cannot be loaded leaves the locale as it is. ready(): that pick's promise
   * (true: switched).
   */
  function setLocale(tag: unknown, opts?: { persist?: boolean }): boolean {
    const n = normalize(tag);
    if (!n) return false;
    const my = ++seq, persist = !(opts && opts.persist === false);
    if (whole(n)) { pending = Promise.resolve(true); apply(n, persist); return true; }
    pending = load(n).then((ok) => { if (!ok || my !== seq) return false; apply(n, persist); return true; });
    return true;
  }
  /** (Stage 8.8n) The page's idle time: the rest of the locale's dictionary is fetched then. */
  function whenIdle(f: () => void): void {
    const later = () => (root.requestIdleCallback ? root.requestIdleCallback(f, { timeout: 2000 }) : root.setTimeout?.(f, 0));
    if (root.document?.readyState === "complete" || !root.addEventListener) later();
    else root.addEventListener("load", later, { once: true });
  }
  /**
   * The saved choice, else the browser's languages; applies the static texts. Called once when the runtime is made on
   * a page. When that locale's first part is not on the page (Stage 5.7t2), the page starts in one that is and switches
   * when both parts come (app.js shows the page after ready()). The choice goes in the cookie too. The rest of the
   * page's locale comes when the page is idle (a lazy chunk asks for it sooner: rest()).
   */
  function init(): string {
    const want = stored() || detect(browserLangs());
    const LOCALES_HERE = LOCALES.filter(firstHere);
    locale = firstHere(want) ? want : firstHere(SOURCE) ? SOURCE : LOCALES_HERE[0] || want;
    cookie(want);
    setHtmlLang();
    if (root.document) applyDom(root.document);
    if (want !== locale) setLocale(want, { persist: false });
    if (root.document) whenIdle(() => { void loadRest(locale); });
    return locale;
  }

  const api = {
    SOURCE, LOCALES, STORE_KEY, NAMES, t, has, interpolate, normalize, detect, init, setLocale, applyDom, nameOf, number, dateTime, relative,
    locale: () => locale,
    ready: () => pending,
    onChange: (f: (l: string) => void) => { listeners.push(f); },
    /** (Stage 8.8n) The active locale's whole dictionary: true once its rest is here (false: it could not be fetched). */
    rest: () => loadRest(locale),
  };
  root.PiaynI18n = api;
  if (root.document && root.document.documentElement) init();
  return api;
}

const subs = new Set<() => void>();
let hooked: object | null = null; // the PiaynI18n we registered with (a test may install a new one)

function hook(): void {
  const I = i18nApi();
  if (!I || hooked === I) return;
  hooked = I;
  // PiaynI18n keeps its listeners for the page's life: one listener here, fanned out to the components
  I.onChange(() => { for (const f of [...subs]) f(); });
}

function subscribe(f: () => void): () => void {
  hook();
  subs.add(f);
  return () => { subs.delete(f); };
}

const locale = (): string => i18nApi()?.locale() ?? "";

/** t(key, params) in the current language (the key itself when PiaynI18n is missing). */
export function t(key: string, params?: Record<string, unknown>): string {
  const I = i18nApi();
  return I ? I.t(key, params) : key;
}

/** t, re-rendering the component on a language switch. */
export function useT(): typeof t {
  useSyncExternalStore(subscribe, locale, locale);
  return t;
}

/** The current locale, re-rendering on a switch. */
export function useLocale(): string {
  return useSyncExternalStore(subscribe, locale, locale);
}

/**
 * (Stage 8.8n, D432) The rest of the active language's dictionary (the keys not on the first screen): a lazy chunk
 * waits for it before it draws (web/core/chunk.ts). Resolves when it is here, or could not be fetched, or there is no
 * runtime.
 */
export function dictRest(): Promise<unknown> {
  return i18nApi()?.rest?.() ?? Promise.resolve(true);
}
