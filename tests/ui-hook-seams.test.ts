// Stage 3.4b (D104): the hooks settingsTab, sessionRow and deleteConfirm, seams for features that add to a built-in part
// of the page (a card in Settings > Models, a mark on a list row, lines in the delete confirmation). No handler is
// registered in this stage (nor pinned as none: wave B adds them in app.d fragments): these tests run app.js's own functions (sessionRow, removeSession, selectTab, catchUp, as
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

describe("sessionRow", () => {
  const env = (App: any) => ({
    App, el, icon, t: (k: string, p: any = {}) => `${k}${p.title ? `:${p.title}` : ""}`, current: "2", seen: new Map(), since: 0, marked: new Set(),
    sessionTitle: (x: string) => x || "untitled", projectOfSession: () => null, projectLabel: () => "", knownSessions: () => [],
    fullTime: () => "", projSq: () => el("span", "sq"), rowStatus: () => "", rowMark: () => "", fillState: () => {}, relTime: () => "now",
    leaveSettings: () => {}, openSession: () => {}, setDrawer: () => {}, openMenu: () => {},
  });

  test("emits (s, line, row) after the fork / worktree icons, before the status mark; no handler: the row as before", () => {
    const s = { id: "7", title: "Fix it", worktree: { branch: "wt-7" }, forkedFrom: { sessionId: "3" } };
    const plain = load(["sessionRow"], env(makeApp()), "sessionRow")(s, 0);
    const App = makeApp(), seen: any[] = [];
    App.on("sessionRow", (x: any, line: any, row: any) => { seen.push([x, line, row]); line.append(el("span", "s-sample")); }, 10);
    const row = load(["sessionRow"], env(App), "sessionRow")(s, 0);
    expect(seen.length).toBe(1);
    const [x, line, r] = seen[0];
    expect(x).toBe(s);
    expect(r).toBe(row);
    expect([r.className, r.dataset.id]).toEqual(["s-row", "7"]);
    expect(line.className).toBe("s-line");
    expect(line.parentNode.nodeName).toBe("A"); // the row's link (its line)
    expect(line.children.map((c: any) => c.className)).toEqual(["s-title", "i git-fork s-fork", "i git-branch s-wt", "s-sample", "s-state"]);
    expect(ser(plain)).toBe(ser(row).replace('<span class="s-sample"></span>', ""));
  });
});

