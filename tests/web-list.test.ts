// The sidebar's data actions (Stage 8.5a, D421; web/core/list.ts) on a fake api whose answers are held and let go in
// the order a case needs (no DOM). The order rules moved here from app.js with their tests (tests/ui-stale-answers.test.ts,
// the source-regex parts of tests/ui-projects.test.ts):
// - D237: a list answer is taken only when no newer request's answer was (the active and the archived list);
// - D240: the newest `sessions` event heard while a list was on its way is applied to it again (not one before the ask);
// - D242: a session forgotten after a list was asked is left out of that list's answer;
// - D243: the `title` / `tags` patches heard meanwhile are replayed on it, a project's own list too;
// - a project's own list: once per list refresh, its slot taken by a refresh drops the old answer, a removed project's 404;
// - boot (S1 (a)): the answers asked before /api/me said 401 are not taken (drop);
// - the seen marks and folded projects change copies (a store listener hears each change).
// Run: bun test tests/web-list.test.ts
import { describe, expect, test } from "bun:test";
import { createList } from "../web/core/list.ts";
import { createStores } from "../web/core/stores.ts";
import { loadLib } from "./helpers/source.ts";

const UI = loadLib();

/** Requests held until let go: api() answers one when go(answer) / fail(err) is called. */
function holder() {
  const held: { path: string; init?: RequestInit; go: (v: unknown) => void; fail: (e: unknown) => void }[] = [];
  const api = (path: string, init?: RequestInit) => new Promise((go, fail) => held.push({ path, ...(init ? { init } : {}), go, fail }));
  return { held, api };
}
/** A storage stand-in (localStorage's calls the lib uses). */
function memStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
    map: m,
  };
}
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
function make(o: { storage?: ReturnType<typeof memStorage> } = {}) {
  const h = holder(), st = createStores(), storage = o.storage ?? memStorage();
  let projectsTaken = 0;
  const list = createList(st.list, { api: h.api, storage: () => storage as unknown as Storage, lib: () => UI, onProjects: () => { projectsTaken++; } });
  return { h, st, list, storage, s: () => st.list.getState(), projectsTaken: () => projectsTaken };
}
/** A `tags` event's patch as app.d/session-tags.js keeps it (heardRows) and applies it. */
const tagsPatch = (id: string, tags: string[]) => (rows: any[]) => { for (const s of rows) if (s.id === id) s.tags = [...tags]; };

