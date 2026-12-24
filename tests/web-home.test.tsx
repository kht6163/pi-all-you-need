// The home (Stage 10.0b, D469; design 9.8 §3d 10.0b, F24, F29, mock d2 / p2): the empty view's place main.home draws
// "Needs you n" (the most urgent question as its card, answered in place — the same POST /ask as the dock; a failed run
// as a card with its cause's code and token counts and "Summarize and send again" (POST /compact, then /continue); a
// limit's row with "Retry now", POST /limit), then Running, Finished (the unread dot) and Recent, every row the list's
// own (no new server API). Nothing when there is no session. Chrome: tests/e2e.d/home.ts.
// Run: bun test tests/web-home.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { pageOwn, setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const opened: string[] = [];
const App = W.lib.hookRegistry(["state", "sessionOpen", "sessionClose", "sessionMenu"]);
setPage({
  on: App.on, onSse: () => {}, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), overlay: () => {}, closeOverlays: () => {},
  backStack: { open: () => {}, close: async () => {}, has: () => false },
  currentSession: () => null, currentProjectId: () => null, lastState: () => null,
  notice: () => {}, syncInert: () => {}, focusBack: (n: HTMLElement | null) => n?.focus(), leaveSettings: () => {}, setDrawer: () => {},
  openSession: (id: string) => { opened.push(id); }, syncRowStates: () => {},
  newTarget: () => model.newTarget(), syncNewTarget: () => {},
});
const model = await import("../web/features/new-session/model.ts");
afterAll(() => { setPage(null); });

const { setApi } = await import("../web/core/api.ts");
const posts: [string, unknown][] = [];
const ASK = { id: "c1", questions: [{ header: "Retry", question: "Exponential backoff or a fixed 30 s?", options: [{ label: "Exponential" }, { label: "Fixed" }] }] };

const fake = () => setApi(async (path, init) => { // (webEnv drops the api after each test)
  if (init && init.method === "POST") { posts.push([path, init.body ? JSON.parse(String(init.body)) : null]); return path.endsWith("/compact") ? { ok: true, outcome: "done", task: 1 } : { ok: true }; }
  if (path === "/api/sessions/1/ask") return { asks: [ASK] };
  throw new Error("HTTP 404");
});

const { stores, setStores } = await import("../web/core/store.ts");
const S0 = stores(); // (the page's stores the parts subscribed to; webEnv makes fresh ones after each test)
beforeEach(() => { setStores(S0); fake(); });
await act(async () => { await import("../web/features/home/index.ts"); });
document.body.innerHTML = '<div id="hm-host"></div>';
await W.partsKept("main.home", document.getElementById("hm-host")!);
document.body.insertAdjacentHTML("beforeend", '<div id="hm-row"></div>');
await W.partsKept("hm-tools", document.getElementById("hm-row")!);

const NOW = Date.now();
const PROJECTS = [{ id: "pa", name: "api-server", path: "/w/api", color: "green" }, { id: "pw", name: "web-app", path: "/w/web", color: "blue" }];
const ROWS = [
  { id: "1", title: "Webhook retries", projectId: "pa", updatedAt: NOW - 180_000, asking: true },
  { id: "2", title: "Test failure", projectId: "pa", updatedAt: NOW - 480_000, failed: "400 context_length_exceeded: 203418 / 200000 tokens" },
  { id: "3", title: "Dark mode colors", projectId: "pw", updatedAt: NOW - 60_000, busy: true, limited: true },
  { id: "4", title: "Login form", projectId: "pw", updatedAt: NOW - 42_000, busy: true, startedAt: NOW - 42_000, progress: { done: 2, total: 5, now: "Running the linter" } },
  { id: "5", title: "API docs", projectId: "pw", updatedAt: NOW - 720_000, endedAt: NOW - 720_000, diff: [42, 7] },
  { id: "6", title: "README", projectId: "pw", updatedAt: NOW - 86_400_000 },
  { id: "7", title: "Second question", projectId: "pw", updatedAt: NOW - 900_000, asking: true },
  { id: "8", title: "Flaky", projectId: "pa", updatedAt: NOW - 1_000_000, failed: "the provider answered 500" },
];
async function list(sessions: any[]) {
  await act(async () => { stores().list.setState({ sessions, projects: PROJECTS, loaded: true, projectsLoaded: true, seen: {}, since: NOW - 3_600_000, marked: new Set() } as never); });
}
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const click = (n: Element) => act(async () => { fireEvent.click(n); });

