// The sidebar's session list (Stage 8.5d; web/features/sidebar): the list in #sessions, its view tabs, the search, the
// session tree, a row's rename box, its right-click / long press and menu entries, the Priority view, the sessionRow
// slot (vanilla handlers and React parts in one order), in happy-dom over the page's list store (web/core/list.ts) and
// a stand-in vanilla hub (lib hookRegistry as app.js's App). Replaces the app.js / app.d source checks and fake-DOM
// runs of tests/ui-session-tree.test.ts (the seam, refreshTimes, app.d/session-tree.js), tests/priority.test.ts (the
// view's registrations), tests/session-ctx.test.ts (the row's handlers, the entries), tests/ui-hook-seams.test.ts
// (sessionRow), tests/ui-projects.test.ts (projectHead, renderSessions). Chrome: tests/e2e.d/sidebar-tree.ts,
// priority.ts, session-ctx.ts, teams.ts, core-menus.ts. Run: bun test tests/web-sidebar.test.tsx
import { beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { cssSelectors, cssValues } from "./helpers/css-rules.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const g = globalThis as any;
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

// the page's parts the list lives in
const side = document.createElement("aside"), views = document.createElement("div"), nav = document.createElement("nav"), search = document.createElement("input"), text = document.createElement("textarea");
side.id = "sidebar"; views.id = "side-view"; nav.id = "sessions"; search.id = "search"; text.id = "text";
side.append(search, views, nav);
document.body.append(side, text);

const App = W.lib.hookRegistry(["sessionMenu", "headMenu", "launcher", "sessionRow", "sessionOpen", "sessionFilter", "state"]);
// the header's title and the favicon the tab's marks follow (Stage 8.5f)
const title = document.createElement("h1"), icon = document.createElement("link");
title.id = "title"; title.textContent = "Header"; icon.id = "favicon"; icon.setAttribute("href", "/favicon.svg");
document.body.append(title, icon);
// a feature's filter (as session tags' hook sessionFilter 13) and two vanilla row parts (as teams' 12, progress' 32), on while a test says so
const on = { filter: false, parts: false };
const got: unknown[] = [];
App.on("sessionFilter", () => (on.filter ? (s: { id: string }) => s.id === "2" : undefined), 13);
App.on("sessionRow", (s: any, part: HTMLElement) => { if (!on.parts) return; got.push(["12", s.id]); const m = document.createElement("span"); m.className = "x12"; part.append(m); }, 12);
App.on("sessionRow", (s: any, part: HTMLElement) => { if (!on.parts) return; got.push(["32", s.id]); if (s.n) { const m = document.createElement("span"); m.className = `x32-${s.n}`; part.append(m); } }, 32);
const rec = { overlays: [] as unknown[][], closed: [] as string[], sse: [] as [string, string, number, (e: any) => void][], opened: [] as unknown[][], menus: [] as unknown[][], heads: [] as unknown[][], renamed: [] as unknown[][], refreshed: 0, copied: [] as string[], notices: [] as string[], news: [] as string[] };
const V: Record<string, any> = {
  on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), handlers: (n: string) => App.handlers(n), first: (n: string, ...a: unknown[]) => App.first(n, ...a),
  onSse: (event: string, fn: (e: any) => void, o: { stream: string; order: number }) => rec.sse.push([event, o.stream, o.order, fn]),
  openSession: (id: string, title: string) => rec.opened.push([id, title]), leaveSettings: () => {}, setDrawer: () => {},
  openMenu: (s: any, btn: Element, at?: unknown) => rec.menus.push([s.id, btn, at]), openHeadMenu: (p: any, btn: Element) => rec.heads.push([p.id, btn]),
  renderSessions: () => draw(), refreshSessions: async () => { rec.refreshed++; }, notice: (m: () => string) => rec.notices.push(typeof m === "function" ? m() : m),
  newSession: (pid: string) => rec.news.push(pid), newBusy: (pid: string) => pid === "busy",
  renameSession: async (id: string, title: string) => { rec.renamed.push([id, title]); },
  copyText: async (s: string) => { rec.copied.push(s); return true; },
  knownSessions: () => LIST.knownSessions(), // (teams' marks: a lead's listed members)
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => { rec.overlays.push([name, o.closeOn]); overlayClose[name] = o.close; }, closeOverlays: (occ: string) => rec.closed.push(occ),
};
const overlayClose: Record<string, () => void> = {};
setPage(V);
const { pageStores, setStores, listInitial, sessionInitial } = await import("../web/core/store.ts");
const { pageList } = await import("../web/core/list.ts");
const mem = new Map<string, string>();
const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, String(v)); }, removeItem: (k: string) => { mem.delete(k); }, get length() { return mem.size; }, key: (i: number) => [...mem.keys()][i] ?? null };
let answers: Record<string, unknown> = {};
const asked: string[] = [];
const LIST = pageList({ api: async (p: string) => { asked.push(p); if (p in answers) return answers[p]; throw new Error("HTTP 404"); }, storage: () => storage as any });
const { setApi } = await import("../web/core/api.ts");
await act(async () => { await import("../web/features/sidebar/index.ts"); });
const S = await import("../web/features/sidebar/List.tsx");
const { list: slotList } = await import("../web/core/slots.ts");
const { resetTree, setMembersShown } = await import("../web/features/sidebar/tree.ts");
const T2 = await import("../web/features/sidebar/team.tsx");
const { setClock } = await import("../web/core/tick.ts");
const { resetPrio } = await import("../web/features/sidebar/priority.tsx");
const { collect } = await import("../web/core/entries.ts");
// (Stage 8.5g) menus.open is the React menus' store (web/core/menus.ts): an opening recorded as the vanilla openMenu /
// openHeadMenu calls were (the menu itself: tests/web-menus.test.tsx)
const M = await import("../web/core/menus.ts");
let menuN = 0;
M.menuStore.subscribe((st) => { const m = st.menu; if (!m || m.n === menuN) return; menuN = m.n; if (m.kind === "session") rec.menus.push([m.arg.id, m.button, m.at ?? undefined]); else rec.heads.push([m.arg.id, m.button]); });

const L = () => pageStores().list, Sn = () => pageStores().session;
function draw() { S.drawList(); }
const rows = () => [...nav.querySelectorAll<HTMLElement>(":scope > .s-row")];
const row = (id: string) => nav.querySelector<HTMLElement>(`:scope > .s-row[data-id="${id}"]`)!;
const kids = () => [...nav.children].map((n) => (n.classList.contains("s-row") ? `row:${(n as HTMLElement).dataset.id}` : n.classList.contains("prio-group") ? `prio:${(n as HTMLElement).dataset.group}` : n.classList.contains("group") ? `group:${n.textContent}` : n.className));
/** A row's line without the empty slot parts (the vanilla handlers that added nothing). */
const lineKids = (r: Element) => [...r.querySelector(".s-line")!.children].filter((c) => c.className !== "host-part" || c.childElementCount).map((c) => c.getAttribute("class"));
const flush = () => act(async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });
const now = Date.now();
// (Stage 10.1c: an asking row in Needs you asks for its question at once — its answer lands inside the act too)
const set = (patch: Record<string, unknown>) => act(async () => { L().setState(patch as any); draw(); await new Promise((r) => setTimeout(r, 0)); });

