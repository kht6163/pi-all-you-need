// The modal sheets' shared frame (Stage 5.5o, review F1): app.js's sheetFrame / sheetOpener / sheetShow / sheetHide /
// focusBack / trapTab / cycleTab, run on stand-ins, and every sheet over the app built and opened and closed through
// them (all designs, the subagents board, Running now, the subagents list, the SSH login question, push, usage, PR
// watch, the branch picker, background, scheduled messages), with no copy of the focus-back guard or of a Tab loop left
// in the page's code. That the sheets' DOM is what it was before: their own tests and the e2e modules.
// Run: bun test tests/ui-sheets.test.ts
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc } from "./helpers/fakedom.ts";
import { SHEET_HELPERS, appSource, fnBody, publicSource, sheetSource, uiSources } from "./helpers/source.ts";

type Log = unknown[][];
/** The helpers over stand-ins that log what they are asked, in order. */
function helpers(o: { active?: any; drawer?: boolean } = {}) {
  const log: Log = [];
  const app: any = {};
  Object.defineProperty(app, "inert", { set: (v) => log.push(["app.inert", v]), get: () => undefined });
  const body = { classList: { contains: (c: string) => c === "drawer-open" && !!o.drawer } };
  const document = { ...fakeDoc, body, activeElement: o.active === "body" ? body : o.active ?? null };
  const env = {
    el: (tag: string, cls?: string) => { const n = fakeDoc.createElement(tag); if (cls) n.className = cls; return n; },
    App: { closeOverlays: (occasion: string) => log.push(["closeOverlays", occasion]) },
    setDrawer: (open: boolean) => log.push(["setDrawer", open]),
    backStack: { open: (name: string, back: unknown) => log.push(["backStack.open", name, back]), close: (name: string) => log.push(["backStack.close", name]) },
    $: (id: string) => (id === "app" ? app : null),
    syncInert: () => log.push(["syncInert"]),
    document,
  };
  const f = new Function(...Object.keys(env), `${sheetSource()}\nreturn { ${SHEET_HELPERS.join(", ")} };`)(...Object.values(env));
  return { ...f, log, body };
}
/** A focus target: `ok` parts as given (in the page, not under [inert], shown); its focus() logs. */
function target(log: Log, name: string, ok: { connected?: boolean; inert?: boolean; shown?: boolean } = {}) {
  return { name, isConnected: ok.connected ?? true, closest: (sel: string) => (sel === "[inert]" && ok.inert ? {} : null), getClientRects: () => (ok.shown ?? true ? [1] : []), focus() { log.push(["focus", name]); } };
}
const key = (log: Log, shiftKey = false) => ({ key: "Tab", shiftKey, preventDefault: () => log.push(["preventDefault"]) });

