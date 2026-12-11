// related: whole-tree web/
// (Stage 10.2a, D482) Every modal's window is glass (the design system's s5 changed by the user, 2026-12-07: "the
// settings and the modals have no liquid glass"): one rule in web/styles/glass.css for the shared frame — .cf-panel
// (web/core/sheet.tsx's sheets, the confirmation, the context and SSH dialogs, the viewer, the keys list, the palette,
// the branch picker), the settings' .st-panel, the folder picker's .pk-panel and the PiP's phone sheet — tinted with
// --glass-sheet over a lighter scrim (--glass-scrim); opaque again (and the full scrim) with reduced transparency, more
// contrast and forced colors; opaque on a phone where the panel is the whole screen with no backdrop (settings, the
// folder picker). No feature paints its panel's own background over the glass. The contrast: tests/web-tokens.test.ts;
// the live checks (glass in view, backdrop roots, a modal over a modal): tests/e2e.d/glass.ts.
// Run: timeout 300 bun run t tests/web-modal-glass.test.ts
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { cssParts } from "../src/web-build.ts";
import { cssRules, decls, type CssRule } from "./helpers/sheet.ts";
import { ROOT, TREE_LINT_MS } from "./helpers/env.ts";

type Rule = { wrap: string; sel: string; body: string };
const rulesOf = (src: string): Rule[] => cssParts(src).filter((p): p is Rule => !("text" in p)).map((r) => ({ wrap: r.wrap.replace(/\s+/g, " "), sel: r.sel.replace(/\s+/g, " "), body: r.body.replace(/\s+/g, " ") }));
const files = (dir: string, re: RegExp): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name), re) : re.test(e.name) ? [join(dir, e.name)] : []));
// (Stage 11.7e, D585) glass.css parsed (tests/helpers/sheet.ts): what each panel and backdrop is given, under which
// condition — not the rule's text, so a rule reshaped (split, merged, its selector list reordered) reads the same.
const GLASS = "styles/glass.css";
const glass = cssRules(GLASS);
const MODALS = [".cf-panel", ".st-panel", ".pk-panel", ".pip[data-form=sheet]"];
const BACKDROPS = [".cf-backdrop", ".st-backdrop", ".pk-backdrop", ".pip-scrim"];
const at = (r: CssRule) => r.wrap.join(" ");
/** The rules of glass.css in `wrap` ("" = top level) each of whose `names` one of its selectors names. */
const covering = (wrap: string, names: string[]) => glass.filter((r) => at(r) === wrap && names.every((n) => r.sels.some((s) => s.includes(n))));
/** A selector of `r` that names every one of `names` and starts with `head`. */
const oneSel = (r: CssRule, head: string, names: string[]) => r.sels.some((s) => s.startsWith(head) && names.every((n) => s.includes(n)));

