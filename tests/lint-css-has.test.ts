// related: whole-tree web/ src/web-build.ts
// (Stage 11.7o, D588) No :has() anchored on a big element unless its argument is cheap. Chrome re-checks a :has()
// anchor's style on DOM changes under it; anchored on html, body or #app that is the whole page on every streaming tick
// (H5 11.6w, K1 11.7h: eight such rules took a tick's forced layout from 6 to 32-34 ms at CPU 4x). Cheap, measured at
// 0-2 ms on the same anchors: a child argument (:has(> .lp-pn)) and one id with argument-free pseudo-classes
// (:has(#ch-panel), :has(#title-btn:disabled); not #aside:not([hidden]) — K1 measured that one at +15-30 ms).
// The app's CSS is src/web-build.ts cssFiles (web/styles, web/features/<f>/<f>.css); the repository's other .css are
// vendor/archify's explainer (its own page, not ours) and test fixtures. Read with tests/helpers/sheet.ts's parser and
// the small selector one below (comments, strings, brackets known; :is() / :not() / :where() looked into).
import { describe, expect, test } from "bun:test";
import { cssRules, parseCss, splitTop, type CssRule } from "./helpers/sheet.ts";
import { TREE_LINT_MS } from "./helpers/env.ts";

/** Anchors whose subtree is a large part of the page: the root and the frame's big boxes (web/core/Shell.tsx). */
const BIG = new Set(["html", ":root", "body", "#app", ".app", ".main", ".sidebar", ".topbar"]);

/** A complex selector's compounds, each with the combinator before it ("" for none, " ", ">", "+", "~"). */
function compounds(sel: string): { comb: string; text: string }[] {
  const out: { comb: string; text: string }[] = [];
  let d = 0, q = "", cur = "", comb = ""; // comb: the one before `cur` (a :has() argument's leading "> x" too)
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i]!;
    if (!q && !d && (/\s/.test(c) || c === ">" || c === "+" || c === "~")) {
      if (cur) { out.push({ comb, text: cur }); cur = ""; comb = " "; }
      if (c.trim()) comb = c;
      continue;
    }
    cur += c;
    if (c === "\\") cur += sel[++i] ?? "";
    else if (q) { if (c === q) q = ""; }
    else if (c === '"' || c === "'") q = c; else if (c === "(" || c === "[") d++; else if (c === ")" || c === "]") d--;
  }
  if (cur) out.push({ comb, text: cur });
  return out;
}

/** A compound's simple selectors: "div", ".a", "#b", "[c]", ":d", ":e(…)", "::f". */
function simples(c: string): string[] {
  const out: string[] = [];
  let d = 0, q = "", cur = "";
  for (let i = 0; i < c.length; i++) {
    const ch = c[i]!;
    if (!q && !d && (ch === "." || ch === "#" || ch === "[" || (ch === ":" && c[i - 1] !== ":")) && cur) { out.push(cur); cur = ""; }
    cur += ch;
    if (ch === "\\") { cur += c[++i] ?? ""; continue; }
    if (q) { if (ch === q) q = ""; } else if (ch === '"' || ch === "'") q = ch; else if (ch === "(" || ch === "[") d++; else if (ch === ")" || ch === "]") d--;
  }
  if (cur) out.push(cur);
  return out;
}
const fn = (s: string) => /^:(has|is|not|where)\(([\s\S]*)\)$/.exec(s);

/** Whether a :has() argument is cheap on a big anchor: it starts with ">", or it is one id with argument-free pseudo-classes. */
function cheap(arg: string): boolean {
  const cs = compounds(arg);
  if (cs[0]?.comb === ">") return true;
  if (cs.length !== 1) return false;
  const ss = simples(cs[0]!.text);
  return ss.filter((s) => s.startsWith("#")).length === 1 && ss.every((s) => s.startsWith("#") || (s.startsWith(":") && !s.includes("(")));
}

