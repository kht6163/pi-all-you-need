// GET /api/system-files (Stage 11.1l; D564's files, src/features/system-files.ts): which SYSTEM.md / APPEND_SYSTEM.md
// are in use, where, whether cut — never the text. The global ones alone, a project's winning per name, the switch off,
// an SSH project (a stand-in remote side: its host's files, then the global ones; a failing host: the global ones), 404.
// Run: bun run t tests/system-files-api.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { systemFilesAnswer } from "../src/features/system-files.ts";
import { createSystemFiles, SYSTEM_FILE_MAX } from "../src/system-files.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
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
});
