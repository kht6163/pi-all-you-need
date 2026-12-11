// related: whole-tree web/core/
// The modal sheets' shared helpers (Stage 5.5o, review F1): focusBack, with no copy of the focus-back guard or of a Tab
// loop left in the page's code; loggedOut (Stage 5.5v). Every sheet over the app is React's (web/core/sheet.tsx Sheet;
// the last vanilla one, Usage, since Stage 8.7f — with it went sheetFrame, sheetShow, sheetHide, trapTab and keepFocus:
// tests/web-spend-usage.test.tsx). (Stage 8.8e, D429) focusBack, loggedOut and sheetOpener are the page head's
// (web/core/page-head.ts; sheetOpener: tests/web-page-head.test.ts); cycleTab, lineFocus, msgLine and errLine, which
// nothing called any more, are gone (the React parts keep their own: memory's and PR comment's lineFocus, spend's errLine).
// Run: bun test tests/ui-sheets.test.ts
import { code, pageFiles } from "./helpers/code-ast.ts";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { focusBack, loggedOut } from "../web/core/page-head.ts";
import { fakeDoc } from "./helpers/fakedom.ts";
import { uiSources } from "./helpers/source.ts";

type Log = unknown[][];
/** A focus target: `ok` parts as given (in the page, not under [inert], shown); its focus() logs. */
function target(log: Log, name: string, ok: { connected?: boolean; inert?: boolean; shown?: boolean } = {}): any {
  return { name, isConnected: ok.connected ?? true, closest: (sel: string) => (sel === "[inert]" && ok.inert ? {} : null), getClientRects: () => (ok.shown ?? true ? [1] : []), focus() { log.push(["focus", name]); } };
}

describe("the page head's sheet helpers (Stage 5.5o; web/core/page-head.ts since Stage 8.8e)", () => {
  test("focusBack: only a node still in the page, not inert and shown takes the focus; true when it did", () => {
    const log: Log = [];
    expect(focusBack(target(log, "a"))).toBe(true);
    for (const ok of [{ connected: false }, { inert: true }, { shown: false }]) expect(focusBack(target(log, "b", ok))).toBe(false);
    expect([focusBack(null), focusBack(undefined)]).toEqual([false, false]);
    expect(log).toEqual([["focus", "a"]]);
  });
  test("cycleTab, lineFocus, msgLine and errLine are gone from the page's scripts (nothing called them)", () => {
    const code = uiSources().filter((x) => x.name.endsWith(".js")).map((x) => x.src).join("\n");
    for (const f of ["cycleTab", "lineFocus", "msgLine", "errLine"]) expect([f, code.includes(`function ${f}(`)]).toEqual([f, false]);
  });
});

test("loggedOut (Stage 5.5v, 5.5w): api's 401 (\"unauthorized\" with no code), nothing else; the page asks it, no copy of the test left", () => {
  expect([loggedOut(new Error("unauthorized")), loggedOut(Object.assign(new Error("unauthorized"), { code: "bad_key" })), loggedOut(new Error("Not Found"))]).toEqual([true, false, false]);
  // (Stage 5.5w) nor in the fragments: the page's scripts have no copy of its test (its one copy: web/core/page-head.ts)
  const code = uiSources().filter((x) => x.name.endsWith(".js")).map((x) => x.src).join("\n");
  expect([code.split('err.message === "unauthorized" && !err.code').length - 1, code.split('err.message !== "unauthorized" || err.code').length - 1]).toEqual([0, 0]);
  expect(readFileSync(join(import.meta.dir, "..", "web/core/page-head.ts"), "utf8").split('err.message === "unauthorized" && !err.code').length - 1).toBe(1);
});

// (pollLater / pollSoon, Stage 5.5y: the boards' timers moved with them to web/features/running/store.ts in Stage 8.4b: tests/web-running.test.tsx)

describe("modelTags (Stage 5.5z; the attachment chip: tests/web-attachments.test.tsx since Stage 8.7b)", () => {
  const el = (tag: string, cls?: string, text?: string) => { const n = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const icon = (name: string) => { const n = fakeDoc.createElement("svg"); n.setAttribute("data-icon", name); return n; };
  test("a model's tags: needs sign-in, the context, images, reasoning, code mode, in that order; the composer's menu and the settings' radios draw one component", () => {
    // (app.js modelTags until Stage 8.7d: web/ui/model-rows.tsx Tags, the menu's with class mm-tags, the radios' pv-tags;
    // drawn: tests/web-model-chip.test.tsx, web-models-tab.test.tsx)
    const rows = readFileSync(join(import.meta.dir, "..", "web/ui/model-rows.tsx"), "utf8"), tags = rows.slice(rows.indexOf("export function Tags"));
    const order = ["prov.needs_sign_in", "fmtContext", "pv.tag.vision", "pv.tag.reasoning", "model.tag.codeMode"].map((k) => tags.indexOf(k));
    expect(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1]!))).toBe(true);
    expect(readFileSync(join(import.meta.dir, "..", "web/features/model-chip/ModelChip.tsx"), "utf8")).toContain('<Tags m={m} cls="mm-tags" />');
    expect(code(pageFiles()).names.has("modelTags")).toBe(false); // (AST)
  });
});

describe("the sheets over the app use them (Stage 5.5o)", () => {
  // (every sheet is React's since Stage 8.7f — all designs 8.3j, Running now and the subagents' sheets 8.4b–c, the SSH
  // login question 8.2f, push, PR watch and the branch picker 8.3g, Usage 8.7f: web/core/sheet.tsx Sheet keeps Tab in)
  test("one copy: no other focus-back guard, Tab ring or Tab edge loop in the page's code", () => {
    const code = uiSources().filter((f) => f.name.endsWith(".js")).map((f) => [f.name, f.src] as const);
    const count = (re: RegExp) => code.flatMap(([name, src]) => [...src.matchAll(re)].map(() => name));
    expect(count(/\.closest\("\[inert\]"\) && [\w.$()"]+\.getClientRects\(\)\.length\) [\w.$()"]+\.focus\(\)/g)).toEqual([]);
    expect(count(/\(e\.shiftKey \? -1 : 1\) \+ \w+\.length\) % \w+\.length\]\.focus\(\)/g)).toEqual([]); // (cycleTab: gone, Stage 8.8e)
    expect(count(/e\.shiftKey && \(?i <= 0\)?\)/g)).toEqual([]); // (trapTab: gone with the last vanilla sheet, Stage 8.7f)
  });
});