beforeEach(async () => {
  setStores(pageStores());
  // (Stage 8.9f, D438) the list and the view tabs: the places' parts, drawn into this page's hosts (rtl cleans up after
  // each), after the page's stores are in (they read stores() when drawn)
  await W.partsIn("sessions", nav); await W.partsIn("side-view", views);
  setApi(async (p: string) => { asked.push(p); if (p in answers) return answers[p]; throw new Error("HTTP 404"); });
  localStorage.clear(); // (before the list draws again: the tree reads its storage at its first drawing after resetTree)
  act(() => { L().setState({ ...listInitial(), projects: [{ id: "p1", name: "app", path: "/w/app", display: "~/app", color: "blue", available: true } as any] }); Sn().setState(sessionInitial()); search.value = ""; resetTree(); resetPrio(); });
  mem.clear(); localStorage.clear(); asked.length = 0; answers = {};
  act(() => { M.close(); });
  Object.assign(rec, { opened: [], menus: [], heads: [], renamed: [], refreshed: 0, copied: [], notices: [], news: [] });
});

describe("registrations (index.ts)", () => {
  test("the entries, hooks and SSE at the deleted lines' numbers; the sessionRow slot's React parts; the islands mounted", () => {
    const at = (h: string) => App.orders(h);
    expect([at("sessionMenu"), at("sessionOpen"), at("state"), rec.sse.map(([e, s, o]) => `${e} ${s} ${o}`)]).toEqual([[19, 49, 59], [66, 70, 167, 197], [90], ["sessions both 157"]]);
    expect(slotList("sessionRow").map((c) => c.order)).toEqual([16]); // (17, the priority mark, went in Stage 10.0a: the second line says it)
    // (Stage 11.3d) a lead's team popover / sheet: its overlay line
    expect(rec.overlays).toEqual([["team-pop", { login: 45, hashchange: 45, "open:overlay": 45, "open:menu": 15, "open:launcher": 55, "open:settings": 65, settings: 55 }]]);
    expect(nav.childElementCount).toBe(0); // (an empty list: nothing; the island is there)
    expect([...views.querySelectorAll("[data-side]")].map((b) => [(b as HTMLElement).dataset.side, b.getAttribute("role"), b.getAttribute("aria-checked")])).toEqual([["recent", "radio", "true"], ["projects", "radio", "false"], ["archived", "radio", "false"]]);
  });
});

describe("the list", () => {
  const A = { id: "1", title: "First one", updatedAt: now - 1000, projectId: "p1" };
  const B = { id: "2", title: "", updatedAt: now - 3 * 86_400_000, worktree: { branch: "wt-2" }, forkedFrom: { sessionId: "1" }, busy: true };
  test("Recent: a heading per day, a row per session (link, its tooltip, the project's square, fork and branch icons, the status mark, the time, the ⋯)", async () => {
    await set({ sessions: [A, B], loaded: true });
    await act(() => { Sn().setState({ sid: "1" }); });
    expect(kids()).toEqual(["prio:working", "row:2", `group:${W.lib.dayGroup(A.updatedAt, now)}`, "row:1"]); // (Stage 10.0a: a working one in its zone)
    const r1 = row("1"), a1 = r1.querySelector("a.session")!;
    expect([r1.className, a1.className, a1.getAttribute("aria-current"), a1.getAttribute("href"), (a1 as HTMLElement).dataset.title]).toEqual(["s-row active", "session active", "page", "#1", "First one"]);
    expect(a1.getAttribute("title")!.startsWith("First one · app · #1 · ")).toBe(true);
    expect(lineKids(r1)).toEqual(["proj-sq", "s-title", "s-state", "s-time"]);
    expect(r1.querySelector(".proj-sq")!.getAttribute("data-color")).toBe("blue");
    const r2 = row("2"), line2 = r2.querySelector(".s-line")!;
    expect(lineKids(r2)).toEqual(["s-title", "i s-fork", "i s-wt", "s-state busy", "s-time"]);
    expect(r2.querySelector("a")!.getAttribute("title")!).toContain(` · wt-2 · ${T("fork.rowTitle", { title: "First one" })} · #2`);
    expect([r2.dataset.state, line2.querySelector(".s-state")!.getAttribute("aria-label"), line2.querySelector(".s-state")!.getAttribute("role")]).toEqual(["busy", T("sessions.working"), "img"]);
    expect(r2.querySelector(".s-time")!.textContent).toBe(W.lib.relTime(B.updatedAt, Date.now()));
    expect([r1.lastElementChild!.className, r1.lastElementChild!.getAttribute("aria-label"), r1.lastElementChild!.getAttribute("aria-haspopup")]).toEqual(["s-more", T("menu.rowLabel", { title: "First one" }), "menu"]);
    // a click opens the session; the ⋯ opens the session menu at it (web/core/menus.ts open)
    fireEvent.click(r2.querySelector("a")!);
    expect(rec.opened).toEqual([["2", W.lib.sessionTitle("")]]);
    fireEvent.click(r1.querySelector(".s-more")!);
    expect(rec.menus).toEqual([["1", r1.querySelector(".s-more"), undefined]]);
  });

  test("the search filters as typed (Enter opens the first match, Esc clears it); Archived; the empty lines", async () => {
    await set({ sessions: [A, B], loaded: true });
    search.value = "first";
    await act(() => { search.dispatchEvent(new Event("input")); });
    expect(kids()).toEqual([`group:${W.lib.dayGroup(A.updatedAt, now)}`, "row:1"]);
    await act(() => { fireEvent.keyDown(search, { key: "Enter" }); });
    expect(rec.opened.map((x) => x[0])).toEqual(["1"]);
    search.value = "nothing like it";
    await act(() => { search.dispatchEvent(new Event("input")); });
    expect([nav.textContent]).toEqual([T("sessions.noMatch")]);
    await act(() => { fireEvent.keyDown(search, { key: "Escape" }); });
    expect([search.value, rows().length, document.activeElement]).toEqual(["", 2, text]);
    await set({ view: "archived", archived: [] });
    expect(nav.textContent).toBe(T("sessions.noArchived"));
    await set({ archived: [{ ...A, archived: true }] });
    expect(kids()).toEqual([`group:${T("group.archived")}`, "row:1"]);
    // a feature's filter (hook sessionFilter: session tags) in every view
    await set({ view: "recent" });
    on.filter = true;
    try {
      await act(() => draw());
      expect(rows().map((r) => r.dataset.id)).toEqual(["2"]);
      // (restored 11.7i: J3 left the other views to List.tsx's text) while searching: what the search found, filtered; it
      // finds one the filter drops: "no session has these tags", not "no match"
      search.value = "first";
      await act(() => { search.dispatchEvent(new Event("input")); });
      expect([rows().length, nav.textContent]).toEqual([0, T("tags.noMatch")]);
      search.value = "";
      await act(() => { search.dispatchEvent(new Event("input")); });
      // Archived: filtered too
      await set({ view: "archived", archived: [{ ...A, archived: true }, { ...B, archived: true }] });
      expect(kids()).toEqual([`group:${T("group.archived")}`, "row:2"]);
      // Projects: only the groups with a session it keeps (p2's none: no header); it keeps none at all: "no session has these tags"
      await set({ view: "projects", sessions: [A, { ...B, projectId: "p1" }, { id: "3", title: "x", updatedAt: now - 500, projectId: "p2" }], projects: [{ id: "p1", name: "app", path: "/w/app", available: true }, { id: "p2", name: "other", path: "/w/other", available: true }] });
      expect([[...nav.querySelectorAll<HTMLElement>(".proj-head")].map((h) => h.dataset.project), rows().map((r) => r.dataset.id)]).toEqual([["p1"], ["2"]]);
      await set({ sessions: [A] });
      expect([nav.querySelectorAll(".proj-head").length, nav.textContent]).toEqual([0, T("tags.noMatch")]);
    } finally { on.filter = false; }
  });

  test("drawn again: the rows keep their nodes (the focus, an open menu's ⋯); only a row whose session changed is drawn again", async () => {
    await set({ sessions: [A, { ...B }, { id: "3", title: "Third", updatedAt: now - 2000 }], loaded: true });
    const link = row("3").querySelector("a")! as HTMLElement, more = row("1").querySelector(".s-more");
    link.focus();
    const before = S.rowDraws.n;
    await act(() => draw());
    expect([S.rowDraws.n - before, document.activeElement === link, row("1").querySelector(".s-more") === more]).toEqual([0, true, true]);
    // an event patches a row in place (lib applyActivity), then touch: that row alone
    const r = L().getState().sessions[2] as any;
    await act(() => { r.busy = true; pageList().touch(); });
    expect([S.rowDraws.n - before, row("3").dataset.state, document.activeElement === link]).toEqual([1, "busy", true]);
    // the open session moves: its old row and its new one
    await act(() => { Sn().setState({ sid: "3" }); });
    expect([S.rowDraws.n - before, row("3").className]).toEqual([2, "s-row active"]);
  });
  test("(12.1g, W4) 200 rows with 20 team leads and forks: a drawing reads the known rows a few times over, not once per lead or fork; each lead counts its own members, a fork names its source", async () => {
    act(() => setMembersShown(true));
    const ss: any[] = [];
    for (let l = 0; l < 20; l++) {
      const lead = `L${l}`;
      ss.push({ id: lead, title: `lead ${l}`, linkedBusy: true, updatedAt: now - l * 100, projectId: "p1" });
      for (let m = 0; m < 9; m++) ss.push({ id: `${lead}m${m}`, title: `m ${l}.${m}`, busy: m < l % 4, updatedAt: now - l * 100 - m - 1, projectId: "p1", link: { kind: "team", sessionId: lead, name: `n${m}` }, ...(m === 0 ? { forkedFrom: { sessionId: "L0" } } : {}) });
    }
    const orig = LIST.knownSessions;
    let reads = 0;
    (LIST as any).knownSessions = () => new Proxy(orig(), { get: (a, k, r) => { if (typeof k === "string" && /^\d+$/.test(k)) reads++; return Reflect.get(a, k, r); } });
    try {
      const t0 = performance.now();
      await set({ sessions: ss, loaded: true, view: "recent" });
      const ms = performance.now() - t0, first = reads, again: number[] = [];
      for (let i = 0; i < 9; i++) { const t1 = performance.now(); await act(() => { pageList().touch(); }); again.push(performance.now() - t1); }
      again.sort((a, b) => a - b);
      console.log(`(W4) 200 rows, 20 leads: first drawn in ${ms.toFixed(1)} ms, again (median of 9) ${again[4]!.toFixed(2)} ms; ${first} known-row reads`);
      reads = first;
      expect(rows().length).toBe(200);
      expect(reads).toBeLessThanOrEqual(ss.length * 4);
    } finally { (LIST as any).knownSessions = orig; }
    // the counts and the fork's title as the full scans gave them
    const s2 = (id: string) => [...row(id).querySelector("a.session > .s2")!.childNodes].filter((n) => !(n as Element).classList?.contains("st-team-pad")).map((n) => n.textContent).join("");
    expect([s2("L3"), s2("L4"), s2("L19")]).toEqual([T("sessions.line.team", { working: 3, count: 9 }), T("sb.atWork"), T("sessions.line.team", { working: 3, count: 9 })]);
    expect(row("L5m0").querySelector("a")!.getAttribute("title")!).toContain(` · ${T("fork.rowTitle", { title: "lead 0" })} · #L5m0`);
  });
});

