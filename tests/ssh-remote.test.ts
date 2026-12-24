// SSH remote projects end to end (Stage 3.9e1, D165, D168; the wiki's SSH remote projects design §7, §10): a test server
// with the fake ssh (sshEnv) and the switch on — a host added (resolve + its hash), a remote project added on it
// (POST /api/projects {host, path}: normalized on the host), the folder picker on the host, a session there whose stub
// model's tools run in the fake remote home (read / write / edit / bash), "!cmd", the viewer, the Files tile, @ files,
// the Changes view, a worktree session, uploads; the project row's reason following the host's state; the host down:
// clean ssh_<reason> tool errors; and the fail-safe: this machine's folder of the remote path is never touched.
// Archify (Stage 3.9m) runs on this server for a remote session: its artifact in $PIAYN_HOME/data/archify, never on the host
// (no browser, Stage 10.5h: its browser check skipped; tests/archify-tool.test.ts has it).
// Run:
//   bun test tests/ssh-remote.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { aliasName, tmpPromptLine } from "../src/session-tmp.ts";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, runTools, waitReply, type Client } from "./helpers/http.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";
import { fakeLoginPath, fakeSsh, reText, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { gate } from "./helpers/gate.ts";
import { lspEnv, lspFixture, rustRelease } from "./helpers/lsp.ts";
import { maskingOn } from "./helpers/masking.ts";
import { utf8Locale } from "../src/platform/index.ts";

cleanEnv();
// (Stage 6.5n, D354) the server stops BEFORE the temp folder goes: bun runs a scope's afterAll hooks in the order they
// were registered, and the server's teardown runs the fake ssh (a bun script: `-O exit` for the master) with the
// server's HOME, <home>/test-host-home, whose transpiler cache (~/.bun/install/cache/@t@) it wrote again into the
// folder tmpHome had just removed: one /tmp/piayn-ssh-remote-* left per run since Stage 6.3a gave test servers that
// HOME (checked since Stage 7.8g, D410, for every file: tests/helpers/preload.ts and scripts/test-run.ts's TMPDIR)
afterAll(async () => { await srv?.stop(); rust?.close(); });
const tmp = tmpHome("piayn-ssh-remote-");
const home = join(tmp, "home");
let srv: Srv, c: Client, f: FakeSsh;
let srvOpts: Parameters<typeof startServer>[0];
/** (Stage 12.3m) this file's background task marker (random: a run's own processes only, D591) */
const BG_MARK = randomBytes(16).toString("hex");
/** (Stage 12.3m) the processes on the host (this machine): [pid, pgid, command line] */
const procs = (): [number, number, string][] => (spawnSync("ps", ["-ww", "-eo", "pid=,pgid=,args="], { encoding: "utf8" }).stdout ?? "").split("\n").map((l) => {
  const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l);
  return m ? [Number(m[1]), Number(m[2]), m[3]!] as [number, number, string] : undefined;
}).filter((x): x is [number, number, string] => !!x && x[0] !== process.pid);
/** (Stage 12.3m) those whose command line holds `s` */
const procsWith = (s: string) => procs().filter((x) => x[2].includes(s) && !x[2].includes("pid=,pgid=,args="));
/** (Stage 12.3m) this file's tasks' keepers on the host (its helper bundle is in the fake host's home, in this file's folder) */
const keepers = () => procsWith(" bg keep ").filter((x) => x[2].includes(tmp));
/**
 * (Stage 12.3m, D629, FL2) what a failed run of the background test left on the host: its tasks' groups and their
 * keepers — after the stop above. (Stage 12.3o: the fake ssh master it also ended here was the switch's off-and-on
 * right before the server's stop, whose stop of the master the server did not wait for — src/ssh/transport.ts close)
 */
afterAll(() => {
  for (const [, g] of [...procsWith(BG_MARK), ...keepers()]) { try { process.kill(-g, "SIGKILL"); } catch {} }
});
let rust: ReturnType<typeof rustRelease>;
/** (Stage 10.6e) The fake host is this machine: macOS on a Mac. */
const MAC = process.platform === "darwin";
/** (Stage 10.6r, D527) A macOS host's ssh_host section ends with the keychain's fixed line (src/ssh/remote-files.ts). */
const MAC_KEYCHAIN_LINE = "On this macOS host the login keychain may be locked for this SSH connection: then gh, git credential helpers and other commands that use the keychain fail (exit 36, \"no oauth token\" or \"User interaction is not allowed\"). Ask the user to unlock it with [Unlock keychain] in Settings > SSH; never ask for the password in the chat and never run `security unlock-keychain` yourself.";
let hostId = "", pid = "", rhome = "", root = "";
/** (Stage 12.3g, D627) the alias folder of the sessions' temporary folders (on the host: the fake's host is this machine) */
const aliasBase = join(tmp, "al");
let aliasMax = 0;
const tmpOf = (id: string) => join(root, ".piayn", "tmp", id);
const aliasOf = (id: string) => join(aliasBase, aliasName(root, id));
const lexists = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };
// (Stage 6.2g) a value the server knows (PIAYN_STUB_SECRET; synthetic): the bash tool's window on the host shows no part
const SECRET = "ssh.window.6-2g.Kq4Zp8Vx2W";

const git = (cwd: string, ...a: string[]) => hostGitFor(tmp)(cwd, a);
const row = async () => (await c.get("/api/projects")).j.projects.find((p: any) => p.id === pid);
const hostState = async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId)?.state;
/**
 * (Stage 12.1p) A workflow's session once its run's report (the text `head` starts) is in and answered, its turn over.
 * That turn renders the session's prompt, which reads the host's prompt files: one still running when a later test
 * disconnected the host started the host's master again ("the host down": state failed, not idle, about two runs in
 * five after Stage 12.0g's test came — its session's report turn was the one).
 */
const reportAnswered = (s: string, head: string) => poll(`session ${s}: its run's report answered`, async () => {
  const st = (await c.get(`/api/sessions/${s}/state`)).j, items: any[] = st.items ?? [];
  const at = items.findIndex((x) => x.type === "subagent-report" && String(x.text).includes(head));
  return !st.busy && at >= 0 && items.slice(at + 1).some((x) => x.type === "assistant" && !x.live);
}, { ms: 30_000 });
/**
 * (Stage 10.8l) The fs-mode channels opened since `t` for the marked projects' looks: the host's own helper's (root /) and
 * those of the projects at `gone`. (Stage 13.1s) Not another project's: when the host's channels are all in use the app
 * ends an idle helper of any of its projects, and that project's next call (a recount after a run) starts one again — a
 * right one, that lives on, and was counted here as a second look helper. A channel whose root is not logged yet counts.
 */
const fsChans = (t: number, gone: string[]) => {
  const calls = f.calls(), roots = new Map(calls.filter((x) => x.mode === "fs-root").map((x) => [x.pid, x.root!]));
  return calls.filter((x) => x.mode === "channel" && x.command?.endsWith(" fs'") && x.t >= t)
    .map((x) => ({ pid: x.pid, root: roots.get(x.pid) })).filter((x) => x.root === undefined || x.root === "/" || gone.includes(x.root));
};
/** Whether a channel's fake ssh client is still running (its helper there with it). */
const alive = (p: number) => { try { process.kill(p, 0); return true; } catch { return false; } };
/** The one fs channel of those (fsChans) that still runs: the host's own helper's (a refused helper's channel ends soon). */
const liveFs = async (t: number, gone: string[]) => {
  let live: ReturnType<typeof fsChans> = [];
  await poll("the host's own helper alone", () => (live = fsChans(t, gone).filter((x) => alive(x.pid))).length === 1 && live[0]!.root === "/", { ms: 5000 }).catch(() => undefined);
  expect(live.map((x) => x.root)).toEqual(["/"]);
  return live.map((x) => x.pid);
};

