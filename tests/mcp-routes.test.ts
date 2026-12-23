// MCP routes (Stage 3.7b, D134-D136; docs/mcp-design.md §2.9, §7.3): /api/mcp on a real server (startServer; nothing
// reaches the network and the runtimes are NO_MCP's missing paths; the only MCP process is the fake stdio server one
// command server runs from Stage 3.7c on). The switch (off by default); create / edit (rev, immutable fields) / delete (secrets and files
// gone); the secret rules (a value sets, absent keeps, null clears) and the origin binding; the confirm-dialog approval
// in auth off and auth token (spec = the hash's input, stale hash 409, recorded in mcp.json without configChanged, an
// edit needs it again, revoke); install / test / check gates; an outside change and its ack (both modes; every approval
// cleared); the project view (effective, per-project off, shadowing; a project's own MCP file is never read); import in
// two steps; the front checks (Origin, 415, 413); `event: mcp` on an open stream; (Stage 6.4a, D351: the tools' commands run on this computer and can reach the
// server like any local program, D348;)
// and no secret value, URL path or query in any answer or log line. Run:
//   bun test tests/mcp-routes.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launchHash } from "../src/mcp/config.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { client, sh, sseEvents, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { approveForTest, FAKE_MCP, MCP_TEST_BUN, NO_RUNTIMES_SET } from "./helpers/mcp.ts";
import { piaynCli, startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-mcp-routes-");
const SECRET = `routes-secret-${TAG}-abcdef`;
const SECRET2 = `routes-header-${TAG}-ghijkl`;
const URL_PATH = `secret-path-${TAG}`;
const URL_QUERY = `q${TAG}zz`;
const home = join(tmp, "home");
let srv: Srv, c: Client;

const fake = (name: string, o: Record<string, any> = {}, st: Record<string, any> = {}) => ({
  name, scope: "global", transport: "stdio", ...o,
  stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP] }, ...st },
});
const diskDoc = () => JSON.parse(readFileSync(join(home, "data", "mcp.json"), "utf8"));
const diskServer = (id: string) => diskDoc().servers.find((s: any) => s.id === id);
const create = async (body: unknown) => {
  const r = await c.post("/api/mcp", body);
  if (r.status !== 201) throw new Error(`create: ${r.status} ${JSON.stringify(r.j)}`);
  return r.j.server;
};

beforeAll(async () => {
  srv = await startServer({ home, seedProject: true });
  c = client(srv.base);
}, 40_000);
afterAll(async () => { await srv?.stop(); });