describe("a row's two lines (Stage 10.0a, D468: mock d1, sheet s4 SessionRow)", () => {
  const READ = async (rel: string) => await Bun.file(new URL(`../${rel}`, import.meta.url)).text();
  test("the second line says the state in a word", async () => {
    await set({ loaded: true, since: 0, sessions: [
      { id: "1", title: "asks", asking: true, busy: true, updatedAt: now - 1, projectId: "p1" },
      { id: "2", title: "broke", failed: "context over", updatedAt: now - 2, projectId: "p1" },
      { id: "3", title: "waits", busy: true, limited: true, updatedAt: now - 3 },
      { id: "4", title: "works", busy: true, updatedAt: now - 4 },
      { id: "5", title: "lead", linkedBusy: true, updatedAt: now - 5 },
      { id: "6", title: "m", updatedAt: now - 6, link: { kind: "team", sessionId: "5", name: "m" } },
      { id: "7", title: "waits on kids", linkedBusy: true, updatedAt: now - 7 },
      { id: "8", title: "done", endedAt: 50, updatedAt: now - 8 },
      { id: "9", title: "quiet", updatedAt: now - 9, stalled: 0 },
      // (Stage 10.6l) a lead whose members are idle and whose subagent works; one with one of two members at work
      { id: "10", title: "idle team", linkedBusy: true, updatedAt: now - 10 },
      { id: "11", title: "a", updatedAt: now - 11, link: { kind: "team", sessionId: "10", name: "a" } },
      { id: "12", title: "b", updatedAt: now - 12, link: { kind: "team", sessionId: "10", name: "b" } },
      { id: "13", title: "half team", linkedBusy: true, updatedAt: now - 13 },
      { id: "14", title: "c", busy: true, updatedAt: now - 14, link: { kind: "team", sessionId: "13", name: "c" } },
      { id: "15", title: "d", updatedAt: now - 15, link: { kind: "team", sessionId: "13", name: "d" } },
    ] });
    const s2 = (id: string) => { const l = row(id).querySelector("a.session > .s2"); return l ? [l.querySelector("em")?.className ?? "", l.querySelector("em")?.textContent ?? "", [...l.childNodes].filter((n) => !(n as Element).classList?.contains("st-team-pad")).map((n) => n.textContent).join("")] : null; }; // (Stage 11.3d: a lead's squares' place is not its words)
    expect(s2("1")).toEqual(["st-attn", T("sessions.line.ask"), `${T("sessions.line.ask")} ${T("ask.row")}`]);
    expect(s2("2")).toEqual(["st-fail", T("sessions.line.failed"), `${T("sessions.line.failed")} context over`]);
    expect(s2("3")).toEqual(["st-q", T("sessions.line.limit"), `${T("sessions.line.limit")} ${T("limits.row")}`]);
    expect(s2("4")).toEqual(["", "", T("sessions.working")]);
    // (Stage 10.6l) the members at work, of the listed ones; none at work: its subagents are (the subagents board's "Subagents at work", not "a team at work")
    expect(s2("5")).toEqual(["", "", T("sb.atWork")]);
    expect(s2("10")).toEqual(["", "", T("sb.atWork")]);
    expect(s2("13")).toEqual(["", "", T("sessions.line.team", { working: 1, count: 2 })]);
    expect(T("sessions.line.team", { working: 1, count: 2 })).toBe("1 of 2 teammates working");
    expect(s2("7")).toEqual(["", "", T("sessions.linked")]);
    // (Stage 11.7g, D585) the mark (lib rowMark) for a screen reader: linked, working, unread
    expect(["7", "4", "8"].map((id) => [row(id).dataset.state, row(id).querySelector(".s-state")!.getAttribute("aria-label")])).toEqual([["linked", T("sessions.linked")], ["busy", T("sessions.working")], ["unread", T("sessions.unread")]]);
    expect([row("6"), s2("8"), s2("9")]).toEqual([null, null, null]); // (nothing to say: one line; Stage 11.3d: a member is not listed)
    // the first line: the project's dot named for a screen reader, the title, an unread dot after it, the time at its end
    const dot = row("1").querySelector(".s-line > .proj-sq")!;
    expect([dot.getAttribute("role"), dot.getAttribute("aria-label"), dot.getAttribute("title"), dot.getAttribute("aria-hidden")]).toEqual(["img", "app", "app", null]);
    expect(lineKids(row("8")).filter((c) => c !== "s-state unread")).toEqual(["s-title", "unread", "s-time"]);
    expect([row("8").querySelector(".unread")!.getAttribute("aria-hidden"), row("8").querySelector(".s-state")!.getAttribute("aria-label")]).toEqual(["true", T("sessions.unread")]);
    expect(row("1").querySelector(".s-line > .s-time")!.textContent).toBe(W.lib.relTime(now - 1, Date.now()));
    expect(row("4").querySelector(".unread")).toBe(null);
    // the look: the chosen row a face and a hairline; the state words' colors are the parts' (.st-*); no .badge-dot left
    const css = await READ("web/features/sidebar/sidebar.css");
    expect(css).toMatch(/\.session\.active\{[^}]*background:var\(--active\);[^}]*box-shadow:inset 0 0 0 1px var\(--border\)/);
    expect(css).toMatch(/\.s2\{/);
    // (Stage 10.6l) the title first: a line too narrow (a tree's lead or member, 1440 px) drops its time, a member under
    // its lead its team icon (the tree line says it) — one rule for every row
    expect([/\.s-line\{[^}]*container-type:inline-size;/.test(css), /@container \(max-width: 160px\)\{ \.s-time\{ display:none; \} \}/.test(css), css.includes(".s-row[data-depth] .s-team{ display:none; }")]).toEqual([true, true, true]);
    for (const f of ["web/core/page/me.ts", "web/styles/parts.css"]) expect([f, (await READ(f)).includes("badge-dot")]).toEqual([f, false]);
    // (Stage 11.7g, D585; was tests/activity.test.ts) the state's word kept for a screen reader only; the unread dot's own rule in the line
    expect([cssValues(null, "#sessions .s-state", "position"), cssValues(null, "#sessions .s-state", "width"), cssSelectors().includes(".s-line > .unread")]).toEqual([["absolute"], ["1px"], true]);
  });

  test("(10.0e) a working row says since when, what it does and its changed lines; a finished unread one its lines", async () => {
    const start = Date.now() - 42_000;
    await set({ loaded: true, since: 0, sessions: [
      { id: "1", title: "lints", busy: true, startedAt: start, progress: { done: 1, total: 3, now: "Run the linter" }, diff: [74, 25], updatedAt: now - 1 },
      { id: "2", title: "works", busy: true, startedAt: start, updatedAt: now - 2 },
      { id: "3", title: "done", endedAt: 50, diff: [42, 7], updatedAt: now - 3 },
      { id: "4", title: "none", endedAt: 50, diff: [0, 0], updatedAt: now - 4 },
      { id: "5", title: "quiet", diff: [3, 1], updatedAt: now - 5 },
    ] });
    const s2 = (id: string) => row(id).querySelector("a.session > .s2")?.textContent ?? null;
    expect(s2("1")).toMatch(/^0:4[2-4] · Run the linter · \+74 −25$/);
    expect(s2("2")).toMatch(new RegExp(`^0:4[2-4] · ${T("sessions.working")}$`));
    expect(s2("3")).toBe("+42 −7");
    expect([s2("4"), s2("5")]).toEqual([null, null]); // (no lines: the unread dot alone; a quiet row: one line)
    expect([row("1").querySelector(".s-diff .a")!.textContent, row("1").querySelector(".s-diff .d")!.textContent]).toEqual(["+74", "−25"]);
    const css = await READ("web/features/sidebar/sidebar.css");
    expect(css).toMatch(/\.s2\{[^}]*tabular-nums/);
    expect(css).toMatch(/\.s-diff \.a\{ color:var\(--success\); \}/);
  });
});

