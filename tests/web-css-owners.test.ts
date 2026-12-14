// related: whole-tree web/ public/ tests/
// (Stage 9.8b, D457) Who owns a stylesheet rule. web/styles/shell.css is the app's frame only, web/styles/parts.css the
// shared parts, every other rule its feature's web/features/<f>/<f>.css (src/web-build.ts cssFiles). Two checks:
// (1) a class's own rule (a selector that is that one class, with pseudo-classes / attributes / a pseudo-element only:
// ".x", ".x:hover", ".x[aria-busy=true]::after", inside an @media or not) is in one stylesheet only — a feature that
// restyles another's part does so with a longer selector (".st-seg .seg-btn"), not a second ".seg-btn" rule that wins
// by its file's place in the order; (2) shell.css's rules are the frame's: the first class each one names (its owner)
// is in FRAME_CLASSES, or one of the few rules kept there for their place in the cascade (CASCADE_KEPT).
// (Stage 10.0z) (3) every class and id a stylesheet's selector names is named by code: a word of web/'s TS / TSX / HTML,
// public/'s page and scripts or a test, or one such a word ending in "-" begins (`x-${state}`) — a rule no markup can
// meet is bytes on the first screen (UNUSED_KEPT: the few known ones).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cssFiles, cssParts } from "../src/web-build.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

/** The frame: the app's columns, the sidebar's and top bar's boxes, the log, the composer's box, the empty view. */
const FRAME_CLASSES = new Set(["app", "brand", "col", "composer", "composer-wrap", "drawer-open", "empty", "empty-sub", "host-part", "log", "log-drawn", "logo", "main", "run-line", "scrim", "side-actions", "side-foot", "side-head", "sidebar", "topbar", "view-chat", "view-empty"]); // (run-line: Stage 12.4a, D631)
/**
 * Rules of other owners that stay in shell.css for their place in the cascade (Stage 9.8b: moved to their feature's
 * file they would come after a rule they came before, of the same specificity, on the same element):
 * ".earlier:not([hidden]) + .col" / ".forked:not([hidden]) ~ .col" before ":root[data-density=compact] .col" (padding-top);
 * ".tool-group-earlier" before the phone's ".link-btn" (padding: the button is both).
 */
const CASCADE_KEPT = new Set(["earlier", "forked", "tool-group-earlier"]);
/**
 * (Stage 10.0z) Names no code here writes that keep their rules: "katex-display" (KaTeX's own markup, web/features/rich).
 */
const UNUSED_KEPT = new Set(["katex-display"]);

const rel = (f: string) => f.slice(ROOT.length + 1);
const sources = cssFiles(ROOT).map((s) => ({ file: rel(s.file), parts: cssParts(readFileSync(s.file, "utf8")) }));
const rules = (parts: ReturnType<typeof cssParts>) => parts.filter((p): p is { wrap: string; sel: string; body: string } => !("text" in p));
/** `s` split at top-level commas. */
const commas = (s: string) => { const out: string[] = []; let d = 0, at = 0; for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === "(" || c === "[") d++; else if (c === ")" || c === "]") d--; else if (c === "," && !d) { out.push(s.slice(at, i)); at = i + 1; } } out.push(s.slice(at)); return out.map((x) => x.trim()).filter(Boolean); };
/**
 * The class a selector is the own rule of: one compound, one class (none in a :has() / :not() either), the rest
 * pseudo-classes, a pseudo-element, attributes other than a feature's data-* (".app[data-lp]" is that feature's).
 */
function ownClass(sel: string): string | undefined {
  if (/\[data-/.test(sel) || (sel.match(/\.-?[A-Za-z_]/g) ?? []).length !== 1) return undefined;
  let s = sel.replace(/\[[^\]]*\]/g, "");
  for (let n = 0; n < 9 && /\([^()]*\)/.test(s); n++) s = s.replace(/\([^()]*\)/g, "");
  s = s.replace(/::?[\w-]+/g, "");
  return /^\.(-?[A-Za-z_][\w-]*)$/.exec(s.trim())?.[1];
}
const firstClass = (sel: string) => /\.(-?[A-Za-z_][\w-]*)/.exec(sel.replace(/\[[^\]]*\]/g, "").replace(/:root/g, ""))?.[1];

describe("stylesheet owners (Stage 9.8b, D457)", () => {
  test("a class's own rule is in one stylesheet only", () => {
    const where = new Map<string, Set<string>>();
    // (a selector list: its first selector's — ".seg-btn:focus-visible, .link-btn:focus-visible" is one shared rule)
    for (const s of sources) for (const r of rules(s.parts)) {
      const c = ownClass(commas(r.sel)[0]!);
      if (c) where.set(c, (where.get(c) ?? new Set()).add(s.file));
    }
    const twice = [...where].filter(([, f]) => f.size > 1).map(([c, f]) => `.${c}: ${[...f].join(", ")}`);
    expect(twice).toEqual([]);
    expect(where.size).toBeGreaterThan(500);
  });

  test("shell.css is the frame: each rule's first class is the frame's (or kept for the cascade)", () => {
    const shell = sources.find((s) => s.file === "web/styles/shell.css")!;
    const parts = sources.find((s) => s.file === "web/styles/parts.css");
    expect(parts, "web/styles/parts.css is a source, after shell.css").toBeDefined();
    expect(sources.indexOf(parts!)).toBe(sources.indexOf(shell) + 1);
    const owners = new Set(rules(shell.parts).map((r) => firstClass(r.sel)).filter((c): c is string => !!c));
    expect([...owners].filter((c) => !FRAME_CLASSES.has(c) && !CASCADE_KEPT.has(c)).sort()).toEqual([]);
    // (the frame's own rules are there: the list is not stale)
    expect([...FRAME_CLASSES].filter((c) => !owners.has(c)).sort()).toEqual([]);
    expect(readFileSync(join(ROOT, "web/styles/shell.css"), "utf8").length).toBeLessThan(20_000);
  });

  test("(Stage 10.0z) every class and id a stylesheet names is used: web/'s code, the page, a test (UNUSED_KEPT aside)", () => {
    const self = "tests/web-css-owners.test.ts";
    const code = ["web/**/*.{ts,tsx,html}", "public/**/*.{html,js}", "tests/**/*.{ts,tsx}"].flatMap((g) => [...new Bun.Glob(g).scanSync({ cwd: ROOT, onlyFiles: true })]).filter((f) => f !== self);
    expect(code.length).toBeGreaterThan(500);
    const words = new Set(code.flatMap((f) => readFileSync(join(ROOT, f), "utf8").split(/[^\w-]+/)).filter(Boolean));
    const prefixes = [...words].filter((w) => w.length >= 3 && /^[A-Za-z][\w-]*-$/.test(w));
    const unused: string[] = [];
    for (const s of sources) for (const r of rules(s.parts)) {
      for (const m of r.sel.replace(/\[[^\]]*\]/g, "").matchAll(/[.#](-?[A-Za-z_][\w-]*)/g)) {
        const n = m[1]!;
        if (!words.has(n) && !UNUSED_KEPT.has(n) && !prefixes.some((p) => n.startsWith(p))) unused.push(`${s.file}: ${m[0]}`);
      }
    }
    expect([...new Set(unused)]).toEqual([]);
    // (the kept ones are still in a stylesheet and still unused: the list is not stale)
    const named = new Set(sources.flatMap((s) => rules(s.parts).flatMap((r) => [...r.sel.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map((m) => m[1]!))));
    expect([...UNUSED_KEPT].filter((n) => !named.has(n) || words.has(n))).toEqual([]);
  }, TREE_LINT_MS);
});
