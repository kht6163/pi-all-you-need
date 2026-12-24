// related: whole-tree web/features/cleanup/
// What a delete loses with a worktree and the archived sessions' cleanup (Stage 6.0k, D333; 6.0l, D334; React since
// Stage 8.2j, D418): web/features/cleanup in happy-dom with a fake api and a fake vanilla page (its hub, overlay
// registry, back stack, sheetOpener / focusBack). Replaces tests/ui-cleanup.test.ts (the lib's pieces moved with the
// feature; the fragment's source checks and its new Function runs became these). Chrome: tests/e2e.d/cleanup.ts.
// Run: bun test tests/web-cleanup.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { standInPage } from "./helpers/imports.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { missingKeys, withLocale } from "./helpers/source.ts";
import { mentions, names, tsFiles } from "./helpers/ast-names.ts";
import { cssSelectors } from "./helpers/css-rules.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, waitFor, render } = W;
const g = globalThis as any;

/** The fake vanilla page: what the feature registered and was asked. */
const page = {
  hooks: [] as [string, number][],
  hookFns: new Map<string, (...a: any[]) => any>(),
  overlays: [] as [string, Record<string, number>, () => void][],
  layers: [] as [string, () => void][],
  log: [] as unknown[][],
  current: "",
  project: undefined as string | undefined,
  deleting: null as string | null,
};
const app = document.createElement("div");
app.id = "app";
document.body.append(app);
const opener = document.createElement("button");
opener.id = "opener";
document.body.append(opener);
await standInPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.hookFns.set(`${name}:${order}`, fn); },
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  backStack: {
    open: (key: string, close: () => void) => { page.layers.push([key, close]); },
    close: async (key: string) => { page.layers = page.layers.filter(([k]) => k !== key); },
    has: (key: string) => page.layers.some(([k]) => k === key),
  },
  sheetOpener: () => { page.log.push(["sheetOpener"]); const a = document.activeElement; return a && a !== document.body ? a : null; },
  focusBack: (n: HTMLElement | null) => { page.log.push(["focusBack", n?.id]); n?.focus(); return !!n; },
  syncInert: () => page.log.push(["syncInert"]),
  renderConfirm: () => page.log.push(["renderConfirm"]),
  forgetSession: (id: string, render: boolean) => page.log.push(["forgetSession", id, render]),
  renderSessions: () => page.log.push(["renderSessions"]),
  refreshSessions: async () => { page.log.push(["refreshSessions"]); },
  projectById: (id: string) => (id === "p" ? { id: "p", path: "/x/proj", name: "proj" } : undefined),
  projects: () => [{ id: "p", path: "/x/proj", name: "proj" }, { id: "q", path: "/x/other", name: "other" }],
  currentProjectId: () => page.project,
  currentSession: () => page.current,
  setDeleting: (id: string | null) => { page.log.push(["setDeleting", id]); page.deleting = id; },
  deletingNow: () => page.deleting,
  leaveSettings: () => page.log.push(["leaveSettings"]),
});
afterAll(() => { setPage(null); });

const slots = await import("../web/core/slots.ts");
const { createElement } = await import("react");
const plan = await import("../web/features/cleanup/plan.ts");
const lines = await import("../web/features/cleanup/lines.ts");
const store = await import("../web/features/cleanup/store.ts");
await act(async () => { await import("../web/features/cleanup/index.ts"); });
await W.partsKept("layers"); // (Stage 8.9g: the sheet is a part of place "layers")
const { cleanup, openCleanup, closeCleanup } = store;

const LOSS = { branch: "piayn/7", loss: { changes: { count: 2 }, env: { count: 4, paths: [".env", "a/prod.env", "b/.env.local"] } } };
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const notes = () => [...document.querySelectorAll("#cu-body .cu-note")].map((p) => p.textContent);

describe("the plan's pieces (moved from web/lib/cleanup.ts)", () => {
  test("cleanupSessionLines: asking, failed, none, the folder note then the changes and the env files (or that they were not checked)", () => {
    expect(plan.cleanupSessionLines(undefined)).toEqual([["cf-note", "cleanup.wtChecking"]]);
    expect(plan.cleanupSessionLines(null)).toEqual([["cf-warn", "cleanup.wtUnknown"]]);
    expect(plan.cleanupSessionLines(false)).toEqual([]);
    expect(plan.cleanupSessionLines({ branch: "b", loss: { gone: true, changes: { count: 0 }, env: { count: 0, paths: [] } } })).toEqual([]);
    expect(plan.cleanupSessionLines(LOSS)).toEqual([
      ["cf-note", "cleanup.wtNote", { branch: "piayn/7" }],
      ["cf-warn", "cleanup.wtChanges", { count: 2 }],
      ["cf-warn", "cleanup.wtEnv", { count: 4, paths: ".env, a/prod.env, b/.env.local, …" }],
    ]);
    expect(plan.cleanupSessionLines({ branch: "b", loss: { changes: { count: 0 }, env: { count: 0, paths: [] } } })).toEqual([["cf-note", "cleanup.wtNote", { branch: "b" }]]);
    expect(plan.cleanupSessionLines({ branch: "b", loss: { changes: { count: 9, more: true }, env: null } })).toEqual([
      ["cf-note", "cleanup.wtNote", { branch: "b" }], ["cf-warn", "cleanup.wtChangesMore", { count: 9 }], ["cf-warn", "cleanup.wtEnvUnknown"],
    ]);
    expect(plan.cleanupSessionLines({ branch: "b", loss: { changes: null, env: { count: 1, paths: [".env"] } } })).toEqual([
      ["cf-note", "cleanup.wtNote", { branch: "b" }], ["cf-warn", "cleanup.wtChangesUnknown"], ["cf-warn", "cleanup.wtEnv", { count: 1, paths: ".env" }],
    ]);
    // (Stage 11.9p, D596) the worktrees inside it: clean ones go with it; one with something to lose (or not checked) may keep the folder
    const nested = (n: object) => plan.cleanupSessionLines({ branch: "b", loss: { changes: { count: 0 }, env: { count: 0, paths: [] }, nested: n } }).slice(1);
    expect(nested({ count: 0, changes: 0, env: 0, unknown: 0, locked: 0 })).toEqual([]);
    expect(nested({ count: 2, changes: 0, env: 0, unknown: 0, locked: 0 })).toEqual([["cf-note", "cleanup.wtNested", { count: 2 }]]);
    // (Stage 13.1n) the ones the session made (made): with something to lose their own line, clean ones counted with the
    // others. (Stage 13.1u) The finish looks again days later: what the folder itself would lose is said whatever is
    // inside it (one not checked too), one with something to lose is a condition, and no answer gives more lines than slots
    const NONE = { count: 0, changes: 0, env: 0, unknown: 0, locked: 0 }, BAD = [{ changes: 1 }, { env: 1 }, { unknown: 1 }];
    const HELD = ["cf-warn", "cleanup.wtNestedHeld"], MADE = ["cf-warn", "cleanup.wtNestedMade", { count: 2 }], CLEAN = (count: number) => ["cf-note", "cleanup.wtNested", { count }];
    for (const loss of [LOSS.loss, { changes: null, env: null }]) {
      const own = plan.cleanupSessionLines({ ...LOSS, loss });
      expect(own.length).toBe(3);
      const all = (n: object) => plan.cleanupSessionLines({ ...LOSS, loss: { ...loss, nested: { ...NONE, ...n } } }) as unknown[];
      for (const bad of [...BAD, { locked: 1 }]) {
        expect(all({ count: 1, ...bad })).toEqual([...own, HELD]);
        expect(all({ count: 1, ...bad, made: { ...NONE, count: 2 } })).toEqual([...own, CLEAN(2), HELD]);
        expect(all({ count: 1, ...bad, made: { ...NONE, count: 2, changes: 1 } })).toEqual([...own, MADE, HELD]);
      }
      for (const bad of BAD) expect(all({ made: { ...NONE, count: 2, ...bad } })).toEqual([...own, MADE]);
      expect(all({ count: 1, made: { ...NONE, count: 2, locked: 1 } })).toEqual([...own, CLEAN(3)]);
      expect(all({ count: 1, made: { ...NONE, count: 2, changes: 1 } })).toEqual([...own, MADE, CLEAN(1)]);
      expect(all({ count: 1, made: { ...NONE, count: 2, changes: 1 } }).length).toBe(store.DELETE_LINES); // (the most: a slot each)
    }
    for (const k of ["cleanup.wtNested", "cleanup.wtNestedHeld", "cleanup.wtNestedMade", "err.nested_worktrees"]) expect(tt(k, { count: 2 })).not.toBe(k);
  });
  test("cleanupTotalLines: asking, failed, no worktree, the folders then changes, env files and the ones not checked", () => {
    expect(plan.cleanupTotalLines(undefined)).toEqual([["cf-note", "cleanup.totalChecking"]]);
    expect(plan.cleanupTotalLines(null)).toEqual([["cf-warn", "cleanup.totalFailed"]]);
    expect(plan.cleanupTotalLines({ worktrees: 0, changes: 0, env: 0, unknown: 0 })).toEqual([]);
    expect(plan.cleanupTotalLines({ worktrees: 3, changes: 0, env: 0, unknown: 0 })).toEqual([["cf-note", "cleanup.total", { count: 3 }]]);
    expect(plan.cleanupTotalLines({ worktrees: 3, changes: 5, changesMore: true, env: 2, unknown: 1 })).toEqual([
      ["cf-note", "cleanup.total", { count: 3 }], ["cf-warn", "cleanup.totalChangesMore", { count: 5 }], ["cf-warn", "cleanup.totalEnv", { count: 2 }], ["cf-warn", "cleanup.totalUnknown", { count: 1 }],
    ]);
    // (Stage 13.2a) another worktree inside one: a condition; its SSH host not connected: only what stays there
    expect(plan.cleanupTotalLines({ worktrees: 1, changes: 0, env: 0, unknown: 0, nested: true })).toEqual([["cf-note", "cleanup.total", { count: 1 }], ["cf-note", "cleanup.totalNested"]]);
    expect(plan.cleanupTotalLines({ worktrees: 2, changes: 0, env: 0, unknown: 2, offline: true })).toEqual([["cf-warn", "cleanup.totalOffline"]]);
  });
  const PLAN = {
    days: 30, more: true,
    sessions: [
      { id: "3", title: "a", projectId: "p", updatedAt: 1, worktree: { branch: "piayn/3", bytes: 2048, loss: { changes: { count: 2 }, env: { count: 1, paths: [".env"] } } } },
      { id: "4", title: "b", projectId: "p", updatedAt: 2 },
      { id: "5", title: "c", projectId: "p", updatedAt: 3, worktree: { branch: "piayn/5", bytes: null, loss: null } },
      { id: "6", title: "d", projectId: "p", updatedAt: 4, worktree: { branch: "piayn/6", bytes: null, loss: { gone: true, changes: { count: 0 }, env: { count: 0, paths: [] } } } },
      { bad: 1 },
    ],
    totals: { sessions: 4, worktrees: 3, changes: 2, env: 1, unknown: 1, bytes: 2048, bytesUnknown: 1 },
  };
  test("cleanupPlanView, cleanupRowMarks, cleanupBatches and the ages offered", () => {
    const v = plan.cleanupPlanView(PLAN);
    expect([v.ids, v.worktreeIds, v.bytes, v.bytesUnknown, v.more, v.totals]).toEqual([["3", "4", "5", "6"], ["3", "5", "6"], 2048, 1, true, { worktrees: 3, changes: 2, changesMore: false, env: 1, unknown: 1 }]);
    for (const bad of [null, {}, { sessions: "x", totals: { bytes: -1 } }]) expect([plan.cleanupPlanView(bad).ids, plan.cleanupPlanView(bad).bytes]).toEqual([[], 0]);
    expect(PLAN.sessions.map((s) => plan.cleanupRowMarks(s))).toEqual([
      [["cu-warn", "cleanup.rowChanges", { count: 2 }], ["cu-warn", "cleanup.rowEnv", { count: 1 }]], [], [["cu-warn", "cleanup.rowUnknown"]], [], [],
    ]);
    const ids = Array.from({ length: 23 }, (_, i) => String(i));
    expect([plan.CLEANUP_BATCH, plan.cleanupBatches(ids).map((b) => b.length), plan.cleanupBatches(ids).flat()]).toEqual([10, [10, 10, 3], ids]);
    expect([plan.CLEANUP_AGES, plan.CLEANUP_AGE_FIRST, plan.cleanupBatches([])]).toEqual([[7, 30, 90, 0], 30, []]);
  });
});

