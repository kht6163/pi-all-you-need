// The top bar (Stage 8.7j): web/core/topbar.ts (its data: the status word, the title and its tooltip, the project chip,
// the archived and branch pills) and web/features/topbar (Topbar.tsx draws them; actions.ts showProject), and the
// overlay occasions in the ui store (web/core/layers.ts useOccasion) — in happy-dom with a fake vanilla side. Replaces
// the app.js source checks of tests/hooks.test.ts (relocalize 40 / 80, sessionClose 70, syncTitleTip), worktrees,
// branch, ui-branch (the pill's wiring, relocalize 275), unit-sessions and ui-projects (the header's ids; they now read
// the new files). The e2e (header, worktree-later, branch, touch-targets, tests/e2e.test.ts's header and
// title steps) run them in Chrome. Run: bun test tests/web-topbar.test.tsx
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { useState } from "react";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { cssFile } from "./helpers/source.ts";
import { decls } from "./helpers/sheet.ts";
import { cssValues } from "./helpers/css-rules.ts";
import { setClock } from "../web/core/tick.ts";

const W = await webEnv();
const { act, render } = W;
const T = await import("../web/core/topbar.ts");
const { Pills, ProjectChip, Status, TitleButton } = await import("../web/features/topbar/Topbar.tsx");
const { useOccasion } = await import("../web/core/layers.ts");
const B = await import("../web/features/branch/store.ts");
const { stores } = await import("../web/core/store.ts");
const { pageList } = await import("../web/core/list.ts");
const LIST = pageList({ api: async () => ({}), storage: () => null } as any); // (the page's list, on the page's stores)
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;

/** The page's side: the open session, its row, its caches and the projects, as app.js hands them in. */
function pageOf() {
  const p = {
    current: null as string | null, rows: [] as any[], last: null as any, titles: {} as Record<string, string>,
    worktrees: {} as Record<string, { branch?: string }>, preparing: new Set<string>(), pid: null as string | null,
    projects: [{ id: "p1", name: "alpha", path: "/x/alpha", display: "~/alpha" }] as any[], model: "", after: 0, calls: [] as string[],
  };
  const bar = T.createTopbar(stores().topbar, {
    current: () => p.current, entry: (id) => p.rows.find((r) => r.id === id), lastState: () => p.last, setLastState: (s) => { p.last = s; },
    extraTitle: (id) => p.titles[id], worktree: (id) => p.worktrees[id], preparing: (id) => p.preparing.has(id),
    projectId: () => p.pid, project: (pid) => p.projects.find((x) => x.id === pid), lastModel: () => p.model, t: tt,
    after: () => { p.after++; },
  });
  T.setPageTopbar(bar);
  setPage({
    editTitle: () => p.calls.push("edit"), renderSessions: () => p.calls.push("render"), currentSession: () => p.current || "",
    branchPickable: () => { p.calls.push("picker"); return false; }, // (the branch picker asked to open: web/features/branch, tests/web-branch.test.tsx)
  });
  return { p, bar };
}
function Bar() {
  return <header className="topbar"><span id="proj-chip-host" className="host-part"><ProjectChip /></span><h1 className="title"><span id="title-host" className="host-part"><TitleButton /></span><input id="title-input" hidden /></h1><span id="tb-pills" className="host-part"><Pills /></span><span className="status-pill"><Status /></span></header>;
}

beforeEach(() => { document.body.innerHTML = ""; });
afterEach(() => { setPage(null); T.setPageTopbar(undefined); document.body.innerHTML = ""; });

