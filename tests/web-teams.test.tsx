// Teams as React (Stage 8.6j; was app.d/teams.js, Stage 3.3g, D97; 3.4w, D113; 5.0h, D266; 5.8t, D319):
// web/features/teams in happy-dom on the vanilla hub's own registry (lib hookRegistry), a stand-in page (#notice) and
// fake vanilla helpers (api, notice, knownSessions, refreshSessions; the Markdown is web/features/rich). Moved here from
// tests/ui-teams.test.ts's fake-DOM runs of app.d/teams.js: the team message card (from a link to the sender / the
// lead, to, the note badge, the time, Original pressed: the whole text as the model got it, the Markdown in this
// session, the cut note), Continue (POST the resume, the notice; its button off meanwhile) and the paused bar above the
// notice, the open session's unlisted members bringing the list again once, the sidebar's marks (a member's row with
// its lead's title or #id, a lead's with its listed members, counted again only when a list is replaced, the row
// link's tooltip) and a lead's delete lines (GET /team: who goes, who stays; the open session's state decides for it).
// Chrome: tests/e2e.d/teams.ts.
// Run: bun test tests/web-teams.test.tsx
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";

const W = await webEnv();
const { act, fireEvent, render } = W;
const g = globalThis as any;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

document.body.innerHTML = `<div id="app"><div id="notice-host"></div></div>`;
const page = { log: [] as string[], posts: [] as string[], answers: {} as Record<string, unknown>, rows: [] as any[] };
const App = W.lib.hookRegistry(["state", "deleteConfirm", "sessionRow", "sessionForget"]);
setPage({
  on: App.on, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), handlers: (n: string) => App.handlers(n),
  api: async (path: string, init?: RequestInit) => {
    if (init && init.method === "POST") page.posts.push(`${path} ${init.body}`); else page.log.push(`GET ${path}`);
    const a = page.answers[path];
    if (a instanceof Error) throw a;
    return a;
  },
  notice: (m: string | (() => string), kind?: string) => page.log.push(`notice ${kind} ${typeof m === "function" ? m() : m}`),
  knownSessions: () => page.rows,
  refreshSessions: async () => { page.log.push("refresh"); },
  fullTime: () => "full", msgTime: () => "8:05",
});
afterAll(() => { setPage(null); });

const { pageStores } = await import("../web/core/stores.ts");
await act(async () => { await import("../web/features/teams/index.ts"); });
const { KeyedRows } = await import("../web/features/transcript/rows.tsx");
const { transcriptView } = await import("../web/features/transcript/views.ts");
const { list: slotParts } = await import("../web/core/slots.ts");
const M = await import("../web/features/teams/marks.tsx");
const { port } = await import("../web/core/ports.ts");
const provided = { teamResume: port("teamResume") } as Record<string, (...a: any[]) => any>;
// (Stage 8.9f, D438) #notice-host's parts: the bar (order 10) and, as the composer's notice line, a stand-in #notice (20)
const { part } = await import("../web/core/places.tsx");
part("notice-host", () => <p id="notice" className="notice" hidden />, { order: 20 });
let bar: HTMLElement;
const LEAD_STATE = (paused: boolean) => ({ items: [], team: { role: "lead", members: [{ name: "rev", id: "5", status: "working" }, { name: "new", id: "9", status: "idle" }, { name: "gone", id: "10", status: "deleted" }], relay: { sent: 20, max: 20, paused } } });

beforeEach(async () => {
  await W.partsIn("notice-host", document.getElementById("notice-host")!); // (rtl cleans up after each)
  bar = document.getElementById("tm-bar")!;
  page.log = []; page.posts = []; page.answers = {}; page.rows = [];
  M.resetMarks();
  await act(() => { pageStores().session.setState({ sid: "4", state: null }); pageStores().list.setState({ sessions: [], archived: [], projLists: {} }); });
});

/** A team message's row as the log draws it (KeyedRows: the row view's root is the node); again(item): its next state. */
const drawn: (() => void)[] = [];
afterEach(() => { act(() => { for (const done of drawn.splice(0)) done(); }); });
async function card(item: Record<string, unknown>) {
  const col = document.createElement("div");
  document.body.append(col); // (in the page: the toggle keeps the focus)
  const draw = (it: Record<string, unknown>) => <KeyedRows container={col} rows={[{ key: "m", item: it, sig: JSON.stringify(it) }]} views={(x: any) => transcriptView(x.type)} />;
  let r!: ReturnType<typeof render>;
  act(() => { r = render(draw(item), { container: document.createElement("div") }); });
  drawn.push(() => { r.unmount(); col.remove(); });
  await W.waitFor(() => expect(col.firstElementChild).not.toBeNull()); // (Stage 12.1e: the row view is a lazy chunk, Team.tsx)
  return { n: col.firstElementChild as HTMLElement, again: (it: Record<string, unknown>) => act(() => { r.rerender(draw(it)); }) };
}