describe("the sessionRow slot", () => {
  test("vanilla handlers (s, part) and React parts in one order, inside the row's line before the status mark; made again when the row's session changed", async () => {
    on.parts = true;
    got.length = 0;
    try {
      await set({ sessions: [{ id: "5", title: "T", failed: "boom", n: 1 }], loaded: true });
      const line = row("5").querySelector(".s-line")!;
      expect([...line.querySelectorAll(".x12, [class^='x32'], .s-state")].map((n) => n.getAttribute("class"))).toEqual(["x12", "x32-1", "s-state"]);
      expect(got).toEqual([["12", "5"], ["32", "5"]]);
      await act(() => draw());
      expect(got.length).toBe(2); // (nothing changed: not again)
      await act(() => { (L().getState().sessions[0] as any).n = 2; pageList().touch(); });
      expect([got.length, line.querySelector("[class^='x32']")!.className, line.querySelectorAll(".x12").length]).toEqual([4, "x32-2", 1]);
    } finally { on.parts = false; }
  });
});

describe("the Projects view and the tree", () => {
  const P2 = { id: "p2", name: "down", path: "/w/down", available: false, reason: "missing" };
  const LEAD = { id: "10", title: "Lead team", updatedAt: now - 100, projectId: "p1" };
  const M1 = { id: "11", title: "m1", updatedAt: now - 50, projectId: "p1", link: { kind: "team", sessionId: "10", name: "m1" } };
  const M2 = { id: "12", title: "m2", updatedAt: now - 60, projectId: "p1", link: { kind: "team", sessionId: "10", name: "m2" } };
  test("a header per project (the fold first, the folder in its color, name, +, ⋯ for a known project, the path); folding stores it; + and ⋯", async () => {
    await set({ sessions: [LEAD], loaded: true, more: false, view: "projects", projects: [{ id: "p1", name: "app", path: "/w/app", display: "~/app", color: "blue", available: true }, P2] });
    expect(nav.dataset.grouped).toBe("1");
    const h = nav.querySelector<HTMLElement>('.proj-head[data-project="p1"]')!;
    expect([...h.children].map((c) => c.getAttribute("class"))).toEqual(["proj-btn proj-fold", "proj-label", "proj-btn proj-plus", "proj-btn proj-more", "proj-path path-tail"]);
    expect([h.querySelector(".proj-folder")!.getAttribute("data-color"), h.querySelector(".proj-path bdi")!.textContent, h.querySelector(".proj-path bdi")!.getAttribute("dir")]).toEqual(["blue", "~/app", "ltr"]);
    const down = nav.querySelector<HTMLElement>('.proj-head[data-project="p2"]')!;
    expect([down.className, down.querySelector(".proj-plus")!.getAttribute("aria-disabled"), down.textContent!.includes("down")]).toEqual(["proj-head unavailable", "true", true]);
    expect(nav.querySelector('.proj-empty')!.textContent).toBe(T("project.noSessions"));
    fireEvent.click(h.querySelector(".proj-plus")!);
    fireEvent.click(down.querySelector(".proj-plus")!);
    fireEvent.click(h.querySelector(".proj-more")!);
    expect([rec.news, rec.heads.map((x) => x[0])]).toEqual([["p1"], ["p1"]]);
    // (restored 11.7i: ui-projects' and J2a's text checks) ⋯ says it opens a menu; "+" busy while page.newBusy(pid) — one
    // new session at a time per project (Stage 6.8g; the stand-in's newBusy is true for "busy")
    expect([h.querySelector(".proj-more")!.getAttribute("aria-haspopup"), h.querySelector(".proj-plus")!.getAttribute("aria-busy")]).toEqual(["menu", null]);
    await set({ projects: [{ id: "p1", name: "app", path: "/w/app", available: true }, { id: "busy", name: "busy", path: "/w/busy", available: true }, P2] });
    expect(["p1", "busy"].map((pid) => nav.querySelector(`.proj-head[data-project="${pid}"] .proj-plus`)!.getAttribute("aria-busy"))).toEqual([null, "true"]);
    await set({ projects: [{ id: "p1", name: "app", path: "/w/app", display: "~/app", color: "blue", available: true }, P2] });
    const fold = h.querySelector(".proj-fold") as HTMLElement;
    await act(() => { fireEvent.click(fold); });
    expect([fold.getAttribute("aria-expanded"), rows().length, JSON.parse(mem.get("piayn.closedProjects")!), nav.querySelector('.proj-head[data-project="p1"] .proj-fold') === fold]).toEqual(["false", 0, ["p1"], true]);
    // a full active list: an expanded group asks its project's own list
    await act(async () => { fireEvent.click(fold); L().setState({ more: true }); for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });
    expect(asked).toContain("/api/sessions?project=p1");
  });

  test("a lead's fold button first in its row, its members under it (data-depth, tree lines); folded: the count; stored; a member opened unfolds its lead", async () => {
    act(() => setMembersShown(true)); // (Stage 11.3d: "Show members in the list" on — the tree as before)
    await set({ sessions: [M1, M2, LEAD], loaded: true, view: "recent" });
    expect(rows().map((r) => [r.dataset.id, r.dataset.depth ?? ""])).toEqual([["10", ""], ["11", "1"], ["12", "1"]]);
    const lead = row("10"), b = lead.firstElementChild as HTMLElement;
    expect([b.className, b.getAttribute("aria-expanded"), b.getAttribute("aria-label")]).toEqual(["st-toggle", "true", T("tree.collapse", { title: "Lead team", count: 2 })]);
    await act(() => { fireEvent.click(b); });
    expect([rows().length, lead.querySelector(".st-count")!.textContent, b.getAttribute("aria-expanded"), localStorage.getItem("piayn.tree.collapsed")]).toEqual([1, "2", "false", '["10"]']);
    // searching: nothing folded, the button disabled
    search.value = "m"; // (all three: "Lead team", m1, m2)
    await act(() => draw());
    expect([rows().length, (row("10").firstElementChild as HTMLButtonElement).disabled]).toEqual([3, true]);
    search.value = "";
    await act(() => draw());
    // a member opened (sessionOpen 66): its lead unfolds at the drawing that lists it
    await act(async () => { Sn().setState({ sid: "12" }); App.emit("sessionOpen", "12"); for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });
    expect([rows().length, row("12").className, localStorage.getItem("piayn.tree.collapsed")]).toEqual([3, "s-row active", null]);
    // grouped: the rows' tree lines
    await set({ view: "projects", more: false });
    expect(rows().map((r) => r.dataset.tree)).toEqual(["l", "_t", "_l"]);
  });
});

