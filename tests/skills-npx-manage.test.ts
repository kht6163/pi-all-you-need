// (Stage 11.1g, D562) Skills added with the npx skills CLI, with the fake CLI only (tests/fixtures/fake-skills-cli.mjs, a
// copy with its fake-config.json beside it; never the real CLI, GitHub, skills.sh or npm): src/skills/npx.ts's preview,
// install and manager (the run's result judged: time, output, size, exit code; the limits after an add; strays), and over
// HTTP src/features/skills-npx.ts's routes with the install track's check, update, roll back and remove routes — the
// switch, the job lock, 409 skill_exists / skill_modified / skill_busy / skill_no_rollback, GET /api/skills's `cli` and
// npx rows. A test server never finds the real CLI: PIAYN_STUB=1 with PIAYN_SKILLS_CLI=off (NO_SKILLS) unless a test
// gives its fake.
// Run: bun run t tests/skills-npx-manage.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findSkillsCli } from "../src/skills/cli-pin.ts";
import { tidySkillsFolder } from "../src/skills/extract.ts";
import { SkillError, skillJob } from "../src/skills/job.ts";
import { registerSkillManager, skillManager } from "../src/skills/managers.ts";
import { createNpxSkills, folderRefused } from "../src/skills/npx.ts";
import { RunMark } from "../src/run-mark.ts";
import { readNpxLock } from "../src/skills/npx-lock.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { serverEnv, startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();

const FAKE = join(import.meta.dir, "fixtures", "fake-skills-cli.mjs");
const tmp = tmpHome("piayn-skills-npx-manage-");
let n = 0;