describe("the team message", () => {
  test("from (a link to the sender) -> to the lead, its time, Original, the message as Markdown in this session, the cut note", async () => {
    const item = { type: "team-message", from: "rev", fromId: "16", to: "lead", text: "**done**", lead: "Team member \"rev\" (session 16) finished its run.", clipped: true, at: 1, entryId: 4 };
    const { n, again } = await card(item);
    expect([n.tagName, n.className, n.dataset.from, n.dataset.key, n.dataset.eid, n.dataset.itype, n.querySelector("summary.tm-head > .verb")!.textContent, n.querySelector(".tm-q")!.textContent]).toEqual(["DETAILS", "tool tm-msg msg", "team", "m", "4", "team-message", tt("team.got"), "**done**"]);
    const a = n.querySelector<HTMLAnchorElement>(".tm-head .tm-who > a.tm-from")!;
    expect([a.textContent, a.getAttribute("href"), a.title, n.querySelector(".tm-to")!.textContent, n.querySelector(".tm-to")!.getAttribute("aria-label"), !!n.querySelector(".tm-head time.msg-time")]).toEqual(["rev", "#16", tt("team.openTitle"), tt("team.lead"), tt("team.to", { name: tt("team.lead") }), true]);
    const raw = n.querySelector<HTMLButtonElement>(".sa-raw")!;
    expect([raw.getAttribute("aria-pressed"), raw.className, n.querySelector(".md.tm-body strong")?.textContent, n.querySelector(".tm-cut")!.textContent]).toEqual(["false", "lnk sa-raw", "done", tt("team.cut")]); // (its Markdown: web/features/rich)
    // pressed: the whole text as the target's model got it (the lines around the fence too), no Markdown; again: back
    raw.focus();
    await act(() => { fireEvent.click(raw); });
    expect([raw.getAttribute("aria-pressed"), n.querySelector("pre.term.tm-raw-text")!.textContent, n.querySelector(".tm-body"), document.activeElement === raw]).toEqual(["true", 'Team member "rev" (session 16) finished its run.\n<team-message>\n**done**\n</team-message>', null, true]);
    // the row drawn again with a new item (its signature changed): the same node, Original still pressed
    again({ ...item, lead: "Lead." });
    expect([n.isConnected, raw.isConnected, raw.getAttribute("aria-pressed"), n.querySelector("pre.tm-raw-text")!.textContent!.startsWith("Lead.")]).toEqual([true, true, "true", true]);
    await act(() => { fireEvent.click(raw); });
    expect([raw.getAttribute("aria-pressed"), n.querySelector(".tm-body")!.textContent]).toEqual(["false", "done"]);
  });

  test("from the lead (no link), to a member; the end of a member's run as a note badge (D266), another note none", async () => {
    const l = (await card({ type: "team-message", from: "lead", fromId: "", to: "rev", text: "go" })).n;
    expect([l.querySelector("span.tm-from")!.textContent, l.querySelector(".tm-to")!.textContent, l.querySelector("a")]).toEqual([tt("team.lead"), "rev", null]);
    const a = (await card({ type: "team-message", from: "rev", fromId: "16", to: "lead", note: "failed", text: "why" })).n.querySelector<HTMLElement>(".tm-note")!;
    expect([a.textContent, a.dataset.note, a.title, a.className]).toEqual([tt("team.note.failed"), "failed", tt("team.noteTitle"), "badge tm-note st-fail"]);
    expect((await card({ type: "team-message", from: "rev", to: "lead", note: "<b>", text: "y" })).n.querySelector(".tm-note")).toBe(null);
  });
});

