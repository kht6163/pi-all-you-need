// (Stage 11.7e, D585) The stylesheet and the page's markup as structure, for the checks that read their text before
// (D439: a rule moved, reformatted or minified, an attribute reordered, still reads the same).
// - CSS: a small parser of the stylesheet's sources (src/web-build.ts cssFiles, cascade order; or one file under web/):
//   comments and strings known, at-rules nested to any depth (@media, @supports, @container, @keyframes, …). A rule is
//   its file, its at-rule chain (`wrap`), its selector list (split at top-level commas) and its declarations (the last
//   of a property wins, as in the browser). happy-dom's CSSOM (tests/helpers/css-rules.ts) drops what it does not know
//   (`::highlight()` rules, `background:linear-gradient(…),var(--x)`), so a check of how a thing looks cannot use it.
//   Whitespace is folded (selectors: one space around combinators and after commas; at-rules: one after a colon).
// - Markup: htmlSource() (index.html with the frame) and the icon sprite, parsed by happy-dom's DOMParser on a window
//   of their own (no globals touched).
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Window } from "happy-dom";
import { cssFiles } from "../../src/web-build.ts";
import { ROOT } from "./env.ts";
import { htmlSource, spriteSource } from "./source.ts";

export type CssRule = { file: string; wrap: string[]; sels: string[]; decls: Record<string, string> };

/** `s` split at top-level `sep` (not in brackets, parentheses or strings), each part trimmed, empty ones dropped. */
export function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let d = 0, at = 0, q = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === "(" || c === "[") d++;
    else if (c === ")" || c === "]") d--;
    else if (c === sep && !d) { out.push(s.slice(at, i)); at = i + 1; }
  }
  out.push(s.slice(at));
  return out.map((x) => x.trim()).filter(Boolean);
}
const fold = (s: string) => s.replace(/\s+/g, " ").trim();
/** A selector with its whitespace folded: " > ", " + ", " ~ " between compounds (not inside [] or ()), ", " after commas. */
export function normSel(s: string): string {
  const f = fold(s);
  let out = "", d = 0;
  for (let i = 0; i < f.length; i++) {
    const c = f[i]!;
    if (c === "(" || c === "[") d++;
    else if (c === ")" || c === "]") d--;
    if (!d && (c === ">" || c === "+" || c === "~")) { out = out.trimEnd() + ` ${c} `; while (f[i + 1] === " ") i++; continue; }
    if (c === ",") { out = out.trimEnd() + ", "; while (f[i + 1] === " ") i++; continue; }
    out += c;
  }
  return out.replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").trim();
}
const normWrap = (s: string) => fold(s).replace(/\s*:\s*/g, ": ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")");
function declsOf(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of splitTop(body, ";")) {
    const i = d.indexOf(":");
    if (i > 0) out[d.slice(0, i).trim().toLowerCase()] = fold(d.slice(i + 1));
  }
  return out;
}
/** The rules of one stylesheet text (`file`: the name its rules carry). */
export function parseCss(src: string, file = ""): CssRule[] {
  const s = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: CssRule[] = [];
  const close = (from: number) => { // the index after the `}` that closes the block opened just before `from`
    let d = 1, j = from, q = "";
    for (; j < s.length && d; j++) {
      const c = s[j];
      if (q) { if (c === "\\") j++; else if (c === q) q = ""; } else if (c === '"' || c === "'") q = c; else if (c === "{") d++; else if (c === "}") d--;
    }
    return j;
  };
  const rules = (from: number, to: number, wrap: string[]) => {
    let i = from;
    while (i < to) {
      const open = s.indexOf("{", i);
      if (open < 0 || open >= to) break;
      let pre = s.slice(i, open);
      const stmt = pre.lastIndexOf(";"); // (@import / @charset statements before it)
      if (stmt >= 0) pre = pre.slice(stmt + 1);
      pre = pre.trim();
      const end = close(open + 1), body = s.slice(open + 1, end - 1);
      if (pre.startsWith("@") && body.includes("{")) rules(open + 1, end - 1, [...wrap, normWrap(pre)]);
      else out.push({ file, wrap, sels: pre.startsWith("@") ? [normWrap(pre)] : splitTop(pre, ",").map(normSel), decls: declsOf(body) });
      i = end;
    }
  };
  rules(0, s.length, []);
  return out;
}

