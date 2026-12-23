// GET /api/system-files (Stage 11.1l; D564's files, src/features/system-files.ts): which SYSTEM.md / APPEND_SYSTEM.md
// are in use, where, whether cut — never the text. The global ones alone, a project's winning per name, the switch off,
// an SSH project (a stand-in remote side: its host's files, then the global ones; a failing host: the global ones), 404.
// (Stage 12.5h, D646) GET / PUT /api/system-files/file: the global file and a project's own written, kept mode, removed
// by blank text, a stale version 409, over 64 KB 413 / locked, a secret in the file (locked, 409) or the text (400), a
// link (the file, the .piayn folder) refused and not followed, no Origin 403. (Stage 12.5i, D647) an SSH project's file
// through its stand-in host side (the helper's own checks: tests/system-files.test.ts, end to end tests/ssh-remote.test.ts):
// the host's path, masked, saved there; the host not reached: its ssh_* refusal; the helper failing otherwise: 500.
// Run: bun run t tests/system-files-api.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { registerSystemFileRoutes, systemFilesAnswer } from "../src/features/system-files.ts";
import { createSystemFiles, SYSTEM_FILE_MAX } from "../src/system-files.ts";
import { createHash } from "node:crypto";
import { refuse } from "../src/refusal.ts";
import { SshError } from "../src/ssh/errors.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-sysu-");
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