describe("the paused bar, Continue, the members listed", () => {
  // (Stage 10.0d, D471; sheet s6 Team) no bar: a question card — the head's icon the question's colour, its words, the
  // band with "Write to the team" (a text button: the focus to the composer) and Continue, the one main button
  test("a stuck team is a question card", async () => {
    const text = document.createElement("textarea");
    text.id = "text";
    document.body.append(text);
    try {
      await act(() => { pageStores().session.setState({ state: LEAD_STATE(true) }); });
      await W.waitFor(() => expect(bar.querySelector(".tm-card-h")).not.toBeNull()); // (Stage 12.1e: the bar's inside is the lazy Team.tsx's)
      const head = bar.querySelector(".tm-card-h")!, band = bar.querySelector(".card-f")!;
      expect([bar.hidden, bar.classList.contains("tm-card"), head.querySelector("h3")!.textContent, bar.querySelector("p.tm-bar-text")!.textContent, [...band.querySelectorAll("button")].map((b) => [b.className, b.textContent]), bar.querySelectorAll(".btn-primary").length])
        .toEqual([false, true, tt("team.stuck"), tt("team.paused", { max: 20 }), [["btn btn-sm tm-write", tt("team.write")], ["btn btn-primary btn-sm tm-resume tm-resume-bar", tt("team.resume")]], 1]);
      fireEvent.click(band.querySelector(".tm-write")!);
      expect(document.activeElement === text).toBe(true);
      const css = require("node:fs").readFileSync(`${import.meta.dir}/../web/features/teams/teams.css`, "utf8") as string;
      expect([/\.tm-card-h\.tm-asking > \.i\{[^}]*color:var\(--attn\)/.test(css), /\.tm-bar\{[^}]*border:1px solid var\(--border-strong\)/.test(css)]).toEqual([true, false]);
    } finally { text.remove(); }
  });

  test("#tm-bar before #notice while the open session's team is paused: its text and Continue, which posts the resume", async () => {
    expect([bar.nextElementSibling!.id, bar.className, bar.getAttribute("role"), bar.hidden]).toEqual(["notice", "tm-bar tm-card", "status", true]);
    await act(() => { pageStores().session.setState({ state: LEAD_STATE(true) }); });
    await W.waitFor(() => expect(bar.querySelector(".tm-bar-text")).not.toBeNull()); // (the lazy Team.tsx drew it)
    expect([bar.hidden, bar.querySelector(".tm-bar-text")!.textContent, bar.querySelector("svg use")!.getAttribute("href")]).toEqual([false, tt("team.paused", { max: 20 }), "#i-users"]);
    const b = bar.querySelector<HTMLButtonElement>("button.btn.btn-primary.btn-sm.tm-resume.tm-resume-bar")!;
    expect([b.textContent, b.title]).toEqual([tt("team.resume"), tt("team.resumeTitle")]);
    page.answers["/api/sessions/4/team"] = {};
    await act(async () => { fireEvent.click(b); await new Promise((r) => setTimeout(r, 0)); });
    expect([page.posts, page.log, b.disabled]).toEqual([['/api/sessions/4/team {"action":"resume"}'], [`notice info ${tt("team.resumed")}`], false]);
    // a failure: its line; another session: no bar
    page.answers["/api/sessions/4/team"] = Object.assign(new Error("x"), { code: "boom" });
    page.log = [];
    await act(async () => { await provided.teamResume!(null); });
    expect(page.log[0]!.startsWith("notice error ")).toBe(true);
    await act(() => { pageStores().session.setState({ sid: "8", state: null }); });
    expect(bar.hidden).toBe(true);
  });

  test("state 192: members of the open session's team that no list holds bring the list again, once per id", () => {
    page.rows = [{ id: "5" }];
    App.emit("state", LEAD_STATE(false));
    App.emit("state", LEAD_STATE(false));
    expect(page.log).toEqual(["refresh"]);
    // (Stage 11.6g, RV4 #6) a forgotten id leaves the once-list (sessionForget 74): a tab open for days does not keep it
    App.emit("sessionForget", "9");
    App.emit("state", LEAD_STATE(false));
    expect(page.log).toEqual(["refresh", "refresh"]);
  });
});

