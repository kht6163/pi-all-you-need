// Fork from an answer (Stage 2.3e, agent.ts forkSession / forkPoint, POST /api/sessions/:id/fork {entryId, worktree?}):
// a new session of the same project whose history is the source's through that answer, titled "<title> (fork)", with
// meta.forkedFrom (rows: {sessionId, entryId}; /state: also the source's title and whether it is gone); the fork goes
// its own way (the source is unchanged); only a stored answer that called no tools can be forked (items say so:
// forkable). worktree: true gives the fork its own git worktree made from the source's folder (its worktree, else the
// root). Also the UI wiring (source checks) and i18n. Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a
// temp PIAYN_HOME and HOME. Run:
//   bun test tests/fork.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { forkTitle, summarize, TITLE_MAX, uploadOwner } from "../src/agent.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { loadLib, withLocale } from "./helpers/source.ts";
import { decls, hasRule, pageDoc, spriteIds } from "./helpers/sheet.ts";
import { callsOf, code } from "./helpers/code-ast.ts";
import { maskingOn } from "./helpers/masking.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
loadLib();
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();

cleanEnv();

const tmp = tmpHome("piayn-fork-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hasGit = !!Bun.which("git");
const hostGit = hostGitFor(testHome);

const SERVER_ENV = { HOME: testHome };
const J = { "content-type": "application/json" };
const idleState = (c: Client, id: string): Promise<any> =>
  pollState(c, id, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued) && st, { ms: 15_000, every: 50, what: "the session settled" });
async function say(c: Client, id: string, text: string) {
  const r = await c.post(`/api/sessions/${id}/messages`, { text });
  expect([r.status, r.j]).toEqual([202, r.j]);
  return idleState(c, id);
}
// (Stage 11.7s) one server for the file: the plain folder's forks and, as a second project, the repository's
let s: Srv, c: Client;
beforeAll(async () => {
  s = await startServer({ home: join(tmp, "home1"), env: SERVER_ENV });
  c = client(s.base);
}, 30000);
afterAll(async () => { await s?.stop(); });
const answers = (s: any) => s.items.filter((i: any) => i.type === "assistant");
const users = (s: any) => s.items.filter((i: any) => i.type === "user").map((i: any) => i.text);

describe("summarize: forkable answers", () => {
  const msg = (content: any[], stopReason = "stop") => ({ role: "assistant", content, stopReason, timestamp: 1 });
  test("the last text of a stored answer that called no tools; never a live one or one with tool calls", () => {
    const s = summarize({ entries: [
      { id: 1, kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1 }] },
      { id: 2, kind: "pi.assistant", model: [msg([{ type: "text", text: "a" }, { type: "text", text: "b" }])] },
      { id: 3, kind: "pi.assistant", model: [msg([{ type: "text", text: "c" }, { type: "toolCall", id: "t1", name: "bash", arguments: {} }], "toolUse")] },
      { id: 4, kind: "pi.assistant", model: [msg([{ type: "text", text: "d" }], "error")] },
    ], docs: { "pi.live": { generation: { message: msg([{ type: "text", text: "live" }]) } } } });
    expect(answers(s).map((i: any) => [i.text, !!i.forkable])).toEqual([["a", false], ["b", true], ["c", false], ["d", true], ["live", false]]);
  });
  test("uploadOwner: the <id> of an attachment's stored path <prefix>/<id>/<name>, either prefix; nothing otherwise", () => {
    expect([uploadOwner({ name: "a.png", path: ".piayn/uploads/12/a.png" }), uploadOwner({ name: "a.png", path: "uploads/3/a.png" })]).toEqual([{ owner: "12" }, { owner: "3" }]);
    for (const a of [{ name: "a.png" }, { name: "a.png", path: "uploads/3/b.png" }, { name: "a.png", path: "uploads/x/a.png" }, { name: "a.png", path: 7 }, null]) expect(uploadOwner(a)).toEqual({});
  });
  test("forkTitle: masked, cut so the suffix fits, a stand-in for an untitled source", () => {
    maskingOn();
    expect(forkTitle("Fix the tests")).toBe("Fix the tests (fork)");
    expect(forkTitle("")).toBe("(untitled) (fork)");
    const long = forkTitle("x".repeat(200));
    expect(long.length).toBe(TITLE_MAX);
    expect(long.endsWith(" (fork)")).toBe(true);
    // (Stage 5.6s, maskClip) a marker at the cut is left out whole (it read "… [REDACT (fork)")
    expect(forkTitle(`${"y".repeat(65)} ghp_${"A1b2C3d4E5f6".repeat(3)}`)).toBe(`${"y".repeat(65)}  (fork)`);
  });
});

