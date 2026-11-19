// Design mode's canvas in the UI (Stage 4.0b, D189): lib.d/design.js (the sizes and the fit, the split, the picker's rows,
// a version's line, an Archify card's diagram name) under no DOM; the fragment's registrations (hooks at the 4.0a
// allocation table's numbers, the overlay, SSE, /design-open, the viewer's new hook), the frame's sandbox (never
// allow-same-origin) and CSP (attributes and data-* only, a CSS rule per split and scale step); its dictionary keys in every
// locale. The browser flows: tests/e2e.d/design.ts (desktop) and design-phone.ts (390 px).
// Run: bun test tests/ui-design.test.ts
import { describe, expect, test } from "bun:test";
import { DESIGN_INSPECTOR } from "../src/design/inspector.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, commandRegs, cssSource, fnBody, hookFns, hooks, loadLib, overlayRegs, publicSource, sseRegs, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

describe("lib.d/design.js", () => {
  test("sizes: the seg's choices (no desktop under 900 px), the stored choice or the default", () => {
    expect(UI.designSizeKeys(false)).toEqual(["phone", "tablet", "desktop", "fit"]);
    expect(UI.designSizeKeys(true)).toEqual(["phone", "tablet", "fit"]);
    expect([UI.designSizeChoice(null, false), UI.designSizeChoice(null, true), UI.designSizeChoice("desktop", true), UI.designSizeChoice("tablet", true), UI.designSizeChoice("__proto__", false)]).toEqual(["phone", "fit", "fit", "tablet", "phone"]);
    expect(UI.DESIGN_SIZES.phone).toEqual([390, 844]);
    expect(Object.isFrozen(UI.DESIGN_SIZES)).toBe(true);
  });

  test("designFit: a device frame scaled to the board's width (whole %, 10–100), shortened to the board; fit is the board", () => {
    // a wide board: the phone at 100 %, its whole height when it fits
    expect(UI.designFit("phone", { w: 1000, h: 1000 })).toEqual({ w: 390, h: 844, scale: 100, short: false });
    // a narrow board: 87 % (floor), the height what the board shows at that scale
    const f = UI.designFit("phone", { w: 372, h: 600 });
    expect([f.w, f.scale, f.short]).toEqual([390, 87, true]);
    expect(f.h).toBe(Math.floor((600 - 32 - 22) / 0.87));
    expect(UI.designFit("desktop", { w: 100, h: 100 }).scale).toBe(10); // (at least 10 %)
    expect(UI.designFit("fit", { w: 600, h: 500 })).toEqual({ w: 568, h: 446, scale: 100, short: false });
    expect(UI.designFit("constructor", { w: 600, h: 500 }).scale).toBe(100); // (not a device: the board)
    expect(UI.designFit("phone", null)).toEqual({ w: 390, h: 844, scale: 100, short: false }); // (no board yet)
  });

  test("the split: whole percents 25–75, the default 38; a pointer and the grip's keys", () => {
    expect([UI.designSplit(10), UI.designSplit(90), UI.designSplit("50"), UI.designSplit("5e1"), UI.designSplit(40.5), UI.designSplit(null)]).toEqual([25, 75, 50, 38, 38, 38]);
    expect(UI.designSplitAt(500, 100, 1000)).toBe(40);
    expect(UI.designSplitAt(500, 100, 0)).toBe(38);
    const k = (key: string, o = {}) => ({ key, ...o });
    expect([UI.designSplitKey(k("ArrowLeft"), 38), UI.designSplitKey(k("ArrowRight"), 74), UI.designSplitKey(k("Home"), 50), UI.designSplitKey(k("ArrowLeft", { ctrlKey: true }), 38), UI.designSplitKey(k("a"), 38), UI.designSplitKey(null, 38)])
      .toEqual([36, 75, "reset", null, null, null]);
  });

  test("finding a design, the newest version, an Archify card's name, the page's address", () => {
    const list = [{ id: "a-landing", versions: [{ n: 1 }] }, { id: "h-landing", versions: [{ n: 1 }, { n: 3 }] }, { id: "h-other", versions: [] }];
    expect(UI.designFind(list, {}).id).toBe("a-landing");
    expect(UI.designFind(list, { name: "landing" }).id).toBe("h-landing"); // (an HTML design first)
    expect(UI.designFind(list, { design: "a-landing" }).id).toBe("a-landing");
    expect(UI.designFind(list, { design: "h-none" })).toBeUndefined();
    expect(UI.designFind(null, {})).toBeUndefined();
    expect([UI.designNewest(list[1]), UI.designNewest(list[2]), UI.designNewest(undefined)]).toEqual([3, 0, 0]);
    expect(UI.designArchifyName("/h/data/archify/7/workflow-x-20261028-101010/workflow-x-20261028-101010.html")).toBe("workflow-x-20261028-101010");
    for (const bad of ["/x/a/b.html", "/x/../../..html", "/x/A/A.html", "x.html", 3, "/x/a/a.htm"]) expect([bad, UI.designArchifyName(bad)]).toEqual([bad, ""]);
    expect(UI.designPageUrl("12", "h-landing", 3)).toBe("/api/sessions/12/design/h-landing/v/3/page");
    expect(UI.designListUrl("12")).toBe("/api/sessions/12/design");
    expect([UI.designNameOf("h-x.y"), UI.designNameOf("z-x"), UI.designNameOf(null)]).toEqual(["x.y", "", ""]);
    expect(["landing", "a.b-c_1", "", "Big", "-x"].map((n) => UI.DESIGN_NAME_RE.test(n))).toEqual([true, true, false, false, false]);
  });

  test("a version's line, its check mark, the picker's rows (localized)", () => withLocale("en", () => {
    const at = new Date(2026, 9, 28, 10, 41).getTime();
    expect(UI.designVersionLine({ n: 2, at, origin: "pi" }, at)).toBe("v2 · 10:41 · Pi");
    expect(UI.designVersionLine({ n: 4, at, origin: "restore", from: 2 }, at + 2 * 86400000)).toBe("v4 · 10/28 10:41 · Restore · from v2");
    expect(UI.designVersionLine({ n: 1, at, origin: "<b>" }, at)).toBe("v1 · 10:41 · Pi"); // (an unknown origin: Pi)
    expect([UI.designCheck({ check: { status: "pass" } }), UI.designCheck({ check: { status: "x" } }), UI.designCheck({})]).toEqual([{ status: "pass", text: "Check passed" }, null, null]);
    expect(UI.designOptions([{ id: "h-l", source: "html", name: "l", title: "Landing", versions: [{ n: 2 }] }, { id: "a-w", source: "archify", name: "w", versions: [{ n: 1 }] }]))
      .toEqual([{ value: "h-l", label: "Landing", hint: "HTML · v2", icon: "code" }, { value: "a-w", label: "w", hint: "Archify · v1", icon: "git-branch" }]);
  }));

  test("the request error codes and /design-open", () => withLocale("en", () => {
    expect(UI.requestErrorText("design_off", "x")).toBe("Design mode is off (Settings > Extensions)");
    expect(UI.requestErrorText("design_full", "x", { max: 50 })).toBe("This session holds as many designs as it can (at most 50)");
    for (const c of ["no_such_design", "bad_design", "bad_design_name", "not_a_frame", "secret_in_file"]) expect(UI.requestErrorText(c, "server text")).not.toBe("server text");
    expect(UI.COMMANDS.find((c: any) => c.name === "design-open")).toMatchObject({ name: "design-open", args: true, session: true });
  }));
});

