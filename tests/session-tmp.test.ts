// A session's temporary files (Stage 12.1v, D624; src/session-tmp.ts): <project>/.piayn/tmp/<session id>/ as TMPDIR,
// TMP and TEMP of its commands (the bash tool, a script's bash, "!" commands, background tasks), made 700 at first use;
// none when the path is too long for sockets (a log line); write and edit under the system's temporary folders refused
// (directly and in a script; read is not), the prompt's line; a link to a file there opens (the viewer); the cleanup
// sheet's list and removal (a live session's only when asked); a delete keeps it in the trash and through a restore,
// the finishing removes it; a start removes the folders of sessions neither live nor in the trash. Run:
//   bun run t tests/session-tmp.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lookTmp, sessionTmpDir, sessionTmpEnv, sweepOrphanTmp, TMP_PATH_MAX, tmpEnv, tmpPromptLine, tmpWriteRefusal } from "../src/session-tmp.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, pollState, runTools, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
// (a short folder: the session's temporary folder must fit TMP_PATH_MAX for its TMPDIR, macOS's /private/tmp too)
const tmp = tmpHome("st");
const nonce = randomBytes(8).toString("hex");

describe("the rules", () => {
  test("tmpEnv: TMPDIR, TMP and TEMP; a path over the socket room: none; sessionTmpEnv makes the folder 700 and says so once", () => {
    expect(tmpEnv("/p/.piayn/tmp/7")).toEqual({ TMPDIR: "/p/.piayn/tmp/7", TMP: "/p/.piayn/tmp/7", TEMP: "/p/.piayn/tmp/7" });
    const long = `/${"x".repeat(TMP_PATH_MAX)}`;
    expect([tmpEnv(long), tmpEnv("/p/.piayn/tmp/7", 10)]).toEqual([{}, {}]);
    const root = join(tmp, "rules");
    mkdirSync(root);
    const logs: string[] = [];
    expect(sessionTmpEnv(root, "5", { log: (l) => logs.push(l), max: 1000 })).toEqual(tmpEnv(join(root, ".piayn/tmp/5"), 1000));
    expect(statSync(join(root, ".piayn/tmp/5")).mode & 0o777).toBe(0o700);
    expect([sessionTmpEnv(root, "6", { log: (l) => logs.push(l), max: 5 }), sessionTmpEnv(root, "6", { log: (l) => logs.push(l), max: 5 })]).toEqual([{}, {}]);
    expect(logs).toEqual([`session 6: no TMPDIR (its temporary folder's path is ${join(root, ".piayn/tmp/6").length} characters, over 5: sockets under it would not fit)`]);
    expect(existsSync(join(root, ".piayn/tmp/6"))).toBe(true);
  });

  test("tmpWriteRefusal: write and edit under /tmp, /var/tmp, the server's tmpdir refused; relative, a project's, read, elsewhere not", () => {
    const o = { dir: "/p/.piayn/tmp/3", projects: ["/p", "/tmp/proj"], home: "/home/u" };
    const text = "Write temporary files under $TMPDIR (/p/.piayn/tmp/3), not /tmp.";
    const refused = (name: string, path: string) => tmpWriteRefusal(name, { path, content: "x" }, o);
    expect(["/tmp/a.txt", "/var/tmp/b", "/private/tmp/c", "/home/u/../../tmp/d", join(tmpdir(), "e")].map((p) => refused("write", p))).toEqual(Array(5).fill(text));
    expect(tmpWriteRefusal("edit", { file_path: "/tmp/x", oldText: "a", newText: "b" }, o)).toBe(text);
    expect(["a.txt", "/p/.piayn/tmp/3/x", "/tmp/proj/x", "/home/u/x", "~/x", "/tmpx/y"].map((p) => refused("write", p))).toEqual(Array(6).fill(undefined));
    expect([refused("read", "/tmp/a"), refused("bash", "/tmp/a")]).toEqual([undefined, undefined]);
    // the folder too long for TMPDIR: named as it is; the project not known: where it would be
    expect(tmpWriteRefusal("write", { path: "/tmp/a" }, { ...o, dir: `/${"x".repeat(TMP_PATH_MAX)}` })).toBe(`Write temporary files under /${"x".repeat(TMP_PATH_MAX)}, not /tmp.`);
    expect(tmpWriteRefusal("write", { path: "/tmp/a" }, { projects: [] })).toBe("Write temporary files under $TMPDIR (.piayn/tmp/<session id> in the project), not /tmp.");
    // the HOME of the commands under a temporary folder (a test server's): its paths are not refused
    expect(tmpWriteRefusal("write", { path: "/tmp/h/x" }, { ...o, home: "/tmp/h" })).toBeUndefined();
    expect(tmpWriteRefusal("write", { path: "/tmp/x" }, { ...o, home: "/tmp" })).toBe(text);
    // the prompt's line: no path (D158), the same for every session of a project
    expect([tmpPromptLine("/p/.piayn/tmp/3"), tmpPromptLine("/p/.piayn/tmp/4"), tmpPromptLine(`/${"x".repeat(TMP_PATH_MAX)}`)]).toEqual(["Temporary files: $TMPDIR (.piayn/tmp/<session id>), never /tmp.", "Temporary files: $TMPDIR (.piayn/tmp/<session id>), never /tmp.", "Temporary files: .piayn/tmp/<session id> in the project (no $TMPDIR), never /tmp."]);
  });

  test("lookTmp: size, files and newest change within its limits; sweepOrphanTmp: only old folders of sessions not kept", async () => {
    const root = join(tmp, "sweep");
    for (const id of ["1", "2", "3"]) mkdirSync(sessionTmpDir(root, id), { recursive: true });
    mkdirSync(join(sessionTmpDir(root, "2"), "sub"));
    writeFileSync(join(sessionTmpDir(root, "2"), "a"), "12345");
    writeFileSync(join(sessionTmpDir(root, "2"), "sub", "b"), "123");
    mkdirSync(join(root, ".piayn/tmp/notes"));
    symlinkSync(sessionTmpDir(root, "1"), sessionTmpDir(root, "4"));
    const l = await lookTmp(sessionTmpDir(root, "2"));
    expect([l.bytes, l.files, l.more, l.modifiedAt > 0]).toEqual([8, 2, false, true]);
    expect((await lookTmp(sessionTmpDir(root, "2"), { maxFiles: 1 })).more).toBe(true);
    const old = new Date(Date.now() - 3 * 24 * 3600_000);
    for (const id of ["1", "2"]) for (const p of [sessionTmpDir(root, id), ...(id === "2" ? [join(sessionTmpDir(root, id), "a"), join(sessionTmpDir(root, id), "sub")] : [])]) utimesSync(p, old, old);
    const logs: string[] = [];
    const gone = await sweepOrphanTmp([root, join(tmp, "no-such")], async (id) => id === "1", { log: (x) => logs.push(x) });
    expect(gone).toEqual([sessionTmpDir(root, "2")]);
    expect(["1", "2", "3", "4"].map((id) => existsSync(sessionTmpDir(root, id)))).toEqual([true, false, true, true]);
    expect(logs).toEqual(["temporary folders of sessions that are gone: 1 removed"]);
  });
});

