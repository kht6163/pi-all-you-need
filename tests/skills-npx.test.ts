// related: whole-tree src/skills/
// (Stage 11.1d, D562) The npx skills CLI's runner without the real CLI, GitHub, skills.sh or npm: the source parser's
// table, the pinned package (its files' sha256 against src/skills/cli-pin.ts, read only — the real CLI never runs here),
// the made HOME (npx-home, its .agents/skills link to $PIAYN_HOME/skills: checked and mended before every run), the
// argv shapes and the whole environment a run gets (the fake CLI tests/fixtures/fake-skills-cli.mjs records both), the
// limits (time: the group killed; output; size), what a run writes outside its picks (strays), the output readers and the
// CLI's lock reader. And a lint: src/skills/ spawns no npx, npm, node, gh or ntn; the CLI runs only as
// [process.execPath, …, cli.mjs] in src/skills/npx-run.ts.
// Run: bun run t tests/skills-npx.test.ts
import { describe, expect, test } from "bun:test";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { CLI_FILES, SKILLS_CLI_INTEGRITY, SKILLS_CLI_VERSION, findSkillsCli } from "../src/skills/cli-pin.ts";
import { NPX_LOCK_MAX, readNpxLock } from "../src/skills/npx-lock.ts";
import { NpxError, cleanText, npxArgs, npxPaths, parseCheck, parseJsonOutput, parsePreview, prepareNpxHome, runNpx, type NpxCommand } from "../src/skills/npx-run.ts";
import { parseNpxSource } from "../src/skills/npx-source.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const FAKE = join(import.meta.dir, "fixtures", "fake-skills-cli.mjs");
const tmp = tmpHome("piayn-skills-npx-");
let n = 0;

/** A piayn home, a fake CLI copy with its config, a repository of skills alpha and beta (owner o, repo r). */
function setup(cfg: { mode?: string; outdated?: string[] } = {}) {
  const t = join(tmp, `t${++n}`);
  const home = join(t, "home"), cliDir = join(t, "cli"), repos = join(t, "repos"), log = join(t, "log.jsonl");
  mkdirSync(home, { recursive: true });
  mkdirSync(cliDir, { recursive: true });
  for (const s of ["alpha", "beta"]) {
    mkdirSync(join(repos, "o__r", "skills", s), { recursive: true });
    writeFileSync(join(repos, "o__r", "skills", s, "SKILL.md"), `---\nname: ${s}\ndescription: the ${s} skill\n---\nbody\n`);
  }
  const cli = join(cliDir, "cli.mjs");
  copyFileSync(FAKE, cli);
  writeFileSync(join(cliDir, "fake-config.json"), JSON.stringify({ log, repos, ...cfg }));
  const env = {
    PATH: process.env.PATH, PIAYN_STUB: "1", PIAYN_SKILLS_CLI: cli,
    // what the server's own environment may hold: none of it reaches the CLI
    GITHUB_TOKEN: "ghp_secret1", GH_TOKEN: "gho_secret2", GH_HOST: "ghe.example", XDG_CONFIG_HOME: join(t, "xdg"), XDG_STATE_HOME: join(t, "state"),
    CODEX_HOME: join(t, "codex"), CLAUDE_CONFIG_DIR: join(t, "claude"), SSH_AUTH_SOCK: join(t, "agent.sock"), HTTPS_PROXY: "http://127.0.0.1:9",
    NODE_OPTIONS: "--require /x.js", CI: "1", GIT_CONFIG_GLOBAL: join(t, "gitconfig"), HOME: join(t, "real-home"), npm_config_registry: "http://127.0.0.1:9",
  };
  const runs = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  const p = npxPaths(home);
  const run = (cmd: NpxCommand, limits?: Record<string, number>) => runNpx(cmd, { piaynHome: home, runNonce: "nonce-test", env, ...(limits ? { limits } : {}) });
  return { t, home, cli, log, env, runs, p, run };
}

const refused = (input: unknown): string | undefined => {
  try { parseNpxSource(input); return undefined; } catch (e) {
    if (!(e instanceof NpxError)) throw e;
    expect([e.code, e.status]).toEqual(["skill_source_refused", 400]);
    return (e.params as any).reason;
  }
};

