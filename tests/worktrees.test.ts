// Per-session git worktrees (Stage 2.3b, src/worktrees.ts): POST /api/sessions {projectId, worktree: true} makes
// <root>/.piayn/worktrees/<id> on branch piayn/<id> (the source's uncommitted changes and new files carried over,
// ignored files not), the session's tools (bash, write, the cwd and project_context sections) work there while
// confinement stays the project root; DELETE /api/sessions/:id/worktree removes the folder (its branch kept only with commits of its own, Stage 11.9t; cwd back to the
// root, a note); a session delete removes it too; a project that is not a git top level is refused with a reason.
// Also createConfinedEnv's cwd (no runner needed) and the lib/i18n wiring. Servers run with PIAYN_STUB=1 on
// 127.0.0.1 (random port) with a temp PIAYN_HOME and HOME. Run:
//   bun test tests/worktrees.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createConfinedEnv } from "../src/confined-env.ts";
import { worktreeRootOf } from "../src/worktrees.ts";
import { summarize, WORKTREE_ENTRY_KIND } from "../src/agent.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { fileNode, fnNode } from "./helpers/fn-ast.ts";
import ts from "typescript";
import { loadLib, missingKeys, withLocale } from "./helpers/source.ts";
import { cssMentions, decls, hasRule, pageDoc, rulesFor, spriteIds } from "./helpers/sheet.ts";
import { callsOf, code } from "./helpers/code-ast.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

cleanEnv();

const tmp = tmpHome("piayn-wt-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hasGit = !!Bun.which("git");
/** Host git for the test's own setup (never the server's: the project's git, project-runner.ts git()). */
const hostGit = hostGitFor(testHome);

const SERVER_ENV = { HOME: testHome };
const J = { "content-type": "application/json" };
const idleState = (c: Client, id: string): Promise<any> =>
  pollState(c, id, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued) && st, { ms: 15_000, every: 50, what: "the session settled" });
async function say(c: Client, id: string, text: string, extra: Record<string, unknown> = {}) {
  const r = await c.post(`/api/sessions/${id}/messages`, { text, ...extra });
  expect([r.status, r.j]).toEqual([202, r.j]);
  return idleState(c, id);
}
const lastText = (s: any) => [...s.items].reverse().find((i: any) => i.type === "assistant")?.text;
const lastTool = (s: any) => [...s.items].reverse().find((i: any) => i.type === "tool");
const notes = (s: any) => s.items.filter((i: any) => i.type === "note").map((i: any) => [i.code, i.params]);