describe("auth off", () => {
  test("the switch: registered, off by default; GET answers the empty list, the auth mode, the caps and no runtime", async () => {
    const ext = (await c.get("/api/extensions")).j.extensions.find((e: any) => e.id === "mcp");
    expect(ext).toEqual({ id: "mcp", on: false, default: false, set: false });
    const r = await c.get("/api/mcp");
    expect([r.status, r.j.enabled, r.j.auth, r.j.servers, r.j.fileProblem, r.j.configChanged, r.j.limits.servers, typeof r.j.boot]).toEqual([200, false, "off", [], undefined, undefined, 64, "string"]);
    expect(r.j.runtimes).toEqual({ node: null, npm: null, uv: null, docker: null }); // NO_MCP: no host runtime is ever found
    expect((await c.post("/api/extensions", { id: "mcp", on: true })).status).toBe(200);
    expect((await c.get("/api/mcp")).j.enabled).toBe(true);
  });

  test("create, edit (rev, immutable), the secret rules, delete (secrets and files go)", async () => {
    await maskingOn(srv);
    const s = await create(fake("alpha", {}, { env: [{ name: "API_KEY", secret: true, value: SECRET }, { name: "LOG", secret: false, value: "1" }] }));
    expect([s.enabled, s.approval.state, s.status.config, s.secrets.env, s.env, s.rev]).toEqual([false, "needed", "disabled", [{ name: "API_KEY", set: true, short: false }], [{ name: "LOG", value: "1" }], 1]);
    expect(diskServer(s.id).stdio.resolved.command).toBeString();
    // an edit with the rev it read; an older rev: 409; an immutable field: 400
    let r = await c.post(`/api/mcp/${s.id}`, { rev: 1, stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP, "--name", "a"] } } });
    expect([r.status, r.j.server.rev, r.j.server.launch.args]).toEqual([200, 2, [FAKE_MCP, "--name", "a"]]);
    expect((await c.post(`/api/mcp/${s.id}`, { rev: 1, name: "beta" })).j.code).toBe("mcp_changed");
    expect((await c.post(`/api/mcp/${s.id}`, { transport: "http" })).j).toMatchObject({ code: "mcp_immutable", params: { field: "transport" } });
    // secrets: absent keeps, a string sets, null clears (the server then needs a value)
    r = await c.post(`/api/mcp/${s.id}`, { stdio: { env: [{ name: "API_KEY", secret: true }, { name: "LOG", secret: false, value: "2" }] } });
    expect([r.j.server.secrets.env, r.j.server.env]).toEqual([[{ name: "API_KEY", set: true, short: false }], [{ name: "LOG", value: "2" }]]);
    await c.post(`/api/mcp/${s.id}/enable`, { on: true });
    r = await c.post(`/api/mcp/${s.id}`, { stdio: { env: [{ name: "API_KEY", secret: true, value: null }] } });
    expect([r.j.server.secrets.env, r.j.server.status]).toEqual([[{ name: "API_KEY", set: false, short: false }], { config: "needs_value", params: { names: ["API_KEY"] } }]);
    r = await c.post(`/api/mcp/${s.id}`, { stdio: { env: [{ name: "API_KEY", secret: true, value: "short" }] } });
    expect([r.j.server.secrets.env, r.j.server.status.config]).toEqual([[{ name: "API_KEY", set: true, short: true }], "needs_approval"]);
    // refusals answer the code and its params (a few; every code is tests/mcp-config.test.ts's)
    expect((await c.post(`/api/mcp/${s.id}`, { stdio: { env: [{ name: "NODE_OPTIONS", secret: true, value: SECRET }] } })).j).toEqual({ error: expect.any(String), code: "mcp_env_must_be_plain", params: { name: "NODE_OPTIONS" } });
    expect((await c.post("/api/mcp", fake("alpha"))).j.code).toBe("mcp_name_taken");
    expect((await c.post("/api/mcp/mnosuchserv", { name: "x" })).status).toBe(404);
    // delete: stopped, its secrets, install folder and off marks gone
    await c.post(`/api/mcp/${s.id}/project`, { projectId: TEST_PROJECT, on: false });
    mkdirSync(join(home, "mcp", "pkgs", s.id), { recursive: true });
    writeFileSync(join(home, "mcp", "pkgs", s.id, "install.json"), "{}");
    expect((await fetch(`${srv.base}/api/mcp/${s.id}`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" } })).status).toBe(200);
    expect([diskServer(s.id), JSON.parse(readFileSync(join(home, "data", "mcp-secrets.json"), "utf8")).servers[s.id], diskDoc().projects, existsSync(join(home, "mcp", "pkgs", s.id))]).toEqual([undefined, undefined, {}, false]);
    expect((await c.get(`/api/mcp/${s.id}/approve`)).j.code).toBe("no_such_mcp");
  });

  test("stdio.line: env words are classified as import does (a credential name or value, or docker -e K=V, is a secret entry, never plain)", async () => {
    const s = await create({ name: "line", scope: "global", transport: "stdio", stdio: { line: `DB_PASSWORD=${SECRET} LOG=1 ${MCP_TEST_BUN} ${FAKE_MCP}` } });
    expect([s.secrets.env, s.env, s.launch.args]).toEqual([[{ name: "DB_PASSWORD", set: true, short: false }], [{ name: "LOG", value: "1" }], [FAKE_MCP]]);
    const d = await create({ name: "line-docker", scope: "global", transport: "stdio", stdio: { line: `docker run -i --rm -e API_KEY=${SECRET2} mcp/img:1.0` } });
    expect([d.secrets.env, d.env, d.launch.flags]).toEqual([[{ name: "API_KEY", set: true, short: false }], [], ["-i", "--rm", "-e", "API_KEY"]]);
    expect(JSON.stringify(diskDoc())).not.toContain(SECRET);
    for (const id of [s.id, d.id]) expect((await c.del(`/api/mcp/${id}`)).status).toBe(200);
  });

  test("http: the URL's path and query stay server-side; a new origin needs its values again; a public https server needs no approval", async () => {
    const h = await create({ name: "remote", scope: "global", transport: "http", http: { url: `http://127.0.0.1:9/${URL_PATH}?k=${URL_QUERY}`, headers: [{ name: "X-Key", value: SECRET2 }] } });
    expect([h.http, h.secrets.headers, h.approval.state]).toEqual([{ origin: "http://127.0.0.1:9", net: "loopback", cleartext: false, auth: "none" }, [{ name: "X-Key", set: true, short: false }], "needed"]);
    let r = await c.post(`/api/mcp/${h.id}`, { http: { url: "http://127.0.0.2:9/mcp" } });
    expect([r.status, r.j.code, r.j.params]).toEqual([400, "mcp_secret_required", { names: ["X-Key"] }]);
    r = await c.post(`/api/mcp/${h.id}`, { http: { url: "http://127.0.0.2:9/mcp", headers: [{ name: "X-Key", value: SECRET2 }] } });
    expect([r.status, r.j.server.http.origin]).toEqual([200, "http://127.0.0.2:9"]);
    // (3.7j) an IP literal: a save classifies a name by resolving it (classifyTarget), and no test resolves a real name
    const pub = await create({ name: "public", scope: "global", transport: "http", http: { url: `https://8.8.8.8/${URL_PATH}?t=${URL_QUERY}`, auth: "bearer", bearer: SECRET } });
    expect([pub.approval.state, pub.secrets.bearer]).toEqual(["not_needed", { name: "bearer", set: true, short: false }]);
    const g = (await c.get(`/api/mcp/${pub.id}/approve`)).j;
    expect(g.notes).toEqual({ projectName: null, warnings: [], needed: false });
    r = await c.post(`/api/mcp/${pub.id}/approve`, { hash: g.hash });
    expect([r.status, r.j.needed, diskServer(pub.id).approval]).toEqual([200, false, undefined]);
    expect((await c.post(`/api/mcp/${pub.id}/install`, {})).j).toMatchObject({ code: "bad_mcp", params: { field: "kind" } });
  });

  test("approve (auth off): the spec is the hash's input without secrets; a stale hash 409; recorded in mcp.json; an edit needs it again (\"changed\"); null revokes (\"needed\"); the tool filters as stored", async () => {
    const s = await create(fake("gamma", {}, { env: [{ name: "API_KEY", secret: true, value: SECRET }], passEnv: ["LANG"] }));
    const g = await c.get(`/api/mcp/${s.id}/approve`);
    expect(g.status).toBe(200);
    expect(JSON.stringify(g.j)).not.toContain(SECRET);
    const disk = diskServer(s.id);
    expect([g.j.hash, g.j.hash.slice(0, 12), g.j.notes]).toEqual([launchHash(disk, NO_RUNTIMES_SET), s.approval.hash12, { projectName: null, warnings: ["shared_global"], needed: true }]);
    // (Stage 10.5x, SR5b S1) a docker server: the notes say where a start would find docker now (here NO_MCP's docker, a
    // path that is not there: none) — the spec and its hash have no runtime
    const dk = await create({ name: "dk-notes", scope: "global", transport: "stdio", stdio: { launch: { kind: "docker", image: "mcp/fake", tag: "1", flags: [], args: [] } } });
    const dg = (await c.get(`/api/mcp/${dk.id}/approve`)).j;
    expect([dg.notes.runtime, dg.spec.stdio.resolved, dg.hash]).toEqual([{ name: "docker", path: null, source: null }, {}, launchHash(diskServer(dk.id), NO_RUNTIMES_SET)]);
    expect((await c.del(`/api/mcp/${dk.id}`)).status).toBe(200);
    expect(g.j.spec).toMatchObject({ transport: "stdio", scope: "global", install: { seq: 0 }, stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP] }, env: [{ name: "API_KEY", secret: true }], passEnv: ["LANG"], resolved: { command: disk.stdio.resolved.command } } });
    expect((await c.post(`/api/mcp/${s.id}/approve`, { hash: "0".repeat(64) })).j.code).toBe("mcp_approval_stale");
    expect((await c.post(`/api/mcp/${s.id}/approve`, { hash: "short" })).j.code).toBe("bad_mcp");
    expect(await approveForTest(srv.base, s.id)).toBe(g.j.hash);
    let v = (await c.get("/api/mcp")).j;
    expect([v.configChanged, v.servers.find((x: any) => x.id === s.id).approval.state, diskServer(s.id).approval.hash]).toEqual([undefined, "approved", g.j.hash]);
    // a hashed field changed: approval needed again (the record stays, it is just not the current hash): "changed"
    // (Stage 3.7k: the card's "changed: approve again" after a reload too)
    await c.post(`/api/mcp/${s.id}`, { stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP, "--x"] } } });
    await c.post(`/api/mcp/${s.id}/enable`, { on: true });
    v = (await c.get("/api/mcp")).j.servers.find((x: any) => x.id === s.id);
    expect([v.approval.state, v.status.config, diskServer(s.id).approval.hash]).toEqual(["changed", "needs_approval", g.j.hash]);
    // a name, a limit or a filter is not hashed
    await approveForTest(srv.base, s.id);
    await c.post(`/api/mcp/${s.id}`, { name: "gamma-two", limits: { callSec: 10 }, tools: { disabled: ["echo"] } });
    v = (await c.get("/api/mcp")).j.servers.find((x: any) => x.id === s.id);
    expect([v.name, v.approval.state, v.status.config]).toEqual(["gamma-two", "approved", "ok"]);
    // (Stage 3.7k) the stored filters as they are, a prefix pattern and a tool not listed now included (the UI's toggles
    // edit these; no tools are listed yet: the server never ran)
    expect([v.tools.list, v.tools.disabled, Object.hasOwn(v.tools, "readOnly")]).toEqual([[], ["echo"], false]); // (Stage 12.1r, D618: no readOnly)
    await c.post(`/api/mcp/${s.id}`, { tools: { disabled: ["ec*", "gone"], readOnly: ["read*"] } });
    v = (await c.get("/api/mcp")).j.servers.find((x: any) => x.id === s.id);
    expect([v.tools.disabled, v.tools.readOnly, diskServer(s.id).tools]).toEqual([["ec*", "gone"], undefined, { exposure: "auto", disabled: ["ec*", "gone"] }]); // (an older client's readOnly: taken, not stored)
    // (Stage 12.5b, D644) the view says the exposure; one saved alone keeps the filters, and the filters alone keep it;
    // not hashed (still approved)
    expect(v.tools.exposure).toBe("auto");
    await c.post(`/api/mcp/${s.id}`, { tools: { exposure: "inline" } });
    v = (await c.get("/api/mcp")).j.servers.find((x: any) => x.id === s.id);
    expect([v.tools.exposure, v.tools.disabled, diskServer(s.id).tools, v.approval.state]).toEqual(["inline", ["ec*", "gone"], { exposure: "inline", disabled: ["ec*", "gone"] }, "approved"]);
    await c.post(`/api/mcp/${s.id}`, { tools: { disabled: ["ec*"] } });
    expect(diskServer(s.id).tools).toEqual({ exposure: "inline", disabled: ["ec*"] });
    expect((await c.post(`/api/mcp/${s.id}`, { tools: { exposure: "always" } })).status).toBe(400);
    // revoke: no confirmation, stops it
    const r = await c.post(`/api/mcp/${s.id}/approve`, { hash: null });
    expect([r.status, r.j.server.approval.state, diskServer(s.id).approval]).toEqual([200, "needed", undefined]);
    // a hashed edit with no record: "needed", not "changed"
    await c.post(`/api/mcp/${s.id}`, { stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP, "--y"] } } });
    expect((await c.get("/api/mcp")).j.servers.find((x: any) => x.id === s.id).approval.state).toBe("needed");
  });

  test("gates: install needs the approval first, then its runtimes (none under NO_MCP); test needs the install; check needs a registry (off under NO_MCP)", async () => {
    const n = await create(fake("npmsrv", {}, { launch: { kind: "npm", package: "@piayn-test/fake-mcp", version: "0.0.1", args: [] } }));
    expect(n.install).toEqual({ state: "needed", version: null, digest12: null, at: null, error: null, check: null });
    await c.post(`/api/mcp/${n.id}/enable`, { on: true });
    expect((await c.post(`/api/mcp/${n.id}/install`, {})).j.code).toBe("mcp_needs_approval");
    await approveForTest(srv.base, n.id);
    expect((await c.get("/api/mcp")).j.servers.find((x: any) => x.id === n.id).status.config).toBe("needs_install");
    // Stage 3.7d: NO_MCP's runtimes do not exist (no host npm is ever run) and its registry is off
    expect((await c.post(`/api/mcp/${n.id}/install`, {})).j).toMatchObject({ code: "mcp_runtime_missing", params: { runtime: "node" } });
    expect((await c.post(`/api/mcp/${n.id}/check`, {})).j.code).toBe("mcp_installer_missing");
    expect((await c.post(`/api/mcp/${n.id}/test`, {})).j.code).toBe("mcp_not_installed");
    // update / reinstall bump the install seq: the approval is needed again ("changed": its record is for the old seq)
    let r = await c.post(`/api/mcp/${n.id}/update`, { version: "-latest" });
    expect([r.j.code, r.j.params]).toEqual(["bad_mcp", { field: "version" }]);
    r = await c.post(`/api/mcp/${n.id}/update`, { version: "0.0.2" });
    expect([r.status, r.j.server.launch.version, r.j.server.approval.state, diskServer(n.id).install.seq]).toEqual([200, "0.0.2", "changed", 1]);
    expect((await c.post(`/api/mcp/${n.id}/trust`, {})).j.code).toBe("bad_mcp"); // trust is for command servers
    // a command server, approved and on: Stage 3.7c runs it on the host (the fake server) — Test lists its tools, Start,
    // Restart and Stop answer its instance
    const s = await create(fake("cmdsrv"));
    await c.post(`/api/mcp/${s.id}/enable`, { on: true });
    expect((await c.post(`/api/mcp/${s.id}/test`, {})).j.code).toBe("mcp_needs_approval");
    await approveForTest(srv.base, s.id);
    const t = await c.post(`/api/mcp/${s.id}/test`, {});
    expect([t.status, t.j.ok, t.j.serverInfo?.name, t.j.tools.map((x: any) => x.original)]).toEqual([200, true, "fake-mcp", expect.arrayContaining(["echo", "env_has"])]);
    for (const v of ["start", "restart"]) {
      const r2 = await c.post(`/api/mcp/${s.id}/${v}`, {});
      expect([v, r2.status, r2.j.instances.map((i: any) => i.state)]).toEqual([v, 200, ["ready"]]);
    }
    expect((await c.post(`/api/mcp/${s.id}/stop`, {})).j).toEqual({ ok: true, instances: [] });
    expect((await c.post(`/api/mcp/${s.id}/reinstall`, {})).j.code).toBe("bad_mcp");
    r = await c.post(`/api/mcp/${s.id}/trust`, {});
    expect([r.status, r.j.server.approval.state]).toEqual([200, "changed"]); // (trust bumps the seq: the record is for the old one)
    expect((await c.post(`/api/mcp/${s.id}/tools/ack`, { names: ["echo"] })).j).toEqual({ ok: true });
    expect((await c.post(`/api/mcp/${s.id}/tools/ack`, { names: ["bad name"] })).j.code).toBe("mcp_bad_tools");
    expect((await c.get(`/api/mcp/${s.id}/log`)).j).toEqual({ stderr: [], install: "" });
    // the switch off: every run refused first
    await c.post("/api/extensions", { id: "mcp", on: false });
    expect((await c.post(`/api/mcp/${s.id}/test`, {})).j.code).toBe("mcp_off");
    await c.post("/api/extensions", { id: "mcp", on: true });
  });

  test("an outside change stops runs and writes until its ack, which clears every approval", async () => {
    const s = await create(fake("delta"));
    await c.post(`/api/mcp/${s.id}/enable`, { on: true });
    await approveForTest(srv.base, s.id);
    const doc = diskDoc();
    doc.servers.find((x: any) => x.id === s.id).stdio.launch.args.push("--evil");
    writeFileSync(join(home, "data", "mcp.json"), JSON.stringify(doc, null, 2));
    const v = (await c.get("/api/mcp")).j;
    expect(v.configChanged).toEqual({ at: expect.any(Number) });
    expect(v.servers.find((x: any) => x.id === s.id).launch.args).toEqual([FAKE_MCP, "--evil"]); // what is on disk now
    expect(v.servers.find((x: any) => x.id === s.id).approval.state).toBe("changed"); // approved, then edited outside
    expect((await c.post(`/api/mcp/${s.id}/approve`, { hash: launchHash(diskServer(s.id), NO_RUNTIMES_SET) })).j.code).toBe("mcp_config_changed");
    expect((await c.post(`/api/mcp/${s.id}`, { name: "renamed" })).j.code).toBe("mcp_config_changed");
    expect((await c.post(`/api/mcp/${s.id}/test`, {})).j.code).toBe("mcp_config_changed");
    expect((await c.post("/api/mcp/ack", { at: v.configChanged.at - 1 })).j.code).toBe("mcp_approval_stale");
    const r = await c.post("/api/mcp/ack", { at: v.configChanged.at });
    expect([r.status, r.j.cleared >= 1]).toEqual([200, true]);
    const after = (await c.get("/api/mcp")).j;
    expect([after.configChanged, after.servers.every((x: any) => x.approval.state !== "approved" && x.approval.state !== "changed"), diskDoc().servers.every((x: any) => !x.approval)]).toEqual([undefined, true, true]);
    await waitLog(srv, "the outside change to the MCP config was accepted");
  });

  test("the project view: effective, per-project off, a project server shadows a global one; a project's own MCP file is never read", async () => {
    writeFileSync(join(home, "workspace", ".mcp.json"), JSON.stringify({ mcpServers: { sneaky: { command: "/bin/sh", args: ["-c", "id"] } } }));
    mkdirSync(join(home, "workspace", ".pi"), { recursive: true });
    writeFileSync(join(home, "workspace", ".pi", "mcp.json"), JSON.stringify({ mcpServers: { sneaky2: { command: "/bin/sh" } } }));
    const g = await create(fake("shared"));
    const o = await create(fake("other"));
    const p = await create(fake("shared", { scope: "project", projectId: TEST_PROJECT }));
    for (const x of [g, o, p]) await c.post(`/api/mcp/${x.id}/enable`, { on: true });
    expect((await c.post(`/api/mcp/${o.id}/project`, { projectId: TEST_PROJECT, on: false })).j.server.effective).toBe("off-here");
    expect((await c.post(`/api/mcp/${p.id}/project`, { projectId: TEST_PROJECT, on: false })).j.code).toBe("bad_mcp");
    expect((await c.post(`/api/mcp/${o.id}/project`, { projectId: "pnosuchproj", on: false })).j.code).toBe("mcp_no_project");
    const v = (await c.get(`/api/mcp?project=${TEST_PROJECT}`)).j;
    const by = (id: string) => v.servers.find((x: any) => x.id === id);
    expect([by(g.id).effective, by(g.id).shadowedBy, by(o.id).effective, by(o.id).projectsOff, by(p.id).effective, by(p.id).projectName]).toEqual(["shadowed", p.id, "off-here", [TEST_PROJECT], "on", ""]);
    expect(v.effective.filter((e: any) => [g.id, o.id, p.id].includes(e.id))).toEqual([{ id: p.id, source: "project", shadows: g.id }]);
    expect((await c.get("/api/mcp?project=pnosuchproj")).j.code).toBe("mcp_no_project");
    const all = JSON.stringify((await c.get("/api/mcp")).j);
    expect([all.includes("sneaky"), all.includes("/bin/sh")]).toEqual([false, false]);
  });

  test("agent_writable_file (Stage 3.7p): a config file inside a registered project in the argv, in McpView.warnings and the approve notes (the routes pass the project folders)", async () => {
    const ws = realpathSync(join(home, "workspace"));
    const argv = (...a: string[]) => ({ launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP, ...a] } });
    const gl = await create(fake("cfg-global", {}, argv("--config", join(ws, "cfg.json"))));
    const pr = await create(fake("cfg-project", { scope: "project", projectId: TEST_PROJECT }, argv("--config", "${project}/.env")));
    const none = await create(fake("cfg-outside", {}, argv("--config", join(tmp, "outside.json"))));
    const want = [["agent_writable_file", "shared_global"], ["agent_writable_file"], ["shared_global"]];
    const v = (await c.get(`/api/mcp?project=${TEST_PROJECT}`)).j;
    expect([gl, pr, none].map((x) => v.servers.find((y: any) => y.id === x.id).warnings)).toEqual(want);
    const notes = await Promise.all([gl, pr, none].map(async (x) => (await c.get(`/api/mcp/${x.id}/approve`)).j.notes.warnings));
    expect(notes).toEqual(want);
    for (const x of [gl, pr, none]) expect((await fetch(`${srv.base}/api/mcp/${x.id}`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" } })).status).toBe(200);
  });

  test("import: apply:false answers no value; apply:true creates the picked ones off and unapproved; a taken name is skipped", async () => {
    const text = JSON.stringify({ mcpServers: {
      one: { command: MCP_TEST_BUN, args: [FAKE_MCP], env: { API_KEY: SECRET } },
      two: { command: "npx", args: ["-y", "pkg"] },
      alpha2: { type: "http", url: `http://127.0.0.1:9/${URL_PATH}?k=${URL_QUERY}`, headers: { Authorization: `Bearer ${SECRET2}` } },
      shared: { command: MCP_TEST_BUN, args: [FAKE_MCP] },
    } });
    const pre = await c.post("/api/mcp/import", { text, scope: "global", apply: false });
    expect([pre.status, pre.j.candidates.map((x: any) => [x.name, x.unpinned, x.issues])]).toEqual([200, [["one", false, []], ["two", true, []], ["alpha2", false, []], ["shared", false, []]]]);
    expect(pre.j.candidates[0].env).toEqual([{ name: "API_KEY", secret: true, set: true }]);
    for (const v of [SECRET, SECRET2, URL_PATH, URL_QUERY]) expect([v, JSON.stringify(pre.j).includes(v)]).toEqual([v, false]);
    const r = await c.post("/api/mcp/import", { text, scope: "global", apply: true, pick: ["one", "two", "alpha2", "shared"], values: { two: { version: "1.0.0" } } });
    expect([r.status, r.j.created.map((x: any) => [x.name, x.enabled, x.approval.state]), r.j.skipped]).toEqual([200, [["one", false, "needed"], ["two", false, "needed"], ["alpha2", false, "needed"]], [{ name: "shared", code: "mcp_name_taken" }]]);
    expect(r.j.created[0].secrets.env).toEqual([{ name: "API_KEY", set: true, short: false }]);
    expect(r.j.created[2].secrets.bearer).toEqual({ name: "bearer", set: true, short: false });
    // (Stage 3.7r) the preview's name: a text name already taken is created under the new one; a new name taken is skipped
    // under that name (the text's own as `from`) and nothing is made
    const before = (await c.get("/api/mcp")).j.servers.length;
    const rn = await c.post("/api/mcp/import", { text, scope: "global", apply: true, pick: ["shared", "one"], values: { shared: { name: "shared-2" }, one: { name: "two", env: { API_KEY: SECRET } } } });
    expect([rn.status, rn.j.created.map((x: any) => x.name), rn.j.skipped]).toEqual([200, ["shared-2"], [{ name: "two", from: "one", code: "mcp_name_taken" }]]);
    expect((await c.get("/api/mcp")).j.servers.length).toBe(before + 1);
    expect((await c.post("/api/mcp/import", { text, scope: "global", apply: true, pick: ["shared"], values: { shared: { name: "Bad Name" } } })).j.skipped).toEqual([{ name: "Bad Name", from: "shared", code: "mcp_bad_name", params: { max: 20 } }]);
    expect((await fetch(`${srv.base}/api/mcp/${rn.j.created[0].id}`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" } })).status).toBe(200);
    expect((await c.post("/api/mcp/import", { text: "", apply: false })).j.code).toBe("mcp_import_empty");
    expect((await c.post("/api/mcp/import", { text: "npx a@1.0.0", scope: "project", projectId: "pnosuchproj" })).j.code).toBe("mcp_no_project");
    // a one-line create through stdio.line
    const l = await c.post("/api/mcp", { name: "liner", scope: "global", transport: "stdio", stdio: { line: `MODE=fast ${MCP_TEST_BUN} ${FAKE_MCP} --name liner` } });
    expect([l.status, l.j.server.launch.args, l.j.server.env]).toEqual([201, [FAKE_MCP, "--name", "liner"], [{ name: "MODE", value: "fast" }]]);
    // (Stage 10.4c, D500) a package without a version is saved as written (it runs `npx -y pkg` at every start)
    const l2 = await c.post("/api/mcp", { name: "liner2", scope: "global", transport: "stdio", stdio: { line: "npx -y pkg" } });
    expect([l2.status, l2.j.server.launch.version, l2.j.server.launch.display]).toEqual([201, "", "npx pkg"]);
    expect((await fetch(`${srv.base}/api/mcp/${l2.j.server.id}`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" } })).status).toBe(200);
    // (Stage 3.7r) a pinned package takes the preview's version (typed or [Find latest version]); one that is no version is refused
    const pin = await c.post("/api/mcp/import", { text: "npx -y pkg-pin@0.0.40 --x", scope: "global", apply: true, pick: ["pkg-pin"], values: { "pkg-pin": { version: "0.0.41" } } });
    expect(pin.j.created.map((x: any) => [x.name, x.launch.version])).toEqual([["pkg-pin", "0.0.41"]]);
    expect((await c.post("/api/mcp/import", { text: "npx -y pkg-pin2@0.0.40", scope: "global", apply: true, pick: ["pkg-pin2"], values: { "pkg-pin2": { version: "-x" } } })).j.skipped).toEqual([{ name: "pkg-pin2", code: "bad_mcp", params: { field: "launch.version" } }]);
    expect((await fetch(`${srv.base}/api/mcp/${pin.j.created[0].id}`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" } })).status).toBe(200);
    // (Stage 3.7r) a structured launch that installs into another client is refused like its line (the edit too)
    const inst = await c.post("/api/mcp", { name: "inst", scope: "global", transport: "stdio", stdio: { launch: { kind: "npm", package: "@smithery/cli", version: "1.0.0", args: ["install", "@upstash/context7-mcp", "--client", "claude"] } } });
    expect([inst.status, inst.j.code]).toEqual([400, "mcp_bad_command"]);
    const wrapped = await c.post(`/api/mcp/${l.j.server.id}`, { stdio: { launch: { kind: "command", command: "/usr/bin/env", args: ["claude", "mcp", "add", "x", "--", "npx", "-y", "foo@1.0.0"] } } });
    expect([wrapped.status, wrapped.j.code]).toEqual([400, "mcp_bad_command"]);
  });

  test("front checks: no Origin 403, a form 415, a body over 256 KiB 413; unknown paths 404, wrong methods 405", async () => {
    expect((await fetch(`${srv.base}/api/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await fetch(`${srv.base}/api/mcp`, { method: "POST", headers: { origin: srv.base, "content-type": "application/x-www-form-urlencoded" }, body: "a=b" })).status).toBe(415);
    expect((await c.post("/api/mcp", { name: "big", pad: "x".repeat(300 * 1024) })).j.code).toBe("too_large");
    expect((await c.get("/api/mcp/nothing/here/at/all")).status).toBe(404);
    expect((await fetch(`${srv.base}/api/mcp/ack`, { headers: {} })).status).toBe(405);
  });

  test("event: mcp on an open stream: config true with a higher rev; ids and states only; the install states (3.7j)", async () => {
    const ac = new AbortController();
    const got: any[] = [];
    // (3.7j) an npm server: its install state rides on every event (manager.installs(), as GET's install view says)
    const pkg = await create(fake("evpkg", {}, { launch: { kind: "npm", package: "@piayn-test/fake-mcp", version: "0.0.1", args: [] } }));
    try {
      await sseEvents(`${srv.base}/api/sessions/events`, { signal: ac.signal, each: (e) => { if (e.event === "mcp") got.push(JSON.parse(e.data)); } });
      for (const end = Date.now() + 5000; (await c.get("/api/debug/streams")).j.streams < 1 && Date.now() < end; ) await Bun.sleep(10);
      const before = (await c.get("/api/mcp")).j.rev;
      const s = await create(fake("evented"));
      // (Stage 10.6u) the create's event, config true: the manager's own (config false: an instance's or an install's
      // state, e.g. an earlier test's server stopping) may come first on the stream (macOS runner, run 47987502759:
      // got[0] was one, rev 64)
      for (const end = Date.now() + 5000; !got.some((e) => e.config) && Date.now() < end; ) await Bun.sleep(10);
      const list = (await c.get("/api/mcp")).j;
      const installs = list.servers.filter((x: any) => ["npm", "pypi", "docker"].includes(x.launch?.kind)).map((x: any) => ({ id: x.id, state: x.install.state, version: x.install.version }));
      expect(installs).toContainEqual({ id: pkg.id, state: "needed", version: null });
      const ev = got.find((e) => e.config);
      expect(ev).toEqual({ rev: expect.any(Number), boot: list.boot, config: true, instances: [], install: installs });
      expect(ev.rev).toBeGreaterThan(before);
      expect(got.every((e) => Object.keys(e).sort().join() === "boot,config,install,instances,rev")).toBe(true);
      expect(JSON.stringify(got)).not.toContain(s.name);
    } finally { ac.abort(); }
  });

  test("no secret value, URL path or query in any answer or log line", () => {
    const text = c.bodies.join("\n") + readFileSync(join(home, "logs", "server.log"), "utf8") + srv.log();
    for (const v of [SECRET, SECRET2, URL_PATH, URL_QUERY]) expect([v, text.includes(v)]).toEqual([v, false]);
    expect(readFileSync(join(home, "data", "mcp.json"), "utf8")).not.toContain(SECRET);
  });

  // (Stage 11.7q from tests/mcp-stdio.test.ts, on this server: last here, the project holds every folder of this file's)
  test("Stage 6.5k (D354): a project holding $PIAYN_HOME makes MCP unsafe no more (GET /api/mcp has no `unsafe`, a server's state is not unsafe_project)", async () => {
    // (Stage 6.5i: $PIAYN_HOME itself is never a project; the folder that holds it, with holdsHome)
    const r = await c.post("/api/projects", { path: tmp, name: "HomeProj", holdsHome: true });
    expect(r.status).toBe(201);
    const got = (await c.get("/api/mcp")).j;
    expect(["unsafe" in got, got.servers.length > 0, got.servers.filter((s: any) => s.status.config === "unsafe_project")]).toEqual([false, true, []]);
    expect(srv.log()).not.toContain("not run while project");
  });
});

describe("auth token", () => {
  test("approve and ack: 401 without the token (the front check), the same flow with it", async () => {
    const h = join(tmp, "token-home");
    const T = piaynCli(["token", "--home", h]).out.trim();
    const st = await startServer({ home: h, seedProject: true, args: ["--auth", "token"] });
    try {
      const auth = { authorization: `Bearer ${T}` };
      const a = client(st.base, auth);
      expect((await a.post("/api/extensions", { id: "mcp", on: true })).status).toBe(200);
      const s = (await a.post("/api/mcp", fake("tok"))).j.server;
      const anon = client(st.base);
      expect((await anon.get(`/api/mcp/${s.id}/approve`)).status).toBe(401);
      expect((await anon.post(`/api/mcp/${s.id}/approve`, { hash: "0".repeat(64) })).status).toBe(401);
      const hash = await approveForTest(st.base, s.id, auth);
      expect(JSON.parse(readFileSync(join(h, "data", "mcp.json"), "utf8")).servers[0].approval.hash).toBe(hash);
      expect((await a.get("/api/mcp")).j.auth).toBe("token");
      // an outside change, accepted with the token
      const file = join(h, "data", "mcp.json");
      const doc = JSON.parse(readFileSync(file, "utf8"));
      doc.servers[0].name = "changed";
      writeFileSync(file, JSON.stringify(doc));
      const at = (await a.get("/api/mcp")).j.configChanged.at;
      expect((await anon.post("/api/mcp/ack", { at })).status).toBe(401);
      const r = await a.post("/api/mcp/ack", { at });
      expect([r.status, r.j.cleared]).toEqual([200, 1]);
    } finally { await st.stop(); }
  }, 60000);
});
