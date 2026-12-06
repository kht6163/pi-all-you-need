// (Stage 10.1b, D473) The design system's sheet s5 "app parts" (Notion "디자인 시스템" 5b; /tmp/ui-2026 src/parts.css
// .pal .dlg .msheet .st): the command palette (#launcher) is glass — the composer's tint, over no scrim (the app under
// it), 520 wide, the menu's radius — while the branch picker that borrows its rows (.ln-*) stays an opaque sheet; the
// session menu (#session-menu in #app: no glass among its ancestors) is glass, the two menus in #sidebar are not (the
// desktop sidebar is a glass: a backdrop root, so a glass in it would be glass on glass); a menu's one red entry is its
// last, after a separator. The live counts (at most four glass, no backdrop root): tests/e2e.d/core-menus.ts.
// Run: timeout 300 bun run t tests/web-palette.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cssParts } from "../src/web-build.ts";
import { ROOT } from "./helpers/env.ts";

const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
type Rule = { wrap: string; sel: string; body: string };
const rules = (f: string): Rule[] => cssParts(read(f)).filter((p): p is Rule => !("text" in p));
/** The declarations of `f`'s rules (outside @media) whose selector list has `sel`, joined, spaces gone. */
const decls = (f: string, sel: string) => rules(f).filter((r) => !r.wrap && r.sel.split(",").map((s) => s.trim().replace(/\s+/g, " ")).includes(sel)).map((r) => r.body).join(";").replace(/\s+/g, "");
/** The class lists the TSX source `f` gives to elements, as written. */
const classes = (f: string) => [...read(f).matchAll(/className="([^"]+)"/g)].map((m) => m[1]!);

