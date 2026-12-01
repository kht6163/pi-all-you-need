// What a test server and the commands of its host-mode projects can reach of the developer's account (Stage 6.3a–,
// wave 6.3 T0, D348: once the sandbox goes, every stub bash and file tool of a test runs on this computer as the
// test's user). One stub server started by tests/helpers/server.ts with its defaults only, its project in host mode
// (src/host-mode.ts, the way every project will run): the server's own HOME and its commands' HOME are a writable
// folder of the test's home (<home>/test-host-home), never the developer's (6.3a).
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
});