describe("the active and the archived list (D237, D240, D242, D243)", () => {
  test("an answer is taken in the order its request started: an older one landing after a newer one's is left out", async () => {
    const x = make();
    const a = x.list.startActive(), b = x.list.startActive();
    expect(x.h.held.map((r) => r.path)).toEqual(["/api/sessions", "/api/sessions"]);
    x.h.held[1]!.go({ sessions: [{ id: "2" }, { id: "1" }], more: false, now: 50 });
    expect(x.list.takeActive(b.ask, (await b.answer) as any)).toBe(true);
    x.h.held[0]!.go({ sessions: [{ id: "1" }] });
    expect(x.list.takeActive(a.ask, (await a.answer) as any)).toBe(false);
    expect(x.s().sessions.map((r) => r.id)).toEqual(["2", "1"]);
    expect([x.s().loaded, x.s().more, x.list.order.taken]).toEqual([true, false, 2]);
    // the seen marks start at the server's clock of the first list (stored once)
    expect(x.s().since).toBe(50);
    expect(x.storage.getItem("piayn.seenSince")).toBe("50");
  });

  test("the archived list: the same rule, its own pair", async () => {
    const x = make();
    const one = x.list.loadArchived(), two = x.list.loadArchived();
    x.h.held[1]!.go({ sessions: [{ id: "9", archived: true }], more: true });
    await two;
    x.h.held[0]!.go({ sessions: [] });
    await one;
    expect(x.s().archived.map((r) => r.id)).toEqual(["9"]);
    expect(x.s().archivedMore).toBe(true);
  });

  test("a session forgotten after its list was asked is left out of the answer (D242); one forgotten before is not the answer's to drop", async () => {
    const x = make();
    x.st.list.setState({ sessions: [{ id: "1" }, { id: "2" }], titles: { "2": "own" } });
    const a = x.list.startActive();
    x.list.forget("2"); // (deleted here while the list is on its way: out of the lists and its own title)
    expect(x.s().sessions.map((r) => r.id)).toEqual(["1"]);
    expect(x.s().titles).toEqual({});
    x.list.forgotten("7"); // (an #id the server does not know)
    x.h.held[0]!.go({ sessions: [{ id: "1" }, { id: "2" }, { id: "7" }, { id: "8" }] });
    x.list.takeActive(a.ask, (await a.answer) as any);
    expect(x.s().sessions.map((r) => r.id)).toEqual(["1", "8"]);
    // asked after: the answer's word stands
    const b = x.list.startActive();
    x.h.held[1]!.go({ sessions: [{ id: "2" }] });
    x.list.takeActive(b.ask, (await b.answer) as any);
    expect(x.s().sessions.map((r) => r.id)).toEqual(["2"]);
  });

  test("the newest `sessions` event and the `title` / `tags` patches heard while the list was on its way are applied to it again (D240, D243); those before the ask are not", async () => {
    const x = make();
    x.list.applyActivity({ busy: ["5"], ended: {} }); // (before the ask: the answer is newer)
    x.list.applyTitle({ id: "5", title: "old title" });
    const a = x.list.startActive();
    x.list.applyActivity({ busy: ["3"], limited: ["3"], ended: {} });
    x.list.applyTitle({ id: "3", title: "Written by the model" });
    x.list.heard(tagsPatch("3", ["blue"]));
    x.h.held[0]!.go({ sessions: [{ id: "3", title: "", updatedAt: 1 }, { id: "5", title: "newer title", updatedAt: 2 }] });
    x.list.takeActive(a.ask, (await a.answer) as any);
    const rev = x.s().rev;
    x.list.catchUp(a.ask);
    expect(x.s().sessions.map((r: any) => [r.id, !!r.busy, !!r.limited, r.title, r.tags ?? null])).toEqual([
      ["3", true, true, "Written by the model", ["blue"]],
      ["5", false, false, "newer title", null],
    ]);
    expect(x.s().rev).toBeGreaterThan(rev); // (rows patched in place: the parts that draw them hear it)
  });

  test("a `sessions` event patches the rows and counts; one naming a working session no row holds says so", () => {
    const x = make();
    x.st.list.setState({ sessions: [{ id: "1" }] });
    let rev = x.s().rev;
    const r = x.list.applyActivity({ busy: ["1", "4"], ended: {}, now: 77 });
    expect(r).toEqual({ changed: true, unknown: ["4"] });
    expect(x.s().sessions[0]!.busy).toBe(true);
    expect([x.list.order.events, x.list.lastActivity !== null, x.s().since, x.s().rev > rev]).toEqual([1, true, 77, true]);
    // (RV6 #3) the same again changes no row: kept for the lists on their way, the list not drawn again
    rev = x.s().rev;
    const ev = { busy: ["1"], ended: {}, now: 78 };
    expect(x.list.applyActivity(ev)).toEqual({ changed: false, unknown: [] });
    expect([x.list.order.events, x.list.lastActivity === ev, x.s().rev]).toEqual([2, true, rev]);
  });

  test("boot's answers after a 401 are not taken (drop): the list's and the projects'", async () => {
    const x = make();
    const a = x.list.startActive(), p = x.list.loadProjects();
    x.list.drop();
    x.h.held[0]!.go({ sessions: [{ id: "1" }] });
    x.h.held[1]!.go({ projects: [{ id: "p1", path: "/a" }] });
    expect(x.list.takeActive(a.ask, (await a.answer) as any)).toBe(false);
    await p;
    expect([x.s().sessions, x.s().projects, x.s().projectsLoaded, x.projectsTaken()]).toEqual([[], [], false, 0]);
    // the next ones are taken
    const p2 = x.list.loadProjects();
    x.h.held[2]!.go({ projects: [{ id: "p1", path: "/a" }], unreadable: true });
    await p2;
    expect([x.s().projects.map((q) => q.id), x.s().projectsLoaded, x.s().projectsUnreadable, x.projectsTaken()]).toEqual([["p1"], true, true, 1]);
  });

  test("loadProjects: one request at a time (a second call gets the one on its way); `via` asks through another api", async () => {
    const x = make(), other = holder();
    const a = x.list.loadProjects(other.api), b = x.list.loadProjects();
    expect(a).toBe(b);
    expect([x.h.held.length, other.held.length]).toEqual([0, 1]);
    other.held[0]!.go({ projects: [] });
    await a;
    void x.list.loadProjects();
    expect(x.h.held.length).toBe(1);
  });

  test("(Stage 11.6c, RV2 #3) a write's answer taken (projectsWritten, dropProject): a GET asked before it is not taken, the next loadProjects asks anew; of two GETs the newer asked wins", async () => {
    const x = make();
    const a = x.list.loadProjects();
    x.st.list.setState({ projects: [{ id: "p1", path: "/a", name: "new" }] as never });
    x.list.projectsWritten(); // a rename's answer
    const b = x.list.loadProjects();
    expect([a === b, x.h.held.length]).toEqual([false, 2]);
    x.h.held[0]!.go({ projects: [{ id: "p1", path: "/a", name: "old" }] });
    await a;
    expect(x.s().projects.map((p) => p.name)).toEqual(["new"]);
    x.h.held[1]!.go({ projects: [{ id: "p1", path: "/a", name: "new" }, { id: "p2", path: "/b" }] });
    await b;
    expect(x.s().projects.map((p) => p.id)).toEqual(["p1", "p2"]);
    // a removed project: an answer asked before does not bring it back
    const c = x.list.loadProjects();
    x.list.dropProject("p2");
    x.h.held[2]!.go({ projects: [{ id: "p1", path: "/a" }, { id: "p2", path: "/b" }] });
    await c;
    expect(x.s().projects.map((p) => p.id)).toEqual(["p1"]);
    // another GET (settings' own): asked before loadProjects' and answered after it, not taken
    const fresh = x.list.askProjects();
    const d = x.list.loadProjects();
    x.h.held[3]!.go({ projects: [{ id: "p1", path: "/a" }, { id: "p3", path: "/c" }] });
    await d;
    expect([fresh(), x.s().projects.map((p) => p.id)]).toEqual([false, ["p1", "p3"]]);
  });
});