describe("a delete's lines (hook deleteConfirm 6) and a project's (web/features/projects imports them)", () => {
  /** What removeSession does with the handler: the added values, each raced with 1.5 s, then each a line or none. */
  async function confirm(s: unknown, order = 6) {
    const more: Promise<any>[] = [];
    page.hookFns.get(`deleteConfirm:${order}`)!(s, (p: Promise<any>) => { more.push(p); });
    const fs = await Promise.all(more.map((p) => Promise.race([p, Bun.sleep(1500)])));
    return { lines: () => fs.filter((f) => typeof f === "function").map((f) => f()).filter(Array.isArray), slots: more.length };
  }
  const redraws = () => page.log.filter((l) => l[0] === "renderConfirm").length;
  test("a session without its own worktree asks nothing and adds nothing", async () => {
    W.fakeApi({});
    expect((await confirm({ id: "3", title: "t" })).slots).toBe(0);
    expect((await confirm({ id: "3", worktree: {} })).slots).toBe(0);
    expect(W.calls).toEqual([]);
  });
  test("an answer in time: a slot for every line, the lines at once (the empty ones none); the confirmation drawn again harmlessly", async () => {
    W.fakeApi({ "/api/sessions/7/worktree": LOSS, "/api/sessions/8/worktree": { branch: "piayn/8", loss: { changes: { count: 0 }, env: { count: 0, paths: [] } } } });
    const c = await confirm({ id: "7", worktree: { branch: "piayn/7" } });
    expect([W.calls, c.slots]).toEqual([["/api/sessions/7/worktree"], store.DELETE_LINES]);
    expect(c.lines()).toEqual([
      ["cf-note", tt("cleanup.wtNote", { branch: "piayn/7" })], ["cf-warn", tt("cleanup.wtChanges", { count: 2 })], ["cf-warn", tt("cleanup.wtEnv", { count: 4, paths: ".env, a/prod.env, b/.env.local, …" })],
    ]);
    expect((await confirm({ id: "8", worktree: { branch: "piayn/8" } })).lines()).toEqual([["cf-note", tt("cleanup.wtNote", { branch: "piayn/8" })]]);
    // (Stage 13.1n) every line has its slot (the worktrees inside it were cut: three slots); the line of how many go (39)
    // counts them all (Stage 13.1u: none taken as staying)
    const nested = (n: object) => ({ branch: "piayn/9", loss: { ...LOSS.loss, nested: { count: 1, changes: 0, env: 0, unknown: 0, locked: 0, ...n } } });
    const texts = async (n: object, count: object) => {
      W.fakeApi({ "/api/sessions/9/worktree": nested(n), "/api/cleanup/session-worktrees?id=9": { own: 1, made: 0, children: { own: 0, made: 0 }, members: [], ...count } });
      const s = { id: "9", worktree: { branch: "piayn/9" } }, a = await confirm(s), b = await confirm(s, 39);
      return [...a.lines(), ...b.lines()].map((l: string[]) => l[1]);
    };
    const own = [tt("cleanup.wtNote", { branch: "piayn/9" }), tt("cleanup.wtChanges", { count: 2 }), tt("cleanup.wtEnv", { count: 4, paths: ".env, a/prod.env, b/.env.local, …" })];
    const made = { made: { count: 2, changes: 1, env: 0, unknown: 0, locked: 0 } }, three = tt("cleanup.deleteWorktreesMade", { count: 3, made: 2 });
    expect(await texts({}, {})).toEqual([...own, tt("cleanup.wtNested", { count: 1 }), tt("cleanup.deleteWorktrees", { count: 1 })]);
    expect(await texts(made, { made: 2 })).toEqual([...own, tt("cleanup.wtNestedMade", { count: 2 }), tt("cleanup.wtNested", { count: 1 }), three]);
    expect(await texts({ unknown: 1 }, {})).toEqual([...own, tt("cleanup.wtNestedHeld"), tt("cleanup.deleteWorktrees", { count: 1 })]);
    expect(await texts({ changes: 1, ...made }, { made: 2 })).toEqual([...own, tt("cleanup.wtNestedMade", { count: 2 }), tt("cleanup.wtNestedHeld"), three]);
  });
  test("a late answer: the confirmation opens with \"checking\" after the short wait, and the answer draws it again with the lines", async () => {
    let done!: (v: unknown) => void;
    W.fakeApi({ "/api/sessions/7/worktree": () => new Promise((r) => { done = r; }) });
    const before = redraws();
    const c = await confirm({ id: "7", worktree: { branch: "piayn/7" } });
    expect([c.lines(), redraws() - before]).toEqual([[["cf-note", tt("cleanup.wtChecking")]], 0]);
    done(LOSS);
    await Bun.sleep(0);
    expect(redraws() - before).toBe(1);
    expect(c.lines().map((l: string[]) => l[1])).toEqual([tt("cleanup.wtNote", { branch: "piayn/7" }), tt("cleanup.wtChanges", { count: 2 }), tt("cleanup.wtEnv", { count: 4, paths: ".env, a/prod.env, b/.env.local, …" })]);
    expect(lines.CLEANUP_WAIT_MS).toBeLessThan(1500); // (deleteConfirm's own limit: the slots are always in time)
  });
  test("a failed look warns that it could not check; no worktree after all (no_worktree) adds nothing", async () => {
    W.fakeApi({ "/api/sessions/7/worktree": Object.assign(new Error("down"), { code: "project_unavailable" }) });
    expect((await confirm({ id: "7", worktree: { branch: "b" } })).lines()).toEqual([["cf-warn", tt("cleanup.wtUnknown")]]);
    W.fakeApi({ "/api/sessions/7/worktree": Object.assign(new Error("none"), { code: "no_worktree" }) });
    expect((await confirm({ id: "7", worktree: { branch: "b" } })).lines()).toEqual([]);
  });
  // (Stage 12.9c, D662) hook deleteConfirm 39: how many worktrees go at the trash's end (GET /api/cleanup/session-worktrees:
  // its own, the ones its commands made, its children's; its team members' only those GET /team says go: inWorktree) —
  // forced, uncommitted changes too (the user's decision Q1); no line when none
  test("(Stage 12.9c) the worktrees a delete takes along: one line with how many (the agents' made ones apart), none when none", async () => {
    const Z = { own: 0, made: 0, children: { own: 0, made: 0 }, members: [] };
    W.fakeApi({
      "/api/cleanup/session-worktrees?id=7": { own: 1, made: 2, children: { own: 0, made: 1 }, members: [{ id: "20", own: 0, made: 1 }, { id: "21", own: 1, made: 5 }] },
      "/api/sessions/7/team": { role: "lead", members: [{ name: "a", id: "20", inWorktree: true }, { name: "b", id: "21", inWorktree: false }] },
      "/api/cleanup/session-worktrees?id=8": { ...Z, own: 1 },
      "/api/cleanup/session-worktrees?id=9": Z,
      "/api/cleanup/session-worktrees?id=10": Object.assign(new Error("down"), { code: "no_such_session" }),
    });
    const c = await confirm({ id: "7", title: "t" }, 39);
    expect([c.slots, c.lines()]).toEqual([1, [["cf-warn", tt("cleanup.deleteWorktreesMade", { count: 5, made: 4 })]]]);
    expect(W.calls).toEqual(["/api/cleanup/session-worktrees?id=7", "/api/sessions/7/team"]);
    expect((await confirm({ id: "8" }, 39)).lines()).toEqual([["cf-warn", tt("cleanup.deleteWorktrees", { count: 1 })]]);
    for (const id of ["9", "10"]) expect((await confirm({ id }, 39)).lines()).toEqual([]);
    expect(W.calls.filter((x: string) => x.includes("/team"))).toEqual(["/api/sessions/7/team"]); // (no member: no GET /team)
    for (const l of ["ko", "en"]) withLocale(l, () => {
      for (const k of ["cleanup.deleteWorktrees", "cleanup.deleteWorktreesMade"]) {
        const x = tt(k, { count: 5, made: 4 });
        expect([l, k, x.includes("5"), k.endsWith("Made") ? x.includes("4") : true, /정리 시트|cleanup sheet/i.test(x)]).toEqual([l, k, true, true, false]);
      }
    });
    withLocale("ko", () => expect(tt("cleanup.deleteWorktreesMade", { count: 5, made: 4 })).toBe("워크트리 5개(에이전트가 만든 4개)는 휴지통 기간이 끝나면 지워져요(그 안에서 일하는 세션이 있으면 그때까지 남아요). 커밋 안 한 변경도 함께 지워지고, 그 브랜치에만 있는 커밋이 있는 브랜치는 남아요. 지금 지우려면 휴지통에서 영구 삭제하세요."));
  });
  test("a project's look: GET /api/cleanup/worktrees?project=, its lines drawn again when it answers; given to the vanilla page by name", async () => {
    let done!: (v: unknown) => void;
    W.fakeApi({ "/api/cleanup/worktrees?project=p1": () => new Promise((r) => { done = r; }) });
    const P = await import("../web/features/cleanup/lines.ts") as any; // (Stage 8.9i: web/features/projects imports ./lines.ts; nothing exposed)
    const ex = (await import("../web/core/test-window.ts")).exposed();
    expect(["cleanupProjectAsk", "cleanupSoon", "cleanupProjectLines"].map((n) => [n in ex, typeof P[n]])).toEqual([[false, "function"], [false, "function"], [false, "function"]]);
    const me = P.cleanupProjectAsk("p1");
    expect([W.calls, P.cleanupProjectLines(me)]).toEqual([["/api/cleanup/worktrees?project=p1"], [["cf-note", tt("cleanup.totalChecking")]]]);
    const before = redraws();
    done({ worktrees: 2, changes: 1, env: 0, unknown: 0, made: 1 });
    await me.done;
    expect([redraws() - before, P.cleanupProjectLines(me)]).toEqual([1, [["cf-note", tt("cleanup.total", { count: 2 })], ["cf-note", tt("cleanup.totalMade", { count: 1 })], ["cf-warn", tt("cleanup.totalChanges", { count: 1 })]]]);
  });
});

