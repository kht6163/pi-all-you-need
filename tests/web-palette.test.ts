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