describe("POST /api/sessions/:id/fork", () => {
  const P = join(tmp, "plain");
  let pid = "", src = "", fid = "";
  let first: any, second: any, tool: any;

  test("setup: a session with two answers and one that called a tool", async () => {
    mkdirSync(P, { recursive: true });
    const p = await c.post("/api/projects", { path: P });
    expect(p.status).toBe(201);
    pid = p.j.project?.id ?? p.j.id;
    const r = await c.post("/api/sessions", { projectId: pid });
    src = String(r.j.id);
    await say(c, src, "first question");
    await say(c, src, "STUB_BASH:echo hi");
    const st = await say(c, src, "second question");
    const as = answers(st);
    first = as[0];
    second = as[as.length - 1];
    expect(first.forkable).toBe(true);
    expect(second.forkable).toBe(true);
    // the answer that called bash (its text, if it has one, is not forkable): its entry is the tool card's
    const t = st.items.find((i: any) => i.type === "tool");
    expect(t?.entryId).toBeGreaterThan(first.entryId);
    tool = t;
  }, 60000);

  test("refusals: bad entryId / worktree, another kind, an answer that called tools, an unknown entry or session", async () => {
    const before = (await c.get("/api/sessions")).j.sessions.length;
    let r = await c.post(`/api/sessions/${src}/fork`, {});
    expect([r.status, r.j.code]).toEqual([400, "bad_entry"]);
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: "3" });
    expect([r.status, r.j.code]).toEqual([400, "bad_entry"]);
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: first.entryId, worktree: "yes" });
    expect([r.status, r.j.code]).toEqual([400, "bad_worktree"]);
    const st = (await c.get(`/api/sessions/${src}/state`)).j;
    const userEntry = st.items.find((i: any) => i.type === "user").entryId;
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: userEntry });
    expect([r.status, r.j.code]).toEqual([400, "not_forkable"]);
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: tool.entryId });
    expect([r.status, r.j.code]).toEqual([400, "not_forkable"]);
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: 999999 });
    expect([r.status, r.j.code]).toEqual([404, "no_such_entry"]);
    r = await c.post(`/api/sessions/999999/fork`, { entryId: first.entryId });
    expect(r.status).toBe(404);
    // an entry of another session is not this one's
    const o = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const ost = await say(c, o, "other session");
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: answers(ost)[0].entryId });
    expect([r.status, r.j.code]).toEqual([404, "no_such_entry"]);
    expect((await c.get("/api/sessions")).j.sessions.length).toBe(before + 1); // only the other session
    // a plain worktree request on a folder that is no repository: refused before any fork exists
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: first.entryId, worktree: true });
    expect([r.status, r.j.code, r.j.params]).toEqual([400, "worktree_unavailable", { reason: "not_git" }]);
    expect((await c.get("/api/sessions")).j.sessions.length).toBe(before + 1);
  }, 60000);

  test("a fork at the first answer: same project, history through that answer, title, forkedFrom in row and state", async () => {
    const r = await c.post(`/api/sessions/${src}/fork`, { entryId: first.entryId });
    expect(r.status).toBe(201);
    fid = String(r.j.id);
    expect(fid).not.toBe(src);
    expect(r.j).toEqual({ id: fid, projectId: pid, forkedFrom: { sessionId: src, entryId: first.entryId } });
    const fst = await idleState(c, fid);
    expect(users(fst)).toEqual(["first question"]);
    expect(answers(fst).map((a: any) => a.text)).toEqual([first.text]);
    expect(fst.projectId).toBe(pid);
    const srcTitle = (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === src).title;
    expect(fst.forkedFrom).toEqual({ sessionId: src, entryId: first.entryId, title: srcTitle, gone: false });
    const row = (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === fid);
    expect(row.title).toBe(`${srcTitle} (fork)`);
    expect(row.forkedFrom).toEqual({ sessionId: src, entryId: first.entryId });
    expect(row.projectId).toBe(pid);
    expect(row.worktree).toBeUndefined();
    // the source's own row and state say nothing of forks
    expect((await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === src).forkedFrom).toBeUndefined();
    expect((await c.get(`/api/sessions/${src}/state`)).j.forkedFrom).toBeUndefined();
    await waitLog(s, `session ${fid} forked from session ${src} at entry ${first.entryId}`);
  }, 60000);

  test("the fork goes its own way: a message there leaves the source as it was (and keeps the fork's title)", async () => {
    const before = await idleState(c, src);
    const fst = await say(c, fid, "fork question");
    expect(users(fst)).toEqual(["first question", "fork question"]);
    expect(answers(fst).length).toBe(2);
    const after = await idleState(c, src);
    expect(after.items.length).toBe(before.items.length);
    expect(users(after)).toEqual(["first question", "STUB_BASH:echo hi", "second question"]);
    const row = (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === fid);
    expect(row.title.endsWith(" (fork)")).toBe(true);
  }, 60000);

  test("a fork of a fork; a fork at the last answer; the lineage says when the source is gone", async () => {
    const fst = await idleState(c, fid);
    const a = answers(fst)[1];
    let r = await c.post(`/api/sessions/${fid}/fork`, { entryId: a.entryId });
    expect(r.status).toBe(201);
    const g = String(r.j.id);
    const gst = await idleState(c, g);
    expect(users(gst)).toEqual(["first question", "fork question"]);
    // an inherited entry (the source's first answer) can be forked from the fork too
    r = await c.post(`/api/sessions/${fid}/fork`, { entryId: first.entryId });
    expect(r.status).toBe(201);
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: second.entryId });
    expect(r.status).toBe(201);
    const whole = await idleState(c, String(r.j.id));
    expect(users(whole)).toEqual(["first question", "STUB_BASH:echo hi", "second question"]);
    // the source deleted: the fork stays, its lineage says gone
    expect((await c.post(`/api/sessions/${fid}/delete`, {})).status).toBe(200);
    const gs = (await c.get(`/api/sessions/${g}/state`)).j;
    expect(gs.forkedFrom).toEqual({ sessionId: fid, entryId: a.entryId, title: "", gone: true });
    expect(users(gs)).toEqual(["first question", "fork question"]);
  }, 60000);

  test("images in a fork's inherited messages: owner in state, ?from=<ancestor> serves the source's file, nothing else", async () => {
    const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const a = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const up = await c.post(`/api/sessions/${a}/uploads`, { name: "shot.png", data: PNG });
    expect([up.status, up.j.name]).toEqual([201, "shot.png"]);
    let r = await c.post(`/api/sessions/${a}/messages`, { text: "look", attachments: [{ name: "shot.png" }] });
    expect(r.status).toBe(202);
    const ast = await idleState(c, a);
    expect(ast.items.find((i: any) => i.type === "user").attachments[0]).toMatchObject({ name: "shot.png", image: true, owner: a });
    r = await c.post(`/api/sessions/${a}/fork`, { entryId: answers(ast)[0].entryId });
    expect(r.status).toBe(201);
    const f = String(r.j.id);
    const fst = await idleState(c, f);
    const att = fst.items.find((i: any) => i.type === "user").attachments[0];
    expect(att).toMatchObject({ name: "shot.png", owner: a });
    const img = (sid: string, q = "") => fetch(`${s.base}/api/sessions/${sid}/uploads/shot.png${q}`);
    // the URL the UI builds for it: the fork's route, from the source
    expect(UI.uploadUrl(f, att.name, att.owner)).toBe(`/api/sessions/${f}/uploads/shot.png?from=${a}`);
    let g = await img(f, `?from=${a}`);
    expect([g.status, g.headers.get("content-type")]).toEqual([200, "image/png"]);
    expect((await img(f)).status).toBe(404); // the fork's own folder has no such file
    // the fork's own upload of the same name is its own; ?from=<itself> is the same as none
    expect((await c.post(`/api/sessions/${f}/uploads`, { name: "shot.png", data: PNG })).j.name).toBe("shot.png");
    expect((await img(f)).status).toBe(200);
    expect((await img(f, `?from=${f}`)).status).toBe(200);
    // never a session it was not forked from: a sibling, its own fork (a child), a made-up or malformed id
    expect((await img(f, `?from=${src}`)).status).toBe(404);
    r = await c.post(`/api/sessions/${f}/fork`, { entryId: answers(fst)[0].entryId });
    const gf = String(r.j.id);
    expect((await img(a, `?from=${f}`)).status).toBe(404);
    for (const q of ["?from=999999", "?from=x", "?from=", "?from=../1"]) expect([q, (await img(f, q)).status]).toEqual([q, 404]);
    // a fork of the fork reaches the first source; the source deleted (its uploads are kept): still served
    expect((await idleState(c, gf)).items.find((i: any) => i.type === "user").attachments[0].owner).toBe(a);
    expect((await c.post(`/api/sessions/${a}/delete`, {})).status).toBe(200);
    expect((await img(gf, `?from=${a}`)).status).toBe(200);
    expect((await img(f, `?from=${a}`)).status).toBe(200);
  }, 60000);
});

