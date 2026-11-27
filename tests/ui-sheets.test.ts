// The modal sheets' shared frame (Stage 5.5o, review F1): app.js's sheetFrame / sheetOpener / sheetShow / sheetHide /
// focusBack / trapTab / cycleTab, run on stand-ins, and every sheet over the app built and opened and closed through
// them (all designs, the subagents board, Running now, the subagents list, the SSH login question, push, usage, PR
// watch, the branch picker, background, scheduled messages), with no copy of the focus-back guard or of a Tab loop left
// in the page's code. That the sheets' DOM is what it was before: their own tests and the e2e modules. (Stage 5.5q,
// review F2) keepFocus: the focused control's data key taken before a redraw, the same key's new control focused after.
// Run: bun test tests/ui-sheets.test.ts
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { UI_HELPERS, appSource, fnBody, publicSource, uiHelperSource, uiSources } from "./helpers/source.ts";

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

describe("keepFocus (Stage 5.5q)", () => {
  /** A box whose querySelector answers `found` for the selector it is asked (logged), and holds `inside`. */
  const boxOf = (log: Log, inside: unknown[], found: Record<string, any>) => ({ contains: (n: unknown) => inside.includes(n), querySelector: (sel: string) => { log.push(["query", sel]); return found[sel] ?? null; } });
  const control = (log: Log, name: string, data: Record<string, string>, more: Record<string, unknown> = {}) => ({ name, dataset: data, focus: (o?: unknown) => log.push(["focus", name, o ?? null]), setSelectionRange: (a: number, b: number) => log.push(["caret", name, a, b]), ...more });
  test("the control of the same data key in the box's new copy takes the focus; none when the focus was elsewhere or it is gone", () => {
    const log: Log = [];
    const old = control(log, "old", { uiKey: 'a"b' }), now = control(log, "new", { uiKey: 'a"b' });
    const h = helpers({ active: old });
    const box = boxOf(log, [old], { '[data-ui-key="a\\"b"]': now });
    const keep = h.keepFocus(box, "uiKey");
    expect(keep.key).toBe('a"b');
    expect(keep()).toBe(true);
    expect(keep({ scroll: false })).toBe(true);
    expect(log).toEqual([["query", '[data-ui-key="a\\"b"]'], ["focus", "new", null], ["query", '[data-ui-key="a\\"b"]'], ["focus", "new", { preventScroll: true }]]);
    // the focus outside the box, or on a control without the key: nothing is asked
    for (const active of [control(log, "out", { uiKey: "a" }), null]) {
      const k = helpers({ active }).keepFocus(boxOf(log, [], {}), "uiKey");
      expect([k.key, k()]).toEqual(["", false]);
    }
    const bare = control(log, "bare", {});
    expect(helpers({ active: bare }).keepFocus(boxOf(log, [bare], {}), "uiKey")()).toBe(false);
    log.length = 0;
    expect(helpers({ active: old }).keepFocus(boxOf(log, [old], {}), "uiKey")()).toBe(false); // (gone from the new copy)
    expect(log).toEqual([["query", '[data-ui-key="a\\"b"]']]);
  });
  test("several keys name it together; enabled: a disabled control answers \"disabled\" unfocused; caret: its selection comes back", () => {
    const log: Log = [];
    const old = control(log, "old", { hkey: "k1", hact: "send" }), now = control(log, "new", { hkey: "k1", hact: "send" });
    const sel = '[data-hkey="k1"][data-hact="send"]';
    expect(helpers({ active: old }).keepFocus(boxOf(log, [old], { [sel]: now }), ["hkey", "hact"])()).toBe(true);
    const half = control(log, "half", { hkey: "k1" });
    expect(helpers({ active: half }).keepFocus(boxOf(log, [half], { [sel]: now }), ["hkey", "hact"]).key).toBe("");
    const field = control(log, "field", { uiKey: "q" }, { selectionStart: 2, selectionEnd: 5 }), off = control(log, "off", { uiKey: "q" }, { disabled: true });
    expect(helpers({ active: field }).keepFocus(boxOf(log, [field], { '[data-ui-key="q"]': off }), "uiKey", true)({ enabled: true })).toBe("disabled");
    const on = control(log, "on", { uiKey: "q" });
    log.length = 0;
    expect(helpers({ active: field }).keepFocus(boxOf(log, [field], { '[data-ui-key="q"]': on }), "uiKey", true)({ enabled: true })).toBe(true);
    expect(log).toEqual([["query", '[data-ui-key="q"]'], ["focus", "on", null], ["caret", "on", 2, 5]]);
  });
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
    expect(["pr-comment", "memory"].map((f) => publicSource(`app.d/${f}.js`).includes("lineFocus(n);"))).toEqual([true, true]);
    // (Stage 5.5r) memory's card, as PR comment's: its line holds the focus while the decision is sent, and after
    const act = fnBody(publicSource("app.d/memory.js"), "memCallAct");
    const at = [...act.matchAll(/lineFocus\(n\);/g)].map((m) => m.index);
    expect([at.length, at[0]! > act.indexOf("memCallsRender();"), at[0]! < act.indexOf("await api("), at[1]! > act.lastIndexOf("memCallsRender();")]).toEqual([2, true, true, true]);
  });
  test("the parts drawn again by their data keys keep the focus through it", () => {
    for (const [frag, line] of [["all-designs", 'keepFocus(body, "adKey")'], ["running", 'keepFocus($("rn-board"), "rnKey")'], ["subagents-board", 'keepFocus($("sb-board"), "sbKey")'], ["background", 'keepFocus(list, "bgKey")'], ["spend", 'keepFocus(body, "sspKey")'], ["schedules", 'keepFocus(node, "uiKey")'], ["endpoints", 'keepFocus(card, "uiKey")'], ["agent-defs", 'keepFocus(col, "uiKey")'], ["held", 'keepFocus(list, ["hkey", "hact"])'], ["mcp", 'keepFocus($("st-mcp"), "uiKey", true)'], ["ssh", 'keepFocus($("st-ssh"), "uiKey", true)']]) {
      expect([frag, publicSource(`app.d/${frag}.js`).includes(line)]).toEqual([frag, true]);
    }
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
    for (const [f2, name] of [["mcp", 'errLine(err, "mcp.failed")'], ["memory", 'errLine(err, "mem.saveFailed")'], ["webhooks", 'errLine(err, "hook.saveFailed")']]) expect([f2, publicSource(`app.d/${f2}.js`).includes(name)]).toEqual([f2, true]);
  });
});