describe("app.js modal sheet helpers (Stage 5.5o)", () => {
  test("sheetFrame: a hidden .confirm box in the body's order, a backdrop and a dialog panel labelled by its title", () => {
    const h = helpers();
    const a = h.sheetFrame({ id: "x-sheet", box: "launcher x-list", panel: "ln-panel x-panel", title: "x-title", backdrop: "x-backdrop" });
    expect([a.box.nodeName, a.box.className, a.box.id, a.box.hidden, a.box.childNodes]).toEqual(["DIV", "confirm launcher x-list", "x-sheet", true, [a.back, a.panel]]);
    expect([a.back.nodeName, a.back.className, a.back.id]).toEqual(["DIV", "cf-backdrop", "x-backdrop"]);
    expect([a.panel.nodeName, a.panel.className, a.panel.attrs, a.panel.tabIndex]).toEqual(["DIV", "cf-panel ln-panel x-panel", { role: "dialog", "aria-modal": "true", "aria-labelledby": "x-title" }, undefined]);
    const b = h.sheetFrame({ id: "y", box: "y-board", panel: "y-pnl", tag: "section", title: "y-title", focusable: true });
    expect([b.panel.nodeName, b.panel.tabIndex, b.back.id]).toEqual(["SECTION", -1, undefined]);
  });
  test("sheetOpener: the overlays of open:overlay close, then the drawer if it is open; the opener is where the focus was, never the body", () => {
    const btn = new FakeEl("BUTTON");
    for (const [active, drawer, want, log] of [
      [btn, true, btn, [["closeOverlays", "open:overlay"], ["setDrawer", false]]],
      [btn, false, btn, [["closeOverlays", "open:overlay"]]],
      ["body", false, null, [["closeOverlays", "open:overlay"]]],
      [null, false, null, [["closeOverlays", "open:overlay"]]],
    ] as const) {
      const h = helpers({ active, drawer });
      expect(h.sheetOpener()).toBe(want);
      expect(h.log).toEqual(log);
    }
  });
  test("sheetShow / sheetHide: shown as a back-stack layer with #app inert; hidden, the layer gone, emptied, #app as given, the sidebar synced", () => {
    const h = helpers();
    const box: any = { hidden: true };
    const back = () => {};
    h.sheetShow(box, "x", back);
    expect([box.hidden, h.log]).toEqual([false, [["backStack.open", "x", back], ["app.inert", true]]]);
    h.log.length = 0;
    const seen: unknown[] = [];
    h.sheetHide(box, "x", () => { seen.push(box.hidden); h.log.push(["clean"]); });
    expect([box.hidden, seen, h.log]).toEqual([true, [true], [["backStack.close", "x"], ["clean"], ["app.inert", false], ["syncInert"]]]);
    h.log.length = 0;
    h.sheetHide(box, "y", undefined, true); // (one over another modal: #app as it was)
    expect(h.log).toEqual([["backStack.close", "y"], ["app.inert", true], ["syncInert"]]);
  });
  test("focusBack: only a node still in the page, not inert and shown takes the focus; true when it did", () => {
    const h = helpers();
    expect(h.focusBack(target(h.log, "a"))).toBe(true);
    for (const ok of [{ connected: false }, { inert: true }, { shown: false }]) expect(h.focusBack(target(h.log, "b", ok))).toBe(false);
    expect([h.focusBack(null), h.focusBack(undefined)]).toEqual([false, false]);
    expect(h.log).toEqual([["focus", "a"]]);
  });
  test("trapTab: past the last stop to the first, Shift+Tab before the first to the last; between them the browser moves", () => {
    const [a, b, c] = ["a", "b", "c"].map((n) => ({ name: n }) as any);
    const tab = (active: any, shift: boolean) => {
      const g = helpers({ active });
      for (const s of [a, b, c]) s.focus = () => g.log.push(["focus", s.name]);
      g.trapTab(key(g.log, shift), [a, b, c]);
      return g.log;
    };
    expect(tab(c, false)).toEqual([["preventDefault"], ["focus", "a"]]);
    expect(tab(a, true)).toEqual([["preventDefault"], ["focus", "c"]]);
    expect(tab(b, false)).toEqual([]);
    expect(tab(b, true)).toEqual([]);
    expect(tab(null, true)).toEqual([["preventDefault"], ["focus", "c"]]); // (from outside the stops: Shift+Tab to the last)
    expect(tab(null, false)).toEqual([]);
    const g = helpers({ active: a });
    g.trapTab(key(g.log), []);
    expect(g.log).toEqual([]);
  });
  test("cycleTab: every press moves one stop in a ring", () => {
    const [a, b, c] = ["a", "b", "c"].map((n) => ({ name: n }) as any);
    const tab = (active: any, shift: boolean, list = [a, b, c]) => {
      const g = helpers({ active });
      for (const s of list) s.focus = () => g.log.push(["focus", s.name]);
      g.cycleTab(key(g.log, shift), list);
      return g.log;
    };
    expect(tab(a, false)).toEqual([["preventDefault"], ["focus", "b"]]);
    expect(tab(c, false)).toEqual([["preventDefault"], ["focus", "a"]]);
    expect(tab(a, true)).toEqual([["preventDefault"], ["focus", "c"]]);
    expect(tab(b, true)).toEqual([["preventDefault"], ["focus", "a"]]);
    expect(tab(null, false)).toEqual([["preventDefault"], ["focus", "a"]]);
    expect(tab(a, false, [])).toEqual([]);
  });
});

