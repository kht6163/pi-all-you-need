// The session's Archify folder (Stage 3.8p, D156, src/features/archify.ts): the archify_output prompt section names
// <root>/.piayn/archify/<id>, made in the sandbox with .piayn/archify/.gitignore ("*": git status stays clean), one per
// session; deleting a session removes its folder (inside the sandbox: a planted link does not reach outside) and
// leaves the others; the switch off: no section. Stub server, real sandbox. Run: bun test tests/archify-folder.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, waitReply } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-archify-folder-");
const P = join(tmp, "proj"), OUT = join(tmp, "outside");
const git = (...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: P, env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: tmp, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
  return r.stdout.toString();
};

describe("the session's Archify folder", () => {
  let s: Srv, c: ReturnType<typeof client>, pid = "";
  beforeAll(async () => {
    mkdirSync(P, { recursive: true });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "keep.txt"), "outside\n");
    writeFileSync(join(P, "a.txt"), "a\n");
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "init");
    s = await startServer({ home: join(tmp, "home"), env: { HOME: join(tmp, "fake-home") } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
  });
  afterAll(() => s?.stop());
  const newSession = async () => String((await c.post("/api/sessions", { projectId: pid })).j.id);
  const section = async (id: string) => {
    await c.post(`/api/sessions/${id}/messages`, { text: "STUB_SECTION:archify_output" });
    return (await waitReply(c, id, "archify_output=")).text;
  };

  test("named in the prompt, made with a .gitignore of *, one per session; git status stays clean", async () => {
    const a = await newSession(), b = await newSession();
    const ta = await section(a), tb = await section(b);
    const da = join(P, ".piayn", "archify", a), db = join(P, ".piayn", "archify", b);
    expect(ta).toContain(`archify_output=${da}\nThis session's Archify folder`);
    expect(tb).toContain(`archify_output=${db}\n`);
    expect([existsSync(da), existsSync(db), readFileSync(join(P, ".piayn", "archify", ".gitignore"), "utf8")]).toEqual([true, true, "*\n"]);
    writeFileSync(join(da, "d.html"), "<p>x</p>");
    expect(git("status", "--porcelain")).toBe("");
  }, 30000);

  test("deleting a session removes its folder only, inside the sandbox (a link in it keeps its target)", async () => {
    const a = await newSession(), b = await newSession();
    await section(a); await section(b);
    const da = join(P, ".piayn", "archify", a), db = join(P, ".piayn", "archify", b);
    mkdirSync(join(da, "flow-x"), { recursive: true });
    writeFileSync(join(da, "flow-x", "x.html"), "<p>x</p>");
    symlinkSync(OUT, join(da, "out-link"));
    expect((await c.post(`/api/sessions/${a}/delete`, {})).status).toBe(200);
    expect(existsSync(da)).toBe(false);
    expect(existsSync(db)).toBe(true);
    expect(readFileSync(join(OUT, "keep.txt"), "utf8")).toBe("outside\n");
    expect(s.log()).toContain(`archify folder of session ${a} removed (session deleted)`);
    // a session that never had a folder: nothing to remove, no error
    const n = await newSession();
    expect((await c.post(`/api/sessions/${n}/delete`, {})).status).toBe(200);
    expect(s.log()).not.toContain(`archify folder of session ${n}`);
  }, 30000);

  test("the archify switch off: no section (and no folder made); on again: back", async () => {
    expect((await c.post("/api/extensions", { id: "archify", on: false })).status).toBe(200);
    const a = await newSession();
    expect(await section(a)).toContain("archify_output=(none)");
    expect(existsSync(join(P, ".piayn", "archify", a))).toBe(false);
    expect((await c.post("/api/extensions", { id: "archify", on: null })).status).toBe(200);
    expect(await section(a)).toContain(`archify_output=${join(P, ".piayn", "archify", a)}`);
  }, 30000);
});
