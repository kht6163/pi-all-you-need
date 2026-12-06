// (Stage 9.8d, D459–D460) The floating frame's glass (web/styles/glass.css): its place in the stylesheet, the design
// system's level-3 values (Notion "디자인 시스템" tokens.json: glass 3, dark / light / phone), the fallbacks that make
// every glass opaque (the OS's reduced transparency or more contrast, forced colors, Settings > General's two choices),
// and the frame's rule that a glass's ancestors are never a backdrop root (no opacity, filter, mask, clip-path,
// mix-blend-mode, will-change or backdrop-filter on them: the blur would then see only that ancestor's own paint).
// The live checks (glass count, filled buttons, computed backdrop-filter): tests/e2e.d/glass.ts.
// Run: timeout 300 bun run t tests/web-glass-frame.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cssParts, STYLE_FILES } from "../src/web-build.ts";
import { ROOT } from "./helpers/env.ts";

const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const glass = read("web/styles/glass.css");
const rules = (src: string) => cssParts(src).filter((p): p is { wrap: string; sel: string; body: string } => !("text" in p));
const glassRules = rules(glass);
/** The declarations of the rules in `wrap` (an @media's text, "" for none) whose selector is `sel`. */
const decls = (wrap: string, sel: string) => glassRules.filter((r) => r.wrap.replace(/\s+/g, " ") === wrap && r.sel.replace(/\s+/g, " ") === sel).map((r) => r.body).join(";");

describe("glass (Stage 9.8d, D459)", () => {
  test("glass.css is the fifth of the frame's stylesheets: after the shared parts, before the features'", () => {
    expect([...STYLE_FILES]).toEqual(["tokens.css", "base.css", "shell.css", "parts.css", "glass.css"]);
  });

  test("the level-3 values in three theme blocks and the phone's (tokens.json)", () => {
    const light = decls("", ":root"), dark = decls("", ":root[data-theme=dark]");
    const os = decls("@media (prefers-color-scheme: dark)", ":root:not([data-theme=light])");
    for (const [name, l, d] of [
      ["--glass-tint", "oklch(1 0 0 / .46)", "oklch(.235 .006 75 / .48)"],
      ["--glass-bar", "oklch(.99 .003 85 / .5)", "oklch(.215 .006 75 / .48)"],
      ["--glass-side", "oklch(.97 .004 85 / .66)", "oklch(.175 .006 75 / .62)"],
      ["--glass-fill", "oklch(1 0 0 / .4)", "oklch(.15 .006 75 / .3)"],
      ["--glass-rim", "oklch(1 0 0)", "oklch(1 0 0 / .6)"],
      ["--glass-solid", "oklch(.99 .003 85)", "var(--ink-4)"],
    ]) {
      expect([name, light.includes(`${name}:${l}`)]).toEqual([name, true]);
      expect([name, dark.includes(`${name}:${d}`), os.includes(`${name}:${d}`)]).toEqual([name, true, true]);
    }
    expect([light.includes("--glass-blur:14px"), light.includes("--glass-sat:1.8"), light.includes("--glass-under:.36")]).toEqual([true, true, true]);
    expect(decls("@media (max-width: 599px)", ":root")).toContain("--glass-bar:var(--glass-phone-bar)");
  });

  test("every glass turns opaque: reduced transparency, more contrast, forced colors, the two settings", () => {
    const opaque = (wrap: string) => glassRules.some((r) => r.wrap.replace(/\s+/g, " ") === wrap && /backdrop-filter:\s*none/.test(r.body));
    expect(["@media (prefers-reduced-transparency: reduce)", "@media (prefers-contrast: more)", "@media (forced-colors: active)"].map(opaque)).toEqual([true, true, true]);
    for (const attr of ["[data-transparency=reduce]", "[data-contrast=more]"]) expect([attr, glassRules.some((r) => r.wrap === "" && r.sel.includes(attr) && /backdrop-filter:\s*none/.test(r.body))]).toEqual([attr, true]);
    // the glass itself (blur + saturate), the top bar's pill and the floating sidebar (desktop)
    // ((Stage 10.2a, D482) the same rule draws every modal's window: tests/web-modal-glass.test.ts)
    expect(decls("", ".glass, .cf-panel, .st-panel, .pk-panel, .pip[data-form=sheet]")).toContain("backdrop-filter:blur(var(--glass-blur)) saturate(var(--glass-sat))");
  });

  test("a glass's ancestors are no backdrop root (the frame's stylesheets)", () => {
    const ANCESTORS = /(^|[\s>,(])(html|body|#root|#app|\.app|\.main|\.composer-wrap)(?![\w-])/;
    const ROOTERS = /(^|;)\s*(opacity|filter|mask|mask-image|-webkit-mask|-webkit-mask-image|clip-path|mix-blend-mode|will-change|backdrop-filter|-webkit-backdrop-filter)\s*:/;
    const bad: string[] = [];
    for (const f of ["base.css", "shell.css", "parts.css", "glass.css"]) {
      for (const r of rules(read(`web/styles/${f}`))) {
        for (const sel of r.sel.split(",")) {
          // the subject (the last compound) is one of the ancestors, not an element inside them
          const subject = sel.trim().split(/[\s>+~]+/).at(-1)!.replace(/::?[\w-]+(\([^)]*\))?/g, "");
          if (ANCESTORS.test(subject) && ROOTERS.test(r.body)) bad.push(`${f}: ${sel.trim()}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
