// Subagents in the UI (Stage 3.2h): lib.d/subagents.js (the state's children and parent link read safely, status and
// report keys, the pill's counts), the sa.* / ext.subagents.* texts in every language, and app.d/subagents.js: the
// item types (spawn card, folded reports), the list overlay's registration, the hooks (orders ending in 9), the menu,
// launcher and head-menu entries, the parent line, the card and the reports rendered on a fake DOM, CSS and CSP.
// Browser-less (tests/e2e.d/subagents.ts spawns one in Chrome). Run: bun test tests/ui-subagents.test.ts
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hooks, itemTypeRegs, loadLib, menuEntry, overlayRegs, publicSource } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/subagents.js");

describe("lib.d/subagents.js", () => {
  test("subagentList: only well-formed children, an unknown status read as idle", () => {
    const state = { subagents: [{ name: "a", id: "5", status: "working", asked: "do x" }, { name: "b", id: "6", status: "weird", error: "e" }, { name: "c", id: "x1" }, { id: "7" }, null] };
    expect(UI.subagentList(state)).toEqual([{ name: "a", id: "5", status: "working", asked: "do x" }, { name: "b", id: "6", status: "idle", error: "e" }]);
    expect([UI.subagentList(null), UI.subagentList({}), UI.subagentList({ subagents: "x" })]).toEqual([[], [], []]);
  });
  test("keys, counts, the parent link", () => {
    expect([UI.subagentStatusKey("failed"), UI.subagentStatusKey("nope"), UI.subagentReportKey("stopped"), UI.subagentReportKey(undefined)]).toEqual(["sa.status.failed", "sa.status.idle", "sa.reportStatus.stopped", "sa.reportStatus.answered"]);
    expect(UI.subagentCounts([{ status: "working" }, { status: "idle" }, { status: "deleted" }])).toEqual({ count: 2, working: 1 });
    expect([UI.subagentCounts([{ status: "deleted" }]), UI.subagentCounts([])]).toEqual([null, null]);
    expect(UI.subagentParent({ subagentOf: { sessionId: "12", name: "h", title: "T", ownTitle: "h", gone: false } })).toEqual({ sessionId: "12", name: "h", title: "T", ownTitle: "h", gone: false });
    expect(UI.subagentParent({ subagentOf: { sessionId: "12", name: "h" } })).toEqual({ sessionId: "12", name: "h", title: "", ownTitle: "", gone: false });
    expect([UI.subagentParent({ subagentOf: { sessionId: "../x" } }), UI.subagentParent({}), UI.subagentParent(null)]).toEqual([null, null, null]);
  });
});

