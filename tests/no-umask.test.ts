// piayn leaves the umask alone (Stage 11.3f, D571, the user's decision 2026-12-10: "umask 아예 안건들게"): the server,
// the file helper, the projects' entry script, the language-server and SSH helper installs and the scripts set none, so
// what piayn writes as an ordinary file (a skill, a project's file) takes the login's default mode, as a terminal's
// would; what must stay private (data/, logs/, the lock and key files) gets its 600/700 from the mode it is made with
// (and a chmod), whatever the umask. Run:
//   bun run t tests/no-umask.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { ensureDirs, resolvePaths } from "../src/home.ts";
import { codeOf, scriptCodeOf } from "./helpers/code-of.ts";
import { ROOT, tmpHome } from "./helpers/env.ts";
import { commitSkillRepo, gitHttpRemote, HTTP_BACKEND, type GitHttpRemote } from "./helpers/git-remote.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

const tmp = tmpHome("piayn-no-umask-");
const modeOf = (p: string) => statSync(p).mode & 0o777;
const oct = (m: number) => m.toString(8).padStart(3, "0");

/** Every code and shell file under src/, bin/ and scripts/ (relative to the root). */
function files(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx|mts|js|mjs|cjs|sh)$/.test(e.name)) out.push(relative(ROOT, p));
    }
  };
  for (const d of ["src", "bin", "scripts"]) walk(join(ROOT, d));
  return out.sort();
}
/** process.umask( in code, or a shell's umask command with a mode (in a string of the code, or a shell script). */
const SETS_UMASK = [/\bprocess\s*\.\s*umask\s*\(/, /\bumask\s+0?[0-7]{3}\b/];

describe("no umask anywhere in piayn's code (D571)", () => {
  test("the patterns catch what they are for (comments are not code)", () => {
    expect(["process.umask(0o077);", "x; umask 022; y", "'umask 077; mkdir'", "umask 0022"].map((t) => SETS_UMASK.some((re) => re.test(t)))).toEqual([true, true, true, true]);
    expect(["const umask = 1", "whatever the umask)", "umasked"].map((t) => SETS_UMASK.some((re) => re.test(t)))).toEqual([false, false, false]);
    expect(codeOf("x.ts", "// process.umask(0o077)\nconst a = 1;\n")).not.toContain("umask");
  });

  test("src/, bin/ and scripts/ set no umask: no process.umask( and no shell umask command", () => {
    const found: string[] = [];
    const all = files();
    for (const f of all) {
      const text = readFileSync(join(ROOT, f), "utf8");
      const code = f.endsWith(".sh") ? scriptCodeOf(text) : codeOf(f, text);
      for (const re of SETS_UMASK) if (re.test(code)) found.push(`${f}: ${re}`);
    }
    expect(found).toEqual([]); // a mode that must be private: give it at creation (mode: 0o600 / 0o700) and chmod
    expect(all.length).toBeGreaterThan(300);
  });

  test("the home's folders are made 700 without changing this process's umask", () => {
    const before = process.umask();
    const p = resolvePaths(join(tmp, "dirs"));
    ensureDirs(p);
    expect(oct(process.umask())).toBe(oct(before));
    expect([p.data, p.logs, p.run, p.pgids, p.spill, p.homes].map((d) => [relative(p.root, d), oct(modeOf(d))])).toEqual([p.data, p.logs, p.run, p.pgids, p.spill, p.homes].map((d) => [relative(p.root, d), "700"]));
  });
});

describe.skipIf(!HTTP_BACKEND)("a server under the login's umask (D571)", () => {
  const home = join(tmp, "home");
  const um = process.umask(); // (the test's own: the server is started with it)
  let s: Srv, c: Client, remote: GitHttpRemote;
  beforeAll(async () => {
    remote = gitHttpRemote(join(tmp, "remote"), null);
    commitSkillRepo(remote, "o/r", {
      "skills/alpha/SKILL.md": "---\nname: alpha\ndescription: the alpha skill\n---\nbody\n",
      "skills/alpha/run.sh": { text: "#!/bin/sh\necho hi\n", exec: true },
      "skills/alpha/ref/notes.md": "notes",
    });
    s = await startServer({ home });
    c = client(s.base);
  }, 60_000);
  afterAll(async () => { await s?.stop(); remote?.stop(); });

  test("the server keeps its umask: a git skill's files and folders take it (644/755 less the umask); data/, logs/ and the lock stay 700/600", async () => {
    expect((await c.post("/api/extensions", { id: "skills-install", on: true })).status).toBe(200);
    const p = await c.post("/api/skills/preview", { source: `${remote.base}o/r.git` });
    expect(p.status).toBe(200);
    expect(await c.post("/api/skills/install", { previewId: p.j.previewId, pick: ["alpha"] })).toMatchObject({ status: 200, j: { ok: true } });
    await waitLog(s, "skills: installed alpha from");
    const a = join(home, "skills", "alpha");
    expect([["SKILL.md"], ["ref/notes.md"], ["run.sh"], ["."], ["ref"]].map(([f]) => [f, oct(modeOf(join(a, f!)))])).toEqual([
      ["SKILL.md", oct(0o644 & ~um)], ["ref/notes.md", oct(0o644 & ~um)], ["run.sh", oct(0o755 & ~um)], [".", oct(0o755 & ~um)], ["ref", oct(0o755 & ~um)],
    ]);
    // what is private stays so by the mode it is made with, not by a umask
    const priv = [["data", 0o700], ["logs", 0o700], ["data/run", 0o700], ["data/skill-lock.json", 0o600], ["logs/server.log", 0o600]] as const;
    expect(priv.map(([f]) => [f, oct(modeOf(join(home, f)))])).toEqual(priv.map(([f, m]) => [f, oct(m)]));
  }, 30_000);
});
