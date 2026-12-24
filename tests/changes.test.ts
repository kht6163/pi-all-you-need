// The Changes view over HTTP (Stage 2.5a, src/changes.ts): GET /api/sessions/:id/changes (git status + numstat by the
// project's git, in the session's folder; the agent's own edits as byPi / piOnly, also outside git), GET
// /changes/diff?path= (one file's diff, display-masked), POST /changes/revert {path} (restored / deleted, refused while
// the session works or runs a "!" command, and while another session working in the same folder does (Stage 3.3a), a
// transcript note the agent sees), and the parsers / piEdits / sessionEdits (unit). Servers run
// with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp PIAYN_HOME and HOME. Run:
//   bun test tests/changes.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseNumstat, parseStatus, piEdits, withoutData } from "../src/changes.ts";
import { keepPath } from "../src/files.ts";
import { anyPartKey, projectKeyOs, topIsKey } from "../src/platform/path-key.ts";
import { argsOf } from "../src/platform/proc.ts";
import { sessionEdits, summarize, REVERT_ENTRY_KIND } from "../src/agent.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { pollState } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-changes-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const SECRET = "changes-http-stub-secret-0123456789abcdef";
const hasGit = !!Bun.which("git");
/** Host git for the test's own setup (the server runs the project's git, project-runner.ts git()). */
const hostGit = hostGitFor(testHome);

const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: SECRET };

