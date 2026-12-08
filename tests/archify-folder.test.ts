// The session's Archify folder (Stage 3.8p, D156; Stage 3.8r, D158; Stage 3.9m, D175; src/features/archify.ts): on the
// server, $PIAYN_HOME/data/archify/<id> (700), one per session, made by the archify tool; the project folder gets
// nothing (no .piayn), so git status stays clean; the viewer reads an absolute path inside it through the server's file
// helpers, confined to it by realpath (a link planted there reaches nothing outside); deleting a session removes its
// folder and the folder's scratch HOME (a link in it keeps its target), and a folder Stage 3.8p made inside the
// project, and leaves the others.
// No prompt section names the folder: two sessions of a project get the same system prompt (the provider's shared
// prompt-cache prefix), a fork too. Stub server, real finalize, no browser (Stage 10.5h: Archify never starts one, a
// finalize skips its browser check; tests/archify-tool.test.ts has the one with it). Run: bun test tests/archify-folder.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, newSession, runTools, waitReply } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-archify-folder-");
const P = join(tmp, "proj"), OUT = join(tmp, "outside"), HOME = join(tmp, "home");
const EXAMPLE = join(import.meta.dir, "..", "vendor", "archify", "examples", "agent-tool-call.workflow.json");
const folderOf = (id: string) => join(HOME, "data", "archify", id);
const hostGit = hostGitFor(tmp);
const git = (...args: string[]) => hostGit(P, args);