describe("modal glass (Stage 10.2a, D482)", () => {
  test("one glass rule draws the modal frame: the blur, the stack's rim and shadow; the modals' tint is --glass-sheet", () => {
    const frame = covering("", [".glass", ...MODALS]).map((r) => r.decls);
    expect(frame.some((d) => /^blur\(var\(--glass-blur\)\)/.test(d["backdrop-filter"] ?? "") && /var\(--glass-tint\)$/.test(d.background ?? "") && /^var\(--glass-stack\)/.test(d["box-shadow"] ?? ""))).toBe(true);
    expect(covering("", MODALS).some((r) => !r.sels.includes(".glass") && r.decls["--glass-tint"] === "var(--glass-sheet)")).toBe(true);
    expect(covering("", BACKDROPS).some((r) => r.decls.background === "var(--glass-scrim)")).toBe(true);
  });

  test("opaque again with reduced transparency, more contrast (the OS's and Settings'), forced colors; the full scrim", () => {
    for (const wrap of ["@media (prefers-reduced-transparency: reduce)", "@media (prefers-contrast: more)", "@media (forced-colors: active)"]) {
      expect([wrap, covering(wrap, MODALS).some((r) => r.decls["backdrop-filter"] === "none")]).toEqual([wrap, true]);
    }
    for (const attr of [":root[data-transparency=reduce]", ":root[data-contrast=more]"]) {
      expect([attr, glass.some((r) => at(r) === "" && oneSel(r, attr, MODALS) && r.decls["backdrop-filter"] === "none")]).toEqual([attr, true]);
      expect([attr, glass.some((r) => at(r) === "" && oneSel(r, ":root", [attr.slice(5), ...BACKDROPS]) && r.decls.background === "var(--scrim)")]).toEqual([attr, true]);
    }
    for (const wrap of ["@media (prefers-reduced-transparency: reduce)", "@media (prefers-contrast: more)"]) {
      expect([wrap, covering(wrap, BACKDROPS).some((r) => r.decls.background === "var(--scrim)")]).toEqual([wrap, true]);
    }
  });

  // (Stage 10.4y, D509; the user, 2026-12-07: "every modal a weak darkening + its back inert") the scrim darkens a little
  // in both themes (was .04 / .08: hardly any), the glass still shows (the ceiling: tests/web-tokens.test.ts); the
  // composer (the brightest thing behind: its filled ↑ read through Settings' last row in the light theme) fades while
  // what holds it is inert — on #form itself, so no glass gets a backdrop-root ancestor (tests/e2e.d/glass.ts).
  test("a modal's back: a weak scrim in both themes; the inert composer fades on its own element", () => {
    const alpha = (block: string) => Number(/^oklch\(0 0 0 \/ ([.\d]+)\)$/.exec(decls(block, { file: GLASS })?.["--glass-scrim"] ?? "")?.[1]);
    expect([":root", ":root[data-theme=dark]"].map((b) => alpha(b) >= 0.1)).toEqual([true, true]);
    const fade = decls("[inert] #form", { file: GLASS }); // (#app behind a sheet, .main behind Settings)
    expect(/^\.\d+$/.test(fade?.opacity ?? "")).toBe(true);
  });

  test("a phone's whole-screen settings and folder picker (no backdrop there) are opaque", () => {
    expect(covering("@media (max-width: 899px)", [".st-panel", ".pk-panel"]).some((r) => r.decls["backdrop-filter"] === "none" && r.decls.background === "var(--bg)")).toBe(true);
  });

  test("no feature paints its modal panel's own background over the glass", () => {
    const tsx = files(join(ROOT, "web"), /\.tsx$/).map((f) => readFileSync(f, "utf8")).join("\n");
    const panels = new Set([".st-panel", ".pk-panel"]); // (the PiP: a floating window on a desktop, opaque; its phone sheet's own rule wins by its attribute)
    for (const m of tsx.matchAll(/\bpanel="([^"]+)"/g)) for (const c of m[1].split(/\s+/)) panels.add(`.${c}`);
    for (const m of tsx.matchAll(/"cf-panel ([\w\s-]+)"/g)) for (const c of m[1].split(/\s+/).filter((c) => c && c !== "glass" && c !== "rim")) panels.add(`.${c}`);
    expect(panels.size).toBeGreaterThan(20);
    const out: string[] = [];
    for (const f of files(join(ROOT, "web"), /\.css$/)) {
      if (f.endsWith(join("styles", "glass.css"))) continue;
      for (const r of rulesOf(readFileSync(f, "utf8"))) {
        if (!/(^|;)\s*background(-color)?\s*:/.test(r.body)) continue;
        // a selector that ends at the panel itself (a state of it included), not something inside it
        const hit = r.sel.split(",").map((s) => s.trim()).filter((s) => [...panels, ".cf-panel"].some((p) => new RegExp(`${p.replace(/[.[\]=]/g, "\\$&")}(?:\\[[^\\]]*\\]|:[\\w-]+(?:\\([^)]*\\))?)*$`).test(s)));
        // (parts.css's .cf-panel keeps --surface: what a browser without glass.css's rule would draw; glass.css comes later)
        if (hit.length && !(f.endsWith(join("styles", "parts.css")) && r.sel === ".cf-panel")) out.push(`${relative(ROOT, f)}: ${hit.join(", ")}`);
      }
    }
    expect(out).toEqual([]);
  }, TREE_LINT_MS);
});