/** The expensive :has() in one selector: "<anchor compound>:has(<argument>)". `ctx`: the names of the element this selector's last compound is (inside :is() / :not() / :where()). */
function costly(sel: string, ctx: string[] = []): string[] {
  const out: string[] = [];
  const cs = compounds(sel);
  cs.forEach((c, i) => {
    const own = simples(c.text);
    const names = [...own, ...(i === cs.length - 1 ? ctx : [])];
    for (const s of own) { const m = fn(s); if (m && (m[1] === "is" || m[1] === "where")) for (const a of splitTop(m[2]!, ",")) names.push(...simples(compounds(a).at(-1)?.text ?? "")); }
    const big = names.some((n) => BIG.has(n.toLowerCase()));
    for (const s of own) {
      const m = fn(s);
      if (!m) continue;
      for (const a of splitTop(m[2]!, ",")) {
        if (m[1] !== "has") out.push(...costly(a, names));
        else if (big && !cheap(a)) out.push(`${c.text} — :has(${a})`);
      }
    }
  });
  return out;
}

const found = (rules: CssRule[]) => rules.flatMap((r) => r.sels.flatMap((s) => costly(s).map((x) => `${r.file}: ${s}  [${x}]`)));

describe("(Stage 11.7o, D588) :has() on a big anchor", () => {
  test("the parser finds what it should (a self-check)", () => {
    const sheet = `
      html:has(#aside:not([hidden])) .main{a:b}
      body:has(.empty > .hm-root) .composer-wrap, .x{a:b}
      .topbar:has(~ .empty > .hm-root){a:b}
      .sidebar:has(.bv-filter) #sessions{a:b}
      .x :is(.app.y, .z):has(+ .w){a:b}
      .topbar:not(:has(.a)) > .m{a:b}
      @media (min-width: 900px){ :where(#app)[data-x]:has(.q){a:b} }
      .app[data-lp]:has(> .lp-pn):has(> #aside:not([hidden])){a:b}
      :root:has(#ch-panel), .topbar:not(:has(#title-btn:disabled)) > .home-menu{a:b}
      .confirm:has(.k) .cf-panel, .mainx:has(.k), :not(.app):has(.k), .app .x:has(.k), [title="body:has(.k)"]{a:b}
    `;
    expect(found(parseCss(sheet, "t.css")).map((x) => x.slice(x.indexOf("  [") + 2))).toEqual([
      "[html:has(#aside:not([hidden])) — :has(#aside:not([hidden]))]",
      "[body:has(.empty > .hm-root) — :has(.empty > .hm-root)]",
      "[.topbar:has(~ .empty > .hm-root) — :has(~ .empty > .hm-root)]",
      "[.sidebar:has(.bv-filter) — :has(.bv-filter)]",
      "[:is(.app.y, .z):has(+ .w) — :has(+ .w)]",
      "[:has(.a) — :has(.a)]",
      "[:where(#app)[data-x]:has(.q) — :has(.q)]",
    ]);
  });

  test("none in the app's CSS", () => {
    const bad = found(cssRules());
    if (bad.length) {
      throw new Error(`${bad.length} :has() anchored on a big element (${[...BIG].join(" ")}) with a descendant or sibling argument:\n  ${bad.join("\n  ")}\n` +
        "Chrome re-checks such an anchor's style on every DOM change under it — the whole page on every streaming tick (D588). " +
        "Let the code that writes the state put an attribute or a class on the anchor and read that here (#app[data-aside]: " +
        "web/features/aside/aside.ts showAside; body.hm-on: web/features/home/Home.tsx homeMark). In a lazy feature's CSS " +
        "use a class only that feature names, not an attribute (D589: src/web-build.ts cssSplit moves a rule without a " +
        "name of its own into the first stylesheet). A child argument :has(> x) or one id :has(#x:disabled) is fine.");
    }
    expect(bad).toEqual([]);
  }, TREE_LINT_MS);
});
