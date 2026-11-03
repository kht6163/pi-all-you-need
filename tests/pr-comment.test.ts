// PR comment (Stage 3.5b, src/pr-comment.ts; D115), without a server and without GitHub: a bare agent (stub model, the
// harness clock moved ahead) with a fake gh read function, a fake write function and a fake MCP source (so a person's
// message opens the unattended gate, src/agent.ts onPersonMessage — the `auto` hint follows it).
// - the tool: a proposal (the document, details.prComment {id, nonce}, the hash, no PR title in the result), the switch
//   off (no tool), plan mode blocks it, the order of the checks (the waiting cap and the body before any gh; find ->
//   access -> open: a closed PR gh's account may not act on reads "no PR"), PiP and subagents refused, a replay finds its
//   proposal with no gh (also before the server attached), a new call before attach: prc_unavailable, `auto` after a
//   webhook's message and none after a person's, a fork starts empty (its own nonce), the log never has the body;
// - the owner's decision (post / reject): posted (the write's argv and payload, the note entry and the model's note, the
//   state field), the hash required, a compare-and-set (a second post or a reject while posting: prc_busy; decided:
//   prc_decided), pending again (a gh read refused, a write refused before GitHub), failed (moved: id / visibility /
//   name, access lost, closed, GitHub's 4xx), unknown (a write that may have gone, an answer naming no comment of the
//   PR), another process's posting row reads unknown, the switch off, a secret registered since, one PR every 20 s.
// tests/pr-comment-http.test.ts runs it over HTTP with the fake gh script.
// Run: bun test tests/pr-comment.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { extensionDefaults } from "../src/features/extensions.ts";
import { proposalView } from "../src/features/pr-comment.ts";
import { allowedGhArgs, GhError, type Gh } from "../src/github.ts";
import { allowedGhWriteArgs, GhWriteError, type GhWrite } from "../src/github-write.ts";
import { registerSecret } from "../src/mask.ts";
import type { McpToolSource } from "../src/mcp/tools.ts";
import { BOOT, createPrComment, PR_COMMENT_EXTENSION, PrCommentDoc, prCommentHash, PrCommentRefused, prCommentNote, prCommentNoteMessage, statusOf } from "../src/pr-comment.ts";
import type { SessionRemotes } from "../src/pr-watch.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { stubTools } from "./helpers/http.ts";
import { viewState } from "../src/durable-views.ts";

cleanEnv();
const tmp = tmpHome("piayn-prcomment-");
const ctx = A.context;
const MARK = "PRC-BODY-MARK-7f3a";