describe("parsers and piEdits (unit)", () => {
  test("parseStatus: codes, paths with spaces, a rename's old path in its own field", () => {
    const out = parseStatus(" M a.txt\0?? new file.txt\0R  b2.txt\0b.txt\0A  added.ts\0 D gone.md\0");
    expect(out).toEqual([
      { code: " M", path: "a.txt" }, { code: "??", path: "new file.txt" }, { code: "R ", path: "b2.txt", from: "b.txt" },
      { code: "A ", path: "added.ts" }, { code: " D", path: "gone.md" },
    ]);
  });
  test("parseNumstat: counts, binary files without, a rename's new path", () => {
    const m = parseNumstat("3\t1\ta.txt\0-\t-\timg.png\0" + "2\t0\t\0b.txt\0b2.txt\0" + "2\t0\t\0/dev/null\0x y.txt\0");
    expect(Object.fromEntries(m)).toEqual({ "a.txt": { added: 3, removed: 1 }, "img.png": {}, "b2.txt": { added: 2, removed: 0 }, "x y.txt": { added: 2, removed: 0 } });
  });
  test("piEdits: relative to the folder, absolute inside it, newest last; outside, ~, .piayn/ and empty left out", () => {
    const m = piEdits([
      { path: "a.txt", entryId: 1 }, { path: "/p/src/b.ts", entryId: 2 }, { path: "./src/../a.txt", entryId: 5 },
      { path: "../other/x", entryId: 3 }, { path: "/etc/passwd", entryId: 3 }, { path: "~/x", entryId: 3 },
      { path: ".piayn/uploads/1/a.png", entryId: 3 }, { path: "", entryId: 3 }, { path: "/p", entryId: 3 },
    ], "/p");
    expect([...m]).toEqual([["src/b.ts", 2], ["a.txt", 5]]);
  });
  // (Stage 10.5s, SR5 S5) the hiding rules compare by the path key: on macOS (darwin injected) `.Piayn/` and `.GIT/` are
  // piayn's and git's own; on Linux the names as they are
  test("hiding .piayn/ and .git by the path key: darwin folds case, linux does not", () => {
    const edits = [{ path: ".Piayn/uploads/1/a.png", entryId: 1 }, { path: ".PIAYN", entryId: 2 }, { path: "src/.piayn/x", entryId: 3 }, { path: ".piayn-notes.md", entryId: 4 }];
    expect([...piEdits(edits, "/p", "darwin").keys()]).toEqual(["src/.piayn/x", ".piayn-notes.md"]);
    expect([...piEdits(edits, "/p", "linux").keys()]).toEqual([".Piayn/uploads/1/a.png", ".PIAYN", "src/.piayn/x", ".piayn-notes.md"]);
    const st = [{ code: "??", path: ".Piayn/worktrees/9/a" }, { code: "R ", path: "a.txt", from: ".PIAYN/a.txt" }, { code: " M", path: "b.txt" }];
    expect([withoutData(st, "darwin").map((c) => c.path), withoutData(st, "linux").map((c) => c.path)]).toEqual([["b.txt"], [".Piayn/worktrees/9/a", "a.txt", "b.txt"]]);
    expect([[".Piayn/x", "src/.Piayn", ""].map((p) => keepPath("darwin", p)), keepPath("linux", ".Piayn/x")]).toEqual([[false, true, false], true]);
    // (src/worktrees.ts's carry list: a name that is .git anywhere, .piayn at the top)
    expect([anyPartKey("darwin", "sub/.GIT/config", ".git"), anyPartKey("linux", "sub/.GIT/config", ".git"), topIsKey("darwin", ".PIAYN", ".piayn"), topIsKey("darwin", "a/.piayn", ".piayn")]).toEqual([true, false, true, false]);
    // an SSH project's names fold (its OS is the helper's to know: hiding more, never less)
    expect([projectKeyOs("ssh") === "linux", topIsKey(projectKeyOs("ssh"), ".Piayn/x", ".piayn")]).toEqual([false, true]);
  });
  test("sessionEdits: write / edit calls with a good result, codemode script calls (ok), inherited order", async () => {
    const entries = [
      { id: 1, kind: "pi.user", model: [{ role: "user", content: "x" }] },
      { id: 2, kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "toolCall", id: "c1", name: "write", arguments: { path: "a.txt", content: "x" } }, { type: "toolCall", id: "c2", name: "edit", arguments: { path: "b.txt", edits: [] } }, { type: "toolCall", id: "c3", name: "read", arguments: { path: "r.txt" } }] }] },
      { id: 3, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "c1", isError: false, content: [] }] },
      { id: 4, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "c2", isError: true, content: [] }] },
      { id: 5, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "c3", isError: false, content: [] }] },
      { id: 6, kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "toolCall", id: "c4", name: "codemode", arguments: { code: "..." } }, { type: "toolCall", id: "c5", name: "write", arguments: { path: "pending.txt", content: "" } }] }] },
      { id: 7, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "c4", isError: false, content: [], details: { calls: [
        { name: "edit", args: { path: "c.txt" }, status: "ok" }, { name: "write", args: JSON.stringify({ path: "d.txt", content: "" }), status: "ok" },
        { name: "edit", args: { path: "e.txt" }, status: "error" }, { name: "read", args: { path: "f.txt" }, status: "ok" },
      ] } }] },
    ];
    // a fake conversation: entries() in pages of 2 (the cursor is the next index), from minEntryId on; `read` counts
    let read = 0;
    const conv = { entries: async (q: any, n: number, cursor: any) => {
      const from = entries.filter((e) => e.id >= (q.minEntryId ?? 0));
      const at = Number(cursor ?? 0); const items = from.slice(at, at + Math.min(n, 2)); read += items.length;
      return { items, next: at + items.length < from.length ? at + items.length : undefined };
    } };
    const first = await sessionEdits(conv);
    expect(first.out).toEqual([{ path: "a.txt", entryId: 2 }, { path: "c.txt", entryId: 6 }, { path: "d.txt", entryId: 6 }]);
    expect(read).toBe(7);
    // (Stage 11.4o, AU1 #3) the next look goes on from the last one: only the new entries are read, the edits are the
    // same as reading all (the pending write's result came, a new edit, a failed one)
    entries.push(
      { id: 8, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "c5", isError: false, content: [] }] },
      { id: 9, kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "toolCall", id: "c6", name: "edit", arguments: { path: "g.txt", edits: [] } }, { type: "toolCall", id: "c7", name: "write", arguments: { path: "h.txt", content: "" } }] }] },
      { id: 10, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "c6", isError: false, content: [] }] },
      { id: 11, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "c7", isError: true, content: [] }] },
    );
    read = 0;
    const next = await sessionEdits(conv, first);
    expect(read).toBe(4);
    const whole = await sessionEdits(conv);
    expect(next).toEqual(whole);
    expect(next.out.map((e) => e.path)).toEqual(["a.txt", "c.txt", "d.txt", "pending.txt", "g.txt"]);
    expect(first.out.length).toBe(3); // (the earlier result is not changed)
    read = 0;
    expect((await sessionEdits(conv, next)).out).toEqual(next.out);
    expect(read).toBe(0);
  });
  test("a revert entry is a note (restored / deleted), never a user bubble", () => {
    const s = summarize({ entries: [
      { id: 9, kind: REVERT_ENTRY_KIND, data: { path: "a.txt", kind: "restored", at: 5 }, model: [{ role: "user", content: [{ type: "text", text: "[note] x" }], timestamp: 5 }] },
      { id: 10, kind: REVERT_ENTRY_KIND, data: { path: "n.txt", kind: "deleted", at: 6 }, model: [{ role: "user", content: [{ type: "text", text: "[note] y" }], timestamp: 6 }] },
    ], docs: {} } as any, {} as any);
    expect(s.items.map((i: any) => [i.type, i.code, i.params, i.entryId])).toEqual([["note", "file_reverted", { path: "a.txt" }, 9], ["note", "file_reverted_deleted", { path: "n.txt" }, 10]]);
  });
  test("(Stage 10.4x) a look whose git could not run (a recount refused across a disconnect) leaves the row's lines; git's own 'not a repository' clears them", async () => {
    // (the load flake of tests/ssh-remote.test.ts "the host down": the previous test's run-end recount, refused by
    // standingBackend after the disconnect, answered git: false and dropped the lines, so the held run's end was not
    // counted again and "the run end's recount" waited 15 s)
    const { lookChanges, standingBackend } = await import("../src/features/changes.ts");
    const notRepo = { run: async () => ({ code: 128, stdout: "", stderr: "fatal: not a git repository", truncated: false, timedOut: false }) } as any;
    const said: unknown[] = [];
    const look = (runner: any) => lookChanges({ runner, root: "/r" }, [], (d) => said.push(d));
    expect((await look(standingBackend(notRepo, () => false))).git).toBe(false); // (the refusal: as changesIn reads it)
    expect(said).toEqual([]);
    expect((await look(notRepo)).git).toBe(false);
    expect(said).toEqual([undefined]);
  });
});