describe("(Stage 11.3d, D570) the list without its team members: a lead's team squares, its popover and sheet", () => {
  const LEAD = { id: "10", title: "Lead team", updatedAt: now - 100, projectId: "p1" };
  const lk = (name: string) => ({ kind: "team", sessionId: "10", name });
  const F = { id: "11", title: "team fix", failed: "tool crashed", updatedAt: now - 50, projectId: "p1", link: lk("drawer") };
  const Wk = { id: "12", title: "team search", busy: true, startedAt: now - 84_000, updatedAt: now - 60, projectId: "p1", link: lk("search") };
  const D1 = { id: "13", title: "team share", updatedAt: now - 70, projectId: "p1", link: lk("share") };
  const team = () => row("10").querySelector<HTMLButtonElement>(":scope > .st-team")!;
  const groups = (n: Element) => [...n.querySelectorAll(".st-g")].map((x) => [(x.querySelector(".st-sq") as HTMLElement).dataset.state, x.textContent]);
  const layers = document.createElement("div");
  document.body.append(layers);
  const pop = () => document.getElementById("team-pop")!;
  beforeEach(async () => { await W.partsIn("layers", layers); await act(async () => { await T2.teamChunk(); }); act(() => T2.closeTeam()); });

  test("members left out (searching: nested as before); the lead's row: no fold, its squares (failed, working, done; none for 0; an unread dot) as a button over their place in its line, the member's failure on its line; Show members in the list brings the tree back (stored)", async () => {
    await set({ sessions: [F, Wk, D1, LEAD], loaded: true, view: "recent", since: null });
    expect(rows().map((r) => r.dataset.id)).toEqual(["10"]);
    const r = row("10");
    expect([[...r.children].map((c) => c.getAttribute("class")), r.dataset.team, r.querySelector(".st-count")]).toEqual([["session", "st-team", "s-more"], "", null]);
    expect(groups(team())).toEqual([["failed", "1"], ["working", "1"], ["done", "1"]]);
    const pad = r.querySelector(".s2 > .st-team-pad")!;
    expect([pad.getAttribute("aria-hidden"), pad.innerHTML === team().innerHTML, [...r.querySelector(".s2")!.children].at(-1)!.textContent, r.querySelector(".s2 em")!.className]).toEqual(["true", true, `${T("sessions.line.failed")} drawer`, "st-fail"]);
    expect([team().getAttribute("aria-label"), team().getAttribute("aria-haspopup"), team().getAttribute("aria-expanded")]).toEqual([
      `${T("tree.team", { title: "Lead team", count: 3 })}, ${T("sa.status.failed")} 1, ${T("sa.status.working")} 1, ${T("sb.state.done")} 1`, "dialog", "false"]);
    // none failed: no red square, no word; one answer unread: a dot (and its word in the label)
    await set({ sessions: [Wk, { ...D1, endedAt: now - 70 }, LEAD], since: 0 });
    expect([groups(team()), !!team().querySelector(".unread"), team().getAttribute("aria-label")!.endsWith(`, ${T("sessions.unread")}`), row("10").querySelector(".s2 em")]).toEqual([[["working", "1"], ["done", "1"]], true, true, null]);
    // searching: the members nested under their lead, as before; one alone (its lead not found) at top level
    search.value = "team";
    await act(() => draw());
    expect(rows().map((x) => [x.dataset.id, x.dataset.depth ?? ""])).toEqual([["10", ""], ["12", "1"], ["13", "1"]]);
    search.value = "search";
    await act(() => draw());
    expect(rows().map((x) => [x.dataset.id, x.dataset.depth ?? ""])).toEqual([["12", ""]]);
    search.value = "";
    await act(() => draw());
    // Show members in the list: the tree (D125, D128) as it was, remembered in this browser; off again
    await act(() => setMembersShown(true));
    expect([rows().map((x) => [x.dataset.id, x.dataset.depth ?? ""]), !!row("10").querySelector(":scope > .st-toggle"), !!team(), localStorage.getItem("piayn.tree.members")]).toEqual([[["10", ""], ["12", "1"], ["13", "1"]], true, true, "1"]);
    await act(() => setMembersShown(false));
    expect([rows().length, localStorage.getItem("piayn.tree.members")]).toEqual([1, null]);
  });

  test("the open session a member left out: its lead's row says it holds it; the Projects view and Archived leave members out too", async () => {
    await set({ sessions: [F, Wk, D1, LEAD], loaded: true, view: "recent" });
    await act(async () => { Sn().setState({ sid: "12" }); App.emit("sessionOpen", "12"); draw(); for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });
    expect([row("10").dataset.childOpen, row("10").classList.contains("active"), localStorage.getItem("piayn.tree.collapsed")]).toEqual(["search", false, null]);
    await set({ view: "projects", more: false });
    expect(rows().map((x) => [x.dataset.id, x.dataset.tree, x.dataset.childOpen])).toEqual([["10", "l", "search"]]);
    await set({ view: "archived", archived: [{ ...LEAD, archived: true }, { ...D1, archived: true }] });
    expect(rows().map((x) => x.dataset.id)).toEqual(["10"]);
  });

  test("wide: the squares open the team's popover beside the list — the lead, its members by state (heads with counts), each row's name, task and time; ↑ ↓ among the rows; a row opens its member; Esc, a click outside, the squares again close it", async () => {
    await set({ sessions: [F, Wk, D1, LEAD], loaded: true, view: "recent" });
    await act(() => setClock(() => now));
    try {
      await act(() => { fireEvent.click(team()); });
      expect([pop().hidden, team().getAttribute("aria-expanded"), rec.closed.at(-1)]).toEqual([false, "true", "open:overlay"]);
      expect([pop().querySelector("#team-title")!.textContent, pop().querySelector(".tp-count")!.textContent]).toEqual(["Lead team", T("tree.teamCount", { count: 3 })]);
      expect([...pop().querySelectorAll(".tp-group")].map((x) => x.getAttribute("aria-label"))).toEqual([`${T("sa.status.failed")} 1`, `${T("sa.status.working")} 1`, `${T("sb.state.done")} 1`]);
      const prow = [...pop().querySelectorAll<HTMLElement>(".tp-row")];
      expect(prow.map((x) => [x.dataset.id, x.querySelector(".tp-name")!.textContent, x.querySelector(".tp-task")!.textContent, x.querySelector(".tp-time")!.textContent])).toEqual([
        ["11", "drawer", "tool crashed", W.lib.relTime(now - 50, now)], ["12", "search", "team search", "1:24"], ["13", "share", "team share", W.lib.relTime(now - 70, now)]]);
      expect(document.activeElement === prow[0]).toBe(true);
      await act(() => { fireEvent.keyDown(prow[0]!, { key: "ArrowDown" }); });
      expect(document.activeElement === prow[1]).toBe(true);
      await act(() => { fireEvent.keyDown(prow[1]!, { key: "ArrowUp" }); fireEvent.keyDown(prow[0]!, { key: "ArrowUp" }); });
      expect(document.activeElement === prow[2]).toBe(true);
      await act(() => { fireEvent.keyDown(prow[2]!, { key: "Escape" }); });
      expect([pop().hidden, document.activeElement === team(), team().getAttribute("aria-expanded")]).toEqual([true, true, "false"]);
      // a click outside; the squares again (a toggle)
      await act(() => { fireEvent.click(team()); });
      await act(() => { fireEvent.pointerDown(document.body); });
      expect(pop().hidden).toBe(true);
      await act(() => { fireEvent.click(team()); });
      await act(() => { fireEvent.click(team()); });
      expect(pop().hidden).toBe(true);
      // a page's occasion (its overlay line) closes it too
      await act(() => { fireEvent.click(team()); });
      await act(() => overlayClose["team-pop"]!());
      expect(pop().hidden).toBe(true);
      // a row opens its member as a list row does
      await act(() => { fireEvent.click(team()); });
      await act(() => { fireEvent.click(pop().querySelector('.tp-row[data-id="12"]')!); });
      expect([rec.opened.at(-1), pop().hidden]).toEqual([["12", "team search"], true]);
      // Show members in the list; Open the Agents group (the lead opened)
      await act(() => { fireEvent.click(team()); });
      await act(() => { fireEvent.click(pop().querySelector(".tp-foot input")!); });
      expect([localStorage.getItem("piayn.tree.members"), rows().length]).toEqual(["1", 4]);
      await act(() => { fireEvent.click(pop().querySelector(".tp-agents")!); });
      expect([rec.opened.at(-1), pop().hidden]).toEqual([["10", "Lead team"], true]);
    } finally { await act(() => setClock(null)); }
  });

  test("(11.3e) members whose lead was deleted (link `ended`): nested nowhere, counted by no lead; the quiet ones one line at the list's end whose Clean up opens the cleanup on them; one that failed stays in its zone; a search finds them all", async () => {
    const ended = (id: string, title: string, lead: string, more = {}) => ({ id, title, updatedAt: now - Number(id), projectId: "p1", link: { kind: "team", sessionId: lead, name: `n${id}`, ended: true }, ...more });
    const E1 = ended("31", "left one", "10"), E2 = ended("32", "left two", "99"), E3 = ended("33", "left broke", "99", { failed: "x" });
    await set({ sessions: [E1, E2, E3, LEAD, D1], loaded: true, view: "recent", since: null });
    expect([kids().filter((k) => !k.startsWith("group:")), groups(team())]).toEqual([["prio:needs", "row:33", "row:10", "s-orphans"], [["done", "1"]]]);
    const line = nav.querySelector(".s-orphans")!;
    expect(line.querySelector(".s-orphans-t")!.textContent).toBe(T("tree.orphans", { count: 2 }));
    const { cleanup, closeCleanup } = await import("../web/features/cleanup/store.ts");
    await act(() => { fireEvent.click(line.querySelector(".s-orphans-b")!); });
    expect([cleanup.getState().open, cleanup.getState().kind]).toEqual([true, "orphans"]);
    act(() => closeCleanup());
    // the Projects view: the line at its end too; a search: every one a row of its own
    await set({ view: "projects", more: false });
    expect(kids().slice(-3)).toEqual(["row:33", "row:10", "s-orphans"]);
    await set({ view: "recent" });
    search.value = "left";
    await act(() => draw());
    expect([rows().map((x) => [x.dataset.id, x.dataset.depth ?? ""]), nav.querySelector(".s-orphans")]).toEqual([[["31", ""], ["32", ""], ["33", ""]], null]);
    search.value = "";
    await act(() => draw());
  });

  test("a phone (below 900 px): the squares open a bottom sheet with the same inside; Esc and its backdrop close it", async () => {
    await set({ sessions: [F, Wk, D1, LEAD], loaded: true, view: "recent" });
    const mm = window.matchMedia;
    (window as any).matchMedia = (q: string) => ({ ...mm.call(window, q), matches: q.includes("max-width: 899px") });
    try {
      await act(() => { fireEvent.click(team()); });
      const sh = document.getElementById("team-sheet")!;
      expect([sh.hidden, pop().hidden, [...sh.querySelectorAll<HTMLElement>(".tp-row")].map((x) => x.dataset.id), sh.querySelector(".cf-panel")!.getAttribute("aria-labelledby")]).toEqual([false, true, ["11", "12", "13"], "team-title"]);
      await act(() => { fireEvent.keyDown(sh.querySelector(".tp-row")!, { key: "Escape" }); });
      expect(sh.hidden).toBe(true);
      await act(() => { fireEvent.click(team()); });
      await act(() => { fireEvent.click(sh.querySelector(".cf-backdrop")!); });
      expect(sh.hidden).toBe(true);
    } finally { (window as any).matchMedia = mm; }
  });
});