describe("a project's own list (ensureProjectList, D243)", () => {
  test("answered after a `sessions`, `title` and `tags` event: it keeps what they said; done runs once it settled", async () => {
    const x = make();
    let done = 0;
    x.list.ensureProjectList("p1", () => { done++; });
    expect(x.h.held.map((r) => r.path)).toEqual(["/api/sessions?project=p1"]);
    expect(x.s().projLists.p1!.loading).toBe(true);
    x.list.ensureProjectList("p1"); // (one on its way: nothing more)
    expect(x.h.held.length).toBe(1);
    x.list.applyActivity({ busy: ["3"], limited: ["3"], ended: {} });
    x.list.applyTitle({ id: "3", title: "The model's title" });
    x.list.heard(tagsPatch("4", ["red"]));
    x.h.held[0]!.go({ sessions: [{ id: "3", title: "", updatedAt: 1 }, { id: "4", title: "four", updatedAt: 1 }] });
    await flush();
    const e = x.s().projLists.p1!;
    expect(e.rows!.map((r: any) => [r.id, !!r.busy, !!r.limited, r.title, r.tags ?? null])).toEqual([["3", true, true, "The model's title", null], ["4", false, false, "four", ["red"]]]);
    expect([e.loading, e.failed, done]).toEqual([false, false, 1]);
  });

  test("events before the ask are not applied again; an answer whose slot a refresh took is left out; once per list refresh", async () => {
    const x = make();
    x.list.applyActivity({ busy: ["3"], ended: {} });
    x.list.applyTitle({ id: "3", title: "old title" });
    x.list.ensureProjectList("p1");
    x.h.held[0]!.go({ sessions: [{ id: "3", title: "newer title", updatedAt: 2 }] });
    await flush();
    expect(x.s().projLists.p1!.rows!.map((r: any) => [r.id, !!r.busy, r.title])).toEqual([["3", false, "newer title"]]);
    x.list.ensureProjectList("p1"); // (loaded for this list refresh: not again)
    expect(x.h.held.length).toBe(1);
    // a full active list taken: the next refresh asks the project's list again
    const a = x.list.startActive();
    x.h.held[1]!.go({ sessions: [{ id: "1" }], more: true });
    x.list.takeActive(a.ask, (await a.answer) as any);
    x.list.ensureProjectList("p1");
    expect(x.h.held.map((r) => r.path)).toEqual(["/api/sessions?project=p1", "/api/sessions", "/api/sessions?project=p1"]);
    // a refresh dropped the lists (the active list no longer full) while it was on its way, then it is asked again
    const b = x.list.startActive();
    x.h.held[3]!.go({ sessions: [{ id: "1" }], more: false });
    x.list.takeActive(b.ask, (await b.answer) as any);
    expect(x.s().projLists).toEqual({});
    x.list.ensureProjectList("p1");
    x.h.held[4]!.go({ sessions: [{ id: "5", title: "now", updatedAt: 3 }] });
    await flush();
    x.h.held[2]!.go({ sessions: [{ id: "3", title: "before", updatedAt: 2 }] });
    await flush();
    expect(x.s().projLists.p1!.rows!.map((r) => r.id)).toEqual(["5"]);
  });

  test("a removed project (404 no_such_project) has no sessions; another failure is shown (its error text), its old rows kept", async () => {
    const x = make();
    x.list.ensureProjectList("gone");
    x.h.held[0]!.fail(Object.assign(new Error("no such project"), { code: "no_such_project" }));
    x.list.ensureProjectList("bad");
    x.h.held[1]!.fail(Object.assign(new Error("boom"), { code: "" }));
    await flush();
    expect(x.s().projLists.gone).toMatchObject({ rows: [], failed: false, loading: false });
    expect(x.s().projLists.bad).toMatchObject({ rows: null, failed: true, loading: false });
    expect(x.s().projLists.bad!.error).toContain("boom");
  });

  test("patchRow / patchProjLists / forget: every list that holds the row follows, in new arrays", async () => {
    const x = make();
    x.list.ensureProjectList("p1");
    x.h.held[0]!.go({ sessions: [{ id: "3", title: "a" }, { id: "4" }] });
    await flush();
    const before = x.s().projLists.p1!.rows;
    x.st.list.setState({ sessions: [{ id: "3", title: "a" }], archived: [{ id: "6" }] });
    const sessions = x.s().sessions;
    x.list.patchRow("3", { id: "3", title: "b" });
    expect(x.s().sessions).not.toBe(sessions);
    expect(x.s().sessions.map((r) => r.title)).toEqual(["b"]);
    expect(x.s().projLists.p1!.rows!.map((r) => r.title)).toEqual(["b", undefined]);
    expect(before!.map((r) => r.title)).toEqual(["a", undefined]); // (the old array untouched)
    x.list.forget("4");
    expect(x.s().projLists.p1!.rows!.map((r) => r.id)).toEqual(["3"]);
    expect(x.list.knownSessions().map((r) => r.id)).toEqual(["3", "6", "3"]);
  });
});