// ---- fakes: gh (reads), the write, an MCP source with no server
type Repo = { id: number; full_name: string; private: boolean; push: boolean };
const fake = {
  repos: new Map<string, Repo | null>(), prs: new Map<string, any>(), lists: new Map<string, any[]>(), viewer: "me",
  calls: [] as string[][], writes: [] as { args: string[]; payload: string }[], fail: undefined as GhError | undefined,
  write: undefined as undefined | ((args: string[], payload: string) => Promise<string>),
};
const fakeGh: Gh = async (args) => {
  if (!allowedGhArgs(args)) throw new Error(`not allowed: ${args.join(" ")}`);
  fake.calls.push([...args]);
  if (fake.fail) throw fake.fail;
  if (args[0] === "api" && args[1] === "user") return fake.viewer;
  if (args[0] === "pr" && args[1] === "list") return JSON.stringify(fake.lists.get(`${args[3]} ${args[4]!.slice(7)}`) ?? []);
  if (args[0] === "pr" && args[1] === "view") { const p = fake.prs.get(`${args[4]}#${args[2]}`); if (!p) throw new GhError("not_found", "HTTP 404"); return JSON.stringify(p); }
  const m = /^repos\/([^/]+\/[^/]+)$/.exec(args[1]!);
  if (args[0] === "api" && m) {
    const r = fake.repos.get(m[1]!);
    if (r === null) throw new GhError("not_found", "HTTP 404");
    const v = r ?? { id: 100, full_name: m[1]!, private: false, push: true };
    return JSON.stringify({ id: v.id, full_name: v.full_name, private: v.private, permissions: { push: v.push } });
  }
  throw new Error(`fake gh: ${args.join(" ")}`);
};
const fakeWrite: GhWrite = async (args, payload) => {
  if (!allowedGhWriteArgs(args)) throw new GhWriteError("failed", "refused", "no");
  fake.writes.push({ args: [...args], payload });
  if (fake.write) return fake.write([...args], payload);
  const n = /issues\/(\d+)\//.exec(args[3]!)![1];
  const repo = /^repos\/([^/]+\/[^/]+)\//.exec(args[3]!)![1];
  return JSON.stringify({ id: 900 + fake.writes.length, html_url: `https://github.com/${repo}/pull/${n}#issuecomment-${900 + fake.writes.length}` });
};
const mcpSource: McpToolSource = {
  effective: () => [], cachedTools: () => undefined, acquire: async () => { throw new Error("no server"); }, instancesOf: () => [],
  onToolsChanged: () => () => {}, onConfigChange: () => () => {}, refreshTools: async () => {},
} as any;
const prJson = (repo: string, n: number, o: Record<string, unknown> = {}) => ({
  number: n, url: `https://github.com/${repo}/pull/${n}`, title: "Fix the parser", author: { login: "me" }, state: "OPEN", headRefName: "feat-x", baseRefName: "main",
  isCrossRepository: false, headRepository: { name: repo.split("/")[1] }, headRepositoryOwner: { login: repo.split("/")[0] }, ...o,
});
/** Repository `repo` with open PR `n` on branch feat-x (pushable). */
const pr = (repo: string, n: number, o: Record<string, unknown> = {}) => {
  fake.prs.set(`${repo}#${n}`, prJson(repo, n, o));
  fake.lists.set(`${repo} feat-x`, [{ number: n, url: `https://github.com/${repo}/pull/${n}`, headRepositoryOwner: { login: repo.split("/")[0] } }]);
};
async function until<T>(f: () => Promise<T | undefined | false> | T | undefined | false, ms = 10_000, what = "condition"): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(15);
  }
}

describe("pure parts", () => {
  test("the hash binds repository id, name, visibility, PR and body; the notes; a posting row of another process is unknown", () => {
    const b = { repoId: 1, repo: "o/n", private: false, number: 3, body: "hi" };
    const h = prCommentHash(b);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    for (const o of [{ repoId: 2 }, { repo: "o/m" }, { private: true }, { number: 4 }, { body: "hi " }]) expect(prCommentHash({ ...b, ...o })).not.toBe(h);
    expect(PrCommentDoc.definition).toMatchObject({ kind: "piayn.pr-comments", version: 1, scope: "conversation", fork: "initial" });
    expect(prCommentNote({ event: "posted", id: 3, number: 12 })).toEqual({ event: "posted", params: { id: 3, number: 12 }, text: "Your proposed comment [3] was posted on PR #12." });
    expect(prCommentNote({ event: "failed", id: 3, number: 12, code: "prc_moved" })?.params).toEqual({ id: 3, number: 12, code: "prc_moved" });
    expect(prCommentNote({ event: "failed", id: 3, number: 12, code: "<b>" })?.params.code).toBe("prc_gh_failed");
    for (const bad of [null, {}, { event: "posted", id: 0, number: 1 }, { event: "x", id: 1, number: 1 }, { event: "posted", id: 1, number: "2" }]) expect(prCommentNote(bad)).toBeUndefined();
    const d = { id: 3, number: 12, at: 1 };
    expect([
      prCommentNoteMessage({ ...d, event: "posted", url: "https://github.com/o/n/pull/12#issuecomment-5" }), prCommentNoteMessage({ ...d, event: "rejected" }),
      prCommentNoteMessage({ ...d, event: "failed", code: "prc_moved" }), prCommentNoteMessage({ ...d, event: "unknown" }),
    ]).toEqual([
      "[note] The user posted your proposed comment [3] on PR #12: https://github.com/o/n/pull/12#issuecomment-5.", "[note] The user did not post your proposed comment [3] on PR #12.",
      "[note] Your proposed comment [3] on PR #12 was not posted (prc_moved).", "[note] Your proposed comment [3] on PR #12 may have been posted; it will not be retried — check PR #12.",
    ]);
    expect([statusOf({ status: "posting", boot: BOOT }), statusOf({ status: "posting", boot: "other" }), statusOf({ status: "posting" }), statusOf({ status: "pending" })]).toEqual(["posting", "unknown", "unknown", "pending"]);
  });
});