describe("the source parser (src/skills/npx-source.ts)", () => {
  test("public GitHub and GitLab shapes, given to the CLI as https URLs (a path without a ref: the shorthand rebuilt from checked parts)", () => {
    const table: [string, Record<string, unknown>][] = [
      ["o/r", { arg: "https://github.com/o/r", host: "github.com", repo: "o/r" }],
      ["vercel-labs/agent-skills", { arg: "https://github.com/vercel-labs/agent-skills", repo: "vercel-labs/agent-skills" }],
      ["o/r@web-design", { arg: "https://github.com/o/r", skill: "web-design" }],
      ["o/r@v1.2.0", { arg: "https://github.com/o/r/tree/v1.2.0", ref: "v1.2.0" }],
      ["o/r/skills/x", { arg: "o/r/skills/x", path: "skills/x" }],
      ["github:o/r", { arg: "https://github.com/o/r" }],
      ["gitlab:g/sub/r", { arg: "https://gitlab.com/g/sub/r", host: "gitlab.com", repo: "g/sub/r" }],
      ["https://github.com/o/r", { arg: "https://github.com/o/r" }],
      ["https://github.com/o/r.git", { arg: "https://github.com/o/r" }],
      ["https://github.com/o/r/", { arg: "https://github.com/o/r" }],
      ["https://GitHub.com/o/r/tree/main", { arg: "https://github.com/o/r/tree/main", ref: "main" }],
      ["https://github.com/o/r/tree/main/.agents/skills/x", { arg: "https://github.com/o/r/tree/main/.agents/skills/x", ref: "main", path: ".agents/skills/x" }],
      ["https://gitlab.com/g/r", { arg: "https://gitlab.com/g/r", host: "gitlab.com" }],
      ["https://gitlab.com/g/s/r", { arg: "https://gitlab.com/g/s/r", repo: "g/s/r" }],
      ["https://gitlab.com/g/s/r/-/tree/v2/skills", { arg: "https://gitlab.com/g/s/r/-/tree/v2/skills", ref: "v2", path: "skills" }],
    ];
    for (const [input, want] of table) expect([input, parseNpxSource(input)]).toEqual([input, expect.objectContaining(want)]);
    expect(parseNpxSource("  o/r  ").arg).toBe("https://github.com/o/r");
  });

  test("the refusals, each with its reason", () => {
    const table: [unknown, string][] = [
      [undefined, "empty"], ["", "empty"], [42, "empty"], ["   ", "empty"],
      [`o/${"r".repeat(600)}`, "too_long"],
      ["o/r\n", "control"], ["o/\u0007r", "control"], ["o/r\u202e", "control"],
      ["-o/r", "dash"], ["--help", "dash"],
      ["git@github.com:o/r.git", "ssh"], ["ssh://git@github.com/o/r.git", "ssh"], ["git+ssh://github.com/o/r", "ssh"],
      ["http://github.com/o/r", "http"], ["file:///etc/repo", "file"], ["file:repo", "file"], ["ext::sh -c id", "ext"],
      ["/srv/repo", "local"], ["./repo", "local"], ["../repo", "local"], ["~/repo", "local"], [".", "local"], ["..", "local"],
      ["o/r#main", "fragment"], ["https://github.com/o/r#v1@x", "fragment"],
      ["https://github.com/o/r?tab=readme", "query"],
      ["https://user:pw@github.com/o/r", "userinfo"], ["https://github.com:443/o/r", "port"],
      ["https://example.com/.well-known/skills", "host"], ["example.com", "host"], ["https://ghe.corp.example/o/r", "host"],
      ["https://www.github.com/o/r", "host"], ["https://dev.azure.com/org/proj/_git/r", "host"], ["https://notion.so/x", "host"],
      ["https://raw.githubusercontent.com/o/r/main/SKILL.md", "host"], ["https://codeload.github.com/o/r/zip/main", "host"],
      ["https://github.com/o/r/archive/main.zip", "shape"], ["https://github.com/o/r/releases/download/v1/x", "shape"], ["https://github.com/o/r/blob/main/x", "shape"],
      ["https://gitlab.com/g/r/-/raw/main/x", "shape"], ["https://gitlab.com/g/r/-/archive/main/r.zip", "shape"],
      ["notion:abc", "scheme"], ["git://github.com/o/r", "scheme"], ["svn+https://github.com/o/r", "scheme"],
      ["o", "shape"], ["o/r/../x", "name"], ["o/r/./x", "name"], ["o/./x", "name"], ["o/../x", "name"], ["o_x/r", "name"], ["o/r r", "name"],
      ["https://github.com/o/r/tree/-x", "name"], ["https://github.com/o/r/tree/main/a/-/raw", "name"], ["https://github.com/o/r/tree/ma%69n", "name"],
      ["gitlab:g/r/-/tree/main", "shape"], ["gitlab:g/r/x/../y", "name"], ["o/r@-s", "name"], ["o/r@a/b", "name"],
      ["https://github.com/o", "shape"], ["https://github.com", "shape"], ["https://gitlab.com/r", "shape"],
      // (Stage 11.1j, SR16 F8) a .git segment in any case
      ["o/r/.git/hooks", "name"], ["o/r/x/.GIT", "name"], ["https://github.com/o/r/tree/main/.Git/x", "name"], ["https://github.com/o/r/tree/.git", "name"], ["https://gitlab.com/g/r/-/tree/main/.git", "name"],
    ];
    const got = table.map(([input]) => [input, refused(input)]);
    expect(got).toEqual(table);
  });
});