test("loggedOut (Stage 5.5v, 5.5w): api's 401 (\"unauthorized\" with no code), nothing else; the page asks it, no copy of the test left", () => {
  const loggedOut = new Function(`${fnBody(appSource(), "loggedOut")}}\nreturn loggedOut;`)();
  expect([loggedOut(new Error("unauthorized")), loggedOut(Object.assign(new Error("unauthorized"), { code: "bad_key" })), loggedOut(new Error("Not Found"))]).toEqual([true, false, false]);
  // (Stage 5.5w) nor in the fragments: the page's code has loggedOut's own test only
  const code = uiSources().filter((x) => x.name.endsWith(".js")).map((x) => x.src).join("\n");
  expect([code.split('err.message === "unauthorized" && !err.code').length - 1, code.split('err.message !== "unauthorized" || err.code').length - 1]).toEqual([1, 0]);
});

test("pollLater / pollSoon (Stage 5.5y): the boards' timers are theirs; no board sets its own", () => {
  const log: unknown[][] = [];
  const env = { setTimeout: (f: unknown, ms: number) => { log.push(["set", ms]); return 7; }, clearTimeout: (id: number) => log.push(["clear", id]), Date: { now: () => 1000 } };
  const h = new Function(...Object.keys(env), `${["pollLater", "pollSoon"].map((n) => `${fnBody(appSource(), n)}\n}\n`).join("")}return { pollLater, pollSoon };`)(...Object.values(env));
  const load = () => {};
  const p = { timer: 3, due: 0 };
  h.pollLater(p, 15000, load);
  expect([p, log]).toEqual([{ timer: 7, due: 16000 }, [["clear", 3], ["set", 15000]]]);
  log.length = 0;
  h.pollSoon(p, load); // (400 ms is sooner than 16000: asked in 400)
  expect([p.due, log]).toEqual([1400, [["clear", 7], ["set", 400]]]);
  log.length = 0;
  h.pollSoon(p, load); // (one waiting already)
  h.pollSoon(null, load);
  expect(log).toEqual([]);
  const code = uiSources().filter((x) => x.name.endsWith(".js")).map((x) => x.src).join("\n");
  expect([code.includes("setTimeout(loadBoard"), code.includes("setTimeout(loadRunning")]).toEqual([false, false]);
});

