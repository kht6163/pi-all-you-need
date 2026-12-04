// The menus' shared parts (Stage 5.5t, review F3): menuKeys (↑ ↓ round, Home, End; Esc and Tab close with the focus
// back) and placeUnder (under the opener, above it without room, left or right edge on its, the 8 px margin): app.js's
// until Stage 8.8e (D429), web/ui/menu-keys.ts since, run on stand-ins; the project chooser, a session's ⋯, a project
// header's ⋯ and the fork / resend menu import them, and no copy of the ring or the place is left. (worktreeItem, the
// "Own git worktree" item app.js kept for a vanilla menu nobody had any more, went with them: the fork menu's is JSX.)
// Run: bun test tests/ui-menus.test.ts
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { menuKeys, placeUnder } from "../web/ui/menu-keys.ts";
import { ROOT } from "./helpers/env.ts";
import { uiSources } from "./helpers/source.ts";

const g = globalThis as any;
const saved = { document: g.document, innerWidth: g.innerWidth, innerHeight: g.innerHeight };
afterEach(() => Object.assign(g, saved));
/** The helpers with the window as given (the focused node, its size). */
function helpers(env: { active?: unknown; innerWidth?: number; innerHeight?: number } = {}): any {
  Object.assign(g, { document: { activeElement: env.active ?? null }, innerWidth: env.innerWidth ?? 1000, innerHeight: env.innerHeight ?? 800 });
  return { menuKeys, placeUnder };
}

describe("menu helpers (Stage 5.5t)", () => {
  test("menuKeys: the arrows go round, Home and End to the ends; Esc and Tab close with the focus back, Esc goes no further; other keys pass", () => {
    const run = (key: string, at: number) => {
      const log: string[] = [];
      const items = ["a", "b", "c"].map((n) => ({ n, focus: () => log.push(`focus ${n}`) }));
      helpers({ active: at < 0 ? null : items[at] }).menuKeys({ key, preventDefault: () => log.push("prevent"), stopPropagation: () => log.push("stop") }, items, (r: boolean) => log.push(`close ${r}`));
      return log;
    };
    expect(run("ArrowDown", 0)).toEqual(["prevent", "focus b"]);
    expect(run("ArrowDown", 2)).toEqual(["prevent", "focus a"]);
    expect(run("ArrowUp", 0)).toEqual(["prevent", "focus c"]);
    expect(run("ArrowUp", -1)).toEqual(["prevent", "focus b"]); // (from outside: i -1, as before)
    expect(run("Home", 2)).toEqual(["prevent", "focus a"]);
    expect(run("End", 0)).toEqual(["prevent", "focus c"]);
    expect(run("Escape", 1)).toEqual(["prevent", "stop", "close true"]);
    expect(run("Tab", 1)).toEqual(["prevent", "close true"]);
    expect(run("a", 1)).toEqual([]);
  });
  test("placeUnder: under the opener (4 px), above it when there is no room below; its left or right edge on the opener's, inside the 8 px margin", () => {
    const place = (r: object, align: string, w: number, h: number, win = {}) => { const m: any = { style: {}, offsetWidth: w, offsetHeight: h }; helpers(win).placeUnder(m, r, align); return [m.style.left, m.style.top]; };
    const r = { left: 100, right: 300, top: 50, bottom: 80 };
    expect(place(r, "left", 200, 100)).toEqual(["100px", "84px"]);
    expect(place(r, "right", 200, 100)).toEqual(["100px", "84px"]);
    expect(place(r, "right", 120, 100)).toEqual(["180px", "84px"]);
    expect(place({ ...r, left: 900, right: 990 }, "left", 200, 100)).toEqual(["792px", "84px"]); // (the window's right margin)
    expect(place({ ...r, right: 50 }, "right", 200, 100)).toEqual(["8px", "84px"]); // (its left margin)
    expect(place({ left: 100, right: 300, top: 700, bottom: 730 }, "left", 200, 100)).toEqual(["100px", "596px"]); // (above)
    expect(place({ left: 100, right: 300, top: 40, bottom: 70 }, "left", 200, 790)).toEqual(["100px", "8px"]); // (no room either way)
    // the size given (the project chooser's width set before, its height read before it)
    const m: any = { style: {}, offsetWidth: 1, offsetHeight: 1 };
    helpers().placeUnder(m, r, "left", 300, 100);
    expect([m.style.left, m.style.top]).toEqual(["100px", "84px"]);
  });
});

test("the four menus import them, and no copy of the ring or the place is left (Stage 5.5t; web/ui/menu-keys.ts since 8.8e)", () => {
  const src = (f: string) => readFileSync(join(ROOT, f), "utf8");
  const imp = 'import { menuKeys, placeUnder } from "../../ui/menu-keys.ts";';
  // the project chooser (Stage 8.5i), the session and project header menus (8.5g), the fork menu (8.6i): React, importing them
  const chooser = src("web/features/menus/ProjectMenu.tsx"), host = src("web/features/menus/MenuHost.tsx"), fork = src("web/features/fork/ForkMenu.tsx");
  for (const [f, s] of [["ProjectMenu", chooser], ["MenuHost", host], ["ForkMenu", fork]] as const) expect([f, s.includes(imp), /L\(\)\.(menuKeys|placeUnder)/.test(s)]).toEqual([f, true, false]);
  expect(chooser).toContain('placeUnder(box, r, "left", w, h);');
  for (const x of ['menuKeys(e.nativeEvent, items(box), (refocus) => closeForkMenu(refocus))', 'placeUnder(box, btn.getBoundingClientRect(), "left")', 'className="wt-opt" role="menuitemcheckbox"']) expect([x, fork.includes(x)]).toEqual([x, true]);
  // the page's scripts lend them no more and keep no copy
  const code = uiSources().filter((f) => f.name.endsWith(".js")).map((f) => f.src).join("\n");
  const count = (s: string) => code.split(s).length - 1;
  expect([count("items[(n + items.length) % items.length].focus()"), count("Math.max(8, r.top - h - 4)"), count('el("button", "wt-opt")'), count("menuKeys("), count("placeUnder(")]).toEqual([0, 0, 0, 0, 0]);
});