describe("the home (Stage 10.0b, D469)", () => {
  test("(Stage 10.1c, mock d2) Needs you first; nothing waits (no session yet either): one quiet line, no greeting", async () => {
    await list([]);
    await W.waitFor(() => expect(document.getElementById("home")).not.toBeNull());
    expect([document.querySelector(".hm-hello"), $$(".hm-h").map((n) => n.textContent), document.querySelector("#hm-needs .hm-quiet")?.textContent]).toEqual([null, [tt("home.needs")], tt("home.quiet")]);
    await list(ROWS.slice(3, 6));
    expect([$$(".hm-h").map((n) => n.firstChild!.textContent), document.querySelector("#hm-needs .hm-quiet")?.textContent]).toEqual([[tt("home.needs"), tt("home.running"), tt("home.finished"), tt("home.recent")], tt("home.quiet")]);
  });

  test("Needs you n, then Running, Finished and Recent — each row with its project's dot, named", async () => {
    await list(ROWS);
    await W.waitFor(() => expect(document.getElementById("home")).not.toBeNull());
    expect($$(".hm-h").map((n) => n.firstChild!.textContent)).toEqual([tt("home.needs"), tt("home.running"), tt("home.finished"), tt("home.recent")]);
    // needs: the question, two failures, the limit and the second question
    expect($$("#hm-needs .hm-h .hm-n").map((n) => n.textContent)).toEqual(["5"]);
    expect($$("#hm-running [data-id]").map((n) => n.dataset.id)).toEqual(["4"]);
    expect($$("#hm-finished [data-id]").map((n) => n.dataset.id)).toEqual(["5"]);
    expect($$("#hm-recent [data-id]").map((n) => n.dataset.id)).toEqual(["6"]);
    expect(document.querySelector('#hm-finished [data-id="5"] .unread')).not.toBeNull();
    const dot = document.querySelector<HTMLElement>('#hm-running [data-id="4"] .hm-dot')!;
    expect([dot.dataset.color, dot.getAttribute("role"), dot.getAttribute("aria-label"), dot.title]).toEqual(["blue", "img", "web-app", "web-app"]);
    // (Stage 10.1c, mock d2) a running row: what it does now (the plan's step, the list row's) and since when; a finished one: its +/−
    expect([document.querySelector('#hm-running [data-id="4"] .hm-s2')!.textContent, /^0:4\d$/.test(document.querySelector('#hm-running [data-id="4"] .hm-end')!.textContent!)]).toEqual(["Running the linter", true]);
    expect(document.querySelector('#hm-finished [data-id="5"] .hm-end .hm-diff')?.textContent).toBe("+42 −7");
    await click(document.querySelector('#hm-recent [data-id="6"] .hm-t')!);
    expect(opened.at(-1)).toBe("6");
  });

  test("the most urgent question is its card, answered in place (POST /ask); another one is a row", async () => {
    await list(ROWS);
    await W.waitFor(() => expect(document.querySelector('.hm-ask[data-for="1"] .ask-card')).not.toBeNull());
    const card = document.querySelector<HTMLElement>('.hm-ask[data-for="1"] .ask-card')!;
    expect([card.querySelector(".ask-title")!.textContent, card.querySelector(".hm-meta")!.textContent!.includes("api-server")]).toEqual(["Webhook retries", true]);
    expect(document.querySelector('.hm-ask[data-for="7"]')).toBeNull();
    expect(document.querySelector('#hm-needs .hm-row[data-id="7"] .hm-answer')!.textContent).toBe(tt("home.answer"));
    // one filled button: the card's Send answer
    expect($$("#home .btn-primary").length).toBe(1);
    await click(card.querySelector('.ask-opt[data-label="Fixed"]')!);
    await click(card.querySelector(".ask-send")!);
    expect(posts.at(-1)).toEqual(["/api/sessions/1/ask", { id: "c1", answers: [{ picked: ["Fixed"] }] }]);
  });

  test("(Stage 11.7h) drawn, body.hm-on is on and the home's rules read it (not body:has(.empty > .hm-root)); a session open, off", async () => {
    await list(ROWS.slice(5, 6));
    await W.waitFor(() => expect(document.getElementById("home")).not.toBeNull());
    expect(document.body.classList.contains("hm-on")).toBe(true);
    await act(async () => { stores().session.setState({ sid: "6" } as never); });
    expect([document.getElementById("home"), document.body.classList.contains("hm-on")]).toEqual([null, false]);
    await act(async () => { stores().session.setState({ sid: null } as never); });
    expect(document.body.classList.contains("hm-on")).toBe(true);
    const { decls, cssMentions } = await import("./helpers/sheet.ts");
    const F = "features/home/home.css", get = (sel: string, wrap?: string) => decls(sel, { file: F, ...(wrap ? { wrap } : {}) });
    expect([
      get("html body.hm-on .empty"), get("html body.hm-on .empty .empty-sub"), get("html body.hm-on .main > .composer-wrap"),
      get("html body.hm-on .empty", "@media (max-width: 599px)")?.["padding-inline"],
      get("html[data-view=empty] body.hm-on .topbar > .status-pill", "@media (max-width: 899px)"),
      get("html body.hm-on .model-chip", "@media (max-width: 599px)")?.["max-width"], get("html body.hm-on .mc-chev", "@media (max-width: 599px)"),
    ]).toEqual([
      { display: "block", "place-items": "normal", "align-content": "normal" }, { display: "none" }, { "padding-bottom": "calc(var(--s-4) + env(safe-area-inset-bottom))" },
      "var(--s-4)", { display: "none" }, "140px", { display: "none" },
    ]);
    expect(cssMentions("hm-root)", F)).toBe(false);
  });

  test("a failed run is a card: the cause's code and its tokens; Summarize and send again compacts, then continues", async () => {
    await list(ROWS);
    const card = () => document.querySelector<HTMLElement>('.hm-fail[data-for="2"]')!;
    await W.waitFor(() => expect(card()).not.toBeNull());
    expect([card().querySelector(".hm-fail-l code")!.textContent, card().querySelector(".hm-fail-l")!.textContent!.includes(tt("home.tokens", { used: (203418).toLocaleString(), max: (200000).toLocaleString() }))]).toEqual(["context_length_exceeded", true]);
    const btn = card().querySelector<HTMLElement>(".hm-compact")!;
    expect([btn.textContent, btn.className.includes("btn-outline"), btn.className.includes("btn-primary")]).toEqual([tt("runfail.compactRetry"), true, false]);
    posts.length = 0;
    // (Stage 13.1v) over plain http there is no crypto.randomUUID: the page's uuid makes the request's id
    const { uuid } = await import("../web/core/page-head.ts");
    const own = pageOwn(), rnd = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    setPage({ ...own, uuid });
    try {
      await click(btn);
      await W.waitFor(() => expect(posts.map((p) => p[0])).toEqual(["/api/sessions/2/compact", "/api/sessions/2/continue"]));
      expect(posts[1]![1]).toEqual({ requestId: expect.stringMatching(/^continue:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) });
    } finally {
      setPage(own);
      if (rnd) Object.defineProperty(crypto, "randomUUID", rnd); else delete (crypto as any).randomUUID;
    }
    // a failure that is not the context's: Send again only (POST /continue)
    const other = document.querySelector<HTMLElement>('.hm-fail[data-for="8"]')!;
    expect([other.querySelector(".hm-compact"), other.querySelector(".hm-retry")!.textContent, other.querySelector(".hm-fail-l")!.textContent]).toEqual([null, tt("runfail.continue"), "the provider answered 500"]);
    await click(card().querySelector(".hm-log")!);
    expect(opened.at(-1)).toBe("2");
  });

  test("the composer's row (F25, Q10): the project the message starts in and its environment, each a menu; the session's target follows", async () => {
    await list(ROWS);
    await act(async () => { stores().ui.setState({ homeEnv: null, homeProject: undefined } as never); });
    const proj = () => document.getElementById("hm-proj")!, env = () => document.getElementById("hm-env")!;
    await W.waitFor(() => expect(proj()).not.toBeNull());
    // the target: the project used last (lib newSessionTarget) — web-app's row is the newest
    expect([proj().textContent, proj().getAttribute("aria-haspopup"), model.newTarget()]).toEqual(["web-app", "menu", "pw"]);
    await click(proj());
    const items = () => $$("#hm-proj-menu [role=menuitemradio]");
    expect([document.getElementById("hm-proj-menu")!.hidden, items().map((n) => [n.textContent, n.getAttribute("aria-checked")])]).toEqual([false, [["api-server", "false"], ["web-app", "true"]]]);
    await click(items()[0]!);
    expect([document.getElementById("hm-proj-menu")!.hidden, proj().textContent, model.newTarget(), (stores().ui.getState() as any).homeProject]).toEqual([true, "api-server", "pa", "pa"]);
    // (Stage 10.3d, D484) the environment: the project's own (its settings), a pick for this tab's next session there only
    expect(env().textContent).toBe(tt("home.envHere"));
    await click(env());
    await click(document.querySelector('#hm-env-menu [data-key="worktree"]')!);
    expect([env().textContent, (stores().ui.getState() as any).homeEnv, localStorage.getItem("piayn.ownWorktree")]).toEqual([tt("home.envWorktree"), { pid: "pa", env: "worktree" }, null]);
    await click(proj());
    await click($$("#hm-proj-menu [role=menuitemradio]")[1]!);
    expect(env().textContent).toBe(tt("home.envHere")); // (another project: its own)
    await act(async () => { stores().list.setState({ projects: (stores().list.getState().projects as any[]).map((p) => (p.id === "pw" ? { ...p, worktree: { env: "worktree", set: true } } : p)) } as never); });
    expect(env().textContent).toBe(tt("home.envWorktree"));
    // a session open: neither shows, and the target is that session's (the pick is the home's only)
    await act(async () => { stores().session.setState({ sid: "1" } as never); });
    expect([document.getElementById("hm-proj"), document.getElementById("hm-env")]).toEqual([null, null]);
    await act(async () => { stores().session.setState({ sid: null } as never); stores().ui.setState({ homeEnv: null, homeProject: undefined } as never); });
  });

  test("(Stage 10.1c, R100 small 10) the board: no session or nothing waiting, one quiet line in Waiting for you", async () => {
    const { BoardView } = await import("../web/features/running/BoardView.tsx");
    setApi(async () => ({ sessions: [], schedules: [] }));
    await list([]);
    let r!: ReturnType<typeof W.render>;
    await act(async () => { r = W.render(<BoardView />); await new Promise((f) => setTimeout(f, 10)); });
    expect(r.container.querySelector('[data-col="needs"] .bv-quiet')?.textContent).toBe(tt("board.empty"));
    await list(ROWS.slice(3, 6));
    await act(async () => { await new Promise((f) => setTimeout(f, 10)); });
    expect(r.container.querySelector('[data-col="needs"] .bv-quiet')?.textContent).toBe(tt("home.quiet"));
    // (Stage 10.1c, mock d3) the question's and the failure's cards are the home's: its question and options, answered in
    // place; the failure's code line, View log and Summarize and send again
    setApi(async (path) => path === "/api/sessions/1/ask" ? { asks: [ASK] } : { sessions: [], schedules: [] });
    await list(ROWS.slice(0, 2));
    await W.waitFor(() => expect(r.container.querySelector('[data-col="needs"] .hm-ask[data-for="1"] .ask-card')).not.toBeNull());
    const ask = r.container.querySelector('[data-col="needs"] .hm-ask[data-for="1"] .ask-card'), fail = r.container.querySelector('[data-col="needs"] .hm-fail[data-for="2"]');
    expect([ask?.querySelector(".ask-question")?.textContent, fail?.querySelector(".hm-fail-l code")?.textContent, fail?.querySelector(".hm-compact")?.textContent, fail?.querySelector(".hm-log")?.textContent])
      .toEqual([ASK.questions[0]!.question, "context_length_exceeded", tt("runfail.compactRetry"), tt("home.viewLog")]);
    r.unmount();
  });

  test("a limit's row: Retry now (POST /limit)", async () => {
    await list(ROWS);
    const row = () => document.querySelector<HTMLElement>('#hm-needs .hm-row[data-id="3"]')!;
    await W.waitFor(() => expect(row()).not.toBeNull());
    expect(row().querySelector(".hm-s2")!.textContent).toBe(tt("home.limited"));
    posts.length = 0;
    await click(row().querySelector(".hm-retry-now")!);
    expect(posts).toEqual([["/api/sessions/3/limit", {}]]);
  });

  test("(Stage 10.8i, D536, P-a) a running row's newest step under its line (its newest ended one; a linked row's child's, by name); GET /api/running only while a running row shows", async () => {
    const asked: string[] = [];
    const running = { now: NOW, schedules: [], sessions: [
      { id: "4", title: "Login form", busy: true, steps: [{ tool: "read", arg: "src/a.ts", s: "ok", lines: 9 }, { tool: "bash", arg: "bun test src/login", s: "fail", exit: 1, pass: 12, failed: 2 }, { tool: "bash", arg: "bun run lint", s: "run" }] },
      { id: "9", title: "Lead", linked: true, agentSteps: [{ name: "w1", step: { tool: "edit", arg: "a.md", s: "ok", add: 3, del: 1 } }] },
    ] };
    setApi(async (path) => { asked.push(path); if (path === "/api/running") return running; throw new Error("HTTP 404"); });
    // no running row: nothing asked
    await list([ROWS[4], ROWS[5]]);
    await act(async () => { await new Promise((f) => setTimeout(f, 20)); });
    expect(asked.filter((p) => p === "/api/running")).toEqual([]);
    await list([...ROWS.slice(3, 6), { id: "9", title: "Lead", projectId: "pa", updatedAt: NOW - 5_000, linkedBusy: true }]);
    const step = (id: string) => document.querySelector<HTMLElement>(`#hm-running [data-id="${id}"] .hm-step`);
    await W.waitFor(() => expect(step("4")).not.toBeNull());
    const parts = (n: HTMLElement) => [...n.children].map((c) => c.textContent);
    expect([parts(step("4")!), step("4")!.querySelectorAll(".st-fail").length, step("4")!.getAttribute("aria-label"), document.querySelector('#hm-running [data-id="4"] .hm-s2')!.textContent])
      .toEqual([["bash", "bun test src/login", tt("board.r.fail", { count: 2 })], 1, `bash bun test src/login, ${[tt("board.r.fail", { count: 2 }), tt("board.r.pass", { count: 12 }), tt("board.r.exit", { code: 1 })].join(" · ")}`, "Running the linter"]);
    await W.waitFor(() => expect(step("9")).not.toBeNull());
    expect([parts(step("9")!), step("9")!.querySelector(".a")!.textContent, step("9")!.querySelectorAll(".st-fail").length]).toEqual([["w1", "edit", "a.md", "+3 −1"], "+3", 0]);
    expect(asked.filter((p) => p === "/api/running").length).toBe(1);
    // no running row again: the next ask's timer stopped (none within the 5 s it would wait)
    await list([ROWS[4], ROWS[5]]);
    expect(document.querySelector("#hm-running")).toBeNull();
  });

  test("(Stage 11.5e) a session that starts working while the board shows: its steps asked for at once, not at the idle board's next 15 s ask", async () => {
    const { BoardView } = await import("../web/features/running/BoardView.tsx");
    let answer: any = { now: NOW, schedules: [], sessions: [] };
    const asked: number[] = [];
    setApi(async (path) => { if (path === "/api/running") { asked.push(Date.now()); return answer; } throw new Error("HTTP 404"); });
    await list([ROWS[4], ROWS[5]]);
    let r!: ReturnType<typeof W.render>;
    await act(async () => { r = W.render(<BoardView />); await new Promise((f) => setTimeout(f, 20)); });
    expect(asked.length).toBe(1);
    answer = { now: NOW, schedules: [], sessions: [{ id: "4", title: "Login form", busy: true, steps: [{ tool: "bash", arg: "bun test src/login", s: "fail", exit: 1, pass: 12, failed: 2 }, { tool: "bash", arg: "bun run lint", s: "run" }] }] };
    const at = Date.now();
    await list([ROWS[3], ROWS[4], ROWS[5]]); // (the `sessions` event: row 4 busy)
    const steps = () => r.container.querySelectorAll('.bv-col[data-col="running"] .bv-step');
    await W.waitFor(() => expect(steps().length).toBe(2), { timeout: 2000 });
    expect([asked.length, asked[1]! - at < 1500, steps()[0]!.getAttribute("data-s")]).toEqual([2, true, "fail"]);
    r.unmount();
  });
});
