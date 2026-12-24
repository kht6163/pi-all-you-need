// related: whole-tree web/
// Stage 9.8a (D456): the design tokens are the approved design system's (D455, tokens.json): the removed and renamed
// names are gone from web/, every var() reads a defined name, the text and line pairs of the system's contrast table hold
// in both themes (OKLCH worked out to sRGB, a see-through colour laid over its ground first), and the amber question
// colour (--attn) is the question's only. Reads files; no DOM.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { TREE_LINT_MS } from "./helpers/env.ts";

const ROOT = join(import.meta.dir, "..");
const WEB = join(ROOT, "web");
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(css|tsx?)$/.test(e.name) ? [join(dir, e.name)] : []));
const ALL = files(WEB);
const CSS = ALL.filter((f) => f.endsWith(".css"));
const text = new Map(ALL.map((f) => [f, readFileSync(f, "utf8")]));
const TOKENS = text.get(join(WEB, "styles/tokens.css")) ?? "";
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");

const GONE = ["accent", "accent-soft", "surface-3", "danger-soft", "on-danger", "diff-add-fg", "diff-del-fg", "r-xl", "warning", "shadow", "sidebar", "topbar", "ease", "dur", "find-fg"];

// The declarations of one block of tokens.css (its body between the braces after `head`).
function block(head: string, src = TOKENS): Map<string, string> {
  const css = noComments(src);
  const at = css.indexOf(head);
  if (at < 0) return new Map();
  const open = css.indexOf("{", at + head.length - 1);
  const close = css.indexOf("}", open);
  const out = new Map<string, string>();
  for (const d of css.slice(open + 1, close).split(";")) {
    const c = d.indexOf(":");
    if (c > 0 && d.trim().startsWith("--")) out.set(d.slice(0, c).trim(), d.slice(c + 1).trim());
  }
  return out;
}
const LIGHT = () => block(":root{");
const DARK = () => block(":root[data-theme=dark]{");
const SYSTEM = () => block(":root:not([data-theme=light]){");

// OKLCH (or #hex) → gamma sRGB 0..1 and alpha
type Rgba = [number, number, number, number];
function parse(v: string, vars: Map<string, string>, depth = 0): Rgba {
  const ref = v.match(/^var\((--[\w-]+)\)$/);
  if (ref) {
    if (depth > 8 || !vars.has(ref[1])) throw new Error(`undefined ${ref[1]}`);
    return parse(vars.get(ref[1])!, vars, depth + 1);
  }
  const hex = v.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (hex) { const n = (i: number) => parseInt(hex[1].slice(i, i + 2), 16) / 255; return [n(0), n(2), n(4), hex[2] ? parseInt(hex[2], 16) / 255 : 1]; }
  const m = v.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+))?\s*\)$/);
  if (!m) throw new Error(`not a colour: ${v}`);
  const [L, C, H] = [Number(m[1]), Number(m[2]), (Number(m[3]) * Math.PI) / 180];
  const a = C * Math.cos(H), b = C * Math.sin(H);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s];
  const enc = (x: number) => { const c = Math.min(1, Math.max(0, x)); return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; };
  return [enc(lin[0]), enc(lin[1]), enc(lin[2]), m[4] === undefined ? 1 : Number(m[4])];
}
const over = (top: Rgba, ground: Rgba): Rgba => [0, 1, 2].map((i) => top[i] * top[3] + ground[i] * (1 - top[3])).concat(1) as Rgba;
const lum = (c: Rgba) => { const d = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * d(c[0]) + 0.7152 * d(c[1]) + 0.0722 * d(c[2]); };
const ratio = (a: Rgba, b: Rgba) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// The design system's contrast table (Notion "디자인 시스템" s1, WCAG 2 on canvas sRGB): [fg, ground layers bottom→top, minimum, dark, light]
const PAIRS: [string, string[], number, number, number][] = [
  ["--fg", ["--bg"], 4.5, 15.95, 15.67],
  ["--fg-muted", ["--bg"], 4.5, 9.35, 6.55],
  ["--fg-subtle", ["--bg"], 4.5, 6.03, 5.62],
  ["--fg-muted", ["--bg-sidebar"], 4.5, 9.64, 6.17],
  ["--fg-subtle", ["--bg-sidebar"], 4.5, 6.22, 5.29],
  ["--fg-subtle", ["--surface"], 4.5, 5.71, 5.97],
  ["--fg-subtle", ["--code-bg"], 4.5, 5.71, 5.24],
  ["--fg", ["--bubble"], 4.5, 14.19, 13.98],
  ["--attn", ["--bg-sidebar"], 4.5, 11.67, 5.02],
  ["--danger", ["--bg"], 4.5, 7.9, 5.68],
  ["--success", ["--bg"], 4.5, 10.51, 5.79],
  ["--success", ["--bg", "--diff-add-bg"], 4.5, 8.78, 5.14],
  ["--danger", ["--bg", "--diff-del-bg"], 4.5, 6.82, 5.06],
  ["--success", ["--code-bg", "--diff-add-bg"], 4.5, 8.19, 4.82],
  ["--danger", ["--code-bg", "--diff-del-bg"], 4.5, 6.39, 4.73],
  ["--fg-subtle", ["--bubble"], 4.5, 5.36, 5.01],
  ["--fg-subtle", ["--bg", "--active"], 4.5, 5.0, 4.86],
  ["--fg-subtle", ["--bg-sidebar", "--active"], 4.5, 5.24, 4.58],
  ["--fg-subtle", ["--surface", "--active"], 4.5, 4.66, 5.16],
  ["--primary-fg", ["--primary"], 4.5, 16.45, 16.22],
  ["--primary", ["--bg"], 3, 15.95, 15.67],
  ["--ring", ["--surface"], 3, 15.12, 16.64],
  ["--border-strong", ["--surface"], 3, 3.34, 3.35],
  // (Stage 12.2a, D621) --live, at work: the Work map's pill words, its edges and stripe on the pane (--bg)
  ["--live", ["--bg"], 4.5, 8.12, 5.68],
  ["--live", ["--surface-2"], 4.5, 7.26, 5.2],
];

