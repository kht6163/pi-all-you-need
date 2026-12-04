// Stage 3.4b (D104): the hooks settingsTab, sessionRow and deleteConfirm, seams for features that add to a built-in part
// of the page (a card in Settings > Models, a mark on a list row, lines in the delete confirmation). No handler is
// registered in this stage (nor pinned as none: wave B adds them in app.d fragments): these tests run app.js's own functions (removeSession, selectTab, catchUp, as
// served) over stubs with the real hook registry (lib.js hookRegistry over app.js's declared names) and a sample
// handler, and check that each emits with the documented arguments at the documented place, and that without a handler
// nothing changes (the delete confirmation opens at once, with its one line).
import { describe, expect, test } from "bun:test";
import { appSource, fnBody, headSource, loadLib } from "./helpers/source.ts"; // (the hook list: the page head, web/core/page-head.ts, Stage 8.8e)
import { fakeDoc, ser } from "./helpers/fakedom.ts";

const app = appSource();
const { hookRegistry } = loadLib();
const declared: string[] = JSON.parse(/const App: any = L\.hookRegistry\((\[[^\]]*\])\);/.exec(headSource())![1]!);
const makeApp = () => hookRegistry(declared);
/** Runs app.js's functions `names` in a scope holding `env` (as parameters) and `lets` (declared with let); returns `ret`. */
function load(names: string[], env: Record<string, unknown>, ret: string, lets = "") {
  const keys = Object.keys(env);
  return new Function(...keys, `"use strict";\n${lets}\n${names.map((f) => `${fnBody(app, f)}\n}\n`).join("")}return ${ret};`)(...keys.map((k) => env[k]));
}
const el = (tag: string, cls?: string, text?: string) => { const n: any = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const icon = (name: string, cls?: string) => el("svg", `i ${name}${cls ? ` ${cls}` : ""}`);

describe("the hook list (Stage 3.4b)", () => {
  test("one name per line, the three seams declared", () => {
    const list = /const App: any = L\.hookRegistry\((\[[^\]]*\])\);/.exec(headSource())![1]!;
    const lines = list.split("\n").slice(1, -1);
    expect(lines.length).toBe(declared.length);
    for (const l of lines) expect(l).toMatch(/^ {2}"\w+",?$/);
    expect(lines.at(-1)).not.toEndWith(",");
    for (const h of ["settingsTab", "sessionRow", "deleteConfirm"]) expect(declared).toContain(h);
  });
});

// (sessionRow: the list's row is React since Stage 8.5d, its HostSlot gives a handler (s, part) inside the row's line,
// after the fork / worktree icons, before the status mark: tests/web-sidebar.test.tsx)

// (Stage 8.5g) deleteConfirm: removeSession is web/features/menus/actions.ts', its tests moved to tests/web-menus.test.tsx

// (settingsTab: selectTab and catchUp are web/features/settings/frame.ts's since Stage 8.7g, D426 — the hook's order
// after the tab's own load and before the URL, never under a running sign-in: tests/web-settings.test.tsx)
