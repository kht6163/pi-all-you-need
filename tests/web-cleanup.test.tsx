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
  deleting: null as string | null,
};
const app = document.createElement("div");
app.id = "app";
document.body.append(app);
const opener = document.createElement("button");
opener.id = "opener";
document.body.append(opener);
await standInPage({
  on: (name: string, fn: any, order: number) => { page.hooks.push([name, order]); page.hookFns.set(name, fn); },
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
    // (Stage 11.9p, D596) the worktrees inside it: clean ones go with it; one with something to lose (or not checked) keeps the folder
    const nested = (n: object) => plan.cleanupSessionLines({ branch: "b", loss: { changes: { count: 0 }, env: { count: 0, paths: [] }, nested: n } }).slice(1);
    expect(nested({ count: 0, changes: 0, env: 0, unknown: 0, locked: 0 })).toEqual([]);
    expect(nested({ count: 2, changes: 0, env: 0, unknown: 0, locked: 0 })).toEqual([["cf-note", "cleanup.wtNested", { count: 2 }]]);
    for (const bad of [{ changes: 1 }, { env: 1 }, { unknown: 1 }, { locked: 1 }]) expect(nested({ count: 2, changes: 0, env: 0, unknown: 0, locked: 0, ...bad })).toEqual([["cf-warn", "cleanup.wtNestedKept"]]);
    for (const k of ["cleanup.wtNested", "cleanup.wtNestedKept", "err.nested_worktrees"]) expect(tt(k, { count: 2 })).not.toBe(k);
  });
  test("cleanupTotalLines: asking, failed, no worktree, the folders then changes, env files and the ones not checked", () => {
    expect(plan.cleanupTotalLines(undefined)).toEqual([["cf-note", "cleanup.totalChecking"]]);
    expect(plan.cleanupTotalLines(null)).toEqual([["cf-warn", "cleanup.totalFailed"]]);
    expect(plan.cleanupTotalLines({ worktrees: 0, changes: 0, env: 0, unknown: 0 })).toEqual([]);
    expect(plan.cleanupTotalLines({ worktrees: 3, changes: 0, env: 0, unknown: 0 })).toEqual([["cf-note", "cleanup.total", { count: 3 }]]);
    expect(plan.cleanupTotalLines({ worktrees: 3, changes: 5, changesMore: true, env: 2, unknown: 1 })).toEqual([
      ["cf-note", "cleanup.total", { count: 3 }], ["cf-warn", "cleanup.totalChangesMore", { count: 5 }], ["cf-warn", "cleanup.totalEnv", { count: 2 }], ["cf-warn", "cleanup.totalUnknown", { count: 1 }],
    ]);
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
  async function confirm(s: unknown) {
    const more: Promise<any>[] = [];
    page.hookFns.get("deleteConfirm")!(s, (p: Promise<any>) => { more.push(p); });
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
  test("an answer in time: three slots, the lines at once (the empty ones none); the confirmation drawn again harmlessly", async () => {
    W.fakeApi({ "/api/sessions/7/worktree": LOSS, "/api/sessions/8/worktree": { branch: "piayn/8", loss: { changes: { count: 0 }, env: { count: 0, paths: [] } } } });
    const c = await confirm({ id: "7", worktree: { branch: "piayn/7" } });
    expect([W.calls, c.slots]).toEqual([["/api/sessions/7/worktree"], 3]);
    expect(c.lines()).toEqual([
      ["cf-note", tt("cleanup.wtNote", { branch: "piayn/7" })], ["cf-warn", tt("cleanup.wtChanges", { count: 2 })], ["cf-warn", tt("cleanup.wtEnv", { count: 4, paths: ".env, a/prod.env, b/.env.local, …" })],
    ]);
    expect((await confirm({ id: "8", worktree: { branch: "piayn/8" } })).lines()).toEqual([["cf-note", tt("cleanup.wtNote", { branch: "piayn/8" })]]);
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
  test("a project's look: GET /api/cleanup/worktrees?project=, its lines drawn again when it answers; given to the vanilla page by name", async () => {
    let done!: (v: unknown) => void;
    W.fakeApi({ "/api/cleanup/worktrees?project=p1": () => new Promise((r) => { done = r; }) });
    const P = await import("../web/features/cleanup/lines.ts") as any; // (Stage 8.9i: web/features/projects imports ./lines.ts; nothing exposed)
    const ex = (await import("../web/core/test-window.ts")).exposed();
    expect(["cleanupProjectAsk", "cleanupSoon", "cleanupProjectLines"].map((n) => [n in ex, typeof P[n]])).toEqual([[false, "function"], [false, "function"], [false, "function"]]);
    const me = P.cleanupProjectAsk("p1");
    expect([W.calls, P.cleanupProjectLines(me)]).toEqual([["/api/cleanup/worktrees?project=p1"], [["cf-note", tt("cleanup.totalChecking")]]]);
    const before = redraws();
    done({ worktrees: 2, changes: 1, env: 0, unknown: 0 });
    await me.done;
    expect([redraws() - before, P.cleanupProjectLines(me)]).toEqual([1, [["cf-note", tt("cleanup.total", { count: 2 })], ["cf-warn", tt("cleanup.totalChanges", { count: 1 })]]]);
  });
});

describe("the archived sessions' cleanup sheet (React)", () => {
  const S = (id: string, wt?: unknown) => ({ id, title: `t${id}`, projectId: "p", updatedAt: Date.now() - 86_400_000 * 40, ...(wt ? { worktree: wt } : {}) });
  const PLAN2 = {
    sessions: [S("3", { branch: "piayn/3", bytes: 2048, loss: { changes: { count: 2 }, env: { count: 1, paths: [".env"] } } }), S("4", { branch: "piayn/4", bytes: 1024, loss: { changes: { count: 0 }, env: { count: 0, paths: [] } } })],
    totals: { sessions: 2, worktrees: 2, changes: 2, env: 1, unknown: 0, bytes: 3072 },
  };
  const close = () => act(() => closeCleanup(false));

  test("its ways in and its layer: hooks deleteConfirm 6, launcher 86, Settings > Projects' part 26; the overlay's occasions as before; the frame always in the body, hidden", () => {
    expect(page.hooks.filter(([n]) => ["deleteConfirm", "settingsTab", "launcher"].includes(n))).toEqual([["deleteConfirm", 6], ["launcher", 86]]);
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
      page.hookFns.get("launcher")!({ act: (label: string, icon: string, run: () => void, more: object) => { item = { label, icon, run, more }; } });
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
    expect([...document.querySelectorAll('#cu-body [data-ui-key^="cu-kind"]')].map((b) => [b.getAttribute("data-ui-key"), b.getAttribute("aria-checked")])).toEqual([["cu-kind:archived", "false"], ["cu-kind:orphans", "true"]]);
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
    });
    withLocale("ko", () => expect(tt("cleanup.wtNote", { branch: "piayn/7" })).toBe("워크트리 폴더는 휴지통에 있는 동안 남고, 7일 뒤 함께 지워져요. 브랜치 piayn/7는 그 브랜치에만 있는 커밋이 있으면 남고, 없으면 함께 지워요.")); // (Stage 9.5g3: the trash, D449; 11.9t: the branch rule, D601)
  });
  // (Settings > Projects' deleteProject asks the project's look before the counts and adds its lines: tests/web-projects.test.tsx, Stage 8.5k)
});