describe("the session's Archify folder", () => {
  let s: Srv, c: ReturnType<typeof client>, pid = "";
  beforeAll(async () => {
    mkdirSync(P, { recursive: true });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "keep.txt"), "outside\n");
    writeFileSync(join(OUT, "page.html"), "<html>outside</html>\n");
    writeFileSync(join(P, "a.txt"), "a\n");
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "init");
    s = await startServer({ home: HOME, env: { HOME: join(tmp, "fake-home") } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
  }, 40_000);
  afterAll(() => s?.stop());
  const ask = async (id: string, text: string, want: string) => { await c.post(`/api/sessions/${id}/messages`, { text }); return (await waitReply(c, id, want)).text; };
  /**
   * A call that makes the folder (its candidate is not a diagram unless given: finalize fails, the folder and the file
   * stay), in the user's /skill:archify message (Stage 3.9h, D170: the tool runs only then; the system prompt stays the same).
   */
  const touch = async (id: string, candidate = "{}") => (await runTools(c, id, `/skill:archify STUB_TOOL:archify ${JSON.stringify({ type: "workflow", name: "probe", candidate })}`, 120_000))[0];

  test("no prompt section names it: two sessions (and a fork) of a project get the same system prompt", async () => {
    const a = await newSession(c, { projectId: pid }), b = await newSession(c, { projectId: pid });
    expect(await ask(a, "STUB_SECTION:archify_output", "archify_output=")).toBe("archify_output=(none)");
    const ha = await ask(a, "STUB_SYSTEM", "system="), hb = await ask(b, "STUB_SYSTEM", "system=");
    expect(ha).toMatch(/^system=[0-9a-f]{16}$/);
    expect(hb).toBe(ha);
    await touch(a); // (the folder exists now: still nothing in the prompt)
    expect(await ask(a, "STUB_SYSTEM", "system=")).toBe(ha);
    const st = (await c.get(`/api/sessions/${a}/state`)).j;
    const entryId = [...st.items].reverse().find((x: any) => x.type === "user" && x.text === "STUB_SYSTEM").entryId;
    const f = await c.post(`/api/sessions/${a}/resend`, { entryId });
    expect(f.status).toBe(201);
    expect((await waitReply(c, String(f.j.id), "system=")).text).toBe(ha);
  }, 60000);

  test("on the server, one per session (700); nothing in the project folder, git status stays clean", async () => {
    const a = await newSession(c, { projectId: pid }), b = await newSession(c, { projectId: pid });
    await touch(a); await touch(b);
    expect([readFileSync(join(folderOf(a), "probe", "candidate.json"), "utf8"), existsSync(folderOf(b))]).toEqual(["{}", true]);
    expect((statSync(folderOf(a)).mode & 0o777).toString(8)).toBe("700");
    expect(existsSync(join(P, ".piayn"))).toBe(false);
    expect(git("status", "--porcelain")).toBe("");
  }, 60000);

  test("the viewer reads an artifact there (view and html), confined to the folder; another session's folder is not its", async () => {
    const a = await newSession(c, { projectId: pid }), b = await newSession(c, { projectId: pid });
    const t = await touch(a, readFileSync(EXAMPLE, "utf8"));
    const artifact = join(folderOf(a), "probe", "probe.html");
    expect([t.archify?.gates?.deliver, t.archify?.artifact]).toEqual(["pass", artifact]); // (delivered: no Chrome here, the browser check skipped)
    const v = await c.get(`/api/sessions/${a}/view?path=${encodeURIComponent(artifact)}`);
    expect([v.status, v.j.path, v.j.preview]).toEqual([200, artifact, true]);
    const h = await fetch(`${s.base}/api/sessions/${a}/html?path=${encodeURIComponent(artifact)}`, {});
    expect([h.status, (await h.text()).includes("<html")]).toEqual([200, true]);
    const dir = await c.get(`/api/sessions/${a}/view?path=${encodeURIComponent(folderOf(a))}`);
    expect([dir.status, dir.j.kind, dir.j.parent, dir.j.entries.map((e: any) => e.name)]).toEqual([200, "dir", null, ["probe"]]);
    // a link planted in the folder: its target is outside, not readable
    symlinkSync(join(OUT, "page.html"), join(folderOf(a), "probe", "out.html"));
    const l = await c.get(`/api/sessions/${a}/view?path=${encodeURIComponent(join(folderOf(a), "probe", "out.html"))}`);
    expect(l.status).toBe(403);
    // another session's folder: the project's viewer, outside the project
    expect((await c.get(`/api/sessions/${b}/view?path=${encodeURIComponent(artifact)}`)).status).toBe(403);
  }, 130000);

  test("deleting a session removes its folder and scratch HOME (a link keeps its target) and Stage 3.8p's folder in the project; others stay", async () => {
    const a = await newSession(c, { projectId: pid }), b = await newSession(c, { projectId: pid });
    await touch(a); await touch(b);
    symlinkSync(OUT, join(folderOf(a), "out-link"));
    const legacy = join(P, ".piayn", "archify", a);
    mkdirSync(legacy, { recursive: true });
    writeFileSync(join(legacy, "old.json"), "{}");
    expect(existsSync(join(HOME, "homes", `archify-${a}`))).toBe(true);
    // (Stage 10.5n) a design check's HOME a version before 10.5h left: removed with its session too
    for (const x of [a, b]) mkdirSync(join(HOME, "homes", `design-${x}`), { recursive: true });
    expect((await c.post(`/api/sessions/${a}/delete`, {})).status).toBe(200);
    expect(existsSync(folderOf(a))).toBe(true); // (Stage 9.5g1: in the trash it stays; it goes once deleted for good)
    expect((await c.post(`/api/trash/${a}/purge`, {})).status).toBe(200);
    expect([existsSync(folderOf(a)), existsSync(join(HOME, "homes", `archify-${a}`)), existsSync(legacy), existsSync(folderOf(b))]).toEqual([false, false, false, true]);
    expect([existsSync(join(HOME, "homes", `design-${a}`)), existsSync(join(HOME, "homes", `design-${b}`))]).toEqual([false, true]);
    expect(readFileSync(join(OUT, "keep.txt"), "utf8")).toBe("outside\n");
    await waitLog(s, `archify folder of session ${a} removed (session deleted)`);
    // a session that never had a folder: nothing to remove, no error
    const n = await newSession(c, { projectId: pid });
    expect((await c.post(`/api/sessions/${n}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${n}/purge`, {})).status).toBe(200);
    expect(s.log()).not.toContain(`archify folder of session ${n}`);
  }, 60000);

  // (Stage 6.4i, D351) the removal runs on this computer now: a project whose .piayn is a link (a cloned repository's)
  // must not turn it toward another folder
  test("Stage 3.8p's folder in a project whose .piayn is a link outside it: left, logged; the link's target untouched", async () => {
    const Q = join(tmp, "proj-linked"), far = join(tmp, "far-piayn");
    mkdirSync(Q, { recursive: true });
    const q = (await c.post("/api/projects", { path: Q })).j.id;
    const id = await newSession(c, { projectId: q });
    mkdirSync(join(far, "archify", id), { recursive: true });
    writeFileSync(join(far, "archify", id, "keep.json"), "{}");
    symlinkSync(far, join(Q, ".piayn"));
    expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${id}/purge`, {})).status).toBe(200);
    await waitLog(s, `archify folder of session ${id} in a project: left (not inside the project by its real path)`);
    expect(readFileSync(join(far, "archify", id, "keep.json"), "utf8")).toBe("{}");
  }, 60000);
});
