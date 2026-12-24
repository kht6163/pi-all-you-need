// The Changes view's commit over HTTP (Stage 9.9e, D474-D476; src/features/commit.ts): GET /api/sessions/:id/commit
// (the branch, the author from the repository or the owner's global file, the hooks), POST {action: preview | commit |
// undo} — the commit and the undo each a transcript note the agent sees and a log line with the peer, the session's last
// commit the only one an undo takes, a pushed one refused (data/push.json); refused while the session or another
// session in the same folder works (preview is not); the answers and refusals masked; a session that is gone 404.
// STUB server (PIAYN_STUB=1) on 127.0.0.1, a temp PIAYN_HOME. Run: bun test tests/commit-http.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pushedShas } from "../src/features/commit.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { hostHomeOf, startServer, waitLog, type Srv } from "./helpers/server.ts";
import { pollState } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();
const tmp = tmpHome("piayn-commit-http-");
mkdirSync(join(tmp, "fake-home"), { recursive: true });
const hostGit = hostGitFor(join(tmp, "fake-home"), { trim: true });
const SECRET = "commit-http-stub-secret-0123456789abcdef";
const home = join(tmp, "home");
const READ_FAIL = join(tmp, "live-read-fail"); // (13.2i) the reads its lines name fail while it is there (src/live-folders.ts)
let s: Srv;
// the system git config the commit reads: the server's GIT_CONFIG_SYSTEM, a file of the test's (never /etc/gitconfig)
const sysFile = join(tmp, "system.gitconfig");
writeFileSync(sysFile, "");
beforeAll(async () => { s = await startServer({ home, env: { PIAYN_STUB_SECRET: SECRET, PIAYN_LIVE_READ_FAIL: READ_FAIL, GIT_CONFIG_SYSTEM: sysFile } }); }, 40_000);
afterAll(async () => { await s?.stop(); });

const J = () => ({ "content-type": "application/json", origin: s.base });
const get = async (p: string) => { const r = await fetch(`${s.base}${p}`); return { status: r.status, j: await r.json().catch(() => null) as any }; };
const post = async (p: string, body: unknown) => { const r = await fetch(`${s.base}${p}`, { method: "POST", headers: J(), body: typeof body === "string" ? body : JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => null) as any }; };
const pids = new Map<string, string>();
async function session(path: string, worktree = false): Promise<string> {
  if (!pids.has(path)) { const p = (await post("/api/projects", { path })).j; pids.set(path, p.project?.id ?? p.id); }
  const r = (await post("/api/sessions", { projectId: pids.get(path), ...(worktree ? { worktree: true } : {}) })).j;
  return String(r.id);
}
const until = (id: string, ok: (st: any) => unknown) => pollState({ get }, id, (st) => (ok(st) ? st : undefined), { ms: 15_000 });
const idle = (id: string) => until(id, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued));
let n = 0;
function repo(identity = true): string {
  const R = join(tmp, `repo${++n}`);
  mkdirSync(R, { recursive: true });
  hostGit(R, ["init", "-q"]);
  if (identity) { hostGit(R, ["config", "user.name", "Repo Person"]); hostGit(R, ["config", "user.email", "repo@example.com"]); }
  writeFileSync(join(R, "a.txt"), "a\n"); writeFileSync(join(R, "b.txt"), "b\n");
  hostGit(R, ["add", "-A"]); hostGit(R, ["commit", "-qm", "first"]);
  return R;
}
async function commit(sid: string, paths: { path: string }[], message = "the subject") {
  const pv = await post(`/api/sessions/${sid}/commit`, { action: "preview", paths });
  expect(pv.status).toBe(200);
  return post(`/api/sessions/${sid}/commit`, { action: "commit", paths, message, head: pv.j.preview.head, tree: pv.j.preview.tree });
}