describe("Stage 8.7j: the top bar's data (web/core/topbar.ts) and parts (web/features/topbar)", () => {
  test("with none open: New session, nothing to rename, no pill; the chip names where the next session goes", () => {
    const { p, bar } = pageOf();
    p.pid = "p1";
    render(<Bar />);
    act(() => bar.sync());
    expect([$("title").textContent, ($("title-btn") as HTMLButtonElement).disabled, $("title").title, $("wt-pill").hidden, $("archived-pill").hidden]).toEqual([tt("session.new"), true, "", true, true]);
    expect([$("proj-chip").hidden, $("proj-chip-name").textContent, $("proj-chip").getAttribute("aria-label"), $("proj-chip").title]).toEqual([false, "alpha", tt("project.chip", { name: "alpha" }), `${tt("project.chip", { name: "alpha" })} · ~/alpha`]);
    expect([bar.title(), p.after]).toEqual([tt("session.new"), 1]); // (then the New session target and the tab's title)
    // a project that cannot be used: its reason in the label, marked
    p.projects[0].available = false; p.projects[0].reason = "missing";
    act(() => bar.sync());
    expect([$("proj-chip").classList.contains("warn"), $("proj-chip").getAttribute("aria-label")!.startsWith(`${tt("project.chip", { name: "alpha" })} · `)]).toEqual([true, true]);
    p.pid = null;
    act(() => bar.sync());
    expect($("proj-chip").hidden).toBe(true);
  });

  test("(Stage 11.6w) the sidebar's wash: #app's data-wash is the chip's color, empty without a chip", () => {
    const { p, bar } = pageOf();
    p.pid = "p1"; p.projects[0].color = "green";
    render(<div id="app"><Bar /></div>);
    act(() => bar.sync());
    expect([$("app").dataset.wash, document.querySelector("#proj-chip .proj-sq")!.getAttribute("data-color")]).toEqual(["green", "green"]);
    p.projects[0].color = "red";
    act(() => bar.sync());
    expect($("app").dataset.wash).toBe("red");
    p.pid = null;
    act(() => bar.sync());
    expect($("app").dataset.wash).toBe("");
  });

  test("an open session: its title (row, own title, state), the tooltip, archived, the branch pill and preparing", () => {
    const { p, bar } = pageOf();
    render(<Bar />);
    p.current = "7"; p.rows = [{ id: "7", title: "Fix the tests" }];
    act(() => bar.sync({ items: [], branch: "main" }));
    expect([$("title").textContent, ($("title-btn") as HTMLButtonElement).disabled, $("wt-pill").hidden, $("wt-branch").textContent, p.last.branch]).toEqual(["Fix the tests", false, false, "main", "main"]);
    expect([$("wt-pill").classList.contains("detached"), $("wt-pill").getAttribute("aria-busy"), $("wt-pill").getAttribute("role"), $("wt-pill").tabIndex]).toEqual([false, null, "button", 0]);
    // (Stage 12.1l) a state that changes nothing of the header (most of a stream's) tells the store's subscribers nothing
    // (the chip and the pill made again are alike); one that does still draws. after() runs each time, as before.
    let told = 0;
    const un = stores().topbar.subscribe(() => { told++; });
    p.pid = "p1";
    act(() => bar.sync({ items: [], branch: "main" }));
    const after = p.after;
    act(() => bar.sync({ items: [{ type: "text" }], branch: "main", busy: true }));
    act(() => bar.sync({ items: [], branch: "main" }));
    const quiet = told;
    act(() => bar.sync({ items: [], branch: "dev" }));
    un();
    expect([quiet, told, $("wt-branch").textContent, p.after - after]).toEqual([1, 2, "dev", 3]);
    act(() => bar.sync({ items: [], branch: "main" }));
    p.pid = null;
    act(() => bar.tip({ model: "a/m" }));
    expect($("title").title).toBe(`#7 · ${tt("session.lastModel", { model: "a/m" })}`);
    p.model = "a/m"; // (the footer names the same: only the id)
    act(() => bar.tip({ model: "a/m" }));
    expect($("title").title).toBe("#7");
    // archived; a detached commit (the state kept from before: none given)
    p.rows = [{ id: "7", title: "Fix the tests", archived: true }]; p.last = { items: [], branch: "abc1234", detached: true };
    act(() => bar.sync());
    expect([$("archived-pill").hidden, $("archived-pill").textContent, $("wt-pill").classList.contains("detached")]).toEqual([false, tt("pill.archived"), true]);
    // outside the lists: its own title; its worktree being made (Stage 6.8k): preparing, not pickable
    p.current = "9"; p.rows = []; p.titles["9"] = "Own"; p.preparing.add("9"); p.last = { items: [], branch: "main" };
    act(() => bar.sync());
    expect([$("title").textContent, $("wt-branch").textContent, $("wt-pill").classList.contains("preparing"), $("wt-pill").getAttribute("aria-busy"), $("wt-pill").title, bar.branchPickable()]).toEqual(["Own", tt("worktree.preparing"), true, "true", tt("worktree.preparingTitle"), false]);
    p.preparing.delete("9"); p.worktrees["9"] = { branch: "piayn/9" }; p.last = { items: [], branchPending: true };
    act(() => bar.sync());
    expect([$("wt-branch").textContent, bar.branchPickable()]).toEqual(["piayn/9", true]);
    // none open again: New session
    p.current = null;
    act(() => bar.sync());
    expect([$("title").textContent, $("wt-pill").hidden, bar.branchPickable()]).toEqual([tt("session.new"), true, false]);
  });

  test("the branch pill's look: a detached commit's name in italics (not a branch)", () => {
    // (Stage 11.7g, D585; was tests/branch.test.ts) the class is set above ("an open session: …"); the rule parsed here
    expect(cssValues(null, ".wt-pill.detached .wt-branch", "font-style")).toEqual(["italic"]);
  });

  test("the status word and its dot, in the page's language; none(): New session", () => {
    const { bar } = pageOf();
    render(<Bar />);
    expect([$("status").textContent, $("status-dot").className]).toEqual([tt("status.idle"), "dot"]);
    act(() => bar.status("status.compacting", true));
    expect([$("status").textContent, $("status-dot").className]).toEqual([tt("status.compacting"), "dot dot-busy"]);
    act(() => bar.status("status.reconnecting", false));
    expect([$("status").textContent, $("status-dot").classList.contains("dot-busy")]).toEqual([tt("status.reconnecting"), false]);
    const before = W.I18N.locale();
    try {
      act(() => { W.I18N.setLocale(before === "en" ? "ko" : "en", { persist: false }); });
      expect($("status").textContent).toBe(tt("status.reconnecting")); // said again in the new language
    } finally { act(() => { W.I18N.setLocale(before, { persist: false }); }); }
    act(() => { stores().topbar.setState({ title: "x" }); bar.none(); });
    expect($("title").textContent).toBe(tt("session.new"));
    // a session opening (app.js openTitle): its title, else its id, until its state says more
    act(() => bar.opening("12", "Hello"));
    expect([$("title").textContent, $("title").title]).toEqual(["Hello", "#12"]);
    act(() => bar.opening("13", ""));
    expect([$("title").textContent, $("title").title, bar.title()]).toEqual(["#13", "#13", "#13"]);
  });

  test("the title's edit: the button hides while it is edited and takes the focus back when it ends with the focus nowhere", () => {
    const { p, bar } = pageOf();
    render(<Bar />);
    p.current = "7"; p.rows = [{ id: "7", title: "T" }];
    act(() => bar.sync());
    act(() => { $("title-btn").click(); });
    expect(p.calls).toEqual(["edit"]); // (app.js's editHeaderTitle: #title-input over it)
    act(() => bar.editing(true));
    expect($("title-btn").hidden).toBe(true);
    (document.activeElement as HTMLElement | null)?.blur?.();
    act(() => bar.editing(false));
    expect([$("title-btn").hidden, document.activeElement]).toEqual([false, $("title-btn")]);
    // the focus moved elsewhere meanwhile (a click on the list): it stays there
    const other = document.createElement("button");
    document.body.append(other);
    act(() => bar.editing(true));
    other.focus();
    act(() => bar.editing(false));
    expect(document.activeElement).toBe(other);
  });

  test("the branch pill opens the picker (a click, Enter, Space; not while composing); the chip shows its project", () => {
    const { p, bar } = pageOf();
    p.pid = "p1";
    render(<Bar />);
    p.current = "7"; p.rows = [{ id: "7", title: "T", worktree: { branch: "piayn/7" } }];
    act(() => bar.sync());
    const asked = () => p.calls.filter((c) => c === "picker").length;
    const key = (k: string, isComposing = false) => act(() => { $("wt-pill").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, isComposing })); });
    act(() => { $("wt-pill").click(); });
    key("Enter");
    key(" ");
    expect(asked()).toBe(3);
    key("Enter", true); // (an IME's Enter)
    key("a");
    expect([asked(), B.bp.getState().open]).toEqual([3, false]);
    // the chip: the Projects view (the lists drawn again, the sidebar opened)
    act(() => { $("proj-chip").click(); });
    expect([p.calls.includes("render"), (LIST as any).get?.().view ?? g.__piaynPageStores.list.getState().view]).toEqual([true, "projects"]);
  });
});