describe.skipIf(!hasGit)("forks with their own git worktree", () => {
  const R = join(tmp, "repo");
  let pid = "";
  const wtPath = (id: string) => join(R, ".piayn", "worktrees", id);

  test("from a root session: the root's state; from a worktree session: that worktree's state (its own changes)", async () => {
    mkdirSync(R, { recursive: true });
    hostGit(R, ["init", "-q"]);
    writeFileSync(join(R, "a.txt"), "one\n");
    hostGit(R, ["add", "-A"]);
    hostGit(R, ["commit", "-q", "-m", "init"]);
    writeFileSync(join(R, "a.txt"), "one\nroot change\n");
    const pr = (await c.post("/api/projects", { path: R })).j;
    pid = pr.project?.id ?? pr.id;
    expect(pid).toBeTruthy();
    // a root session forked into a worktree
    const a = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const ast = await say(c, a, "hello");
    let r = await c.post(`/api/sessions/${a}/fork`, { entryId: answers(ast)[0].entryId, worktree: true });
    expect(r.status).toBe(201);
    const fa = String(r.j.id);
    expect(r.j.worktree).toEqual({ branch: `piayn/${fa}` });
    expect(r.j.forkedFrom).toEqual({ sessionId: a, entryId: answers(ast)[0].entryId });
    expect(readFileSync(join(wtPath(fa), "a.txt"), "utf8")).toBe("one\nroot change\n");
    const fst = await idleState(c, fa);
    expect(fst.worktree).toEqual({ branch: `piayn/${fa}` });
    expect(users(fst)).toEqual(["hello"]);
    expect(fst.items.filter((i: any) => i.type === "note").map((i: any) => i.code)).toEqual(["worktree_created"]);
    // the fork's tools work in its worktree
    const cwd = await say(c, fa, "STUB_CWD");
    expect(answers(cwd).at(-1).text).toContain(wtPath(fa));

    // a worktree session with its own change, forked: the fork's worktree starts from that worktree, not the root
    const b = String((await c.post("/api/sessions", { projectId: pid, worktree: true })).j.id);
    writeFileSync(join(wtPath(b), "a.txt"), "one\nworktree change\n");
    writeFileSync(join(wtPath(b), "new.txt"), "new in b\n");
    const bst = await say(c, b, "hi there");
    r = await c.post(`/api/sessions/${b}/fork`, { entryId: answers(bst)[0].entryId, worktree: true });
    expect(r.status).toBe(201);
    const fb = String(r.j.id);
    expect(readFileSync(join(wtPath(fb), "a.txt"), "utf8")).toBe("one\nworktree change\n");
    expect(readFileSync(join(wtPath(fb), "new.txt"), "utf8")).toBe("new in b\n");
    expect(hostGit(wtPath(fb), ["rev-parse", "--abbrev-ref", "HEAD"]).trim()).toBe(`piayn/${fb}`);

    // without its own worktree, a fork of a worktree session works in the project root (no shared folder)
    r = await c.post(`/api/sessions/${b}/fork`, { entryId: answers(bst)[0].entryId });
    expect(r.status).toBe(201);
    expect(r.j.worktree).toBeUndefined();
    const plain = String(r.j.id);
    const pst = await say(c, plain, "STUB_CWD");
    expect(pst.worktree).toBeUndefined();
    expect(answers(pst).at(-1).text).toContain(`cwd=${R}`);
    expect(answers(pst).at(-1).text).not.toContain(".piayn/worktrees");
    expect(existsSync(wtPath(plain))).toBe(false);
  }, 120000);
});