describe("the archived sessions' cleanup sheet (React)", () => {
  const S = (id: string, wt?: unknown) => ({ id, title: `t${id}`, projectId: "p", updatedAt: Date.now() - 86_400_000 * 40, ...(wt ? { worktree: wt } : {}) });
  const PLAN2 = {
    sessions: [S("3", { branch: "piayn/3", bytes: 2048, loss: { changes: { count: 2 }, env: { count: 1, paths: [".env"] } } }), S("4", { branch: "piayn/4", bytes: 1024, loss: { changes: { count: 0 }, env: { count: 0, paths: [] } } })],
    totals: { sessions: 2, worktrees: 2, changes: 2, env: 1, unknown: 0, bytes: 3072 },
  };
  const close = () => act(() => closeCleanup(false));

  test("its ways in and its layer: hooks deleteConfirm 6 and 39, launcher 86, Settings > Projects' part 26; the overlay's occasions as before; the frame always in the body, hidden", () => {
    expect(page.hooks.filter(([n]) => ["deleteConfirm", "settingsTab", "launcher"].includes(n))).toEqual([["deleteConfirm", 6], ["deleteConfirm", 39], ["launcher", 86]]);
    expect(slots.list("settingsProjects").map((c) => c.order)).toEqual([26]); // (a slot part of the tab since Stage 8.5k)
    expect(page.overlays.map(([n, o]) => [n, o])).toEqual([["cleanup", { login: 86, hashchange: 46, "open:overlay": 46, "open:launcher": 56, "open:settings": 56, settings: 66 }]]);
    const box = $("cu-sheet");
    expect([box.parentElement, box.className, box.hidden]).toEqual([document.body, "confirm cu-board", true]);
    const panel = box.querySelector(".cf-panel")!;
    expect([panel.tagName, panel.className, panel.getAttribute("role"), panel.getAttribute("aria-modal"), panel.getAttribute("aria-labelledby"), panel.getAttribute("tabindex"), panel.childNodes.length])
      .toEqual(["SECTION", "cf-panel cu-pnl", "dialog", "true", "cu-title", "-1", 0]);
  });

  test("Settings > Projects: the card under the project list (once), its button opens the sheet; the launcher's item leaves settings and opens it", async () => {
    // (the tab draws its slot's parts after the project list: tests/web-projects.test.tsx)
    const part = slots.list<{ args: unknown[] }>("settingsProjects")[0]!;
    const view = render(createElement(part.Component, { args: [] }));
    try {
      const card = $("cu-card");
      expect([document.querySelectorAll("#cu-card").length, card.tagName, card.className, card.getAttribute("aria-labelledby")]).toEqual([1, "SECTION", "card st-card cu-card", "cu-card-title"]);
      await waitFor(() => expect($("cu-card-title").textContent).toBe(tt("cleanup.cardTitle")));
      expect([card.querySelector(".cu-card-hint")!.textContent, $("cu-open").textContent]).toEqual([tt("cleanup.cardHint"), tt("cleanup.open")]);
      W.fakeApi({ "/api/cleanup?days=30": { sessions: [], totals: {} } });
      await act(async () => { $("cu-open").click(); });
      expect(cleanup.getState().open).toBe(true);
      close();
      let item: any;
      page.hookFns.get("launcher:86")!({ act: (label: string, icon: string, run: () => void, more: object) => { item = { label, icon, run, more }; } });
      expect([item.label, item.icon]).toEqual([tt("cleanup.title"), "archive"]);
      await act(async () => item.run());
      expect([cleanup.getState().open, page.log.some((l) => l[0] === "leaveSettings")]).toEqual([true, true]);
      close();
    } finally { view.unmount(); }
  });

  test("opens as a back-stack layer with #app inert, on 30 days: none; any age: the rows with their marks, the totals' warnings", async () => {
    W.fakeApi({ "/api/cleanup?days=30": { sessions: [], totals: {} }, "/api/cleanup?days=0": PLAN2 });
    opener.focus();
    page.log.length = 0;
    await act(async () => openCleanup());
    expect([$("cu-sheet").hidden, app.inert, page.layers.map(([k]) => k), page.log[0]]).toEqual([false, true, ["cleanup"], ["sheetOpener"]]);
    await waitFor(() => expect(notes()).toEqual([tt("cleanup.none")]));
    expect([$("cu-title").textContent, $("cu-lead").textContent, $("cu-close").getAttribute("aria-label"), document.activeElement?.className]).toEqual([tt("cleanup.title"), tt("cleanup.lead"), tt("cleanup.close"), "cf-panel cu-pnl"]);
    expect([...document.querySelectorAll('#cu-body .cu-age [role="radio"]')].map((b) => [b.getAttribute("data-ui-key"), b.getAttribute("aria-checked")])).toEqual([["cu-days:7", "false"], ["cu-days:30", "true"], ["cu-days:90", "false"], ["cu-days:0", "false"]]);
    await act(async () => { (document.querySelector('#cu-body [data-ui-key="cu-days:0"]') as HTMLElement).click(); });
    await waitFor(() => expect(document.querySelectorAll("#cu-body .cu-row").length).toBe(2));
    expect([...document.querySelectorAll("#cu-body .cu-row")].map((r) => (r as HTMLElement).dataset.id)).toEqual(["3", "4"]);
    expect([...document.querySelectorAll('#cu-body .cu-row[data-id="3"] .cu-badge')].map((b) => [b.className, b.textContent])).toEqual([["cu-badge cu-warn", tt("cleanup.rowChanges", { count: 2 })], ["cu-badge cu-warn", tt("cleanup.rowEnv", { count: 1 })]]);
    expect(document.querySelector('#cu-body .cu-row[data-id="3"] .cu-meta')!.textContent!.startsWith("proj · ")).toBe(true);
    for (const want of [tt("cleanup.summary", { count: 2 }), tt("cleanup.totalChanges", { count: 2 }), tt("cleanup.totalEnv", { count: 1 })]) expect([want, notes().includes(want)]).toEqual([want, true]);
    expect(W.calls).toEqual(["/api/cleanup?days=30", "/api/cleanup?days=0"]);
    close();
    expect([$("cu-sheet").hidden, app.inert, page.layers.length, document.querySelector("#cu-sheet .cf-panel")!.childNodes.length]).toEqual([true, false, 0, 0]);
  });

  test("Remove worktrees asks in the sheet (Cancel focused); Esc goes back to the list (its button focused); yes runs in batches of 10, then the plan again", async () => {
    const many = { sessions: Array.from({ length: 12 }, (_, i) => S(String(10 + i), { branch: `b${i}`, bytes: 1, loss: { changes: { count: 0 }, env: { count: 0, paths: [] } } })), totals: { worktrees: 12, bytes: 12 } };
    let after = false;
    W.fakeApi({
      "/api/cleanup?days=30": () => (after ? { sessions: [], totals: {} } : many),
      "/api/cleanup": () => { after = true; return { done: [], stayed: [] }; },
    });
    const real = W.calls;
    await act(async () => openCleanup());
    await waitFor(() => expect(document.querySelectorAll("#cu-body .cu-row").length).toBe(12));
    await act(async () => { (document.querySelector('#cu-body [data-cu="worktrees"]') as HTMLElement).click(); });
    expect([!!document.querySelector("#cu-body .cu-ask"), document.activeElement?.id]).toEqual([true, "cu-no"]);
    expect(document.querySelector("#cu-body .cu-ask")!.textContent!.includes(tt("cleanup.total", { count: 12 }))).toBe(true);
    // the age choice waits while the question shows
    expect([...document.querySelectorAll('#cu-body [role="radio"]')].every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    await act(async () => { $("cu-sheet").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect([!!document.querySelector("#cu-body .cu-ask"), $("cu-sheet").hidden, (document.activeElement as HTMLElement)?.dataset.cu]).toEqual([false, false, "worktrees"]);
    await act(async () => { (document.querySelector('#cu-body [data-cu="worktrees"]') as HTMLElement).click(); });
    await act(async () => { (document.querySelector('#cu-body [data-cu="yes"]') as HTMLElement).click(); });
    await waitFor(() => expect(notes()).toContain(tt("cleanup.doneWorktrees", { count: 0 })));
    expect(real.filter((p) => p === "/api/cleanup").length).toBe(2); // 12 sessions: two requests
    expect(notes()).toContain(tt("cleanup.none"));
    expect(page.log.some((l) => l[0] === "refreshSessions")).toBe(true);
    close();
  });

  test("Delete sessions: the open session among them is marked as this tab's delete; the deleted ones leave the lists; a run is not left by Esc or the backdrop, Back closes it", async () => {
    let release!: () => void;
    W.fakeApi({
      "/api/cleanup?days=30": PLAN2,
      "/api/cleanup": () => new Promise((r) => { release = () => r({ done: ["3", "4"], stayed: [] }); }),
    });
    page.current = "4";
    page.log.length = 0;
    await act(async () => openCleanup());
    await waitFor(() => expect(document.querySelectorAll("#cu-body .cu-row").length).toBe(2));
    await act(async () => { (document.querySelector('#cu-body [data-cu="sessions"]') as HTMLElement).click(); });
    expect(document.querySelector("#cu-body .cu-ask")!.textContent!.includes(tt("cleanup.askSessions", { count: 2 }))).toBe(true);
    await act(async () => { (document.querySelector('#cu-body [data-cu="yes"]') as HTMLElement).click(); });
    expect([page.deleting, notes().includes(tt("cleanup.running", { done: 0, total: 2 }))]).toEqual(["4", true]);
    await act(async () => { $("cu-sheet").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); (document.querySelector("#cu-sheet .cf-backdrop") as HTMLElement).click(); });
    expect($("cu-sheet").hidden).toBe(false);
    await act(async () => { release(); });
    await waitFor(() => expect(notes()).toContain(tt("cleanup.doneSessions", { count: 2 })));
    expect(page.deleting).toBe(null);
    expect(page.log.filter((l) => l[0] === "forgetSession" || l[0] === "renderSessions")).toEqual([["forgetSession", "3", false], ["forgetSession", "4", false], ["renderSessions"]]);
    page.current = "";
    // Back: the layer's close (the focus back to where it was opened from)
    opener.focus();
    await act(async () => { closeCleanup(false); });
    await act(async () => openCleanup());
    page.log.length = 0;
    await act(async () => { page.layers.find(([k]) => k === "cleanup")![1](); });
    expect([$("cu-sheet").hidden, page.log.filter((l) => l[0] === "focusBack" || l[0] === "syncInert")]).toEqual([true, [["syncInert"], ["focusBack", "opener"]]]);
  });

  test("(Stage 11.2d, D568) the sessions without their parent: the card counts them and opens the sheet on them; their rows and marks; to the trash (not those at work), then the plan again", async () => {
    const { setApi } = await import("../web/core/api.ts");
    const O = (id: string, more: Record<string, unknown>) => ({ id, title: `o${id}`, projectId: "p", updatedAt: Date.now() - 60_000, ...more });
    const PLAN = { sessions: [O("8", { kind: "member", why: "parent_deleted", name: "rev", parent: { id: "5", title: "Lead", trash: true } }), O("9", { kind: "subagent", why: "parent_deleted", parent: { id: "6" }, busy: true }), O("10", { kind: "member", why: "team_ended", name: "w", parent: { id: "7", title: "L2" } })], more: false };
    const posts: [string, string | undefined][] = [];
    let after = false;
    setApi(async (path, init) => {
      if (path === "/api/cleanup/orphans" && init?.method === "POST") { posts.push([path, init.body as string]); after = true; return { done: ["8", "10"], stayed: [] }; }
      if (path === "/api/cleanup/orphans") return after ? { sessions: [], more: false } : PLAN;
      if (path === "/api/cleanup?days=30") return { sessions: [], totals: {} };
      throw new Error("HTTP 404");
    });
    // the card: how many, and its own button
    const part = slots.list<{ args: unknown[] }>("settingsProjects")[0]!;
    const view = render(createElement(part.Component, { args: [] }));
    try {
      await waitFor(() => expect($("cu-orphans-hint").textContent).toBe(tt("cleanup.cardOrphans", { count: 3 })));
      await act(async () => { $("cu-open-orphans").click(); });
    } finally { view.unmount(); }
    expect([cleanup.getState().open, cleanup.getState().kind]).toEqual([true, "orphans"]);
    await waitFor(() => expect(document.querySelectorAll("#cu-body .cu-row").length).toBe(3));
    expect([$("cu-title").textContent, $("cu-lead").textContent, !!document.querySelector("#cu-body .cu-age")]).toEqual([tt("cleanup.orphansTitle"), tt("cleanup.orphansLead"), false]);
    expect([...document.querySelectorAll('#cu-body [data-ui-key^="cu-kind"]')].map((b) => [b.getAttribute("data-ui-key"), b.getAttribute("aria-checked")])).toEqual([["cu-kind:archived", "false"], ["cu-kind:orphans", "true"], ["cu-kind:git", "false"], ["cu-kind:tmp", "false"]]); // (Stage 11.9z: the third kind; 12.1v: the fourth)
    const row = (id: string) => document.querySelector(`#cu-body .cu-row[data-id="${id}"]`)!;
    expect(row("8").querySelector(".cu-meta")!.textContent!.startsWith(`${tt("cleanup.orphanMember", { name: "rev", parent: "Lead" })} · proj · `)).toBe(true);
    expect(row("9").querySelector(".cu-meta")!.textContent!.startsWith(tt("cleanup.orphanSubagent", { parent: "#6" }))).toBe(true);
    expect([8, 9, 10].map((id) => [...row(String(id)).querySelectorAll(".cu-badge")].map((b) => b.textContent))).toEqual([[tt("cleanup.orphanInTrash")], [tt("cleanup.orphanBusy")], [tt("cleanup.orphanEnded")]]);
    for (const want of [tt("cleanup.orphansSummary", { count: 3 }), tt("cleanup.orphansBusy", { count: 1 })]) expect([want, notes().includes(want)]).toEqual([want, true]);
    expect((document.querySelector('#cu-body [data-cu="orphans"]') as HTMLElement).textContent).toBe(tt("cleanup.orphansDelete", { count: 2 }));
    await act(async () => { (document.querySelector('#cu-body [data-cu="orphans"]') as HTMLElement).click(); });
    expect([document.activeElement?.id, document.querySelector("#cu-body .cu-ask")!.textContent!.includes(tt("cleanup.askOrphans", { count: 2 }))]).toEqual(["cu-no", true]);
    page.log.length = 0;
    await act(async () => { (document.querySelector('#cu-body [data-cu="yes"]') as HTMLElement).click(); });
    await waitFor(() => expect(notes()).toContain(tt("cleanup.doneOrphans", { count: 2 })));
    expect(posts).toEqual([["/api/cleanup/orphans", JSON.stringify({ ids: ["8", "10"] })]]);
    expect(notes()).toContain(tt("cleanup.orphansNone"));
    expect(page.log.filter((l) => l[0] === "forgetSession")).toEqual([["forgetSession", "8", false], ["forgetSession", "10", false]]);
    // the other kind: the archived sessions' plan, the age choice back
    await act(async () => { (document.querySelector('#cu-body [data-ui-key="cu-kind:archived"]') as HTMLElement).click(); });
    await waitFor(() => expect(notes()).toEqual([tt("cleanup.none")]));
    expect([$("cu-title").textContent, !!document.querySelector("#cu-body .cu-age")]).toEqual([tt("cleanup.title"), true]);
    close();
  });

  test("a failed plan says so (the request's error in words); a sign-out says nothing", async () => {
    W.fakeApi({ "/api/cleanup?days=30": Object.assign(new Error("boom"), { code: "project_unavailable" }) });
    await act(async () => openCleanup());
    await waitFor(() => expect(document.querySelector("#cu-body .cu-error")).not.toBeNull());
    expect(document.querySelector("#cu-body .cu-error")!.textContent).toBe(tt("cleanup.loadFailed", { error: W.lib.requestErrorText("project_unavailable", "boom") }));
    close();
    W.fakeApi({ "/api/cleanup?days=30": new Error("unauthorized") });
    await act(async () => openCleanup());
    await act(async () => {});
    expect(notes()).toEqual([tt("cleanup.loading")]);
    close();
  });

  test("a language switch redraws it (no relocalize handler); server strings are text, never markup", async () => {
    const prev = W.I18N.locale();
    try {
      W.fakeApi({ "/api/cleanup?days=30": { sessions: [{ ...S("9"), title: "<b>x</b>" }], totals: {} } });
      act(() => { W.I18N.setLocale("en", { persist: false }); });
      await act(async () => openCleanup());
      await waitFor(() => expect(document.querySelectorAll("#cu-body .cu-row").length).toBe(1));
      expect([$("cu-title").textContent, document.querySelector("#cu-body .cu-name")!.textContent, document.querySelector("#cu-body b")]).toEqual(["Clean up archived sessions", "<b>x</b>", null]);
      act(() => { W.I18N.setLocale("ko", { persist: false }); });
      expect($("cu-title").textContent).toBe(withLocale("ko", () => tt("cleanup.title")));
      close();
    } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
  });
});

describe("(Stage 11.9z, D604) the worktrees and branches no session uses (GET/POST /api/cleanup/git)", () => {
  const H = (c: string) => c.repeat(40);
  const L0 = { changes: 0, env: 0, unknown: false, inner: 0, locked: 0 };
  const WT = (key: string, more: Record<string, unknown>) => ({ key, head: H(key.slice(-1)), loss: L0, bytes: 20480, locked: null, remove: "clean", ...more });
  const LOOK = {
    project: "p", ms: 800,
    worktrees: [
      WT("k1", { path: ".piayn/worktrees/42/.worktrees/qa", group: "nested", owner: { id: "42", title: "Lead", state: "live" }, branch: "fix/qa" }),
      WT("k2", { path: ".piayn/worktrees/42/.worktrees/case", group: "nested", owner: { id: "42", title: "Lead", state: "live" }, branch: "fix/case", loss: { ...L0, changes: 2 }, remove: "manual", why: "changes" }),
      WT("k3", { path: ".piayn/worktrees/9/.worktrees/x", group: "nested", owner: { id: "9", title: "Old", state: "deleted" }, branch: "fix/x", loss: { ...L0, changes: 2, env: 1 }, remove: "confirm" }),
      WT("k4", { path: ".piayn/worktrees/42/.worktrees/portable", group: "nested", owner: { id: "42", title: "Lead", state: "live" }, branch: "fix/portable", locked: { reason: "portable" }, remove: "manual", why: "locked", unlock: "git -C /r worktree unlock /r/p" }),
      WT("k5", { path: ".piayn/worktrees/90", group: "piayn", branch: "piayn/90" }),
      WT("k6", { path: "/home/u/wt/app/alpha", group: "outside", branch: "feat/alpha", loss: { ...L0, changes: 3 }, remove: "manual", why: "changes" }),
      WT("k7", { path: ".pi/wt/beta", group: "outside", branch: "beta", bytes: null }),
    ],
    records: { prunable: 2, locked: [{ path: "/tmp/gone", reason: "usb", unlock: "git -C /r worktree unlock /tmp/gone && git -C /r worktree prune" }], gone: [{ id: "28", title: "Login fix" }] },
    branches: [
      { name: "piayn/4555", tip: H("c"), unique: 0, last: { subject: "api", at: 1765500000 }, why: "no_worktree", remove: "safe" },
      { name: "piayn/4648", tip: H("d"), unique: 3, last: { subject: "login", at: 1765500000 }, why: "owner_gone", owner: { id: "4648", state: "deleted" }, remove: "confirm" },
      { name: "piayn/90", tip: H("e"), unique: 0, last: null, why: "no_worktree", remove: "checked_out", where: ".piayn/worktrees/90" },
    ],
    unknown: [], more: false,
  };
  const EMPTY = { project: "q", ms: 5, worktrees: [], records: { prunable: 0, locked: [], gone: [] }, branches: [], unknown: [], more: false };
  const close = () => act(() => closeCleanup(false));
  const row = (k: string) => document.querySelector(`#cu-body .cu-grow[data-key="${k}"]`) as HTMLElement;
  const box = (k: string) => row(k).querySelector("input[type=checkbox]") as HTMLInputElement | null;
  const text = (sel: string) => [...document.querySelectorAll(sel)].map((e) => e.textContent);

  test("the card's third button opens the sheet on the git kind and the session's project; the rows by group, the first picks clean and safe, the rest without a box and why", async () => {
    const { setApi } = await import("../web/core/api.ts");
    const got: string[] = [];
    setApi(async (path) => {
      got.push(path);
      if (path === "/api/cleanup/orphans") return { sessions: [], more: false };
      if (path === "/api/cleanup/git?project=p") return LOOK;
      throw new Error("HTTP 404");
    });
    page.project = "p";
    const part = slots.list<{ args: unknown[] }>("settingsProjects")[0]!;
    const view = render(createElement(part.Component, { args: [] }));
    try {
      await waitFor(() => expect($("cu-open-git").textContent).toBe(tt("cleanup.gitOpen")));
      expect(got).toEqual(["/api/cleanup/orphans"]); // (the card runs no git)
      await act(async () => { $("cu-open-git").click(); });
    } finally { view.unmount(); }
    expect([cleanup.getState().open, cleanup.getState().kind, cleanup.getState().project]).toEqual([true, "git", "p"]);
    await waitFor(() => expect(document.querySelectorAll("#cu-body .cu-grow").length).toBe(10));
    expect(got).toEqual(["/api/cleanup/orphans", "/api/cleanup/git?project=p"]);
    expect([$("cu-title").textContent, $("cu-lead").textContent, !!document.querySelector("#cu-body .cu-age")]).toEqual([tt("cleanup.gitTitle"), tt("cleanup.gitLead"), false]);
    expect([...document.querySelectorAll('#cu-body [data-ui-key^="cu-kind"]')].map((b) => [b.getAttribute("data-ui-key"), b.getAttribute("aria-checked")])).toEqual([["cu-kind:archived", "false"], ["cu-kind:orphans", "false"], ["cu-kind:git", "true"], ["cu-kind:tmp", "false"]]);
    expect(($("cu-git-project") as HTMLSelectElement).value).toBe("p");
    expect(text("#cu-body .cu-ghead-text")).toEqual([tt("cleanup.gitNested"), tt("cleanup.gitPiayn"), tt("cleanup.gitOutside"), tt("cleanup.gitBranches")]);
    expect([...document.querySelectorAll("#cu-body .cu-grow")].map((r) => [(r as HTMLElement).dataset.key, (r as HTMLElement).dataset.remove])).toEqual([
      ["k1", "clean"], ["k2", "manual"], ["k3", "confirm"], ["k4", "manual"], ["k5", "clean"], ["k6", "manual"], ["k7", "clean"],
      ["piayn/4555", "safe"], ["piayn/4648", "confirm"], ["piayn/90", "checked_out"],
    ]);
    // the first picks: clean and safe; confirm unpicked; manual and checked_out: no box
    expect(["k1", "k2", "k3", "k4", "k5", "k6", "k7", "piayn/4555", "piayn/4648", "piayn/90"].map((k) => box(k)?.checked ?? null)).toEqual([true, null, false, null, true, null, true, true, false, null]);
    expect(row("k1").querySelector(".cu-gpath")!.getAttribute("title")).toBe(".piayn/worktrees/42/.worktrees/qa");
    expect(text('#cu-body .cu-grow[data-key="k1"] .cu-gshort')).toEqual(["…/42/.worktrees/qa"]);
    expect(row("k1").querySelector(".cu-gsub")!.textContent).toBe(tt("cleanup.gitInSession", { title: "Lead" }));
    expect(row("k3").querySelector(".cu-gsub")!.textContent).toBe(tt("cleanup.gitInDeleted", { title: "Old" }));
    expect(row("k2").querySelector(".cu-gsub")!.textContent).toBe(tt("cleanup.gitManualChanges"));
    expect([row("k4").querySelector(".cu-gsub")!.textContent, row("k4").querySelector(".cu-gcode")!.textContent]).toEqual([tt("cleanup.gitManualLocked"), "git -C /r worktree unlock /r/p"]);
    expect(row("k5").querySelector(".cu-gsub")!.textContent).toBe(tt("cleanup.gitPiaynUnknown"));
    expect(row("k7").querySelector(".cu-gsub")!.textContent).toBe(tt("cleanup.gitOutsideNote"));
    expect(text('#cu-body .cu-grow[data-key="k7"] .cu-gmeta')).toEqual([`${tt("cleanup.gitClean")} · ${tt("cleanup.sizeNA")}`]);
    expect(text('#cu-body .cu-grow[data-key="k4"] .cu-gmeta')).toEqual([tt("cleanup.gitLocked", { reason: "portable" })]);
    expect(text('#cu-body .cu-grow[data-key="piayn/4555"] .cu-gmeta')).toEqual([tt("cleanup.gitBranchSafe")]);
    expect(text('#cu-body .cu-grow[data-key="piayn/4648"] .cu-gmeta')).toEqual([tt("cleanup.gitBranchUnique", { count: 3 })]);
    expect(row("piayn/90").querySelector(".cu-gsub")!.textContent).toBe(tt("cleanup.gitBranchHeld", { path: ".piayn/worktrees/90" }));
    // the records: prune, the locked one's line, the gone folders' sessions (the banner's)
    expect([$("cu-git-records").textContent!.includes(tt("cleanup.gitRecords", { count: 2 })), text("#cu-body .cu-glocked .cu-gcode"), $("cu-git-gone").textContent])
      .toEqual([true, ["git -C /r worktree unlock /tmp/gone && git -C /r worktree prune"], tt("cleanup.gitGone", { count: 1, titles: "\"Login fix\"" })]);
    expect((document.querySelector('#cu-body [data-cu="git"]') as HTMLElement).querySelector(".cu-glong")!.textContent).toBe(tt("cleanup.gitRemove", { wt: 3, br: 1 }));
    close();
  });

  test("a confirm row picked: its loss in red under it, the count and the question's totals; yes: the plain ones, then the forced ones; the result, then the look again", async () => {
    const { setApi } = await import("../web/core/api.ts");
    const posts: unknown[] = [];
    let after = false;
    setApi(async (path, init) => {
      if (path === "/api/cleanup/git" && init?.method === "POST") {
        const b = JSON.parse(String(init.body));
        posts.push(b);
        after = true;
        return b.force ? { done: [{ key: "k3" }], stayed: [{ name: "piayn/4648", why: "moved" }] } : { done: [{ key: "k1" }, { key: "k5" }, { key: "k7" }, { name: "piayn/4555" }], stayed: [] };
      }
      if (path === "/api/cleanup/git?project=p") return after ? EMPTY : LOOK;
      if (path === "/api/cleanup/git?project=q") return EMPTY;
      throw new Error("HTTP 404");
    });
    page.project = "p";
    await act(async () => openCleanup("git"));
    await waitFor(() => expect(document.querySelectorAll("#cu-body .cu-grow").length).toBe(10));
    expect(document.querySelectorAll("#cu-body .cu-gloss").length).toBe(0);
    await act(async () => { box("k3")!.click(); box("piayn/4648")!.click(); });
    expect([text('#cu-body .cu-grow[data-key="k3"] .cu-gloss'), text('#cu-body .cu-grow[data-key="piayn/4648"] .cu-gloss')])
      .toEqual([[tt("cleanup.gitLossChanges", { count: 2 }), tt("cleanup.gitLossEnv", { count: 1 })], [tt("cleanup.gitLossCommits", { count: 3 })]]);
    expect((document.querySelector('#cu-body [data-cu="git"] .cu-glong') as HTMLElement).textContent).toBe(tt("cleanup.gitRemove", { wt: 4, br: 2 }));
    await act(async () => { (document.querySelector('#cu-body [data-cu="git"]') as HTMLElement).click(); });
    const ask = document.querySelector("#cu-body .cu-ask")!.textContent!;
    expect([document.activeElement?.id, ask.includes(tt("cleanup.gitAsk", { wt: 4, br: 2 })), ask.includes(tt("cleanup.gitAskLoss", { changes: 2, commits: 3 })), ask.includes(tt("cleanup.gitLossEnv", { count: 1 }))]).toEqual(["cu-no", true, true, true]);
    expect([...document.querySelectorAll("#cu-body .cu-grow input")].every((b) => (b as HTMLInputElement).disabled)).toBe(true);
    await act(async () => { (document.querySelector('#cu-body [data-cu="yes"]') as HTMLElement).click(); });
    await waitFor(() => expect(notes()).toContain(tt("cleanup.gitDone", { count: 5 })));
    expect(posts).toEqual([
      { project: "p", worktrees: [{ key: "k1", head: H("1") }, { key: "k5", head: H("5") }, { key: "k7", head: H("7") }], branches: [{ name: "piayn/4555", tip: H("c") }] },
      { project: "p", worktrees: [{ key: "k3", head: H("3"), loss: true }], branches: [{ name: "piayn/4648", tip: H("d") }], force: true }, // (Stage 13.3a: its loss was shown)
    ]);
    expect(notes()).toContain(tt("cleanup.gitStayed", { count: 1, why: tt("cleanup.gitWhy.moved") }));
    expect(notes()).toContain(tt("cleanup.gitNone"));
    expect(page.log.some((l) => l[0] === "refreshSessions")).toBe(true);
    // another project: its own look
    const sel = $("cu-git-project") as HTMLSelectElement;
    await act(async () => { sel.value = "q"; sel.dispatchEvent(new Event("change", { bubbles: true })); });
    await waitFor(() => expect(cleanup.getState().project).toBe("q"));
    expect(notes()).toContain(tt("cleanup.gitNone"));
    close();
  });

  test("Clean up records: prune only, at once; the again button looks again; a failed look says so", async () => {
    const { setApi } = await import("../web/core/api.ts");
    const posts: unknown[] = [];
    let n = 0, fail = false;
    setApi(async (path, init) => {
      if (path === "/api/cleanup/git" && init?.method === "POST") { posts.push(JSON.parse(String(init.body))); return { done: [{ prune: true }], stayed: [] }; }
      if (path === "/api/cleanup/git?project=p") { n++; if (fail) throw Object.assign(new Error("boom"), { code: "project_unavailable" }); return LOOK; }
      throw new Error("HTTP 404");
    });
    page.project = "p";
    await act(async () => openCleanup("git"));
    await waitFor(() => expect(document.querySelectorAll("#cu-body .cu-grow").length).toBe(10));
    await act(async () => { (document.querySelector('#cu-body [data-cu="prune"]') as HTMLElement).click(); });
    await waitFor(() => expect(posts).toEqual([{ project: "p", prune: true }]));
    await waitFor(() => expect(n).toBe(2));
    expect(notes()).toContain(tt("cleanup.gitPruned"));
    fail = true;
    await act(async () => { $("cu-git-again").click(); });
    await waitFor(() => expect(document.querySelector("#cu-body .cu-error")?.textContent).toBe(tt("cleanup.gitFailed", { error: W.lib.requestErrorText("project_unavailable", "boom") })));
    close();
  });

  // (Stage 12.9c, D662) the worktrees an agent made (recorded on its session): their own group with their owner, before
  // outside piayn; the owner live: clean ones ticked, ones with changes manual (the owner still said); the owner in the
  // trash: confirm; a branch the agent made: its owner
  test("(Stage 12.9c) the agents' worktrees: their group, their owner; their branch with its owner", async () => {
    const { setApi } = await import("../web/core/api.ts");
    const LIVE = { id: "42", title: "Lead", state: "live" }, TRASH = { id: "9", title: "Old", state: "trash" };
    const AG = {
      ...EMPTY, project: "p",
      worktrees: [
        WT("a1", { path: "/home/u/wt-a", group: "agent", owner: LIVE, branch: "agent/a" }),
        WT("a2", { path: "/home/u/wt-b", group: "agent", owner: LIVE, branch: "agent/b", loss: { ...L0, changes: 1 }, remove: "manual", why: "changes" }),
        WT("a3", { path: "/home/u/wt-c", group: "agent", owner: TRASH, branch: "agent/c", loss: { ...L0, changes: 2 }, remove: "confirm" }),
        WT("a4", { path: "/home/u/wt-d", group: "agent", owner: { id: "5", title: "Gone", state: "deleted" }, branch: "agent/d", loss: { ...L0, inner: 1, changes: 1 }, remove: "confirm", left: true }),
        WT("o1", { path: ".pi/wt/beta", group: "outside", branch: "beta" }),
        // (Stage 13.3a, D674) a session in the trash worked there: it says so, not ticked, removed only forced
        WT("o2", { path: ".pi/wt/used", group: "outside", branch: "used", remove: "confirm", trash: { count: 2, title: "Tried it", project: "used", more: 1 } }),
        // (Stage 13.3a) a clean one that is a project's folder: said, not ticked
        WT("o3", { path: ".pi/wt/own", group: "outside", branch: "own", project: "own" }),
      ],
      branches: [{ name: "agent/a", tip: H("f"), unique: null, last: null, why: "no_worktree", owner: LIVE, agent: true, remove: "checked_out", where: "/home/u/wt-a" }],
    };
    setApi(async (path) => { if (path === "/api/cleanup/git?project=p") return AG; throw new Error("HTTP 404"); });
    page.project = "p";
    await act(async () => openCleanup("git"));
    await waitFor(() => expect(document.querySelectorAll("#cu-body .cu-grow").length).toBe(8));
    expect([box("o3")!.checked, row("o3").querySelector(".cu-gsub")!.textContent]).toEqual([false, `${tt("cleanup.gitOutsideNote")} · ${tt("cleanup.gitIsProject", { name: "own" })}`]);
    expect([box("o2")!.checked, row("o2").querySelector(".cu-gsub")!.textContent]).toEqual([false, `${tt("cleanup.gitOutsideNote")} · ${tt("cleanup.gitTrashUsed", { title: "Tried it", more: 1 })}`]);
    const { gitBodies, gitDefaults, gitLookOf, WHY_KEY } = await import("../web/features/cleanup/git.ts"), seen = gitLookOf(AG);
    expect([gitBodies("p", seen, { ...gitDefaults(seen), "w:o2": true }).map((b: any) => [b.force ?? false, b.worktrees.map((w: any) => [w.key, w.loss])]), tt(WHY_KEY.trash!)]).toEqual([[[false, [["a1", undefined], ["o1", undefined]]], [true, [["o2", undefined]]]], tt("cleanup.gitWhy.trash")]);
    expect(text("#cu-body .cu-ghead-text")).toEqual([tt("cleanup.gitAgent"), tt("cleanup.gitOutside"), tt("cleanup.gitBranches")]);
    expect(["a1", "a2", "a3", "a4", "o1"].map((k) => box(k)?.checked ?? null)).toEqual([true, null, false, false, true]);
    expect(["a1", "a2", "a3", "a4", "o1"].map((k) => row(k).querySelector(".cu-gsub")!.textContent)).toEqual([
      tt("cleanup.gitAgentBy", { title: "Lead" }),
      `${tt("cleanup.gitAgentBy", { title: "Lead" })} · ${tt("cleanup.gitManualChanges")}`,
      tt("cleanup.gitAgentTrash", { title: "Old" }),
      `${tt("cleanup.gitAgentDeleted", { title: "Gone" })} · ${tt("cleanup.gitAgentLeft")}`, // (its finish left it: a dirty one inside)
      tt("cleanup.gitOutsideNote"),
    ]);
    expect(row("agent/a").querySelector(".cu-gsub")!.textContent).toBe(`${tt("cleanup.gitBranchHeld", { path: "/home/u/wt-a" })} · ${tt("cleanup.gitAgentBy", { title: "Lead" })}`);
    close();
  });

  test("the view's pieces: short paths, the default picks, the tally", async () => {
    const g = await import("../web/features/cleanup/git.ts");
    expect([g.shortPath(".piayn/worktrees/90"), g.shortPath("/home/u/wt/app/alpha"), g.shortPath("a/b/c/d")]).toEqual([".piayn/worktrees/90", "…/wt/app/alpha", "…/b/c/d"]);
    const picks = g.gitDefaults(LOOK as any);
    expect(Object.keys(picks).sort()).toEqual(["b:piayn/4555", "w:k1", "w:k5", "w:k7"]);
    expect(g.gitTally(LOOK as any, { ...picks, "w:k3": true, "b:piayn/4648": true, "w:k6": true })).toEqual({ wt: 4, br: 2, changes: 2, env: 1, commits: 3 });
  });
});

describe("what is left of it in the page, and its texts", () => {
  // (Stage 11.7d, D585) the feature's code parsed: names, strings and calls (comments never count); its css as the browser reads it
  const files = tsFiles("web/features/cleanup"), n = names(files);
  test("no vanilla fragment or lib module; the question never uses the page's confirmation (it would close the sheet); the old HOME folders' line stays gone (Stage 7.0d, D377)", () => {
    expect(existsSync(join(ROOT, "public/app.d/cleanup.js"))).toBe(false);
    expect(n.calls.filter((c) => /(^|\.)confirmDanger$/.test(c))).toEqual([]);
    expect(["/api/cleanup/homes", "cuHomes", "cu-homes", "cleanup.homes"].filter((w) => mentions(files, w))).toEqual([]);
    expect(cssSelectors().filter((s) => s.includes("cu-homes"))).toEqual([]);
    expect(cssSelectors()).toContain(".cu-pnl");
    for (const l of ["ko", "en", "ja", "zh-CN"]) expect([l, withLocale(l, () => tt("cleanup.homesLine"))]).toEqual([l, "cleanup.homesLine"]);
  });
  test("every key in the dictionary; English and Korean read right", () => {
    const keys = [...n.strings].filter((k) => /^cleanup\.[\w.]+$/.test(k) && !k.endsWith("."));
    expect(keys.length).toBeGreaterThan(30);
    expect(missingKeys(keys)).toEqual([]);
    withLocale("en", () => {
      expect(tt("cleanup.wtChanges", { count: 1 })).toBe("1 uncommitted change in it will be lost.");
      expect(tt("cleanup.total", { count: 1 })).toBe("1 worktree folder is deleted with them. Their branches stay where they have commits found nowhere else; the others are deleted too."); // (Stage 11.9t, D601)
      expect(tt("cleanup.askWorktrees", { count: 2, size: "1.0 MB" })).toBe("Remove the worktrees of 2 archived sessions? About 1.0 MB is freed. The sessions stay and work in the project folder.");
      expect([tt("cleanup.gitAsk", { wt: 1, br: 2 }), tt("cleanup.gitBranchUnique", { count: 1 })]).toEqual(["Remove 1 worktree and 2 branches?", "1 commit only on this branch"]); // (Stage 11.9z, D604)
    });
    withLocale("ko", () => {
      expect([tt("cleanup.gitAsk", { wt: 4, br: 2 }), tt("cleanup.gitAskLoss", { changes: 2, commits: 3 })]).toEqual(["워크트리 4개와 브랜치 2개를 지울까요?", "커밋 안 된 변경 2개와 커밋 3개가 사라져요."]);
    });
    withLocale("ko", () => expect(tt("cleanup.wtNote", { branch: "piayn/7" })).toBe("워크트리 폴더는 휴지통에 있는 동안 남고, 7일 뒤 함께 지워져요. 브랜치 piayn/7는 그 브랜치에만 있는 커밋이 있으면 남고, 없으면 함께 지워요.")); // (Stage 9.5g3: the trash, D449; 11.9t: the branch rule, D601)
  });
  // (Settings > Projects' deleteProject asks the project's look before the counts and adds its lines: tests/web-projects.test.tsx, Stage 8.5k)
});

describe("(Stage 12.1v, D624) the sessions' temporary files (GET/POST /api/cleanup/tmp)", () => {
  const F = (id: string, more: Record<string, unknown>) => ({ projectId: "p", id, state: "deleted", bytes: 2048, files: 2, modifiedAt: Date.now() - 3_600_000, ...more });
  const LOOK = { ms: 3, more: false, folders: [F("5", { state: "live", title: "Live one", busy: true }), F("6", { state: "trash", title: "Binned" }), F("7", { bytes: 4096, partial: true }), F("8", { bytes: null, files: null, modifiedAt: null })], hosts: [{ projectId: "p", why: "offline" }, { projectId: "q", why: "failed" }, { projectId: "r", why: "other" }] };
  const row = (id: string) => document.querySelector(`#cu-body .cu-grow[data-id="${id}"]`) as HTMLElement;
  const box = (id: string) => row(id).querySelector("input[type=checkbox]") as HTMLInputElement;

  test("the card's fourth button opens the sheet on it; each folder's session, project, size, files and change; those not in use ticked; a live one asks with a warning; the POST, the result, the look again", async () => {
    const { setApi } = await import("../web/core/api.ts");
    const got: string[] = [], posts: unknown[] = [];
    let after = false;
    setApi(async (path, init) => {
      got.push(path);
      if (path === "/api/cleanup/orphans") return { sessions: [], more: false };
      if (path === "/api/cleanup/tmp" && init?.method === "POST") { posts.push(JSON.parse(String(init.body))); after = true; return { done: [{ projectId: "p", id: "5" }, { projectId: "p", id: "6" }], stayed: [{ projectId: "p", id: "7", why: "failed" }] }; }
      if (path === "/api/cleanup/tmp") return after ? { ms: 1, more: false, folders: [], hosts: [{ projectId: "p", why: "offline" }] } : LOOK;
      throw new Error("HTTP 404");
    });
    const part = slots.list<{ args: unknown[] }>("settingsProjects")[0]!;
    const view = render(createElement(part.Component, { args: [] }));
    try {
      await waitFor(() => expect($("cu-open-tmp").textContent).toBe(tt("cleanup.tmpOpen")));
      expect(got).toEqual(["/api/cleanup/orphans"]); // (the card looks at no folder)
      await act(async () => { $("cu-open-tmp").click(); });
    } finally { view.unmount(); }
    await waitFor(() => expect(document.querySelectorAll("#cu-body .cu-grow").length).toBe(4));
    expect([cleanup.getState().kind, $("cu-title").textContent, $("cu-lead").textContent, !!document.querySelector("#cu-body .cu-age")]).toEqual(["tmp", tt("cleanup.tmpTitle"), tt("cleanup.tmpLead"), false]);
    const { formatBytes } = await import("../web/lib/core-errors.ts");
    expect(notes()).toContain(tt("cleanup.tmpSummary", { count: 4, size: formatBytes(8192) }));
    // (Stage 12.3g, D627) an SSH project's host not looked at: a line each (its project's label, else its id); an
    // unknown why: none
    const hostLines = [tt("cleanup.tmpHostOff", { project: "proj" }), tt("cleanup.tmpHostFailed", { project: "q" })];
    expect([hostLines.map((l) => notes().includes(l)), ["r"].some((p) => notes().includes(tt("cleanup.tmpHostFailed", { project: p })) || notes().includes(tt("cleanup.tmpHostOff", { project: p })))]).toEqual([[true, true], false]);
    const name = (id: string) => row(id).querySelector(".cu-name")!.textContent;
    expect(["5", "6", "7", "8"].map(name)).toEqual(["Live one", "Binned", tt("cleanup.tmpGoneSession"), tt("cleanup.tmpGoneSession")]);
    expect([row("5").querySelector(".cu-badge")!.textContent, row("6").querySelector(".cu-badge")!.textContent, row("7").querySelector(".cu-badge")]).toEqual([tt("cleanup.tmpBusy"), tt("cleanup.tmpTrash"), null]);
    const sub = (id: string) => row(id).querySelector(".cu-gsub")!.textContent!;
    expect([sub("5").startsWith(`proj · ${formatBytes(2048)} · ${tt("cleanup.tmpFiles", { count: 2 })} · `), sub("7").includes(tt("cleanup.tmpAtLeast", { size: formatBytes(4096) })), sub("8")]).toEqual([true, true, `proj · ${tt("cleanup.sizeNA")}`]);
    expect(["5", "6", "7", "8"].map((id) => box(id).checked)).toEqual([false, true, true, true]);
    expect((document.querySelector('#cu-body [data-cu="tmp"]') as HTMLElement).textContent).toBe(tt("cleanup.tmpRemove", { count: 3 }));
    // a live one picked: the question warns; Cancel goes back
    await act(async () => { box("5").click(); box("8").click(); });
    await act(async () => { (document.querySelector('#cu-body [data-cu="tmp"]') as HTMLElement).click(); });
    expect([document.activeElement?.id, notes().includes(tt("cleanup.tmpAskLive", { count: 1 }))]).toEqual(["cu-no", true]);
    await act(async () => { (document.querySelector('#cu-body [data-cu="yes"]') as HTMLElement).click(); });
    await waitFor(() => expect(notes()).toContain(tt("cleanup.tmpDone", { count: 2 })));
    expect(posts).toEqual([{ folders: [{ projectId: "p", id: "5" }, { projectId: "p", id: "6" }, { projectId: "p", id: "7" }], live: true }]);
    expect([notes().includes(tt("cleanup.tmpStayed", { count: 1 })), notes().includes(tt("cleanup.tmpNone")), notes().includes(tt("cleanup.tmpHostOff", { project: "proj" }))]).toEqual([true, true, true]);
    act(() => closeCleanup(false));
  });
});
