// The session's Archify folder (Stage 3.8p, D156; Stage 3.8r, D158; src/features/archify.ts): the archify tool makes
// <root>/.piayn/archify/<id> in the sandbox with .piayn/archify/.gitignore ("*": git status stays clean), one per
// session; deleting a session removes its folder (inside the sandbox: a planted link does not reach outside) and leaves
// the others. No prompt section names the folder: two sessions of a project get the same system prompt (the provider's
// shared prompt-cache prefix), a fork too. Stub server, real sandbox. Run: bun test tests/archify-folder.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools, waitReply } from "./helpers/http.ts";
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
  const ask = async (id: string, text: string, want: string) => { await c.post(`/api/sessions/${id}/messages`, { text }); return (await waitReply(c, id, want)).text; };
  /**
   * A call that makes the folder (its candidate is not a diagram: finalize fails, the folder and the file stay), in the
   * user's /skill:archify message (Stage 3.9h, D170: the tool runs only then; the system prompt stays the same).
   */
  const touch = async (id: string) => (await runTools(c, id, `/skill:archify STUB_TOOL:archify ${JSON.stringify({ type: "workflow", name: "probe", candidate: "{}" })}`, 60_000))[0];

  test("no prompt section names it: two sessions (and a fork) of a project get the same system prompt", async () => {
    const a = await newSession(), b = await newSession();
    expect(await ask(a, "STUB_SECTION:archify_output", "archify_output=")).toBe("archify_output=(none)");
    const ha = await ask(a, "STUB_SYSTEM", "system="), hb = await ask(b, "STUB_SYSTEM", "system=");
    expect(ha).toMatch(/^system=[0-9a-f]{16}$/);
    expect(hb).toBe(ha);
    await touch(a); // (the folder exists now: still nothing in the prompt)
    expect(await ask(a, "STUB_SYSTEM", "system=")).toBe(ha);
    const st = (await c.get(`/api/sessions/${a}/state`)).j;
    const entryId = [...st.items].reverse().find((x: any) => x.type === "user" && x.text === "STUB_SYSTEM").entryId;
    const f = await c.post(`/api/sessions/${a}/resend`, { entryId });
    expect(f.status).toBe(201);
    expect((await waitReply(c, String(f.j.id), "system=")).text).toBe(ha);
  }, 60000);

  test("made by the tool with a .gitignore of *, one per session; git status stays clean", async () => {
    const a = await newSession(), b = await newSession();
    await touch(a); await touch(b);
    const da = join(P, ".piayn", "archify", a), db = join(P, ".piayn", "archify", b);
    expect([readFileSync(join(da, "probe", "candidate.json"), "utf8"), existsSync(db), readFileSync(join(P, ".piayn", "archify", ".gitignore"), "utf8")]).toEqual(["{}", true, "*\n"]);
    expect(git("status", "--porcelain")).toBe("");
  }, 60000);

  test("deleting a session removes its folder only, inside the sandbox (a link in it keeps its target)", async () => {
    const a = await newSession(), b = await newSession();
    await touch(a); await touch(b);
    const da = join(P, ".piayn", "archify", a), db = join(P, ".piayn", "archify", b);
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
  }, 60000);
});
