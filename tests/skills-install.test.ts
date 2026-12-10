// Skill installs over HTTP (Stage 11.1c, D560): the switch "skills-install" (off by default: 409 skills_install_off,
// nothing run), POST /api/skills/preview and /api/skills/install against the loopback git-http-backend (NO_SKILLS: a
// test server fetches from loopback addresses only), always into $PIAYN_HOME/skills.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpHome } from "./helpers/env.ts";
import { commitSkillRepo, gitHttpRemote, HTTP_BACKEND, type GitHttpRemote } from "./helpers/git-remote.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

const tmp = tmpHome("piayn-skills-install-");
const home = join(tmp, "home");

describe.skipIf(!HTTP_BACKEND)("skill installs over HTTP", () => {
  let s: Srv, c: Client, remote: GitHttpRemote;
  beforeAll(async () => {
    remote = gitHttpRemote(join(tmp, "remote"), null);
    commitSkillRepo(remote, "o/r", { "skills/alpha/SKILL.md": "---\nname: alpha\ndescription: the alpha skill\n---\nbody\n", "skills/alpha/x.sh": { text: "echo\n", exec: true } });
    s = await startServer({ home });
    c = client(s.base);
  }, 60_000);
  afterAll(async () => { await s?.stop(); remote?.stop(); });

  test("off by default (409 skills_install_off, no git run); on: preview, install into $PIAYN_HOME/skills, 409 skill_exists, refusals", async () => {
    const url = `${remote.base}o/r.git`;
    expect((await c.get("/api/extensions")).j.extensions.find((e: any) => e.id === "skills-install")).toEqual({ id: "skills-install", on: false, default: false, set: false });
    expect(await c.post("/api/skills/preview", { source: url })).toMatchObject({ status: 409, j: { code: "skills_install_off" } });
    expect(await c.post("/api/skills/install", { previewId: "x", pick: ["alpha"] })).toMatchObject({ status: 409, j: { code: "skills_install_off" } });
    expect(remote.requests).toEqual([]);
    expect(existsSync(join(home, "data", "skills"))).toBe(false);
    expect((await c.post("/api/extensions", { id: "skills-install", on: true })).status).toBe(200);
    expect((await c.get("/api/skills/preview")).status).toBe(405);
    expect(await c.post("/api/skills/preview", [])).toMatchObject({ status: 400, j: { code: "bad_skill_request" } });
    for (const [source, reason] of [["file:///etc", "scheme"], ["https://93.184.216.34/o/r.git", "address"], ["git@github.com:o/r.git", "scheme"]] as const) {
      expect([source, await c.post("/api/skills/preview", { source })]).toMatchObject([source, { status: 400, j: { code: "skill_source_refused", params: { reason } } }]);
    }
    const p = await c.post("/api/skills/preview", { source: url });
    expect(p.status).toBe(200);
    expect(p.j.skills.map((x: any) => [x.name, x.executables])).toEqual([["alpha", ["x.sh"]]]);
    const i = await c.post("/api/skills/install", { previewId: p.j.previewId, pick: ["alpha"] });
    expect(i).toMatchObject({ status: 200, j: { ok: true, installed: [{ id: "git:alpha", name: "alpha" }] } });
    expect(readdirSync(join(home, "skills"))).toEqual(["alpha"]);
    expect(readFileSync(join(home, "skills", "alpha", "SKILL.md"), "utf8")).toContain("the alpha skill");
    const p2 = await c.post("/api/skills/preview", { source: url });
    expect(await c.post("/api/skills/install", { previewId: p2.j.previewId, pick: ["alpha"] })).toMatchObject({ status: 409, j: { code: "skill_exists", params: { name: "alpha", by: "git" } } });
    expect(await c.post("/api/skills/install", { previewId: "nope", pick: ["alpha"] })).toMatchObject({ status: 404, j: { code: "skill_preview_gone" } });
    expect(remote.requests.filter((r) => r.auth !== "")).toEqual([]);
    await waitLog(s, "skills: installed alpha from");
  }, 30_000);
});
