// What a test server and the commands of its projects can reach of the developer's account (Stage 6.3a–,
// wave 6.3 T0, D348: once the sandbox goes, every stub bash and file tool of a test runs on this computer as the
// test's user). One stub server started by tests/helpers/server.ts with its defaults only (Stage 6.4a, D351: every
// local project runs on this computer, as a host-mode project did; Stage 6.5a, D353: the host mode itself is gone):
// the server's own HOME and its commands' HOME are a writable folder of the test's home (<home>/test-host-home), never
// the developer's (6.3a); the variables of the developer's login session (the D-Bus session bus and gh's keyring
// behind it, XDG_RUNTIME_DIR and systemctl --user, an ssh agent, tmux, a display) reach neither, though the test process has them (6.3b). A second server killed outright
// (SIGKILL: no shutdown of its own) while a project command's background child runs: the helper kills that child
// once the server has exited (6.3c: tests/helpers/server.ts reapAfterExit, src/reap.ts reapHostSessions).
// Run:
//   bun test tests/test-isolation.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { accessSync, constants, existsSync, readFileSync, rmSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, sh, tool } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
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
/**
 * A process's environment, as it was started with it (Stage 10.6d: ps' environment output, Linux procps `e`, macOS -E —
 * no /proc there): its words NAME=value after the arguments (the values here have no blanks). Throws when ps shows none
 * (no PATH=: a hidden environment).
 */
const environOf = (pid: number) => {
  const args = process.platform === "darwin" ? ["-E", "-ww", "-o", "command=", "-p", String(pid)] : ["-ww", "-o", "args=", "e", "-p", String(pid)];
  const out = Bun.spawnSync(["ps", ...args], { stdout: "pipe", stderr: "ignore" }).stdout.toString();
  const env = Object.fromEntries(out.split(/\s+/).map((w) => /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(w)).filter((m) => m).map((m) => [m![1]!, m![2]!]));
  if (!("PATH" in env)) throw new Error(`ps shows no environment of ${pid}: ${out.slice(0, 200)}`);
  return env;
};
/** Whether a process is there and not a zombie (ps' state Z). */
const alive = (pid: number) => { const st = Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)], { stdout: "pipe", stderr: "ignore" }).stdout.toString().trim(); return st !== "" && !st.startsWith("Z"); };

/** A stub server with the helper's defaults only and a session in its test project. */
async function stubServer(home: string) {
  const srv = await startServer({ home, seedProject: true });
  const c = client(srv.base);
  const s = await c.post("/api/sessions", { projectId: TEST_PROJECT });
  expect(s.status).toBe(201);
  return { srv, c, sid: String(s.j.id) };
}

describe("a test server with the helper's defaults", () => {
  const root = tmpHome("piayn-testiso-");
  const home = join(root, "home");
  const mark = `.piayn-testiso-${TAG}`;
  let srv: Srv, c: ReturnType<typeof client>, sid: string;
  beforeAll(async () => { ({ srv, c, sid } = await stubServer(home)); }, 30_000);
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

describe("(Stage 6.3c) a test server killed outright", () => {
  const home = join(tmpHome("piayn-testiso-reap-"), "home");
  let srv: Srv | undefined, child = 0;
  afterAll(async () => {
    if (child && alive(child)) process.kill(child, "SIGKILL"); // (the old helper left it)
    await srv?.stop();
  });

  test("what its host-mode commands left running (a background child whose shell has ended) is killed once it has exited", async () => {
    const s = await stubServer(home);
    srv = s.srv;
    const t = await sh(s.c, s.sid, `sleep 63.${TAG} > /dev/null 2>&1 & echo "child=$!"`);
    child = Number(/child=(\d+)/.exec(String(t.output))?.[1]);
    expect([t.status, child > 1, alive(child)]).toEqual(["done", true, true]); // (the bash call is over: its shell is gone, the child runs on)
    // no shutdown of the server's own (its stop() kills its host-mode sessions): a crash, a test's SIGKILL
    process.kill(srv.pid, "SIGKILL");
    await poll("the background child killed once the server exited", () => !alive(child), { ms: 10_000 });
  }, 40_000);
});
