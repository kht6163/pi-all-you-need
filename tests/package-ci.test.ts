// (Stage 10.9s, D550) What CI and the npm release do with the package: .github/workflows/release.yml (on a published
// release only, off until the repository variable NPM_PUBLISH is "1", npm trusted publishing with provenance and no
// token, the job that can get the OIDC token running no package's code), ci.yml's `package` job (Linux and macOS, no
// publish), and scripts/package-smoke.sh itself, run here without the network (--link-deps: the tarball unpacked at a
// global install's place, this checkout's node_modules linked beside it). actionlint is not on this machine, so the
// workflows are read as YAML and their shape is checked; every action, in both files, is pinned to a commit.
// (Stage 10.9za, SR14) release.yml: three jobs (pack runs no package's code, smoke has no token, publish alone has the
// OIDC token and the `npm` environment), no Actions cache anywhere (setup-bun no-cache, setup-node no package-manager
// cache), the checkout is the event's tag commit, a prerelease is not published. The smoke: stopped by a signal it
// still cleans up, its sweep matches the work folder's path and not a longer one, the account's XDG folders and bun's
// BUN_CONFIG_* never reach its install, a --work that is a file is refused.
// Run: bun run t tests/package-ci.test.ts
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-package-ci-");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const CI_TEXT = read(".github/workflows/ci.yml");
const REL_TEXT = read(".github/workflows/release.yml");
const CI = Bun.YAML.parse(CI_TEXT) as any;
const REL = Bun.YAML.parse(REL_TEXT) as any;
const SMOKE = read("scripts/package-smoke.sh");
const SMOKE_CODE = SMOKE.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
const SCRIPT = join(ROOT, "scripts", "package-smoke.sh");
const PATH_ENV = `${dirname(process.execPath)}:/usr/bin:/bin`;
const steps = (job: any): any[] => job.steps;
const runs = (wf: any): string[] => Object.values(wf.jobs).flatMap((j: any) => steps(j).map((s) => s.run).filter(Boolean));
const GATE = "vars.NPM_PUBLISH == '1' && !github.event.release.prerelease";

/** pid and command line of every process whose command line names `path`. */
function naming(path: string): { pid: number; args: string }[] {
  const ps = Bun.spawnSync(["ps", "-A", "-o", "pid=,args="], { stdout: "pipe" }).stdout.toString();
  return ps.split("\n").map((l) => l.trim()).filter((l) => l.includes(path)).map((l) => ({ pid: Number(l.split(/\s+/)[0]), args: l }))
    .filter((p) => p.pid !== process.pid);
}
const killAll = (ps: { pid: number }[]) => { for (const p of ps) try { process.kill(p.pid, "SIGKILL"); } catch {} };

