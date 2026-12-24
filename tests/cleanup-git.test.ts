// The cleanup sheet's worktrees and branches (Stage 11.9v, D604; design .wt/notes/11.8/design-worktree-life.md §4.8–4.9,
// design-fix.md §4.3–4.5, the mockup's note MKW.md (1)). GET /api/cleanup/git?project=<id> looks at one project's
// repository: the worktrees no session uses (inside a session's worktree, piayn folders without their session, outside
// piayn), each with what it would lose (its own and every worktree inside it), the records left without a folder (a
// locked one with the terminal line that unlocks it), and the piayn branches no session's worktree holds, each with its
// own commits (rev-list against every other branch, remote and tag) and why it is left. POST removes what the person
// picked, looked at again: a worktree by its key and head, a branch by its name and tip; one with a loss only with
// `force` and only when the sheet offered it (`confirm`); outside piayn and in a live session's worktree only when
// nothing is lost (user decision 2026-12-13). Over a real repository: a local project and an SSH remote project (the
// fake ssh: its run mode runs git on this computer). Before 11.9v: 404. Run:
//   bun run t tests/cleanup-git.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, runTools, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { storedMeta } from "./helpers/stored-doc.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { gitBodies, gitDefaults, gitLookOf } from "../web/features/cleanup/git.ts";

cleanEnv();
const tmp = tmpHome("piayn-cleanup-git-");
mkdirSync(join(tmp, "fake-home"), { recursive: true });
const hostGit = hostGitFor(join(tmp, "fake-home"));
const gitOut = hostGitFor(join(tmp, "fake-home"), { trim: true });

function repo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  hostGit(dir, ["init", "-q", "-b", "main"]);
  writeFileSync(join(dir, "a.txt"), "one\n");
  writeFileSync(join(dir, ".gitignore"), ".worktrees/\n.env\n.pi/\n");
  hostGit(dir, ["add", "-A"]);
  hostGit(dir, ["commit", "-q", "-m", "first"]);
  return realpathSync(dir);
}
/** A branch `b` off main with `n` commits of its own. */
function branchWith(root: string, b: string, n: number): string {
  let at = gitOut(root, ["rev-parse", "main"]);
  for (let i = 0; i < n; i++) at = gitOut(root, ["commit-tree", `${at}^{tree}`, "-p", at, "-m", `${b} ${i}`]);
  hostGit(root, ["update-ref", `refs/heads/${b}`, at]);
  return at;
}
const branches = (root: string) => hostGit(root, ["branch", "--format=%(refname:short)"]).split("\n").filter(Boolean).sort();