describe("createConfinedEnv cwd (a session's worktree inside the project root)", () => {
  const R = join(tmp, "env-root");
  mkdirSync(join(R, "wt", "sub"), { recursive: true });
  test("relative paths, exec and env.cwd use the cwd; confinement stays the root; a bad cwd falls back to the root, a gone worktree runs nothing (11.9p)", async () => {
    const env: any = createConfinedEnv(R, "/bin/bash", { cwd: join(R, "wt"), contextRoot: join(R, "wt") });
    expect(env.cwd).toBe(join(R, "wt"));
    expect(env.piaynRoot).toBe(R);
    expect(env.piaynContextRoot).toBe(join(R, "wt"));
    expect((await env.absolutePath("a.txt", {})).value).toBe(join(R, "wt", "a.txt"));
    expect((await env.absolutePath("../top.txt", {})).value).toBe(join(R, "top.txt")); // still inside the root
    expect((await env.absolutePath("../../x", {})).ok).toBe(false);
    const out = async (e: any, cmd: string, o: any = {}) => { let s = ""; const r = await e.exec(cmd, { ...o, onOutput: (d: string) => { s += d; } }, {}); return { r, s }; };
    let { s } = await out(env, "pwd");
    expect(s.trim()).toBe(join(R, "wt"));
    ({ s } = await out(env, "pwd", { cwd: "sub" }));
    expect(s.trim()).toBe(join(R, "wt", "sub"));
    ({ s } = await out(env, "pwd", { cwd: "/etc" })); // outside: the env's cwd
    expect(s.trim()).toBe(join(R, "wt"));
    for (const bad of [join(tmp), join(R, "missing"), "/"]) {
      const e: any = createConfinedEnv(R, "/bin/bash", { cwd: bad }); // a cwd outside the root, or gone, of a session without a worktree
      expect(e.cwd).toBe(R);
      expect(e.piaynContextRoot).toBe(R);
      ({ s } = await out(e, "pwd"));
      expect(s.trim()).toBe(R);
    }
    // (Stage 11.9p, D597; before: the root, as above) a worktree gone: every file and command method says so, nothing runs
    const gone = join(R, "missing");
    const e: any = createConfinedEnv(R, "/bin/bash", { cwd: join(gone, "sub"), contextRoot: gone });
    const said = [await e.exec(`touch gone-${TAG}`, {}, {}), await e.readTextFile("a.txt", {}), await e.writeFile("w.txt", "x", {}), await e.absolutePath("a.txt", {})];
    expect(said.map((r: any) => [r.ok, String(r.error?.message).startsWith(`This session's worktree folder ${gone} is gone`)])).toEqual(Array(4).fill([false, true]));
    expect([existsSync(join(R, `gone-${TAG}`)), existsSync(join(R, "w.txt")), e.piaynContextRoot]).toEqual([false, false, gone]);
  });
  test("worktreeRootOf: the worktree's top folder for a cwd inside <root>/.piayn/worktrees/<name>", () => {
    expect(worktreeRootOf("/p", "/p/.piayn/worktrees/7")).toBe("/p/.piayn/worktrees/7");
    expect(worktreeRootOf("/p", "/p/.piayn/worktrees/7/src/x")).toBe("/p/.piayn/worktrees/7");
    expect(worktreeRootOf("/p", "/p")).toBeUndefined();
    expect(worktreeRootOf("/p", "/p/.piayn/worktrees")).toBeUndefined();
    expect(worktreeRootOf("/p", "/p/.piayn/uploads/7")).toBeUndefined();
  });
  test("summarize: worktree entries become notes (created, created with skipped files, removed, removed with its branch), branch masked", () => {
    const entries = [
      { kind: WORKTREE_ENTRY_KIND, data: { event: "created", branch: "piayn/7" } },
      { kind: WORKTREE_ENTRY_KIND, data: { event: "created", branch: "piayn/8", skipped: 2 } },
      { kind: WORKTREE_ENTRY_KIND, data: { event: "removed", branch: "piayn/7" } },
      { kind: WORKTREE_ENTRY_KIND, data: { event: "removed", branch: "piayn/8", branchGone: true, nested: 1 } }, // (Stage 11.9t, D601)
      { kind: WORKTREE_ENTRY_KIND, data: { event: "odd" } }, // no branch: ignored
    ];
    const s: any = summarize({ entries, docs: {} } as any);
    expect(notes(s)).toEqual([["worktree_created", { branch: "piayn/7" }], ["worktree_created_skipped", { branch: "piayn/8", count: 2 }], ["worktree_removed", { branch: "piayn/7" }], ["worktree_removed_gone", { branch: "piayn/8" }]]);
  });
});