describe("the pinned CLI (src/skills/cli-pin.ts, read only)", () => {
  test("package.json pins skills exactly, bun.lock holds its integrity; the installed package's files match CLI_FILES", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(pkg.dependencies.skills).toBe(SKILLS_CLI_VERSION);
    const lock = readFileSync(join(ROOT, "bun.lock"), "utf8");
    expect(lock).toContain(`"skills": ["skills@${SKILLS_CLI_VERSION}", "", { "dependencies": { "nostics": "^1.4.0", "tar": "^7.5.22", "yaml": "^2.9.1" }, "bin": { "skills": "bin/cli.mjs", "add-skill": "bin/cli.mjs" } }, "${SKILLS_CLI_INTEGRITY}"]`);
    const found = findSkillsCli({}, ROOT);
    expect(found).toEqual({ ok: true, cli: join(ROOT, "node_modules", "skills", "bin", "cli.mjs"), version: SKILLS_CLI_VERSION });
    expect(Object.keys(CLI_FILES)).toContain("bin/cli.mjs");
    expect(Object.keys(CLI_FILES)).toContain("dist/_chunks/list-state.mjs");
  });

  test("a changed file, an added module, another version: skills_cli_changed; no package: skills_cli_missing; the stub's CLI only with PIAYN_STUB=1", () => {
    const fake = (name: string, change?: (dir: string) => void) => {
      const r = join(tmp, `pin-${name}`), d = join(r, "node_modules", "skills");
      mkdirSync(join(r, "node_modules"), { recursive: true });
      cpSync(join(ROOT, "node_modules", "skills"), d, { recursive: true });
      change?.(d);
      return r;
    };
    const changed = (r: string) => { const f = findSkillsCli({}, r); return f.ok ? "ok" : `${f.code} ${f.detail}`; };
    expect(changed(fake("same"))).toBe("ok");
    expect(changed(fake("edit", (d) => writeFileSync(join(d, "dist", "cli.mjs"), `${readFileSync(join(d, "dist", "cli.mjs"), "utf8")}\n// x\n`)))).toBe("skills_cli_changed dist/cli.mjs differs");
    expect(changed(fake("extra", (d) => writeFileSync(join(d, "dist", "_chunks", "more.mjs"), "export {}\n")))).toBe("skills_cli_changed dist/_chunks/more.mjs is not pinned");
    expect(changed(fake("version", (d) => { const p = JSON.parse(readFileSync(join(d, "package.json"), "utf8")); p.version = "1.10.2"; writeFileSync(join(d, "package.json"), JSON.stringify(p)); }))).toBe("skills_cli_changed version 1.10.2, pinned 1.10.1");
    expect(changed(fake("gone", (d) => rmSync(join(d, "bin", "cli.mjs"))))).toBe("skills_cli_changed bin/cli.mjs is missing");
    const empty = join(tmp, "pin-empty");
    mkdirSync(empty, { recursive: true });
    expect(changed(empty)).toBe(`skills_cli_missing no skills package from ${empty}`);
    // the stub's fake: only with PIAYN_STUB=1, an absolute file; "off" is no CLI at all
    const f = join(tmp, "pin-fake.mjs");
    writeFileSync(f, "");
    expect(findSkillsCli({ PIAYN_SKILLS_CLI: f }, ROOT)).toEqual(expect.objectContaining({ ok: true, cli: join(ROOT, "node_modules", "skills", "bin", "cli.mjs") }));
    expect(findSkillsCli({ PIAYN_SKILLS_CLI: f, PIAYN_STUB: "1" }, ROOT)).toEqual({ ok: true, cli: f, version: "stub" });
    expect(findSkillsCli({ PIAYN_SKILLS_CLI: "off", PIAYN_STUB: "1" }, ROOT)).toEqual({ ok: false, code: "skills_cli_missing", detail: "PIAYN_SKILLS_CLI=off" });
    expect(findSkillsCli({ PIAYN_SKILLS_CLI: "rel.mjs", PIAYN_STUB: "1" }, ROOT)).toEqual({ ok: false, code: "skills_cli_missing", detail: "PIAYN_SKILLS_CLI is not an absolute file" });
  });
});