describe("the page", () => {
  test("every language has the subagent texts, with the same placeholders as English; every key the fragment uses exists", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("sa.") || k.startsWith("ext.subagents.") || k === "err.subagents_in_worktree");
    expect(keys).toContain("err.subagents_in_worktree"); // (Remove worktree while subagents work in it: lib.d registerErrors)
    expect(UI.requestErrorText("subagents_in_worktree", "x", { count: 2 })).not.toBe("x");
    expect(keys.length).toBeGreaterThanOrEqual(25);
    const used = [...frag.matchAll(/t\("((?:sa|ext\.subagents)\.[\w.]+)"/g)].map((m) => m[1]!);
    expect(used.filter((k) => !(k in dicts.en!))).toEqual([]);
    for (const s of ["working", "idle", "failed", "stopped", "deleted"]) expect(`sa.status.${s}` in dicts.en!).toBe(true);
    for (const s of ["answered", "failed", "stopped"]) expect(`sa.reportStatus.${s}` in dicts.en!).toBe(true);
    const holes = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
    for (const l of Object.keys(dicts)) for (const k of keys) {
      expect([l, k, typeof dicts[l]![k]]).toEqual([l, k, "string"]);
      expect([l, k, holes(dicts[l]![k]!)]).toEqual([l, k, holes(dicts.en![k]!)]);
    }
  });

  test("item types: the spawn card and the folded reports, each right after its fill", () => {
    const regs = itemTypeRegs(app);
    const card = regs.find((r) => r.type === "subagent"), rep = regs.find((r) => r.type === "subagent-report");
    expect(card).toMatchObject({ fill: "fillSubagentCard" });
    expect(card!.make).toBeFalsy();
    expect(rep).toMatchObject({ make: "makeFoldCard", fill: "fillSubagentReport" });
    expect(app).toContain(`${fnBody(app, "fillSubagentCard")}\n}\n${card!.line}\n`);
    expect(app).toContain(`${fnBody(app, "fillSubagentReport")}\n}\n${rep!.line}\n`);
  });

  test("hooks and entries: orders ending in 9 (track 3.2-subagents); the list is an overlay", () => {
    const mine: [string, string][] = [["state", "syncSubagents"], ["sessionOpen", "() => { closeSubagents(); saChildren = []; saSyncChip(); saSyncParent(null); }"], ["sessionClose", "() => { closeSubagents(); saChildren = []; saSyncChip(); saSyncParent(null); }"]];
    for (const [hook, fn] of mine) {
      const h = hooks(app, hook).find((x) => x.fn === fn);
      expect([hook, h?.order !== undefined && h.order % 10 === 9]).toEqual([hook, true]);
    }
    for (const hook of ["relocalize", "launcher", "sessionMenu", "headMenu"]) {
      const h = hooks(frag, hook);
      expect([hook, h.length, h.every((x) => x.order % 10 === 9)]).toEqual([hook, 1, true]);
    }
    expect(menuEntry(app, "sessionMenu", "subagents")).toContain('hidden: s.id !== current || !hasSubagents(), run: () => openSubagents()');
    expect(menuEntry(app, "headMenu", "subagents")).toContain("hidden: !hasSubagents() || currentProjectId() !== p.id");
    const ov = overlayRegs(app).find((o) => o.name === "subagents");
    expect(ov).toMatchObject({ close: "() => closeSubagents()" });
    expect(Object.values(ov!.closeOn).every((n) => n % 10 === 9)).toBe(true);
    expect(Object.keys(ov!.closeOn).sort()).toEqual(["hashchange", "login", "open:launcher", "open:overlay", "open:settings"]);
    // opening: the menus close (open:overlay), Back closes it, the page behind goes inert; closing undoes both
    const open = fnBody(app, "openSubagents");
    for (const s of ['App.closeOverlays("open:overlay");', 'backStack.open("subagents", () => closeSubagents(true));', '$("app").inert = true;']) expect([s, open.includes(s)]).toEqual([s, true]);
    const close = fnBody(app, "closeSubagents");
    for (const s of ['backStack.close("subagents");', '$("app").inert = false;', "syncInert();"]) expect([s, close.includes(s)]).toEqual([s, true]);
    // Esc closes; Tab stays in the panel; arrows move between the rows
    const build = fnBody(app, "buildSubagents");
    expect(build).toContain('if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSubagents(true); }');
    expect(build).toContain('e.key === "Tab"');
    expect(build).toContain('e.key === "ArrowDown" || e.key === "ArrowUp"');
    // a re-render keeps the focused row (states stream while the session works)
    expect(fnBody(app, "renderSubagents")).toContain("if (saOpen.sig === sig) return;");
  });

  test("the pill and the parent line are built by the fragment (no index.html edit); CSS and no inline style", () => {
    expect(fnBody(app, "saChipNode")).toContain('$("sched-chip").after(b);');
    expect(fnBody(app, "saParentNode")).toContain('$("forked").after(box);');
    const par = fnBody(app, "saSyncParent");
    expect(par).toContain("a.href = `#${p.sessionId}`;");
    // the child's header takes its own title (it is in no list), once per title: a cached state never undoes a rename
    expect(par).toContain("if (p.ownTitle && saOwn !== own && !knownSessions().some((s) => s.id === current)) {");
    expect(par).toContain("extraTitle[current] = rawTitle(p.ownTitle);");
    // its ⋯: the session menu of the open child
    expect(par).toContain('saMoreButton("sa-parent-more", () => currentRow())');
    expect(frag).not.toMatch(/\.style\b|style=|setProperty|innerHTML/);
    // its classes are its own: app.js's #log handler acts on .ans-copy / .tool-full
    expect(frag).not.toMatch(/ans-copy|tool-full|msg-edit|q-withdraw/);
    const css = cssSource();
    for (const sel of [".sa-card{", ".sa-badge[data-status=working]{", ".tool.sa-report .sa-report-text{", ".sa-chip{", ".sa-rows .sa-row-link{"]) expect([sel, css.includes(sel)]).toEqual([sel, true]);
  });
});