describe("the tool and the owner's decision in a bare agent", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  let agent: Opened, offset = 0, on = true;
  const dir = join(tmp, "agent");
  const remotes = new Map<string, SessionRemotes>();
  const changed: string[] = [], logs: string[] = [];
  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    agent = await A.openAgent({
      stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (...a: unknown[]) => logs.push(a.map(String).join(" ")), now: () => Date.now() + offset,
      extensions: { isEnabled: (id: string) => (id === PR_COMMENT_EXTENSION ? on : extensionDefaults.isEnabled(id)), onChange: (fn: any) => { switchFns.push(fn); } } as any,
      prComment: { gh: fakeGh, ghWrite: fakeWrite }, mcp: mcpSource,
    });
    agent.harness.resume();
    agent.prComment!.attach({ remotes: async (cid) => remotes.get(cid) ?? { remotes: [] }, onChange: (id) => changed.push(id) });
  });
  const switchFns: ((v: { id: string; on: boolean }) => void)[] = [];
  const turn = (v: boolean) => { on = v; for (const fn of switchFns) fn({ id: PR_COMMENT_EXTENSION, on: v }); };
  afterAll(async () => { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); });
  const session = async (repo: string) => {
    const c: any = await A.createSession(agent, dir);
    remotes.set(String(c.id), { remotes: [{ name: "origin", repo }], branch: "feat-x" });
    return c;
  };
  const items = async (c: any) => { const v = await viewState(c, ctx); const s = A.summarize(v.value); v.dispose?.(); return s; };
  /** One pr_comment call (requestId: a webhook's "hook-…" makes a turn a person did not start). */
  const call = async (c: any, args: unknown, requestId?: string) => {
    await A.sendMessage(c, `STUB_TOOL:pr_comment ${JSON.stringify(args)}`, requestId, undefined, "steer", undefined, undefined, agent.chooseNext);
    await c.waitForIdle(ctx);
    return (await items(c)).items.filter((i: any) => i.type === "tool").at(-1);
  };
  const list = (c: any) => agent.prComment!.list(String(c.id));
  const post = (c: any, id: number, expect?: string) => agent.prComment!.post(c, { id, expect: expect ?? "", peer: "100.64.0.9" });
  const code = (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof PrCommentRefused ? `${e.status} ${e.code}${e.params ? ` ${JSON.stringify(e.params)}` : ""}` : `throw ${String(e)}`));
  const body = (text: string) => `${text} ${MARK}`;

  test("a proposal: the document, details {id, nonce}, the hash; the result names no title; the tool follows the switch; plan mode blocks it", async () => {
    pr("o/a1", 7);
    fake.repos.set("o/a1", { id: 4242, full_name: "o/a1", private: true, push: true });
    const c = await session("o/a1");
    const t = await call(c, { body: body("Fixed in the second commit.\r\nSee https://example.com/x.") });
    expect([t.status, t.output]).toEqual(["done", "Proposed comment [1] on PR #7: it waits for the owner, who posts or rejects it under this call. You will get a note with the outcome. Do not propose it again."]);
    const [p] = await list(c);
    expect(t.prComment).toEqual({ id: 1, nonce: p!.nonce });
    expect(p).toMatchObject({ id: 1, repo: "o/a1", repoId: 4242, private: true, number: 7, url: "https://github.com/o/a1/pull/7", title: "Fix the parser", status: "pending",
      body: body("Fixed in the second commit.\nSee https://example.com/x."), warnings: { links: ["example.com"], mentions: [] }, counts: { links: 1, mentions: 0 } });
    expect(p!.nonce).toMatch(/^[0-9a-f]{12}$/);
    expect(p!.hash).toBe(prCommentHash(p!));
    expect(p!.auto).toBeUndefined();
    expect(t.output).not.toContain("Fix the parser");
    expect(await agent.prComment!.field(String(c.id))).toEqual({ prComments: { pending: 1, rev: 1 } });
    expect(changed).toContain(String(c.id));
    // the switch off: no tool offered; on again: offered
    turn(false);
    const offered = async () => { await A.sendMessage(c, "STUB_TOOLS", undefined, undefined, "steer", undefined, undefined, agent.chooseNext); await c.waitForIdle(ctx); return stubTools((await items(c)).items.filter((i: any) => i.type === "assistant").at(-1).text).names; };
    expect(await offered()).not.toContain("pr_comment");
    turn(true);
    expect(await offered()).toContain("pr_comment");
    // plan mode: blocked like any tool outside the read-only set
    await A.setPlanMode(c, true, agent);
    const n0 = fake.calls.length;
    const blocked = await call(c, { body: "In plan mode." });
    expect(blocked.status).toBe("error");
    expect(fake.calls.length).toBe(n0);
    await A.setPlanMode(c, false, agent);
    // a read-only session: blocked the same way
    await c.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, c.id)).toolset = "read-only"; }, ctx);
    const ro = await call(c, { body: "In a read-only session." });
    expect([ro.status, fake.calls.length]).toEqual(["error", n0]);
    await c.commit(async (tx: any) => { delete (await tx.doc(A.SessionMeta, c.id)).toolset; }, ctx);
    expect((await list(c)).length).toBe(1);
  }, 30_000);

  test("the order of the checks: the cap and the body before gh; find -> access -> open; PiP and subagents; a bad pr", async () => {
    pr("o/b1", 3);
    const c = await session("o/b1");
    // the body: refused before any gh call
    let n0 = fake.calls.length;
    for (const [b, want] of [["Thanks @alice", "prc_mention_other"], ["/deploy now", "prc_command"], ["", "prc_empty"], ["![x](https://h/x.png)", "prc_image"]] as const) {
      expect([b, (await call(c, { body: b })).output]).toEqual([b, expect.stringContaining(`(${want}).`)]);
    }
    expect((await call(c, { body: "ok", pr: "o/n#3" })).output).toContain("(prc_bad_pr).");
    expect(fake.calls.length).toBe(n0);
    // a closed PR gh's account may not act on: no PR (not "closed": no oracle); with access: not open
    fake.prs.set("o/b1#4", prJson("o/b1", 4, { state: "CLOSED", author: { login: "stranger" } }));
    fake.repos.set("o/b1", { id: 5, full_name: "o/b1", private: false, push: false });
    expect((await call(c, { body: "x", pr: "4" })).output).toBe("Nothing was proposed: there is no such open PR in this session's repository that gh's account may comment on (prc_no_pr).");
    expect((await call(c, { body: "x", pr: "99" })).output).toContain("(prc_no_pr).");
    fake.repos.set("o/b1", { id: 5, full_name: "o/b1", private: false, push: true });
    expect((await call(c, { body: "x", pr: "#4" })).output).toBe("Nothing was proposed: PR #4 is closed (prc_not_open).");
    // gh's refusals: their codes, never gh's words
    fake.fail = new GhError("budget", "waiting: at most 600 gh calls an hour");
    expect((await call(c, { body: "x" })).output).toContain("(prc_gh_busy).");
    fake.fail = new GhError("unsafe_project", "x", { project: "dotfiles", what: "gh's folder" });
    expect((await call(c, { body: "x" })).output).toContain("(gh_unsafe_project).");
    fake.fail = new GhError("failed", "HTTP 500 odd words XYZZY");
    expect((await call(c, { body: "x" })).output).toBe("Nothing was proposed: GitHub could not be asked (see the server log) (prc_gh_failed).");
    fake.fail = undefined;
    expect(logs.some((l) => l.includes("XYZZY"))).toBe(true); // (the server log has gh's words, masked)
    // no github.com remote (an Enterprise one only)
    const e = await session("o/b2");
    remotes.set(String(e.id), { remotes: [{ name: "origin", repo: "o/b2", host: "ghe.example.com" }], branch: "feat-x" });
    expect((await call(e, { body: "x" })).output).toContain("(prc_no_remote).");
    // the cap: five waiting, the sixth refused before gh
    for (let i = 0; i < 5; i++) expect((await call(c, { body: `Note ${i}` })).output).toContain(`Proposed comment [${i + 1}]`);
    n0 = fake.calls.length;
    expect((await call(c, { body: "One more" })).output).toContain("(prc_too_many).");
    expect(fake.calls.length).toBe(n0);
    // PiP's conversation and a subagent: refused, no gh
    const pip = await session("o/b1");
    await pip.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, pip.id)).pip = true; }, ctx);
    const sub = await session("o/b1");
    await sub.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, sub.id)).parent = { sessionId: String(c.id), kind: "subagent", name: "x" }; }, ctx);
    n0 = fake.calls.length;
    expect((await call(pip, { body: "x" })).output).toContain("(project_unavailable).");
    expect((await call(sub, { body: "x" })).output).toContain("(prc_subagent).");
    expect(fake.calls.length).toBe(n0);
  }, 40_000);

  test("a replay finds its proposal without gh (also before attach); a new call before attach: prc_unavailable", async () => {
    pr("o/c1", 5);
    const c = await session("o/c1");
    await call(c, { body: "First." });
    const [p] = await list(c);
    // a second instance on the same harness, never attached (as a replay right after a restart)
    const pc2 = createPrComment({ gh: fakeGh, ghWrite: fakeWrite, meta: A.SessionMeta, harness: () => agent.harness, log: () => {}, enabled: () => true, now: Date.now });
    const key: string = (p as any).key, taskId = key.slice(0, key.indexOf(":")), callId = key.slice(key.indexOf(":") + 1);
    const n0 = fake.calls.length;
    const api = (k: string[]) => ({ conversationId: c.id, taskId: k[0], callId: k[1], commit: (fn: any, cx: any) => c.commit(fn, cx) });
    const again = await pc2.tool.execute({ body: "First." }, api([taskId, callId]), ctx);
    expect(again).toEqual({ output: [{ type: "text", text: "Proposed comment [1] on PR #5: it waits for the owner, who posts or rejects it under this call. You will get a note with the outcome. Do not propose it again." }], details: { prComment: { id: 1, nonce: p!.nonce } } });
    expect(await pc2.tool.execute({ body: "Other." }, api(["999", "x"]), ctx)).toMatchObject({ isError: true, output: [{ text: "Nothing was proposed: PR comment is not ready yet; try again (prc_unavailable)." }] });
    // the attached instance: the same key again is the same proposal (no gh)
    expect(await agent.prComment!.tool.execute({ body: "Changed?" }, api([taskId, callId]), ctx)).toEqual(again);
    expect(fake.calls.length).toBe(n0);
    expect((await list(c)).length).toBe(1);
  }, 30_000);

  test("(review of 3.5b) the PR's title is stored without what nobody sees (bidi, zero-width)", async () => {
    pr("o/t1", 5, { title: "Fix \u202Eipa/emca\u202C the\u200B parser\u2066x" });
    const c = await session("o/t1");
    await call(c, { body: "Title check." });
    const [p] = await list(c);
    expect(p!.title).toBe("Fix ipa/emca the parserx");
    expect(proposalView(p!, false).title).toBe("Fix ipa/emca the parserx");
  }, 30_000);

  test("auto: after a webhook's message; none after a person's (the gate opened); a fork starts empty with its own nonce", async () => {
    pr("o/d1", 9);
    const c = await session("o/d1");
    const t1 = await call(c, { body: "From a hook turn." }, "hook-abc");
    expect((await list(c)).find((p) => p.id === t1.prComment.id)?.auto).toBe("webhook");
    await A.notePersonMessage(String(c.id));
    const t2 = await call(c, { body: "From a person's turn." });
    expect((await list(c)).find((p) => p.id === t2.prComment.id)?.auto).toBeUndefined();
    // a fork: the inherited calls name proposals of the source (ids 1, 2); its own document starts empty
    const fork: any = await A.forkSession(agent, c, (await items(c)).items.at(-1).entryId, { id: "", path: dir });
    remotes.set(String(fork.id), { remotes: [{ name: "origin", repo: "o/d1" }], branch: "feat-x" });
    expect(await list(fork)).toEqual([]);
    const t3 = await call(fork, { body: "In the fork." });
    expect(t3.prComment.id).toBe(1);
    expect(t3.prComment.nonce).not.toBe(t1.prComment.nonce);
    const inherited = (await items(fork)).items.filter((i: any) => i.type === "tool" && i.prComment).map((i: any) => i.prComment);
    expect(inherited.length).toBe(3);
    expect((await list(fork)).map((p) => [p.id, p.nonce])).toEqual([[1, t3.prComment.nonce]]);
  }, 30_000);

  test("post: the one write argv, the body on stdin as approved; the note entry and the model's note; the state; decided after", async () => {
    pr("o/e1", 11);
    fake.repos.set("o/e1", { id: 77, full_name: "o/e1", private: false, push: true });
    const c = await session("o/e1");
    await call(c, { body: body("Looks good:\r\n- tests pass") });
    const [p] = await list(c);
    expect(await code(agent.prComment!.post(c, { id: 1, expect: "0".repeat(64), peer: "x" }))).toBe("409 prc_changed");
    expect(await code(post(c, 9, p!.hash))).toBe("404 prc_no_such");
    const w0 = fake.writes.length;
    const done = await post(c, 1, p!.hash);
    expect(fake.writes.slice(w0)).toEqual([{ args: ["api", "--method", "POST", "repos/o/e1/issues/11/comments", "--input", "-"], payload: JSON.stringify({ body: body("Looks good:\n- tests pass") }) }]);
    expect(done).toMatchObject({ status: "posted", commentId: 900 + fake.writes.length, commentUrl: `https://github.com/o/e1/pull/11#issuecomment-${900 + fake.writes.length}` });
    expect((await list(c))[0]).toMatchObject({ status: "posted", decidedAt: expect.any(Number) });
    expect((await list(c))[0]!.boot).toBe(BOOT);
    const notes = (await items(c)).items.filter((i: any) => i.type === "note" && i.code?.startsWith("prc_"));
    expect(notes.map((n: any) => [n.code, n.params])).toEqual([["prc_posted", { id: 1, number: 11 }]]);
    // the model reads the note at its next turn
    await A.sendMessage(c, "STUB_NOTES", undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
    await c.waitForIdle(ctx);
    expect((await items(c)).items.filter((i: any) => i.type === "assistant").at(-1).text).toContain(`[note] The user posted your proposed comment [1] on PR #11: ${done.commentUrl}.`);
    expect(await agent.prComment!.field(String(c.id))).toEqual({ prComments: { pending: 0, rev: 3 } });
    expect(await code(post(c, 1, p!.hash))).toBe("409 prc_decided");
    expect(await code(agent.prComment!.reject(c, { id: 1, peer: "x" }))).toBe("409 prc_decided");
    // the audit log: the peer, never the body
    expect(logs.some((l) => /PR comment \[1\] posted to o\/e1#11 \(comment \d+, \d+ chars, peer 100\.64\.0\.9\)/.test(l))).toBe(true);
    // (review of 3.5b) the approval itself, before anything was asked, and a refused one: the peer too
    expect(logs.some((l) => /PR comment \[1\] to o\/e1#11 approved, posting \(\d+ chars; peer 100\.64\.0\.9\)/.test(l))).toBe(true);
    expect(logs.some((l) => /PR comment \[1\] post refused \(prc_changed; peer x\)/.test(l))).toBe(true);
    expect(logs.some((l) => l.includes(MARK))).toBe(false);
  }, 30_000);

  test("compare-and-set: a second post or a reject while one posts is prc_busy; reject; one PR every 20 s; the switch off; a secret registered since", async () => {
    pr("o/f1", 12);
    const c = await session("o/f1");
    for (const b of ["One.", "Two.", "Three.", "Four."]) await call(c, { body: b });
    const ps = await list(c);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    fake.write = async (args) => { await gate; return JSON.stringify({ id: 5, html_url: "https://github.com/o/f1/pull/12#issuecomment-5" }); };
    const w1 = fake.writes.length;
    const first = post(c, 1, ps[0]!.hash);
    await until(async () => (await list(c))[0]!.status === "posting", 5000, "posting");
    // (review of 3.5b) another proposal on the same PR while one posts: refused in the preview, no second write
    expect(await code(post(c, 2, ps[1]!.hash))).toBe('429 prc_gh_busy {"retryAfter":20}');
    expect((await list(c))[1]!.status).toBe("pending");
    expect(await code(post(c, 1, ps[0]!.hash))).toBe("409 prc_busy");
    expect(await code(agent.prComment!.reject(c, { id: 1, peer: "x" }))).toBe("409 prc_busy");
    release();
    expect((await first).status).toBe("posted");
    expect(fake.writes.length).toBe(w1 + 1);
    fake.write = undefined;
    // the same PR again at once: 429 with the seconds to wait (nothing changed)
    expect(await code(post(c, 2, ps[1]!.hash))).toMatch(/^429 prc_gh_busy \{"retryAfter":(19|20)\}$/);
    expect((await list(c))[1]!.status).toBe("pending");
    offset += 21_000;
    // reject: rejected, a note
    expect((await agent.prComment!.reject(c, { id: 2, peer: "x" })).status).toBe("rejected");
    expect((await items(c)).items.filter((i: any) => i.type === "note" && i.code === "prc_rejected").length).toBe(1);
    // the switch off: a post refused; a reject still clears a leftover (it runs nothing on the host)
    turn(false);
    expect(await code(post(c, 3, ps[2]!.hash))).toBe("409 prc_off");
    expect((await agent.prComment!.reject(c, { id: 4, peer: "x" })).status).toBe("rejected");
    turn(true);
    // a secret registered after the proposal: refused (422), still pending
    const secret = "prc-later-secret-0123456789abcdef";
    await call(c, { body: `Token ${secret} here` });
    const p5 = (await list(c)).find((p) => p.body.includes(secret))!;
    expect(proposalView(p5, true).masked).toBe(false);
    registerSecret(secret, "test");
    // the page's view: masked (its Post… button off); the post: refused
    expect(proposalView(p5, true)).toMatchObject({ masked: true, firstRepo: true, status: "pending" });
    expect(await code(post(c, p5.id, p5.hash))).toBe("422 prc_secret");
    expect((await list(c)).find((p) => p.id === p5.id)!.status).toBe("pending");
  }, 30_000);

  test("outcomes: pending again (a refused read, a write refused before GitHub), failed (moved, access, closed, 4xx), unknown (maybe, an odd answer), another process's posting row", async () => {
    pr("o/g1", 20);
    fake.repos.set("o/g1", { id: 300, full_name: "o/g1", private: false, push: true });
    const c = await session("o/g1");
    for (let i = 0; i < 5; i++) await call(c, { body: `Comment ${i}.` });
    const h = async (id: number) => (await list(c)).find((p) => p.id === id)!;
    const step = () => { offset += 21_000; };
    // a refused read: pending again with its code (no write); then it posts
    fake.fail = new GhError("rate_limited", "API rate limit exceeded");
    let w0 = fake.writes.length;
    expect(await code(post(c, 1, (await h(1)).hash))).toBe("429 prc_gh_busy");
    expect([(await h(1)).status, (await h(1)).error, fake.writes.length]).toEqual(["pending", "prc_gh_busy", w0]);
    fake.fail = undefined;
    step();
    // a write refused before GitHub took it (gh signed out): pending again
    fake.write = async () => { throw new GhWriteError("signed_out", "authentication required", "no"); };
    expect(await code(post(c, 1, (await h(1)).hash))).toBe("503 prc_gh_signed_out");
    expect((await h(1)).status).toBe("pending");
    step();
    // (review of 3.5b) refused before GitHub was asked on the server's side (its working folder): pending again, no note
    fake.write = async () => { throw new GhWriteError("failed", "refused: gh's working folder is not a folder of the server's own", "no"); };
    expect(await code(post(c, 1, (await h(1)).hash))).toBe("502 prc_gh_failed");
    expect([(await h(1)).status, (await h(1)).error]).toEqual(["pending", "prc_gh_failed"]);
    step();
    // a refusal with params (a project holding gh's files): kept for the card's text, gone with the next try
    fake.write = async () => { throw new GhWriteError("unsafe_project", "refused", "no", { project: "Proj A", what: "gh" }); };
    expect(await code(post(c, 1, (await h(1)).hash))).toBe('409 gh_unsafe_project {"project":"Proj A"}');
    expect([(await h(1)).status, (await h(1)).error, (await h(1)).errorParams]).toEqual(["pending", "gh_unsafe_project", { project: "Proj A" }]);
    expect(proposalView(await h(1), false)).toMatchObject({ error: "gh_unsafe_project", errorParams: { project: "Proj A" } });
    fake.write = undefined;
    step();
    expect((await post(c, 1, (await h(1)).hash)).status).toBe("posted");
    expect([(await h(1)).error, (await h(1)).errorParams]).toEqual([undefined, undefined]);
    step();
    // GitHub refused it (422): failed, with a note
    fake.write = async () => { throw new GhWriteError("failed", "HTTP 422: Validation Failed", "no", undefined, true); };
    expect(await code(post(c, 2, (await h(2)).hash))).toBe("502 prc_gh_refused");
    expect([(await h(2)).status, (await h(2)).error]).toEqual(["failed", "prc_gh_refused"]);
    step();
    // it may have been posted: unknown, never again
    fake.write = async () => { throw new GhWriteError("failed", "gh took too long", "maybe"); };
    expect(await code(post(c, 3, (await h(3)).hash))).toBe("502 prc_unknown");
    expect((await h(3)).status).toBe("unknown");
    step();
    fake.write = async () => JSON.stringify({ id: 9, html_url: "https://github.com/o/g1/issues/20#issuecomment-9" });
    expect(await code(post(c, 4, (await h(4)).hash))).toBe("502 prc_unknown");
    fake.write = undefined;
    step();
    const noteCodes = (await items(c)).items.filter((i: any) => i.type === "note" && i.code?.startsWith("prc_")).map((i: any) => i.code);
    expect(noteCodes).toEqual(["prc_posted", "prc_failed", "prc_unknown", "prc_unknown"]);
    // moved: the repository's id, visibility, name; access lost; closed
    const more = await session("o/g1");
    for (let i = 0; i < 5; i++) await call(more, { body: `More ${i}.` });
    const m = async (id: number) => (await list(more)).find((p) => p.id === id)!;
    w0 = fake.writes.length;
    fake.repos.set("o/g1", { id: 301, full_name: "o/g1", private: false, push: true });
    expect(await code(post(more, 1, (await m(1)).hash))).toBe('409 prc_moved {"what":"id"}');
    fake.repos.set("o/g1", { id: 300, full_name: "o/g1", private: true, push: true });
    expect(await code(post(more, 2, (await m(2)).hash))).toBe('409 prc_moved {"what":"visibility"}');
    fake.repos.set("o/g1", { id: 300, full_name: "x/g1", private: false, push: true });
    expect(await code(post(more, 3, (await m(3)).hash))).toBe('409 prc_moved {"what":"name"}');
    fake.repos.set("o/g1", { id: 300, full_name: "o/g1", private: false, push: false });
    fake.prs.set("o/g1#20", prJson("o/g1", 20, { author: { login: "stranger" } }));
    expect(await code(post(more, 4, (await m(4)).hash))).toBe("403 prc_no_access");
    fake.repos.set("o/g1", { id: 300, full_name: "o/g1", private: false, push: true });
    fake.prs.set("o/g1#20", prJson("o/g1", 20, { state: "MERGED" }));
    expect(await code(post(more, 5, (await m(5)).hash))).toBe('409 prc_not_open {"state":"merged"}');
    expect(fake.writes.length).toBe(w0);
    expect((await list(more)).map((p) => [p.status, p.error])).toEqual([["failed", "prc_moved"], ["failed", "prc_moved"], ["failed", "prc_moved"], ["failed", "prc_no_access"], ["failed", "prc_not_open"]]);
    // a posting row another process left (the server stopped mid-post): unknown, refused as decided
    pr("o/g2", 1);
    const odd = await session("o/g2");
    await call(odd, { body: "Left posting." });
    await odd.commit(async (tx: any) => { const d = await tx.doc(PrCommentDoc, odd.id); d.proposals[0].status = "posting"; d.proposals[0].boot = "another-process"; }, ctx);
    expect(statusOf((await list(odd))[0]!)).toBe("unknown");
    expect(await code(post(odd, 1, (await list(odd))[0]!.hash))).toBe("409 prc_decided");
    expect(await code(agent.prComment!.reject(odd, { id: 1, peer: "x" }))).toBe("409 prc_decided");
    expect(logs.some((l) => l.includes(MARK))).toBe(false);
  }, 60_000);
});
