// A session's temporary files (Stage 12.1v, D624; src/session-tmp.ts): <project>/.piayn/tmp/<session id>/ as TMPDIR,
// TMP and TEMP of its commands (the bash tool, a script's bash, "!" commands, background tasks), made 700 at first use;
// none when the path is too long for sockets (a log line); write and edit under the system's temporary folders refused
// (directly and in a script; read is not), the prompt's line; a link to a file there opens (the viewer); the cleanup
// sheet's list and removal (a live session's only when asked); a delete keeps it in the trash and through a restore,
// the finishing removes it; a start removes the folders of sessions neither live nor in the trash. Run:
//   bun run t tests/session-tmp.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aliasName, lookTmp, makeAlias, removeSessionTmp, sessionTmpDir, sessionTmpEnv, sweepOrphanTmp, TMP_PATH_MAX, tmpEnv, tmpFits, tmpPromptLine, tmpWriteRefusal } from "../src/session-tmp.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, pollState, runTools, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
// (a short folder: the session's temporary folder must fit TMP_PATH_MAX for its TMPDIR, macOS's /private/tmp too)
const tmp = tmpHome("st");
const nonce = randomBytes(8).toString("hex");
const lexists = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };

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
    expect([sessionTmpEnv(root, "6", { log: (l) => logs.push(l), max: 5, bases: [] }), sessionTmpEnv(root, "6", { log: (l) => logs.push(l), max: 5, bases: [] })]).toEqual([{}, {}]);
    expect(logs).toEqual([`session 6: no TMPDIR (its temporary folder's path is ${join(root, ".piayn/tmp/6").length} characters, over 5: sockets under it would not fit; no short alias fits)`]);
    expect(existsSync(join(root, ".piayn/tmp/6"))).toBe(true);
    // (Stage 12.3g, D627) past the room: a short alias, a link in the first base that fits (made 700), as TMPDIR
    const base = join(tmp, "b"), dir8 = join(root, ".piayn/tmp/8"), alias8 = join(base, aliasName(root, "8"));
    const max = alias8.length;
    expect(dir8.length).toBeGreaterThan(max);
    expect(sessionTmpEnv(root, "8", { log: (l) => logs.push(l), max, bases: [join(tmp, "no-such", "x"), `/${"y".repeat(max)}`, base] })).toEqual(tmpEnv(alias8, max));
    expect([readlinkSync(alias8), statSync(base).mode & 0o777, realpathSync(alias8)]).toEqual([dir8, 0o700, dir8]);
    // again: the same; a link of that name to elsewhere: replaced
    unlinkSync(alias8);
    symlinkSync(join(root, "elsewhere"), alias8);
    expect(sessionTmpEnv(root, "8", { max, bases: [base] }).TMPDIR).toBe(alias8);
    expect(readlinkSync(alias8)).toBe(dir8);
    // a base that is a link, has another mode, is another account's; something else in the alias's place: no alias, why logged
    const linked = join(tmp, "bl"), loose = join(tmp, "bm");
    symlinkSync(base, linked);
    mkdirSync(loose, { mode: 0o700 });
    chmodSync(loose, 0o755);
    const cases = [makeAlias(dir8, root, "8", { max: 200, bases: [linked] }), makeAlias(dir8, root, "8", { max: 200, bases: [loose] }), makeAlias(dir8, root, "8", { max: 200, bases: [base], uid: (process.getuid?.() ?? 0) + 1 })];
    expect(cases).toEqual([{ why: `${linked} is a link` }, { why: `${loose} has mode 755, not 700` }, { why: `${base} belongs to another account` }]);
    expect(existsSync(join(loose, aliasName(root, "8")))).toBe(false);
    mkdirSync(join(base, aliasName(root, "9")));
    expect(sessionTmpEnv(root, "9", { log: (l) => logs.push(l), max, bases: [base] })).toEqual({});
    expect(logs.at(-1)).toBe(`session 9: no TMPDIR (its temporary folder's path is ${join(root, ".piayn/tmp/9").length} characters, over ${max}: sockets under it would not fit; no short alias: ${join(base, aliasName(root, "9"))} is there and is not a link)`);
    // one alias name per project and session: another root's session 8 has its own
    expect(aliasName(root, "8")).not.toBe(aliasName(join(tmp, "other"), "8"));
    expect([tmpFits(dir8, root, "8", max, [base]), tmpFits(dir8, root, "8", max, []), tmpFits(dir8, root, "8", max - 1, [base])]).toEqual([true, false, false]);
  });

  test("a socket under the alias of a folder too long for one: a listen works (Chromium's singleton name's room)", async () => {
    const root = join(tmp, "z".repeat(110));
    const dir = sessionTmpDir(root, "41");
    const env = sessionTmpEnv(root, "41", { bases: [join(tmp, "s")] });
    expect([dir.length > 107, env.TMPDIR, env.TMPDIR!.length <= TMP_PATH_MAX]).toEqual([true, join(tmp, "s", aliasName(root, "41")), true]);
    mkdirSync(join(env.TMPDIR!, ".org.chromium.Chromium.Ab12Cd"));
    const sock = join(env.TMPDIR!, ".org.chromium.Chromium.Ab12Cd", "SingletonSocket");
    const srv = Bun.listen({ unix: sock, socket: { data() {} } });
    try {
      expect(existsSync(join(dir, ".org.chromium.Chromium.Ab12Cd", "SingletonSocket"))).toBe(true);
      const c = await Bun.connect({ unix: sock, socket: { data() {} } });
      c.end();
    } finally { srv.stop(true); }
    // (sun_path: 107 bytes on Linux, 103 on macOS — the folder's own path is past it; bun works around that, Chromium does not)
    expect([Buffer.byteLength(sock) <= 103, Buffer.byteLength(join(dir, ".org.chromium.Chromium.Ab12Cd", "SingletonSocket")) > 107]).toEqual([true, true]);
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
    // (Stage 12.3g) a path whose real path is in the project: an alias of one of its session folders (any session's); a
    // link elsewhere, a missing folder past it: refused
    const proj = join(tmp, "guard"), at = join(tmp, "ga");
    mkdirSync(sessionTmpDir(proj, "3"), { recursive: true });
    mkdirSync(at);
    symlinkSync(sessionTmpDir(proj, "3"), join(at, aliasName(proj, "3")));
    symlinkSync(join(tmp, "elsewhere"), join(at, "x"));
    const g = { dir: sessionTmpDir(proj, "4"), projects: [proj], roots: [at], home: "/home/u" };
    expect([join(at, aliasName(proj, "3"), "f.txt"), join(at, aliasName(proj, "3"), "new", "deep", "f")].map((p) => tmpWriteRefusal("write", { path: p }, g))).toEqual([undefined, undefined]);
    expect([join(at, "x", "f"), join(at, "f")].map((p) => tmpWriteRefusal("write", { path: p }, g))).toEqual(Array(2).fill(`Write temporary files under $TMPDIR (${sessionTmpDir(proj, "4")}), not /tmp.`));
    // an SSH project's host (no real path here): inside an alias folder of the host, a name of this project's only
    const rg = { dir: "/r/p/.piayn/tmp/4", projects: ["/r/p"], home: "/home/u", remote: { aliases: ["/x/rt/7/piayn-t", "/tmp/piayn-7-t"] }, roots: ["/tmp", "/x/rt/7"] };
    expect([`/tmp/piayn-7-t/${aliasName("/r/p", "12")}/x`, `/x/rt/7/piayn-t/${aliasName("/r/p", "4")}/a/b`].map((p) => tmpWriteRefusal("write", { path: p }, rg))).toEqual([undefined, undefined]);
    expect([`/tmp/piayn-7-t/${aliasName("/r/q", "12")}/x`, "/tmp/piayn-7-t/x", "/tmp/piayn-7-t", "/x/rt/7/f"].map((p) => tmpWriteRefusal("write", { path: p }, rg))).toEqual(Array(4).fill("Write temporary files under $TMPDIR (/r/p/.piayn/tmp/4), not /tmp."));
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
    // (Stage 12.3g) a removal takes the folder's alias; a start's sweep the aliases whose folder is gone (only those)
    const base = join(tmp, "sb");
    mkdirSync(base, { mode: 0o700 });
    for (const id of ["1", "3"]) symlinkSync(sessionTmpDir(root, id), join(base, aliasName(root, id)));
    symlinkSync(join(tmp, "gone-folder"), join(base, aliasName(root, "77")));
    symlinkSync(join(tmp, "gone-folder"), join(base, "not-an-alias"));
    expect(await removeSessionTmp(root, "3", [base])).toBe("done");
    expect([existsSync(sessionTmpDir(root, "3")), lexists(join(base, aliasName(root, "3"))), lexists(join(base, aliasName(root, "1")))]).toEqual([false, false, true]);
    logs.length = 0;
    expect(await sweepOrphanTmp([root], async () => true, { log: (x) => logs.push(x), bases: [base] })).toEqual([]);
    expect([lexists(join(base, aliasName(root, "77"))), lexists(join(base, "not-an-alias")), lexists(join(base, aliasName(root, "1")))]).toEqual([false, true, true]);
    expect(logs).toEqual(["short aliases of temporary folders that are gone: 1 removed"]);
  });
});

