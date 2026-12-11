// related: whole-tree web/
// Stage 9.8c (D458): the shared parts (web/styles/parts.css) are the design system's (D455, sheet s3): a button is a
// glyph button by default (height --control-h, --hover / --pressed), only .btn-primary is filled (--primary, its own
// hover and press shades — no opacity), danger is .btn.danger (a neutral button with --danger words), the new parts
// (.cnt, .ban, the status words, the unread dot) are there, colours are tokens only, a hover changes no opacity and runs
// no transition, and the focus ring is the 2px --ring outside (inside, -2px, on a full row). Reads files; no DOM.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { cssParts } from "../src/web-build.ts";
import { TREE_LINT_MS } from "./helpers/env.ts";

const ROOT = join(import.meta.dir, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
type Rule = { wrap: string; sel: string; body: string };
const rulesOf = (src: string) => cssParts(src).filter((p): p is Rule => !("text" in p));
const PARTS = rulesOf(read("web/styles/parts.css"));
const BASE = rulesOf(read("web/styles/base.css"));
const decls = (body: string) => new Map(body.split(";").map((d) => d.trim()).filter(Boolean).map((d) => { const c = d.indexOf(":"); return [d.slice(0, c).trim(), d.slice(c + 1).trim()] as const; }));
/** The declarations of the rule whose selector list holds exactly `sel` (outside any @media). */
const of = (rules: Rule[], sel: string) => { const r = rules.find((x) => !x.wrap && x.sel.split(",").map((s) => s.trim()).includes(sel)); return r ? decls(r.body) : undefined; };

/** A colour written out (not a var()): hex, rgb()/hsl()/oklch()/lab(), or a named colour other than these. */
const LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\(|\b(?:white|black|red|green|blue|yellow|orange|gray|grey|teal|purple)\b/i;
/** Written-out colours with a reason: an HTML file's preview is a document on its own white page. */
const LITERAL_OK = new Set([".fv-frame"]);

describe("shared parts v2 (Stage 9.8c, D458)", () => {
  test("parts.css: colours are tokens only, a hover changes no opacity and runs no transition", () => {
    const literal = PARTS.filter((r) => [...decls(r.body).values()].some((v) => LITERAL.test(v.replace(/\b(?:nowrap|pre-wrap|normal|pre)\b/g, ""))) && !LITERAL_OK.has(r.sel.trim())).map((r) => `${r.sel}{${r.body.trim()}}`);
    expect(literal).toEqual([]);
    const hoverOpacity = PARTS.filter((r) => /:hover/.test(r.sel) && decls(r.body).has("opacity")).map((r) => r.sel);
    expect(hoverOpacity).toEqual([]);
    const transitions = PARTS.filter((r) => decls(r.body).has("transition")).map((r) => ({ sel: r.sel, t: decls(r.body).get("transition")! }));
    expect(transitions.filter((x) => /:hover/.test(x.sel)).map((x) => x.sel)).toEqual([]);
    expect(transitions.filter((x) => !/^[\w-]+ var\(--dur-(fast|base)\) var\(--ease-out\)$/.test(x.t)).map((x) => `${x.sel}: ${x.t}`)).toEqual([]);
  });

  test("buttons: a glyph button by default, the filled one is .btn-primary only, danger is red words on a neutral button", () => {
    const btn = of(PARTS, ".btn")!;
    expect([btn.get("height"), btn.get("border-radius"), btn.get("color"), btn.get("font-size")]).toEqual(["var(--control-h)", "var(--r-sm)", "var(--fg-muted)", "var(--fs-md)"]);
    expect(btn.has("background")).toBe(false);
    const face = (r: Rule) => /var\(--primary\)/.test(decls(r.body).get("background") ?? decls(r.body).get("background-color") ?? "");
    expect(PARTS.filter(face).map((r) => r.sel.trim())).toEqual([".btn-primary"]);
    expect(of(PARTS, ".btn-primary:hover")?.get("background")).toBe("var(--primary-hover)");
    expect(of(PARTS, ".btn-primary:active")?.get("background")).toBe("var(--primary-active)");
    expect(PARTS.some((r) => /:active/.test(r.sel) && decls(r.body).get("background") === "var(--pressed)" && /\.btn\b/.test(r.sel))).toBe(true);
    expect(of(PARTS, ".btn:hover")?.get("background")).toBe("var(--hover)");
    // the outline button: one inner hairline, no face of its own
    const out = of(PARTS, ".btn-outline")!;
    expect([out.get("box-shadow"), out.has("background")]).toEqual(["inset 0 0 0 1px var(--border-strong)", false]);
    // danger: words only (no face, no border) — on every state of the button it is on
    const danger = PARTS.find((r) => r.sel.split(",")[0]!.trim() === ".btn.danger")!;
    expect(danger).toBeDefined();
    expect([decls(danger.body).get("color"), decls(danger.body).has("background"), decls(danger.body).has("border")]).toEqual(["var(--danger)", false, false]);
    expect(danger.sel).toContain(".btn.danger:hover");
    // the chip button (subagents, teams, workflows) is a glyph button too: no pill, no border
    const chip = of(PARTS, ".chip-btn")!;
    expect([chip.get("height"), chip.get("border-radius"), chip.has("border"), chip.has("background")]).toEqual(["var(--control-h)", "var(--r-sm)", false, false]);
    expect(of(PARTS, ".icon-btn")?.get("height")).toBe("var(--control-h)");
  });

  test("the new parts: a count, a banner, the status words, the unread dot", () => {
    expect(of(PARTS, ".cnt")?.get("background")).toBe("var(--active)");
    expect(of(PARTS, ".ban")?.get("background")).toBe("var(--band)");
    expect(PARTS.some((r) => /\.ban\.err/.test(r.sel) && decls(r.body).get("color") === "var(--danger)")).toBe(true);
    expect([of(PARTS, ".st-attn")?.get("color"), of(PARTS, ".st-fail")?.get("color"), of(PARTS, ".st-q")?.get("color")]).toEqual(["var(--attn)", "var(--danger)", "var(--fg-muted)"]);
    const dot = of(PARTS, ".unread")!;
    expect([dot.get("width"), dot.get("border-radius"), dot.get("background")]).toEqual(["6px", "50%", "var(--fg)"]);
    // the toggle: the chosen segment a face and weight, no outline of its own
    expect(of(PARTS, ".seg-btn[aria-pressed=true]")?.get("background")).toBe("var(--active)");
    expect(of(PARTS, ".seg")?.has("border")).toBe(false);
  });

  test("the focus ring: 2px --ring 2px out; -2px on a full row", () => {
    expect(of(BASE, ":focus-visible")).toEqual(new Map([["outline", "2px solid var(--ring)"], ["outline-offset", "2px"]]));
    const inner = BASE.find((r) => /^:where\(/.test(r.sel.trim()) && /:focus-visible/.test(r.sel));
    expect(inner && decls(inner.body).get("outline-offset")).toBe("-2px");
    for (const row of [".session", ".ft-row", ".mn-opt", ".fv-entry"]) expect(inner!.sel).toContain(row);
    // no part puts its own ring elsewhere (an offset other than 2 / -2, or a ring of another colour)
    const odd = [...PARTS, ...BASE].filter((r) => /:focus-visible/.test(r.sel)).filter((r) => { const d = decls(r.body); return (d.has("outline-offset") && !["2px", "-2px"].includes(d.get("outline-offset")!)) || (/solid/.test(d.get("outline") ?? "") && !/var\(--ring\)/.test(d.get("outline")!)); }).map((r) => r.sel);
    expect(odd).toEqual([]);
  });

  test("a screen has one filled button: Settings > Providers' rows are outline buttons, the pane's save the filled one", () => {
    const pane = read("web/features/providers/ProvidersPane.tsx");
    expect(pane).toContain('id="pv-save" type="submit" className="btn btn-primary"');
    expect(pane.match(/"btn-primary"/g) ?? []).toEqual([]);
    // (no TSX in web/ builds a filled button out of a danger one: danger is .danger on a .btn)
    const tsx = (d: string): string[] => readdirSync(join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tsx(join(d, e.name)) : e.name.endsWith(".tsx") ? [join(d, e.name)] : []));
    const both = tsx("web").filter((f) => /btn-primary[^"`]*\bdanger\b|\bdanger\b[^"`]*btn-primary/.test(read(f))).map((f) => relative(ROOT, join(ROOT, f)));
    expect(both).toEqual([]);
  }, TREE_LINT_MS);
});