describe("the command palette (sheet s5 .pal, F31)", () => {
  test("#launcher's panel is a glass with its rim; the shortcuts list (#keys) is an opaque dialog", () => {
    const c = classes("web/features/launcher/Launcher.tsx");
    expect(c.filter((x) => x.includes("ln-panel"))).toEqual(["cf-panel ln-panel glass rim"]);
    expect(c.filter((x) => x.includes("keys-panel"))).toEqual(["cf-panel keys-panel"]);
  });

  test("no scrim behind it (the app is what its glass shows); 520 wide, the menu's radius, the field a 40 px row over a glass line", () => {
    const f = "web/features/launcher/launcher.css";
    expect(decls(f, "#ln-backdrop")).toContain("background:none");
    const panel = decls(f, "#launcher .ln-panel");
    for (const d of ["width:min(520px,100%)", "border-radius:var(--r-menu)", "padding:6px"]) expect([d, panel.includes(d)]).toEqual([d, true]);
    expect([decls(f, ".ln-q").includes("height:40px"), decls(f, "#launcher .ln-search").includes("border-color:var(--glass-line)")]).toEqual([true, true]);
  });

  test("the branch picker borrows the rows only: its panel is no glass, and the palette's glass rules name #launcher", () => {
    expect(read("web/features/branch/Picker.tsx")).toContain(`panel="ln-panel bp-panel"`);
    expect(rules("web/features/launcher/launcher.css").some((r) => /#launcher/.test(r.sel))).toBe(true);
    // every launcher.css rule that sets a glass-only look is #launcher's (the branch picker's .launcher box shares the rest)
    for (const r of rules("web/features/launcher/launcher.css").filter((x) => /--glass|var\(--r-menu\)/.test(x.body))) expect([r.sel, /#launcher/.test(r.sel)]).toEqual([r.sel, true]);
  });
});

describe("5b: the login card, the modal sheets, the settings form (sheet s5 .dlg .msheet .st)", () => {
  test("the login card is an opaque dialog face (a hairline inside, the popover's shadow, no border); one filled button; the language picker a field (surface, strong hairline)", () => {
    const f = "web/features/frame/frame.css";
    expect(decls(f, ".login-card")).toContain("border:0;");
    expect(decls(f, ".login-card")).toContain("box-shadow:inset0001pxvar(--border),var(--shadow-pop)");
    const sel = decls(f, ".login-lang .lang-select");
    for (const d of ["height:var(--control-h)", "border:0", "border-radius:var(--r-sm)", "background:var(--surface)", "box-shadow:inset0001pxvar(--border-strong)"]) expect([d, sel.includes(d)]).toEqual([d, true]);
    expect(classes("web/features/frame/Login.tsx").filter((c) => /\bbtn-primary\b/.test(c)).length).toBe(1);
  });

  test("push and PR watch are modal sheets: 520 wide, a head of the bar's height over a hairline (title and close), their last actions a foot band", () => {
    // (the foot's selector names no class of the frame's: its rule stays in the sheet's lazy stylesheet)
    for (const [f, p, foot] of [["web/features/push/push.css", "psh", ".psh-actions:last-child"], ["web/features/pr-watch/pr-watch.css", "prw", ".prw-input ~ .prw-actions"]] as const) {
      expect([p, decls(f, `.${p}-panel`).includes("width:min(520px,100%)")]).toEqual([p, true]);
      const head = decls(f, `.${p}-head`);
      for (const d of ["height:var(--top-h)", "box-shadow:inset0-1px0var(--border)"]) expect([p, d, head.includes(d)]).toEqual([p, d, true]);
      const band = decls(f, foot);
      for (const d of ["background:var(--band)", "box-shadow:inset01px0var(--border)"]) expect([p, d, band.includes(d)]).toEqual([p, d, true]);
      expect([p, /border-top-color/.test(read(f))]).toEqual([p, false]); // (the panel has no border since 9.8e: no stripe left)
    }
  });

  test("the settings form: hairline edges, tabs of the small radius chosen at weight 500, a segmented group in a hairline, a row's name at 500", () => {
    const f = "web/features/settings/settings.css";
    // ((Stage 10.2a, D482) the window is glass: its edge the glass's inset lines, no border or face of its own)
    expect([/border:|background:/.test(decls(f, ".st-panel")), decls(f, ".st-tabs").includes("border-right:1pxsolidvar(--border)")]).toEqual([false, true]);
    expect([decls(f, ".st-tab").includes("border-radius:var(--r-sm)"), decls(f, ".st-tab[aria-selected=true]").includes("font-weight:500")]).toEqual([true, true]);
    const seg = decls(f, ".st-seg");
    for (const d of ["padding:2px", "border-radius:var(--r-sm)", "box-shadow:inset0001pxvar(--border)"]) expect([d, seg.includes(d)]).toEqual([d, true]);
    expect(decls(f, ".st-seg .seg-btn[aria-checked=true]")).toContain("font-weight:500");
    expect(decls("web/features/general/general.css", "#st-general .ap-label")).toContain("font-weight:500"); // (Stage 10.2b: General's own lazy stylesheet)
  });
});

describe("the menus' glass and their red entry (sheet s5, web/features/menus)", () => {
  test("#session-menu (in #app) is a glass in its frame and once drawn; #project-head-menu and #project-menu (in #sidebar) are not", () => {
    const frame = read("web/features/menus/MenuHost.tsx"), box = read("web/features/menus/Menus.tsx"), chooser = read("web/features/menus/ProjectMenu.tsx");
    expect(frame).toContain(`<div id="session-menu" className="menu glass rim"`);
    expect(frame).toContain(`<div id="project-head-menu" className="menu" `);
    expect([chooser.includes(`className="menu proj-menu"`), /glass/.test(chooser)]).toEqual([true, false]);
    expect(box).toContain(`className={kind === "session" ? "menu glass rim" : "menu"}`);
  });

  test("a glass menu has no border of its own (the glass's edge is its rim and line)", () => {
    expect(decls("web/features/menus/menus.css", ".menu.glass")).toContain("border:0");
  });

  test("the project header menu's delete sits after a separator (headMenu 29), as the session menu's (140, 150)", () => {
    const src = read("web/features/menus/index.ts");
    expect(src).toMatch(/entry\("headMenu", 29, \(menu: MenuBuilder\) => menu\.sep\(\)\)/);
    expect(read("web/features/projects/index.ts")).toMatch(/entry\("headMenu", 30,[^\n]*act: "delete"[^\n]*cls: "danger"/);
  });
});