describe("modelTags and attachmentChip (Stage 5.5z)", () => {
  const app = appSource();
  const el = (tag: string, cls?: string, text?: string) => { const n = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const icon = (name: string) => { const n = fakeDoc.createElement("svg"); n.setAttribute("data-icon", name); return n; };
  test("modelTags: needs sign-in, the context, images, reasoning, code mode, in that order; the composer's menu and the settings' radios ask it", () => {
    const f = new Function("el", "t", "fmtContextShort", "hasCodeTag", `${fnBody(app, "modelTags")}\n}\nreturn modelTags;`)(el, (k: string) => `T(${k})`, (n: number) => `${n / 1000}k`, (m: any) => !!m.code);
    expect(ser(f({ needsSignIn: true, contextWindow: 128000, vision: true, reasoning: true, code: true }, "mm-tags"))).toBe('<span class="mm-tags"><span class="tag warn">T(prov.needs_sign_in)</span><span class="tag">128k</span><span class="tag">T(pv.tag.vision)</span><span class="tag">T(pv.tag.reasoning)</span><span class="tag">T(model.tag.codeMode)</span></span>');
    expect(ser(f({}, "pv-tags"))).toBe('<span class="pv-tags"></span>');
    expect([app.includes('const tags = modelTags(m, "mm-tags");'), app.includes('const tags = modelTags(m, "pv-tags");'), app.split('if (m.needsSignIn) tags.append(').length - 1]).toEqual([true, true, 1]);
  });
  test("attachmentChip: the chip's status, thumbnail or icon, name and meta, Retry when asked (queued again, then after), Remove", () => {
    const log: unknown[] = [];
    const f = new Function("el", "icon", "t", "uploadUrl", "enqueueUpload", `${fnBody(app, "attachmentChip")}\n}\nreturn attachmentChip;`)(el, icon, (k: string, p?: any) => (p ? `T(${k}:${p.name})` : `T(${k})`), (sid: string, name: string) => `/u/${sid}/${name}`, (sid: string, a: any) => log.push(["queued", sid, a.status]));
    const remove = () => log.push("removed");
    const err: any = { sid: "7", display: "a.txt", status: "error", name: "a.txt" };
    const c = f(err, { sid: "7", meta: () => "too big", doneIcon: "file", retry: true, after: () => log.push("after"), remove });
    expect(ser(c.li)).toBe('<li class="att-chip"><span class="att-thumb"><svg data-icon="alert"></svg></span><div class="att-text"><span class="att-name">a.txt</span><span class="att-meta">too big</span></div><button aria-label="T(att.retryLabel:a.txt)" class="icon-btn"><svg data-icon="rotate-ccw"></svg></button><button aria-label="T(att.removeLabel:a.txt)" class="icon-btn"><svg data-icon="x"></svg></button></li>');
    expect([c.li.dataset.status, c.li.__st, c.li.title, err.li === c.li, err.meta.textContent, c.x.onclick === remove]).toEqual(["error", "error", "a.txt · too big", true, "too big", true]);
    c.li.childNodes[2].onclick();
    expect([log, err.status]).toEqual([[["queued", "7", "reading"], "after"], "reading"]);
    const img = f({ display: "p.png", status: "done", image: true, name: "p.png" }, { sid: "9", meta: () => "1 KB", doneIcon: "image", retry: false, after: () => {}, remove });
    expect([img.li.childNodes[0].nodeName, img.li.childNodes[0].src, img.li.childNodes.length]).toEqual(["IMG", "/u/9/p.png", 3]);
    const doc = f({ display: "d.pdf", status: "done", name: "d.pdf" }, { sid: "9", meta: () => "", doneIcon: "image", retry: false, after: () => {}, remove });
    expect(ser(doc.li.childNodes[0])).toBe('<span class="att-thumb"><svg data-icon="image"></svg></span>');
    expect([fnBody(app, "chipFor").includes('attachmentChip(a, { sid: current, meta: attMeta, doneIcon: "file", '), publicSource("app.d/pip.js").includes('attachmentChip(a, { sid: a.sid, meta: pipAttMeta, doneIcon: "image", '), uiSources().map((x) => x.src).join("\n").split('r.title = t("att.retry");').length - 1]).toEqual([true, true, 1]);
  });
});

describe("the sheets over the app use them (Stage 5.5o)", () => {
  const app = appSource();
  // [fragment, build function, box id, open function, the line that shows it, close function, back-stack name]
  const SHEETS: [string, string, string, string, string, string][] = [
    ["all-designs", "adBuild", "all-designs", "adOpen", 'sheetShow($("all-designs"), "all-designs", () => adClose(true));', "adClose"],
    // (Stage 5.6b, D291: the subagents board is Running now's second tab, its pane: tests/ui-subagents-board.test.ts)
    ["running", "buildRunning", "rn-board", "openRunning", 'sheetShow($("rn-board"), "running-now", () => closeRunning(true));', "closeRunning"],
    // (Stage 5.8v, D321: the subagents list is the area's; a phone's sheet of it)
    ["subagents", "buildSubagents", "lp-sheet", "saSheetOpen", 'sheetShow($("lp-sheet"), "subagents", () => saSheetClose(true));', "saSheetClose"],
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