const cache = new Map<string, CssRule[]>();
/**
 * The stylesheet's rules: every source in cascade order (no `file`), or one file under web/ ("styles/glass.css",
 * "features/pip/pip.css"). Parsed once per test file.
 */
export function cssRules(file?: string): CssRule[] {
  const key = file ?? "";
  let r = cache.get(key);
  if (!r) {
    r = file !== undefined
      ? parseCss(readFileSync(join(ROOT, "web", file), "utf8"), file)
      : cssFiles(ROOT).flatMap((f) => parseCss(readFileSync(f.file, "utf8"), relative(join(ROOT, "web"), f.file)));
    cache.set(key, r);
  }
  return r;
}
/** Where to look: the at-rule chain (a string for one: "@media (max-width: 899px)"; [] = top level, the default; null = any) and the file. */
export type Where = { wrap?: string | string[] | null; file?: string };
const sameWrap = (r: CssRule, w: Where) => {
  if (w.wrap === null) return true;
  const want = w.wrap === undefined ? [] : (typeof w.wrap === "string" ? [w.wrap] : w.wrap).map(normWrap);
  return r.wrap.length === want.length && r.wrap.every((x, i) => x === want[i]);
};
/** The rules whose selector list holds `sel` (as written there, whitespace folded), in the place `w` names, in order. */
export const rulesFor = (sel: string, w: Where = {}): CssRule[] => {
  const n = normSel(sel);
  return cssRules(w.file).filter((r) => sameWrap(r, w) && r.sels.includes(n));
};
/** What those rules declare, merged in order (a later one wins), or undefined when there is no such rule. */
export function decls(sel: string, w: Where = {}): Record<string, string> | undefined {
  const rs = rulesFor(sel, w);
  return rs.length ? Object.assign({}, ...rs.map((r) => r.decls)) : undefined;
}
/** Whether a rule names `sel` there. */
export const hasRule = (sel: string, w: Where = {}) => rulesFor(sel, w).length > 0;
/** (Stage 11.7t) The selectors of `sels` no rule names, at the top level or inside any at-rule (or only where `w` says). */
export const missingRules = (sels: string[], w: Where = { wrap: null }) => sels.filter((s) => !hasRule(s, w));
/** Whether any selector of the stylesheet (or `file`) mentions `part` (a class, an id, an attribute) at all, anywhere. */
export const cssMentions = (part: string, file?: string) => cssRules(file).some((r) => r.sels.some((s) => s.includes(part)));
/** The at-rule chains of the stylesheet (or `file`) that hold a rule, each once, folded ("@media (max-width: 899px)"). */
export const wraps = (file?: string) => [...new Set(cssRules(file).filter((r) => r.wrap.length).map((r) => r.wrap.join(" ")))];

let win: Window | undefined;
const docs = new Map<string, Document>();
function parseDoc(key: string, text: () => string, type: string): Document {
  let d = docs.get(key);
  if (!d) {
    // (no script runs, no file loads; a <link rel=preload> the parser connects is answered empty here, not fetched)
    win ??= new Window({ url: "https://piayn.invalid/", settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true, fetch: { interceptor: { beforeAsyncRequest: async () => new win!.Response("") } } } as any });
    d = new win.DOMParser().parseFromString(text(), type as any) as unknown as Document;
    docs.set(key, d);
  }
  return d;
}
/** The page as the browser builds it before the scripts run (htmlSource: index.html, #root holding the frame), parsed. */
export const pageDoc = () => parseDoc("page", htmlSource, "text/html");
/** The icon sprite (web/icons.svg), parsed as markup: its <svg> and <symbol>s. */
export const spriteDoc = () => parseDoc("sprite", spriteSource, "text/html");
/** The sprite's symbol ids in order ("i-tag", …). */
export const spriteIds = () => [...spriteDoc().querySelectorAll("symbol")].map((s) => s.id);