describe("GET /changes, /changes/diff, POST /changes/revert", () => {
  const home = join(tmp, "home1");
  let s: Srv;
  const J = () => ({ "content-type": "application/json", origin: s.base });
  const get = async (path: string) => { const r = await fetch(`${s.base}${path}`); return { status: r.status, j: await r.json() as any }; };
  const post = async (path: string, body: unknown) => { const r = await fetch(`${s.base}${path}`, { method: "POST", headers: J(), body: JSON.stringify(body) }); return { status: r.status, j: await r.json() as any }; };
  const pids = new Map<string, string>();
  const session = async (path: string, worktree = false) => {
    if (!pids.has(path)) { const p = await (await fetch(`${s.base}/api/projects`, { method: "POST", headers: J(), body: JSON.stringify({ path }) })).json() as any; pids.set(path, p.project?.id ?? p.id); }
    const r = await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: J(), body: JSON.stringify({ projectId: pids.get(path), ...(worktree ? { worktree: true } : {}) }) })).json() as any;
    expect(String(r.id)).toMatch(/^\d+$/);
    return String(r.id);
  };
  /** Polls the session's state until `ok` holds. */
  const until = (id: string, ok: (st: any) => unknown) => pollState({ get }, id, (st) => (ok(st) ? st : undefined), { ms: 15_000 });
  const idle = (id: string) => until(id, (st) => !st.busy && !(st.items ?? []).some((x: any) => x.queued));
  const say = async (id: string, text: string) => { expect((await post(`/api/sessions/${id}/messages`, { text })).status).toBe(202); return idle(id); };
  const tool = (id: string, name: string, args: unknown) => say(id, `STUB_TOOL:${name} ${JSON.stringify(args)}`);
  const lastText = (st: any) => [...st.items].reverse().find((i: any) => i.type === "assistant")?.text;

  beforeAll(async () => { s = await startServer({ home, env: SERVER_ENV }); }, 40000);

  test("outside git: the agent's edits only (piOnly); no diff, no revert", async () => {
    const P = join(tmp, "plain");
    mkdirSync(P, { recursive: true });
    writeFileSync(join(P, "keep.txt"), "x\n");
    const sid = await session(P);
    expect((await get(`/api/sessions/${sid}/changes`)).j).toEqual({ git: false, files: [], more: 0, piOnly: [] });
    await tool(sid, "write", { path: "made.txt", content: "one\n" });
    await tool(sid, "edit", { path: "made.txt", edits: [{ oldText: "one", newText: "two" }] });
    await tool(sid, "edit", { path: "keep.txt", edits: [{ oldText: "nope", newText: "y" }] }); // fails: not an edit
    const r = await get(`/api/sessions/${sid}/changes`);
    expect(r.status).toBe(200);
    expect(r.j.git).toBe(false);
    expect(r.j.piOnly.map((f: any) => f.path)).toEqual(["made.txt"]);
    expect(r.j.piOnly[0].entryId).toBeGreaterThan(0);
    expect((await get(`/api/sessions/${sid}/changes/diff?path=made.txt`)).j.code).toBe("no_such_change");
    expect((await post(`/api/sessions/${sid}/changes/revert`, { path: "made.txt" })).j.code).toBe("no_such_change");
    expect(readFileSync(join(P, "made.txt"), "utf8")).toBe("two\n");
    // routes that are not there
    expect((await get(`/api/sessions/${sid}/changes/revert`)).status).toBe(405); // a POST
    expect((await get(`/api/sessions/${sid}/changes/other`)).status).toBe(404);
    expect((await get(`/api/sessions/${sid}/state/diff`)).status).toBe(404);
    expect((await get(`/api/sessions/99999/changes`)).status).toBe(404);
  }, 60000);

  test.skipIf(!hasGit)("in git: status, counts, byPi, diffs (masked), revert restored / deleted with a note the agent sees", async () => {
    await maskingOn(s);
    const G = join(tmp, "gitproj");
    mkdirSync(join(G, "src"), { recursive: true });
    writeFileSync(join(G, "tracked.md"), "line one\nline two\n");
    writeFileSync(join(G, "src/a.ts"), "export const a = 1;\n");
    writeFileSync(join(G, "gone.txt"), "bye\n");
    writeFileSync(join(G, "old name.txt"), "rename me\n");
    hostGit(G, ["init", "-q"]); hostGit(G, ["add", "-A"]); hostGit(G, ["commit", "-qm", "init"]);
    const sid = await session(G);
    await tool(sid, "edit", { path: "tracked.md", edits: [{ oldText: "line two", newText: "line 2" }] });
    await tool(sid, "write", { path: "src/new.ts", content: "export const n = 1;\nexport const m = 2;\n" });
    // made outside the agent: an untracked file with a secret in it, a secret-named one, a delete, a rename, uploads
    writeFileSync(join(G, "notes.txt"), `token ${SECRET}\n`);
    writeFileSync(join(G, `key-${SECRET}.txt`), "x\n");
    rmSync(join(G, "gone.txt"));
    hostGit(G, ["mv", "old name.txt", "new name.txt"]);
    mkdirSync(join(G, ".piayn/uploads/1"), { recursive: true });
    writeFileSync(join(G, ".piayn/uploads/1/a.png"), "x");
    const r = await get(`/api/sessions/${sid}/changes`);
    expect(r.status).toBe(200);
    expect(r.j).toMatchObject({ git: true, more: 0, piOnly: [] });
    expect(r.j.noCommits).toBeUndefined();
    const by = Object.fromEntries(r.j.files.map((f: any) => [f.masked ? "(masked)" : f.path, f]));
    expect(Object.keys(by).sort()).toEqual(["(masked)", "gone.txt", "new name.txt", "notes.txt", "src/new.ts", "tracked.md"]);
    expect(by["tracked.md"]).toEqual({ path: "tracked.md", status: "M", added: 1, removed: 1, byPi: true });
    expect(by["src/new.ts"]).toEqual({ path: "src/new.ts", status: "??", added: 2, removed: 0, byPi: true });
    expect(by["gone.txt"]).toMatchObject({ status: "D", removed: 1, byPi: false });
    expect(by["new name.txt"]).toMatchObject({ status: "R", from: "old name.txt", byPi: false });
    expect(by["notes.txt"]).toMatchObject({ status: "??", added: 1, byPi: false });
    expect(JSON.stringify(r.j)).not.toContain(SECRET);

    const d = await get(`/api/sessions/${sid}/changes/diff?path=tracked.md`);
    expect(d.status).toBe(200);
    expect(d.j).toMatchObject({ path: "tracked.md", status: "M", truncated: false });
    expect(d.j.diff).toContain("-line two\n+line 2");
    expect(d.j.diff).toContain("--- a/tracked.md");
    const n = await get(`/api/sessions/${sid}/changes/diff?path=notes.txt`);
    expect(n.j.diff).toContain("+token ");
    expect(n.j.diff).toContain("+++ b/notes.txt");
    expect(n.j.diff).not.toContain(SECRET);
    const rn = await get(`/api/sessions/${sid}/changes/diff?path=${encodeURIComponent("new name.txt")}`);
    expect(rn.j.diff).toContain("rename from old name.txt");
    // only a path git lists as changed: nothing else can be read or touched
    for (const p of ["src/a.ts", "../../etc/passwd", "/etc/passwd", ".piayn/uploads/1/a.png", "src"]) {
      expect((await get(`/api/sessions/${sid}/changes/diff?path=${encodeURIComponent(p)}`)).j.code).toBe("no_such_change");
      expect((await post(`/api/sessions/${sid}/changes/revert`, { path: p })).status).toBe(404);
    }
    expect((await get(`/api/sessions/${sid}/changes/diff`)).j.code).toBe("bad_path");
    expect((await post(`/api/sessions/${sid}/changes/revert`, {})).j.code).toBe("bad_path");
    expect((await post(`/api/sessions/${sid}/changes/revert`, { path: 5 })).status).toBe(400);
    expect((await post(`/api/sessions/${sid}/changes/revert`, { path: "new name.txt" })).j).toMatchObject({ code: "not_revertible", params: { reason: "renamed" } });

    // revert: an edit undone, a new file deleted, a deleted file back
    expect((await post(`/api/sessions/${sid}/changes/revert`, { path: "tracked.md" })).j).toEqual({ ok: true, path: "tracked.md", kind: "restored" });
    expect(readFileSync(join(G, "tracked.md"), "utf8")).toBe("line one\nline two\n");
    expect((await post(`/api/sessions/${sid}/changes/revert`, { path: "src/new.ts" })).j).toEqual({ ok: true, path: "src/new.ts", kind: "deleted" });
    expect(existsSync(join(G, "src/new.ts"))).toBe(false);
    expect((await post(`/api/sessions/${sid}/changes/revert`, { path: "gone.txt" })).j.kind).toBe("restored");
    expect(readFileSync(join(G, "gone.txt"), "utf8")).toBe("bye\n");
    // the agent's files with no change left are piOnly now
    const after = await get(`/api/sessions/${sid}/changes`);
    expect(after.j.files.map((f: any) => f.masked ? "(masked)" : f.path).sort()).toEqual(["(masked)", "new name.txt", "notes.txt"]);
    expect(after.j.piOnly.map((f: any) => f.path)).toEqual(["tracked.md", "src/new.ts"]);
    // the transcript notes, and the model sees them at its next request
    const st = await idle(sid);
    expect(st.items.filter((i: any) => i.type === "note").map((i: any) => [i.code, i.params.path])).toEqual([["file_reverted", "tracked.md"], ["file_reverted_deleted", "src/new.ts"], ["file_reverted", "gone.txt"]]);
    const notes = lastText(await say(sid, "STUB_NOTES"));
    expect(notes).toContain("[note] The user reverted tracked.md from the Changes view");
    expect(notes).toContain("[note] The user reverted src/new.ts from the Changes view: the file was new");
    // refused while the session works
    expect((await post(`/api/sessions/${sid}/messages`, { text: `STUB_BASH:sleep 30.${TAG}` })).status).toBe(202);
    await until(sid, (st) => st.busy);
    expect((await post(`/api/sessions/${sid}/changes/revert`, { path: "notes.txt" })).j.code).toBe("session_busy");
    expect((await post(`/api/sessions/${sid}/abort`, {})).status).toBe(200);
    await idle(sid);
    expect(existsSync(join(G, "notes.txt"))).toBe(true);
    expect(s.log()).not.toContain(SECRET);
  }, 90000);

  test.skipIf(!hasGit)("a repository without commits: every file new; a worktree session sees its worktree only", async () => {
    const E = join(tmp, "empty-repo");
    mkdirSync(E, { recursive: true });
    hostGit(E, ["init", "-q"]);
    writeFileSync(join(E, "a.txt"), "a\nb\n");
    hostGit(E, ["add", "a.txt"]);
    writeFileSync(join(E, "b.txt"), "b\n");
    const eid = await session(E);
    const e = await get(`/api/sessions/${eid}/changes`);
    expect(e.j).toMatchObject({ git: true, noCommits: true });
    expect(e.j.files).toEqual([{ path: "a.txt", status: "A", added: 2, removed: 0, byPi: false }, { path: "b.txt", status: "??", added: 1, removed: 0, byPi: false }]);
    expect((await get(`/api/sessions/${eid}/changes/diff?path=a.txt`)).j.diff).toContain("+a\n+b");
    expect((await post(`/api/sessions/${eid}/changes/revert`, { path: "a.txt" })).j.kind).toBe("deleted");
    expect(existsSync(join(E, "a.txt"))).toBe(false);

    const G = join(tmp, "wtproj");
    mkdirSync(G, { recursive: true });
    writeFileSync(join(G, "base.txt"), "base\n");
    hostGit(G, ["init", "-q"]); hostGit(G, ["add", "-A"]); hostGit(G, ["commit", "-qm", "init"]);
    const main = await session(G), wid = await session(G, true);
    await tool(wid, "write", { path: "base.txt", content: "changed in the worktree\n" });
    const w = await get(`/api/sessions/${wid}/changes`);
    expect(w.j.files).toEqual([{ path: "base.txt", status: "M", added: 1, removed: 1, byPi: true }]);
    expect((await get(`/api/sessions/${main}/changes`)).j.files).toEqual([]); // .piayn/ never listed
    expect((await post(`/api/sessions/${wid}/changes/revert`, { path: "base.txt" })).j.kind).toBe("restored");
    expect(readFileSync(join(G, ".piayn/worktrees", wid, "base.txt"), "utf8")).toBe("base\n");
    // a worktree that lost its .git file: not a repository (git never finds the project's .git above it)
    rmSync(join(G, ".piayn/worktrees", wid, ".git"));
    expect((await get(`/api/sessions/${wid}/changes`)).j).toMatchObject({ git: false, files: [] });
  }, 90000);

  test.skipIf(!hasGit)("revert: a force-added ignored file and a file in new folders are gone, folders too; a conflict is flagged", async () => {
    const G = join(tmp, "revert-edges");
    mkdirSync(G, { recursive: true });
    writeFileSync(join(G, ".gitignore"), "*.log\n");
    writeFileSync(join(G, "c.txt"), "base\n");
    mkdirSync(join(G, "old"), { recursive: true });
    writeFileSync(join(G, "old/keep.txt"), "k\n");
    hostGit(G, ["init", "-q", "-b", "main"]); hostGit(G, ["add", "-A"]); hostGit(G, ["commit", "-qm", "init"]);
    writeFileSync(join(G, "forced.log"), "f\n");
    hostGit(G, ["add", "-f", "forced.log"]);
    const sid = await session(G);
    await tool(sid, "write", { path: "newdir/sub/f.txt", content: "x\n" });
    await tool(sid, "write", { path: "old/n.txt", content: "y\n" });
    const r = await get(`/api/sessions/${sid}/changes`);
    expect(r.j.files.map((f: any) => [f.path, f.status]).sort()).toEqual([["forced.log", "A"], ["newdir/sub/f.txt", "??"], ["old/n.txt", "??"]]);
    expect((await post(`/api/sessions/${sid}/changes/revert`, { path: "forced.log" })).j.kind).toBe("deleted");
    expect(existsSync(join(G, "forced.log"))).toBe(false);
    expect((await post(`/api/sessions/${sid}/changes/revert`, { path: "newdir/sub/f.txt" })).j.kind).toBe("deleted");
    expect(existsSync(join(G, "newdir"))).toBe(false);
    expect((await post(`/api/sessions/${sid}/changes/revert`, { path: "old/n.txt" })).j.kind).toBe("deleted");
    expect(readFileSync(join(G, "old/keep.txt"), "utf8")).toBe("k\n"); // a folder with a file left stays
    // a merge conflict: flagged in the list, refused
    hostGit(G, ["checkout", "-q", "-b", "other"]); writeFileSync(join(G, "c.txt"), "other\n"); hostGit(G, ["commit", "-qam", "other"]);
    hostGit(G, ["checkout", "-q", "main"]); writeFileSync(join(G, "c.txt"), "main\n"); hostGit(G, ["commit", "-qam", "main"]);
    try { hostGit(G, ["merge", "-q", "other"]); } catch {}
    const c = await get(`/api/sessions/${sid}/changes`);
    expect(c.j.files.find((f: any) => f.path === "c.txt")).toMatchObject({ status: "M", conflict: true });
    expect((await post(`/api/sessions/${sid}/changes/revert`, { path: "c.txt" })).j).toMatchObject({ code: "not_revertible", params: { reason: "conflict" } });
  }, 90000);

  // Stage 3.3a: the folder is busy for a revert while another session works in it (the project root's sessions; a
  // worktree session has its own folder), and while a "!" command runs (agent.ts sessionOccupied)
  const busyRepo = (name: string) => {
    const B = join(tmp, name);
    mkdirSync(B, { recursive: true });
    writeFileSync(join(B, "base.txt"), "base\n");
    hostGit(B, ["init", "-q"]); hostGit(B, ["add", "-A"]); hostGit(B, ["commit", "-qm", "init"]);
    writeFileSync(join(B, "new.txt"), "new\n");
    return B;
  };
  test.skipIf(!hasGit)("revert is refused while another session working in the same folder runs (409 sessions_busy, naming it); not for a worktree session", async () => {
    const B = busyRepo("busy-others");
    const a = await session(B), b = await session(B), w = await session(B, true);
    expect((await post(`/api/sessions/${b}/messages`, { text: `STUB_BASH:sleep 30.${TAG}` })).status).toBe(202);
    await until(b, (st) => st.busy);
    const r = await post(`/api/sessions/${a}/changes/revert`, { path: "new.txt" });
    // (Stage 13.3d) it says which
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "sessions_busy", { busy: 1, title: expect.stringContaining("STUB_BASH:sleep 30."), project: "busy-others", archived: 0, more: 0 }]);
    expect(existsSync(join(B, "new.txt"))).toBe(true);
    // a worktree session's folder is its own: the root's work does not hold it back
    writeFileSync(join(B, ".piayn/worktrees", w, "w.txt"), "w\n");
    // (Stage 13.1d) a session opened in the worktree's folder as another project holds it back, idle too, until deleted
    const o = await session(join(B, ".piayn/worktrees", w));
    const held = await post(`/api/sessions/${w}/changes/revert`, { path: "w.txt" });
    expect([held.status, held.j.code, held.j.params, existsSync(join(B, ".piayn/worktrees", w, "w.txt"))]).toEqual([409, "sessions_in_folder", { count: 1, title: expect.any(String), project: w, archived: 0, more: 0 }, true]);
    expect((await post(`/api/sessions/${o}/delete`, {})).status).toBe(200);
    expect((await post(`/api/sessions/${w}/changes/revert`, { path: "w.txt" })).j).toEqual({ ok: true, path: "w.txt", kind: "deleted" });
    expect((await post(`/api/sessions/${b}/abort`, {})).status).toBe(200);
    await idle(b);
    expect((await post(`/api/sessions/${a}/changes/revert`, { path: "new.txt" })).j).toEqual({ ok: true, path: "new.txt", kind: "deleted" });
  }, 60000);

  test.skipIf(!hasGit)("revert is refused while a \"!\" command runs: its own (409 session_busy) or another root session's (409 sessions_busy)", async () => {
    const B = busyRepo("busy-shell");
    const a = await session(B), b = await session(B);
    expect((await post(`/api/sessions/${a}/shell`, { command: `sleep 30.${TAG}` })).status).toBe(202);
    await until(a, (st) => st.shell);
    expect((await post(`/api/sessions/${a}/changes/revert`, { path: "new.txt" })).j.code).toBe("session_busy");
    const r = await post(`/api/sessions/${b}/changes/revert`, { path: "new.txt" });
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "sessions_busy", { busy: 1, title: expect.any(String), project: "busy-shell", archived: 0, more: 0 }]);
    expect(existsSync(join(B, "new.txt"))).toBe(true);
    expect((await post(`/api/sessions/${a}/shell/stop`, {})).j).toEqual({ ok: true, stopped: true });
    await until(a, (st) => !st.shell);
    expect((await post(`/api/sessions/${b}/changes/revert`, { path: "new.txt" })).j.kind).toBe("deleted");
  }, 60000);

  /**
   * The git processes running `status` in `dir` (their cwd, a realpath): this account's git processes' working folders
   * from lsof, their command lines from ps (Stage 10.6d: Linux and macOS, no /proc there).
   */
  const gitStatusIn = (dir: string) => {
    const real = realpathSync(dir);
    const out = Bun.spawnSync(["lsof", "-a", "-u", String(process.getuid!()), "-c", "git", "-d", "cwd", "-F", "pn"], { stdout: "pipe", stderr: "ignore" }).stdout.toString();
    const pids: number[] = [];
    let pid = 0;
    for (const l of out.split("\n")) if (l.startsWith("p")) pid = Number(l.slice(1)); else if (l === `n${real}`) pids.push(pid);
    return pids.filter((p) => { const argv = (argsOf(p) ?? "").split(" "); return argv[0] === "git" && argv.includes("status"); });
  };
  test.skipIf(!hasGit)("(Stage 6.6v, D360) a look whose git the removal of its project (its sessions with it) ended answers as a request after it: 404 no such session, not 500 git_failed (Changes and the Files marks)", async () => {
    const G = join(tmp, "deadgit");
    mkdirSync(G, { recursive: true });
    writeFileSync(join(G, "a.txt"), "a\n");
    hostGit(G, ["init", "-q"]); hostGit(G, ["add", "-A"]); hostGit(G, ["commit", "-qm", "init"]);
    // git status reads the index, rev-parse does not: a FIFO there with no writer holds the looks' status until the
    // project's removal kills it (as the page's count, e2e pr-comment's cleanup until 6.6l, met it by chance)
    rmSync(join(G, ".git", "index"));
    expect(Bun.spawnSync(["mkfifo", join(G, ".git", "index")]).exitCode).toBe(0);
    const sid = await session(G);
    const looks = [get(`/api/sessions/${sid}/changes`), get(`/api/sessions/${sid}/tree/status`)];
    for (let i = 0; gitStatusIn(G).length < 2; i++) { if (i > 500) throw new Error("the looks' git status never started"); await Bun.sleep(20); }
    expect((await post(`/api/projects/${pids.get(G)}/remove`, { sessions: "delete" })).status).toBe(200);
    const [c, t] = await Promise.all(looks);
    expect([c.status, c.j, t.status, t.j]).toEqual([404, { error: "no such session" }, 404, { error: "no such session" }]);
    expect(gitStatusIn(G)).toEqual([]);
  }, 60000);

  test.skipIf(!hasGit)("(Stage 10.0e) the list row's changed lines: a look's sum; counted again when a run of a session looked at ends; none before a look", async () => {
    const G = join(tmp, "rowdiff");
    mkdirSync(G, { recursive: true });
    writeFileSync(join(G, "a.txt"), "one\ntwo\n");
    hostGit(G, ["init", "-q"]); hostGit(G, ["add", "-A"]); hostGit(G, ["commit", "-qm", "init"]);
    const sid = await session(G), other = await session(G);
    const row = async (id: string) => ((await get("/api/sessions")).j.sessions as any[]).find((x) => x.id === id);
    await tool(other, "write", { path: "b.txt", content: "b\n" });
    expect(await row(other)).not.toHaveProperty("diff"); // never looked at: no git run for its row
    expect((await get(`/api/sessions/${sid}/changes`)).status).toBe(200);
    expect((await row(sid)).diff).toEqual([1, 0]); // (b.txt, made by the other session in the same folder)
    await tool(sid, "edit", { path: "a.txt", edits: [{ oldText: "two", newText: "2\nthree" }] });
    let d: unknown;
    for (let i = 0; i < 300; i++) { d = (await row(sid)).diff; if (JSON.stringify(d) === "[3,1]") break; await Bun.sleep(20); }
    expect(d).toEqual([3, 1]); // the run's end counted again, no request
  }, 60000);

  afterAll(async () => { await s?.stop(); });
});