describe("POST /commit", () => {
  test("GET, preview, commit, undo: notes the agent sees, log lines with the peer, the last commit only, a pushed one refused", async () => {
    const R = repo();
    const sid = await session(R);
    const info = await get(`/api/sessions/${sid}/commit`);
    expect(info.status).toBe(200);
    expect(info.j).toMatchObject({ ok: true, git: true, branch: "main", identity: { name: "Repo Person", email: "repo@example.com", from: "repo" }, hooks: [], signing: false });
    expect(info.j.head).toBe(hostGit(R, ["rev-parse", "HEAD"]));
    writeFileSync(join(R, "a.txt"), "a2\n"); writeFileSync(join(R, "b.txt"), "b2\n");
    const head0 = hostGit(R, ["rev-parse", "HEAD"]);
    const c = await commit(sid, [{ path: "a.txt" }]);
    expect(c.status).toBe(200);
    expect(c.j).toEqual({ ok: true, commit: { sha: hostGit(R, ["rev-parse", "HEAD"]), short: c.j.commit.sha.slice(0, 7), branch: "main", subject: "the subject", files: 1 } });
    expect(hostGit(R, ["status", "--porcelain=v1"])).toBe("M b.txt");
    await waitLog(s, new RegExp(`session ${sid}: committed ${c.j.commit.short} on main \\(1 file; peer 127\\.0\\.0\\.1\\)`));
    // the undo: only the last commit; a pushed one refused; then soft
    expect((await post(`/api/sessions/${sid}/commit`, { action: "undo", sha: head0 })).j.code).toBe("commit_undo_gone");
    const pid = pids.get(R)!;
    const pushFile = join(home, "data", "push.json");
    writeFileSync(pushFile, JSON.stringify({ v: 1, projects: { [pid]: { repo: "acme/api", confirmedAt: 1, branches: [{ name: "main", sha: c.j.commit.sha, at: 1 }] } } }));
    expect((await post(`/api/sessions/${sid}/commit`, { action: "undo", sha: c.j.commit.sha })).j.code).toBe("commit_pushed");
    writeFileSync(pushFile, JSON.stringify({ v: 1, projects: {} }));
    const u = await post(`/api/sessions/${sid}/commit`, { action: "undo", sha: c.j.commit.sha });
    expect(u).toEqual({ status: 200, j: { ok: true, undone: { sha: c.j.commit.sha, branch: "main" } } });
    expect(hostGit(R, ["rev-parse", "HEAD"])).toBe(head0);
    await waitLog(s, `session ${sid}: undid commit ${c.j.commit.short} on main (peer 127.0.0.1)`);
    expect((await post(`/api/sessions/${sid}/commit`, { action: "undo", sha: c.j.commit.sha })).j.code).toBe("commit_undo_gone"); // undone once
    const st = await idle(sid);
    expect(st.items.filter((i: any) => i.type === "note").map((i: any) => [i.code, i.params])).toEqual([
      ["commit_made", { sha7: c.j.commit.short, branch: "main", count: 1, subject: "the subject" }],
      ["commit_undone", { sha7: c.j.commit.short, branch: "main" }],
    ]);
    expect((await post(`/api/sessions/${sid}/messages`, { text: "STUB_NOTES" })).status).toBe(202);
    const after = await until(sid, (x) => !x.busy && [...x.items].reverse().find((i: any) => i.type === "assistant")?.text?.includes("[note]"));
    const text = [...after.items].reverse().find((i: any) => i.type === "assistant").text;
    expect(text).toContain(`[note] The user committed 1 file on main from the Changes view as ${c.j.commit.short} "the subject": a.txt.`);
    expect(text).toContain(`[note] The user undid commit ${c.j.commit.short} on main: HEAD is back at ${head0.slice(0, 7)}`);
  }, 60_000);

  test("the owner's global file gives the author; bad requests; a known secret refused and masked; routes that are not there", async () => {
    const R = repo(false);
    mkdirSync(hostHomeOf(home), { recursive: true });
    writeFileSync(join(hostHomeOf(home), ".gitconfig"), "[user]\n\tname = Global Person\n\temail = global@example.com\n");
    const sid = await session(R);
    expect((await get(`/api/sessions/${sid}/commit`)).j.identity).toEqual({ name: "Global Person", email: "global@example.com", from: "global" });
    writeFileSync(join(R, "notes.txt"), `token ${SECRET}\n`);
    writeFileSync(join(R, `key-${SECRET}.txt`), "x\n");
    // (Stage 13.0g, D669) masking off: neither a known secret, a GitHub token nor a key's shape is refused or asked about
    writeFileSync(join(R, "ghp.txt"), `ghp_${"a1B2c3D4e5F6".repeat(3)}\nsk-ant-api03-${"Zq9x".repeat(12)}\n`);
    const two = [{ path: "ghp.txt" }, { path: "notes.txt" }];
    const off = await post(`/api/sessions/${sid}/commit`, { action: "preview", paths: two });
    expect([off.status, off.j.preview.warnings]).toEqual([200, []]);
    await maskingOn(s);
    expect((await post(`/api/sessions/${sid}/commit`, { action: "preview", paths: two })).j).toMatchObject({ code: "commit_secret", params: { paths: ["ghp.txt", "notes.txt"] } });
    const sec = await post(`/api/sessions/${sid}/commit`, { action: "preview", paths: [{ path: "notes.txt" }] });
    expect([sec.status, sec.j.code, sec.j.params]).toEqual([409, "commit_secret", { paths: ["notes.txt"] }]);
    const named = await post(`/api/sessions/${sid}/commit`, { action: "preview", paths: [{ path: `key-${SECRET}.txt` }] });
    expect(named.status).toBe(200);
    expect(JSON.stringify(named.j)).not.toContain(SECRET);
    expect((await post(`/api/sessions/${sid}/commit`, { action: "commit", paths: [{ path: "a.txt" }], message: "", head: "", tree: "x" })).j.code).toBe("commit_message_empty");
    expect((await post(`/api/sessions/${sid}/commit`, { action: "commit", paths: [{ path: "a.txt" }], message: "m", head: "", tree: "x" })).j.code).toBe("bad_commit");
    expect((await post(`/api/sessions/${sid}/commit`, { action: "nope" })).j.code).toBe("bad_commit");
    expect((await post(`/api/sessions/${sid}/commit`, [1])).j.code).toBe("bad_commit");
    expect((await post(`/api/sessions/${sid}/commit`, { action: "preview", paths: [{ path: "a.txt" }] })).j).toMatchObject({ code: "no_such_change", params: { path: "a.txt" } });
    expect((await post(`/api/sessions/${sid}/commit`, JSON.stringify({ action: "preview", pad: "x".repeat(70 * 1024) }))).status).toBe(413);
    expect((await get(`/api/sessions/${sid}/commit/x`)).status).toBe(404);
    expect((await get(`/api/sessions/99999/commit`)).status).toBe(404);
    const plain = join(tmp, "plain");
    mkdirSync(plain, { recursive: true });
    expect((await get(`/api/sessions/${await session(plain)}/commit`)).j).toEqual({ ok: true, git: false, hooks: [], signing: false, unavailable: "not_git" });
    expect(s.log()).not.toContain(SECRET);
  }, 60_000);

  test("S1: git's own words only in the log (a fixed answer); the system file the server has; S6: SHA-256 push records", async () => {
    const R = repo();
    const sid = await session(R);
    writeFileSync(join(R, "a.txt"), "a2\n");
    writeFileSync(join(R, ".git/refs/heads/main"), `${"0123456789abcdef".repeat(2)}01234567\n`); // HEAD: an object that is not there
    const r = await post(`/api/sessions/${sid}/commit`, { action: "preview", paths: [{ path: "a.txt" }] });
    expect([r.status, r.j]).toEqual([500, { error: "git failed (see the server log)", code: "git_failed" }]);
    await waitLog(s, new RegExp(`session ${sid}: commit: git \\S+ failed`));
    const R2 = repo(), sid2 = await session(R2);
    writeFileSync(sysFile, "[commit]\n\tgpgSign = true\n");
    try { expect((await get(`/api/sessions/${sid2}/commit`)).j.signing).toBe(true); } finally { writeFileSync(sysFile, ""); }
    expect((await get(`/api/sessions/${sid2}/commit`)).j.signing).toBe(false);
    const data = join(tmp, "s6");
    mkdirSync(data, { recursive: true });
    const [a40, a64] = ["a".repeat(40), "b".repeat(64)];
    writeFileSync(join(data, "push.json"), JSON.stringify({ v: 1, projects: { p1: { branches: [{ sha: a40 }, { sha: a64 }, { sha: "c".repeat(50) }, { sha: 5 }] } } }));
    expect(pushedShas(data, "p1")).toEqual([a40, a64]);
  }, 60_000);

  test("refused while the session works or another session in its folder does (preview is not); a worktree session's folder is its own", async () => {
    const R = repo();
    writeFileSync(join(R, "a.txt"), "a2\n");
    const a = await session(R), b = await session(R), w = await session(R, true);
    expect((await post(`/api/sessions/${a}/messages`, { text: `STUB_BASH:sleep 30.${TAG}` })).status).toBe(202);
    await until(a, (st) => st.busy);
    const pv = await post(`/api/sessions/${a}/commit`, { action: "preview", paths: [{ path: "a.txt" }] });
    expect(pv.status).toBe(200);
    const body = { action: "commit", paths: [{ path: "a.txt" }], message: "m", head: pv.j.preview.head, tree: pv.j.preview.tree };
    expect((await post(`/api/sessions/${a}/commit`, body)).j.code).toBe("session_busy");
    const other = await post(`/api/sessions/${b}/commit`, body);
    expect([other.status, other.j.code, other.j.params]).toEqual([409, "sessions_busy", { busy: 1, title: expect.stringContaining("STUB_BASH:sleep 30."), project: `repo${n}`, archived: 0, more: 0 }]);
    const wt = join(R, ".piayn/worktrees", w);
    writeFileSync(join(wt, "a.txt"), "in the worktree\n");
    const wc = await commit(w, [{ path: "a.txt" }], "worktree");
    expect([wc.status, wc.j.commit?.branch]).toEqual([200, `piayn/${w}`]);
    expect((await get(`/api/sessions/${w}/commit`)).j).toMatchObject({ branch: `piayn/${w}`, base: "main" });
    expect((await post(`/api/sessions/${a}/abort`, {})).status).toBe(200);
    await idle(a);
    expect((await post(`/api/sessions/${b}/commit`, body)).status).toBe(200);
    expect(readFileSync(join(R, "a.txt"), "utf8")).toBe("a2\n");
    // (Stage 13.2i) a session opened in the worktree's folder as another project: only while it works, from either side
    // (before: neither saw the other); an idle one, or one that cannot be read, holds nothing back
    const o = await session(wt);
    writeFileSync(join(wt, "a.txt"), "again\n");
    const work = async (id: string) => { expect((await post(`/api/sessions/${id}/messages`, { text: `STUB_BASH:sleep 30.${TAG}` })).status).toBe(202); await until(id, (st) => st.busy); };
    const stop = async (id: string) => { expect((await post(`/api/sessions/${id}/abort`, {})).status).toBe(200); await idle(id); };
    await work(o);
    const undo = { action: "undo", sha: wc.j.commit.sha };
    for (const r of [await commit(w, [{ path: "a.txt" }]), await post(`/api/sessions/${w}/commit`, undo)]) expect([r.status, r.j.code, r.j.params]).toEqual([409, "sessions_busy", { busy: 1, title: expect.stringContaining("STUB_BASH"), project: w, archived: 0, more: 0 }]);
    await stop(o);
    // its subagent at work there: hidden, so it is named, and counted, as the session it works for
    expect((await post(`/api/sessions/${o}/rename`, { title: "The owner" })).status).toBe(200);
    expect((await post(`/api/sessions/${o}/messages`, { text: `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "kid", message: `STUB_BASH:sleep 30.${TAG}` })}` })).status).toBe(202);
    const kid = String((await until(o, (st) => st.subagents?.[0]?.id)).subagents[0].id);
    await until(kid, (st) => st.busy);
    await idle(o);
    expect((await commit(w, [{ path: "a.txt" }])).j.params).toEqual({ busy: 1, title: "The owner", project: w, archived: 0, more: 0 });
    // (Stage 13.2t) the owner's own commit: its subagent, not "another session"; beside another one at work, that one
    const mine = await commit(o, [{ path: "a.txt" }]);
    expect([mine.status, mine.j.code, mine.j.params]).toEqual([409, "subagents_busy", { busy: 1 }]);
    await work(w);
    expect((await commit(o, [{ path: "a.txt" }])).j).toMatchObject({ code: "sessions_busy", params: { busy: 1, project: `repo${n}`, more: 0 } });
    await stop(w);
    expect((await post(`/api/sessions/${kid}/abort`, {})).status).toBe(200);
    await until(o, (st) => !st.busy && (st.items ?? []).some((x: any) => x.type === "subagent-report" && !x.queued)); // (its report wakes the owner)
    await work(w);
    const back = await commit(o, [{ path: "a.txt" }]);
    expect([back.status, back.j.code, back.j.params?.project]).toEqual([409, "sessions_busy", `repo${n}`]);
    // (the worktree's work is not the project folder's)
    writeFileSync(join(R, "b.txt"), "b2\n");
    expect((await commit(b, [{ path: "b.txt" }])).status).toBe(200);
    await stop(w);
    writeFileSync(READ_FAIL, `meta ${o}\n`);
    expect((await commit(w, [{ path: "a.txt" }])).status).toBe(200);
    rmSync(READ_FAIL);
    // a deleted session: 404
    expect((await post(`/api/sessions/${b}/delete`, {})).status).toBe(200);
    expect((await post(`/api/sessions/${b}/commit`, { action: "preview", paths: [{ path: "a.txt" }] })).status).toBe(404);
  }, 60_000);
});
