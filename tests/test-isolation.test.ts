// What a test server and the commands of its host-mode projects can reach of the developer's account (Stage 6.3a–,
// wave 6.3 T0, D348: once the sandbox goes, every stub bash and file tool of a test runs on this computer as the
// test's user). One stub server started by tests/helpers/server.ts with its defaults only, its project in host mode
// (src/host-mode.ts, the way every project will run): the server's own HOME and its commands' HOME are a writable
// folder of the test's home (<home>/test-host-home), never the developer's (6.3a); the variables of the developer's
// login session (the D-Bus session bus and gh's keyring behind it, XDG_RUNTIME_DIR and systemctl --user, an ssh
// agent, tmux, a display) reach neither, though the test process has them (6.3b).
// Run:
//   bun test tests/test-isolation.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { accessSync, constants, existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, sh, tool } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();

/**
 * (Stage 6.3b) A login session's variables, set in this process as a developer's shell has them (values of this test's
 * own: nothing is reached), put back as they were after the file.
 */
const sessionRoot = tmpHome("piayn-testiso-session-");
const SESSION: Record<string, string> = {
  XDG_RUNTIME_DIR: join(sessionRoot, "run-user"), DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(sessionRoot, "run-user", "bus")}`,
  SSH_AUTH_SOCK: join(sessionRoot, "agent.sock"), SSH_AGENT_PID: "1", GPG_AGENT_INFO: join(sessionRoot, "gpg"), GNOME_KEYRING_CONTROL: join(sessionRoot, "keyring"),
  KRB5CCNAME: `FILE:${join(sessionRoot, "krb5cc")}`, DISPLAY: ":99", WAYLAND_DISPLAY: "wayland-9", XAUTHORITY: join(sessionRoot, "xauth"),
  TMUX: `${join(sessionRoot, "tmux", "default")},1,0`, TMUX_PANE: "%9",
};
const savedSession = Object.fromEntries(Object.keys(SESSION).map((k) => [k, process.env[k]]));
Object.assign(process.env, SESSION);
afterAll(() => { for (const [k, v] of Object.entries(savedSession)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });

/** The developer's HOME as the account has it (the passwd entry: not $HOME, which a test could have changed). */
const REAL_HOME = userInfo().homedir;
/** A process's environment (/proc/<pid>/environ). */
const environOf = (pid: number) => Object.fromEntries(readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").filter(Boolean).map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)]));

describe("a test server with the helper's defaults, its project in host mode", () => {
  const root = tmpHome("piayn-testiso-");
  const home = join(root, "home");
  const mark = `.piayn-testiso-${TAG}`;
  let srv: Srv, c: ReturnType<typeof client>, sid: string;
  beforeAll(async () => {
    srv = await startServer({ home, seedProject: true });
    c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "host-projects", on: true })).status).toBe(200);
    const off = await c.post(`/api/projects/${TEST_PROJECT}/sandbox`, { sandbox: false, path: realpathSync(join(home, "workspace")) });
    expect([off.status, off.j.sandbox]).toEqual([200, { set: true, active: true }]);
    const s = await c.post("/api/sessions", { projectId: TEST_PROJECT });
    expect(s.status).toBe(201);
    sid = s.j.id;
  }, 30_000);
  afterAll(async () => {
    await srv?.stop();
    // (on the old code a command could have reached the developer's HOME: nothing of this test's is left there)
    for (const f of [mark, `${mark}-w`]) rmSync(join(REAL_HOME, f), { force: true });
  });

  test("(Stage 6.3a) the server's own HOME and its host-mode commands' HOME: <home>/test-host-home, a writable folder, never the developer's", () => {
    const env = environOf(srv.pid);
    const want = join(home, "test-host-home");
    expect([env.HOME, env.PIAYN_HOST_HOME]).toEqual([want, want]);
    expect(env.HOME).not.toBe(REAL_HOME);
    accessSync(want, constants.W_OK);
  });

  test("(Stage 6.3a) what a host-mode command and the file tools write under ~ lands there, never in the developer's HOME", async () => {
    const hostHome = join(home, "test-host-home");
    const t = await sh(c, sid, `echo "HOME=$HOME"; touch ~/${mark} && echo made`);
    expect(String(t.output)).toContain(`HOME=${hostHome}\nmade`);
    const w = await tool(c, sid, "write", { path: `~/${mark}-w`, content: "from the agent" });
    expect(w.status).toBe("done");
    expect([existsSync(join(hostHome, mark)), readFileSync(join(hostHome, `${mark}-w`), "utf8")]).toEqual([true, "from the agent"]);
    expect([existsSync(join(REAL_HOME, mark)), existsSync(join(REAL_HOME, `${mark}-w`))]).toEqual([false, false]);
  });

  test("(Stage 6.3b) the login session's variables (D-Bus, XDG_RUNTIME_DIR, an ssh agent, a keyring, tmux, a display) reach neither the server nor a host-mode command, though the test process has them", async () => {
    expect(Object.keys(SESSION).filter((k) => process.env[k] !== SESSION[k])).toEqual([]); // (this process has them)
    const server = environOf(srv.pid);
    expect(Object.keys(SESSION).filter((k) => k in server)).toEqual([]);
    const t = await sh(c, sid, "env | cut -d= -f1 | tr '\\n' ' '");
    const names = String(t.output).split(/\s+/);
    expect(names).toContain("HOME"); // (the command's environment was read)
    expect(Object.keys(SESSION).filter((k) => names.includes(k))).toEqual([]);
  });
});