describe("npx-home and its link (prepareNpxHome)", () => {
  test("made: npx-home and .agents real folders (700), .agents/skills an absolute link to $PIAYN_HOME/skills", () => {
    const { p, home } = setup();
    expect(prepareNpxHome(p)).toEqual({});
    expect(p.skills).toBe(join(home, "skills"));
    expect(p.npxHome).toBe(join(home, "data", "skills", "npx-home"));
    expect(readlinkSync(join(p.npxHome, ".agents", "skills"))).toBe(join(home, "skills"));
    for (const d of [p.npxHome, join(p.npxHome, ".agents")]) expect([d, lstatSync(d).isDirectory(), statSync(d).mode & 0o777]).toEqual([d, true, 0o700]);
    expect(prepareNpxHome(p)).toEqual({});
    // (Stage 11.1j, SR16 F6) .pi/agent, empty: the CLI detects pi (its skills: the universal .agents/skills) and no other agent
    for (const d of [join(p.npxHome, ".pi"), join(p.npxHome, ".pi", "agent")]) expect([d, lstatSync(d).isDirectory(), statSync(d).mode & 0o777]).toEqual([d, true, 0o700]);
    expect(readdirSync(join(p.npxHome, ".pi", "agent"))).toEqual([]);
    expect(readdirSync(p.npxHome).sort()).toEqual([".agents", ".pi"]);
  });

  test("mended: a link elsewhere is made again; a folder in its place goes to data/skills/backup with what it held", () => {
    const { p, t } = setup();
    prepareNpxHome(p);
    const link = join(p.npxHome, ".agents", "skills");
    rmSync(link);
    mkdirSync(join(t, "elsewhere"));
    symlinkSync(join(t, "elsewhere"), link);
    expect(prepareNpxHome(p)).toEqual({ mended: "link" });
    expect(readlinkSync(link)).toBe(p.skills);
    rmSync(link);
    symlinkSync("../../../../skills", link); // relative: made absolute
    expect(prepareNpxHome(p)).toEqual({ mended: "link" });
    expect(readlinkSync(link)).toBe(p.skills);
    rmSync(link);
    mkdirSync(join(link, "kept"), { recursive: true });
    writeFileSync(join(link, "kept", "SKILL.md"), "x");
    expect(prepareNpxHome(p)).toEqual({ mended: "folder" });
    expect(readlinkSync(link)).toBe(p.skills);
    const backups = readdirSync(p.backup);
    expect(backups.length).toBe(1);
    expect(readFileSync(join(p.backup, backups[0]!, "kept", "SKILL.md"), "utf8")).toBe("x");
  });

  test("refused: npx-home, .agents or the CLI's lock a link (skills_npx_home_refused)", () => {
    const code = (f: () => unknown) => { try { f(); return "none"; } catch (e) { return e instanceof NpxError ? `${e.code} ${(e.params as any)?.what}` : String(e); } };
    const a = setup();
    mkdirSync(join(a.t, "other"));
    mkdirSync(join(a.home, "data", "skills"), { recursive: true });
    symlinkSync(join(a.t, "other"), a.p.npxHome);
    expect(code(() => prepareNpxHome(a.p))).toBe("skills_npx_home_refused npx-home");
    const b = setup();
    mkdirSync(b.p.npxHome, { recursive: true });
    symlinkSync(join(b.t), join(b.p.npxHome, ".agents"));
    expect(code(() => prepareNpxHome(b.p))).toBe("skills_npx_home_refused .agents");
    const c = setup();
    prepareNpxHome(c.p);
    writeFileSync(join(c.t, "lock"), "{}");
    symlinkSync(join(c.t, "lock"), join(c.p.npxHome, ".agents", ".skill-lock.json"));
    expect(code(() => prepareNpxHome(c.p))).toBe("skills_npx_home_refused .agents/.skill-lock.json");
    const d = setup();
    mkdirSync(d.p.npxHome, { recursive: true });
    symlinkSync(d.t, join(d.p.npxHome, ".pi"));
    expect(code(() => prepareNpxHome(d.p))).toBe("skills_npx_home_refused .pi");
    const e = setup();
    mkdirSync(join(e.p.npxHome, ".pi"), { recursive: true });
    symlinkSync(e.t, join(e.p.npxHome, ".pi", "agent"));
    expect(code(() => prepareNpxHome(e.p))).toBe("skills_npx_home_refused .pi/agent");
  });
});

