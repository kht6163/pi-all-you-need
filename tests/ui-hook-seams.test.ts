// Stage 3.4b (D104): the hooks settingsTab, sessionRow and deleteConfirm, seams for features that add to a built-in part
// of the page (a card in Settings > Models, a mark on a list row, lines in the delete confirmation). No handler is
// registered in this stage (nor pinned as none: wave B adds them in app.d fragments). The functions that emit them are
// React's now and run in their own tests (below); this file keeps the hook list's shape (Stage 8.9c: the source runs of
// app.js's functions went with them).
import { describe, expect, test } from "bun:test";
import { headSource } from "./helpers/source.ts"; // (the hook list: the page head, web/core/page-head.ts, Stage 8.8e)

const declared: string[] = JSON.parse(/const App: any = hookRegistry\((\[[^\]]*\])\);/.exec(headSource())![1]!);
describe("the hook list (Stage 3.4b)", () => {
  test("one name per line, the three seams declared", () => {
    const list = /const App: any = hookRegistry\((\[[^\]]*\])\);/.exec(headSource())![1]!;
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