describe("GET / POST /api/cleanup/git, a local project and an SSH remote project (the fake ssh)", () => {
  const home = join(tmp, "home");
  // (Stage 12.9g) the sheet's reads this file's lines fail while it is there (src/live-folders.ts failingReads)
  const READ_FAIL = join(tmp, "live-read-fail");
  let srv: Srv, c: Client, f: FakeSsh, hostId = "";
  beforeAll(async () => {
    f = fakeSsh(tmp, { config: `Host devbox\n  HostName 192.0.2.93\n  IdentityFile ${join(tmp, "no-such-key")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n` });
    srv = await startServer({ home, env: { ...sshEnv(f), PIAYN_LIVE_READ_FAIL: READ_FAIL } });
    c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
    const r = await c.post("/api/ssh/resolve", { dest: "devbox" });
    const add = await c.post("/api/ssh/hosts", { dest: "devbox", expect: r.j.hash });
    expect(add.status).toBe(201);
    hostId = add.j.id;
    await poll("the host ready", async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId)?.state === "ready", { ms: 30_000 });
  }, 60_000);
  afterAll(async () => { await srv?.stop(); });

  test("the request is checked: a known project, items of the right shape", async () => {
    expect((await c.get("/api/cleanup/git?project=nope")).j.code).toBe("no_such_project");
    expect((await c.get("/api/cleanup/git")).j.code).toBe("no_such_project");
    const root = repo(join(tmp, "checked"));
    const pid = String((await c.post("/api/projects", { path: root })).j.id);
    for (const body of [{}, { project: pid }, { project: pid, worktrees: [{ key: 1, head: "x" }] }, { project: pid, branches: [{ name: "piayn/1" }] }, { project: pid, worktrees: "x" }, { project: pid, prune: "yes" }]) {
      const r = await c.post("/api/cleanup/git", body);
      expect([JSON.stringify(body), r.status, r.j.code]).toEqual([JSON.stringify(body), 400, "bad_cleanup"]);
    }
    expect((await c.post("/api/cleanup/git", { project: "nope", prune: true })).j.code).toBe("no_such_project");
  });

  for (const where of ["local", "ssh"] as const) {
    test(`${where}: the look (groups, owners, losses, records, branches and why) and the removal of what was picked`, async () => {
      const root = where === "local" ? repo(join(tmp, "local-proj")) : repo(join(f.remoteHome("192.0.2.93"), "proj"));
      const p = where === "local" ? await c.post("/api/projects", { path: root }) : await c.post("/api/projects", { host: hostId, path: root });
      expect(p.status).toBe(201);
      const pid = String(p.j.id);
      const make = async () => {
        const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
        expect(r.status).toBe(201);
        return { id: String(r.j.id), outer: join(root, ".piayn", "worktrees", String(r.j.id)) };
      };
      const wtAdd = (at: string, path: string, b: string) => hostGit(at, ["worktree", "add", "-q", "-b", b, path, "HEAD"]);
      // a live session: a clean worktree and a dirty one inside its worktree
      const live = await make();
      wtAdd(live.outer, join(live.outer, ".worktrees", "qa"), `fix/qa-${where}`);
      wtAdd(live.outer, join(live.outer, ".worktrees", "case"), `fix/case-${where}`);
      writeFileSync(join(live.outer, ".worktrees", "case", "a.txt"), "changed\n");
      // a session in the trash: a dirty worktree inside its worktree
      const trash = await make();
      wtAdd(trash.outer, join(trash.outer, ".worktrees", "in"), `fix/in-${where}`);
      writeFileSync(join(trash.outer, ".worktrees", "in", "new.txt"), "new\n");
      expect((await c.post(`/api/sessions/${trash.id}/delete`, {})).status).toBe(200);
      // a session whose worktree was removed while its branch kept a commit
      const kept = await make();
      hostGit(kept.outer, ["commit", "-q", "--allow-empty", "-m", "only here"]);
      expect((await c.del(`/api/sessions/${kept.id}/worktree`)).status).toBe(200);
      // a piayn folder no session of this home owns; outside piayn: a clean one and a dirty one; records
      wtAdd(root, join(root, ".piayn", "worktrees", "9090"), "piayn/9090");
      wtAdd(root, join(root, ".pi", "wt", "beta"), `beta-${where}`);
      const alpha = `${root}-alpha`;
      wtAdd(root, alpha, `alpha-${where}`);
      writeFileSync(join(alpha, ".env"), "KEY=1\n");
      wtAdd(root, join(root, ".pi", "wt", "gone"), `gone-${where}`);
      rmSync(join(root, ".pi", "wt", "gone"), { recursive: true, force: true });
      wtAdd(root, join(root, ".pi", "wt", "lk"), `lk-${where}`);
      hostGit(root, ["worktree", "lock", "--reason", "portable", join(root, ".pi", "wt", "lk")]);
      rmSync(join(root, ".pi", "wt", "lk"), { recursive: true, force: true });
      branchWith(root, "piayn/4555", 0);
      const t4648 = branchWith(root, "piayn/4648", 3);

      const look = await c.get(`/api/cleanup/git?project=${pid}`);
      expect(look.status).toBe(200);
      const g = look.j;
      expect([g.project, typeof g.ms, g.more, g.unknown]).toEqual([pid, "number", false, []]);
      const row = (path: string) => g.worktrees.find((w: any) => w.path === path);
      const rel = (s: { id: string }, x: string) => `.piayn/worktrees/${s.id}/.worktrees/${x}`;
      expect(g.worktrees.map((w: any) => [w.path, w.group, w.owner?.id ?? null, w.owner?.state ?? null, w.remove])).toEqual([
        [rel(live, "case"), "nested", live.id, "live", "manual"],
        [rel(live, "qa"), "nested", live.id, "live", "clean"],
        [rel(trash, "in"), "nested", trash.id, "trash", "confirm"],
        [".piayn/worktrees/9090", "piayn", null, null, "clean"],
        [".pi/wt/beta", "outside", null, null, "clean"],
        [alpha, "outside", null, null, "manual"],
      ]);
      expect([row(rel(live, "case")).loss, row(rel(live, "case")).why, row(rel(live, "case")).branch, row(rel(trash, "in")).loss, row(alpha).loss, row(alpha).why]).toEqual([
        { changes: 1, env: 0, unknown: false, inner: 0, locked: 0 }, "changes", `fix/case-${where}`,
        { changes: 1, env: 0, unknown: false, inner: 0, locked: 0 },
        // (outside the project's folder: looked at with git -C from the root — the backend runs nothing out there)
        { changes: 0, env: 1, unknown: false, inner: 0, locked: 0 }, "changes",
      ]);
      expect([typeof row(".pi/wt/beta").key, /^[0-9a-f]{40}$/.test(row(".pi/wt/beta").head), row(".pi/wt/beta").locked, row(".pi/wt/beta").bytes === null || row(".pi/wt/beta").bytes > 0]).toEqual(["string", true, null, true]);
      expect(g.records.prunable).toBe(1);
      expect(g.records.locked.map((x: any) => [x.path, x.reason, x.unlock.includes("worktree unlock") && x.unlock.includes("worktree prune")])).toEqual([[".pi/wt/lk", "portable", true]]);
      const br = (name: string) => g.branches.find((b: any) => b.name === name);
      expect(g.branches.map((b: any) => b.name).sort()).toEqual(["piayn/4555", "piayn/4648", "piayn/9090", `piayn/${kept.id}`, `piayn/${trash.id}`].sort());
      expect([br("piayn/4555").remove, br("piayn/4555").unique, br("piayn/4555").why]).toEqual(["safe", 0, "owner_gone"]);
      expect([br("piayn/4648").remove, br("piayn/4648").unique, br("piayn/4648").tip, br("piayn/4648").last.subject]).toEqual(["confirm", 3, t4648, "piayn/4648 2"]);
      expect([br(`piayn/${kept.id}`).remove, br(`piayn/${kept.id}`).unique, br(`piayn/${kept.id}`).why, br(`piayn/${kept.id}`).owner]).toEqual(["confirm", 1, "no_worktree", { id: kept.id, state: "live", title: expect.any(String) }]);
      expect([br(`piayn/${trash.id}`).remove, br("piayn/9090").remove, br("piayn/9090").where]).toEqual(["checked_out", "checked_out", ".piayn/worktrees/9090"]);

      // the removal: looked at again; what was not offered stays
      const key = (path: string) => ({ key: row(path).key, head: row(path).head });
      let r = await c.post("/api/cleanup/git", {
        project: pid,
        worktrees: [key(rel(live, "qa")), key(rel(live, "case")), key(rel(trash, "in")), key(".piayn/worktrees/9090"), key(".pi/wt/beta"), key(alpha), { key: row(".pi/wt/beta").key, head: "0".repeat(40) }],
        branches: [{ name: "piayn/4555", tip: br("piayn/4555").tip }, { name: "piayn/4648", tip: t4648 }, { name: "main", tip: t4648 }],
        prune: true,
      });
      expect(r.status).toBe(200);
      const label = (x: any) => (x.key ? g.worktrees.find((w: any) => w.key === x.key).path : x.name ?? (x.prune ? "prune" : "?"));
      expect([r.j.done.map(label).sort(), r.j.stayed.map((x: any) => `${label(x)} ${x.why}`).sort()]).toEqual([
        [".pi/wt/beta", ".piayn/worktrees/9090", rel(live, "qa"), "piayn/4555", "prune"].sort(),
        [`${rel(live, "case")} dirty`, `${rel(trash, "in")} dirty`, `${alpha} dirty`, ".pi/wt/beta moved", "piayn/4648 commits", "main not_offered"].sort(),
      ]);
      expect([existsSync(join(live.outer, ".worktrees", "qa")), existsSync(join(root, ".pi", "wt", "beta")), existsSync(join(root, ".piayn", "worktrees", "9090")), existsSync(join(live.outer, ".worktrees", "case")), existsSync(alpha)]).toEqual([false, false, false, true, true]);
      // a removed worktree's branch with no commit of its own goes with it (the D601 rule: inside a session's worktree any
      // name, a piayn folder's piayn/* branch); one outside piayn stays (not piayn's); piayn/4555 went; piayn/4648 stays
      expect(branches(root).filter((b) => ["piayn/9090", `beta-${where}`, `fix/qa-${where}`, "piayn/4555", "piayn/4648"].includes(b))).toEqual([`beta-${where}`, "piayn/4648"]);
      // force: the trash session's inner one and the branch with 3 commits go; outside piayn with a loss still stays.
      // (Stage 13.3a) Only a loss the person saw (`loss`: the row said so): without it one with changes stays, in piayn's
      // folder too (before: force took whatever the folder held by then)
      const twin = `.piayn/worktrees/${trash.id}-2`;
      wtAdd(root, join(root, twin), `twin-${where}`);
      writeFileSync(join(root, twin, "new.txt"), "new\n");
      const tw = (await c.get(`/api/cleanup/git?project=${pid}`)).j.worktrees.find((w: any) => w.path === twin);
      expect([tw.group, tw.owner.state, tw.remove]).toEqual(["piayn", "trash", "confirm"]);
      r = await c.post("/api/cleanup/git", { project: pid, worktrees: [key(rel(trash, "in")), { key: tw.key, head: tw.head }], force: true });
      expect([r.j.done, r.j.stayed.map((x: any) => x.why), existsSync(join(trash.outer, ".worktrees", "in", "new.txt")), existsSync(join(root, twin, "new.txt"))]).toEqual([[], ["dirty", "dirty"], true, true]);
      expect((await c.post("/api/cleanup/git", { project: pid, worktrees: [{ key: tw.key, head: tw.head, loss: "yes" }], force: true })).j.code).toBe("bad_cleanup");
      expect([(await c.post("/api/cleanup/git", { project: pid, worktrees: [{ key: tw.key, head: tw.head, loss: true }], force: true })).j.done.length, existsSync(join(root, twin))]).toEqual([1, false]);
      r = await c.post("/api/cleanup/git", { project: pid, worktrees: [{ ...key(rel(trash, "in")), loss: true }, { ...key(alpha), loss: true }], branches: [{ name: "piayn/4648", tip: t4648 }], force: true });
      expect([r.status, r.j.done.length, r.j.stayed.map((x: any) => x.why)]).toEqual([200, 2, ["dirty"]]);
      expect([existsSync(join(trash.outer, ".worktrees", "in")), existsSync(alpha), branches(root).includes("piayn/4648")]).toEqual([false, true, false]);
      const again = (await c.get(`/api/cleanup/git?project=${pid}`)).j;
      expect([again.records.prunable, again.records.locked.length, again.worktrees.map((w: any) => w.path)]).toEqual([0, 1, [rel(live, "case"), alpha]]);
      // (Stage 13.1c, D671) a clean one on a detached HEAD: its commit on no branch gets one, the log names it
      const det = join(root, ".pi", "wt", "det");
      hostGit(root, ["worktree", "add", "-q", "--detach", det, "HEAD"]);
      hostGit(det, ["commit", "-q", "--allow-empty", "-m", "on no branch"]);
      const tip = gitOut(det, ["rev-parse", "HEAD"]), keptOn = `piayn/kept-${tip.slice(0, 12)}`;
      const dr = (await c.get(`/api/cleanup/git?project=${pid}`)).j.worktrees.find((w: any) => w.path === ".pi/wt/det");
      r = await c.post("/api/cleanup/git", { project: pid, worktrees: [{ key: dr.key, head: dr.head }] });
      expect([r.j, existsSync(det), branches(root).includes(keptOn) && gitOut(root, ["rev-parse", keptOn])]).toEqual([{ done: [{ key: dr.key }], stayed: [] }, false, tip]);
      await waitLog(srv, `its commits on no branch kept on ${keptOn}`);
      // the live session's own worktree and branch were never offered and are there
      expect([existsSync(live.outer), branches(root).includes(`piayn/${live.id}`)]).toEqual([true, true]);
    }, 120_000);
  }

  // (Stage 12.9c, D662) a worktree an agent made itself (its bash's `git worktree add`, recorded on its session by
  // src/worktree-track.ts: meta.madeWorktrees) is in the group `agent` with its owner, not outside piayn; one made by
  // hand (no record) stays outside piayn. Its owner live: clean, removable; with changes, manual. Its owner in the trash:
  // its loss shown (confirm). Its `made` branch is a branch row with its owner. GET /api/cleanup/session-worktrees says
  // how many worktrees a session's delete takes along (its own piayn one, the ones it made, its subagents').
  test("local: the worktrees an agent made (group agent, its owner; a subagent's too) and how many a delete takes", async () => {
    const root = repo(join(tmp, "agent-proj"));
    const pid = String((await c.post("/api/projects", { path: root })).j.id);
    const lead = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    await runTools(c, lead, "STUB_BASH:git status"); // (the repository's first look: its baseline)
    const made = `${root}-made`, hand = `${root}-hand`;
    const [t] = await runTools(c, lead, `STUB_BASH:git worktree add -q -b agent/made ${made}`);
    expect(t.status).toBe("done");
    hostGit(root, ["worktree", "add", "-q", "-b", "by-hand", hand, "HEAD"]);
    const look = async () => (await c.get(`/api/cleanup/git?project=${pid}`)).j;
    let g = await poll("the agent's worktree in its group", async () => { const x = await look(); return x.worktrees.some((w: any) => w.group === "agent") ? x : undefined; }, { ms: 20_000 });
    const rowOf = (x: any, p: string) => x.worktrees.find((w: any) => w.path === p);
    expect(g.worktrees.map((w: any) => [w.path, w.group, w.owner?.id ?? null, w.owner?.state ?? null, w.remove])).toEqual([
      [made, "agent", lead, "live", "clean"],
      [hand, "outside", null, null, "clean"],
    ]);
    // (Stage 12.9f, D663) a session of another project working in one (a person added the folder as a project): in_use,
    // its removal refused — the agent's and one outside piayn alike (before: this project's sessions only, both clean);
    // that project gone with its sessions, clean again
    const opened: string[] = [], there: string[] = [];
    for (const dir of [made, hand]) {
      const q = String((await c.post("/api/projects", { path: dir })).j.id), o = await c.post("/api/sessions", { projectId: q });
      expect(o.status).toBe(201);
      opened.push(q);
      there.push(String(o.j.id));
    }
    g = await look();
    expect([rowOf(g, made).remove, rowOf(g, hand).remove]).toEqual(["in_use", "in_use"]);
    const busy = await c.post("/api/cleanup/git", { project: pid, worktrees: [{ key: rowOf(g, hand).key, head: rowOf(g, hand).head }] });
    expect([busy.status, busy.j.done, busy.j.stayed]).toEqual([200, [], [{ key: rowOf(g, hand).key, why: "in_use" }]]);
    // (Stage 13.3a, D674) those sessions in the trash, still restorable: the row says whose folder it was, is not clean
    // (before: clean, picked at once), and goes only forced — by a plain remove: with changes, one outside piayn stays
    expect((await c.post(`/api/sessions/${there[1]}/rename`, { title: "By hand" })).status).toBe(200);
    for (const o of there) expect((await c.post(`/api/sessions/${o}/delete`, {})).status).toBe(200);
    g = await look();
    expect([made, hand].map((p) => [rowOf(g, p).remove, rowOf(g, p).trash])).toEqual([["confirm", { count: 1, title: "(untitled)", project: "agent-proj-made", more: 0 }], ["confirm", { count: 1, title: "By hand", project: "agent-proj-hand", more: 0 }]]);
    const pickHand = { key: rowOf(g, hand).key, head: rowOf(g, hand).head };
    expect((await c.post("/api/cleanup/git", { project: pid, worktrees: [pickHand] })).j).toEqual({ done: [], stayed: [{ key: pickHand.key, why: "trash" }] });
    writeFileSync(join(hand, "new.txt"), "not committed\n");
    expect((await c.post("/api/cleanup/git", { project: pid, worktrees: [pickHand], force: true })).j).toEqual({ done: [], stayed: [{ key: pickHand.key, why: "dirty" }] });
    g = await look();
    expect([rowOf(g, hand).remove, rowOf(g, hand).why, rowOf(g, hand).trash?.title]).toEqual(["manual", "changes", "By hand"]);
    rmSync(join(hand, "new.txt"));
    expect([(await c.post("/api/cleanup/git", { project: pid, worktrees: [pickHand], force: true })).j, existsSync(hand)]).toEqual([{ done: [{ key: pickHand.key }], stayed: [] }, false]);
    hostGit(root, ["worktree", "add", "-q", hand, "by-hand"]);
    // (Stage 13.3a) those sessions deleted for good, their projects still in the list: said, not picked at first (before: it
    // was), a plain removal takes it as before
    for (const o of there) expect((await c.post(`/api/trash/${o}/purge`, {})).status).toBe(200);
    g = await look();
    expect([made, hand].map((p) => [rowOf(g, p).remove, rowOf(g, p).project, `w:${rowOf(g, p).key}` in gitDefaults(gitLookOf(g))])).toEqual([["clean", "agent-proj-made", false], ["clean", "agent-proj-hand", false]]);
    for (const q of opened) expect((await c.post(`/api/projects/${q}/remove`, { sessions: "delete" })).status).toBe(200);
    g = await look();
    expect([rowOf(g, made).project, `w:${rowOf(g, made).key}` in gitDefaults(gitLookOf(g))]).toEqual([undefined, true]);
    expect([rowOf(g, made).remove, rowOf(g, hand).remove, existsSync(hand)]).toEqual(["clean", "clean", true]);
    const br = (x: any, n: string) => x.branches.find((b: any) => b.name === n);
    expect([br(g, "agent/made")?.owner?.id, br(g, "agent/made")?.agent, br(g, "agent/made")?.remove, br(g, "by-hand")]).toEqual([lead, true, "checked_out", undefined]);
    // a subagent's own: in the group too, its owner the subagent; the lead's delete counts it
    const [sp] = await runTools(c, lead, `STUB_TOOL:subagent ${JSON.stringify({ action: "spawn", name: "wt-sa", message: "hi" })}`);
    const sa = /\(session (\d+)/.exec(String(sp.output))?.[1] ?? "";
    expect(sa).not.toBe("");
    await pollState(c, sa, (s) => !s.busy && s, { ms: 20_000 });
    const saWt = `${root}-sa`;
    await runTools(c, sa, `STUB_BASH:git worktree add -q ${saWt}`);
    g = await poll("the subagent's worktree", async () => { const x = await look(); return rowOf(x, saWt)?.group === "agent" ? x : undefined; }, { ms: 20_000 });
    expect(rowOf(g, saWt).owner.id).toBe(sa);
    // (Stage 12.9d) the record is on the subagent's own meta (read from the server's database), not on the lead's
    expect([storedMeta(home, sa)?.madeWorktrees?.map((x: any) => x.path), storedMeta(home, lead)?.madeWorktrees?.length]).toEqual([[realpathSync(saWt)], 1]);
    // (Stage 12.9d) its live owner's clean one: a removal takes it for real
    expect([rowOf(g, saWt).owner.state, rowOf(g, saWt).remove]).toEqual(["live", "clean"]);
    const gone = await c.post("/api/cleanup/git", { project: pid, worktrees: [{ key: rowOf(g, saWt).key, head: rowOf(g, saWt).head }] });
    expect([gone.status, gone.j.done, gone.j.stayed]).toEqual([200, [{ key: rowOf(g, saWt).key }], []]);
    expect(existsSync(saWt)).toBe(false);
    // (Stage 12.9e) removed by hand: its record gone on its owner's meta, so a delete's count has it no more (before: made 1)
    expect(typeof storedMeta(home, sa)?.madeWorktrees?.[0]?.gone).toBe("number");
    const count = async (id: string) => (await c.get(`/api/cleanup/session-worktrees?id=${id}`)).j;
    expect(await count(lead)).toEqual({ own: 0, made: 1, children: { own: 0, made: 0 }, members: [] });
    expect(await count(sa)).toEqual({ own: 0, made: 0, children: { own: 0, made: 0 }, members: [] });
    const other = String((await c.post("/api/sessions", { projectId: pid, worktree: true })).j.id);
    expect(await count(other)).toEqual({ own: 1, made: 0, children: { own: 0, made: 0 }, members: [] });
    expect([(await c.get("/api/cleanup/session-worktrees?id=x")).status, (await c.get("/api/cleanup/session-worktrees?id=999999")).status]).toEqual([400, 404]);
    // (Stage 13.3a) nothing to lose when it was looked at, its owner and a session that worked there in the trash: what the
    // page sends for it picked, a change made meanwhile: it stays (before: forced, the change gone)
    const tp = String((await c.post("/api/projects", { path: made })).j.id), ts = String((await c.post("/api/sessions", { projectId: tp })).j.id);
    for (const x of [ts, lead]) expect((await c.post(`/api/sessions/${x}/delete`, {})).status).toBe(200);
    g = await look();
    expect([rowOf(g, made).remove, rowOf(g, made).loss.changes, !!rowOf(g, made).trash]).toEqual(["confirm", 0, true]);
    writeFileSync(join(made, "meanwhile.txt"), "not committed\n");
    const sent = gitBodies(pid, gitLookOf(g), { [`w:${rowOf(g, made).key}`]: true });
    expect([sent.length, (await c.post("/api/cleanup/git", sent[0])).j, existsSync(join(made, "meanwhile.txt"))]).toEqual([1, { done: [], stayed: [{ key: rowOf(g, made).key, why: "dirty" }] }, true]);
    rmSync(join(made, "meanwhile.txt"));
    expect((await c.post(`/api/trash/${lead}/restore`, {})).status).toBe(200);
    expect((await c.post(`/api/projects/${tp}/remove`, { sessions: "delete" })).status).toBe(200);
    // with changes: manual while its owner is live; the owner in the trash: confirm, and a forced removal takes it and
    // its made branch (no commit of its own: D601)
    writeFileSync(join(made, "a.txt"), "changed\n");
    g = await look();
    expect([rowOf(g, made).remove, rowOf(g, made).why]).toEqual(["manual", "changes"]);
    expect((await c.post(`/api/sessions/${lead}/delete`, {})).status).toBe(200);
    g = await look();
    expect([rowOf(g, made).group, rowOf(g, made).owner.state, rowOf(g, made).remove]).toEqual(["agent", "trash", "confirm"]);
    // (Stage 12.9g, D663) the trash's record or the owner's meta not read: its owner not known — in_use, a forced
    // removal refused (before: the trash not read read as deleted for good, confirm; its meta not read, outside)
    for (const line of ["sheet trash", `sheet ${lead}`]) {
      writeFileSync(READ_FAIL, `${line}\n`);
      const u = await look();
      expect([line, rowOf(u, made).remove, rowOf(u, hand).remove]).toEqual([line, "in_use", "in_use"]);
      const no = await c.post("/api/cleanup/git", { project: pid, worktrees: [{ key: rowOf(g, made).key, head: rowOf(g, made).head }], force: true });
      expect([line, no.status, no.j.done, no.j.stayed]).toEqual([line, 200, [], [{ key: rowOf(g, made).key, why: "in_use" }]]);
    }
    rmSync(READ_FAIL);
    expect(existsSync(made)).toBe(true);
    const r = await c.post("/api/cleanup/git", gitBodies(pid, gitLookOf(g), { [`w:${rowOf(g, made).key}`]: true })[0]);
    expect([r.status, r.j.done.length, r.j.stayed]).toEqual([200, 1, []]);
    expect([existsSync(made), branches(root).includes("agent/made"), branches(root).includes("by-hand")]).toEqual([false, false, true]);
    // (Stage 12.9e) its owner in the trash: its record marked gone too (its finish has nothing left to look at)
    expect(storedMeta(home, lead)?.madeWorktrees?.map((x: any) => typeof x.gone)).toEqual(["number"]);
  }, 120_000);
});
