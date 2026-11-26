// piayn i18n runtime: t(key, params), the active locale, setLocale, and data-i18n* attributes applied to the DOM.
// Dictionaries are plain scripts (public/i18n/<locale>.js) that register themselves in globalThis.PiaynLocales; the
// dictionary format is documented at the top of public/i18n/ko.js (the source locale). index.html loads the ones the
// page starts with; one not loaded yet is fetched when it is picked (Stage 5.7t2, D309: its script's URL is on this
// script's tag, data-<locale>), and the locale switches when it has come (the latest pick wins); the order of the
// scripts does not matter, because lookups go through PiaynLocales at call time. The choice is kept in localStorage and
// in a cookie of the same name (the server picks the page's dictionary by it). DOM-only: text goes in as textContent /
// attribute values, never HTML.
// Loaded under bun by the unit tests too (no document, no navigator.languages, no localStorage): everything that touches
// those is guarded, and the locale stays the source locale (ko) until init() or setLocale() picks another.
"use strict";
(function (root) {
  const SOURCE = "ko";
  /** Supported locales, in picker order. */
  const LOCALES = ["ko", "en", "ja", "zh-CN"];
  const STORE_KEY = "piayn-lang";
  /** Each locale's own name (the picker shows it before its dictionary is loaded; = its dictionary's "lang.name"). */
  const NAMES = { ko: "한국어", en: "English", ja: "日本語", "zh-CN": "简体中文" };
  let locale = SOURCE;
  const listeners = [];
  const dicts = () => root.PiaynLocales || {};
  const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
  /** This script's tag (its data-<locale> attributes name the dictionaries' URLs), when there is a page. */
  const runtimeTag = root.document ? root.document.currentScript || root.document.querySelector("script[data-ko]") : null;

  /** One supported locale for a BCP 47 tag ("ko-KR" -> "ko", "zh-TW" / "zh-Hans" -> "zh-CN", "en-GB" -> "en"), or "". */
  function normalize(tag) {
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
  function detect(langs) {
    for (const l of Array.isArray(langs) ? langs : []) { const n = normalize(l); if (n) return n; }
    return SOURCE;
  }
  function stored() { try { return normalize(root.localStorage && root.localStorage.getItem(STORE_KEY)); } catch { return ""; } }
  function browserLangs() {
    const n = root.navigator;
    if (!n) return [];
    return Array.isArray(n.languages) && n.languages.length ? n.languages : n.language ? [n.language] : [];
  }

  /** The raw dictionary value: active locale, then the source locale, then undefined. */
  function lookup(key) {
    const d = dicts();
    if (own(d[locale], key)) return d[locale][key];
    if (own(d[SOURCE], key)) return d[SOURCE][key];
    return undefined;
  }

  const nfCache = new Map(), prCache = new Map(), dtfCache = new Map(), rtfCache = new Map();
  const cached = (map, key, make) => { let v = map.get(key); if (!v) { v = make(); map.set(key, v); } return v; };
  /** 1234567 -> "1,234,567" in the active locale (falls back to plain grouping without Intl). */
  function number(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return String(n);
    try { return cached(nfCache, locale, () => new Intl.NumberFormat(locale)).format(v); } catch { return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  }
  function pluralCat(n) {
    try { return cached(prCache, locale, () => new Intl.PluralRules(locale)).select(Number(n)); } catch { return "other"; }
  }
  /** Date / time with Intl.DateTimeFormat options (formatter cached per locale and options). */
  function dateTime(d, opts) {
    const k = `${locale}|${JSON.stringify(opts)}`;
    return cached(dtfCache, k, () => new Intl.DateTimeFormat(locale, opts)).format(d);
  }
  /** "5 minutes ago": Intl.RelativeTimeFormat (numeric always) for a negative or positive count of a unit. */
  function relative(n, unit) {
    return cached(rtfCache, locale, () => new Intl.RelativeTimeFormat(locale, { numeric: "always" })).format(n, unit);
  }

  const fmtParam = (v) => (typeof v === "number" ? number(v) : String(v));
  /**
   * Finds the end of a "{...}" group starting at text[i] === "{" (nested braces counted), or -1. Linear in the group.
   */
  function groupEnd(text, i) {
    let depth = 0;
    for (let k = i; k < text.length; k++) {
      if (text[k] === "{") depth++;
      else if (text[k] === "}" && --depth === 0) return k;
    }
    return -1;
  }
  /** "{count, plural, one {# file} other {# files}}" -> the form for params.count ("#" = the formatted count). */
  function plural(body, params) {
    const m = /^\s*(\w+)\s*,\s*plural\s*,/.exec(body);
    if (!m) return null;
    const n = Number(params ? params[m[1]] : NaN);
    const forms = {};
    let i = m[0].length;
    while (i < body.length) {
      const sel = /\s*(=\d+|zero|one|two|few|many|other)\s*\{/y;
      sel.lastIndex = i;
      const s = sel.exec(body);
      if (!s) break;
      const open = sel.lastIndex - 1, close = groupEnd(body, open);
      if (close < 0) break;
      forms[s[1]] = body.slice(open + 1, close);
      i = close + 1;
    }
    const form = own(forms, `=${n}`) ? forms[`=${n}`] : own(forms, pluralCat(n)) ? forms[pluralCat(n)] : forms.other;
    if (form === undefined) return null;
    return interpolate(form.replace(/#/g, Number.isFinite(n) ? number(n) : "#"), params);
  }
  /** {name} -> params.name (numbers formatted for the locale); plural groups resolved; unknown names left as they are. */
  function interpolate(text, params) {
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
  function t(key, params) {
    const v = lookup(key);
    return typeof v === "string" ? interpolate(v, params) : key;
  }
  /** Whether a key exists in the source dictionary. */
  const has = (key) => typeof lookup(key) === "string";

  /**
   * Applies the data-i18n* attributes under el: data-i18n (textContent; an element with [data-slot] children keeps
   * them and gets text around them: "{path}" in the text is the child with data-slot="path"), data-i18n-placeholder,
   * data-i18n-title, data-i18n-aria-label (attributes).
   */
  function applyDom(el) {
    if (!el || typeof el.querySelectorAll !== "function") return;
    for (const n of el.querySelectorAll("[data-i18n]")) {
      const slots = n.querySelectorAll("[data-slot]");
      if (!slots.length) { const v = t(n.dataset.i18n); if (n.textContent !== v) n.textContent = v; continue; }
      const byName = new Map([...slots].map((s) => [s.dataset.slot, s]));
      const parts = [], raw = typeof lookup(n.dataset.i18n) === "string" ? lookup(n.dataset.i18n) : n.dataset.i18n;
      let last = 0;
      for (const m of raw.matchAll(/\{(\w+)\}/g)) {
        if (!byName.has(m[1])) continue;
        parts.push(raw.slice(last, m.index), byName.get(m[1]));
        last = m.index + m[0].length;
      }
      parts.push(raw.slice(last));
      n.replaceChildren(...parts.filter((p) => p !== ""));
    }
    for (const [attr, data] of [["placeholder", "i18nPlaceholder"], ["title", "i18nTitle"], ["aria-label", "i18nAriaLabel"]]) {
      const sel = `[data-i18n-${attr}]`;
      for (const n of el.querySelectorAll(sel)) n.setAttribute(attr, t(n.dataset[data]));
    }
  }

  function setHtmlLang() { try { if (root.document && root.document.documentElement) root.document.documentElement.lang = locale; } catch {} }
  /** (Stage 5.7t2) The cookie the server picks the page's dictionary by (the same name as the localStorage key; a year). */
  function cookie(n) {
    try { if (root.document && !root.document.cookie.split("; ").includes(`${STORE_KEY}=${n}`)) root.document.cookie = `${STORE_KEY}=${n}; Path=/; Max-Age=31536000; SameSite=Lax`; } catch {}
  }
  /** Keeps a pick: localStorage and the cookie. */
  function remember(n) {
    try { root.localStorage && root.localStorage.setItem(STORE_KEY, n); } catch {}
    cookie(n);
  }
  const loading = {}; // locale -> the promise of its dictionary's script (dropped when it failed: a later pick tries again)
  /** (Stage 5.7t2) Loads locale n's dictionary (its script's URL from this script's tag): true once it is registered. */
  function load(n) {
    if (own(dicts(), n)) return Promise.resolve(true);
    const url = runtimeTag && runtimeTag.getAttribute(`data-${n.toLowerCase()}`);
    if (!url || !root.document) return Promise.resolve(false);
    return (loading[n] ??= new Promise((done) => {
      const s = root.document.createElement("script");
      s.src = url;
      s.onload = () => done(own(dicts(), n));
      s.onerror = () => done(false);
      root.document.head.append(s);
    }).then((ok) => { if (!ok) delete loading[n]; return ok; }));
  }
  /** Switches to locale n (its dictionary there): <html lang>, the DOM, the listeners when it changed. */
  function apply(n, persist) {
    const changed = n !== locale;
    locale = n;
    if (persist) remember(n);
    setHtmlLang();
    if (root.document) applyDom(root.document);
    if (changed) for (const f of listeners.slice()) { try { f(n); } catch (e) { if (root.console) root.console.error(e); } }
  }
  let seq = 0, pending = Promise.resolve(true);
  /**
   * Switch the locale (normalized; unsupported tags are ignored: false), remember it, update <html lang> and the DOM,
   * notify. A locale whose dictionary is not loaded yet (Stage 5.7t2, D309) switches when it has come; until then the
   * page stays as it is, and only the latest pick switches (a quick pick and pick back is not undone by the first one
   * arriving late). One that cannot be loaded leaves the locale as it is. ready(): that pick's promise (true: switched).
   */
  function setLocale(tag, opts) {
    const n = normalize(tag);
    if (!n) return false;
    const my = ++seq, persist = !(opts && opts.persist === false);
    if (own(dicts(), n)) { pending = Promise.resolve(true); apply(n, persist); return true; }
    pending = load(n).then((ok) => { if (!ok || my !== seq) return false; apply(n, persist); return true; });
    return true;
  }
  /**
   * The saved choice, else the browser's languages; applies the static texts. Called once by index.html's load. When
   * that locale's dictionary is not on the page (Stage 5.7t2), the page starts in one that is and switches when it comes
   * (app.js shows the page after ready()). The choice goes in the cookie too.
   */
  function init() {
    const want = stored() || detect(browserLangs());
    locale = own(dicts(), want) ? want : own(dicts(), SOURCE) ? SOURCE : LOCALES.find((l) => own(dicts(), l)) || want;
    cookie(want);
    setHtmlLang();
    if (root.document) applyDom(root.document);
    if (want !== locale) setLocale(want, { persist: false });
    return locale;
  }
  /** Native name of a locale for the picker (Stage 5.7t2: a fixed list, its dictionary may not be loaded). */
  function nameOf(code) { return own(NAMES, code) ? NAMES[code] : code; }

  root.PiaynI18n = {
    SOURCE, LOCALES, STORE_KEY, NAMES, t, has, interpolate, normalize, detect, init, setLocale, applyDom, nameOf, number, dateTime, relative,
    locale: () => locale,
    ready: () => pending,
    onChange: (f) => { listeners.push(f); },
  };
  if (root.document && root.document.documentElement) {
    // deferred script: the DOM is parsed. #login and #app are hidden until app.js shows one, so nothing flashes.
    init();
  }
})(typeof window !== "undefined" ? window : globalThis);