/** A piayn home, a fake CLI copy and its config (setConfig rewrites it), a repository o/r of alpha, beta, gamma (gamma holds a link). */
function setup(cfg: Record<string, unknown> = {}) {
  const t = join(tmp, `t${++n}`);
  const home = join(t, "home"), cliDir = join(t, "cli"), repos = join(t, "repos"), log = join(t, "log.jsonl");
  mkdirSync(home, { recursive: true });
  mkdirSync(cliDir, { recursive: true });
  for (const s of ["alpha", "beta", "gamma"]) {
    mkdirSync(join(repos, "o__r", "skills", s), { recursive: true });
    writeFileSync(join(repos, "o__r", "skills", s, "SKILL.md"), `---\nname: ${s}\ndescription: the ${s} skill\n---\nbody\n`);
  }
  symlinkSync("/etc/hostname", join(repos, "o__r", "skills", "gamma", "link"));
  const cli = join(cliDir, "cli.mjs");
  copyFileSync(FAKE, cli);
  const setConfig = (c: Record<string, unknown>) => writeFileSync(join(cliDir, "fake-config.json"), JSON.stringify({ log, repos, ...c }));
  setConfig(cfg);
  const runs = (): { argv: string[] }[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  return { t, home, cli, log, runs, setConfig };
}

/** createNpxSkills over a setup, the switch as `state.on`; errors as "<status> <code>". */
function npxOf(s: ReturnType<typeof setup>, limits?: Record<string, number>) {
  const state = { on: true };
  const lines: string[] = [];
  const x = createNpxSkills({ home: s.home, env: { PATH: process.env.PATH, PIAYN_STUB: "1", PIAYN_SKILLS_CLI: s.cli }, mark: new RunMark(), kind: "npx", on: () => state.on, log: (l) => lines.push(l), ...(limits ? { limits } : {}) });
  return { x, state, lines };
}
const why = async (f: () => Promise<unknown>): Promise<string> => {
  try { await f(); return "ok"; } catch (e) { return e instanceof SkillError ? `${e.status} ${e.code}` : `not a SkillError: ${e}`; }
};
const errOf = async (f: () => Promise<unknown>): Promise<SkillError> => {
  try { await f(); } catch (e) { if (e instanceof SkillError) return e; throw e; }
  throw new Error("no error");
};

describe("src/skills/npx.ts with the fake CLI", () => {
  test("preview, install, list, check, update (modified: 409, force: a backup), remove; no roll back; refusals are SkillErrors", async () => {
    const s = setup({ outdated: ["alpha"] });
    const { x, state, lines } = npxOf(s);
    expect(await why(() => x.preview("git@github.com:o/r.git"))).toBe("400 skill_source_refused");
    const pv = await x.preview("o/r");
    expect(pv).toEqual({ previewId: expect.stringMatching(/^[0-9a-f]{32}$/), source: "https://github.com/o/r", skills: [{ name: "alpha", description: "the alpha skill" }, { name: "beta", description: "the beta skill" }, { name: "gamma", description: "the gamma skill" }] });
    expect(await why(() => x.install(pv.previewId, ["zeta"], false))).toBe("400 bad_skill_pick");
    expect(await why(() => x.install(pv.previewId, ["-g"], false))).toBe("400 bad_skill_pick");
    expect(await why(() => x.install("nope", ["alpha"], false))).toBe("404 skill_preview_gone");
    const done = await x.install(pv.previewId, ["alpha", "beta"], false);
    expect(done).toEqual({ installed: [{ id: "npx:alpha", name: "alpha", path: join(s.home, "skills", "alpha") }, { id: "npx:beta", name: "beta", path: join(s.home, "skills", "beta") }] });
    expect(await why(() => x.install(pv.previewId, ["alpha"], false))).toBe("404 skill_preview_gone"); // (used)
    const rec = JSON.parse(readFileSync(join(s.home, "data", "skills", "npx.json"), "utf8"));
    expect(Object.keys(rec.skills)).toEqual(["alpha", "beta"]);
    expect(rec.skills.alpha).toEqual({ hash: expect.stringMatching(/^[0-9a-f]{64}$/), files: { "SKILL.md": expect.stringMatching(/^f:[0-9a-f]{64}$/) }, at: expect.any(Number) });

    expect(x.manager.list()).toEqual([
      { kind: "npx", id: "npx:alpha", name: "alpha", source: "o/r", commit: "a".repeat(40), short: "a".repeat(12), modified: false, installedAt: expect.any(Number), updatedAt: expect.any(Number) },
      { kind: "npx", id: "npx:beta", name: "beta", source: "o/r", commit: "a".repeat(40), short: "a".repeat(12), modified: false, installedAt: expect.any(Number), updatedAt: expect.any(Number) },
    ]);
    expect(x.manager.rollback).toBeUndefined();
    expect(await x.manager.check()).toEqual([{ id: "npx:alpha", update: {} }, { id: "npx:beta" }]);
    expect(x.manager.list()[0]!.update).toEqual({ at: expect.any(Number) });

    writeFileSync(join(s.home, "skills", "alpha", "SKILL.md"), "changed by hand\n");
    expect(x.manager.list()[0]!.modified).toBe(true);
    const mod = await errOf(() => x.manager.update("alpha", {}));
    expect([mod.status, mod.code, mod.params]).toEqual([409, "skill_modified", { name: "alpha", files: ["SKILL.md"] }]);
    const up = await x.manager.update("alpha", { force: true });
    expect(up).toEqual({ id: "npx:alpha", from: "a".repeat(40), to: "b".repeat(40), changed: true });
    const backups = readdirSync(join(s.home, "data", "skills", "backup"));
    expect(backups.length).toBe(1);
    expect(readFileSync(join(s.home, "data", "skills", "backup", backups[0]!, "SKILL.md"), "utf8")).toBe("changed by hand\n");
    expect(x.manager.list()[0]).toMatchObject({ modified: false, commit: "b".repeat(40) });
    expect(x.manager.list()[0]!.update).toBeUndefined();

    expect(await why(() => x.manager.update("nope", {}))).toBe("404 no_such_skill");
    expect(await why(() => x.manager.remove("nope"))).toBe("404 no_such_skill");
    state.on = false;
    expect(await why(() => x.manager.remove("beta"))).toBe("409 skills_install_off");
    expect(await why(() => x.manager.update("beta", {}))).toBe("409 skills_install_off");
    expect(await why(() => x.manager.check())).toBe("409 skills_install_off");
    expect(x.cliState()).toEqual({ state: "off" });
    state.on = true;
    expect(x.cliState()).toEqual({ state: "ready", version: "stub" });
    await x.manager.remove("beta");
    expect(readdirSync(join(s.home, "skills"))).toEqual(["alpha"]);
    expect(Object.keys(JSON.parse(readFileSync(join(s.home, "data", "skills", "npx.json"), "utf8")).skills)).toEqual(["alpha"]);
    const lock = readNpxLock(join(s.home, "data", "skills", "npx-home"));
    expect(lock.ok && Object.keys(lock.lock.skills)).toEqual(["alpha"]);
    expect(lines.filter((l) => /installed|updated|removed/.test(l)).length).toBe(4);

    expect(s.runs().map((r) => r.argv.slice(0, 2).join(" "))).toEqual(["add https://github.com/o/r", "add https://github.com/o/r", "check -g", "update -g", "remove -g"]);
  }, 60_000);

  test("after an add each pick is held to the git install's limits: a skill with a link is removed again (413 skill_too_large {name, what})", async () => {
    const s = setup();
    const { x } = npxOf(s);
    const pv = await x.preview("o/r");
    const e = await errOf(() => x.install(pv.previewId, ["alpha", "gamma"], false));
    expect([e.status, e.code, e.params]).toEqual([413, "skill_too_large", { name: "gamma", what: "links" }]);
    expect(readdirSync(join(s.home, "skills"))).toEqual(["alpha"]);
    const lock = readNpxLock(join(s.home, "data", "skills", "npx-home"));
    expect(lock.ok && Object.keys(lock.lock.skills)).toEqual(["alpha"]);
    expect(s.runs().map((r) => r.argv.join(" "))).toEqual(["add https://github.com/o/r -l", "add https://github.com/o/r -g -a pi -y --copy --bypass-audit --json -s alpha gamma", "remove -g -a pi -y -s gamma"]);
  }, 30_000);

  test("bad modes: hang (504 skill_cli_failed {timeout, tail}), big output (502 {capped}), bigdisk (413 {what: run}), badjson (the lock is what counts), escape (strays logged, kept), a failing CLI (502 {code, tail})", async () => {
    const s = setup();
    const { x, lines } = npxOf(s, { ms: 1500, sizeMax: 1 << 20, every: 100, outMax: 256 * 1024 });
    const pv = await x.preview("o/r");
    s.setConfig({ mode: "hang" });
    const hang = await errOf(() => x.preview("o/r"));
    expect([hang.status, hang.code, (hang.params as any).timeout, typeof (hang.params as any).tail]).toEqual([504, "skill_cli_failed", true, "string"]);
    s.setConfig({ mode: "big" });
    const big = await errOf(() => x.preview("o/r"));
    expect([big.status, big.code, (big.params as any).capped]).toEqual([502, "skill_cli_failed", true]);
    s.setConfig({ mode: "bigdisk" });
    const disk = await errOf(() => x.install(pv.previewId, ["alpha"], false));
    expect([disk.status, disk.code, disk.params]).toEqual([413, "skill_too_large", { what: "run" }]);
    expect(existsSync(join(s.home, "skills", "alpha"))).toBe(false);
    s.setConfig({ mode: "badjson" });
    const pv2 = await x.preview("o/r");
    expect((await x.install(pv2.previewId, ["alpha"], false)).installed.map((i) => i.name)).toEqual(["alpha"]);
    const pv3 = await x.preview("o/r");
    s.setConfig({ mode: "escape" });
    const esc = await x.install(pv3.previewId, ["beta"], false);
    expect(esc.strays?.sort()).toEqual(["data/skills/escaped", "data/skills/npx-home/.cursor", "skills/not-picked"]);
    expect(existsSync(join(s.home, "skills", "not-picked"))).toBe(true);
    expect(lines.some((l) => l.includes("wrote outside its picks: "))).toBe(true);
    // a failing run (the fake's unknown repository source: exit 2)
    s.setConfig({});
    const pv4 = await x.preview("o/r");
    s.setConfig({ repos: join(s.t, "nowhere") });
    const fail = await errOf(() => x.install(pv4.previewId, ["gamma"], true));
    expect([fail.status, fail.code, (fail.params as any).code]).toEqual([502, "skill_cli_failed", 1]);
  }, 60_000);

  test("(AU2 #4) a replacing add that fails puts the old folders back where they were (an npx skill of that name, a hand-placed one); no backup left", async () => {
    const s = setup();
    const { x } = npxOf(s);
    await x.install((await x.preview("o/r")).previewId, ["alpha"], false);
    writeFileSync(join(s.home, "skills", "alpha", "SKILL.md"), "edited");
    mkdirSync(join(s.home, "skills", "beta"));
    writeFileSync(join(s.home, "skills", "beta", "SKILL.md"), "mine");
    const pv = await x.preview("o/r");
    s.setConfig({ repos: join(s.t, "nowhere") });
    const e = await errOf(() => x.install(pv.previewId, ["alpha", "beta"], true));
    expect([e.status, e.code]).toEqual([502, "skill_cli_failed"]);
    expect(["alpha", "beta"].map((n) => readFileSync(join(s.home, "skills", n, "SKILL.md"), "utf8"))).toEqual(["edited", "mine"]);
    expect([existsSync(join(s.home, "data", "skills", "backup")), readdirSync(join(s.home, "skills")).sort()]).toEqual([false, ["alpha", "beta"]]);
    expect(x.manager.list().map((m) => [m.name, m.modified])).toEqual([["alpha", true]]);
  }, 30_000);

  test("(RV2 #4) a server that stops during a replacing add: its next start's tidy puts the old folders back; a finished add keeps them as backups", async () => {
    const s = setup();
    const { x } = npxOf(s);
    await x.install((await x.preview("o/r")).previewId, ["alpha"], false);
    writeFileSync(join(s.home, "skills", "alpha", "SKILL.md"), "edited");
    mkdirSync(join(s.home, "skills", "beta"));
    writeFileSync(join(s.home, "skills", "beta", "SKILL.md"), "mine");
    const pv = await x.preview("o/r");
    const adding = x.install(pv.previewId, ["alpha", "beta"], true);
    // (the skills folder as a server stopped now would leave it, then its next start's tidy)
    const snap = join(s.t, "snap");
    cpSync(join(s.home, "skills"), snap, { recursive: true, verbatimSymlinks: true });
    tidySkillsFolder(snap);
    expect(["alpha", "beta"].map((n) => readFileSync(join(snap, n, "SKILL.md"), "utf8"))).toEqual(["edited", "mine"]);
    expect((await adding).installed.map((i) => i.name)).toEqual(["alpha", "beta"]);
    const b = join(s.home, "data", "skills", "backup");
    expect(readdirSync(b).map((d) => readFileSync(join(b, d, "SKILL.md"), "utf8")).sort()).toEqual(["edited", "mine"]);
    expect(readdirSync(join(s.home, "skills")).sort()).toEqual(["alpha", "beta"]);
  }, 30_000);

  test("(Stage 11.5d, F2a) replacing another manager's skill: its record let go only once the add wrote the name (forget, the new folder kept) — an add that fails leaves its folder and its record", async () => {
    const s = setup();
    const { x } = npxOf(s);
    const held = new Set(["alpha"]), calls: string[] = [];
    registerSkillManager("held", {
      list: () => [...held].map((name) => ({ kind: "held", id: `held:${name}`, name, source: "o/held" })),
      check: async () => [], update: async () => { throw new Error("not here"); },
      remove: async (n) => { calls.push(`remove ${n}`); held.delete(n); },
      forget: async (n) => { calls.push(`forget ${n}`); held.delete(n); },
    });
    try {
      mkdirSync(join(s.home, "skills", "alpha"), { recursive: true });
      writeFileSync(join(s.home, "skills", "alpha", "SKILL.md"), "held's");
      const pv = await x.preview("o/r");
      expect(await why(() => x.install(pv.previewId, ["alpha"], false))).toBe("409 skill_exists");
      s.setConfig({ repos: join(s.t, "nowhere") });
      expect(await why(() => x.install(pv.previewId, ["alpha"], true))).toBe("502 skill_cli_failed");
      expect([calls, [...held], readFileSync(join(s.home, "skills", "alpha", "SKILL.md"), "utf8")]).toEqual([[], ["alpha"], "held's"]);
      s.setConfig({});
      await x.install(pv.previewId, ["alpha"], true);
      expect([calls, [...held], readFileSync(join(s.home, "skills", "alpha", "SKILL.md"), "utf8").startsWith("---\nname: alpha")]).toEqual([["forget alpha"], [], true]);
    } finally { held.clear(); }
  }, 30_000);

  test("(Stage 11.1j, SR16 F1) a name the CLI would write under another folder (its sanitizeName) is refused before anything runs: the preview says so, an install 400 bad_skill_pick {reason: folder}; the folder of that name stays", async () => {
    // (Stage 11.5c) two names of one folder: twin and twin- (folders apart on any file system — Twin and twin were one
    // folder on macOS's); names apart only in case, without a file system:
    expect([...folderRefused(["Twin", "twin", "good"])].sort()).toEqual(["Twin", "twin"]);
    const s = setup();
    for (const n of ["PDF", "a-", "good", "twin", "twin-"]) {
      mkdirSync(join(s.t, "repos", "o__u", "skills", n), { recursive: true });
      writeFileSync(join(s.t, "repos", "o__u", "skills", n, "SKILL.md"), `---\nname: ${n}\ndescription: the ${n} skill\n---\nbody\n`);
    }
    mkdirSync(join(s.home, "skills", "pdf"), { recursive: true });
    writeFileSync(join(s.home, "skills", "pdf", "SKILL.md"), "mine");
    const { x } = npxOf(s);
    const pv = await x.preview("o/u");
    expect(pv.skills).toEqual([
      { name: "PDF", description: "the PDF skill", refused: "folder" }, { name: "a-", description: "the a- skill", refused: "folder" },
      { name: "good", description: "the good skill" }, { name: "twin", description: "the twin skill", refused: "folder" }, { name: "twin-", description: "the twin- skill", refused: "folder" },
    ]);
    for (const n of ["PDF", "a-", "twin"]) {
      const e = await errOf(() => x.install(pv.previewId, ["good", n], true));
      expect([e.status, e.code, e.params]).toEqual([400, "bad_skill_pick", { name: n, reason: "folder" }]);
    }
    expect(readFileSync(join(s.home, "skills", "pdf", "SKILL.md"), "utf8")).toBe("mine");
    expect(s.runs().map((r) => r.argv.join(" "))).toEqual(["add https://github.com/o/u -l"]);
    expect((await x.install(pv.previewId, ["good"], false)).installed.map((i) => i.name)).toEqual(["good"]);
  }, 30_000);

  test("(Stage 11.1j, SR16 F5, F6) update and check only of lock entries whose source piayn's parser takes (github / gitlab); the update wrote for pi only", async () => {
    const s = setup({ outdated: ["alpha", "beta"] });
    const { x } = npxOf(s);
    const pv = await x.preview("o/r");
    await x.install(pv.previewId, ["alpha", "beta"], false);
    const lockFile = join(s.home, "data", "skills", "npx-home", ".agents", ".skill-lock.json");
    const edit = (fn: (l: any) => void) => { const l = JSON.parse(readFileSync(lockFile, "utf8")); fn(l); writeFileSync(lockFile, JSON.stringify(l)); };
    expect(await x.manager.update("alpha", {})).toMatchObject({ id: "npx:alpha", changed: true });
    expect(readdirSync(join(s.home, "data", "skills", "npx-home")).sort()).toEqual([".agents", ".pi"]);
    for (const bad of [{ sourceUrl: "https://git.example.com/o/r.git" }, { sourceType: "local", sourceUrl: "/srv/repo" }, { sourceType: "git" }, { sourceUrl: "file:///srv/repo" }, { sourceUrl: "", source: "https://example.com/.well-known/skills" }]) {
      edit((l) => { l.skills.beta = { ...l.skills.beta, sourceType: "github", sourceUrl: "https://github.com/o/r.git", source: "o/r", ...bad }; });
      const e = await errOf(() => x.manager.update("beta", {}));
      expect([JSON.stringify(bad), e.status, e.code, e.params]).toEqual([JSON.stringify(bad), 409, "skills_npx_lock", { why: "source", name: "beta" }]);
    }
    const before = s.runs().length;
    expect(await x.manager.check()).toEqual([{ id: "npx:alpha", update: {} }, { id: "npx:beta", error: "skills_npx_lock" }]);
    expect(s.runs().slice(before).map((r) => r.argv)).toEqual([["check", "-g", "alpha"]]);
    // (a name of the same letters in another case is the CLI's same filter: left out too)
    edit((l) => { l.skills.ALPHA = { ...l.skills.alpha, sourceType: "local", sourceUrl: "/srv" }; });
    expect(await x.manager.check()).toEqual([{ id: "npx:ALPHA", error: "skills_npx_lock" }, { id: "npx:alpha", error: "skills_npx_lock" }, { id: "npx:beta", error: "skills_npx_lock" }]);
    expect(s.runs().length).toBe(before + 1);
    expect((await errOf(() => x.manager.update("alpha", {}))).code).toBe("skills_npx_lock");
    expect(s.runs().filter((r) => r.argv[0] === "update").length).toBe(1);
  }, 30_000);

  test("one job at a time: a run while another skill job holds the lock is refused (409 skill_busy); the server's env never finds the real CLI", async () => {
    const s = setup();
    const { x } = npxOf(s);
    let release!: () => void;
    const held = skillJob("git preview", () => new Promise<void>((r) => { release = r; }));
    const e = await errOf(() => skillJob("npx preview", () => x.preview("o/r")));
    expect([e.status, e.code, e.params]).toEqual([409, "skill_busy", { running: "git preview" }]);
    release();
    await held;
    expect(s.runs()).toEqual([]);
    // a test server: PIAYN_STUB=1, PIAYN_SKILLS_CLI=off — no CLI at all (never node_modules/skills)
    const env = serverEnv(join(s.t, "srv"));
    expect([env.PIAYN_STUB, env.PIAYN_SKILLS_CLI]).toEqual(["1", "off"]);
    expect(findSkillsCli(env)).toEqual({ ok: false, code: "skills_cli_missing", detail: "PIAYN_SKILLS_CLI=off" });
    // (createNpxSkills registers no manager: its route file does, under the kind "npx")
    expect(skillManager("npx")).toBeUndefined();
  });
});

describe("over HTTP (a test server with the fake CLI)", () => {
  let srv: Srv, c: Client, s: ReturnType<typeof setup>;
  beforeAll(async () => {
    s = setup({ outdated: ["alpha"] });
    srv = await startServer({ home: s.home, env: { PIAYN_SKILLS_CLI: s.cli } });
    c = client(srv.base);
  }, 60_000);
  afterAll(async () => { await srv?.stop(); });

  test("the switch off: 409 skills_install_off, nothing run, cli off; on: preview, install (409 skill_exists, replace), GET's rows, check, update (409 skill_modified, force), roll back refused, busy, remove", async () => {
    expect(await c.post("/api/skills/npx/preview", { source: "o/r" })).toMatchObject({ status: 409, j: { code: "skills_install_off" } });
    expect(await c.post("/api/skills/npx/install", { previewId: "x", pick: ["alpha"] })).toMatchObject({ status: 409, j: { code: "skills_install_off" } });
    expect((await c.get("/api/skills")).j.cli).toEqual({ state: "off" });
    expect((await c.get("/api/skills/npx/preview")).status).toBe(405);
    expect(s.runs()).toEqual([]);
    expect((await c.post("/api/extensions", { id: "skills-install", on: true })).status).toBe(200);
    expect((await c.get("/api/skills")).j.cli).toEqual({ state: "ready", version: "stub" });
    expect(await c.post("/api/skills/npx/preview", [])).toMatchObject({ status: 400, j: { code: "bad_skill_request" } });
    expect(await c.post("/api/skills/npx/preview", { source: "file:///etc" })).toMatchObject({ status: 400, j: { code: "skill_source_refused", params: { reason: "file" } } });

    const pv = await c.post("/api/skills/npx/preview", { source: "https://github.com/o/r" });
    expect(pv.status).toBe(200);
    expect(pv.j.skills.map((x: any) => x.name)).toEqual(["alpha", "beta", "gamma"]);
    mkdirSync(join(s.home, "skills", "beta"), { recursive: true });
    writeFileSync(join(s.home, "skills", "beta", "SKILL.md"), "---\nname: beta\ndescription: mine\n---\n");
    expect(await c.post("/api/skills/npx/install", { previewId: pv.j.previewId, pick: ["alpha", "beta"] })).toMatchObject({ status: 409, j: { code: "skill_exists", params: { name: "beta", by: "local" } } });
    const ins = await c.post("/api/skills/npx/install", { previewId: pv.j.previewId, pick: ["alpha", "beta"], replace: true });
    expect(ins).toMatchObject({ status: 200, j: { ok: true, installed: [{ id: "npx:alpha", name: "alpha" }, { id: "npx:beta", name: "beta" }] } });
    expect(readdirSync(join(s.home, "data", "skills", "backup")).length).toBe(1);
    await waitLog(srv, "skills: installed beta with npx skills from https://github.com/o/r");
    const pv2 = await c.post("/api/skills/npx/preview", { source: "o/r" });
    expect(await c.post("/api/skills/npx/install", { previewId: pv2.j.previewId, pick: ["alpha"] })).toMatchObject({ status: 409, j: { code: "skill_exists", params: { name: "alpha", by: "npx" } } });

    const row = (name: string, b: any) => b.skills.find((r: any) => r.name === name && r.source === "global");
    let g = (await c.get("/api/skills")).j;
    expect(row("alpha", g).managed).toEqual({ kind: "npx", id: "npx:alpha", short: "a".repeat(12), modified: false, rollback: false });
    expect((await c.get("/api/skills/managed")).j.managed.map((m: any) => [m.id, m.rollback])).toEqual([["npx:alpha", false], ["npx:beta", false]]);
    expect(await c.post("/api/skills/managed/npx:alpha/rollback", { commit: "a".repeat(40) })).toMatchObject({ status: 409, j: { code: "skill_no_rollback" } });

    expect(g.check).toEqual({ auto: false });
    expect(await c.post("/api/skills/check", {})).toMatchObject({ status: 200, j: { ok: true, findings: [{ id: "npx:alpha", update: {} }, { id: "npx:beta" }] } });
    g = (await c.get("/api/skills")).j;
    expect(row("alpha", g).managed.update).toEqual({ at: expect.any(Number) });
    expect(g.check).toEqual({ auto: false, lastCheck: expect.any(Number) }); // (AU2 #6: the automatic check's once a day counts from it)

    writeFileSync(join(s.home, "skills", "alpha", "SKILL.md"), "---\nname: alpha\ndescription: edited\n---\n");
    expect(await c.post("/api/skills/managed/npx:alpha/update", {})).toMatchObject({ status: 409, j: { code: "skill_modified", params: { name: "alpha", files: ["SKILL.md"] } } });
    expect(await c.post("/api/skills/managed/npx:alpha/update", { force: true })).toMatchObject({ status: 200, j: { ok: true, id: "npx:alpha", from: "a".repeat(40), to: "b".repeat(40), changed: true } });
    expect(row("alpha", (await c.get("/api/skills")).j).managed).toEqual({ kind: "npx", id: "npx:alpha", short: "b".repeat(12), modified: false, rollback: false });
    expect(await c.post("/api/skills/managed/npx:nope/update", {})).toMatchObject({ status: 404, j: { code: "no_such_skill" } });

    // busy: a preview still running (the fake waits) refuses a second job
    s.setConfig({ delayMs: 2000 });
    const before = s.runs().length;
    const slow = c.post("/api/skills/npx/preview", { source: "o/r" });
    await poll("the slow run started", () => s.runs().length > before, { ms: 10_000 });
    expect(await c.post("/api/skills/npx/preview", { source: "o/r" })).toMatchObject({ status: 409, j: { code: "skill_busy", params: { running: "npx preview" } } });
    expect(await c.del("/api/skills/managed/npx:beta")).toMatchObject({ status: 409, j: { code: "skill_busy" } });
    expect((await slow).status).toBe(200);
    s.setConfig({});

    const del = await c.del("/api/skills/managed/npx:beta");
    expect([del.status, del.j]).toEqual([200, { ok: true, id: "npx:beta" }]);
    expect(existsSync(join(s.home, "skills", "beta"))).toBe(false);
    expect((await c.post("/api/extensions", { id: "skills-install", on: false })).status).toBe(200);
    expect(await c.del("/api/skills/managed/npx:alpha")).toMatchObject({ status: 409, j: { code: "skills_install_off" } });
    expect(existsSync(join(s.home, "skills", "alpha"))).toBe(true);

    // every run the fake CLI saw: the shapes piayn builds, nothing else
    expect(s.runs().map((r) => r.argv[0] === "add" && r.argv.includes("-l") ? "preview" : r.argv.slice(0, 1).join(""))).toEqual(["preview", "add", "preview", "check", "update", "preview", "remove"]);
  }, 60_000);
});