describe("a run (runNpx with the fake CLI)", () => {
  test("argv: the six shapes after [bun, --no-env-file, --no-install, cli.mjs]; the made environment, all of it; add/list/check/update/remove land in $PIAYN_HOME/skills and the CLI's lock", async () => {
    const s = setup({ outdated: ["alpha"] });
    mkdirSync(join(s.home, "skills", "mine"), { recursive: true });
    writeFileSync(join(s.home, "skills", "mine", "SKILL.md"), "mine");
    const src = parseNpxSource("o/r");
    const preview = await s.run({ op: "preview", source: src });
    expect(preview.code).toBe(0);
    expect(parsePreview(preview.out)).toEqual([{ name: "alpha", description: "the alpha skill" }, { name: "beta", description: "the beta skill" }]);
    const add = await s.run({ op: "add", source: src, names: ["alpha", "beta"] });
    expect([add.code, add.strays]).toEqual([0, []]);
    expect((parseJsonOutput(add.out) as any[]).map((r) => [r.name, r.status])).toEqual([["alpha", "installed"], ["beta", "installed"]]);
    expect(readdirSync(join(s.home, "skills")).sort()).toEqual(["alpha", "beta", "mine"]);
    const added = readNpxLock(s.p.npxHome);
    expect(added.ok && Object.keys(added.lock.skills)).toEqual(["alpha", "beta"]);
    const list = await s.run({ op: "list" });
    expect((parseJsonOutput(list.out) as any[]).map((r) => [r.name, r.status])).toEqual([["alpha", "tracked"], ["beta", "tracked"], ["mine", "untracked"]]);
    const check = await s.run({ op: "check" });
    expect([check.code, parseCheck(check.out)]).toEqual([1, ["alpha"]]);
    expect((await s.run({ op: "update", name: "alpha" })).code).toBe(0);
    const lock = readNpxLock(s.p.npxHome);
    expect(lock.ok && lock.lock.skills.alpha!.commit).toBe("b".repeat(40));
    expect((await s.run({ op: "remove", name: "beta" })).code).toBe(0);
    expect(readdirSync(join(s.home, "skills")).sort()).toEqual(["alpha", "mine"]);
    expect(readFileSync(join(s.home, "skills", "mine", "SKILL.md"), "utf8")).toBe("mine");
    expect(readlinkSync(join(s.p.npxHome, ".agents", "skills"))).toBe(join(s.home, "skills"));
    // (Stage 11.1j, SR16 F6) the update wrote for pi only: no other agent's folder in npx-home
    expect(readdirSync(s.p.npxHome).sort()).toEqual([".agents", ".pi"]);

    const runs = s.runs();
    expect(runs.map((r) => r.argv)).toEqual([
      ["add", "https://github.com/o/r", "-l"],
      ["add", "https://github.com/o/r", "-g", "-a", "pi", "-y", "--copy", "--bypass-audit", "--json", "-s", "alpha", "beta"],
      ["list", "-g", "--json"],
      ["check", "-g"],
      ["update", "-g", "-y", "--bypass-audit", "alpha"],
      ["remove", "-g", "-a", "pi", "-y", "-s", "beta"],
    ]);
    for (const r of runs) {
      expect(r.execPath).toBe(process.execPath);
      expect(r.execArgv).toEqual(["--no-env-file", "--no-install"]);
      expect(r.cwd).toBe(s.p.run);
      const { TMPDIR, ...rest } = r.env;
      expect(TMPDIR).toMatch(new RegExp(`^${s.p.tmp}/[0-9a-f]{16}$`));
      expect(existsSync(TMPDIR)).toBe(false);
      expect(rest).toEqual({
        HOME: s.p.npxHome, PATH: s.p.bin, LANG: "C", LC_ALL: "C", NO_COLOR: "1",
        DISABLE_TELEMETRY: "1", DO_NOT_TRACK: "1", NODE_DISABLE_COMPILE_CACHE: "1", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
        SKILLS_CLONE_TIMEOUT_MS: "120000", SKILLS_CLONE_CONCURRENCY: "1",
        GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "false",
        GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "submodule.active", GIT_CONFIG_VALUE_0: ":(exclude)*", GIT_CONFIG_KEY_1: "credential.helper", GIT_CONFIG_VALUE_1: "",
        PIAYN_RUN: "nonce-test",
      });
    }
    expect(existsSync(`${s.log}.telemetry`)).toBe(false);
    // PATH: one folder, one entry: git, a link to the real git found on the server's PATH
    expect(readdirSync(s.p.bin)).toEqual(["git"]);
    expect(lstatSync(join(s.p.bin, "git")).isSymbolicLink()).toBe(true);
    expect(Bun.spawnSync([join(s.p.bin, "git"), "--version"]).stdout.toString()).toMatch(/^git version /);
    // the argv builder alone: the same shapes
    expect(npxArgs({ op: "remove", name: "x" })).toEqual(["remove", "-g", "-a", "pi", "-y", "-s", "x"]);
    // (Stage 11.1j, SR16 F5) a check of some names only (the lock's others are not piayn's sources)
    expect(npxArgs({ op: "check", names: ["x", "y"] } as NpxCommand)).toEqual(["check", "-g", "x", "y"]);
    expect(() => npxArgs({ op: "check", names: ["-x"] } as NpxCommand)).toThrow();
  }, 60_000);

  test("refused before any run: bad names, no names, update or remove of a name the CLI's lock does not hold, no git, no CLI", async () => {
    const s = setup();
    const src = parseNpxSource("o/r");
    const why = async (cmd: NpxCommand, env?: Record<string, string | undefined>) => {
      try { await runNpx(cmd, { piaynHome: s.home, runNonce: "n", env: env ?? s.env }); return "ran"; } catch (e) { return e instanceof NpxError ? `${e.status} ${e.code}` : String(e); }
    };
    expect(await why({ op: "add", source: src, names: ["-g"] })).toBe("400 skill_name_refused");
    expect(await why({ op: "add", source: src, names: ["../x"] })).toBe("400 skill_name_refused");
    expect(await why({ op: "add", source: src, names: [] })).toBe("400 skill_name_refused");
    expect(await why({ op: "update", name: "--all" })).toBe("400 skill_name_refused");
    expect(await why({ op: "update", name: "alpha" })).toBe("404 skill_not_npx");
    expect(await why({ op: "remove", name: "alpha" })).toBe("404 skill_not_npx");
    expect(await why({ op: "list" }, { ...s.env, PATH: join(s.t, "no-such-dir") })).toBe("409 skills_no_git");
    expect(await why({ op: "list" }, { ...s.env, PIAYN_SKILLS_CLI: "off" })).toBe("409 skills_cli_missing");
    expect(await why({ op: "bogus" } as any)).toBe("400 skill_npx_op");
    // PATH's one folder a link elsewhere: refused (the CLI would run what that folder holds)
    mkdirSync(join(s.t, "elsewhere-bin"));
    rmSync(s.p.bin, { recursive: true, force: true });
    symlinkSync(join(s.t, "elsewhere-bin"), s.p.bin);
    expect(await why({ op: "list" })).toBe("409 skills_npx_home_refused");
    expect(s.runs()).toEqual([]);
  });

  test("hang: at the time limit the CLI's whole group is killed, its child too; the run's TMPDIR goes", async () => {
    const s = setup({ mode: "hang" });
    const t0 = Date.now();
    const r = await s.run({ op: "list" }, { ms: 1500 });
    expect(r.timedOut).toBe(true);
    expect(Date.now() - t0).toBeLessThan(10_000);
    const child = Number(readFileSync(`${s.log}.child`, "utf8"));
    expect(child).toBeGreaterThan(1);
    await poll("the child gone", () => { try { process.kill(child, 0); return false; } catch { return true; } }, { ms: 5000 });
    expect(readdirSync(s.p.tmp)).toEqual([]);
  }, 30_000);

  test("escape: what the CLI wrote outside its picks is named (strays), nothing of it removed", async () => {
    const s = setup({ mode: "escape" });
    const r = await s.run({ op: "add", source: parseNpxSource("o/r"), names: ["alpha"] });
    expect(r.code).toBe(0);
    expect(r.strays.sort()).toEqual(["data/skills/escaped", "data/skills/npx-home/.cursor", "skills/not-picked"]);
    expect(existsSync(join(s.home, "skills", "not-picked"))).toBe(true);
  }, 30_000);

  test("big: output over the cap ends the run (outputCapped), at most the cap kept; bigdisk: TMPDIR over the size cap ends it (tooLarge)", async () => {
    const a = setup({ mode: "big" });
    const r = await a.run({ op: "list" }, { outMax: 256 * 1024 });
    expect(r.outputCapped).toBe(true);
    expect(r.out.length).toBeLessThanOrEqual(256 * 1024);
    const b = setup({ mode: "bigdisk" });
    const t0 = Date.now();
    const r2 = await b.run({ op: "add", source: parseNpxSource("o/r"), names: ["alpha"] }, { sizeMax: 1 << 20, every: 100 });
    expect(r2.tooLarge).toBe(true);
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(readdirSync(b.p.tmp)).toEqual([]);
  }, 30_000);

  test("badjson: no JSON read; ansi: colours and control characters gone before the text is read; telemetry: off in every run", async () => {
    const a = setup({ mode: "badjson" });
    expect(parseJsonOutput((await a.run({ op: "list" })).out)).toBeUndefined();
    expect(parseJsonOutput((await a.run({ op: "add", source: parseNpxSource("o/r"), names: ["alpha"] })).out)).toBeUndefined();
    const b = setup({ mode: "ansi", outdated: ["alpha"] });
    const pre = await b.run({ op: "preview", source: parseNpxSource("o/r") });
    expect(pre.out).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
    expect(parsePreview(pre.out)).toEqual([{ name: "alpha", description: "the alpha skill" }, { name: "beta", description: "the beta skill" }]);
    await b.run({ op: "add", source: parseNpxSource("o/r"), names: ["alpha"] });
    expect(parseCheck((await b.run({ op: "check" })).out)).toEqual(["alpha"]);
    expect(cleanText("\x1b[31mred\x1b[0m\x07 \x1b]8;;https://x\x07link\x1b]8;;\x07\r\n")).toBe("red link\n");
    const c = setup({ mode: "telemetry" });
    expect((await c.run({ op: "list" })).code).toBe(0);
    expect(existsSync(`${c.log}.telemetry`)).toBe(false);
  }, 30_000);
});