describe("deleteConfirm", () => {
  // removeSession over a confirmDanger stub that records the options and answers no (nothing is deleted); setTimeout
  // records its callbacks, which the test fires itself (fire()) once the lines it means to arrive in time have arrived
  function setup(App: any, texts: Record<string, string> = {}) {
    const asked: any[] = [], timers: [number, () => void][] = [];
    const tr = { ...texts };
    const env = {
      App, t: (k: string, p: any = {}) => (tr[k] ?? k).replace(/\{(\w+)\}/g, (_m, n) => String(p[n])), current: "5", busy: false,
      sessionTitle: (x: string) => x, api: async () => { throw new Error("no delete in this test"); }, notice: () => {},
      forgetSession: () => {}, refreshSessions: async () => {},
      confirmDanger: (o: any) => { asked.push(o); return Promise.resolve(false); },
      setTimeout: (f: () => void, ms: number) => { timers.push([ms, f]); return 0; },
    };
    const fire = () => { for (const [, f] of timers.splice(0)) f(); };
    return { asked, timers, fire, tr, removeSession: load(["removeSession"], env, "removeSession", "let deleting = null;") };
  }
  const s = { id: "9", title: "Old work" };
  const turn = () => new Promise<void>((r) => setImmediate(r)); // (a macrotask: all pending promise jobs run first, as before a fetch's answer)

  test("no handler: the confirmation opens at once (no wait), with its one line", async () => {
    const { asked, timers, removeSession } = setup(makeApp(), { "delete.confirm": "Delete {title}?" });
    const done = removeSession(s);
    expect(asked.length).toBe(1); // before any microtask ran
    expect(asked[0].body()).toEqual([["cf-warn", "Delete Old work?"]]);
    expect(timers).toEqual([]);
    await done;
  });

  test("handlers get (s, add); lines in add order after the session's own, incl. one that arrives later but by 1.5 s; late, rejected, non-function and throwing ones add nothing", async () => {
    const App = makeApp(), got: any[] = [];
    let soon!: (v: unknown) => void, late!: (v: unknown) => void;
    App.on("deleteConfirm", (x: any, add: any) => { got.push(x); add(Promise.resolve(() => ["cf-warn", "first"])); add(new Promise(() => {})); add(new Promise((r) => { soon = r; })); }, 10);
    App.on("deleteConfirm", (_x: any, add: any) => { add(Promise.reject(new Error("down"))); add(Promise.resolve(null)); add("text"); add(() => { throw new Error("bad"); }); add(() => "no pair"); add(new Promise((r) => { late = r; })); }, 20);
    App.on("deleteConfirm", (_x: any, add: any) => add(() => ["cf-note", "second"]), 30); // (a function, no promise)
    const { asked, timers, fire, removeSession } = setup(App, { "delete.confirm": "Delete {title}?" });
    const done = removeSession(s);
    expect(got).toEqual([s]);
    expect(timers.length).toBe(10); // one 1.5 s cap per add
    for (const [ms] of timers) expect(ms).toBe(1500);
    await turn();
    expect(asked.length).toBe(0); // waits for the lines first (two never settle, one comes later)
    soon(() => ["cf-note", "async"]); // a line that arrives after a turn (as a fetch answers), before 1.5 s
    await turn();
    expect(asked.length).toBe(0);
    fire(); // 1.5 s: the rest give up
    late(() => ["cf-note", "too late"]);
    await done;
    expect(asked.length).toBe(1);
    expect(asked[0].body()).toEqual([["cf-warn", "Delete Old work?"], ["cf-warn", "first"], ["cf-note", "async"], ["cf-note", "second"]]);
  });

  test("a handler that throws during the emit: the lines added before it stay, the handlers after it are skipped, the confirmation still opens", async () => {
    const App = makeApp();
    App.on("deleteConfirm", (_x: any, add: any) => add(() => ["cf-note", "kept"]), 10);
    App.on("deleteConfirm", (x: any) => { if (!x.team) throw new TypeError("no team on this row"); }, 20);
    App.on("deleteConfirm", (_x: any, add: any) => add(() => ["cf-note", "skipped"]), 30);
    const { asked, removeSession } = setup(App, { "delete.confirm": "Delete {title}?" });
    await removeSession(s);
    expect(asked.length).toBe(1);
    expect(asked[0].body()).toEqual([["cf-warn", "Delete Old work?"], ["cf-note", "kept"]]);
    const alone = makeApp();
    alone.on("deleteConfirm", () => { throw new Error("bad"); }, 10);
    const one = setup(alone, { "delete.confirm": "Delete {title}?" });
    const done = one.removeSession(s);
    expect(one.asked.length).toBe(1); // nothing added: at once, as without a handler
    expect(one.asked[0].body()).toEqual([["cf-warn", "Delete Old work?"]]);
    await done;
  });

  test("the lines are functions, called at each render: a language switch redraws them", async () => {
    const App = makeApp();
    let lang = "en";
    App.on("deleteConfirm", (_x: any, add: any) => add(Promise.resolve(() => ["cf-note", lang === "en" ? "Members stay" : "팀원은 남아요"])), 10);
    const { asked, tr, removeSession } = setup(App, { "delete.confirm": "Delete {title}?" });
    await removeSession(s);
    expect(asked[0].body()).toEqual([["cf-warn", "Delete Old work?"], ["cf-note", "Members stay"]]);
    lang = "ko"; tr["delete.confirm"] = "{title} 삭제할까요?";
    expect(asked[0].body()).toEqual([["cf-warn", "Old work 삭제할까요?"], ["cf-note", "팀원은 남아요"]]);
  });
});

describe("settingsTab", () => {
  // selectTab and catchUp over stubs that record the calls in order
  function setup(over: Record<string, unknown> = {}) {
    const App = makeApp(), calls: string[] = [];
    App.on("settingsTab", (tab: string) => calls.push(`hook:${tab}`), 10);
    const node = () => ({ setAttribute: () => {}, focus: () => {}, hidden: false });
    const env = {
      App, $: () => node(), stTabs: () => [], mobile: { matches: false }, pvBusy: false, pvModelBusy: false, flowActive: () => false, page: "settings",
      loadProvider: () => calls.push("providers"), loadSettingsModels: () => calls.push("models"), loadSettingsProjects: () => calls.push("projects"),
      settingsPanes: new Map([["sample", () => calls.push("sample-pane")]]), syncSettingsGeneral: () => calls.push("general"), bridgeTab: (tab: string) => calls.push(`bridge:${tab}`),
      syncHash: () => calls.push("hash"), refreshMe: () => { calls.push("me"); return Promise.resolve(); },
      ...over,
    };
    const fns = load(["selectTab", "catchUp"], env, "{ selectTab, catchUp, tab: (x) => { settingsTab = x; } }", "let settingsTab = null;");
    return { calls, ...fns };
  }

  test("selectTab: emits (tab) once after the tab's own load and the React stores' showing, before the URL names it; every tab, built-in or a feature's", () => {
    for (const [tab, load] of [["models", "models"], ["providers", "providers"], ["projects", "projects"], ["sample", "sample-pane"], ["general", "general"]]) {
      const { calls, selectTab } = setup();
      selectTab(tab, false);
      expect(calls).toEqual([load, `bridge:${tab}`, `hook:${tab}`, "hash"]);
    }
    // (Stage 8.2a, D417) a React tab (web/core/settings.tsx) has no vanilla load: only the showing
    const { calls, selectTab } = setup();
    selectTab("lsp", false);
    expect(calls).toEqual(["bridge:lsp", "hook:lsp", "hash"]);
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