describe("the sidebar's marks and a lead's delete lines", () => {
  const LEAD = { id: "40", title: "Lead work" };
  const MEMBER = { id: "50", title: "rev", link: { kind: "team", sessionId: "40", name: "rev" } };
  const MEMBER2 = { id: "60", title: "fix", link: { kind: "team", sessionId: "40", name: "fix" } };
  const ORPHAN = { id: "70", title: "old", link: { kind: "team", sessionId: "99", name: "old" } };
  const PLAIN = { id: "80", title: "Plain" };
  // (Stage 11.3d, D570) its lead deleted: the row's link says `ended` (it had none before) — no mark, not counted
  const ENDED = { id: "90", title: "left", link: { kind: "team", sessionId: "40", name: "left", ended: true } };
  const lists = async (sessions: any[], archived: any[], projLists: Record<string, any> = {}) => {
    page.rows = [...sessions, ...archived, ...Object.values(projLists).flatMap((e: any) => e.rows)];
    await act(() => { pageStores().list.setState({ sessions, archived, projLists } as never); });
  };
  /** A row's link with the slot's part in it: what the mark adds and the link's tooltip after. */
  const mark = (s: any) => {
    const C = slotParts<{ args: unknown[] }>("sessionRow").find((c) => c.id === "team")!.Component;
    const r = render(<a className="session" title="T"><span className="s-line"><C args={[s]} /></span></a>);
    const out = { svg: r.container.querySelector("svg")?.getAttribute("class") ?? null, title: r.container.querySelector("a")!.title };
    r.unmount();
    return out;
  };

  test("sessionRow 12: a member's row (its lead's title, or #id when unlisted), a lead's (its listed members, each once), none on another row", async () => {
    expect(slotParts("sessionRow").find((c) => c.id === "team")!.order).toBe(12);
    await lists([LEAD, MEMBER, ORPHAN, PLAIN, ENDED], [MEMBER2], { p: { rows: [MEMBER] } });
    expect(mark(ENDED)).toEqual({ svg: null, title: "T" });
    expect(mark(MEMBER)).toEqual({ svg: "i s-team", title: `T · ${tt("team.rowMember", { name: "rev", lead: "Lead work" })}` });
    expect(mark(ORPHAN).title).toBe(`T · ${tt("team.rowMember", { name: "old", lead: "#99" })}`);
    expect(mark(LEAD)).toEqual({ svg: "i s-team lead", title: `T · ${tt("team.rowLead", { count: 2 })}` });
    expect(mark(PLAIN)).toEqual({ svg: null, title: "T" });
    // counted once for the same lists, again when a list is replaced; a lead renamed in place shows on its members
    const ix = M.teamIndex();
    expect(M.teamIndex()).toBe(ix);
    await lists([LEAD, MEMBER, ORPHAN, PLAIN], [], { p: { rows: [MEMBER] } });
    expect(mark(LEAD).title).toBe(`T · ${tt("team.rowLead", { count: 1 })}`);
    page.rows[0] = { ...LEAD, title: "Renamed lead" };
    expect(mark(MEMBER).title).toBe(`T · ${tt("team.rowMember", { name: "rev", lead: "Renamed lead" })}`);
  });

  test("deleteConfirm 12: a lead (by the open session's state, else by a listed member) fetches GET /team once: who goes, who stays; others fetch nothing", async () => {
    await lists([LEAD, MEMBER, PLAIN], []);
    const ask = async (s: any) => { const added: any[] = []; App.emit("deleteConfirm", s, (p: any) => added.push(p)); return Promise.all(added.map((p) => Promise.resolve(p).then((fn) => (typeof fn === "function" ? fn() : fn), () => "rejected"))); };
    page.answers["/api/sessions/40/team"] = { role: "lead", members: [{ name: "a", id: "5", inWorktree: true, busy: true }, { name: "b", id: "6", inWorktree: true }, { name: "c", id: "7", inWorktree: false, busy: true }, { name: "d", id: "8", inWorktree: false }, { bad: 1 }] };
    const [goes, choice] = await ask(LEAD);
    expect(goes).toEqual(["cf-warn", tt("team.deleteMembers", { count: 2, names: "a, b" })]);
    // (Stage 11.2c, D567) the others: a choice, on by default (the delete's `members`); its line: the members at work it
    // stops (those in the worktree too), or (off) that they stay
    expect([choice.field, choice.check.on, choice.check.label(), choice.check.note()]).toEqual(["members", true, tt("team.deleteAlso", { count: 2, names: "c, d" }), ["cf-warn", tt("team.deleteBusy", { count: 2 })]]);
    choice.check.on = false;
    expect(choice.check.note()).toEqual(["cf-note", tt("team.deleteOthers", { count: 2, names: "c, d" })]);
    expect(page.log).toEqual(["GET /api/sessions/40/team"]);
    // none at work: no line under it; only members in the worktree: no choice
    page.answers["/api/sessions/40/team"] = { role: "lead", members: [{ name: "c", id: "7", inWorktree: false }] };
    expect((await ask(LEAD))[1].check.note()).toBeNull();
    page.answers["/api/sessions/40/team"] = { role: "lead", members: [{ name: "a", id: "5", inWorktree: true }] };
    expect((await ask(LEAD))[1]).toBeNull();
    page.log = [];
    page.answers["/api/sessions/40/team"] = new Error("down");
    expect(await ask(LEAD)).toEqual(["rejected", "rejected"]);
    page.log = [];
    expect([await ask(PLAIN), await ask(MEMBER), page.log]).toEqual([[], [], []]);
    // the open session's state decides for it
    const lead = (status: string) => ({ team: { role: "lead", members: [{ name: "a", id: "5", status }], relay: { sent: 0, max: 20 } } });
    await act(() => { pageStores().session.setState({ sid: "80", state: lead("idle") }); });
    expect(M.maybeLead(PLAIN)).toBe(true);
    await act(() => { pageStores().session.setState({ sid: "40", state: lead("deleted") }); });
    expect(M.maybeLead(LEAD)).toBe(false);
    await act(() => { pageStores().session.setState({ sid: "40", state: null }); });
    expect(M.maybeLead(LEAD)).toBe(true); // (no state yet: the list)
  });
});
