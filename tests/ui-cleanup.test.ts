// What a delete loses with a worktree, in the UI (Stage 6.0k, D333): lib.d/cleanup.js (a session's lines from GET
// /api/sessions/:id/worktree, a project's from the totals), app.d/cleanup.js (hook deleteConfirm 6: three line slots
// filled when the look answers, a "checking" line when it is late and the answer drawing the confirmation again) and
// settings-projects.js deleteProject (the project's lines, asked with the counts). Before 6.0k the session delete
// confirmation said nothing about a worktree and the project delete said its folder's files are all kept.
// Browser-less (tests/e2e.d/cleanup.ts runs it in Chrome). Run: bun test tests/ui-cleanup.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, fnBody, hooks, loadLib, missingKeys, publicSource, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const app = appSource();
const frag = publicSource("app.d/cleanup.js");

const LOSS = { branch: "piayn/7", loss: { changes: { count: 2 }, env: { count: 4, paths: [".env", "a/prod.env", "b/.env.local"] } } };

describe("lib.d/cleanup.js", () => {
  test("cleanupSessionLines: asking, failed, none, the folder note then the changes and the env files (or that they were not checked)", () => {
    expect(UI.cleanupSessionLines(undefined)).toEqual([["cf-note", "cleanup.wtChecking"]]);
    expect(UI.cleanupSessionLines(null)).toEqual([["cf-warn", "cleanup.wtUnknown"]]);
    expect(UI.cleanupSessionLines(false)).toEqual([]);
    expect(UI.cleanupSessionLines({ branch: "b", loss: { gone: true, changes: { count: 0 }, env: { count: 0, paths: [] } } })).toEqual([]);
    expect(UI.cleanupSessionLines(LOSS)).toEqual([
      ["cf-note", "cleanup.wtNote", { branch: "piayn/7" }],
      ["cf-warn", "cleanup.wtChanges", { count: 2 }],
      ["cf-warn", "cleanup.wtEnv", { count: 4, paths: ".env, a/prod.env, b/.env.local, …" }],
    ]);
    expect(UI.cleanupSessionLines({ branch: "b", loss: { changes: { count: 0 }, env: { count: 0, paths: [] } } })).toEqual([["cf-note", "cleanup.wtNote", { branch: "b" }]]);
    expect(UI.cleanupSessionLines({ branch: "b", loss: { changes: { count: 9, more: true }, env: null } })).toEqual([
      ["cf-note", "cleanup.wtNote", { branch: "b" }], ["cf-warn", "cleanup.wtChangesMore", { count: 9 }], ["cf-warn", "cleanup.wtEnvUnknown"],
    ]);
    expect(UI.cleanupSessionLines({ branch: "b", loss: { changes: null, env: { count: 1, paths: [".env"] } } })).toEqual([
      ["cf-note", "cleanup.wtNote", { branch: "b" }], ["cf-warn", "cleanup.wtChangesUnknown"], ["cf-warn", "cleanup.wtEnv", { count: 1, paths: ".env" }],
    ]);
  });
  test("cleanupTotalLines: asking, failed, no worktree, the folders then changes, env files and the ones not checked", () => {
    expect(UI.cleanupTotalLines(undefined)).toEqual([["cf-note", "cleanup.totalChecking"]]);
    expect(UI.cleanupTotalLines(null)).toEqual([["cf-warn", "cleanup.totalFailed"]]);
    expect(UI.cleanupTotalLines({ worktrees: 0, changes: 0, env: 0, unknown: 0 })).toEqual([]);
    expect(UI.cleanupTotalLines({ worktrees: 3, changes: 0, env: 0, unknown: 0 })).toEqual([["cf-note", "cleanup.total", { count: 3 }]]);
    expect(UI.cleanupTotalLines({ worktrees: 3, changes: 5, changesMore: true, env: 2, unknown: 1 })).toEqual([
      ["cf-note", "cleanup.total", { count: 3 }], ["cf-warn", "cleanup.totalChangesMore", { count: 5 }], ["cf-warn", "cleanup.totalEnv", { count: 2 }], ["cf-warn", "cleanup.totalUnknown", { count: 1 }],
    ]);
  });
  test("the texts: every key in the dictionary; English and Korean read right", () => {
    const keys = [...frag.matchAll(/"(cleanup\.[\w.]+)"/g), ...publicSource("lib.d/cleanup.js").matchAll(/"(cleanup\.[\w.]+)"/g)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThan(10);
    expect(missingKeys(keys)).toEqual([]);
    withLocale("en", () => {
      expect(I18N.t("cleanup.wtChanges", { count: 1 })).toBe("1 uncommitted change in it will be lost.");
      expect(I18N.t("cleanup.wtEnv", { count: 2, paths: ".env, a/prod.env" })).toBe("2 env files that git ignores will be lost too: .env, a/prod.env");
      expect(I18N.t("cleanup.total", { count: 1 })).toBe("1 worktree folder is deleted with them. Their branches and commits stay.");
    });
    withLocale("ko", () => {
      expect(I18N.t("cleanup.wtChanges", { count: 3 })).toBe("그 안의 커밋하지 않은 변경 3개가 사라져요.");
      expect(I18N.t("cleanup.wtNote", { branch: "piayn/7" })).toBe("워크트리 폴더도 함께 지워져요. 브랜치 piayn/7와 그 커밋은 남아요.");
    });
  });
});

describe("app.d/cleanup.js: the session delete's lines (hook deleteConfirm 6)", () => {
  test("registered at 6, the only deleteConfirm handler there", () => {
    expect(hooks(frag, "deleteConfirm").map((h) => h.order)).toEqual([6]);
    expect(hooks(app, "deleteConfirm").filter((h) => h.order === 6).length).toBe(1);
  });
  /** The fragment run with app.js's names as doubles: its handler, the asks it makes, the redraws. */
  const build = (answer: (path: string) => Promise<any>) => {
    const asked: string[] = [], timers: (() => void)[] = [];
    let redraws = 0, handler: any;
    const App = { on: (name: string, fn: any) => { if (name === "deleteConfirm") handler = fn; } };
    const api = (path: string) => { asked.push(path); return answer(path); };
    const tt = (k: string, p: any) => `${k}${p ? JSON.stringify(p) : ""}`;
    const fns = new Function("App", "api", "renderConfirm", "t", "window", "setTimeout", `${frag}\nreturn { cleanupSoon, cleanupProjectAsk, cleanupProjectLines, wait: CLEANUP_WAIT_MS };`)(
      App, api, () => { redraws++; }, tt, { PiaynLib: UI }, (f: () => void) => { timers.push(f); return 0; });
    /** What removeSession does with the handler: the added values, each raced with 1.5 s, then each a line or none. */
    const confirm = async (s: any) => {
      const more: any[] = [];
      handler(s, (p: any) => { more.push(p); });
      const late = Promise.resolve().then(() => { for (const f of timers.splice(0)) f(); }); // (the wait's timer ends at once)
      const fs = await Promise.all(more.map((p) => Promise.race([Promise.resolve(p), late.then(() => new Promise((r) => setTimeout(r, 50)))])));
      return { lines: () => fs.filter((f) => typeof f === "function").map((f) => f()).filter(Array.isArray), slots: more.length };
    };
    return { fns, asked, redraws: () => redraws, confirm };
  };
  test("a session without its own worktree asks nothing and adds nothing", async () => {
    const b = build(async () => LOSS);
    expect((await b.confirm({ id: "3", title: "t" })).slots).toBe(0);
    expect((await b.confirm({ id: "3", worktree: {} })).slots).toBe(0);
    expect(b.asked).toEqual([]);
  });
  test("an answer in time: the lines at once (three slots, the empty ones none); the confirmation drawn again harmlessly", async () => {
    const b = build(async () => LOSS);
    const c = await b.confirm({ id: "7", worktree: { branch: "piayn/7" } });
    expect([b.asked, c.slots]).toEqual([["/api/sessions/7/worktree"], 3]);
    expect(c.lines()).toEqual([
      ["cf-note", 'cleanup.wtNote{"branch":"piayn/7"}'], ["cf-warn", 'cleanup.wtChanges{"count":2}'], ["cf-warn", 'cleanup.wtEnv{"count":4,"paths":".env, a/prod.env, b/.env.local, …"}'],
    ]);
    const clean = build(async () => ({ branch: "piayn/8", loss: { changes: { count: 0 }, env: { count: 0, paths: [] } } }));
    expect((await clean.confirm({ id: "8", worktree: { branch: "piayn/8" } })).lines()).toEqual([["cf-note", 'cleanup.wtNote{"branch":"piayn/8"}']]);
  });
  test("a late answer: the confirmation opens with \"checking\", and the answer draws it again with the lines", async () => {
    let done!: (v: any) => void;
    const b = build(() => new Promise((r) => { done = r; }));
    const c = await b.confirm({ id: "7", worktree: { branch: "piayn/7" } });
    expect([c.lines(), b.redraws()]).toEqual([[["cf-note", "cleanup.wtChecking"]], 0]);
    done(LOSS);
    await Bun.sleep(0);
    expect(b.redraws()).toBe(1);
    expect(c.lines().map((l: any) => l[1].split("{")[0])).toEqual(["cleanup.wtNote", "cleanup.wtChanges", "cleanup.wtEnv"]);
  });
  test("a failed look warns that it could not check; no worktree after all (404 no_worktree) adds nothing", async () => {
    const failed = build(async () => { throw Object.assign(new Error("down"), { code: "project_unavailable" }); });
    expect((await failed.confirm({ id: "7", worktree: { branch: "b" } })).lines()).toEqual([["cf-warn", "cleanup.wtUnknown"]]);
    const none = build(async () => { throw Object.assign(new Error("none"), { code: "no_worktree" }); });
    expect((await none.confirm({ id: "7", worktree: { branch: "b" } })).lines()).toEqual([]);
  });
  test("a project's look: GET /api/cleanup/worktrees?project=, its lines drawn again when it answers", async () => {
    let done!: (v: any) => void;
    const b = build(() => new Promise((r) => { done = r; }));
    const me = b.fns.cleanupProjectAsk("p1");
    expect([b.asked, b.fns.cleanupProjectLines(me)]).toEqual([["/api/cleanup/worktrees?project=p1"], [["cf-note", "cleanup.totalChecking"]]]);
    done({ worktrees: 2, changes: 1, env: 0, unknown: 0 });
    await me.done;
    expect([b.redraws(), b.fns.cleanupProjectLines(me)]).toEqual([1, [["cf-note", 'cleanup.total{"count":2}'], ["cf-warn", 'cleanup.totalChanges{"count":1}']]]);
    expect(b.fns.wait).toBeLessThan(1500); // (deleteConfirm's own limit: the slots are always in time)
  });
});

describe("settings-projects.js deleteProject: the project's worktrees in its confirmation", () => {
  const body = fnBody(publicSource("app.d/settings-projects.js"), "deleteProject");
  test("asked before the counts, waited for at most the short wait, its lines only when the project has sessions, before \"files are kept\"", () => {
    const ask = body.indexOf("cleanupProjectAsk(p.id)"), counts = body.indexOf('api("/api/projects?counts=1")'), soon = body.indexOf("await cleanupSoon(wt)"), confirm = body.indexOf("confirmDanger(");
    expect([ask > 0, ask < counts, counts < soon, soon < confirm]).toEqual([true, true, true, true]);
    expect(body).toContain('...(total ? cleanupProjectLines(wt) : []),\n        ["cf-note", t("project.deleteKeeps")],');
  });
});