describe("over HTTP", () => {
  const home = join(tmp, "home"), root = join(tmp, "proj");
  let s: Srv, c: Client, pid = "";
  beforeAll(async () => {
    mkdirSync(root, { recursive: true });
    s = await startServer({ home });
    c = client(s.base);
    const r = await c.post("/api/projects", { path: root });
    expect(r.status).toBe(201);
    pid = String(r.j.project?.id ?? r.j.id);
  }, 40000);
  afterAll(async () => { await s?.stop(); }, 20000);

  test("none, the global ones alone, the project's winning per name, the cut one, the switch off, 404", async () => {
    expect((await c.get("/api/system-files")).j).toEqual({ enabled: true, system: null, append: null });
    put(join(home, "SYSTEM.md"), "global system");
    put(join(home, "APPEND_SYSTEM.md"), "global append");
    const g = { system: { scope: "global", path: join(home, "SYSTEM.md"), truncated: false }, append: { scope: "global", path: join(home, "APPEND_SYSTEM.md"), truncated: false } };
    const all = await c.get("/api/system-files");
    expect(all.j).toEqual({ enabled: true, ...g });
    expect(JSON.stringify(all.j)).not.toContain("global system"); // the text is never sent
    expect((await c.get(`/api/system-files?project=${pid}`)).j).toEqual({ enabled: true, project: pid, ...g });
    put(join(root, ".piayn", "SYSTEM.md"), "x".repeat(SYSTEM_FILE_MAX + 10));
    expect((await c.get(`/api/system-files?project=${pid}`)).j).toEqual({ enabled: true, project: pid, system: { scope: "project", path: join(root, ".piayn", "SYSTEM.md"), truncated: true }, append: g.append });
    expect((await c.get("/api/system-files")).j).toEqual({ enabled: true, ...g }); // the global view: not the project's
    expect((await c.post("/api/extensions", { id: "system-files", on: false })).status).toBe(200);
    try {
      expect((await c.get(`/api/system-files?project=${pid}`)).j).toEqual({ enabled: false, project: pid, system: null, append: null });
      expect((await c.get("/api/system-files")).j).toEqual({ enabled: false, system: null, append: null });
    } finally { expect((await c.post("/api/extensions", { id: "system-files", on: null })).status).toBe(200); }
    for (const q of ["pzzzzzzzzzz", "../x"]) {
      const r = await c.get(`/api/system-files?project=${encodeURIComponent(q)}`);
      expect([r.status, r.j.code]).toEqual([404, "no_such_project"]);
    }
    expect((await c.post("/api/system-files", {})).status).toBe(405);
  }, 30000);

  test("(12.5h) edit: write, keep the mode, remove, 409 on a stale version, 413, secrets, links, Origin", async () => {
    await maskingOn(s);
    const F = "/api/system-files/file";
    const addProject = async (path: string) => { const r = await c.post("/api/projects", { path }); expect(r.status).toBe(201); return String(r.j.project?.id ?? r.j.id); };
    const putF = (q: string, body: unknown, headers: Record<string, string> = { origin: s.base, "content-type": "application/json" }) =>
      c.call(`${F}?${q}`, { method: "PUT", headers, body: JSON.stringify(body) });
    // the global file (written by the test above, set 640): saved over with its mode kept
    const gp = join(home, "APPEND_SYSTEM.md");
    chmodSync(gp, 0o640);
    const g0 = (await c.get(`${F}?kind=append`)).j;
    expect(g0).toEqual({ kind: "append", scope: "global", path: gp, exists: true, text: "global append", version: expect.stringMatching(/^[0-9a-f]{16}$/) });
    const g1 = await putF("kind=append", { text: "Edited append.", version: g0.version });
    expect([g1.status, g1.j.text, g1.j.exists]).toEqual([200, "Edited append.", true]);
    expect([readFileSync(gp, "utf8"), statSync(gp).mode & 0o777]).toEqual(["Edited append.", 0o640]);
    const stale = await putF("kind=append", { text: "x", version: g0.version });
    expect([stale.status, stale.j.code, readFileSync(gp, "utf8")]).toEqual([409, "system_file_changed", "Edited append."]);
    const gone = await putF("kind=append", { text: " \n ", version: g1.j.version });
    expect([gone.status, gone.j.exists, gone.j.version, existsSync(gp)]).toEqual([200, false, "", false]);
    // no Origin: refused by fetch()'s checks for every write, nothing made
    expect((await putF("kind=append", { text: "no origin", version: "" }, { "content-type": "application/json" })).status).toBe(403);
    expect(existsSync(gp)).toBe(false);
    // a new global file: 600; the stand-in version "" is "none there"
    expect((await putF("kind=append", { text: "New.", version: "" })).status).toBe(200);
    expect(statSync(gp).mode & 0o777).toBe(0o600);
    // a project's own file, also while it uses the global one; made with its .piayn folder when missing (644 here)
    const proot = join(tmp, "proj2");
    mkdirSync(proot, { recursive: true });
    const p2 = await addProject(proot);
    const pf = join(proot, ".piayn", "SYSTEM.md");
    expect((await c.get(`${F}?kind=system&project=${p2}`)).j).toEqual({ kind: "system", scope: "project", path: pf, exists: false, text: "", version: "" });
    expect((await putF(`kind=system&project=${p2}`, { text: "Project words.", version: "" })).status).toBe(200);
    expect([readFileSync(pf, "utf8"), statSync(pf).mode & 0o777 & ~0o022]).toEqual(["Project words.", 0o644]);
    expect((await c.get(`/api/system-files?project=${p2}`)).j.system).toEqual({ scope: "project", path: pf, truncated: false });
    const v = (await c.get(`${F}?kind=system&project=${p2}`)).j.version;
    // over 64 KB: the text refused; a file over it is locked (no text sent)
    const big = await putF(`kind=system&project=${p2}`, { text: "y".repeat(SYSTEM_FILE_MAX + 1), version: v });
    expect([big.status, big.j.code, readFileSync(pf, "utf8")]).toEqual([413, "system_file_too_large", "Project words."]);
    put(join(proot, ".piayn", "APPEND_SYSTEM.md"), "z".repeat(SYSTEM_FILE_MAX + 5));
    const bigFile = (await c.get(`${F}?kind=append&project=${p2}`)).j;
    expect([bigFile.locked, bigFile.text, bigFile.exists]).toEqual(["too_large", "", true]);
    expect((await putF(`kind=append&project=${p2}`, { text: "short", version: bigFile.version })).j.code).toBe("system_file_too_large");
    // a secret value in the file: sent masked and locked, never saved over (the masks would replace the real value)
    const token = ["gh", "p_", "Ab1".repeat(12)].join("");
    put(pf, `Use ${token} here.`);
    const sec = (await c.get(`${F}?kind=system&project=${p2}`)).j;
    expect([sec.locked, sec.text.includes(token), sec.text.startsWith("Use ")]).toEqual(["secret", false, true]);
    const over = await putF(`kind=system&project=${p2}`, { text: sec.text, version: sec.version });
    expect([over.status, over.j.code, readFileSync(pf, "utf8")]).toEqual([409, "system_file_secret", `Use ${token} here.`]);
    put(pf, "plain");
    const pv = (await c.get(`${F}?kind=system&project=${p2}`)).j.version;
    const withSecret = await putF(`kind=system&project=${p2}`, { text: `key ${token}`, version: pv });
    expect([withSecret.status, withSecret.j.code, readFileSync(pf, "utf8")]).toEqual([400, "system_file_secret_text", "plain"]);
    expect(JSON.stringify(withSecret.j)).not.toContain(token);
    // a link: the file a link to a file outside (locked, refused, the target unchanged); the .piayn folder a link out
    const outside = join(tmp, "outside.md");
    put(outside, "outside");
    rmSync(join(proot, ".piayn", "APPEND_SYSTEM.md"));
    symlinkSync(outside, join(proot, ".piayn", "APPEND_SYSTEM.md"));
    const ln = (await c.get(`${F}?kind=append&project=${p2}`)).j;
    expect([ln.locked, ln.text]).toEqual(["not_regular", ""]);
    const lnPut = await putF(`kind=append&project=${p2}`, { text: "over the link", version: "" });
    expect([lnPut.status, lnPut.j.code, readFileSync(outside, "utf8")]).toEqual([409, "system_file_not_regular", "outside"]);
    const proot3 = join(tmp, "proj3"), out3 = join(tmp, "out3");
    mkdirSync(proot3, { recursive: true }); mkdirSync(out3, { recursive: true });
    symlinkSync(out3, join(proot3, ".piayn"));
    const p3 = await addProject(proot3);
    const dirPut = await putF(`kind=system&project=${p3}`, { text: "via a linked folder", version: "" });
    expect([dirPut.status, dirPut.j.code, existsSync(join(out3, "SYSTEM.md"))]).toEqual([409, "system_file_not_regular", false]);
    // bad requests
    expect((await c.get(`${F}?kind=other`)).j.code).toBe("bad_system_file");
    expect((await putF("kind=system", { text: 1, version: "" })).j.code).toBe("bad_system_file");
    expect((await c.get(`${F}?kind=system&project=pzzzzzzzzzz`)).j.code).toBe("no_such_project");
    expect((await c.post(`${F}?kind=system`, {})).status).toBe(405);
  }, 30000);
});