describe("a local project's session (a test server)", () => {
  let s: Srv, c: Client, sid = "", other = "", root = "";
  const dirOf = (id: string) => sessionTmpDir(root, id);
  // (Stage 12.3g) the alias base of the last tests and the room that makes every folder need one (ids of 6 digits at most)
  const aliasBase = join(tmp, "al");
  let aliasMax = 0;
  const lastShell = (st: any) => [...(st.items ?? [])].reverse().find((x: any) => x.type === "shell" && x.status !== "running");
  beforeAll(async () => {
    s = await startServer({ home: tmp, seedProject: true });
    c = client(s.base);
    root = JSON.parse(readFileSync(join(tmp, "data", "projects.json"), "utf8")).projects[0].path;
    sid = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    other = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    aliasMax = join(aliasBase, aliasName(root, "123456")).length;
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
    // (Stage 12.3g) from here on, a short alias for every session folder (a tests' room shorter than its folders); a
    // dangling one in its base goes at the start
    mkdirSync(aliasBase, { mode: 0o700 });
    symlinkSync(dirOf("654321"), join(aliasBase, aliasName(root, "654321")));
    await s.stop();
    s = await startServer({ home: tmp, env: { PIAYN_TMP_ALIAS_BASES: aliasBase, PIAYN_TMP_PATH_MAX: String(aliasMax) } });
    c = client(s.base);
    await waitLog(s, "temporary folders of sessions that are gone: 1 removed");
    await waitLog(s, "short aliases of temporary folders that are gone: 1 removed");
    expect(["876543", "765432", live].map((id) => existsSync(dirOf(id)))).toEqual([false, true, true]);
  }, 60_000);

  test("a folder too long for sockets: its alias is TMPDIR; a write through it works, a link to it opens; the finishing removes it", async () => {
    const id = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    const alias = join(aliasBase, aliasName(root, id));
    expect(dirOf(id).length).toBeGreaterThan(aliasMax);
    const [b] = await runTools(c, id, 'STUB_BASH:printf "%s|%s|%s" "$TMPDIR" "$TMP" "$TEMP"');
    expect([b.status, b.output, readlinkSync(alias)]).toEqual(["done", `${alias}|${alias}|${alias}`, dirOf(id)]);
    const [w] = await runTools(c, id, `STUB_TOOL:write ${JSON.stringify({ path: join(alias, "via.txt"), content: "through the alias\n" })}`);
    expect([w.status, readFileSync(join(dirOf(id), "via.txt"), "utf8")]).toEqual(["done", "through the alias\n"]);
    const [e] = await runTools(c, id, `STUB_TOOL:write ${JSON.stringify({ path: join(aliasBase, "loose.txt"), content: "x" })}`);
    expect(e.status).toBe("error");
    const v = await c.get(`/api/sessions/${id}/view?path=${encodeURIComponent(join(alias, "via.txt"))}`);
    expect([v.status, v.j.kind, v.j.text]).toEqual([200, "text", "through the alias\n"]);
    expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${id}/purge`, {})).status).toBe(200);
    await poll("its folder and alias gone", () => !existsSync(dirOf(id)) && !lexists(alias), { ms: 10_000 });
  }, 60_000);
});