describe("Stage 9.9a (D464, F4; mock d1): the top bar made small", () => {
  test("the bar holds crumb, status, changes, ring and ⋯ only (the pills hidden)", () => {
    const st = document.createElement("style");
    st.textContent = cssFile("features/topbar/topbar.css");
    document.head.append(st);
    try {
      // (Stage 9.9a3, F6: the design pill and PiP's button too — the ⋯ menu has them)
      const gone = ["instr-chip", "goal-chip", "spend-chip", "prw-chip", "ssh-chip", "sched-chip", "design-btn", "pip-slot"];
      const kept = ["proj-chip-host", "title-host", "tb-pills", "mem-chip", "meter", "changes-btn", "status", "top-more-host"];
      // (as the frame has them: one parent's children — tests/e2e.test.ts finds #goal-chip #sched-chip #mem-chip #meter as siblings)
      document.body.innerHTML = `<header class="topbar">${[...gone, ...kept].map((id) => `<span id="${id}"${id === "pip-slot" ? ' class="pip-btn-slot"' : ""}></span>`).join("")}</header>`;
      const shown = (id: string) => getComputedStyle($(id)).display !== "none";
      expect([gone.filter(shown), kept.filter((id) => !shown(id))]).toEqual([[], []]);
    } finally { st.remove(); }
  });

  test("working: the status says for how long, m:ss from the session's clock (none when idle or without a clock)", () => {
    const { bar } = pageOf();
    render(<Bar />);
    const t0 = 1_700_000_000_000;
    try {
      act(() => { setClock(() => t0); stores().session.setState({ liveNow: { start: t0 - 42_000 } } as never); bar.status("status.working", true); });
      expect([$("status").textContent, $("status-time").hidden, $("status-time").textContent]).toEqual([tt("status.working"), false, "0:42"]);
      act(() => { setClock(() => t0 + 3_600_000); });
      expect($("status-time").textContent).toBe("1:00:42");
      act(() => { bar.status("status.idle", false); });
      expect($("status-time").hidden).toBe(true);
      act(() => { bar.status("status.working", true); stores().session.setState({ liveNow: null } as never); });
      expect($("status-time").hidden).toBe(true);
      // (Stage 10.2c; mock d1 "● 실행 중 0:42 +74 −25") at work: the open session's changed lines beside the clock (its row's diff), none idle or unchanged
      const diff = () => document.getElementById("status-diff")?.textContent ?? null;
      // (read with the clock's tick)
      act(() => { stores().session.setState({ sid: "9", liveNow: { start: t0 - 42_000 } } as never); stores().list.setState({ sessions: [{ id: "9", title: "x", diff: [74, 25] }] } as never); setClock(() => t0 + 1000); });
      expect(diff()).toBe("+74 −25");
      act(() => { stores().list.setState({ sessions: [{ id: "9", title: "x", diff: [0, 0] }] } as never); setClock(() => t0 + 2000); });
      expect(diff()).toBe(null);
      act(() => { stores().list.setState({ sessions: [{ id: "9", title: "x", diff: [3, 0] }] } as never); setClock(() => t0 + 3000); });
      expect(diff()).toBe("+3 −0");
      act(() => { bar.status("status.idle", false); });
      expect(diff()).toBe(null);
      act(() => { stores().session.setState({ sid: null } as never); stores().list.setState({ sessions: [] } as never); });
    } finally { act(() => { setClock(null); }); }
  });

  // (Stage 10.1c, review R100 small 6 / 13 / 16; mock d1 / d2) the bar's words: no mono clock or meter, the home's
  // top has no idle "Waiting" (a reconnecting word still shows: only the idle word is marked), the selection is the
  // shell's grey, and the words are the app's own (Usage, not Spend; push in lower case like the rest)
  test("the clock and the meter in the sans font; the idle word hidden on the home; a grey selection; Usage and push", () => {
    const { bar } = pageOf();
    render(<Bar />);
    expect($("status").hasAttribute("data-idle")).toBe(true);
    act(() => bar.status("status.reconnecting", false));
    expect($("status").hasAttribute("data-idle")).toBe(false);
    // (Stage 11.7e, D585) the files parsed (tests/helpers/sheet.ts): the rules' declarations
    const mono = (sel: string, file: string) => Object.values(decls(sel, { file }) ?? {}).some((v) => v.includes("font-mono"));
    expect([mono(".status-time", "features/topbar/topbar.css"), mono(".meter", "features/ctx/ctx.css"), decls(":root[data-view=empty] .status-pill:has(> [data-idle])", { file: "features/topbar/topbar.css" })?.display]).toEqual([false, false, "none"]);
    expect(/^color-mix\(in srgb, var\(--fg\)/.test(decls("::selection", { file: "styles/tokens.css" })?.background ?? "")).toBe(true);
    const ko = (k: string) => W.I18N.t(k);
    const before = W.I18N.locale();
    try {
      act(() => { W.I18N.setLocale("ko", { persist: false }); });
      expect([ko("settings.spend"), ko("changes.open"), /Spend|Push/.test(ko("push.off") + ko("spend.off") + ko("ext.spend.title"))]).toEqual(["사용량", "변경", false]);
    } finally { act(() => { W.I18N.setLocale(before, { persist: false }); }); }
  });
});

describe("Stage 9.9a3 (D464, F6; mock d1): the top bar's ⋯", () => {
  test("⋯ opens the session menu with Overview even when the ring is hidden", async () => {
    const App = W.lib.hookRegistry(["sessionMenu"]);
    let cur = "";
    const layers: string[] = [];
    setPage({
      on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), currentSession: () => cur, currentRow: () => (cur ? { id: cur, title: "Seven" } : undefined),
      backStack: { open: (k: string) => { layers.push(k); }, close: async () => {}, has: (k: string) => layers.includes(k) },
      closeOverlays: () => {}, followOpener: (_b: unknown, place: () => void) => place(), onViewportResize: () => {}, coarse: () => false,
    } as any);
    const M = await import("../web/core/menus.ts");
    const AS = await import("../web/features/aside/aside.ts");
    await act(async () => { await import("../web/features/overview/index.ts"); });
    const { TopMore } = await import("../web/features/topbar/Topbar.tsx");
    const { Menus } = await import("../web/features/menus/Menus.tsx");
    render(<><header className="topbar"><button id="meter" hidden /><span id="top-more-host" className="host-part"><TopMore /></span></header><Menus /></>);
    try {
      expect($("top-more").hidden).toBe(true); // (no session open)
      act(() => { cur = "7"; stores().topbar.setState({ canRename: true } as never); });
      const btn = $("top-more");
      expect([btn.hidden, btn.getAttribute("aria-haspopup"), btn.getAttribute("aria-label"), $("meter").hidden]).toEqual([false, "menu", tt("menu.label"), true]);
      act(() => { btn.click(); });
      const m = M.openMenu();
      const box = $("session-menu");
      const shownActs = () => [...box.querySelectorAll<HTMLElement>("button[data-act]")].filter((b) => !b.hidden).map((b) => b.dataset.act);
      expect([m?.kind, m?.arg.id, m?.arg.top, m?.arg.rowless, m?.button === btn, btn.getAttribute("aria-expanded"), box.hidden]).toEqual(["session", "7", true, true, true, "true", false]);
      expect([shownActs()[0], (document.activeElement as HTMLElement).dataset.act, box.querySelector('[data-act="overview"]')?.textContent]).toEqual(["overview", "overview", tt("overview.tab")]);
      // Overview: the right panel's tab opens (the ring hidden all along); the menu closed, the focus back on ⋯
      act(() => { (box.querySelector('[data-act="overview"]') as HTMLElement).click(); });
      expect([AS.asideOpen(), M.openMenu(), document.activeElement === btn, btn.getAttribute("aria-expanded")]).toEqual(["overview", null, true, "false"]);
      // ⋯ again opens it, and once more closes it (a toggle)
      act(() => { btn.click(); });
      expect(M.openMenu()?.button).toBe(btn);
      act(() => { btn.click(); });
      expect(M.openMenu()).toBe(null);
      // a sidebar row's ⋯ (not `top`): no Overview
      const row = document.createElement("button");
      document.body.append(row);
      act(() => { M.open("session", { id: "7" }, { button: row }); });
      expect(shownActs().includes("overview")).toBe(false);
      act(() => { M.close(false); });
    } finally { act(() => { AS.closeAside(); stores().topbar.setState({ canRename: false } as never); }); setPage(null); }
  });
});

describe("Stage 8.7j: the overlay occasions (ui.occasion, web/core/layers.ts useOccasion)", () => {
  test("an open layer closes on an occasion it names, not on another; a closed one hears nothing", () => {
    let closes = 0;
    function Layer() {
      const [open, setOpen] = useState(true);
      useOccasion(open, ["login", "open:menu"], () => { closes++; setOpen(false); });
      return <i id="layer" hidden={!open} />;
    }
    render(<Layer />);
    const note = (name: string) => act(() => { const ui = stores().ui; ui.setState({ occasion: { name, n: ui.getState().occasion.n + 1 } }); });
    note("hashchange");
    expect([closes, $("layer").hidden]).toEqual([0, false]);
    note("open:menu");
    expect([closes, $("layer").hidden]).toEqual([1, true]);
    note("login");
    expect(closes).toBe(1);
  });
});
