// related: whole-tree web/
// Stage 9.8e (D462): badges are words, banners are neutral, danger is red words, the action card has its footer band
// (the design system, D455, sheet s4·s5): no `badge-<tone>` class is written in web/ (a state is a status word:
// .st-fail / .st-attn / .st-q; a number that counts is .cnt), no badge rule paints a face or a pill, the old danger
// names (sp-danger, smc-danger) are gone for `.btn.danger`, a banner is a neutral band, the confirmation has no red
// band, and the Ask card ends in a `.card-f` band. Reads files; no DOM.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { cssParts } from "../src/web-build.ts";
import { TREE_LINT_MS } from "./helpers/env.ts";

const ROOT = join(import.meta.dir, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const walk = (dir: string, out: string[] = []): string[] => {
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) walk(p, out); else out.push(p); }
  return out;
};
const FILES = walk(join(ROOT, "web"));
const of = (ext: RegExp) => FILES.filter((f) => ext.test(f)).map((f) => ({ f: relative(ROOT, f), src: readFileSync(f, "utf8") }));
const CODE = of(/\.tsx?$/), CSS = of(/\.css$/);
type Rule = { wrap: string; sel: string; body: string };
const rules = (src: string) => cssParts(src).filter((p): p is Rule => !("text" in p));
const decls = (body: string) => new Map(body.split(";").map((d) => d.trim()).filter(Boolean).map((d) => { const c = d.indexOf(":"); return [d.slice(0, c).trim(), d.slice(c + 1).trim()] as const; }));
const ALL = CSS.flatMap(({ f, src }) => rules(src).map((r) => ({ f, ...r })));

describe("badges, banners, danger and cards (Stage 9.8e, D462)", () => {
  test("web/ code writes no badge-<tone> class (a .tsx: none at all; badge-dot stays the settings button's, 10.0a), nor sp-danger / smc-danger", () => {
    const hits = CODE.flatMap(({ f, src }) => [...src.matchAll(/\bbadge-(?:danger|warning|muted|ok|\$\{)|\bsp-danger\b|\bsmc-danger\b/g)].map((m) => `${f}: ${m[0]}`));
    expect(hits).toEqual([]);
    const tsx = CODE.filter((x) => x.f.endsWith(".tsx")).flatMap(({ f, src }) => [...src.matchAll(/(?<![\w-])badge-[\w$]/g)].map((m) => `${f}: ${m[0]}`));
    expect(tsx).toEqual([]);
  }, TREE_LINT_MS);

  test("CSS: no badge-<tone> rule, no sp-danger / smc-danger; a badge is a word (no face, no pill, no border)", () => {
    expect(ALL.filter((r) => /\.badge-(?:danger|warning|muted|ok)\b|\.sp-danger\b|\.smc-danger\b/.test(r.sel)).map((r) => `${r.f}: ${r.sel}`)).toEqual([]);
    const BADGES = /\.(?:badge|wf-badge|prc-call-badge|prc-vis|prc-first|mem-call-badge|sch-badge|cu-badge|smc-pill|sa-badge|psh-vis|psh-kind|inc-badge)\b(?!-)/;
    const faced = ALL.filter((r) => BADGES.test(r.sel) && !/\.badge-dot/.test(r.sel)).filter((r) => { const d = decls(r.body); return ["background", "background-color", "border", "border-color", "border-radius"].some((k) => d.has(k)); });
    expect(faced.map((r) => `${r.f}: ${r.sel}`)).toEqual([]);
    // green is for an addition only: no state word is green
    expect(ALL.filter((r) => BADGES.test(r.sel) && decls(r.body).get("color") === "var(--success)").map((r) => `${r.f}: ${r.sel}`)).toEqual([]);
  }, TREE_LINT_MS);

  test("a count is .cnt (the subagents-and-team tab's number)", () => {
    expect(read("web/features/settings/Frame.tsx")).toContain('<b id="sml-badge" className="cnt st-badge"');
  });

  test("a banner is a neutral band (the .ban part): .pv-banner's face is --band with a hairline, its words --fg; an error only reddens the words", () => {
    const P = rules(read("web/styles/parts.css"));
    const one = (sel: string) => decls(P.find((r) => !r.wrap && r.sel.split(",").map((s) => s.trim()).includes(sel))!.body);
    const b = one(".pv-banner");
    expect([b.get("background"), b.get("box-shadow"), b.get("color")]).toEqual(["var(--band)", "inset 0 0 0 1px var(--border)", "var(--fg)"]);
    expect([one(".pv-banner.error").get("color"), one(".pv-banner.error").has("background")]).toEqual(["var(--danger)", false]);
  });

  // ((Stage 10.2a, D482) the panel is a glass window: its face and edge glass.css's, tests/web-modal-glass.test.ts)
  test("the confirmation: no red band, no face of its own (glass.css's); .cf-warn is a neutral band, not red", () => {
    const P = rules(read("web/styles/parts.css"));
    const one = (sel: string) => decls(P.find((r) => !r.wrap && r.sel.split(",").map((s) => s.trim()).includes(sel))!.body);
    const p = one(".cf-panel");
    expect([p.get("background"), p.get("box-shadow"), [...p.keys()].filter((k) => k.startsWith("border"))]).toEqual([undefined, undefined, ["border-radius"]]);
    const w = one(".cf-body .cf-warn");
    expect([w.get("background"), w.get("color")]).toEqual(["var(--band)", "var(--fg)"]);
  });

  test("an action card ends in a .card-f band (a part: --band face, a hairline above); the Ask card's actions are that band, Decline a glyph button", () => {
    const f = decls(rules(read("web/styles/parts.css")).find((r) => !r.wrap && r.sel.trim() === ".card-f")!.body);
    expect([f.get("background"), f.get("box-shadow")]).toEqual(["var(--band)", "inset 0 1px 0 var(--border)"]);
    const ask = read("web/features/ask/AskCard.tsx");
    expect([ask.includes('className="ask-acts card-f"'), ask.includes('className="btn btn-sm ask-decline"'), (ask.match(/btn-primary/g) || []).length]).toEqual([true, true, 1]);
  });
});