describe("worktrees in the web UI (browser-less: lib.js / i18n, index.html and the stylesheet parsed, the page's code by its AST)", () => {
  // (Stage 8.9b, D439) the page's own modules, read by the parser
  const pageFiles = ["app", "lent", "me", "sessions", "composer", "commands"].map((f) => `web/core/page/${f}.ts`);

  test("index.html: the branch icon, the hidden Remove worktree item, the header pill", () => {
    expect(spriteIds()).toContain("i-git-branch");
    // (the session menu's entry: an App.on("sessionMenu", ...) line, Stage 3.0o; app.js test below)
    const pills = pageDoc().getElementById("tb-pills"); // (the pill: web/features/topbar since Stage 8.7j)
    expect([pills?.tagName, pills?.className, pills?.childNodes.length]).toEqual(["SPAN", "host-part", 0]);
    // (the pill drawn, hidden with none, the branch's text: tests/web-topbar.test.tsx "an open session: … the branch pill and
    // preparing"; a step's words, Stage 10.3e: tests/e2e.d/worktree-setup.ts "the pill: the setup command runs") (Stage 11.7e, D585)
    expect([hasRule(".wt-pill"), hasRule(".s-wt")]).toEqual([true, true]);
    // the branch shows on phones too (a title is not reachable by touch)
    expect(rulesFor(".wt-branch", { wrap: null }).filter((r) => r.decls.display === "none")).toEqual([]);
    expect(cssMentions(".proj-menu .wt-opt")).toBe(false); // (Stage 10.3d: no worktree option in the project chooser; the fork menu's stays)
    expect(decls(".fork-menu .wt-opt[aria-checked=true] .wt-box")?.background).toBe("var(--primary)");
  });

  test("app.js: every new session goes through the option; the chooser's checkbox; row mark; menu item only with a worktree; remove", () => {
    // (the body with the option, postSession's fallback, the remembered option, the tooltip: web/features/new-session since
    // Stage 8.5l, tests/web-new-session.test.ts) ensureSession (the first message, an attachment) goes through postSession too
    expect(callsOf(code(["web/core/page/sessions.ts"]), "callPort", "postSession").length).toBe(1); // (ensureSession: web/core/page/sessions.ts, Stage 8.8j; its AST, Stage 11.7e)
    // (Stage 8.9b, D439: read by the parser) no page module asks /api/sessions itself with a body (a POST): only postSession does
    const posts = (file: string) => { let n = 0; const v = (x: ts.Node): void => { if (ts.isCallExpression(x) && /\bapi$/.test(x.expression.getText()) && x.arguments.length > 1 && x.arguments[0] && ts.isStringLiteralLike(x.arguments[0]) && x.arguments[0].text === "/api/sessions") n++; ts.forEachChild(x, v); }; v(fileNode(file)); return n; };
    for (const f of pageFiles) expect([f, posts(f)]).toEqual([f, 0]);
    // (Stage 8.5i) the chooser's "Own git worktree" checkbox item (a click toggles it, remembered, the menu stays): web/features/menus/ProjectMenu.tsx, tests/web-menus.test.tsx
    // (the fork menu's: JSX in web/features/fork/ForkMenu.tsx since Stage 8.6i; app.js's worktreeItem, unused, went in 8.8e)
    // (its role and class: tests/web-fork.test.tsx "an answer's Fork: … Own git worktree …")
    for (const f of pageFiles) expect(() => fnNode(f, "worktreeItem")).toThrow("no function worktreeItem");
    // (the row's branch icon: tests/web-sidebar.test.tsx "Recent: … fork and branch icons …")
    // (Stage 8.5g: the menu item only with a worktree and removeWorktree are web/features/menus', tests/web-menus.test.tsx)
    // (Stage 8.7j) the header's pill: web/core/topbar.ts (hidden with no session open; behaviour: tests/web-topbar.test.tsx)
    // (Stage 8.9b, D439) syncHeader hands the state to the top bar: tests/web-page-sessions.test.ts "forgetSession: …",
    // "a `title` event: …" (topbar.sync); no pill with no session open: tests/web-topbar.test.tsx "with none open: … no pill …"
    // (the state's pill from the open session's last state: tests/web-topbar.test.tsx "an open session: …", Stage 11.7e)
  });

  test("error texts and keys in every locale", () => {
    expect(withLocale("en", () => UI.requestErrorText("worktree_unavailable", "x", { reason: "not_git" }))).toBe("This project can't have a worktree: Not a git repository");
    expect(withLocale("en", () => UI.requestErrorText("session_busy", "x"))).toBe("The session is working: stop it first");
    for (const l of I18N_LOCALES) withLocale(l, () => { for (const k of ["worktree.option", "worktree.optionHint", "err.bad_worktree_settings"]) expect([l, k, I18N.has(k)]).toEqual([l, k, false]); }); // (Stage 10.3d: gone with the option; a refused setting: the group's own words)
    const keys = ["menu.removeWorktree", "worktree.moved", "settings.projects.wt.bad", "settings.projects.wt.title", "worktree.pillTitle", "worktree.removeTitle", "worktree.removeYes", "worktree.removeConfirm", "worktree.removed", "worktree.removeFailed", "worktree.skipped", "worktree.fallback",
      "note.worktree_created", "note.worktree_created_skipped", "note.worktree_removed", "err.worktree_unavailable", "err.worktree_failed", "err.worktree_remove_failed", "err.no_worktree", "err.session_busy", "err.bad_worktree",
      "deny.not_git", "deny.not_toplevel", "deny.not_main", "deny.no_commits"];
    for (const l of I18N_LOCALES) withLocale(l, () => { for (const k of keys) expect([l, k, I18N.has(k)]).toEqual([l, k, true]); });
    expect(withLocale("en", () => I18N.t("worktree.fallback", { error: UI.requestErrorText("worktree_unavailable", "x", { reason: "not_git" }) }))).toBe("This project can't have a worktree: Not a git repository. Started a normal session in the project folder instead.");
    expect(withLocale("en", () => I18N.t("note.worktree_created_skipped", { branch: "piayn/3", count: 1 }))).toBe("Working in its own git worktree on branch piayn/3. 1 new file was too big to copy.");
  });

  test("(Stage 6.8k, D365) a session opens before its worktree: the POST asks for it, tookSession keeps it pending, the pill says so, event worktree, the send's notice", () => {
    // (the browser side: tests/e2e.d/worktree-later.ts; the server's: tests/worktree-later.test.ts)
    // (tookSession, newSession, event worktree and the send's notice: web/features/new-session since Stage 8.5l,
    // tests/web-new-session.test.ts)
    // (Stage 8.9b, D439: run in tests/web-page-sessions.test.ts) ensureSession stops when tookSession refuses the answer
    // ("ensureSession: … a refused answer …"); a state's worktreePending marks it preparing ("sessionUsable: … a worktree
    // being made"); the pill's preparing text, class and aria-busy: tests/web-topbar.test.tsx "an open session: … the branch
    // pill and preparing"
    // (the pill's preparing class, aria-busy and branchPickable false while preparing: tests/web-topbar.test.tsx "an open
    // session: … the branch pill and preparing", Stage 11.7e) the page asks the top bar (was app.d/branch.js's, Stage 8.8j)
    expect(code(["web/core/page/sessions.ts"]).calls.filter((c) => c.name === "branchPickable").map((c) => c.callee)).toEqual(["TOPBAR().branchPickable"]);
    expect(missingKeys(["worktree.preparing", "worktree.preparingTitle", "worktree.sendWaits", "worktree.prepareFailed"])).toEqual([]);
    expect(withLocale("en", () => I18N.t("worktree.prepareFailed", { error: "x" }))).toBe("Could not make the session's folder, so the session was deleted: x");
    expect(decls(".wt-pill[aria-busy=true] > .i")?.animation).toMatch(/^spin /);
  });
});