describe("the card and the reports on a fake DOM", () => {
  class El extends FakeEl {
    open = false;
    title = "";
    href = "";
    querySelector(sel: string): El | null {
      for (const c of this.children as El[]) {
        if (sel.startsWith(".") ? (c.className || "").split(" ").includes(sel.slice(1)) : c.nodeName === sel.toUpperCase()) return c;
        const d = c.querySelector?.(sel);
        if (d) return d;
      }
      return null;
    }
  }
  const doc = { ...fakeDoc, createElement: (t: string) => new El(t.toUpperCase()) };
  const el = (tag: string, cls?: string, text?: string) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const texts: Record<string, string> = { "sa.card": "Subagent {name}", "sa.open": "Open", "sa.openTitle": "Open it", "sa.status.working": "Working", "sa.status.idle": "Idle", "sa.status.failed": "Failed", "sa.status.deleted": "Deleted", "sa.asked": "Asked: {text}", "sa.report": "{count} reports", "sa.reportStatus.answered": "answered", "sa.reportStatus.failed": "failed", "sa.reportCut": "start only" };
  const t = (k: string, p: any = {}) => (texts[k] ?? k).replace(/\{(\w+)\}/g, (_m, n) => String(p[n]));
  const icon = (name: string, cls?: string) => el("svg", `i ${name}${cls ? ` ${cls}` : ""}`);
  const menus: any[] = [];
  const make = (children: any[]) => new Function("el", "icon", "t", "I18N", "subagentStatusKey", "subagentReportKey", "timeNode", "openMenu", "children",
    `"use strict";\nlet saChildren = children;\n${["saBadge", "saMoreButton", "saLabelMore", "saSyncCard", "fillSubagentCard", "fillSubagentReport"].map((f) => `${fnBody(app, f)}\n}\n`).join("")}return { fillSubagentCard, fillSubagentReport, set: (c) => { saChildren = c; }, saSyncCard };`)(
    el, icon, t, { locale: () => "en" }, UI.subagentStatusKey, UI.subagentReportKey, () => null, (s: any, b: any) => menus.push([s, b]), children);

  test("the spawn card: name, live status, what it was asked, Open; a deleted child has no link; a status change redraws it", () => {
    const f = make([{ name: "helper", id: "16", status: "working", asked: "run the tests" }]);
    const n = el("div");
    f.fillSubagentCard(n, { type: "subagent", name: "helper", sessionId: "16" });
    expect([n.className, n.dataset.sid, n.dataset.status]).toEqual(["sa-card", "16", "working"]);
    const s = ser(n);
    expect(s).toContain('<span class="sa-label">Subagent helper</span><span class="badge sa-badge">Working</span><a class="sa-open">Open</a><button aria-haspopup="menu" aria-expanded="false" aria-label="menu.rowLabel" class="icon-btn sa-more"><svg class="i more"></svg></button>');
    // its ⋯: the regular session menu (delete, archive, ...) for the child; the same button after a redraw
    const more = n.querySelector(".sa-more") as any;
    more.onclick({ preventDefault() {}, stopPropagation() {} });
    expect(menus).toEqual([[{ archived: false, id: "16", title: "helper" }, more]]);
    expect(s).toContain('<p class="sa-asked">Asked: run the tests</p>');
    expect((n.querySelector(".sa-open") as any).href).toBe("#16");
    f.set([{ name: "helper", id: "16", status: "failed", error: "model gone" }]);
    f.saSyncCard(n);
    expect(ser(n)).toContain('<span class="badge sa-badge">Failed</span>');
    expect(n.querySelector(".sa-more")).toBe(more);
    expect(ser(n)).toContain('<p class="sa-error">model gone</p>');
    f.set([{ name: "helper", id: "16", status: "deleted" }]);
    f.saSyncCard(n);
    expect(ser(n)).not.toContain("sa-open");
    expect(ser(n)).not.toContain("sa-more");
    // a card whose child the state does not list (a fork of the parent copies the cards, not the children; or no state
    // yet): no status claimed and no menu, its Open link stays
    const m = el("div");
    make([]).fillSubagentCard(m, { type: "subagent", name: "x", sessionId: "3" });
    expect(m.dataset.status).toBeUndefined();
    expect(ser(m)).toContain('<div class="sa-head"><svg class="i sparkle"></svg><span class="sa-label">Subagent x</span><a class="sa-open">Open</a></div>');
    expect(ser(m)).not.toMatch(/sa-badge|sa-more/);
  });

  test("the reports card: who and how in the summary, the text folded, cut when the server clipped it", () => {
    const f = make([]);
    const n = el("details");
    f.fillSubagentReport(n, { type: "subagent-report", reports: [{ name: "a", status: "answered" }, { name: "b", status: "failed" }], text: "[subagent a answered] ok", clipped: true });
    expect(n.className).toBe("tool sa-report");
    const s = ser(n);
    expect(s).toContain('<summary><svg class="i sparkle ti"></svg><span class="sa-report-title">2 reports</span><span class="chip sa-report-who">a · answered</span><span class="chip sa-report-who">b · failed</span><svg class="i chevron chev"></svg></summary>');
    expect(s).toContain('<pre class="term sa-report-text">[subagent a answered] ok</pre><p class="sa-cut">start only</p>');
  });
});