describe(".github/workflows/release.yml", () => {
  test("a published, not prerelease, release only, gated by vars.NPM_PUBLISH; contents: read, id-token and the npm environment in publish only", () => {
    expect(REL.on).toEqual({ release: { types: ["published"] } });
    expect(REL.permissions).toEqual({ contents: "read" });
    expect(Object.keys(REL.jobs)).toEqual(["pack", "smoke", "publish"]);
    for (const j of Object.values(REL.jobs) as any[]) expect(j.if).toBe(GATE);
    expect(REL.jobs.pack.permissions).toEqual({ contents: "read" });
    expect([REL.jobs.smoke.needs, REL.jobs.smoke.permissions]).toEqual(["pack", {}]);
    expect([REL.jobs.publish.needs, REL.jobs.publish.permissions, REL.jobs.publish.environment]).toEqual([["pack", "smoke"], { contents: "read", "id-token": "write" }, "npm"]);
    for (const k of ["pack", "smoke"]) expect([k, REL.jobs[k].environment]).toEqual([k, undefined]);
    // only the smoke runs the dependencies' code; publish has no checkout, bun or smoke
    for (const k of ["pack", "publish"]) expect([k, steps(REL.jobs[k]).some((s) => /package-smoke|bun add|bun install/.test(s.run ?? ""))]).toEqual([k, false]);
    for (const k of ["smoke", "publish"]) expect([k, steps(REL.jobs[k]).some((s) => s.uses?.startsWith("actions/checkout@"))]).toEqual([k, false]);
    expect(steps(REL.jobs.publish).some((s) => s.uses?.startsWith("oven-sh/setup-bun@") || /\bbun /.test(s.run ?? ""))).toBe(false);
    expect(REL.env.BUN_VERSION).toBe(CI.env.BUN_VERSION);
    // no token, no secret, no cache, no event text pasted into a script (it goes through env)
    const code = REL_TEXT.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    for (const s of ["secrets.", "NPM_TOKEN", "NODE_AUTH_TOKEN", "actions/cache@", "pull_request", "workflow_dispatch", "registry-url"]) expect([s, code.includes(s)]).toEqual([s, false]);
    for (const r of runs(REL)) expect([r.slice(0, 60), r.includes("${{")]).toEqual([r.slice(0, 60), false]);
  });

  test("no Actions cache restored: every setup-bun has no-cache, setup-node no package-manager cache", () => {
    const all = Object.values(REL.jobs).flatMap((j: any) => steps(j));
    const bun = all.filter((s) => s.uses?.startsWith("oven-sh/setup-bun@"));
    expect(bun.length).toBe(2); // pack and smoke
    for (const s of bun) expect(s.with).toEqual({ "bun-version": "${{ env.BUN_VERSION }}", "no-cache": true });
    const node = all.filter((s) => s.uses?.startsWith("actions/setup-node@"));
    expect(node.map((s) => s.with)).toEqual([{ "node-version": "24.11.1", "package-manager-cache": false }]);
  });

  test("pack: the event's tag commit, tag = package.json's version, pack, the artifacts and the sha256; nothing of a package runs", () => {
    const s = steps(REL.jobs.pack);
    const at = (f: (x: any) => boolean) => s.findIndex(f);
    const checkout = s[at((x) => x.uses?.startsWith("actions/checkout@"))];
    // no ref: a release's checkout is refs/tags/<tag> at GITHUB_SHA (a bare name would take a branch of that name first)
    expect(checkout.with).toEqual({ "persist-credentials": false });
    const tag = at((x) => x.name === "the tag is package.json's version");
    const pack = at((x) => x.id === "pack");
    const upload = s.map((x, i) => (x.uses?.startsWith("actions/upload-artifact@") ? i : -1)).filter((i) => i >= 0);
    expect([tag > 0, tag < pack, upload.length, pack < upload[0]!]).toEqual([true, true, 2, true]);
    expect(s[tag].run).toContain('[ "$TAG" = "v$v" ]');
    expect(s[tag].run).toContain('[ "$(git rev-parse HEAD)" = "$GITHUB_SHA" ]');
    expect(s[pack].run).toContain("bun pm pack --destination");
    expect(s[pack].run).toContain("sha256=");
    expect(upload.map((i) => s[i].with.name)).toEqual(["npm-tarball", "package-smoke"]);
    expect(s[upload[1]!].with.path.split("\n").filter(Boolean)).toEqual(["scripts/package-smoke.sh", "package.json"]);
    expect(REL.jobs.pack.outputs).toEqual({ file: "${{ steps.pack.outputs.file }}", sha256: "${{ steps.pack.outputs.sha256 }}" });
  });

  test("smoke: both artifacts, the tarball's sha256 checked, then scripts/package-smoke.sh --tgz on it", () => {
    const s = steps(REL.jobs.smoke);
    const dl = s.filter((x) => x.uses?.startsWith("actions/download-artifact@")).map((x) => x.with.name);
    expect(dl).toEqual(["npm-tarball", "package-smoke"]);
    const run = s.at(-1).run as string;
    expect(run).toContain('= "$SUM" ]');
    expect(run).toContain('bash "$RUNNER_TEMP/kit/scripts/package-smoke.sh" --tgz "$RUNNER_TEMP/pack/$FILE"');
  });

  test("publish: the tarball artifact only, checked (sha256, name, version, npm ≥ 11.5.1), then npm publish --provenance --access public --tag latest", () => {
    const s = steps(REL.jobs.publish);
    expect(s.filter((x) => x.uses?.startsWith("actions/download-artifact@")).map((x) => x.with.name)).toEqual(["npm-tarball"]);
    const check = s.find((x) => x.name === "the tarball is the one packed and smoked");
    for (const w of ['= "$SUM" ]', '"pi-all-you-need-${TAG#v}.tgz"', 'p.name !== "pi-all-you-need"', '[ "v$v" = "$TAG" ]', "11.5.1"]) expect([w, check.run.includes(w)]).toEqual([w, true]);
    const pub = s.at(-1);
    expect(pub.run).toBe('npm publish "$RUNNER_TEMP/pack/$FILE" --provenance --access public --tag latest');
    expect(s.indexOf(check)).toBeLessThan(s.indexOf(pub));
  });
});

