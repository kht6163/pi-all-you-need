// The menus' shared parts (Stage 5.5t, review F3): app.js menuKeys (↑ ↓ round, Home, End; Esc and Tab close with the
// focus back), placeUnder (under the opener, above it without room, left or right edge on its, the 8 px margin) and
// worktreeItem (the "Own git worktree" checkbox item), run on stand-ins; the project chooser, a session's ⋯, a project
// header's ⋯ and the fork / resend menu use them, and no copy of the ring, the place or the item is left.
// Run: bun test tests/ui-menus.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { fakeDoc, ser } from "./helpers/fakedom.ts";
import { appSource, fnBody, publicSource, uiSources } from "./helpers/source.ts";

const app = appSource();
function helpers(env: { active?: unknown; innerWidth?: number; innerHeight?: number } = {}) {
  const document = { activeElement: env.active ?? null };
  const el = (tag: string, cls?: string, text?: string) => { const n = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const icon = (name: string) => { const n = fakeDoc.createElement("svg"); n.setAttribute("data-icon", name); return n; };
  const t = (k: string) => `T(${k})`;
  return new Function("document", "el", "icon", "t", "innerWidth", "innerHeight", `${["menuKeys", "placeUnder", "worktreeItem"].map((n) => `${fnBody(app, n)}\n}\n`).join("")}return { menuKeys, placeUnder, worktreeItem };`)(document, el, icon, t, env.innerWidth ?? 1000, env.innerHeight ?? 800);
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
  test("worktreeItem: a menuitemcheckbox with its box, label and hint", () => {
    const n = helpers().worktreeItem(true, "fork.worktree", "fork.worktreeHint");
    expect([n.type, n.title, n.dataset.act, n.attrs]).toEqual(["button", "T(fork.worktreeHint)", "worktree", { role: "menuitemcheckbox", "aria-checked": "true" }]);
    expect(ser(n)).toBe('<button role="menuitemcheckbox" aria-checked="true" class="wt-opt"><span class="wt-box"><svg data-icon="check"></svg></span><span>T(fork.worktree)</span></button>');
    expect(helpers().worktreeItem(false, "a", "b").attrs["aria-checked"]).toBe("false");
  });
});

test("the four menus use them, and no copy of the ring, the place or the item is left (Stage 5.5t)", () => {
  for (const [menu, items, close] of [["fork-menu", "forkMenuItems", "closeForkMenu"]]) {
    expect(app).toContain(`$("${menu}").addEventListener("keydown", (e) => menuKeys(e, ${items}(), ${close}));`);
  }
  // (Stage 8.5i) the project chooser is React (web/features/menus/ProjectMenu.tsx): the same lent menuKeys / placeUnder
  expect(readFileSync(join(ROOT, "web/features/menus/ProjectMenu.tsx"), "utf8")).toContain('L().placeUnder?.(box, r, "left", w, h);');
  // (Stage 8.5g) the session and project header menus are React (web/features/menus/MenuHost.tsx): the same helpers, lent
  expect(publicSource("app.d/bridge.js")).toContain("menuKeys: (e, items, close) => menuKeys(e, items, close), placeUnder: (m, r, align, w, h) => placeUnder(m, r, align, w, h),");
  expect(fnBody(app, "placeForkMenu")).toContain('placeUnder(m, btn.getBoundingClientRect(), "left");');
  for (const f of ["openForkMenu", "openResendMenu"]) expect([f, fnBody(app, f).includes('const wt = worktreeItem(forkWorktree, "fork.worktree", "fork.worktreeHint");')]).toEqual([f, true]);
  const code = uiSources().filter((f) => f.name.endsWith(".js")).map((f) => f.src).join("\n");
  const count = (s: string) => code.split(s).length - 1;
  expect([count("items[(n + items.length) % items.length].focus()"), count("Math.max(8, r.top - h - 4)"), count('el("button", "wt-opt")')]).toEqual([1, 1, 1]);
});