describe("a row's rename box, its right-click and long press, the menu's entries", () => {
  const A = { id: "1", title: "Old", updatedAt: now, endedAt: now - 5 };
  test("rename: the box in place of the link, its text selected; Enter saves a changed title, Esc does not; the focus back on the link", async () => {
    await set({ sessions: [A], loaded: true });
    const { port } = await import("../web/core/ports.ts");
    const provided = { renameRow: port("renameRow") } as any;
    await act(() => { provided.renameRow("1"); });
    const box = row("1").querySelector("input.s-rename") as HTMLInputElement;
    expect([box.value, box.maxLength, document.activeElement === box, row("1").querySelector("a.session")]).toEqual(["Old", 80, true, null]);
    box.value = "  New   name ";
    await act(async () => { fireEvent.keyDown(box, { key: "Enter" }); });
    await flush();
    expect([rec.renamed, L().getState().renaming, document.activeElement === row("1").querySelector("a.session")]).toEqual([[["1", "New name"]], null, true]);
    await act(() => { provided.renameRow("1"); });
    const again = row("1").querySelector("input.s-rename") as HTMLInputElement;
    again.value = "Other";
    await act(async () => { fireEvent.keyDown(again, { key: "Escape" }); });
    await flush();
    expect([rec.renamed.length, row("1").querySelector("input")]).toEqual([1, null]);
  });

  test("right-click (Shift keeps the browser's), the context-menu key, a finger held 500 ms (its tap opens nothing): the session menu at the point, its ⋯ the opener", async () => {
    await set({ sessions: [A], loaded: true });
    const r = row("1"), more = r.querySelector(".s-more");
    fireEvent.contextMenu(r.querySelector(".s-title")!, { clientX: 40.4, clientY: 12.6 });
    fireEvent.contextMenu(r.querySelector(".s-title")!, { clientX: 1, clientY: 1, shiftKey: true });
    expect(rec.menus).toEqual([["1", more, { x: 40, y: 13 }]]);
    fireEvent.keyDown(r.querySelector("a")!, { key: "F10", shiftKey: true });
    expect(rec.menus.length).toBe(2);
    const real = g.setTimeout;
    let held: (() => void) | null = null;
    g.setTimeout = (f: () => void, ms: number) => (ms === 500 ? ((held = f), 1) : real(f, ms));
    try { fireEvent.pointerDown(r, { pointerType: "touch", isPrimary: true, clientX: 5, clientY: 6 }); } finally { g.setTimeout = real; }
    held!();
    expect(rec.menus.at(-1)).toEqual(["1", more, { x: 5, y: 6 }]);
    fireEvent.click(r.querySelector("a")!);
    expect(rec.opened).toEqual([]); // (the tap that ended the press)
    fireEvent.click(r.querySelector("a")!);
    expect(rec.opened.length).toBe(1);
  });

  test("Mark unread / read (none on a card's ⋯), Copy link, Copy folder path (asked when the menu opens); a session opened loses its hand mark", async () => {
    await set({ sessions: [A], loaded: true });
    answers["/api/sessions/1/folder"] = { path: "/w/app/wt" };
    const menu = collect("sessionMenu", A) as any[];
    expect(menu.map((e) => [e.act, e.hidden])).toEqual([["unread", false], ["copy-link", false], ["copy-path", false]]);
    expect((collect("sessionMenu", { ...A, rowless: true }) as any[])[0].hidden).toBe(true);
    expect(menu[0].text).toBe(T("menu.markUnread"));
    await act(() => menu[0].run(A));
    expect([L().getState().marked.has("1"), row("1").dataset.state]).toEqual([true, "unread"]);
    expect((collect("sessionMenu", A) as any[])[0].text).toBe(T("menu.markRead"));
    await act(async () => { App.emit("sessionOpen", "1"); });
    expect(L().getState().marked.has("1")).toBe(false);
    await menu[1].run(A);
    await menu[2].run(A);
    expect([rec.copied, asked.filter((p) => p.endsWith("/folder")).length]).toEqual([[`${location.origin}${location.pathname}#1`, "/w/app/wt"], 3]); // (once per opening: three collected)
  });
});