beforeAll(async () => {
  f = fakeSsh(tmp, { config: `Host devbox\n  HostName 192.0.2.90\n  IdentityFile ${join(tmp, "no-such-key")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n` });
  rhome = f.remoteHome("192.0.2.90");
  mkdirSync(rhome, { recursive: true });
  root = join(rhome, "proj");
  mkdirSync(join(root, "sub"), { recursive: true });
  writeFileSync(join(root, "a.txt"), "remote file\n");
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "first");
  // (Stage 12.3g, D627) on the host: an old folder of a session that is gone and a new one — the host's sweep once
  // the project is there (tests "the host down")
  for (const id of ["876540", "765430"]) mkdirSync(tmpOf(id), { recursive: true });
  const old = new Date(Date.now() - 3 * 24 * 3600_000);
  utimesSync(tmpOf("876540"), old, old);
  // a remote project whose host is not in hosts.json (removed by hand): listed, unavailable ssh_no_host
  mkdirSync(join(home, "data", "ssh"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, SSH_PATHS.projects), JSON.stringify({ v: 1, projects: [{ id: "pnohost0001", host: "hnosuchhost", path: "/home/u/p", name: "", color: null, createdAt: 2, lastUsed: 2 }] }), { mode: 0o600 });
  rust = rustRelease(tmp);
  // code mode off: the stub model calls lsp directly (Stage 12.3q, D630: code mode on offers it directly too)
  // (Stage 12.3g) a socket room shorter than the host's session folders: each gets a short alias, in this test's folder
  aliasMax = join(aliasBase, aliasName(root, "123456")).length;
  srvOpts = { home, env: { ...sshEnv(f), ...lspEnv(lspFixture(tmp)), ...rust.env, PIAYN_STUB_SECRET: SECRET, PIAYN_TMP_ALIAS_BASES: aliasBase, PIAYN_TMP_PATH_MAX: String(aliasMax), PIAYN_BG_GATHER_MS: "0", PIAYN_BG_LOG_BYTES: "16384" }, seedProject: true, args: ["--code-mode", "off"] };
  srv = await startServer(srvOpts);
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
  const r = await c.post("/api/ssh/resolve", { dest: "devbox" });
  expect(r.status).toBe(200);
  const add = await c.post("/api/ssh/hosts", { dest: "devbox", expect: r.j.hash });
  expect(add.status).toBe(201);
  hostId = add.j.id;
  await poll("the host ready", async () => (await hostState()) === "ready", { ms: 30_000 });
}, 60_000);