describe("a local project's session (a test server)", () => {
  let s: Srv, c: Client, sid = "", other = "", root = "";
  const dirOf = (id: string) => sessionTmpDir(root, id);
  const lastShell = (st: any) => [...(st.items ?? [])].reverse().find((x: any) => x.type === "shell" && x.status !== "running");
  beforeAll(async () => {
    s = await startServer({ home: tmp, seedProject: true });
    c = client(s.base);
    root = JSON.parse(readFileSync(join(tmp, "data", "projects.json"), "utf8")).projects[0].path;
    sid = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    other = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  }, 30_000);
  afterAll(async () => { await s?.stop(); });

  test("its commands' TMPDIR, TMP and TEMP: the bash tool, a script's bash, a \"!\" command, a background task; the folder 700", async () => {
    expect(dirOf(sid).length).toBeLessThanOrEqual(TMP_PATH_MAX);
    const want = `${dirOf(sid)}|${dirOf(sid)}|${dirOf(sid)}`;
    const [b] = await runTools(c, sid, 'STUB_BASH:printf "%s|%s|%s" "$TMPDIR" "$TMP" "$TEMP"');
    expect([b.status, b.output]).toEqual(["done", want]);
    expect(statSync(dirOf(sid)).mode & 0o777).toBe(0o700);
    const [k] = await runTools(c, sid, 'STUB_CODE:const r = await tools.bash({command: "printf %s \\"$TMPDIR\\""}); text(JSON.stringify(r));');
    expect(String(k.output)).toContain(dirOf(sid));
    expect((await c.post(`/api/sessions/${sid}/shell`, { command: 'printf "%s|%s|%s" "$TMPDIR" "$TMP" "$TEMP"' })).status).toBe(202);
    const done = await poll("the ! command", async () => lastShell((await c.get(`/api/sessions/${sid}/state`)).j), { ms: 15_000 });
    expect(done.output).toBe(want);
    const flag = join(root, `bg-${nonce}.txt`);
    // (code mode on: background is a script's tool)
    expect((await runTools(c, sid, `STUB_CODE:await tools.background(${JSON.stringify({ action: "start", command: `printf %s "$TMPDIR" > ${flag}` })}); text("started");`))[0].status).toBe("done");
    await poll("the background task's file", () => existsSync(flag) && readFileSync(flag, "utf8") === dirOf(sid), { ms: 15_000 });
    // another session: its own folder
    const [o] = await runTools(c, other, 'STUB_BASH:printf %s "$TMPDIR"');
    expect(o.output).toBe(dirOf(other));
  }, 60_000);

  test("write and edit under /tmp refused (a script's too), into $TMPDIR they work; the prompt's line; a link to it opens", async () => {
    const text = `Write temporary files under $TMPDIR (${dirOf(sid)}), not /tmp.`;
    const outside = `/tmp/piayn-st-${nonce}/a.txt`;
    const [w] = await runTools(c, sid, `STUB_TOOL:write ${JSON.stringify({ path: outside, content: "x" })}`);
    expect([w.status, w.output]).toEqual(["error", expect.stringContaining(`[error] Tool call blocked: ${text}\n</harness>`)]);
    const [e] = await runTools(c, sid, `STUB_TOOL:edit ${JSON.stringify({ path: outside, edits: [{ oldText: "x", newText: "y" }] })}`);
    expect([e.status, e.output]).toEqual(["error", expect.stringContaining(`Tool call blocked: ${text}`)]);
    const [k] = await runTools(c, sid, `STUB_CODE:try { await tools.write(${JSON.stringify({ path: outside, content: "x" })}); text("written"); } catch (e) { text(e.message); }`);
    expect(String(k.output)).toContain(`Tool call blocked: ${text}`);
    expect(existsSync(outside)).toBe(false);
    await waitLog(s, `tool call blocked: write (nested in codemode) in session ${sid}: temporary file outside the project`);
    const inside = join(dirOf(sid), "note.txt");
    const [ok] = await runTools(c, sid, `STUB_TOOL:write ${JSON.stringify({ path: inside, content: "kept here\n" })}`);
    expect([ok.status, readFileSync(inside, "utf8")]).toEqual(["done", "kept here\n"]);
    const [r] = await runTools(c, sid, `STUB_TOOL:read ${JSON.stringify({ path: outside })}`);
    expect(String(r.output)).not.toContain("Tool call blocked");
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: "STUB_SECTION:session_tmp" })).status).toBe(202);
    const said = await pollState(c, sid, (x) => (x.items ?? []).find((i: any) => i.type === "assistant" && String(i.text).startsWith("session_tmp="))?.text, { ms: 15_000, what: "the section" });
    expect(said).toBe(`session_tmp=${tmpPromptLine(dirOf(sid))}`);
    const v = await c.get(`/api/sessions/${sid}/view?path=${encodeURIComponent(inside)}`);
    expect([v.status, v.j.kind, v.j.text]).toEqual([200, "text", "kept here\n"]);
  }, 60_000);

  test("the cleanup sheet's temporary files: listed with their session; a live one's removed only when asked; bad requests", async () => {
    mkdirSync(dirOf("987654"), { recursive: true });
    writeFileSync(join(dirOf("987654"), "left.bin"), "abc");
    const g = await c.get("/api/cleanup/tmp");
    expect(g.status).toBe(200);
    const row = (id: string) => g.j.folders.find((f: any) => f.id === id);
    expect(row(sid)).toMatchObject({ projectId: TEST_PROJECT, state: "live", title: expect.any(String), files: 1 });
    expect(row("987654")).toMatchObject({ projectId: TEST_PROJECT, state: "deleted", bytes: 3, files: 1 });
    expect(row("987654").title).toBeUndefined();
    const pick = (ids: string[], live?: boolean) => c.post("/api/cleanup/tmp", { folders: ids.map((id) => ({ projectId: TEST_PROJECT, id })), ...(live ? { live } : {}) });
    let p = await pick([other, "987654"]);
    expect([p.status, p.j]).toEqual([200, { done: [{ projectId: TEST_PROJECT, id: "987654" }], stayed: [{ projectId: TEST_PROJECT, id: other, why: "live" }] }]);
    expect([existsSync(dirOf("987654")), existsSync(dirOf(other))]).toEqual([false, true]);
    p = await pick([other], true);
    expect([p.status, p.j.done, existsSync(dirOf(other))]).toEqual([200, [{ projectId: TEST_PROJECT, id: other }], false]);
    for (const body of [{}, { folders: [] }, { folders: [{ projectId: TEST_PROJECT, id: "../x" }] }, { folders: [{ projectId: TEST_PROJECT, id: "1" }], live: "yes" }]) {
      const r = await c.post("/api/cleanup/tmp", body);
      expect([r.status, r.j.code]).toEqual([400, "bad_cleanup"]);
    }
  }, 30_000);

  test("a delete keeps it in the trash and through a restore; the finishing removes it; a start removes the folders of sessions that are gone", async () => {
    expect((await c.post(`/api/sessions/${sid}/delete`, {})).status).toBe(200);
    expect(existsSync(dirOf(sid))).toBe(true);
    expect((await c.post(`/api/trash/${sid}/restore`, {})).status).toBe(200);
    expect(existsSync(join(dirOf(sid), "note.txt"))).toBe(true);
    expect((await c.post(`/api/sessions/${sid}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${sid}/purge`, {})).status).toBe(200);
    await poll("its temporary folder gone", () => !existsSync(dirOf(sid)), { ms: 10_000 });
    // a start: an old folder of a session never made goes, a live session's and a new one stay
    const live = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    const old = new Date(Date.now() - 3 * 24 * 3600_000);
    for (const id of ["876543", "765432", live]) { mkdirSync(dirOf(id), { recursive: true }); if (id !== "765432") utimesSync(dirOf(id), old, old); }
    await s.stop();
    s = await startServer({ home: tmp });
    c = client(s.base);
    await waitLog(s, "temporary folders of sessions that are gone: 1 removed");
    expect(["876543", "765432", live].map((id) => existsSync(dirOf(id)))).toEqual([false, true, true]);
  }, 60_000);
});