describe("the view radio and Recent's state zones (Stage 10.0a, D468, Q9)", () => {
  test("the view radio: Recent, Projects, Archived; a click or the arrows pick (stored, not Archived); Archived asks the lists; Recent's count", async () => {
    await set({ sessions: [{ id: "1", title: "a", failed: "x" }, { id: "2", title: "b", asking: true, busy: true }], loaded: true });
    const btn = (v: string) => views.querySelector<HTMLElement>(`[data-side="${v}"]`)!;
    expect([...views.querySelectorAll("[data-side]")].map((b) => (b as HTMLElement).dataset.side)).toEqual(["recent", "projects", "archived"]);
    expect([btn("recent").querySelector("#prio-count")!.textContent, btn("recent").getAttribute("aria-label")]).toEqual(["2", T("priority.tabCount", { count: 2 })]);
    await act(() => { fireEvent.click(btn("projects")); });
    expect([L().getState().view, localStorage.getItem("piayn.sideView"), btn("projects").getAttribute("aria-checked"), btn("projects").tabIndex, btn("recent").tabIndex]).toEqual(["projects", "projects", "true", 0, -1]);
    btn("projects").focus();
    await act(async () => { fireEvent.keyDown(btn("projects"), { key: "ArrowRight" }); });
    expect([L().getState().view, localStorage.getItem("piayn.sideView"), rec.refreshed, document.activeElement === btn("archived")]).toEqual(["archived", "projects", 1, true]);
    await act(async () => { fireEvent.keyDown(btn("archived"), { key: "ArrowRight" }); });
    expect([L().getState().view, btn("recent").querySelector("#prio-count")!.hidden]).toEqual(["recent", false]);
    await set({ sessions: [{ id: "1", title: "a" }] });
    expect([btn("recent").querySelector("#prio-count")!.hidden, btn("recent").getAttribute("aria-label")]).toEqual([true, null]);
  });

  test("Recent holds the state zones (Needs you, Working, Ready to read, with counts) over the day groups; a lead's block goes whole; an asking row says its question (GET /ask), no Answer button (Stage 10.1c); Mark all read", async () => {
    answers["/api/sessions/2/ask"] = { asks: [{ id: "a1", questions: [{ header: "H", question: "Which?", options: [{ label: "A" }, { label: "B" }] }] }] };
    await set({ view: "recent", loaded: true, since: 0, sessions: [
      { id: "1", title: "quiet", updatedAt: now - 10 }, { id: "2", title: "asks", asking: true, busy: true, updatedAt: now - 1 },
      { id: "3", title: "done", endedAt: 50, updatedAt: now - 2 }, { id: "4", title: "broke", failed: "boom", updatedAt: now - 3 },
      { id: "5", title: "works", busy: true, updatedAt: now - 4 },
      { id: "6", title: "lead", updatedAt: now - 5 }, { id: "7", title: "member broke", failed: "bad", updatedAt: now - 6, link: { kind: "team", sessionId: "6", name: "m" } },
    ] });
    const day = `group:${W.lib.dayGroup(now - 10, now)}`;
    // (Stage 11.3d, D570) the member is not listed; its failure takes its lead's block to Needs you (after the question,
    // the newer failure first: the lead's own row's time) and the lead's line says it, red, with its name
    expect(kids()).toEqual(["prio:needs", "row:2", "row:4", "row:6", "prio:working", "row:5", "prio:ready", "row:3", day, "row:1"]);
    expect(nav.querySelector(".prio-answer, .prio-sub, .prio-ask")).toBe(null);
    expect([...nav.querySelectorAll(".prio-group")].map((h) => [(h as HTMLElement).dataset.group, h.querySelector(".prio-n")!.textContent])).toEqual([["needs", "3"], ["working", "1"], ["ready", "1"]]);
    expect([row("6").querySelector(".s2 em")!.className, [...row("6").querySelector(".s2")!.children].at(-1)!.textContent, row("4").querySelector(".s2")!.textContent]).toEqual(["st-fail", `${T("sessions.line.failed")} m`, `${T("sessions.line.failed")} boom`]);
    await act(async () => { for (let i = 0; i < 50 && !row("2").querySelector(".s2")!.textContent!.endsWith("Which?"); i++) await new Promise((r) => setTimeout(r, 5)); });
    expect(row("2").querySelector(".s2")!.textContent).toBe(`${T("sessions.line.ask")} Which?`); // (the loaded question says what it asks)
    await act(() => { fireEvent.click(nav.querySelector(".prio-read")!); });
    expect([L().getState().seen["3"], kids().slice(-3)]).toEqual([50, [day, "row:1", "row:3"]]);
    // searching: day groups only; Projects: no zones
    search.value = "o";
    await act(() => { search.dispatchEvent(new Event("input")); });
    expect(nav.querySelector(".prio-group")).toBe(null);
    search.value = "";
    await act(() => { search.dispatchEvent(new Event("input")); });
    // a `sessions` event's stall watch: the row's mark comes in every view
    const sse = rec.sse.find(([e]) => e === "sessions")![3];
    await act(async () => { sse({ data: JSON.stringify({ stalled: { "1": 5 } }) }); for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); }); // (an unfolded asking row asks again)
    expect([row("1").querySelector(".s2 em")!.className, row("1").querySelector(".s2")!.textContent!.startsWith(T("sessions.line.stalled"))]).toEqual(["st-q", true]);
    // (Stage 11.7g, D585) its words are the stall watch's one text (lib priorityStalledText, as Running now's board)
    const r1 = L().getState().sessions.find((x: any) => x.id === "1");
    expect(row("1").querySelector(".s2")!.textContent).toBe(`${T("sessions.line.stalled")} ${W.lib.priorityStalledText(r1)}`);
    expect(W.lib.priorityStalledText(r1)).not.toBe("");
  });
});