describe("this browser's marks: seen, unread by hand, folded projects, the view", () => {
  test("load reads them from storage; a change stores it and replaces the store's value (a listener hears it)", () => {
    const storage = memStorage({ "piayn.seen.1": "10", "piayn.seenSince": "5", "piayn.unread.2": "1", "piayn.sideView": "projects", "piayn.closedProjects": JSON.stringify(["p1", 3]) });
    const x = make({ storage });
    x.list.load();
    expect([x.s().seen, x.s().since, [...x.s().marked], x.s().view, [...x.s().closed]]).toEqual([{ "1": 10 }, 5, ["2"], "projects", ["p1"]]);
    const heard: string[] = [];
    x.st.list.subscribe((s, p) => { for (const k of ["seen", "marked", "closed"] as const) if (s[k] !== p[k]) heard.push(k); });
    const seen = x.s().seen;
    expect(x.list.markSeen("1", 20)).toBe(true);
    expect(x.list.markSeen("1", 15)).toBe(false);
    expect(seen).toEqual({ "1": 10 }); // (a copy changed)
    expect(x.s().seen).toEqual({ "1": 20 });
    expect(storage.getItem("piayn.seen.1")).toBe("20");
    expect(x.list.markUnread("2", false)).toBe(true);
    expect(x.list.markUnread("2", false)).toBe(false);
    expect(storage.getItem("piayn.unread.2")).toBe(null);
    expect(x.list.setClosed("p2", true)).toBe(true);
    expect(x.list.setClosed("p2", true)).toBe(false);
    expect(JSON.parse(storage.getItem("piayn.closedProjects")!)).toEqual(["p1", "p2"]);
    expect(heard).toEqual(["seen", "marked", "closed"]); // (a mark that did not move writes nothing: no new object, no redraw, Stage 8.5d)
    // another tab's marks
    storage.setItem("piayn.unread.9", "1");
    x.list.readMarks();
    expect([...x.s().marked]).toEqual(["9"]);
  });

  // (Stage 10.9j, D546) two devices' pages: the server keeps the larger look and sends it in every stream's `sessions` event
  test("(10.9j) a look on one device tells the server; another device's rows hear it and the run is read there too (its own stored marks and a hand mark as they were)", async () => {
    const a = make(), b = make();
    for (const x of [a, b]) {
      const r = x.list.startActive();
      x.h.held[0]!.go({ sessions: [{ id: "1", endedAt: 100 }, { id: "2", endedAt: 100 }], more: false, now: 50 });
      expect(x.list.takeActive(r.ask, (await r.answer) as any)).toBe(true);
    }
    const status = (x: ReturnType<typeof make>, id: string) => UI.rowStatus(x.list.knownSessions().find((r) => r.id === id), x.s().seen, x.s().since, x.s().marked);
    b.list.markUnread("2", true);
    expect([status(a, "1"), status(b, "1"), status(b, "2")]).toEqual(["unread", "unread", "unread"]);
    expect(a.list.markSeen("1", 100)).toBe(true);
    expect(a.h.held.filter((r) => r.init).map((r) => [r.path, r.init])).toEqual([["/api/sessions/1/seen", { method: "POST", body: JSON.stringify({ at: 100 }) }]]);
    a.h.held.at(-1)!.fail(new Error("offline")); // (a failure is the page's own: nothing thrown)
    expect(a.list.markSeen("1", 100)).toBe(false);
    expect(a.h.held.filter((r) => r.init)).toHaveLength(1); // a mark that did not move tells nothing
    // the server's `sessions` event reaches both pages (the looking one too: no change there)
    const ev = { busy: [], ended: {}, seen: { "1": 100, "2": 100 }, now: 200 };
    a.list.applyActivity(ev);
    b.list.applyActivity(ev);
    expect([status(a, "1"), status(b, "1"), status(b, "2")]).toEqual(["", "", "unread"]); // a hand mark is this browser's
    expect([b.storage.getItem("piayn.seen.1"), b.h.held.filter((r) => r.init).length]).toEqual([null, 0]); // b tells nothing back
    // a later run is new on both; an older look does not take it back
    b.list.applyActivity({ busy: [], ended: { "1": 300 }, seen: { "1": 90 }, now: 300 });
    expect(status(b, "1")).toBe("unread");
    await flush();
  });

  test("dropProject: out of the projects, its own list and its folded mark", () => {
    const x = make();
    x.st.list.setState({ projects: [{ id: "p1" }, { id: "p2" }], projLists: { p1: { gen: 0, rows: [], loading: false, failed: false, error: "" } }, closed: new Set(["p1"]) });
    x.list.dropProject("p1");
    expect([x.s().projects.map((p) => p.id), Object.keys(x.s().projLists), [...x.s().closed]]).toEqual([["p2"], [], []]);
  });

  test("setTitle: an own title set and dropped", () => {
    const x = make();
    x.list.setTitle("7", "mine");
    x.list.setTitle("8", "");
    x.list.setTitle("7", undefined);
    expect(x.s().titles).toEqual({ "8": "" });
  });
});