describe("lib.d/design.js: the bridge (Stage 4.0c)", () => {
  const T = { kind: "pid", id: "hero-title", tag: "h1", text: "Hello", at: { x: 0.25, y: 0.5 } };
  test("checkDesignMessage: ready / picked / edited rebuilt from known fields; anything odd dropped", () => {
    expect(UI.checkDesignMessage({ type: "piayn-design-ready", ids: { pid: ["a", "b"], node: [] }, size: { w: 390, h: NaN }, x: 1 }))
      .toEqual({ type: "piayn-design-ready", ids: { pid: ["a", "b"], node: [], edge: [], block: [] }, size: { w: 390, h: 0 } });
    expect(UI.checkDesignMessage({ type: "piayn-design-picked", target: { ...T, evil: "<b>" }, rect: { x: 1, y: 2, w: 3, h: 4 } })).toEqual({ type: "piayn-design-picked", target: T, rect: { x: 1, y: 2, w: 3, h: 4 } });
    expect(UI.checkDesignMessage({ type: "piayn-design-picked", target: { ...T, text: "x\u0007y".padEnd(400, "z") }, rect: { x: 0, y: 0, w: 1, h: 1 } }).target.text).toBe("x y".padEnd(200, "z"));
    expect(UI.checkDesignMessage({ type: "piayn-design-edited", target: T, before: "a", after: "b" })).toEqual({ type: "piayn-design-edited", target: T, before: "a", after: "b" });
    const bad = [null, "x", [], { type: "piayn-design-hello" }, { type: "piayn-design-ready", ids: { pid: ["a b"] } }, { type: "piayn-design-ready", ids: { pid: new Array(2001).fill("a") } },
      { type: "piayn-design-ready" }, { type: "piayn-design-picked", target: T }, { type: "piayn-design-picked", target: T, rect: { x: Infinity, y: 0, w: 0, h: 0 } },
      { type: "piayn-design-picked", target: { ...T, kind: "constructor" }, rect: { x: 0, y: 0, w: 0, h: 0 } }, { type: "piayn-design-picked", target: { ...T, at: { x: "0", y: 0 } }, rect: { x: 0, y: 0, w: 0, h: 0 } },
      { type: "piayn-design-edited", target: T, before: "a", after: "b\u0000" }, { type: "piayn-design-edited", target: { ...T, kind: "node" }, before: "a", after: "x".repeat(201) },
      { type: "piayn-design-picked", target: { kind: "selector", selector: "x".repeat(301), tag: "div", text: "", at: { x: 0, y: 0 } }, rect: { x: 0, y: 0, w: 0, h: 0 } }];
    for (const b of bad) expect([b, UI.checkDesignMessage(b)]).toEqual([b, null]);
  });

  test("designPins: numbered per design (oldest first), on their version, followed by id to later versions, a selector's not", () => {
    const cs = [
      { id: "3", design: "h-l", version: 2, target: { ...T, id: "b" } },
      { id: "1", design: "h-l", version: 1, target: T, resolved: true },
      { id: "2", design: "h-l", version: 1, target: { kind: "selector", selector: "p", tag: "p", text: "", at: { x: 0, y: 0 } } },
      { id: "4", design: "h-other", version: 1, target: T },
    ];
    const rows = UI.designPins(cs, "h-l", 2, { pid: ["hero-title", "b"] });
    expect(rows.map((r: any) => [r.n, r.c.id, r.here])).toEqual([[1, "1", true], [2, "2", false], [3, "3", true]]);
    expect(UI.designPins(cs, "h-l", 2, { pid: ["b"] }).map((r: any) => r.here)).toEqual([false, false, true]); // (hero-title gone from v2)
    expect(UI.designPins(cs, "h-l", 1, null).map((r: any) => r.here)).toEqual([true, true, false]); // (v2's not on v1)
    expect(UI.designPinMsg(rows)).toEqual({ type: "piayn-design-pins", pins: [{ n: 1, kind: "pid", id: "hero-title", at: T.at, resolved: true }, { n: 3, kind: "pid", id: "b", at: T.at, resolved: false }] });
  });

  test("designSendText: no command prefix, the numbered comments, the targets in a fence longer than any backtick run", () => withLocale("en", () => {
    const rows = [{ n: 1, c: { text: "Shorter\ntitle", target: T } }, { n: 3, c: { text: "x", target: { kind: "selector", selector: "p", tag: "p", text: "has ```` ticks", at: { x: 0, y: 0 } } } }];
    const out = UI.designSendText({ id: "h-landing", name: "landing" }, 2, rows);
    const lines = out.split("\n");
    expect(lines.slice(0, 3)).toEqual(["2 comments on design landing v2:", '1. [hero-title] "Shorter title"', '3. [p] "x"']);
    expect(lines[4]).toBe("`````json");
    expect(lines.at(-1)).toBe("`````");
    expect(JSON.parse(lines.slice(5, -1).join("\n"))).toEqual({ design: "h-landing", version: 2, comments: [{ n: 1, target: T }, { n: 3, target: rows[1]!.c.target }] });
    expect(UI.designSendText({ id: "h-a", name: "a" }, 1, [rows[0]]).split("\n").at(-1)).toBe("```");
    for (const l of ["ko", "ja", "zh-CN"]) withLocale(l, () => expect(/^[/!]/.test(UI.designSendText({ id: "h-a", name: "a" }, 1, [rows[0]]))).toBe(false));
  }));
});