describe("the seen marks, the tab's title and favicon (Stage 8.5f, marks.ts)", () => {
  const Lb = () => W.lib;
  const want = (sid: string | null) => {
    const l = L().getState(), c = Lb().activityCounts(pageList().knownSessions(), l.seen, l.since, l.marked);
    return [Lb().tabTitle(sid ? "Header" : "", c), Lb().faviconFor(c)];
  };
  test("the tab follows the list store (a run ended unseen, one at work); opening a session sees its run, not under settings", async () => {
    await act(async () => { L().setState({ sessions: [{ id: "1", title: "a", endedAt: 50 }, { id: "2", title: "b", busy: true }] as any, since: 0 }); await Promise.resolve(); });
    const [t0, f0] = want(null);
    expect([document.title, icon.getAttribute("href"), t0.startsWith("(1)")]).toEqual([t0, f0, true]);
    await act(async () => { pageStores().ui.setState({ page: "settings" }); Sn().setState({ sid: "1" }); App.emit("sessionOpen", "1"); await Promise.resolve(); });
    expect(L().getState().seen["1"]).toBeUndefined(); // (settings covers the session)
    // a hidden tab never marks seen either
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    try { await act(async () => { pageStores().ui.setState({ page: "chat" }); App.emit("sessionOpen", "1"); await Promise.resolve(); }); } finally { delete (document as any).hidden; }
    expect([document.hidden, L().getState().seen["1"]]).toEqual([false, undefined]);
    // (Stage 11.7j) nor while this tab deletes it (its run end heard before `gone`: a POST /seen would 404)
    V.deletingNow = () => "1";
    try { await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await Promise.resolve(); }); } finally { delete V.deletingNow; }
    expect([L().getState().seen["1"], asked.filter((p) => p.endsWith("/seen"))]).toEqual([undefined, []]);
    // (Stage 11.7g, D585) the tab shown again (visibilitychange, not hidden): the open session's run seen, no open needed
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await Promise.resolve(); });
    expect([L().getState().seen["1"], document.title, asked.filter((p) => p.endsWith("/seen"))]).toEqual([50, want("1")[0], ["/api/sessions/1/seen"]]);
    expect(document.title.startsWith("(1)")).toBe(false);
  });

  test("the open session's state (state 90): its row works exactly while it says so; another tab's marks are read again", async () => {
    await act(async () => { L().setState({ sessions: [{ id: "1", title: "a" }, { id: "2", title: "b" }] as any, since: 0 }); Sn().setState({ sid: "1" }); });
    await act(async () => { App.emit("state", { busy: true }); await Promise.resolve(); });
    expect([row("1").dataset.state, document.title, icon.getAttribute("href")]).toEqual(["busy", ...want("1")]);
    await act(async () => { App.emit("state", { compacting: false }); await Promise.resolve(); });
    expect(row("1").dataset.state).toBeUndefined();
    Lb().markUnread(storage, new Set(), "2", true);
    await act(async () => { dispatchEvent(Object.assign(new Event("storage"), { key: "piayn.unread.2" })); await Promise.resolve(); });
    expect([L().getState().marked.has("2"), row("2").dataset.state]).toEqual([true, "unread"]);
    expect([document.title, document.title.startsWith("(1)")]).toEqual([want("1")[0], true]); // (the tab's counts pass the hand marks)
  });
});

describe("(Stage 7.3b, D382) the drawer's search on a low screen (index.ts; was tests/unit-sessions.test.ts's source checks)", () => {
  // (happy-dom's own window: its matchMedia lists read its viewport and say "change" on its resize)
  const height = (h: number) => { (globalThis as any).happyDOM.setViewport({ height: h }); };
  test("its focus gives the list room (.side-search); a blur drops it unless the screen is low; the screen no longer low drops it unless the search has the focus; the rule hides the head, view tabs and foot", () => {
    const tall = innerHeight;
    try {
      height(800);
      search.focus();
      expect(side.classList.contains("side-search")).toBe(true);
      text.focus(); // (a blur on a tall screen)
      expect(side.classList.contains("side-search")).toBe(false);
      height(400); // (the keyboard up: low)
      search.focus();
      text.focus(); // (a tap moved the focus: the shape stays)
      expect(side.classList.contains("side-search")).toBe(true);
      height(800); // (no longer low, the focus elsewhere: it goes)
      expect(side.classList.contains("side-search")).toBe(false);
      height(400);
      search.focus();
      height(800); // (no longer low but the search still focused: it stays until the blur)
      expect(side.classList.contains("side-search")).toBe(true);
      text.focus();
      expect(side.classList.contains("side-search")).toBe(false);
    } finally { height(tall); side.classList.remove("side-search"); }
    expect(cssValues("(max-height: 480px) and (max-width: 899px)", ".sidebar.side-search :is(.side-head, #side-view, .side-foot)", "display")).toEqual(["none"]);
  });
});
