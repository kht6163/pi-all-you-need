// A home of the last version with the bwrap sandbox (Stage 6.4f, D351): tests/fixtures/old-home-sandbox.tar.gz was made
// on main 02b567f (Stage 6.3i) by scripts/old-home-sandbox-fixture.ts (fixture.json in it names the projects, the
// sessions and the commit): a sandboxed project and a host-mode one (projects.json sandboxOff, the host-projects
// switch on), a session in each that ran the agent's bash, the sandbox's scratch HOME (homes/<id>), its run files
// (data/run/entry.sh, fwd.py, node-proxy.cjs, proxy/) and an owner's sandbox-allowlist.txt. This checkout opens it:
// it starts with all of that in place (Stage 7.0d, D377: the sandbox's run files are no longer removed at the start,
// nor is projects.json's sandboxOff read or written back), what the projects' shells use is written again with this
// version's words (entry-host.sh, sh/), the owner's files stay, both projects list and the next write of projects.json
// drops sandboxOff, the switch's key reads without an error (Stage 6.5a, D353: the switch is gone, its key is not listed
// and stays in the file, as any id no switch has), and both old sessions take new work on this computer with the
// preamble every local project now has.
//   bun test tests/old-home-sandbox.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, pollState, runTools, type Client } from "./helpers/http.ts";
import { hostHomeOf, startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-old-sb-home-");
const home = join(tmp, "home");
// (Stage 10.6d) "On this computer": the command sees this process' pid (a pid namespace, the old sandbox's, would not;
// D348: none now) — on Linux and macOS, where there is no /proc/self/ns/pid
const SEES_US = `kill -0 ${process.pid} && echo sees-us`;
let s: Srv, c: Client, fx: any;
const run = (f: string) => join(home, "data", "run", f);
beforeAll(async () => {
  mkdirSync(home, { recursive: true });
  const tar = Bun.spawnSync(["tar", "-xzf", join(ROOT, "tests/fixtures/old-home-sandbox.tar.gz"), "-C", home]);
  expect(tar.exitCode).toBe(0);
  fx = JSON.parse(readFileSync(join(home, "fixture.json"), "utf8"));
  // the projects are this home's folders (the archive's were temporary folders of the machine that made it)
  const pf = join(home, "data", "projects.json");
  const projects = JSON.parse(readFileSync(pf, "utf8"));
  for (const p of projects.projects) p.path = realpathSync(join(home, "projects", p.id === fx.projects.sandboxed ? "sandboxed" : "hostmode"));
  writeFileSync(pf, JSON.stringify(projects), { mode: 0o600 });
  s = await startServer({ home, env: { HOME: join(tmp, "fake-home") } });
  c = client(s.base);
}, 40_000);
afterAll(async () => { await s?.stop(); });

describe("a home of the sandbox's last version (main 02b567f)", () => {
  test("the fixture is the one its script makes there: the commit, two projects, a session each, the run files", () => {
    expect([fx.commit, Object.keys(fx.projects).sort(), Object.keys(fx.sessions).sort()]).toEqual(["02b567f", ["hostmode", "sandboxed"], ["hostmode", "sandboxed"]]);
    expect(readFileSync(join(home, "data", "extensions.json"), "utf8")).toContain('"host-projects"');
  });

  test("the start leaves what the old version left (Stage 7.0d, D377: no removal, no log of one); the shells', the scratch HOMEs and the owner's allowlist stay", async () => {
    expect(["entry.sh", "fwd.py", "node-proxy.cjs", "proxy"].map((f) => existsSync(run(f)))).toEqual([true, true, true, true]);
    expect(s.log()).not.toContain("old sandbox's files");
    expect([existsSync(run("entry-host.sh")), existsSync(run(join("sh", fx.projects.hostmode)))]).toEqual([true, true]);
    expect(readFileSync(join(home, "homes", fx.projects.sandboxed, ".from-the-sandbox"), "utf8")).toBe("from the sandbox\n");
    expect(readFileSync(join(home, "sandbox-allowlist.txt"), "utf8")).toBe("# the owner's list\nregistry.npmjs.org\n");
  });

  test("projects.json's sandboxOff: both rows list, with no sandbox field; the next write drops it (Stage 7.0d, D377); the switch's key reads, is not listed, and stays", async () => {
    const rows = (await c.get("/api/projects")).j.projects as any[];
    expect(rows.map((r) => [r.id, r.available, "sandbox" in r]).sort()).toEqual([[fx.projects.hostmode, true, false], [fx.projects.sandboxed, true, false]].sort());
    expect((await c.post(`/api/projects/${fx.projects.sandboxed}/rename`, { name: "renamed" })).status).toBe(200); // (a write of the file)
    const stored = JSON.parse(readFileSync(join(home, "data", "projects.json"), "utf8")).projects;
    const by = Object.fromEntries(stored.map((p: any) => [p.id, p]));
    expect(["sandboxOff" in by[fx.projects.hostmode], "sandboxOff" in by[fx.projects.sandboxed], by[fx.projects.sandboxed].name]).toEqual([false, false, "renamed"]);
    const ext = await c.get("/api/extensions");
    expect([ext.status, (ext.j.extensions as any[]).some((x) => x.id === "host-projects")]).toEqual([200, false]);
    expect((await c.post("/api/extensions", { id: "session-tags", on: false })).status).toBe(200); // (a write of the file: its default)
    expect(JSON.parse(readFileSync(join(home, "data", "extensions.json"), "utf8")).on).toMatchObject({ "host-projects": true, "session-tags": false });
  });

  test("both old sessions take new work on this computer, with the preamble every local project has now; their old items read", async () => {
    for (const [name, id] of Object.entries(fx.sessions as Record<string, string>)) {
      const before = await pollState(c, id, (st) => !st.busy && st);
      expect([name, (before.items ?? []).some((i: any) => i.type === "tool" && String(i.output).includes("HOME="))]).toEqual([name, true]);
      const [b] = await runTools(c, id, `STUB_TOOL:bash ${JSON.stringify({ command: `${SEES_US}; ` + 'echo "HOME=$HOME"' })}`);
      expect([name, b.status, String(b.output).trim()]).toEqual([name, "done", `sees-us\nHOME=${hostHomeOf(home)}`]);
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_SECTION:preamble" })).status).toBe(202);
      const pre = await pollState(c, id, (st) => { const last = [...(st.items ?? [])].reverse().find((x: any) => x.type === "assistant"); return !st.busy && last && String(last.text).startsWith("preamble=") && String(last.text); });
      expect([name, pre.includes("\nbash and the file tools act on this computer as its user"), /sandbox/i.test(pre)]).toEqual([name, true, false]);
    }
    // (Stage 7.0a, D375) the old shells' and entry's comment lines ("whose sandbox is off (host mode)", "Host-mode entry")
    // are written again with this version's words: the script a project's commands ran through is this version's
    const shells = ["entry-host.sh", join("sh", fx.projects.hostmode), join("sh", fx.projects.sandboxed)].map((f) => readFileSync(run(f), "utf8").split("\n")[1]);
    expect(shells).toEqual([
      "# Generated by piayn. The entry of every local project's shell: bash on this computer, the server's umask as it was started (files the agent writes get the default mode).",
      `# Generated by piayn. A local project's shell: "$0 -c <command>" on this computer as it is.`,
      `# Generated by piayn. A local project's shell: "$0 -c <command>" on this computer as it is.`,
    ]);
  }, 60_000);
});