describe("lib.d/design.js: compare (Stage 4.0d)", () => {
  test("designTextDiff: changed, new and gone keys; own keys only", () => {
    expect(UI.designTextDiff({ a: "1", b: "2", gone: "x" }, { b: "3", a: "1", fresh: "y" })).toEqual([{ key: "b", before: "2", after: "3" }, { key: "fresh", after: "y" }, { key: "gone", before: "x" }]);
    expect(UI.designTextDiff(null, JSON.parse('{"__proto__": "p"}'))).toEqual([{ key: "__proto__", after: "p" }]);
    expect(UI.designTextDiff({ toString: "t" }, {})).toEqual([{ key: "toString", before: "t" }]);
  });
  test("designLabels / designLabelDiff: meta.title and every top-level array's labels by id (else index)", () => {
    const a = { meta: { title: "Order flow" }, nodes: [{ id: "pay", label: "Pay" }, { id: "ship", label: "Ship" }], edges: [{ from: "pay", to: "ship", label: "ok" }], other: 3 };
    const b = { meta: { title: "Order flow" }, nodes: [{ id: "pay", label: "Pay approved" }, { id: "ship", label: "Ship" }], edges: [{ from: "pay", to: "ship" }] };
    expect(UI.designLabels(a)).toEqual({ "meta.title": "Order flow", "nodes[pay].label": "Pay", "nodes[ship].label": "Ship", "edges[0].label": "ok" });
    expect(UI.designLabelDiff(a, b)).toEqual([{ key: "nodes[pay].label", before: "Pay", after: "Pay approved" }, { key: "edges[0].label", before: "ok" }]);
    expect([UI.designLabels(null), UI.designLabels([1]), UI.designLabels("x")]).toEqual([{}, {}, {}]);
  });
});