describe("ci.yml's package job and the actions", () => {
  test("package: Linux and macOS, the smoke from the tarball and from git+file, nothing published, no id-token", () => {
    const p = CI.jobs.package;
    expect(p.strategy.matrix.os).toEqual(["ubuntu-latest", "macos-latest"]);
    expect(runs({ jobs: { p } })).toEqual(['bash scripts/package-smoke.sh --work "$RUNNER_TEMP/package-smoke"', 'bash scripts/package-smoke.sh --github --work "$RUNNER_TEMP/package-smoke-github"']);
    expect(CI.permissions).toEqual({ contents: "read" });
    for (const s of ["npm publish", "id-token", "NPM_PUBLISH"]) expect([s, CI_TEXT.includes(s)]).toEqual([s, false]);
  });

  test("every action in both workflows is pinned to a commit (a version comment), every checkout keeps no credentials", () => {
    for (const [name, text, wf] of [["ci.yml", CI_TEXT, CI], ["release.yml", REL_TEXT, REL]] as const) {
      const uses = [...text.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm)];
      expect(uses.length).toBeGreaterThan(2);
      for (const [, u, rest] of uses) expect([name, u, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(u!), /^\s+# v\d/.test(rest!)]).toEqual([name, u, true, true]);
      for (const j of Object.values(wf.jobs) as any[]) for (const s of steps(j)) if (s.uses?.startsWith("actions/checkout@")) expect([name, s.with?.["persist-credentials"]]).toEqual([name, false]);
    }
  });
});

describe("scripts/package-smoke.sh", () => {
  // (Stage 11.7r, D586) one `bun pm pack` for the two runs below (each packed its own: the script's pack without --tgz
  // runs in ci.yml's package job); --tgz with --link-deps is allowed (only --github refuses it)
  let packed = "";
  beforeAll(() => {
    const dest = join(tmp, "packed");
    mkdirSync(dest, { recursive: true });
    mkdirSync(join(tmp, "pack-home"), { recursive: true });
    const r = Bun.spawnSync([process.execPath, "pm", "pack", "--destination", dest, "--ignore-scripts", "--quiet"], { cwd: ROOT, env: { PATH: PATH_ENV, HOME: join(tmp, "pack-home"), TMPDIR: tmp }, stdout: "pipe", stderr: "pipe", timeout: 120_000 });
    const made = readdirSync(dest).filter((f) => f.endsWith(".tgz"));
    expect([r.exitCode, made.length]).toEqual([0, 1]);
    packed = join(dest, made[0]!);
  }, 130_000);
  test("no npm sign-in or publish; the caller's tokens, XDG folders and BUN_CONFIG_* are dropped before an install or a server; a signal ends in finish", () => {
    const code = SMOKE_CODE;
    for (const s of ["npm publish", "npm login", "npm adduser", "--otp", "~/.bun"]) expect([s, code.includes(s)]).toEqual([s, false]);
    const unset = code.slice(code.indexOf("unset GITHUB_TOKEN"), code.indexOf("export HOME="));
    for (const v of ["GITHUB_TOKEN", "NODE_AUTH_TOKEN", "NPM_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_URL", "BUN_INSTALL_GLOBAL_DIR"]) expect([v, unset.includes(v)]).toEqual([v, true]);
    expect(code).toContain("s/^\\(BUN_CONFIG_[A-Za-z0-9_]*\\)=.*/\\1/p");
    expect(code).toContain('export HOME="$W/home" BUN_INSTALL="$W/bun" BUN_INSTALL_CACHE_DIR="$W/cache"');
    expect(code).toContain('export XDG_CONFIG_HOME="$W/home/.config" XDG_CACHE_HOME="$W/cache/xdg" XDG_DATA_HOME="$W/home/.local/share"');
    expect(code).toMatch(/^trap '.*finish' INT TERM HUP$/m);
    expect(code).toContain("trap - INT TERM HUP");
  });

  test("--work naming a file: exit 2, the file kept", () => {
    const f = join(tmp, "a-file.txt");
    writeFileSync(f, "keep me\n");
    const r = Bun.spawnSync(["/bin/bash", SCRIPT, "--tgz", join(tmp, "none.tgz"), "--work", f], { cwd: tmp, env: { PATH: PATH_ENV, TMPDIR: tmp }, stdout: "pipe", stderr: "pipe", timeout: 30_000 });
    expect([r.exitCode, r.stderr.toString().includes("not a folder"), existsSync(f) && readFileSync(f, "utf8")]).toEqual([2, true, "keep me\n"]);
  });

  test("the account's XDG_CONFIG_HOME bunfig (globalBinDir) does not reach the install: the bin link is in the work folder", () => {
    // a package with no dependencies (nothing from a registry): its bin is not piayn, so the smoke fails after the install
    const pkg = join(tmp, "fake", "package");
    mkdirSync(join(pkg, "bin"), { recursive: true });
    const version = JSON.parse(read("package.json")).version;
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "pi-all-you-need", version, bin: { piayn: "bin/piayn.ts" } }));
    writeFileSync(join(pkg, "bin", "piayn.ts"), "#!/usr/bin/env bun\nconsole.log('not piayn');\n");
    const tgz = join(tmp, "fake", "piayn-fake.tgz");
    expect(Bun.spawnSync(["tar", "-czf", tgz, "-C", join(tmp, "fake"), "package"]).exitCode).toBe(0);
    const xdg = join(tmp, "xdg");
    const evil = join(tmp, "evil-bin");
    mkdirSync(xdg);
    mkdirSync(evil);
    writeFileSync(join(xdg, ".bunfig.toml"), `[install]\nglobalBinDir = "${evil}"\nregistry = "http://127.0.0.1:9/"\n`);
    const work = join(tmp, "xdg-work");
    const r = Bun.spawnSync(["/bin/bash", SCRIPT, "--tgz", tgz, "--work", work], {
      cwd: tmp, env: { PATH: PATH_ENV, TMPDIR: tmp, XDG_CONFIG_HOME: xdg, BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/" }, stdout: "pipe", stderr: "pipe", timeout: 120_000,
    });
    const out = r.stdout.toString() + r.stderr.toString();
    expect([readdirSync(evil), out.includes("ok: bun add -g piayn-fake.tgz"), out.includes("after the install") ? out : ""]).toEqual([[], true, ""]);
    expect(existsSync(work)).toBe(false);
  }, 130_000);

  test("--link-deps (no network): the packed tarball at the global place passes every check, nothing is left, a longer path's process is not swept", () => {
    const work = join(tmp, "work");
    // a process naming <work>b/…: the sweep matches "<work>/", not a prefix
    const decoy = Bun.spawn(["/bin/sh", "-c", "sleep 170; :", join(`${work}b`, "decoy")], { stdout: "ignore", stderr: "ignore", detached: true });
    try {
      const r = Bun.spawnSync(["/bin/bash", SCRIPT, "--link-deps", "--tgz", packed, "--work", work], {
        cwd: tmp, env: { PATH: PATH_ENV, TMPDIR: tmp }, stdout: "pipe", stderr: "pipe", timeout: 170_000,
      });
      const out = r.stdout.toString() + r.stderr.toString();
      expect([r.exitCode, out.includes("package-smoke: passed"), out.includes("FAIL") ? out : ""]).toEqual([0, true, ""]);
      for (const s of ["(npm, bun ", "install npm", "the web build is ok", "of piayn's own packages found", "nothing written into the installed folder", "no process left"]) expect([s, out.includes(s)]).toEqual([s, true]);
      expect(existsSync(work)).toBe(false); // removed (no --keep)
      expect(decoy.exitCode).toBe(null);
    } finally {
      process.kill(-decoy.pid, "SIGKILL"); // (Stage 11.6y) its group: sh's child sleep outlived a kill of sh alone
    }
  }, 180_000);

  test("SIGTERM while the server runs: the server and its helpers are stopped, the folder removed, not a pass", async () => {
    const work = join(tmp, "sig");
    const p = Bun.spawn(["/bin/bash", SCRIPT, "--link-deps", "--tgz", packed, "--work", work], { cwd: tmp, env: { PATH: PATH_ENV, TMPDIR: tmp }, stdout: "pipe", stderr: "pipe" });
    try {
      const until = Date.now() + 120_000;
      while (Date.now() < until && !naming(`${work}/ph`).some((x) => / serve /.test(x.args)) && p.exitCode === null) await Bun.sleep(200);
      expect(naming(`${work}/ph`).some((x) => / serve /.test(x.args))).toBe(true);
      p.kill("SIGTERM");
      const code = await Promise.race([p.exited, Bun.sleep(60_000).then(() => "timeout")]);
      const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
      await Bun.sleep(500);
      const left = naming(`${work}/`);
      killAll(left);
      expect([code, out.includes("package-smoke: passed"), left.map((x) => x.args), existsSync(work)]).toEqual([1, false, [], false]);
    } finally {
      p.kill("SIGKILL");
      killAll(naming(`${work}/`));
    }
  }, 200_000);
});
