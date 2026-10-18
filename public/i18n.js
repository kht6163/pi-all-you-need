// piayn i18n runtime: t(key, params), the active locale, setLocale, and data-i18n* attributes applied to the DOM.
// Dictionaries are plain scripts (public/i18n/<locale>.js) that register themselves in globalThis.PiaynLocales; the
// dictionary format is documented at the top of public/i18n/ko.js (the source locale). All four are loaded by
// index.html (they are small and switching then needs no fetch); the order of the scripts does not matter, because
// lookups go through PiaynLocales at call time. DOM-only: text goes in as textContent / attribute values, never HTML.
// Loaded under bun by the unit tests too (no document, no navigator.languages, no localStorage): everything that touches
// those is guarded, and the locale stays the source locale (ko) until init() or setLocale() picks another.
"use strict";
(function (root) {
  const SOURCE = "ko";
  /** Supported locales, in picker order. */
  const LOCALES = ["ko", "en", "ja", "zh-CN"];
  const STORE_KEY = "piayn-lang";
  let locale = SOURCE;
  const listeners = [];
  const dicts = () => root.PiaynLocales || {};
  const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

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
  /** Switch the locale (normalized; unsupported tags are ignored), remember it, update <html lang> and the DOM, notify. */
  function setLocale(tag, opts) {
    const n = normalize(tag);
    if (!n) return false;
    const changed = n !== locale;
    locale = n;
    if (!(opts && opts.persist === false)) { try { root.localStorage && root.localStorage.setItem(STORE_KEY, n); } catch {} }
    setHtmlLang();
    if (root.document) applyDom(root.document);
    if (changed) for (const f of listeners.slice()) { try { f(n); } catch (e) { if (root.console) root.console.error(e); } }
    return true;
  }
  /** The saved choice, else the browser's languages; applies the static texts. Called once by index.html's load. */
  function init() {
    locale = stored() || detect(browserLangs());
    setHtmlLang();
    if (root.document) applyDom(root.document);
    return locale;
  }
  /** Native name of a locale for the picker (from its own dictionary). */
  function nameOf(code) { const d = dicts()[code]; return d && typeof d["lang.name"] === "string" ? d["lang.name"] : code; }

  root.PiaynI18n = {
    SOURCE, LOCALES, STORE_KEY, t, has, interpolate, normalize, detect, init, setLocale, applyDom, nameOf, number, dateTime, relative,
    locale: () => locale,
    onChange: (f) => { listeners.push(f); },
  };
  if (root.document && root.document.documentElement) {
    // deferred script: the DOM is parsed. #login and #app are hidden until app.js shows one, so nothing flashes.
    init();
  }
})(typeof window !== "undefined" ? window : globalThis);
