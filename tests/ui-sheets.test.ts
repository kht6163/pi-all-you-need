// The modal sheets' shared helpers (Stage 5.5o, review F1): app.js's sheetOpener / focusBack / cycleTab, run on
// stand-ins, with no copy of the focus-back guard or of a Tab loop left in the page's code. Every sheet over the app is
// React's (web/core/sheet.tsx Sheet; the last vanilla one, Usage, since Stage 8.7f — with it went sheetFrame,
// sheetShow, sheetHide, trapTab and keepFocus: tests/web-spend-usage.test.tsx). lineFocus (Stage 5.5q).
// Run: bun test tests/ui-sheets.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeEl, fakeDoc } from "./helpers/fakedom.ts";
import { UI_HELPERS, appSource, fnBody, uiHelperSource, uiSources } from "./helpers/source.ts";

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
    CSS: { escape: (x: string) => x.replace(/["\\]/g, "\\$&") },
  };
  const f = new Function(...Object.keys(env), `${uiHelperSource()}\nreturn { ${UI_HELPERS.join(", ")} };`)(...Object.values(env));
  return { ...f, log, body };
}
/** A focus target: `ok` parts as given (in the page, not under [inert], shown); its focus() logs. */
function target(log: Log, name: string, ok: { connected?: boolean; inert?: boolean; shown?: boolean } = {}) {
  return { name, isConnected: ok.connected ?? true, closest: (sel: string) => (sel === "[inert]" && ok.inert ? {} : null), getClientRects: () => (ok.shown ?? true ? [1] : []), focus() { log.push(["focus", name]); } };
}
const key = (log: Log, shiftKey = false) => ({ key: "Tab", shiftKey, preventDefault: () => log.push(["preventDefault"]) });

describe("app.js modal sheet helpers (Stage 5.5o)", () => {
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
  test("focusBack: only a node still in the page, not inert and shown takes the focus; true when it did", () => {
    const h = helpers();
    expect(h.focusBack(target(h.log, "a"))).toBe(true);
    for (const ok of [{ connected: false }, { inert: true }, { shown: false }]) expect(h.focusBack(target(h.log, "b", ok))).toBe(false);
    expect([h.focusBack(null), h.focusBack(undefined)]).toEqual([false, false]);
    expect(h.log).toEqual([["focus", "a"]]);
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

describe("lineFocus (Stage 5.5q)", () => {
  test("lineFocus: a tool card's line takes the focus only when it was lost (on the body, nowhere, or on a node a redraw removed)", () => {
    for (const [active, want] of [["body", true], [null, true], [{ isConnected: false }, true], [{ isConnected: true }, false]] as const) {
      const h = helpers({ active });
      const sm = { focus: () => h.log.push(["focus", "summary"]) };
      h.lineFocus({ isConnected: true, querySelector: (sel: string) => (sel === ":scope > summary" ? sm : null) });
      expect([active, h.log.length === 1]).toEqual([active, want]);
    }
    const h = helpers({ active: "body" });
    h.lineFocus({ isConnected: false, querySelector: () => ({ focus: () => h.log.push(["focus"]) }) }); // (a card gone)
    expect(h.log).toEqual([]);
    // (its users are React's now, each with its own copy: memory's card 8.2e, tests/web-memory.test.tsx; PR comment's 8.3g, tests/web-pr-comment.test.tsx)
  });
});

describe("msgLine and errLine (Stage 5.5u)", () => {
  const line = () => { const sets: string[] = []; let text = ""; return { sets, hidden: false, className: "", get textContent() { return text; }, set textContent(v: string) { sets.push(v); text = v; } } as any; };
  test("msgLine: the text, hidden without one, its classes; live: the text set only when it changes", () => {
    const h = helpers();
    const m = line();
    h.msgLine(m, () => "saved", "ok");
    expect([m.hidden, m.textContent, m.className]).toEqual([false, "saved", "pv-meta ok"]);
    h.msgLine(m, () => "saved", undefined, "mm-note");
    expect(m.className).toBe("mm-note");
    h.msgLine(m, null, "error");
    expect([m.hidden, m.textContent, m.className]).toEqual([true, "", "pv-meta error"]);
    const live = line();
    h.msgLine(live, () => "busy", "warn", "pv-meta", true);
    h.msgLine(live, () => "busy", "warn", "pv-meta", true);
    expect(live.sets).toEqual(["busy"]);
    h.msgLine(m, () => "x", "");
    h.msgLine(m, () => "x", "");
    expect(m.sets).toEqual(["saved", "saved", "", "x", "x"]);
  });
  test("errLine: its code's text, else the fallback key's; one copy of that line in the page's code", () => {
    const texts: unknown[] = [];
    const f = new Function("requestErrorText", "t", `${fnBody(appSource(), "errLine")}\n}\nreturn errLine;`)((...a: unknown[]) => { texts.push(a); return "coded"; }, (k: string) => `T(${k})`);
    expect([f({ code: "x_y", message: "m", params: { a: 1 } }, "mcp.failed")(), f({ message: "boom" }, "mcp.failed")()]).toEqual(["coded", "T(mcp.failed)"]);
    expect(texts).toEqual([["x_y", "m", { a: 1 }]]);
    const code = uiSources().filter((x) => x.name.endsWith(".js")).map((x) => x.src).join("\n");
    expect(code.split('(err.code ? requestErrorText(err.code, err.message, err.params) : t(').length - 1).toBe(1);
    expect(code.split('.className = `pv-meta ${kind || ""}`.trim();').length - 1).toBe(0);
    // (Stage 8.2d, 8.2e, 8.2c) webhooks, memory, mcp: React's (failed / errText): no fragment calls errLine for them now
  });
});

test("loggedOut (Stage 5.5v, 5.5w): api's 401 (\"unauthorized\" with no code), nothing else; the page asks it, no copy of the test left", () => {
  const loggedOut = new Function(`${fnBody(appSource(), "loggedOut")}}\nreturn loggedOut;`)();
  expect([loggedOut(new Error("unauthorized")), loggedOut(Object.assign(new Error("unauthorized"), { code: "bad_key" })), loggedOut(new Error("Not Found"))]).toEqual([true, false, false]);
  // (Stage 5.5w) nor in the fragments: the page's code has loggedOut's own test only
  const code = uiSources().filter((x) => x.name.endsWith(".js")).map((x) => x.src).join("\n");
  expect([code.split('err.message === "unauthorized" && !err.code').length - 1, code.split('err.message !== "unauthorized" || err.code').length - 1]).toEqual([1, 0]);
});

// (pollLater / pollSoon, Stage 5.5y: the boards' timers moved with them to web/features/running/store.ts in Stage 8.4b: tests/web-running.test.tsx)

describe("modelTags (Stage 5.5z; the attachment chip: tests/web-attachments.test.tsx since Stage 8.7b)", () => {
  const app = appSource();
  const el = (tag: string, cls?: string, text?: string) => { const n = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const icon = (name: string) => { const n = fakeDoc.createElement("svg"); n.setAttribute("data-icon", name); return n; };
  test("a model's tags: needs sign-in, the context, images, reasoning, code mode, in that order; the composer's menu and the settings' radios draw one component", () => {
    // (app.js modelTags until Stage 8.7d: web/ui/model-rows.tsx Tags, the menu's with class mm-tags, the radios' pv-tags;
    // drawn: tests/web-model-chip.test.tsx, web-models-tab.test.tsx)
    const rows = readFileSync(join(import.meta.dir, "..", "web/ui/model-rows.tsx"), "utf8"), tags = rows.slice(rows.indexOf("export function Tags"));
    const order = ["prov.needs_sign_in", "fmtContext", "pv.tag.vision", "pv.tag.reasoning", "model.tag.codeMode"].map((k) => tags.indexOf(k));
    expect(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1]!))).toBe(true);
    expect(readFileSync(join(import.meta.dir, "..", "web/features/model-chip/ModelChip.tsx"), "utf8")).toContain('<Tags m={m} cls="mm-tags" />');
    expect(app).not.toContain("function modelTags(");
  });
});

describe("the sheets over the app use them (Stage 5.5o)", () => {
  // (every sheet is React's since Stage 8.7f — all designs 8.3j, Running now and the subagents' sheets 8.4b–c, the SSH
  // login question 8.2f, push, PR watch and the branch picker 8.3g, Usage 8.7f: web/core/sheet.tsx Sheet keeps Tab in)
  test("one copy: no other focus-back guard, Tab ring or Tab edge loop in the page's code", () => {
    const code = uiSources().filter((f) => f.name.endsWith(".js")).map((f) => [f.name, f.src] as const);
    const count = (re: RegExp) => code.flatMap(([name, src]) => [...src.matchAll(re)].map(() => name));
    expect(count(/\.closest\("\[inert\]"\) && [\w.$()"]+\.getClientRects\(\)\.length\) [\w.$()"]+\.focus\(\)/g)).toEqual([]);
    expect(count(/\(e\.shiftKey \? -1 : 1\) \+ \w+\.length\) % \w+\.length\]\.focus\(\)/g)).toEqual(["app.js"]); // (cycleTab)
    expect(count(/e\.shiftKey && \(?i <= 0\)?\)/g)).toEqual([]); // (trapTab: gone with the last vanilla sheet, Stage 8.7f)
  });
});