describe("a remote project", () => {
  test("the picker browses the host; the project is added there (normalized, duplicate refused); its row", async () => {
    const b = await c.get(`/api/fs?host=${hostId}&path=${encodeURIComponent("~")}`);
    expect(b.status).toBe(200);
    expect([b.j.path, b.j.host, b.j.dirs.map((d: any) => d.name)]).toEqual([rhome, hostId, expect.arrayContaining(["proj"])]);
    const add = await c.post("/api/projects", { host: hostId, path: "~/proj" });
    expect(add.status).toBe(201);
    pid = add.j.id;
    expect([add.j.path, add.j.host, add.j.display, add.j.available]).toEqual([root, { id: hostId, name: "devbox" }, "devbox:~/proj", true]);
    expect((await c.post("/api/projects", { host: hostId, path: root })).j).toMatchObject({ code: "project_exists", params: { id: pid } });
    expect((await c.get(`/api/fs?host=${hostId}&path=${encodeURIComponent(rhome)}`)).j.dirs.find((d: any) => d.name === "proj").projectId).toBe(pid);
    const mk = await c.post("/api/fs/mkdir", { host: hostId, path: "~/made" });
    expect([mk.status, mk.j.path, existsSync(join(rhome, "made"))]).toEqual([201, join(rhome, "made"), true]);
    expect((await c.get("/api/projects")).j.projects.find((p: any) => p.id === "pnohost0001")).toMatchObject({ available: false, reason: "ssh_no_host" });
    // the local projects file holds no remote path (3.9b3)
    expect(readFileSync(join(home, "data", "projects.json"), "utf8")).not.toContain(root);
  }, 30_000);

  let sid = "";
  test("the stub model's tools run on the host: write, read, edit, bash (the host's login environment, no sandbox)", async () => {
    sid = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const [w] = await runTools(c, sid, `STUB_TOOL:write ${JSON.stringify({ path: "w.txt", content: "written\n" })}`);
    expect(w.status).toBe("done");
    expect(readFileSync(join(root, "w.txt"), "utf8")).toBe("written\n");
    const [r] = await runTools(c, sid, `STUB_TOOL:read ${JSON.stringify({ path: "a.txt" })}`);
    expect([r.status, r.output]).toEqual(["done", expect.stringContaining("remote file")]);
    const [e] = await runTools(c, sid, `STUB_TOOL:edit ${JSON.stringify({ path: "w.txt", edits: [{ oldText: "written", newText: "edited" }] })}`);
    expect(e.status).toBe("done");
    expect(readFileSync(join(root, "w.txt"), "utf8")).toBe("edited\n");
    // the bash tool: the project folder, the account's HOME (not a scratch one, as a local sandbox's was until
    // Stage 6.4), the captured PATH
    const [b] = await runTools(c, sid, "STUB_BASH:pwd; echo $HOME; echo $PATH; cat w.txt");
    // (the login shell's profile may add to the fake's PATH; macOS' path_helper puts /etc/paths first, Stage 10.6e)
    expect([b.status, b.output]).toEqual(["done", expect.stringMatching(new RegExp(`^${root}\\n${rhome}\\n${reText(fakeLoginPath(rhome))}(:[^\\n]*)?\\nedited\\n$`))]);
    // outside the project: the path tools are confined by the helper
    const [o] = await runTools(c, sid, `STUB_TOOL:read ${JSON.stringify({ path: join(rhome, "..", "..", "..", "..", "etc", "hostname") })}`);
    expect([o.status, o.output]).toEqual(["error", expect.stringContaining("outside the project")]);
    // no local entry (shell script) was ever made for the remote project (fail-safe, 3.9b3; Stage 6.4e: read on disk,
    // /api/debug/sandboxes is gone)
    expect(existsSync(join(home, "data", "run", "sh", pid))).toBe(false);
    // every remote command went over the master (no fallback connection)
    expect(f.calls().filter((x) => x.mode === "fallback")).toEqual([]);
  }, 60_000);

  test("(Stage 6.2g) the bash tool's window on the host: a known value the host's raw cut split shows no part", async () => {
    await maskingOn(srv);
    // (written here: a tool call holding a known value is refused) one long line, the value across the start of the
    // window's last 16 KiB + 1 byte (src/ssh/remote-run.ts windowCut) by 10 characters; before, its last characters
    // were the model's output's first ones (the counts: tests/bash-tool.test.ts)
    writeFileSync(join(root, "long.txt"), `${"x".repeat(30_000)}${SECRET}${"y".repeat(16 * 1024 + 1 + 10 - SECRET.length)}`);
    try {
      const [b] = await runTools(c, sid, "STUB_BASH:cat long.txt");
      expect([b.status, b.truncated]).toEqual(["done", true]);
      const all = (await c.get(`/api/sessions/${sid}/entry/${b.resultEntryId}`)).j.text as string;
      const parts = Array.from({ length: SECRET.length - 5 }, (_, i) => SECRET.slice(i, i + 6)).filter((p) => all.includes(p));
      expect([parts, all.includes("y".repeat(16_000))]).toEqual([[], true]);
    } finally { rmSync(join(root, "long.txt"), { force: true }); }
  }, 30_000);

  test("(Stage 6.2x) a long output on the host: the window, then pi-durable's notice with the host's skips counted; within it as it was", async () => {
    // (D346; a local project and the counts' rules: tests/bash-truncation.test.ts) the host's helper sends only the
    // window's tail and the rest as a skip (src/ssh/remote-run.ts windowCut; never a spill): the same notice and counts
    // as the whole output kept locally; before, no notice at all
    const seq = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => `${a + i}\n`).join("");
    const notice = (lines: number, bytes: number) => `<harness>\n[warn] Output truncated to its end: ${lines} lines, ${bytes} bytes dropped\n</harness>`;
    const run = async (command: string) => {
      const [b] = await runTools(c, sid, `STUB_BASH:${command}`);
      return (await c.get(`/api/sessions/${sid}/entry/${b.resultEntryId}`)).j.text as string;
    };
    expect(await run("seq 1 3000")).toBe(seq(2601, 3000) + notice(2600, Buffer.byteLength(seq(1, 2600))));
    expect(await run("seq 1 10")).toBe(seq(1, 10));
  }, 30_000);

  test("!cmd, the viewer, the Files tile, @ files, the Changes view and uploads on the host", async () => {
    const sh = await c.post(`/api/sessions/${sid}/shell`, { command: "echo bang-$((6*7)); pwd" });
    expect(sh.status).toBe(202);
    const done = await poll("the ! command", async () => { const st = (await c.get(`/api/sessions/${sid}/state`)).j; return (st.items ?? []).find((x: any) => x.type === "shell" && x.status !== "running"); }, { ms: 15_000 });
    expect([done.status, done.output]).toEqual(["done", `bang-42\n${root}\n`]);
    const v = await c.get(`/api/sessions/${sid}/view?path=a.txt`);
    expect([v.status, v.j.text]).toEqual([200, "remote file\n"]);
    // (Stage 5.0p) the viewer's download reads the host's file through its reader, the bytes as they are
    const dl = await fetch(`${srv.base}/api/sessions/${sid}/download?path=a.txt`);
    expect([dl.status, await dl.text()]).toEqual([200, "remote file\n"]);
    const tr = await c.get(`/api/sessions/${sid}/tree?path=`);
    expect([tr.status, tr.j.entries?.map((x: any) => x.name)]).toEqual([200, expect.arrayContaining(["a.txt", "sub", "w.txt"])]);
    const fl = await c.get(`/api/sessions/${sid}/files?q=a.t`);
    expect([fl.status, fl.j.files]).toEqual([200, expect.arrayContaining(["a.txt"])]);
    const ch = await c.get(`/api/sessions/${sid}/changes`);
    expect([ch.status, ch.j.git, ch.j.files.map((x: any) => [x.path, x.status, x.added])]).toEqual([200, true, [["w.txt", "??", 1]]]);
    const up = await c.post(`/api/sessions/${sid}/uploads`, { name: "note.txt", data: Buffer.from("uploaded").toString("base64") });
    expect(up.status).toBe(201);
    expect(readFileSync(join(root, ".piayn", "uploads", sid, "note.txt"), "utf8")).toBe("uploaded");
  }, 60_000);

  // Stage 4.7w (D233): the host's helper says permission_denied for what its account may not read, so the routes answer
  // the same 403 as for a local project (D230)
  test.skipIf(process.getuid?.() === 0)("what the host's account cannot read: /tree and /view 403 folder_no_access, /view, /raw and /html 403 file_no_access", async () => {
    const dir = join(root, "locked"), file = join(root, "locked.txt"), png = join(root, "locked.png"), page = join(root, "locked.html");
    mkdirSync(join(dir, "inner"), { recursive: true });
    writeFileSync(join(dir, "in.txt"), "below\n");
    writeFileSync(file, "hidden\n");
    writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    writeFileSync(page, "<p>page</p>");
    for (const p of [dir, file, png, page]) chmodSync(p, 0o000);
    const q = (verb: string, p: string) => c.get(`/api/sessions/${sid}/${verb}?path=${encodeURIComponent(p)}`);
    const NO_DIR = { error: "the server cannot read this folder", code: "folder_no_access" }, NO_FILE = { error: "the server cannot read this file", code: "file_no_access" };
    try {
      const got = await Promise.all([q("tree", "locked"), q("view", "locked"), q("view", "locked.txt"), q("raw", "locked.png"), q("html", "locked.html")]);
      expect(got.map((r) => [r.status, r.j])).toEqual([[403, NO_DIR], [403, NO_DIR], [403, NO_FILE], [403, NO_FILE], [403, NO_FILE]]);
      // (Stage 10.6m, SR6 S2; D524 on an SSH project) an entry below the folder the account cannot read: the host's
      // realpath fails there, its helper answers permission_denied, which the server takes as a denied realpath (403,
      // as a local project answers it), not as missing (404)
      const below = await Promise.all([q("tree", "locked/inner"), q("view", "locked/inner"), q("view", "locked/in.txt"), q("view", "locked/nope.txt")]);
      expect(below.map((r) => [r.status, r.j.code])).toEqual([[403, "folder_no_access"], [403, "folder_no_access"], [403, "folder_no_access"], [403, "folder_no_access"]]);
      expect([(await q("view", "nope.txt")).status, (await q("view", "nope.txt")).j.code]).toEqual([404, "no_such_file"]);
    } finally {
      for (const p of [dir, file, png, page]) chmodSync(p, 0o755);
    }
    expect([(await q("view", "locked.txt")).j.text, (await q("raw", "locked.png")).status]).toEqual(["hidden\n", 200]);
    for (const p of [dir, file, png, page]) rmSync(p, { recursive: true, force: true });
  }, 30_000);

  test("(Stage 12.3g, D627) a session's temporary folder on the host: TMPDIR (its short alias), /tmp refused, the prompt, the viewer, the cleanup sheet, the finishing", async () => {
    const s = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect(tmpOf(s).length).toBeGreaterThan(aliasMax);
    const want = `${aliasOf(s)}|${aliasOf(s)}|${aliasOf(s)}`;
    const [b] = await runTools(c, s, 'STUB_BASH:printf "%s|%s|%s" "$TMPDIR" "$TMP" "$TEMP"');
    expect([b.status, b.output, readlinkSync(aliasOf(s)), statSync(tmpOf(s)).mode & 0o777]).toEqual(["done", want, tmpOf(s), 0o700]);
    expect(readFileSync(join(root, ".git", "info", "exclude"), "utf8").split("\n")).toContain("/.piayn/");
    const bang = await c.post(`/api/sessions/${s}/shell`, { command: 'printf "%s|%s|%s" "$TMPDIR" "$TMP" "$TEMP"' });
    expect(bang.status).toBe(202);
    const done = await poll("the ! command", async () => ((await c.get(`/api/sessions/${s}/state`)).j.items ?? []).find((x: any) => x.type === "shell" && x.at === bang.j.run.at && x.status !== "running"), { ms: 15_000 });
    expect(done.output).toBe(want);
    // write and edit under the host's /tmp: refused; through the alias: written in the project
    const outside = `/tmp/piayn-st-${randomBytes(8).toString("hex")}/a.txt`;
    const [o] = await runTools(c, s, `STUB_TOOL:write ${JSON.stringify({ path: outside, content: "x" })}`);
    expect([o.status, o.output]).toEqual(["error", expect.stringContaining(`Tool call blocked: Write temporary files under $TMPDIR (${tmpOf(s)}), not /tmp.`)]);
    expect(existsSync(outside)).toBe(false);
    const [v] = await runTools(c, s, `STUB_TOOL:write ${JSON.stringify({ path: join(aliasOf(s), "via.txt"), content: "on the host\n" })}`);
    expect([v.status, readFileSync(join(tmpOf(s), "via.txt"), "utf8")]).toEqual(["done", "on the host\n"]);
    expect((await c.post(`/api/sessions/${s}/messages`, { text: "STUB_SECTION:session_tmp" })).status).toBe(202);
    expect((await waitReply(c, s, "session_tmp=", 30_000)).text).toBe(`session_tmp=${tmpPromptLine(tmpOf(s), true)}`);
    // a link to the file (the folder's path or the alias's): the viewer opens it on the host
    for (const p of [join(tmpOf(s), "via.txt"), join(aliasOf(s), "via.txt")]) {
      const r = await c.get(`/api/sessions/${s}/view?path=${encodeURIComponent(p)}`);
      expect([r.status, r.j.kind, r.j.text]).toEqual([200, "text", "on the host\n"]);
    }
    // the cleanup sheet: listed with the local ones; a gone session's removed on the host
    mkdirSync(tmpOf("987650"), { recursive: true });
    writeFileSync(join(tmpOf("987650"), "left.bin"), "abcd");
    const g = await c.get("/api/cleanup/tmp");
    const rowOf = (id: string) => g.j.folders.find((x: any) => x.id === id && x.projectId === pid);
    expect([rowOf(s), rowOf("987650"), g.j.hosts.filter((h: any) => h.projectId === pid)]).toEqual([expect.objectContaining({ state: "live", files: 1 }), expect.objectContaining({ state: "deleted", bytes: 4, files: 1 }), []]);
    const rm = await c.post("/api/cleanup/tmp", { folders: [{ projectId: pid, id: "987650" }, { projectId: pid, id: s }] });
    expect([rm.status, rm.j, existsSync(tmpOf("987650"))]).toEqual([200, { done: [{ projectId: pid, id: "987650" }], stayed: [{ projectId: pid, id: s, why: "live" }] }, false]);
    // deleted for good: the folder and its alias go on the host
    expect((await c.post(`/api/sessions/${s}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${s}/purge`, {})).status).toBe(200);
    await poll("its folder and alias gone on the host", () => !existsSync(tmpOf(s)) && !lexists(aliasOf(s)), { ms: 15_000 });
  }, 60_000);

  test("a worktree session: made on the host by its git and the helper's copy, its tools work there", async () => {
    writeFileSync(join(root, "new.txt"), "untracked\n");
    const before = f.calls().length;
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(r.status).toBe(201);
    const wsid = String(r.j.id);
    // (Stage 6.8a, D364) the log line counts the calls to the host: a command is a new channel and helper process there
    // (the fake's log), a file call a message to the resident file helper (tests/worktree-calls.test.ts names them)
    await waitLog(srv, new RegExp(`session ${wsid} created in a worktree on branch piayn/${wsid} \\(checks \\d+ ms, worktree add \\d+ ms, carry \\d+ ms; 2 calls: 0 commands, 2 file calls\\)`));
    // (Stage 6.8b: 12 before, the check made twice; 6.8c: 8, its three rev-parse; 6.8d: 1, the worktree's steps in one
    // file call to the host's helper; 6.8e: 0, the check's rev-parse in one too)
    expect(f.calls().slice(before).filter((x) => x.command?.endsWith(" run'")).length).toBe(0);
    const wt = join(root, ".piayn", "worktrees", wsid);
    expect([existsSync(join(wt, "a.txt")), readFileSync(join(wt, "new.txt"), "utf8")]).toEqual([true, "untracked\n"]);
    expect(readFileSync(join(root, ".git", "info", "exclude"), "utf8")).toContain("/.piayn/");
    const [b] = await runTools(c, wsid, "STUB_BASH:pwd; git branch --show-current");
    expect([b.status, b.output]).toEqual(["done", `${wt}\npiayn/${wsid}\n`]);
    expect((await c.post(`/api/sessions/${wsid}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${wsid}/purge`, {})).status).toBe(200); // (Stage 9.5g1: the folder goes once deleted for good)
    await poll("the worktree removed", () => !existsSync(wt), { ms: 15_000 });
  }, 60_000);

  test("(Stage 12.0e, D613) a workflow on the host: each node's scratch folder made there, a read-only node writes in its own; its result file", async () => {
    const wsid = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const sub = (w: unknown) => `STUB_TOOL:subagent ${JSON.stringify({ action: "workflow", workflow: w })}`;
    await runTools(c, wsid, sub({ op: "guide" }));
    const note = `STUB_TOOL:write ${JSON.stringify({ path: ".piayn/workflows/wf1/look.scratch/m.txt", content: "on the host" })}`;
    const [t] = await runTools(c, wsid, sub({ op: "start", nodes: [{ id: "look", brief: note, toolset: "read-only" }, { id: "idle", brief: "nothing", toolset: "read-only" }] }));
    expect(t.output).toStartWith("Started workflow wf1");
    await reportAnswered(wsid, "[workflow wf1 completed: 2/2");
    const wf = join(root, ".piayn", "workflows", "wf1");
    expect([readFileSync(join(wf, "look.scratch", "m.txt"), "utf8"), existsSync(join(wf, "idle.scratch")), existsSync(join(wf, "look.md"))]).toEqual(["on the host", true, true]);
  }, 60_000);

  test("(Stage 12.0g, D615) a worktree node on the host: its own worktree there, its write in it, its result file in the session folder", async () => {
    const wsid = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const sub = (w: unknown) => `STUB_TOOL:subagent ${JSON.stringify({ action: "workflow", workflow: w })}`;
    await runTools(c, wsid, sub({ op: "guide" }));
    const put = `STUB_TOOL:write ${JSON.stringify({ path: "wtnode.txt", content: "in its worktree" })}`;
    const [t] = await runTools(c, wsid, sub({ op: "start", nodes: [{ id: "put", brief: put, writes: ["wtnode.txt"], worktree: true }] }));
    expect(t.output).toStartWith("Started workflow wf1");
    const node = await poll("the node completed", async () => ((await c.get(`/api/sessions/${wsid}/state`)).j.workflows?.[0]?.nodes ?? []).find((n: any) => n.id === "put" && n.state === "completed"), { ms: 30_000 });
    expect(node.branch).toBe(`piayn/${node.sessionId}`);
    expect(readFileSync(join(root, ".piayn", "worktrees", node.sessionId, "wtnode.txt"), "utf8")).toBe("in its worktree");
    expect([existsSync(join(root, "wtnode.txt")), existsSync(join(root, ".piayn", "workflows", "wf1", "put.md"))]).toEqual([false, true]);
    await reportAnswered(wsid, "[workflow wf1 completed: 1/1");
  }, 60_000);

  test("the prompt: the host's AGENTS.md and skills (read through the helper), the ssh_host section, the same system prompt for two sessions", async () => {
    writeFileSync(join(root, "AGENTS.md"), `agents-v1-${TAG}\n`);
    mkdirSync(join(root, ".pi", "skills", "s1"), { recursive: true });
    writeFileSync(join(root, ".pi", "skills", "s1", "SKILL.md"), `---\nname: s1\ndescription: skill-${TAG}\n---\nbody-${TAG}\n`);
    mkdirSync(join(root, ".pi", "prompts"), { recursive: true });
    writeFileSync(join(root, ".pi", "prompts", "greet.md"), "Say hello to $1\n");
    // the archify switch on: its built-in skill is offered to a remote project too (Stage 3.9m, D175: it runs on this
    // server), a command only (not in the skills section)
    expect((await c.post("/api/extensions", { id: "archify", on: true })).status).toBe(200);
    const ask = async (s: string, text: string, want: string) => { expect((await c.post(`/api/sessions/${s}/messages`, { text })).status).toBe(202); return (await waitReply(c, s, want)).text; };
    const a = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const b = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect(await ask(a, "STUB_CONTEXT", "context=")).toContain(`<file path="${join(root, "AGENTS.md")}">\nagents-v1-${TAG}\n</file>`);
    const skills = await ask(a, "STUB_SKILLS", "skills=");
    expect(skills).toContain(`<description>skill-${TAG}</description>`);
    expect(skills).toContain(`<location>${join(root, ".pi", "skills", "s1", "SKILL.md")}</location>`);
    expect(skills).not.toContain("archify");
    expect(await ask(a, "STUB_SECTION:ssh_host", "ssh_host=")).toBe(`ssh_host=Remote project: this session's tools run on the SSH host "devbox" (${MAC ? "macOS" : "Linux"} ${process.arch === "x64" ? "x86_64" : spawnSync("uname", ["-m"], { encoding: "utf8" }).stdout.trim()}) as its user account. Paths, programs and the network are that host's; nothing on the piayn server is reachable. The account's files outside the project folder are reachable from bash: work inside the project folder unless the user asks otherwise.${MAC ? ` ${MAC_KEYCHAIN_LINE}` : ""}`);
    // (Stage 4.9o, D259) the remote preamble has the check-before-done line too, after its own two lines
    expect(await ask(a, "STUB_SECTION:preamble", "preamble=")).toContain("Never rerun a command that was interrupted unless asked.\nBefore you say work is done, check it: run its tests, build, or app, and read the result. Say plainly what you did not check; never claim a check you did not run.");
    // a local project's session: no ssh_host section, its own system prompt
    const local = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    expect(await ask(local, "STUB_SECTION:ssh_host", "ssh_host=")).toBe("ssh_host=(none)");
    expect(await ask(local, "STUB_SYSTEM", "system=")).not.toBe(await ask(a, "STUB_SYSTEM", "system="));
    // the same system prompt for both sessions of the project (D158: one prompt-cache prefix)
    expect(await ask(a, "STUB_SYSTEM", "system=")).toBe(await ask(b, "STUB_SYSTEM", "system="));
    // the slash commands: the host's template and skill, then the built-in one
    const cmds = (await c.get(`/api/sessions/${a}/commands`)).j.commands.map((x: any) => x.name);
    expect(cmds).toEqual(expect.arrayContaining(["greet", "skill:s1", "skill:archify"]));
    expect(cmds.indexOf("skill:s1")).toBeLessThan(cmds.indexOf("skill:archify"));
    expect((await c.get(`/api/projects/${pid}/commands`)).j.commands.map((x: any) => x.name)).toEqual(expect.arrayContaining(["greet", "skill:s1", "skill:archify"]));
    expect(await ask(a, "/skill:s1 go", "stub reply")).toContain(`body-${TAG}`);
    expect((await c.post("/api/extensions", { id: "archify", on: false })).status).toBe(200);
    // (Stage 12.5i, D647) its .piayn/SYSTEM.md edited from the web: the host's helper writes it (made 644 with its
    // folder), the next turn's preamble is it; a stale version 409; blank removes it
    const F = `/api/system-files/file?kind=system&project=${pid}`, pf = join(root, ".piayn", "SYSTEM.md");
    const putF = (body: unknown) => c.call(F, { method: "PUT", headers: { origin: srv.base, "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await c.get(F)).j).toEqual({ kind: "system", scope: "project", path: pf, exists: false, text: "", version: "" });
    const saved = await putF({ text: `Host system ${TAG}.`, version: "" });
    expect([saved.status, saved.j.text, readFileSync(pf, "utf8"), statSync(pf).mode & 0o777 & ~0o022]).toEqual([200, `Host system ${TAG}.`, `Host system ${TAG}.`, 0o644]);
    expect(await ask(a, "STUB_SECTION:preamble", "preamble=")).toBe(`preamble=Host system ${TAG}.`);
    expect([(await putF({ text: "stale", version: "" })).j.code, readFileSync(pf, "utf8")]).toEqual(["system_file_changed", `Host system ${TAG}.`]);
    expect([(await putF({ text: "", version: saved.j.version })).j.exists, existsSync(pf)]).toEqual([false, false]);
  }, 60_000);

  test("push answers remote_unsupported; Archify runs on this server: its package read here, the artifact in the session's folder there, nothing on the host", async () => {
    expect((await c.post("/api/extensions", { id: "push", on: true })).status).toBe(200);
    const p = await c.post(`/api/sessions/${sid}/push`, { action: "preview" });
    expect([p.status, p.j.code, p.j.params]).toEqual([409, "remote_unsupported", { feature: "push" }]);
    expect((await c.post("/api/extensions", { id: "push", on: false })).status).toBe(200);
    expect((await c.post("/api/extensions", { id: "archify", on: true })).status).toBe(200);
    const example = readFileSync(join(import.meta.dir, "..", "vendor", "archify", "examples", "agent-tool-call.workflow.json"), "utf8");
    const [a] = await runTools(c, sid, `/skill:archify STUB_TOOL:archify ${JSON.stringify({ type: "workflow", name: "flow-1", candidate: example })}`, 120_000);
    const artifact = join(home, "data", "archify", sid, "flow-1", "flow-1.html");
    expect([a.archify?.gates, a.archify?.artifact]).toEqual([{ validate: "pass", deliver: "pass", check: "pass", "browser-check": "skipped" }, artifact]); // (delivered)
    expect(existsSync(join(root, ".piayn", "archify"))).toBe(false);
    // the viewer reads it on this server (the card's Preview), whatever the project
    const v = await c.get(`/api/sessions/${sid}/view?path=${encodeURIComponent(artifact)}`);
    expect([v.status, v.j.preview]).toEqual([200, true]);
    // the skill's own files: read at the mount from this machine's copy; the host's files as before
    const [r] = await runTools(c, sid, `STUB_TOOL:read ${JSON.stringify({ path: "/run/piayn/archify/SKILL.md" })}`);
    expect([r.status, String(r.output).includes("schemas/class.schema.json")]).toEqual(["done", true]);
    // repoRoot: the repository is on the host, out of this machine's finalize's reach
    const [x] = await runTools(c, sid, `STUB_TOOL:archify ${JSON.stringify({ type: "workflow", name: "flow-2", candidate: example, repoRoot: root })}`);
    expect([x.status, String(x.output).slice(0, 58)]).toEqual(["error", "Not run: repoRoot is not available for a project on an SSH"]);
    expect((await c.post("/api/extensions", { id: "archify", on: false })).status).toBe(200);
  }, 150_000);

  test("a language server on the host (Stage 3.9q): the shipped servers installed there once, run by its helper runtime, no sandbox; Settings > LSP shows it", async () => {
    writeFileSync(join(root, "r.ts"), "export function hello() {}\nhello(); // ERROR\n");
    const s1 = (await runTools(c, sid, `STUB_TOOL:lsp ${JSON.stringify({ action: "symbols", path: "r.ts" })}`))[0];
    expect([s1.status, s1.output]).toEqual(["done", "function hello  (line 1)"]);
    const d = (await runTools(c, sid, `STUB_TOOL:lsp ${JSON.stringify({ action: "diagnostics", path: "r.ts" })}`))[0];
    expect(d.output).toBe("r.ts:2:13 error: fake error: hello(); // ERROR [fake E1]");
    const st = JSON.parse(readFileSync(join(root, ".fake-lsp-state.json"), "utf8"));
    expect([st.argv[0], st.env.HOME, st.cwd, st.env.LANG]).toEqual([expect.stringMatching(new RegExp(`^${rhome}/\\.cache/piayn/lsp/[0-9a-f]{12}/typescript-language-server/lib/cli\\.mjs$`)), rhome, root, utf8Locale()]);
    const dir = st.argv[0].split("/typescript-language-server/")[0];
    expect(existsSync(join(dir, ".ok"))).toBe(true);
    const e = (await runTools(c, sid, `STUB_TOOL:edit ${JSON.stringify({ path: "r.ts", edits: [{ oldText: "export function", newText: "// ERROR too\nexport function" }] })}`))[0];
    expect(e.output).toContain("typescript-language-server: 1 new error after this change:");
    const srvs = (await c.get("/api/lsp")).j.servers.filter((x: any) => x.projectId === pid);
    expect(srvs).toEqual([expect.objectContaining({ serverId: "typescript", state: "running", host: hostId, folders: [root] })]);
    // (the host's ps is asked at most every 5 s: polled, Stage 5.4e, not one look after a fixed 5.1 s)
    expect(srvs[0].memoryMB ?? await poll("the host's memory of the server", async () => (await c.get("/api/lsp")).j.servers.find((x: any) => x.projectId === pid)?.memoryMB, { ms: 15_000 })).toBeGreaterThan(0);
    // rust-analyzer (Stage 3.9s): downloaded here for the host's OS and CPU, uploaded once, run from the host's cache
    writeFileSync(join(root, "m.rs"), "fn main() {}\n");
    const rs = (await runTools(c, sid, `STUB_TOOL:lsp ${JSON.stringify({ action: "symbols", path: "m.rs" })}`))[0];
    expect([rs.status, rs.output]).toEqual(["done", "function main  (line 1)"]);
    const rst = JSON.parse(readFileSync(join(root, ".fake-lsp-state.json"), "utf8"));
    expect(rst.argv[0]).toMatch(new RegExp(`^${rhome}/\\.cache/piayn/lsp/bin/rust-analyzer-test-1/${MAC ? "darwin" : "linux"}-(x64|arm64)/rust-analyzer$`));
    expect(existsSync(join(rst.argv[0], "..", ".ok"))).toBe(true);
    expect(rust.hits()).toBe(1);
    rmSync(join(root, "m.rs")); rmSync(join(root, "r.ts")); rmSync(join(root, ".fake-lsp-state.json"));
  }, 60_000);

  test("the host down: tool calls fail with the host's code, the row follows the host's state; back up: it works again", async () => {
    // a second remote project whose files were never read: while the host is down its prompt has no project_context
    mkdirSync(join(rhome, "projb"), { recursive: true });
    writeFileSync(join(rhome, "projb", "AGENTS.md"), `projb-${TAG}\n`);
    const pb = (await c.post("/api/projects", { host: hostId, path: "~/projb" })).j.id;
    const sb2 = String((await c.post("/api/sessions", { projectId: pb })).j.id);
    // (Stage 12.3g, D627) a session with a temporary folder on the host, deleted for good while the host is down: its
    // folder goes when the host is ready again
    const st = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await runTools(c, st, "STUB_BASH:true"))[0].status).toBe("done");
    expect(existsSync(tmpOf(st))).toBe(true);
    // (Stage 10.3x) a run that ends while the host is down (held open from before: its prompt read on the host): its
    // session's changed lines (known: the Changes view above) are counted again only over a connected host. The recount
    // (Stage 10.0e) started the host's master itself, which failed unreachable with its backoff, and the project's next
    // new session was refused 409 ssh_unreachable — under load the previous test's run ended just after the disconnect
    // (s3 below: its messages 404; the next test's project refused too)
    const g = gate(tmp, "run-end-down");
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: g.hold })).status).toBe(202);
    await poll("the held answer", async () => { const st = (await c.get(`/api/sessions/${sid}/state`)).j; return st.busy && (st.items ?? []).some((x: any) => x.type === "assistant" && x.live); }, { ms: 30_000 });
    f.fail("unreachable");
    expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
    g.open(); // (its end not waited for by /state: the branch label's read would start the host's master itself)
    await poll("the run end's recount", async () => (await hostState()) === "failed" || srv.log().includes(`session ${sid}: its changed lines not counted again`), { ms: 15_000 });
    expect(await hostState()).toBe("idle");
    // the review I1 regression: the folder at the remote path (here the same folder: the fake's host is this machine)
    // changes while the host is down; the remote sessions' prompt keeps the last text read on the host, never this
    // machine's file
    writeFileSync(join(root, "AGENTS.md"), `agents-v2-${TAG}\n`);
    const s3 = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await c.post(`/api/sessions/${s3}/messages`, { text: "STUB_CONTEXT" })).status).toBe(202);
    const ctx3 = (await waitReply(c, s3, "context=", 30_000)).text;
    expect([ctx3.includes(`agents-v1-${TAG}`), ctx3.includes(`agents-v2-${TAG}`)]).toEqual([true, false]);
    expect((await c.post(`/api/sessions/${sb2}/messages`, { text: "STUB_CONTEXT" })).status).toBe(202);
    expect((await waitReply(c, sb2, "context=", 30_000)).text).toBe("context=(none)");
    const [b] = await runTools(c, sid, "STUB_BASH:echo never", 30_000);
    expect([b.status, b.output]).toEqual(["error", expect.stringContaining("ssh_unreachable")]);
    const [r] = await runTools(c, sid, `STUB_TOOL:read ${JSON.stringify({ path: "a.txt" })}`, 30_000);
    expect([r.status, r.output]).toEqual(["error", expect.stringMatching(/ssh_unreachable/)]);
    expect(await row()).toMatchObject({ available: false, reason: "ssh_unreachable" });
    // (Stage 12.5i, D647) its SYSTEM.md to edit: the host's code, nothing read here
    const sysf = await c.get(`/api/system-files/file?kind=system&project=${pid}`);
    expect([sysf.status >= 400, sysf.j.code]).toEqual([true, "ssh_unreachable"]);
    // (Stage 12.3g) the cleanup sheet: the host's projects a line each (not waited for); a delete for good: its folder
    // on the host waits
    const ct = await c.get("/api/cleanup/tmp");
    expect([ct.status, ct.j.hosts.filter((h: any) => h.projectId === pid || h.projectId === pb), ct.j.folders.some((x: any) => x.projectId === pid)]).toEqual([200, [{ projectId: pid, why: "offline" }, { projectId: pb, why: "offline" }].sort((a, b) => a.projectId.localeCompare(b.projectId)), false]);
    expect((await c.post("/api/cleanup/tmp", { folders: [{ projectId: pid, id: "876540" }] })).j.stayed).toEqual([{ projectId: pid, id: "876540", why: "offline" }]);
    expect((await c.post(`/api/sessions/${st}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${st}/purge`, {})).status).toBe(200);
    expect(existsSync(tmpOf(st))).toBe(true);
    // a route on the project: its clean refusal
    const v = await c.get(`/api/sessions/${sid}/view?path=a.txt`);
    expect([v.status, v.j.code, v.j.params]).toEqual([409, "project_unavailable", { reason: "ssh_unreachable" }]);
    f.fail("");
    expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).j.status.state).toBe("ready");
    expect(await row()).toMatchObject({ available: true });
    // (Stage 12.3g) ready again: the deleted session's folder goes; by now the host's sweep (a project's first ready
    // after it was added: here or before) took beforeAll's old orphan, not the new folder (its dangling aliases: the
    // same base as this server's own here, pruned by its start — tests/session-tmp.test.ts)
    await poll("the deleted session's folder and the orphan gone on the host", () => !existsSync(tmpOf(st)) && !existsSync(tmpOf("876540")), { ms: 15_000 });
    expect(existsSync(tmpOf("765430"))).toBe(true);
    await waitLog(srv, `temporary folders of sessions that are gone, on host ${hostId}: 1 removed`);
    const [ok] = await runTools(c, sid, "STUB_BASH:echo again");
    expect([ok.status, ok.output]).toEqual(["done", "again\n"]);
  }, 90_000);

  test("the folder gone: the row project_missing; made again at the same path: the first !cmd works, no reconnection", async () => {
    // (Stage 3.9n: the mark the helper's answer left was cleared only by a file call that worked or the host's next
    // connection, and every route refused before any call: a recreated folder stayed refused until a restart;
    // Stage 3.9o: the request itself looks again first, so the first one after the folder came back works)
    const pc = join(rhome, "projc");
    mkdirSync(pc, { recursive: true });
    const pcid = (await c.post("/api/projects", { host: hostId, path: "~/projc" })).j.id;
    const sc = String((await c.post("/api/sessions", { projectId: pcid })).j.id);
    const rowc = async () => (await c.get("/api/projects")).j.projects.find((p: any) => p.id === pcid);
    const bang = async (command: string) => {
      const r = await c.post(`/api/sessions/${sc}/shell`, { command });
      if (r.status !== 202) return r;
      const at = r.j.run.at;
      return { status: 202, done: await poll("the ! command", async () => ((await c.get(`/api/sessions/${sc}/state`)).j.items ?? []).find((x: any) => x.type === "shell" && x.at === at && x.status !== "running"), { ms: 15_000 }) };
    };
    rmSync(pc, { recursive: true });
    const tRm = Date.now();
    const gone = await bang("echo never");
    expect([gone.status, (gone as any).done?.status]).toEqual([202, "failed"]);
    expect(await rowc()).toMatchObject({ available: false, reason: "project_missing" });
    // still gone: the row stays unavailable (a look on the host answers project_missing again). (Stage 10.8a) The looks
    // start no helper of the project: its host's own one answers them (at most one started, by the first look); before,
    // every look started a new one there, which refused at once (0.5-1.7 s a look under load, Stage 10.7 SW2)
    // (Stage 10.8l, SR9 S3) the host's own helper and a project's have the same command: told apart by their channels'
    // lives — a project helper started where the folder is gone refuses its root and ends, the host's own stays
    const t0 = Date.now();
    for (let k = 0; k < 2; k++) {
      await Bun.sleep(320); // (past MISSING_FRESHEN_MS: the list's freshen looks again)
      expect(await rowc()).toMatchObject({ available: false, reason: "project_missing" });
    }
    await poll("at most one helper started for the looks", () => fsChans(t0, [pc]).length <= 1, { ms: 5000 });
    const hostPids = await liveFs(tRm, [pc]);
    expect((await c.post(`/api/sessions/${sc}/shell`, { command: "echo never" })).j).toMatchObject({ code: "project_unavailable", params: { reason: "project_missing" } });
    mkdirSync(pc);
    expect(await hostState()).toBe("ready");
    await Bun.sleep(350); // (past MISSING_FRESHEN_MS since the refused request's look)
    const back = await bang("echo back-$((6*7))");
    expect([back.status, (back as any).done?.status, (back as any).done?.output]).toEqual([202, "done", "back-42\n"]);
    expect(await rowc()).toMatchObject({ available: true });
    // (SR9 S3) no project of the host marked: its own helper stopped (its channel closed; the master may idle out)
    await poll("the host's own helper stopped", () => hostPids.every((x) => !alive(x)), { ms: 5000 });
    // gone again, then back: the list itself (its first read) shows the row available
    rmSync(pc, { recursive: true });
    expect((await bang("echo never") as any).done?.status).toBe("failed");
    expect(await rowc()).toMatchObject({ available: false, reason: "project_missing" });
    mkdirSync(pc);
    await Bun.sleep(350); // (past MISSING_FRESHEN_MS since the last look)
    expect(await rowc()).toMatchObject({ available: true });
    // a new session there: no refusal
    expect((await c.post("/api/sessions", { projectId: pcid })).status).toBe(201);
    // a link swapped in for the folder: project_replaced, and a look again never clears it
    rmSync(pc, { recursive: true });
    mkdirSync(join(rhome, "projc-other"));
    symlinkSync(join(rhome, "projc-other"), pc);
    expect((await bang("echo never") as any).done?.status).toBe("failed");
    await Bun.sleep(350);
    expect(await rowc()).toMatchObject({ available: false, reason: "project_replaced" });
    expect((await c.post(`/api/sessions/${sc}/shell`, { command: "echo never" })).j).toMatchObject({ code: "project_unavailable", params: { reason: "project_replaced" } });
  }, 60_000);

  test("(Stage 10.8l) two marked projects: one helper of the host answers both looks; back through a session's own tools: it stops", async () => {
    // (SR9 S1, S3) a mark cleared by a project call that worked (note), not by a look, stops the host's own helper too.
    // No project of the host marked first (the test above left projc a link: project_replaced)
    rmSync(join(rhome, "projc")); mkdirSync(join(rhome, "projc"));
    await poll("no row marked", async () => (await c.get("/api/projects")).j.projects.every((p: any) => !/^project_/.test(p.reason ?? "")), { ms: 10_000 });
    const pd = join(rhome, "projd"), pe = join(rhome, "proje");
    mkdirSync(pd); mkdirSync(pe);
    const pdid = (await c.post("/api/projects", { host: hostId, path: "~/projd" })).j.id;
    const peid = (await c.post("/api/projects", { host: hostId, path: "~/proje" })).j.id;
    const sd = String((await c.post("/api/sessions", { projectId: pdid })).j.id);
    const sd2 = String((await c.post("/api/sessions", { projectId: pdid })).j.id);
    const se = String((await c.post("/api/sessions", { projectId: peid })).j.id);
    const rows = async () => { const l = (await c.get("/api/projects")).j.projects; return [pdid, peid].map((id) => l.find((p: any) => p.id === id)?.reason ?? "ok"); };
    const failed = async (s: string) => {
      const r = await c.post(`/api/sessions/${s}/shell`, { command: "echo never" });
      expect(r.status).toBe(202);
      return poll("the ! command", async () => ((await c.get(`/api/sessions/${s}/state`)).j.items ?? []).find((x: any) => x.type === "shell" && x.at === r.j.run.at && x.status !== "running")?.status, { ms: 15_000 });
    };
    // a run of projd: its bash waits (the folders are removed meanwhile), makes its folder again, then it writes there
    // (one tool at a time)
    const g = gate(tmp, "projd-back"), started = join(tmp, "projd-bash-started");
    const calls = [["bash", { command: `touch '${started}' && ${g.cmd} && mkdir '${pd}'` }], ["write", { path: "w.txt", content: "back\n" }]];
    expect((await c.post(`/api/sessions/${sd}/messages`, { text: `STUB_CALLS:${JSON.stringify(calls)}` })).status).toBe(202);
    await poll("the run's bash", () => existsSync(started), { ms: 15_000 });
    rmSync(pd, { recursive: true }); rmSync(pe, { recursive: true });
    const tRm = Date.now();
    expect([await failed(sd2), await failed(se)]).toEqual(["failed", "failed"]);
    expect(await rows()).toEqual(["project_missing", "project_missing"]);
    // (Stage 13.1s) another project's calls meanwhile, more at once than its idle helpers: it starts one more
    expect((await Promise.all(Array.from({ length: 6 }, () => c.get(`/api/sessions/${sid}/view?path=a.txt`)))).map((r) => r.status)).toEqual(Array(6).fill(200));
    const t0 = Date.now();
    for (let k = 0; k < 2; k++) {
      await Bun.sleep(320); // (past MISSING_FRESHEN_MS: the list's freshen looks at both again)
      expect(await rows()).toEqual(["project_missing", "project_missing"]);
    }
    // four looks: at most one helper started for them, and one runs (the host's own: the projects' refused and ended)
    await poll("at most one helper started for the looks", () => fsChans(t0, [pd, pe]).length <= 1, { ms: 5000 });
    const hostPids = await liveFs(tRm, [pd, pe]);
    // proje back by a look: projd is still marked, the helper stays
    mkdirSync(pe);
    await Bun.sleep(320);
    expect(await rows()).toEqual(["project_missing", "ok"]);
    expect(hostPids.every(alive)).toBe(true);
    // projd back by the run's own tools (no request looks): its write clears the mark, and the helper stops
    g.open();
    await poll("the run's write", () => existsSync(join(pd, "w.txt")), { ms: 15_000 });
    await poll("the host's own helper stopped", () => hostPids.every((x) => !alive(x)), { ms: 5000 });
    expect(await rows()).toEqual(["ok", "ok"]);
  }, 60_000);

  test("(Stage 12.3m, D629) background tasks on the host: output (masked) and TMPDIR, the list, a person's stop ends its whole group, the limit, a dropped connection, a deleted session, a server stop and a restart", async () => {
    await maskingOn(srv);
    const M = BG_MARK;
    const s1 = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const bg = async (s: string, args: Record<string, unknown>) => String((await runTools(c, s, `STUB_TOOL:background ${JSON.stringify(args)}`, 30_000))[0].output ?? "");
    const idOf = (text: string) => /\b(bg[a-z0-9]+)\b/.exec(text)?.[1] ?? "";
    const task = async (s: string, t: string) => (await c.get(`/api/sessions/${s}/background`)).j.tasks.find((x: any) => x.id === t);
    const output = async (s: string, t: string) => (await c.get(`/api/sessions/${s}/background/${t}`)).j.text as string;
    const groupLive = (g: number) => procs().filter((x) => x[1] === g).length;
    // its own output and its TMPDIR (the session's on the host, as its bash gets), a known value masked; it ends by itself
    const [tb] = await runTools(c, s1, 'STUB_BASH:printf "%s" "$TMPDIR"');
    const t1 = idOf(await bg(s1, { action: "start", command: `printf 'tmp=%s\\n' "$TMPDIR"; echo "${SECRET}"; pwd; exit 4`, notify: false }));
    expect(t1).not.toBe("");
    await poll("the first task's end", async () => (await task(s1, t1))?.status === "exited", { ms: 15_000 });
    expect(await task(s1, t1)).toMatchObject({ status: "exited", code: 4, tail: ["[REDACTED]", root] }); // (Stage 12.4a, D631: the list's last lines, masked)
    expect(await output(s1, t1)).toBe(`tmp=${tb.output}\n[REDACTED]\n${root}\n`);
    expect(tb.output).toBe(aliasOf(s1));
    // a long one: its group (bash and the sleep it started) on the host; a person's stop ends all of it
    const t2 = idOf(await bg(s1, { action: "start", command: `echo up-${M}; sleep 300 & sleep 300; : ${M}`, notify: false }));
    await poll("its output", async () => (await output(s1, t2)) === `up-${M}\n`, { ms: 15_000 });
    const group = procsWith(M)[0]![1];
    expect(groupLive(group)).toBeGreaterThanOrEqual(3);
    expect(await bg(s1, { action: "list" })).toContain(t2);
    expect((await c.get("/api/background")).j.running.map((x: any) => x.id)).toContain(t2);
    expect((await c.post(`/api/sessions/${s1}/background/stop`, { id: t2 })).j.task).toMatchObject({ id: t2, status: "stopped" });
    await poll("its group gone on the host", () => groupLive(group) === 0, { ms: 10_000 });
    await poll("its keeper gone", () => keepers().length === 0, { ms: 10_000 });
    // the session's limit, as a local one's
    expect((await c.post("/api/background", { limit: 1 })).status).toBe(200);
    const away = join(tmp, `bg-away-${M}`);
    const t3 = idOf(await bg(s1, { action: "start", command: `for i in $(seq 1 30); do echo n$i; sleep 0.1; done; while [ ! -e '${away}' ]; do sleep 0.05; done; head -c 40000 /dev/zero | tr '\\0' z; echo; echo end-${M}; sleep 300; : ${M}`, notify: false }));
    expect(await bg(s1, { action: "start", command: "echo never", notify: false })).toContain("1 background tasks at once");
    expect((await c.post("/api/background", { limit: 10 })).status).toBe(200);
    // the connection drops and stays down a while: the task goes on there; back: what it printed meanwhile, in order
    await poll("its first lines", async () => (await output(s1, t3)).startsWith("n1\n"), { ms: 15_000 });
    f.fail("unreachable");
    expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
    await Bun.sleep(3500);
    expect([procsWith(M).length > 0, (await task(s1, t3)).status]).toEqual([true, "running"]);
    f.fail("");
    expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).j.status.state).toBe("ready");
    const all = Array.from({ length: 30 }, (_, i) => `n${i + 1}\n`).join("");
    await poll("the lines printed while it was away", async () => (await output(s1, t3)) === all, { ms: 15_000 });
    // more than the host's log keeps (twice its half, 16 KiB here as this server's) while away: its end, the rest skipped
    f.fail("unreachable");
    expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
    writeFileSync(away, "");
    await Bun.sleep(1000);
    f.fail("");
    expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).j.status.state).toBe("ready");
    await poll("its end after the skip", () => output(s1, t3), { ms: 15_000, ok: (x: string) => x.endsWith(`zzz\nend-${M}\n`) });
    await waitLog(srv, "of a task's output were not kept on the host while it was not followed");
    // a deleted session's task: stopped on the host
    expect((await c.post(`/api/sessions/${s1}/delete`, {})).status).toBe(200);
    await poll("the deleted session's task gone on the host", () => procsWith(M).length === 0 && keepers().length === 0, { ms: 10_000 });
    // a server stop: its tasks lost and stopped on the host; a restart says so
    const s2 = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const t4 = idOf(await bg(s2, { action: "start", command: `sleep 300; : ${M}`, notify: false }));
    await poll("the task on the host", () => procsWith(M).length > 0, { ms: 10_000 });
    await srv.stop();
    expect([procsWith(M), keepers()]).toEqual([[], []]);
    srv = await startServer(srvOpts);
    c = client(srv.base);
    expect(await task(s2, t4)).toMatchObject({ status: "lost" });
    // one a stop could not reach (the host down as the server stops): killed at the host's connection after the restart
    await poll("the host ready", async () => (await c.post(`/api/ssh/hosts/${hostId}/test`, {})).j.status?.state === "ready", { ms: 30_000 });
    const t5 = idOf(await bg(s2, { action: "start", command: `sleep 300; : ${M}`, notify: false }));
    await poll("the task on the host", () => procsWith(M).length > 0, { ms: 10_000 });
    f.fail("unreachable");
    expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
    await srv.stop();
    expect(procsWith(M).length).toBeGreaterThan(0);
    f.fail("");
    srv = await startServer(srvOpts);
    c = client(srv.base);
    expect(await task(s2, t5)).toMatchObject({ status: "lost" });
    // (nothing else uses the host: the start connects it for its lost tasks). The sweep is a step of the host's probe and
    // "ready" its end, steps later (a macOS host's keychain look among them): the wait is for "ready", then the sweep's
    // line is before the probe's last one, and its signals have taken the task (Stage 12.3r: the processes gone did not
    // mean the host ready — CI macos-a saw "connecting" there)
    await poll("the host ready (its probe, the sweep in it, ended)", async () => (await hostState()) === "ready", { ms: 30_000 });
    const swept = "background: 1 task(s) of a stopped server";
    const log = await waitLog(srv, /background: 1 task\(s\) of a stopped server[^]*\[ssh devbox\] helper ready \(/);
    expect(log.split(swept).length).toBe(2);
    await poll("the last server's task killed by the sweep", () => procsWith(M).length === 0 && keepers().length === 0, { ms: 10_000 });
  }, 120_000);

  // (Stage 13.1r, D672) what its deleted sessions left there cannot be tried now: the project is not held for it
  test("a project deleted while its host is down goes, its live session and the one in the trash with it; their worktrees stay on the host", async () => {
    await poll("the host ready", async () => (await c.post(`/api/ssh/hosts/${hostId}/test`, {})).j.status?.state === "ready", { ms: 30_000 });
    const dir = join(rhome, "going");
    mkdirSync(dir);
    git(dir, "init", "-q");
    git(dir, "commit", "-q", "--allow-empty", "-m", "init");
    const p2 = (await c.post("/api/projects", { host: hostId, path: dir })).j.id;
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) { const r = await c.post("/api/sessions", { projectId: p2, worktree: true }); expect(r.status).toBe(201); ids.push(String(r.j.id)); }
    expect((await c.post(`/api/sessions/${ids[1]}/delete`, {})).status).toBe(200);
    // (Stage 13.3a, D674) a worktree there that is another project's folder stays when its session's project goes, and when
    // that project goes with its own session (its window says the folder stays)
    const dir3 = join(rhome, "used-there");
    mkdirSync(dir3);
    git(dir3, "init", "-q");
    git(dir3, "commit", "-q", "--allow-empty", "-m", "init");
    const p4 = (await c.post("/api/projects", { host: hostId, path: dir3 })).j.id, o4 = await c.post("/api/sessions", { projectId: p4, worktree: true });
    expect(o4.status).toBe(201);
    const wt4 = join(dir3, ".piayn", "worktrees", String(o4.j.id)), p5 = (await c.post("/api/projects", { host: hostId, path: wt4 })).j.id, u4 = await c.post("/api/sessions", { projectId: p5 });
    expect(u4.status).toBe(201);
    expect([(await c.post(`/api/projects/${p4}/remove`, { sessions: "delete" })).j, existsSync(wt4)]).toEqual([{ ok: true, deleted: [String(o4.j.id)], left: 1 }, true]);
    expect((await c.get("/api/trash")).j.items.find((x: any) => x.id === String(o4.j.id)).worktree).toEqual({ left: ["project"] });
    expect([(await c.post(`/api/projects/${p5}/remove`, { sessions: "delete" })).j.deleted, existsSync(wt4)]).toEqual([[String(u4.j.id)], true]);
    // (Stage 13.3b) deleted for good while the host's last connection failed (its next try later): nothing ends, the trash
    // says why; the host connected again, it goes by itself (before: given up as a project gone, it stayed for good)
    const w5 = String((await c.post("/api/sessions", { projectId: pid, worktree: true })).j.id), at5 = join(root, ".piayn", "worktrees", w5);
    expect(existsSync(at5)).toBe(true);
    f.fail("unreachable");
    expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
    expect((await c.get(`/api/cleanup/worktrees?project=${p2}`)).j).toMatchObject({ offline: true });
    expect(await row()).toMatchObject({ available: false, reason: "ssh_unreachable" });
    for (const x of [`sessions/${w5}/delete`, `trash/${w5}/purge`]) expect((await c.post(`/api/${x}`, {})).status).toBe(200);
    expect((await c.get("/api/trash")).j.items.find((x: any) => x.id === w5).worktree).toEqual({ left: ["offline"] });
    f.fail("");
    expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).status).toBe(200);
    await poll("its worktree gone from the host", () => !existsSync(at5), { ms: 30_000 });
    f.fail("unreachable");
    try {
      expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
      expect((await c.get(`/api/cleanup/worktrees?project=${p2}`)).j).toMatchObject({ worktrees: 2, offline: true }); // (Stage 13.2a: the window says they stay there)
      const r = await c.post(`/api/projects/${p2}/remove`, { sessions: "delete", expect: { active: 1, archived: 0, trash: 1 } });
      expect([r.status, r.j]).toEqual([200, { ok: true, deleted: [ids[0]], left: 2 }]);
      expect((await c.get("/api/projects")).j.projects.some((p: any) => p.id === p2)).toBe(false);
      const items = (await c.get("/api/trash")).j.items;
      expect(ids.map((id) => items.find((x: any) => x.id === id)?.state)).toEqual(["purging", "purging"]);
      expect(ids.map((id) => items.find((x: any) => x.id === id)?.worktree)).toEqual([{ left: ["no_project"] }, { left: ["no_project"] }]); // (Stage 13.2k; 13.3b: connecting it would not bring them on, the project is gone)
      expect(ids.map((id) => existsSync(join(dir, ".piayn", "worktrees", id)))).toEqual([true, true]);
    } finally { f.fail(""); }
  }, 60_000);

  test("the switch off: the row is unavailable ssh_off, the picker on the host 409 ssh_off", async () => {
    expect((await c.post("/api/extensions", { id: "ssh", on: false })).status).toBe(200);
    expect(await row()).toMatchObject({ available: false, reason: "ssh_off" });
    expect((await c.get(`/api/fs?host=${hostId}&path=~`)).j.code).toBe("ssh_off");
    expect((await c.post("/api/projects", { host: hostId, path: "~/made" })).j.code).toBe("ssh_off");
    expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
    expect(await row()).toMatchObject({ available: true });
  }, 30_000);
});