describe.skipIf(!hasGit)("per-session worktrees over HTTP", () => {
  const home = join(tmp, "home1");
  const P = join(tmp, "repo"), Q = join(tmp, "plain"), SUB = join(P, "inner"), WT = join(tmp, "linked");
  let s: Srv, c: Client, pid = "", qid = "", sid = "", sid2 = "";
  const wtPath = (id: string) => join(P, ".piayn", "worktrees", id);
  const branches = () => hostGit(P, ["branch", "--list", "--format=%(refname:short)"]).trim().split("\n").filter(Boolean).sort();

  test("setup: a repository (dirty tracked file, new file, ignored file, AGENTS.md), a plain folder, a folder inside the repository, a linked worktree", async () => {
    mkdirSync(join(P, "inner"), { recursive: true });
    mkdirSync(Q, { recursive: true });
    hostGit(P, ["init", "-q"]);
    writeFileSync(join(P, "a.txt"), "one\n");
    writeFileSync(join(P, ".gitignore"), "*.log\n");
    writeFileSync(join(P, "AGENTS.md"), "repo agents file\n");
    writeFileSync(join(P, "inner", "keep.txt"), "k\n");
    hostGit(P, ["add", "-A"]);
    hostGit(P, ["commit", "-q", "-m", "init"]);
    writeFileSync(join(P, "a.txt"), "one\ntwo (uncommitted)\n");
    mkdirSync(join(P, "newdir"));
    writeFileSync(join(P, "newdir", "new.txt"), "brand new\n");
    writeFileSync(join(P, "debug.log"), "ignored\n");
    hostGit(P, ["worktree", "add", "-q", WT, "-b", "elsewhere"]);
    s = await startServer({ home, env: SERVER_ENV });
    c = client(s.base);
    for (const [path, set] of [[P, (x: string) => { pid = x; }], [Q, (x: string) => { qid = x; }]] as const) {
      const r = await c.post("/api/projects", { path });
      expect(r.status).toBe(201);
      set(r.j.project?.id ?? r.j.id);
    }
  }, 60000);

  test("refused where a worktree cannot live (reason), before any session exists; a plain session still works there", async () => {
    const count = async () => (await c.get("/api/sessions")).j.sessions.length;
    const before = await count();
    let r = await c.post("/api/sessions", { projectId: qid, worktree: true });
    expect([r.status, r.j.code, r.j.params]).toEqual([400, "worktree_unavailable", { reason: "not_git" }]);
    for (const [path, reason] of [[SUB, "not_toplevel"], [WT, "not_main"]] as const) {
      const p = await c.post("/api/projects", { path });
      expect(p.status).toBe(201);
      r = await c.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id, worktree: true });
      expect([path, r.status, r.j.code, r.j.params]).toEqual([path, 400, "worktree_unavailable", { reason }]);
    }
    // a repository without a commit yet
    const E = join(tmp, "empty-repo");
    mkdirSync(E);
    hostGit(E, ["init", "-q"]);
    const e = await c.post("/api/projects", { path: E });
    r = await c.post("/api/sessions", { projectId: e.j.project?.id ?? e.j.id, worktree: true });
    expect([r.status, r.j.code, r.j.params]).toEqual([400, "worktree_unavailable", { reason: "no_commits" }]);
    r = await c.post("/api/sessions", { projectId: qid, worktree: "yes" });
    expect([r.status, r.j.code]).toEqual([400, "bad_worktree"]);
    expect(await count()).toBe(before);
    r = await c.post("/api/sessions", { projectId: qid, worktree: false });
    expect(r.status).toBe(201);
    expect(r.j.worktree).toBeUndefined();
  }, 60000);

  test("a worktree session: folder, branch, the source's changes and new files (not ignored ones), .piayn/ excluded, note, row, state", async () => {
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(r.status).toBe(201);
    sid = String(r.j.id);
    expect(r.j.worktree).toEqual({ branch: `piayn/${sid}` });
    const w = wtPath(sid);
    expect(readFileSync(join(w, "a.txt"), "utf8")).toBe("one\ntwo (uncommitted)\n");
    expect(readFileSync(join(w, "newdir", "new.txt"), "utf8")).toBe("brand new\n");
    expect(existsSync(join(w, "debug.log"))).toBe(false);
    expect(readFileSync(join(w, ".git"), "utf8")).toContain(join(P, ".git", "worktrees"));
    expect(branches()).toContain(`piayn/${sid}`);
    expect(hostGit(w, ["rev-parse", "--abbrev-ref", "HEAD"]).trim()).toBe(`piayn/${sid}`);
    // the session menu's Copy folder path (Stage 4.1f, D194): the worktree, not the project's root
    expect((await c.get(`/api/sessions/${sid}/folder`)).j).toEqual({ path: w });
    expect(readFileSync(join(P, ".git", "info", "exclude"), "utf8").split("\n")).toContain("/.piayn/");
    // the main checkout's status does not list the worktrees; the source is untouched
    expect(hostGit(P, ["status", "--porcelain"])).not.toContain(".piayn");
    expect(readFileSync(join(P, "a.txt"), "utf8")).toBe("one\ntwo (uncommitted)\n");
    const st = (await c.get(`/api/sessions/${sid}/state`)).j;
    expect(st.worktree).toEqual({ branch: `piayn/${sid}` });
    expect(notes(st)).toEqual([["worktree_created", { branch: `piayn/${sid}` }]]);
    const row = (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === sid);
    expect(row.worktree).toEqual({ branch: `piayn/${sid}` });
  }, 60000);

  test("the tools work in the worktree: cwd section, bash, a relative write, the context files once; confinement stays the root", async () => {
    const w = wtPath(sid);
    let st = await say(c, sid, "STUB_CWD");
    expect(lastText(st)).toBe(`cwd=${w}`);
    st = await say(c, sid, "STUB_BASH:pwd; git rev-parse --abbrev-ref HEAD");
    expect(lastTool(st).output).toContain(`${w}\npiayn/${sid}`);
    st = await say(c, sid, `STUB_TOOL:write ${JSON.stringify({ path: "made.txt", content: "from the session\n" })}`);
    expect(lastTool(st).status).toBe("done");
    expect(readFileSync(join(w, "made.txt"), "utf8")).toBe("from the session\n");
    expect(existsSync(join(P, "made.txt"))).toBe(false);
    // the project root is still reachable (confinement is the root), outside it is not
    st = await say(c, sid, `STUB_TOOL:read ${JSON.stringify({ path: "../../../a.txt" })}`);
    expect(lastTool(st).status).toBe("done");
    st = await say(c, sid, `STUB_TOOL:read ${JSON.stringify({ path: "../../../../plain/x" })}`);
    expect(lastTool(st).status).toBe("error");
    // code mode: its tools.bash and tools.write run in the worktree too
    expect((await c.post("/api/settings/codemode", { mode: "on" })).status).toBe(200);
    st = await say(c, sid, 'STUB_CODE:const r = await tools.bash({ command: "pwd" }); await tools.write({ path: "cm.txt", content: "cm\\n" }); return r.output;');
    expect(JSON.stringify(lastTool(st))).toContain(w);
    expect(readFileSync(join(w, "cm.txt"), "utf8")).toBe("cm\n");
    expect(existsSync(join(P, "cm.txt"))).toBe(false);
    expect((await c.post("/api/settings/codemode", { mode: "off" })).status).toBe(200);
    // AGENTS.md of the worktree only (its own checkout), not the root's copy too
    st = await say(c, sid, "STUB_CONTEXT");
    expect(lastText(st).split("repo agents file").length - 1).toBe(1);
    expect(lastText(st)).toContain(join(w, "AGENTS.md"));
  }, 90000);

  test("attachments: the model gets absolute paths (relative ones would resolve inside the worktree)", async () => {
    const up = await c.post(`/api/sessions/${sid}/uploads`, { name: "note.txt", data: Buffer.from("hello\n").toString("base64") });
    expect([up.status, up.j.path]).toEqual([201, `.piayn/uploads/${sid}/note.txt`]);
    const st = await say(c, sid, "see", { attachments: [{ name: "note.txt" }] });
    expect(lastText(st)).toContain(`- ${join(P, ".piayn", "uploads", sid, "note.txt")} (`);
  }, 60000);

  test("a gitignored root AGENTS.md still reaches a worktree session (the root's file stands in for the worktree top's)", async () => {
    const G = join(tmp, "ignored-agents");
    mkdirSync(G);
    hostGit(G, ["init", "-q"]);
    writeFileSync(join(G, ".gitignore"), "AGENTS.md\n");
    writeFileSync(join(G, "x.txt"), "x\n");
    hostGit(G, ["add", "-A"]);
    hostGit(G, ["commit", "-q", "-m", "init"]);
    writeFileSync(join(G, "AGENTS.md"), "ignored root rules\n");
    const p = await c.post("/api/projects", { path: G });
    expect(p.status).toBe(201);
    const r = await c.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id, worktree: true });
    expect(r.status).toBe(201);
    const id = String(r.j.id);
    expect(existsSync(join(G, ".piayn", "worktrees", id, "x.txt"))).toBe(true);
    expect(existsSync(join(G, ".piayn", "worktrees", id, "AGENTS.md"))).toBe(false); // ignored: never copied
    const st = await say(c, id, "STUB_CONTEXT");
    expect(lastText(st).split("ignored root rules").length - 1).toBe(1);
    expect(lastText(st)).toContain(join(G, "AGENTS.md"));
  }, 60000);

  test("a message sent while the worktree is still being made waits for it (its run starts in the worktree, never the root)", async () => {
    const before = new Set((await c.get("/api/sessions")).j.sessions.map((x: any) => String(x.id)));
    const made = c.post("/api/sessions", { projectId: pid, worktree: true });
    let id = "";
    for (let i = 0; i < 2000 && !id; i++) {
      const row = (await c.get("/api/sessions")).j.sessions.find((x: any) => !before.has(String(x.id)));
      if (row) id = String(row.id); else await Bun.sleep(2);
    }
    expect(id).not.toBe(""); // listed before its worktree is ready
    const sent = await c.post(`/api/sessions/${id}/messages`, { text: "STUB_CWD" });
    expect(sent.status).toBe(202);
    expect((await made).status).toBe(201);
    const st = await idleState(c, id);
    expect(lastText(st)).toBe(`cwd=${wtPath(id)}`);
    expect(notes(st)[0]).toEqual(["worktree_created", { branch: `piayn/${id}` }]); // the note came before the message
    expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
  }, 60000);

  test("a second worktree session works apart; remove is refused while working: an answer or a \"!\" command (409 session_busy)", async () => {
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(r.status).toBe(201);
    sid2 = String(r.j.id);
    expect(existsSync(join(wtPath(sid2), "made.txt"))).toBe(false); // session 1's new file came after
    expect(existsSync(join(wtPath(sid2), ".piayn"))).toBe(false); // the uploads and other worktrees are not copied
    // (Stage 9.3e) an answer held by a gate (never opened: Stop ends it), not a paced one that ends after a second
    expect((await c.post(`/api/sessions/${sid2}/messages`, { text: gate(tmp, "wt-busy").hold })).status).toBe(202);
    let busy = false;
    for (let i = 0; i < 100 && !busy; i++) { busy = (await c.get(`/api/sessions/${sid2}/state`)).j.busy; if (!busy) await Bun.sleep(20); }
    expect(busy).toBe(true);
    const d = await c.del(`/api/sessions/${sid2}/worktree`);
    expect([d.status, d.j.code]).toEqual([409, "session_busy"]);
    await c.post(`/api/sessions/${sid2}/abort`, {});
    await idleState(c, sid2);
    expect(existsSync(wtPath(sid2))).toBe(true);
    // a "!" command running in it counts too (Stage 3.3a, agent.ts sessionOccupied): its folder would go under it
    expect((await c.post(`/api/sessions/${sid2}/shell`, { command: `sleep 30.${TAG}` })).status).toBe(202);
    let shell = false;
    for (let i = 0; i < 200 && !shell; i++) { shell = !!(await c.get(`/api/sessions/${sid2}/state`)).j.shell; if (!shell) await Bun.sleep(20); }
    expect(shell).toBe(true);
    const d2 = await c.del(`/api/sessions/${sid2}/worktree`);
    expect([d2.status, d2.j.code]).toEqual([409, "session_busy"]);
    expect(existsSync(wtPath(sid2))).toBe(true);
    expect((await c.post(`/api/sessions/${sid2}/shell/stop`, {})).j).toEqual({ ok: true, stopped: true });
    for (let i = 0; i < 200 && shell; i++) { shell = !!(await c.get(`/api/sessions/${sid2}/state`)).j.shell; if (shell) await Bun.sleep(20); }
    expect(shell).toBe(false);
  }, 60000);

  test("Remove worktree: folder gone, branch kept (a commit of its own), cwd back to the root, note, row and state without it; again 404", async () => {
    hostGit(wtPath(sid), ["commit", "-q", "--allow-empty", "-m", "the session's own"]); // (Stage 11.9t, D601: else its branch goes too)
    const d = await c.del(`/api/sessions/${sid}/worktree`);
    expect([d.status, d.j.ok, d.j.branch, d.j.branchGone, d.j.session?.id, d.j.session?.worktree]).toEqual([200, true, `piayn/${sid}`, false, sid, undefined]);
    expect(existsSync(wtPath(sid))).toBe(false);
    expect(branches()).toContain(`piayn/${sid}`);
    expect(hostGit(P, ["worktree", "list"]).split("\n").map((l) => l.split(" ")[0])).not.toContain(wtPath(sid));
    let st = (await c.get(`/api/sessions/${sid}/state`)).j;
    expect(st.worktree).toBeUndefined();
    expect(notes(st).at(-1)).toEqual(["worktree_removed", { branch: `piayn/${sid}` }]);
    st = await say(c, sid, "STUB_CWD");
    expect(lastText(st)).toBe(`cwd=${P}`);
    st = await say(c, sid, "STUB_BASH:pwd");
    expect(lastTool(st).output).toContain(P);
    const again = await c.del(`/api/sessions/${sid}/worktree`);
    expect([again.status, again.j.code]).toEqual([404, "no_worktree"]);
    expect((await c.del(`/api/sessions/999999/worktree`)).status).toBe(404);
    // the global checks apply (Origin)
    const noOrigin = await fetch(`${s.base}/api/sessions/${sid2}/worktree`, { method: "DELETE", headers: J });
    expect(noOrigin.status).toBe(403);
  }, 60000);

  test("deleting a session removes its worktree once deleted for good (Stage 9.5g1; branch kept); the server log never shows a key", async () => {
    expect(existsSync(wtPath(sid2))).toBe(true);
    // (was tests/worktree-loss.test.ts "the warning does not stop a delete": a worktree with a change it would lose)
    writeFileSync(join(wtPath(sid2), "unsaved.txt"), "lost on purge\n");
    expect((await c.get(`/api/sessions/${sid2}/worktree`)).j.loss.changes.count).toBeGreaterThan(0);
    const r = await c.post(`/api/sessions/${sid2}/delete`, {});
    expect(r.status).toBe(200);
    expect(existsSync(wtPath(sid2))).toBe(true);
    expect((await c.post(`/api/trash/${sid2}/purge`, {})).status).toBe(200);
    expect((await c.get(`/api/sessions/${sid2}/worktree`)).status).toBe(404);
    expect(existsSync(wtPath(sid2))).toBe(false);
    expect(branches()).not.toContain(`piayn/${sid2}`); // (Stage 11.9t, D601: no commit of its own, it went with the folder)
    await waitLog(s, `session ${sid2}: removed its worktree`);
  }, 60000);

  test("project delete with its sessions removes their worktrees", async () => {
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(r.status).toBe(201);
    const id = String(r.j.id);
    expect(existsSync(wtPath(id))).toBe(true);
    const del = await c.post(`/api/projects/${pid}/remove`, { sessions: "delete" });
    expect([del.status, del.j]).toEqual([200, del.j]);
    expect(existsSync(wtPath(id))).toBe(false);
    expect(branches()).not.toContain(`piayn/${id}`); // (Stage 11.9t, D601: no commit of its own)
    await s.stop();
  }, 60000);
});