describe("the sheets over the app use them (Stage 5.5o)", () => {
  const app = appSource();
  // [fragment, build function, box id, open function, the line that shows it, close function, back-stack name]
  const SHEETS: [string, string, string, string, string, string][] = [
    ["all-designs", "adBuild", "all-designs", "adOpen", 'sheetShow($("all-designs"), "all-designs", () => adClose(true));', "adClose"],
    ["subagents-board", "buildBoard", "sb-board", "openBoard", 'sheetShow($("sb-board"), "subagents-board", () => closeBoard(true));', "closeBoard"],
    ["running", "buildRunning", "rn-board", "openRunning", 'sheetShow($("rn-board"), "running-now", () => closeRunning(true));', "closeRunning"],
    ["subagents", "buildSubagents", "sa-list", "openSubagents", 'sheetShow($("sa-list"), "subagents", () => closeSubagents(true));', "closeSubagents"],
    ["ssh", "sshAskBuild", "ssh-ask", "sshOpenAsk", 'sheetShow(d.box, "ssh-auth", () => closeSshAsk(false));', "closeSshAsk"],
    ["push", "buildPush", "psh-dialog", "openPush", 'sheetShow($("psh-dialog"), "push", () => closePush(true));', "closePush"],
    ["spend", "buildSpendDialog", "spend-dialog", "openSpendDialog", 'sheetShow($("spend-dialog"), "spend", () => closeSpendDialog(true));', "closeSpendDialog"],
    ["pr-watch", "buildPrWatch", "prw-dialog", "openPrWatch", 'sheetShow($("prw-dialog"), "pr-watch", () => closePrWatch(true));', "closePrWatch"],
    ["branch", "buildBranchPicker", "branch-picker", "openBranchPicker", 'sheetShow($("branch-picker"), "branch", () => closeBranchPicker(true));', "closeBranchPicker"],
    ["background", "buildBg", "bg-panel", "openBg", 'sheetShow($("bg-panel"), "background", () => closeBg(true));', "closeBg"],
    ["schedules", "schBuild", "sched-sheet", "openSchedules", 'sheetShow($("sched-sheet"), "schedules", () => closeSchedules(true));', "closeSchedules"],
  ];
  test("each is framed by sheetFrame, shown by sheetShow, hidden by sheetHide, and gives the focus back by focusBack", () => {
    for (const [frag, build, id, open, show, close] of SHEETS) {
      const src = publicSource(`app.d/${frag}.js`);
      expect([frag, fnBody(src, build).includes(`sheetFrame({ id: "${id}", `)]).toEqual([frag, true]);
      expect([frag, fnBody(src, open).includes(show)]).toEqual([frag, true]);
      const c = fnBody(src, close);
      expect([frag, c.includes("sheetHide("), /if \(refocus(?: && [^)]*)?\) focusBack\(/.test(c)]).toEqual([frag, true, true]);
      // the opener as one opens over the app (the SSH question opens over whatever shows: its own)
      if (frag !== "ssh") expect([frag, fnBody(src, open).includes("sheetOpener()")]).toEqual([frag, true]);
      // (Stage 5.5p, D289) every one keeps Tab inside it (background and scheduled messages had none; the branch picker's
      // two stops, its field and Close, take turns)
      const two = 'else if (e.key === "Tab") { e.preventDefault(); (document.activeElement === $("bp-q") ? $("bp-close") : $("bp-q")).focus(); }';
      expect([frag, src.includes(frag === "branch" ? two : "trapTab(e, ")]).toEqual([frag, true]);
    }
    expect(fnBody(app, "sheetFrame")).toContain('const box = el("div", `confirm ${boxCls}`);');
  });
  test("one copy: no other focus-back guard, Tab ring or Tab edge loop in the page's code", () => {
    const code = uiSources().filter((f) => f.name.endsWith(".js")).map((f) => [f.name, f.src] as const);
    const count = (re: RegExp) => code.flatMap(([name, src]) => [...src.matchAll(re)].map(() => name));
    expect(count(/\.closest\("\[inert\]"\) && [\w.$()"]+\.getClientRects\(\)\.length\) [\w.$()"]+\.focus\(\)/g)).toEqual([]);
    expect(count(/\(e\.shiftKey \? -1 : 1\) \+ \w+\.length\) % \w+\.length\]\.focus\(\)/g)).toEqual(["app.js"]); // (cycleTab)
    expect(count(/e\.shiftKey && \(?i <= 0\)?\)/g)).toEqual(["app.js"]); // (trapTab)
  });
});
