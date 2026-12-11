// (Stage 11.9l, D595) What every page answer shares, in a module with no import: the page's language (moved from
// src/static.ts and src/web-build.ts, which export them again) and the security headers. src/early-listen.ts answers
// before the dependency check with these, so this file may import nothing that is a package (tests/early-listen.test.ts).

/** The web UI's locales (public/i18n/<locale>.js; ko is the source dictionary), in picker order (= web/core/i18n.ts LOCALES). */
export const I18N_LOCALES = ["ko", "en", "ja", "zh-CN"] as const;
export type I18nLocale = (typeof I18N_LOCALES)[number];

export const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

/** One locale for a BCP 47 tag, as web/core/i18n.ts normalize ("ko-KR" -> "ko", "zh-TW" -> "zh-CN"), or "" (Stage 5.7t3). */
export function normalizeLocale(tag: string): I18nLocale | "" {
  const base = String(tag || "").trim().toLowerCase().split(/[-_]/)[0];
  return base === "ko" || base === "en" || base === "ja" ? base : base === "zh" ? "zh-CN" : "";
}
/**
 * The language of the page (Stage 5.7t3, D309): the piayn-lang cookie when it names one (web/core/i18n.ts writes it on a
 * pick and at load), else the first of the Accept-Language tags by q (a q of 0, a bad one and "*" skipped; the first 32
 * tags) that maps to one, else ko. The page then carries that dictionary only; web/core/i18n.ts fetches another one when
 * it is wanted.
 */
export function pageLocale(cookie: string | null, acceptLanguage: string | null): I18nLocale {
  for (const c of (cookie ?? "").split(";")) {
    const [k, v] = c.trim().split("=");
    if (k === "piayn-lang" && (I18N_LOCALES as readonly string[]).includes(v ?? "")) return v as I18nLocale;
  }
  const tags = (acceptLanguage ?? "").split(",").slice(0, 32).map((part, i) => {
    const [tag, ...params] = part.trim().split(";");
    const q = params.find((p) => /^\s*q\s*=/i.test(p));
    return { tag: tag!.trim(), q: q === undefined ? 1 : Number(/^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(q)?.[1] ?? NaN), i };
  }).filter((x) => x.tag && x.tag !== "*" && Number.isFinite(x.q) && x.q > 0 && x.q <= 1).sort((a, b) => b.q - a.q || a.i - b.i);
  for (const x of tags) { const l = normalizeLocale(x.tag); if (l) return l; }
  return "ko";
}