describe("an SSH project (a stand-in remote side)", () => {
  const home = join(tmp, "home-r");
  const files = createSystemFiles(home);
  const p = { id: "premote0001", path: "/srv/app", host: "h1" } as any;
  const logs: string[] = [];
  const d = (remote: any) => ({ files, enabled: () => true, remote, log: (l: unknown) => { logs.push(String(l)); } });
  test("the host's file of a name, else this server's; a host that fails: the global ones and a log line", async () => {
    put(join(home, "SYSTEM.md"), "g");
    put(join(home, "APPEND_SYSTEM.md"), "g");
    const host = async (q: { path: string }) => ({ system: { scope: "project" as const, path: `${q.path}/.piayn/SYSTEM.md`, text: "host", truncated: false } });
    expect(await systemFilesAnswer(p, d(host))).toEqual({ enabled: true, project: p.id, system: { scope: "project", path: "/srv/app/.piayn/SYSTEM.md", truncated: false }, append: { scope: "global", path: join(home, "APPEND_SYSTEM.md"), truncated: false } });
    const down = async () => { throw new Error("host down"); };
    expect(await systemFilesAnswer(p, d(down))).toEqual({ enabled: true, project: p.id, system: { scope: "global", path: join(home, "SYSTEM.md"), truncated: false }, append: { scope: "global", path: join(home, "APPEND_SYSTEM.md"), truncated: false } });
    expect(logs.join("\n")).toContain("host down");
    expect((await systemFilesAnswer(p, d(() => undefined))).system?.scope).toBe("global"); // no SSH side
  });
  test("(12.5i) its file edited on its host: the host's path and file, masked; the host not reached: ssh_*; the helper failing: 500", async () => {
    maskingOn();
    const routes = new Map<string, any>();
    const json = (status: number, body: unknown) => Response.json(body, { status });
    const token = ["gh", "p_", "Zx9".repeat(12)].join("");
    let raw: Buffer | undefined = Buffer.from("Host words.");
    let fail: unknown;
    const saved: [string, string][] = [];
    const ver = () => (raw ? createHash("sha256").update(raw).digest("hex").slice(0, 16) : "");
    const now = () => (raw ? { state: "file" as const, raw, version: ver() } : { state: "none" as const });
    const io = (kind: string) => ({
      path: `/srv/app/.piayn/${kind === "system" ? "SYSTEM.md" : "APPEND_SYSTEM.md"}`,
      read: async () => { if (fail) throw fail; return now(); },
      save: async (text: string, version: string) => { if (fail) throw fail; if (version !== ver()) return { refused: "changed" as const }; saved.push([text, version]); raw = text.trim() ? Buffer.from(text) : undefined; return now(); },
    });
    const events: [string, string][] = [];
    registerSystemFileRoutes({ route: (path: any, _o: any, h: any) => { routes.set(String(path), h); }, json, log: () => {}, projects: { get: (id: string) => (id === p.id ? p : undefined) }, files, enabled: () => true, remote: () => undefined, remoteFile: (_p: any, k: any) => io(k), notify: (d: string, e: string) => { events.push([d, e]); } });
    const h = routes.get("/api/system-files/file");
    const call = async (method: string, body?: unknown) => {
      const url = new URL(`http://x/api/system-files/file?kind=system&project=${p.id}`);
      const r: Response = await h({ req: new Request(url, { method }), url, smallJson: async () => ({ body }) });
      return { status: r.status, j: await r.json() };
    };
    const g = await call("GET");
    expect(g).toEqual({ status: 200, j: { kind: "system", scope: "project", path: "/srv/app/.piayn/SYSTEM.md", exists: true, text: "Host words.", version: ver() } });
    const s1 = await call("PUT", { text: "New host words.", version: g.j.version });
    expect([s1.status, s1.j.text, saved]).toEqual([200, "New host words.", [["New host words.", g.j.version]]]);
    expect((await call("PUT", { text: "x", version: g.j.version })).j.code).toBe("system_file_changed"); // stale (checked here first)
    // (12.5j) the save told every stream (no text, no path); a refused one did not
    expect(events).toEqual([[JSON.stringify({ project: p.id, kind: "system" }), "system-files"]]);
    raw = Buffer.from(`Use ${token}.`);
    const sec = await call("GET");
    expect([sec.j.locked, sec.j.text.includes(token)]).toEqual(["secret", false]);
    expect([(await call("PUT", { text: "over", version: sec.j.version })).j.code, saved.length]).toEqual(["system_file_secret", 1]);
    fail = refuse(SshError, "ssh_unreachable", "the host cannot be reached");
    const down = await call("GET");
    expect([down.status, down.j.code]).toEqual([(fail as any).status, "ssh_unreachable"]);
    expect(down.status).toBeGreaterThanOrEqual(400);
    fail = Object.assign(new Error(`permission_denied: EACCES ${token}`), { code: "permission_denied" });
    const io500 = await call("PUT", { text: "x", version: "" });
    expect([io500.status, io500.j.code, JSON.stringify(io500.j).includes(token)]).toEqual([500, "system_file_io", false]);
  });
});