describe("fork in the web UI (index.html and the stylesheet parsed, the page's code by its AST; i18n)", () => {
  test("index.html: the fork icon, the fork menu, the lineage line above the transcript", () => {
    expect(spriteIds()).toContain("i-git-fork");
    // (#fork-menu: drawn in #app by web/features/fork since Stage 8.6i, tests/web-fork.test.tsx; Stage 3.3o: outside the sidebar)
    const doc = pageDoc();
    expect([doc.getElementById("fork-menu"), !!doc.querySelector("aside")]).toEqual([null, true]);
    const log = doc.getElementById("log"), forked = log?.firstElementChild;
    expect([log?.tagName, log?.className, forked?.id, forked?.className, forked?.hasAttribute("hidden")]).toEqual(["SECTION", "log view-chat", "forked", "col forked", true]);
    expect([hasRule(".forked"), hasRule(".s-fork")]).toEqual([true, true]);
  });

  test("app.js: the answer's Fork button only on forkable answers; the menu posts and opens the fork; lineage", () => {
    // (Stage 8.6e: the answer is React, web/features/transcript/items.tsx) Fork only on a stored, forkable answer, its
    // words fork.action: tests/web-items.test.tsx "an answer: … Fork only when forkable …", tests/web-fork.test.tsx "the
    // answer's Fork button …: only a stored, forkable answer; it opens the menu" (Stage 11.7e, D585)
    // (the menu, the POST, the lineage line: web/features/fork since Stage 8.6i, tests/web-fork.test.tsx)
    expect(callsOf(code(["web/core/page/sessions.ts"]), "callPort", "forkOpen").length).toBe(1); // (#log's click: web/core/page/sessions.ts onLogClick, Stage 8.8j)
    // (the row's fork icon: tests/web-sidebar.test.tsx "Recent: … fork and branch icons …")
    // the answer's bar stays while its fork menu is open (focus and pointer are in the menu)
    expect(decls('.answer-actions:has([aria-expanded="true"])', { wrap: "@media (hover: hover)" })?.opacity).toBe("1");
  });

  test("keys in every locale; texts", () => {
    const keys = ["fork.action", "fork.menu", "fork.here", "fork.worktree", "fork.worktreeHint", "fork.from", "fork.fromGone", "fork.rowTitle", "fork.failed", "fork.fallback", "err.not_forkable", "err.no_such_entry", "err.bad_entry"];
    for (const l of I18N_LOCALES) withLocale(l, () => { for (const k of keys) expect([l, k, I18N.has(k)]).toEqual([l, k, true]); });
    expect(withLocale("en", () => I18N.t("fork.from", { title: "Fix it" }))).toBe("Forked from “Fix it”");
    expect(withLocale("en", () => UI.requestErrorText("not_forkable", "x"))).toBe("Only an answer that called no tools can be forked");
  });
});