describe("design tokens v2 (D455, Stage 9.8a)", () => {
  test("removed and renamed names are gone from web/", () => {
    const re = new RegExp(`--(${GONE.join("|")})(?![\\w-])`, "g");
    const hits = ALL.flatMap((f) => [...noComments(text.get(f)!).matchAll(re)].map((m) => `${relative(ROOT, f)}: ${m[0]}`));
    expect(hits).toEqual([]);
  }, TREE_LINT_MS);

  test("every var() reads a name tokens.css, a stylesheet or the code defines, or has a fallback", () => {
    const defined = new Set<string>();
    for (const f of CSS) for (const m of noComments(text.get(f)!).matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);
    for (const f of ALL.filter((x) => !x.endsWith(".css"))) for (const m of text.get(f)!.matchAll(/["'`](--[\w-]+)["'`]/g)) defined.add(m[1]);
    const missing = CSS.flatMap((f) => [...noComments(text.get(f)!).matchAll(/var\((--[\w-]+)\s*([,)])/g)].filter((m) => m[2] === ")" && !defined.has(m[1])).map((m) => `${relative(ROOT, f)}: ${m[1]}`));
    expect([...new Set(missing)]).toEqual([]);
  }, TREE_LINT_MS);

  test("three theme blocks: light, dark, and the system's dark the same as dark", () => {
    const [light, dark, system] = [LIGHT(), DARK(), SYSTEM()];
    for (const name of ["--ink-1", "--ink-12", "--amber-11", "--hover", "--active", "--pressed", "--bubble", "--shadow-pop"]) expect([name, light.has(name), dark.has(name)]).toEqual([name, true, true]);
    for (const name of ["--attn", "--fg", "--find-current-fg", "--top-h", "--sb-w", "--r-composer"]) expect([name, light.has(name)]).toEqual([name, true]); // aliases and sizes: once
    expect([...system.entries()]).toEqual([...dark.entries()].filter(([k]) => k !== "color-scheme"));
  });

  test("contrast: the design system's table, both themes", () => {
    const rows: string[] = [];
    for (const [theme, vars, col] of [["dark", { ...Object.fromEntries(LIGHT()), ...Object.fromEntries(DARK()) }, 3], ["light", Object.fromEntries(LIGHT()), 4]] as const) {
      const v = new Map(Object.entries(vars));
      for (const p of PAIRS) {
        const [fg, layers, min] = p;
        let r = "?";
        try {
          const ground = layers.map((x) => parse(`var(${x})`, v)).reduce((acc, layer) => over(layer, acc));
          const got = ratio(over(parse(`var(${fg})`, v), ground), ground);
          r = got.toFixed(2);
          if (got < min || Math.abs(got - p[col]) > 0.1) rows.push(`${theme} ${fg} on ${layers.join("+")}: ${r} (table ${p[col]}, min ${min})`);
        } catch (e) { rows.push(`${theme} ${fg} on ${layers.join("+")}: ${(e as Error).message}`); }
      }
    }
    expect(rows).toEqual([]);
  });

  test("(Stage 12.2a, D621) the Work map: a state pill's words >= 4.5:1 on its 17% tint over a card, a card at work's words on its --live tint, the stripes and the edges >= 3:1 on the pane; both themes", () => {
    const rows: string[] = [];
    // the oklch() a token resolves to, and color-mix(in oklch, a p, b) of two opaque ones (hue the shorter way)
    const raw = (v: string, vars: Map<string, string>): string => { const r = v.match(/^var\((--[\w-]+)\)$/); return r ? raw(vars.get(r[1])!, vars) : v; };
    const nums = (v: string) => v.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    const mix = (a: string, p: number, b: string) => {
      const [l1, c1, h1] = nums(a), [l2, c2, h2] = nums(b), d = ((h2 - h1 + 540) % 360) - 180;
      return `oklch(${l1 * p + l2 * (1 - p)} ${c1 * p + c2 * (1 - p)} ${(h1 + d * (1 - p) + 360) % 360})`;
    };
    // (Stage 12.9i) color-mix(in oklab, a p, b): a and b mixed straight (an achromatic colour adds no hue), as oklch()
    const mixLab = (a: string, p: number, b: string) => {
      const lab = (v: string) => { const [l, c, h] = nums(v), r = (h * Math.PI) / 180; return [l, c * Math.cos(r), c * Math.sin(r)]; };
      const [l1, a1, b1] = lab(a), [l2, a2, b2] = lab(b), A = a1 * p + a2 * (1 - p), B = b1 * p + b2 * (1 - p);
      return `oklch(${l1 * p + l2 * (1 - p)} ${Math.hypot(A, B)} ${((Math.atan2(B, A) * 180) / Math.PI + 360) % 360})`;
    };
    // (Stage 12.9i) what agent-graph.css says: a card at work's ground (its colour space, --live's share) and the pills'
    // tint on it by theme (--amap-tint-hot; none: --amap-tint)
    const AG = noComments(text.get(join(WEB, "features/agent-graph/agent-graph.css")) ?? "");
    const hotCss = AG.match(/\.amap-n--doing,[^{]*\{[^}]*background:color-mix\(in (oklab|oklch), var\(--live\) (\d+)%, var\(--amap-card\)\)/);
    const nowCss = AG.match(/\.amap-now\{[^}]*background:color-mix\(in (oklab|oklch), var\(--live\) (\d+)%, var\(--surface\)\)/);
    const tintOf = (sel: RegExp, name: string) => Number(AG.match(new RegExp(`${sel.source}\\{[^}]*${name}:(\\d+)%`))?.[1] ?? NaN);
    // (Stage 12.9j) and a card at work's pills take that tint (--amap-tint-hot): without it they keep --amap-tint and the
    // pill check below would measure a tint no card uses
    const hotRule = AG.match(/\.amap-n--doing,[^{]*\{([^}]*)\}/)?.[1] ?? "";
    expect([hotCss?.[2], nowCss?.[2], /--amap-tint:var\(--amap-tint-hot\)/.test(hotRule)]).toEqual(["9", "7", true]);
    const mixHot = hotCss![1] === "oklab" ? mixLab : mix, mixNow = nowCss![1] === "oklab" ? mixLab : mix;
    for (const [theme, vars] of [["dark", { ...Object.fromEntries(LIGHT()), ...Object.fromEntries(DARK()) }], ["light", Object.fromEntries(LIGHT())]] as const) {
      const v = new Map(Object.entries(vars));
      const c = (x: string) => parse(raw(`var(${x})`, v), v);
      const tint = (x: string, a: number, ground: Rgba) => over([...c(x).slice(0, 3), a] as Rgba, ground);
      // (agent-graph.css: the card's ground and the pills' tint by theme)
      const cardTok = theme === "dark" ? "--surface-2" : "--surface", a = theme === "dark" ? 0.17 : 0.12;
      const card = c(cardTok), pane = c("--bg");
      const check = (what: string, got: number, min: number) => { if (got < min) rows.push(`${theme} ${what}: ${got.toFixed(2)} < ${min}`); };
      for (const x of ["--live", "--success", "--attn", "--danger", "--fg-muted"]) {
        check(`pill ${x}`, ratio(c(x), tint(x, a, card)), 4.5);
        check(`summary chip ${x}`, ratio(c(x), tint(x, a, pane)), 4.5);
      }
      const liveMix = mixHot(raw("var(--live)", v), 0.09, raw(`var(${cardTok})`, v)), live = parse(liveMix, v);
      const nowMix = mixNow(raw("var(--live)", v), 0.07, raw("var(--surface)", v));
      check("the working-now box's head", ratio(c("--live"), parse(nowMix, v)), 4.5);
      for (const x of ["--fg", "--fg-muted", "--live"]) check(`${x} on a card at work`, ratio(c(x), live), 4.5);
      // (Stage 12.9i) a card at work's pill: its time (--live) on its tint over that card's ground (light was 4.48);
      // the ground and the working-now box's keep --live's hue (in oklch white's hue 0 came in: light pink 350.5, dark 90.9)
      const paneSel = theme === "dark" ? /:root\[data-theme=dark\] \.amap-pane/ : /\n\.amap-pane/;
      const hotTint = (tintOf(paneSel, "--amap-tint-hot") || tintOf(paneSel, "--amap-tint")) / 100;
      check(`pill --live on its ${hotTint * 100}% tint over a card at work`, ratio(c("--live"), tint("--live", hotTint, live)), 4.5);
      const hue = (x: string) => nums(x)[2]!, liveHue = hue(raw("var(--live)", v)), off = (h: number) => Math.abs(((h - liveHue + 540) % 360) - 180);
      for (const [what, x] of [["a card at work", liveMix], ["the working-now box", nowMix]] as const) if (off(hue(x)) > 15) rows.push(`${theme} ${what}'s ground: hue ${hue(x).toFixed(1)}, --live's ${liveHue}`);
      for (const x of ["--fg", "--fg-muted"]) check(`${x} on a card`, ratio(c(x), card), 4.5);
      for (const x of ["--live", "--success", "--attn", "--danger", "--ink-8"]) check(`stripe ${x}`, ratio(c(x), pane), 3);
      check("edge --fg-subtle", ratio(c("--fg-subtle"), pane), 3);
      // (Stage 12.4d, D635; mock .wt/notes/12.4/mocks/amap-pills contrast.ts) the state icons, no word beside them: >= 3:1
      // (WCAG 1.4.11) on every ground they sit on — the pane, a card, a pill's tint over a card, a chip's over the pane, a
      // card at work, a box head's 7% tint, the legend (--surface); dropped: its --fg-subtle icon on its --fg-muted tint
      // (lowest: dark dropped about 4.1, light needs-a-check about 4.5)
      for (const [x, tok] of [["--success", "--success"], ["--live", "--live"], ["--fg-muted", "--fg-muted"], ["--attn", "--attn"], ["--danger", "--danger"], ["--fg-subtle", "--fg-muted"], ["--fg-subtle", "--fg-subtle"]] as const) {
        const grounds: Record<string, Rgba> = { pane, card, "pill tint": tint(tok, a, card), "chip tint": tint(tok, a, pane), "card at work": live,
          "box head": parse(mix(raw(`var(${tok})`, v), 0.07, raw("var(--surface)", v)), v), legend: c("--surface") };
        for (const [g, ground] of Object.entries(grounds)) check(`icon ${x} on ${g} (${tok})`, ratio(c(x), ground), 3);
      }
      // (the card's 13% --fg border on the pane is about 1.6:1 dark, 1.2 light — not asserted: the stripe carries the card's edge)
    }
    expect(rows).toEqual([]);
  });

  test("code colours (Stage 9.9d, D467): every --hl-* >= 4.5:1 on --code-bg and both diff faces, both themes; three soft hues at most (chroma <= .08)", () => {
    const rows: string[] = [];
    for (const [theme, vars] of [["dark", { ...Object.fromEntries(LIGHT()), ...Object.fromEntries(DARK()) }], ["light", Object.fromEntries(LIGHT())]] as const) {
      const v = new Map(Object.entries(vars));
      const hl = [...v.keys()].filter((k) => k.startsWith("--hl-"));
      // (the rest read a system token: var(--fg), var(--fg-subtle), the diff's var(--success) / var(--danger))
      const hues = hl.map((k) => v.get(k)!).filter((x) => !x.startsWith("var("));
      if (hl.length !== 11 || new Set(hues).size > 3 || hues.some((x) => !x.startsWith("oklch(") || Number(x.split(/\s+/)[1]) > 0.08)) rows.push(`${theme}: ${hl.length} names, hues ${hues.join(" ")}`);
      for (const k of hl) for (const layers of [["--code-bg"], ["--code-bg", "--diff-add-bg"], ["--code-bg", "--diff-del-bg"]]) {
        const ground = layers.map((x) => parse(`var(${x})`, v)).reduce((acc, layer) => over(layer, acc));
        const got = ratio(over(parse(`var(${k})`, v), ground), ground);
        if (got < 4.5) rows.push(`${theme} ${k} on ${layers.join("+")}: ${got.toFixed(2)}`);
      }
    }
    expect(rows).toEqual([]);
  });

  // (Stage 10.2a, D482) a modal's window is glass (web/styles/glass.css --glass-sheet over a light --glass-scrim): its
  // words hold on what is under it — the app's faces (the canvas, the sidebar, a card) bare and under text, blurred (the
  // ink 35% over the face, as the other glasses are checked: R98), the scrim over them, the sheet over that, with and
  // without the sheen (it fades out by the middle). A modal's faint words are --fg-muted (.glass).
  // (Stage 10.2e) and the glass shows: the sheet no denser than the sidebar's glass (+.02) nor thinner than the
  // composer's tint, the scrim light (<= .12) so the blurred app shows through — 10.2a's .82/.8 over .14/.3 looked opaque.
  // (Stage 10.4y, D509) the scrim a weak darkening (>= .1: web-modal-glass.test.ts), still light (<= .2) so the glass shows;
  // a modal's --fg-muted is --glass-muted (a step deeper in the light theme: the darker scrim took its 4.5, the dark's ink-11).
  // (Stage 10.4b, D489) a modal's --danger is --glass-danger (a step deeper in the light theme, red-11 in the dark), and
  // the light sheet as see-through as the dark's (+.02) — 10.2e's light .68 showed little of the app.
  test("glass sheet (D482, D489): --fg, --fg-muted and the modal's --danger >= 4.5:1 on --glass-sheet over the scrimmed app, both themes; the glass shows", () => {
    const GLASS = readFileSync(join(WEB, "styles/glass.css"), "utf8");
    const rows: string[] = [], seen: string[] = [];
    for (const [theme, vars] of [
      ["dark", { ...Object.fromEntries(LIGHT()), ...Object.fromEntries(DARK()), ...Object.fromEntries(block(":root{", GLASS)), ...Object.fromEntries(block(":root[data-theme=dark]{", GLASS)) }],
      ["light", { ...Object.fromEntries(LIGHT()), ...Object.fromEntries(block(":root{", GLASS)) }],
    ] as const) {
      const v = new Map(Object.entries(vars));
      if (!v.has("--glass-danger")) rows.push(`${theme}: no --glass-danger`);
      else v.set("--danger", "var(--glass-danger)");
      if (!v.has("--glass-muted")) rows.push(`${theme}: no --glass-muted`);
      else v.set("--fg-muted", "var(--glass-muted)"); // (Stage 10.4y, D509: a step deeper in the light theme over the darker scrim)
      const text: Rgba = [...parse("var(--fg)", v).slice(0, 3), 0.35] as Rgba;
      const alpha = (k: string) => parse(`var(${k})`, v)[3];
      const [sheet, side, tint, scrim] = ["--glass-sheet", "--glass-side", "--glass-tint", "--glass-scrim"].map(alpha);
      const darkSheet = parse(block(":root[data-theme=dark]{", GLASS).get("--glass-sheet") ?? "", v)[3];
      if (!(sheet <= Math.min(side, darkSheet) + 0.02 && sheet >= tint && scrim <= 0.2)) rows.push(`${theme}: the glass hardly shows — sheet ${sheet} (sidebar ${side}, dark ${darkSheet}, composer ${tint}), scrim ${scrim}`);
      const grounds = ["--bg", "--bg-sidebar", "--surface"].flatMap((f) => [[f, [parse(`var(${f})`, v)]], [`${f}+text`, [parse(`var(${f})`, v), text]]] as const);
      for (const [name, under] of grounds.flatMap(([n, u]) => [[n, u], [`${n}+sheen`, [...u, parse("var(--glass-sheen)", v)]]] as const)) {
        let ground: Rgba;
        const layers = name.endsWith("+sheen") ? [...under.slice(0, -1), parse("var(--glass-scrim)", v), parse("var(--glass-sheet)", v), under.at(-1)!] : [...under, parse("var(--glass-scrim)", v), parse("var(--glass-sheet)", v)];
        try { ground = layers.reduce((acc, layer) => over(layer, acc)); } catch (e) { rows.push(`${theme}: ${(e as Error).message}`); continue; }
        for (const fg of ["--fg", "--fg-muted", "--danger"]) {
          const got = ratio(over(parse(`var(${fg})`, v), ground), ground);
          seen.push(`${theme} ${fg} on ${name}: ${got.toFixed(2)}`);
          if (got < 4.5) rows.push(`${theme} ${fg} on the sheet over ${name}: ${got.toFixed(2)}`);
        }
      }
    }
    expect(rows).toEqual([]);
    expect(seen.length).toBe(72);
    if (process.env.PIAYN_SHOW_CONTRAST) console.log(seen.join("\n"));
    // the system's dark block (prefers-color-scheme) has the dark's sheet and scrim
    const sys = block(":root:not([data-theme=light]){", GLASS), dark = block(":root[data-theme=dark]{", GLASS);
    expect(["--glass-sheet", "--glass-scrim", "--glass-danger", "--glass-muted"].map((k) => [k, !!dark.get(k), sys.get(k) === dark.get(k)])).toEqual([["--glass-sheet", true, true], ["--glass-scrim", true, true], ["--glass-danger", true, true], ["--glass-muted", true, true]]);
    expect(dark.get("--glass-muted")).toBe("var(--ink-11)"); // (the dark's muted as it was)
    // (D489) the dark's red stays red-11; the modals' frame (not the bars' glass) reads --glass-danger
    expect(dark.get("--glass-danger")).toBe("var(--red-11)");
    expect(noComments(GLASS)).toContain(":where(.cf-panel:not(.glass), .st-panel, .pk-panel, .pip[data-form=sheet]){ --glass-tint:var(--glass-sheet); --danger:var(--glass-danger); --fg-muted:var(--glass-muted); }");
  });

  test("amber is the question's only: var(--attn) only in ask.css and the asking rules", () => {
    const out: string[] = [];
    for (const f of CSS) {
      const css = noComments(text.get(f)!);
      for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
        if (!m[2].includes("var(--attn)") || f.endsWith("tokens.css")) continue;
        const sel = m[1].trim();
        // (Stage 9.8c: .st-attn, the shared status word "question")
        if (f.endsWith(join("ask", "ask.css")) || (/asking|\.prio-ask/.test(sel) && !/limited|stalled/.test(sel)) || sel === ".st-attn") continue;
        // (Stage 12.2a, D621; design 12.2 §3.1) the Work map's states a person looks at: needs a check, blocked, a
        // feedback waiting for its answer (Stage 12.2f: the detail's feedback state word too; Stage 12.2g: the log's
        // feedback card, waiting for its answer, and its state word; Stage 12.3b, D625: a job needing a check or blocked —
        // its filter chip and its band's pill; Stage 12.4b, D632: a task group's or a chain's, needing a check or blocked —
        // its edge and its pill) — its stylesheet only
        if (f.endsWith(join("agent-graph", "agent-graph.css")) && sel.split(",").every((x) => /^\.amap-(n--(reported|blocked|stalled|held)|sum-b--(check|blocked)|b-fb|d-fbst|fr|fr-st b|jf-b--(reported|blocked)|job--(reported|blocked)|g--(reported|blocked)|bw--check|lg--(reported|blocked))$/.test(x.trim()))) continue; // (Stage 12.4d, D635: the numbers' and the legend's needs a check, blocked)
        // (Stage 12.3c, D625) a blocked job's mark on its chip in the log (the Work map's blocked, the same state)
        if (f.endsWith(join("progress", "progress.css")) && sel === ".job-chip[data-state=blocked] > i") continue;
        out.push(`${relative(ROOT, f)}: ${sel}`);
      }
    }
    expect(out).toEqual([]);
  }, TREE_LINT_MS);
});