describe("the fragment (app.d/design.js)", () => {
  const app = appSource();
  const frag = publicSource("app.d/design.js");

  test("hooks at the allocated numbers, the overlay, SSE, the command and the menus", () => {
    const at = (hook: string, fn: string) => hooks(app, hook).find((h) => h.fn === fn)?.order;
    expect(at("state", "dsnState")).toBe(181);
    expect(at("sessionOpen", "(id) => { if (dsn && dsn.sid !== id) dsnClose(false); dsnSyncPill(); }")).toBe(181);
    expect(at("sessionClose", "() => { dsnClose(false); dsnSyncPill(); }")).toBe(181);
    expect(hookFns(app, "sessionClose").at(-1)).toBe("syncListFeed"); // (the list's feed still opens last)
    expect(at("sessionForget", "(id) => { dsnMem.delete(id); dsnSeen.delete(id); }")).toBe(61);
    expect(hooks(app, "relocalize").find((h) => h.fn.includes("dsnRender()"))?.order).toBe(281);
    expect(at("toolCard", "dsnArchifyCard")).toBe(49);
    expect(at("fileViewer", "dsnViewerBtn")).toBe(11);
    expect(hooks(app, "sessionMenu").find((h) => h.fn.includes('act: "design"'))?.order).toBe(81);
    expect(hooks(app, "launcher").find((h) => h.fn.includes("design.menuOpen"))?.order).toBe(81);
    expect(hooks(app, "deleteConfirm").find((h) => h.fn.includes("design.deleteNote"))?.order).toBe(32);
    expect(overlayRegs(app).find((r) => r.name === "design")).toMatchObject({ close: "() => dsnClose(false)", closeOn: { login: 91 } });
    const sse = sseRegs(app).filter((r) => r.fn === "onDesignSwitch" || r.fn === "onDesignStreamOpen").map((r) => [r.event, r.fn, r.stream, r.order]);
    expect(sse).toEqual([["extensions", "onDesignSwitch", "both", 161], ["open", "onDesignStreamOpen", "both", 171]]);
    expect(commandRegs(app).map((c) => c.name)).toContain("design-open");
    expect(fnBody(app, "dsnClose")).toContain('backStack.close("design")');
    expect(fnBody(app, "dsnShow")).toContain('backStack.open("design", () => { pnlNote(sid, "d", 0); dsnClose(false); })'); // (Stage 5.0w: Back is a person's close, recorded)
    // the opening function for other features (Stage 4.0e's card): App.design.open
    expect(frag).toContain('App.design = { open: (want, sid) => openDesign(sid || current, { ...(want && typeof want === "object" ? want : {}), mark: true }) };');
    expect(fnBody(app, "dsgOpen")).toContain("App.design.open({ design, version });"); // (4.0e's card)
  });

  test("the bridge (Stage 4.0c): a port given on the first load only, only the port listened to, picks only in comment mode, Send marks on submit", () => {
    const load = fnBody(app, "dsnFrameLoad");
    expect(load).toContain("if (frame.__loaded) { dsn.navigated = true; dsnPortClose(); dsnNote(); return; }");
    expect(load).toContain('frame.contentWindow.postMessage({ type: "piayn-design-hello", v: 1 }, "*", [ch.port2]);');
    expect(frag).not.toMatch(/addEventListener\("message"|onmessage = (?!\(e\) => dsnFromPage)/);
    const from = fnBody(app, "dsnFromPage");
    expect(from).toContain("if (!dsn || dsn.port !== port) return;");
    expect(from).toContain("const msg = checkDesignMessage(data);");
    expect(from).toContain('if (m.mode !== "comment") return;');
    expect(hooks(app, "submit").find((h) => h.fn === "dsnSubmitted")?.order).toBe(61);
    expect(fnBody(app, "dsnSubmitted")).toContain("return false;");
    // the page's own words reach the screen as text only
    expect(frag).not.toMatch(/innerHTML|fillMarkdown|insertAdjacentHTML/);
  });

  test("versions (Stage 4.0d): the compare overlay and its Back, Restore's request, sources parsed inertly", () => {
    expect(overlayRegs(app).find((r) => r.name === "design-compare")).toMatchObject({ close: "() => dsnCompareOff(true)", closeOn: { login: 92 } });
    expect(fnBody(app, "dsnCompareOn")).toContain('backStack.open("design-compare", () => dsnCompareOff(true));');
    expect(fnBody(app, "dsnCompareOff")).toContain('backStack.close("design-compare");');
    expect(fnBody(app, "dsnRestore")).toContain("api(`${designListUrl(sid)}/${encodeURIComponent(d.id)}/restore`, { method: \"POST\", body: JSON.stringify({ version: n }) })");
    expect(fnBody(app, "dsnPidTexts")).toContain('new DOMParser().parseFromString(String(html || ""), "text/html")');
  });

  test("text edits (Stage 4.0f): Text mode (not for an explainer), edited taken only in it and only of the design's kind, Apply's request, Discard reloads; the inspector's edit mode", () => {
    expect(frag).toContain('const DESIGN_MODES = ["view", "comment", "edit"];');
    expect(frag).toContain('const dsnModes = (d) => (d && d.source === "archify" && d.type === "explainer" ? DESIGN_MODES.filter((k) => k !== "edit") : DESIGN_MODES);');
    const from = fnBody(app, "dsnFromPage");
    expect(from).toContain('if (m.mode !== "edit" || dsn.applying) return;');
    expect(from).toContain('if (d.source === "archify" ? kind !== "node" && kind !== "edge" : kind !== "pid") return;');
    expect(from).toContain("if (dsn.edits.size && m.n === null) m.n = v.n;");
    expect(fnBody(app, "dsnApplyEdits")).toContain('api(`${designListUrl(sid)}/${encodeURIComponent(d.id)}/edit`, { method: "POST", body: JSON.stringify({ version: v.n, edits: [...dsn.edits.values()] }) })');
    expect(fnBody(app, "dsnDiscardEdits")).toContain('dsn.frameKey = "";');
    // a new frame starts with no edits (another version, another design, a discard)
    expect(fnBody(app, "dsnRender")).toContain("dsn.edits = new Map();");
    const ins = DESIGN_INSPECTOR;
    expect(ins).toContain('d.mode==="edit"');
    expect(ins).toContain('setAttribute("contenteditable","plaintext-only")');
    expect(ins).toContain('say({type:"piayn-design-edited",');
    expect(ins).toContain("replace(/\\s+/g,");
    expect(ins).not.toContain("/s+/");
    expect(() => new Function(ins)).not.toThrow();
  });

  test("the viewer's hook: emitted at the end of renderFileViewer with the view (null on an error) and the head", () => {
    expect(fnBody(app, "renderFileViewer")).toContain('App.emit("fileViewer", fv.error ? null : v, $("fv-panel").querySelector(".fv-head"));');
    expect(fnBody(app, "dsnViewerBtn")).toContain("v && v.preview && fv && dsnOn === true");
  });

  test("the frame: the version's page route, sandbox allow-scripts (Archify: + allow-downloads), never allow-same-origin", () => {
    expect(frag.replace(/\/\/.*$/gm, "")).not.toContain("allow-same-origin"); // (code, not the comments that say "never")
    expect(frag).toContain('const dsnSandbox = (d) => (d && d.source === "archify" ? "allow-scripts allow-downloads" : "allow-scripts");');
    const render = fnBody(app, "dsnRender");
    expect(render).toContain('frame.setAttribute("sandbox", dsnSandbox(d));');
    expect(render).toContain('frame.setAttribute("referrerpolicy", "no-referrer");');
    expect(render).toContain("frame.src = designPageUrl(dsn.sid, d.id, v.n);");
    expect(frag.split(".src = ").length).toBe(3); // (no other address is ever put in a frame: the view's and the compare's)
    expect(render).toContain("frame.src = designPageUrl(dsn.sid, d.id, n);");
  });

  test("CSP: no style writes; sizes as attributes, the split and the scale as data-* with one CSS rule per step", () => {
    expect(frag).not.toMatch(/\.style\b|setAttribute\("style"|innerHTML|insertAdjacentHTML|adoptedStyleSheets|CSSStyleSheet/);
    const css = cssSource();
    for (let i = 25; i <= 75; i++) expect(css).toContain(`.main.dsn-open[data-dsn-split="${i}"]{--design-chat:${i}%}`);
    for (let i = 10; i <= 100; i++) expect(css).toContain(`.dsn-frame[data-scale="${i}"]{scale:${i === 100 ? "1" : String(i / 100).replace(/^0/, "")}}`);
    expect(css).toContain(".main.dsn-open{ display:grid; grid-template-columns:minmax(340px, var(--design-chat, 38%)) 6px minmax(0, 1fr);");
    // the frame's width attribute is its page's viewport (the border outside it)
    expect(css).toMatch(/\.dsn-frame\{[^}]*box-sizing:content-box/);
  });

  test("its keys in every locale (real translations)", () => {
    const L = (globalThis as any).PiaynLocales;
    const keys = Object.keys(L.ko).filter((k) => (k.startsWith("design.") && !k.startsWith("design.card.")) || k.startsWith("cmd.design-open"));
    expect(keys.length).toBeGreaterThanOrEqual(60);
    for (const l of I18N_LOCALES) expect([l, keys.filter((k) => !(k in L[l]))]).toEqual([l, []]);
    const same = new Set(["design.reload.x", "design.src.html", "design.src.archify", "design.origin.pi", "design.frameTitle", "cmd.design-open.args", "design.sys.alias", "design.sys.pass"]);
    for (const k of keys.filter((x) => !same.has(x))) {
      const p = { count: 2, n: 3, pct: 50, error: "E", name: "n", max: 5, open: 1, total: 2, from: 1, target: "h1" };
      const by = Object.fromEntries(I18N_LOCALES.map((l: string) => [l, withLocale(l, () => I18N.t(k, p))]));
      for (const l of ["ko", "ja", "zh-CN"]) expect([k, l, by[l] === by.en]).toEqual([k, l, false]);
    }
  });
});