describe("the output readers", () => {
  test("JSON: the array from the last line that starts with [, at most 1 MiB, objects with a name only; preview: names that are skill names; check: the ↑ lines", () => {
    expect(parseJsonOutput('chatter\n[\n  {"name": "a", "x": 1}\n]\n')).toEqual([{ name: "a", x: 1 }]);
    expect(parseJsonOutput('[1]\n[{"name":"b"}]')).toEqual([{ name: "b" }]);
    expect(parseJsonOutput("[{}]")).toBeUndefined();
    expect(parseJsonOutput('{"name":"a"}')).toBeUndefined();
    expect(parseJsonOutput(`[${'{"name":"a"},'.repeat(100_000)}{"name":"b"}]`)).toBeUndefined();
    expect(parsePreview("◇  Available Skills\n│    ok-name\n│      desc\n│    ../bad\n│      d2\n└  Run")).toEqual([{ name: "ok-name", description: "desc" }]);
    expect(parsePreview("no list here")).toBeUndefined();
    expect(parseCheck("↑ a has an update\n  Repository changes: x\n↑ ../b has an update\nnoise ↑ c has an update\n")).toEqual(["a"]);
  });
});

describe("the CLI's lock (src/skills/npx-lock.ts)", () => {
  test("missing: empty; v3 entries kept when their fields check out, the rest dropped by name; too large, a link, not JSON, another version: refused", () => {
    const d = join(tmp, "lock"), agents = join(d, ".agents"), f = join(agents, ".skill-lock.json");
    mkdirSync(agents, { recursive: true });
    expect(readNpxLock(d)).toEqual({ ok: true, lock: { skills: {} }, dropped: [] });
    const good = { source: "o/r", sourceType: "github", sourceUrl: "https://github.com/o/r.git", commit: "c".repeat(40), skillPath: "skills/a/SKILL.md", skillFolderHash: "f".repeat(40), installedAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z" };
    writeFileSync(f, JSON.stringify({ version: 3, skills: { a: good, "../x": good, b: { ...good, commit: "nothex" }, c: { ...good, source: 5 }, d: { ...good, ref: "main" }, constructor: good, e: { ...good, skillPath: "a\nb" } }, dismissed: {} }));
    const r = readNpxLock(d);
    expect(r.ok && Object.keys(r.lock.skills)).toEqual(["a", "d"]);
    expect(r.ok && r.lock.skills.a).toEqual(good);
    expect(r.ok && r.dropped.sort()).toEqual(["../x", "b", "c", "constructor", "e"].sort());
    expect(r.ok && Object.getPrototypeOf(r.lock.skills)).toBe(null);
    const why = () => { const x = readNpxLock(d); return x.ok ? "ok" : x.why; };
    writeFileSync(f, JSON.stringify({ version: 2, skills: {} }));
    expect(why()).toBe("version");
    writeFileSync(f, "{not json");
    expect(why()).toBe("not_json");
    writeFileSync(f, JSON.stringify({ version: 3, skills: [] }));
    expect(why()).toBe("shape");
    writeFileSync(f, " ".repeat(NPX_LOCK_MAX + 1));
    expect(why()).toBe("too_large");
    rmSync(f);
    writeFileSync(join(d, "real.json"), JSON.stringify({ version: 3, skills: {} }));
    symlinkSync(join(d, "real.json"), f);
    expect(why()).toBe("link");
  });
});

describe("lint: src/skills/ runs no npx, npm, node, gh or ntn; the CLI only as [process.execPath, …] in npx-run.ts", () => {
  test("every spawn's argv in src/skills/", () => {
    const dir = join(ROOT, "src", "skills");
    const BANNED = /^(?:.*\/)?(?:npx|npm|node|nodejs|gh|ntn|bunx|pnpm|yarn)$/;
    const bad: string[] = [];
    const runs: string[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
      const text = readFileSync(join(dir, f), "utf8");
      const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node) && BANNED.test(node.text)) bad.push(`${f}: "${node.text}"`);
        if (ts.isCallExpression(node)) {
          const callee = node.expression.getText(sf);
          if (/(^|\.)(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)$/.test(callee) || callee === "Bun.$") {
            const first = node.arguments[0];
            runs.push(`${f}: ${callee}(${first && ts.isArrayLiteralExpression(first) ? `[${first.elements[0]?.getText(sf)}, …]` : first?.getText(sf) ?? ""})`);
          }
        }
        if (ts.isImportDeclaration(node) && /child_process/.test(node.moduleSpecifier.getText(sf))) bad.push(`${f}: imports child_process`);
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(bad).toEqual([]);
    expect(runs.filter((r) => r.startsWith("npx-") || r.startsWith("cli-pin"))).toEqual(["npx-run.ts: Bun.spawn([process.execPath, …])"]);
  });
});
