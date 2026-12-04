// Stage 3.4b (D104): the hooks settingsTab, sessionRow and deleteConfirm, seams for features that add to a built-in part
// of the page (a card in Settings > Models, a mark on a list row, lines in the delete confirmation). No handler is
// registered in this stage (nor pinned as none: wave B adds them in app.d fragments): these tests run app.js's own functions (removeSession, selectTab, catchUp, as
// served) over stubs with the real hook registry (lib.js hookRegistry over app.js's declared names) and a sample
// handler, and check that each emits with the documented arguments at the documented place, and that without a handler
// nothing changes (the delete confirmation opens at once, with its one line).
import { describe, expect, test } from "bun:test";
import { appSource, fnBody, loadLib } from "./helpers/source.ts";
import { fakeDoc, ser } from "./helpers/fakedom.ts";

const app = appSource();
const { hookRegistry } = loadLib();
const declared: string[] = JSON.parse(/const App = window\.PiaynLib\.hookRegistry\((\[[^\]]*\])\);/.exec(app)![1]!);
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
    const list = /const App = window\.PiaynLib\.hookRegistry\((\[[^\]]*\])\);/.exec(app)![1]!;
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

describe("settingsTab", () => {
  // selectTab and catchUp over stubs that record the calls in order
  function setup(over: Record<string, unknown> = {}) {
    const App = makeApp(), calls: string[] = [];
    App.on("settingsTab", (tab: string) => calls.push(`hook:${tab}`), 10);
    const node = () => ({ setAttribute: () => {}, focus: () => {}, hidden: false });
    const env = {
      App, $: () => node(), stTabs: () => [], mobile: { matches: false }, pvBusy: false, pvModelBusy: false, flowActive: () => false, page: "settings",
      loadProvider: () => calls.push("providers"), loadSettingsModels: () => calls.push("models"),
      settingsPanes: new Map([["sample", () => calls.push("sample-pane")]]), syncSettingsGeneral: () => calls.push("general"), bridgeTab: (tab: string) => calls.push(`bridge:${tab}`),
      syncHash: () => calls.push("hash"), refreshMe: () => { calls.push("me"); return Promise.resolve(); },
      ...over,
    };
    const fns = load(["selectTab", "catchUp"], env, "{ selectTab, catchUp, tab: (x) => { settingsTab = x; } }", "let settingsTab = null;");
    return { calls, ...fns };
  }

  test("selectTab: emits (tab) once after the tab's own load and the React stores' showing, before the URL names it; every tab, built-in or a feature's", () => {
    for (const [tab, load] of [["models", "models"], ["providers", "providers"], ["sample", "sample-pane"], ["general", "general"]]) {
      const { calls, selectTab } = setup();
      selectTab(tab, false);
      expect(calls).toEqual([load, `bridge:${tab}`, `hook:${tab}`, "hash"]);
    }
    // (Stage 8.2a, D417) a React tab (web/core/settings.tsx) has no vanilla load: only the showing
    const { calls, selectTab } = setup();
    selectTab("lsp", false);
    expect(calls).toEqual(["bridge:lsp", "hook:lsp", "hash"]);
    const p2 = setup(); // (Stage 8.5k) Settings > Projects too
    p2.selectTab("projects", false);
    expect(p2.calls).toEqual(["bridge:projects", "hook:projects", "hash"]);
  });

  test("catchUp: emits (the open tab) after its reload only while settings is open; never under a running sign-in", () => {
    const open = setup();
    open.tab("models");
    open.catchUp();
    expect(open.calls).toEqual(["models", "bridge:models", "hook:models"]); // (Stage 8.2a) a React tab loads again on its showing
    const chat = setup({ page: "chat" });
    chat.tab("models");
    chat.catchUp();
    expect(chat.calls).toEqual(["me"]);
    const busy = setup({ pvBusy: true });
    busy.tab("models");
    busy.catchUp();
    expect(busy.calls).toEqual([]);
  });
});
