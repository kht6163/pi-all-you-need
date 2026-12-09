// (Stage 10.9s, D550) What CI and the npm release do with the package: .github/workflows/release.yml (on a published
// release only, off until the repository variable NPM_PUBLISH is "1", npm trusted publishing with provenance and no
// token, the job that can get the OIDC token running no package's code), ci.yml's `package` job (Linux and macOS, no
// publish), and scripts/package-smoke.sh itself, run here without the network (--link-deps: the tarball unpacked at a
// global install's place, this checkout's node_modules linked beside it). actionlint is not on this machine, so the
// workflows are read as YAML and their shape is checked; every action, in both files, is pinned to a commit.
// Run: bun run t tests/package-ci.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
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
const steps = (job: any): any[] => job.steps;
const runs = (wf: any): string[] => Object.values(wf.jobs).flatMap((j: any) => steps(j).map((s) => s.run).filter(Boolean));

describe(".github/workflows/release.yml", () => {
  test("a published release only, gated by vars.NPM_PUBLISH, read + id-token at most, the id-token job without the smoke", () => {
    expect(REL.on).toEqual({ release: { types: ["published"] } });
    expect(REL.permissions).toEqual({ contents: "read", "id-token": "write" });
    expect(Object.keys(REL.jobs)).toEqual(["pack", "publish"]);
    for (const j of Object.values(REL.jobs) as any[]) expect(j.if).toBe("vars.NPM_PUBLISH == '1'");
    // the job that runs the dependencies' code cannot get the OIDC token
    expect(REL.jobs.pack.permissions).toEqual({ contents: "read" });
    expect([REL.jobs.publish.needs, REL.jobs.publish.permissions]).toEqual(["pack", undefined]);
    expect(steps(REL.jobs.publish).some((s) => s.uses?.startsWith("actions/checkout@") || /package-smoke|bun /.test(s.run ?? ""))).toBe(false);
    expect(REL.env.BUN_VERSION).toBe(CI.env.BUN_VERSION);
    // no token, no secret, no cache, no event text pasted into a script (it goes through env)
    const code = REL_TEXT.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    for (const s of ["secrets.", "NPM_TOKEN", "NODE_AUTH_TOKEN", "actions/cache@", "pull_request", "workflow_dispatch"]) expect([s, code.includes(s)]).toEqual([s, false]);
    for (const r of runs(REL)) expect([r.slice(0, 60), r.includes("${{")]).toEqual([r.slice(0, 60), false]);
  });

  test("pack: the tag's checkout, tag = package.json's version, pack, the artifact and its sha256 before the smoke runs", () => {
    const s = steps(REL.jobs.pack);
    const at = (f: (x: any) => boolean) => s.findIndex(f);
    const checkout = s[at((x) => x.uses?.startsWith("actions/checkout@"))];
    expect(checkout.with).toEqual({ ref: "${{ github.event.release.tag_name }}", "persist-credentials": false });
    const tag = at((x) => x.name === "the tag is package.json's version");
    const pack = at((x) => x.id === "pack");
    const upload = at((x) => x.uses?.startsWith("actions/upload-artifact@"));
    const smoke = at((x) => /scripts\/package-smoke\.sh --tgz /.test(x.run ?? ""));
    expect([tag > 0, tag < pack, pack < upload, upload < smoke]).toEqual([true, true, true, true]);
    expect(s[tag].run).toContain('[ "$TAG" = "v$v" ]');
    expect(s[pack].run).toContain("bun pm pack --destination");
    expect(s[pack].run).toContain("sha256=");
    expect(REL.jobs.pack.outputs).toEqual({ file: "${{ steps.pack.outputs.file }}", sha256: "${{ steps.pack.outputs.sha256 }}" });
  });

  test("publish: the artifact checked (sha256, name, version, npm ≥ 11.5.1), then npm publish --provenance --access public --tag latest", () => {
    const s = steps(REL.jobs.publish);
    const check = s.find((x) => x.name === "the tarball is the one packed and smoked");
    for (const w of ['= "$SUM" ]', 'piayn-${TAG#v}.tgz', '[ "v$v" = "$TAG" ]', "11.5.1"]) expect([w, check.run.includes(w)]).toEqual([w, true]);
    const pub = s.at(-1);
    expect(pub.run).toBe('npm publish "$RUNNER_TEMP/pack/$FILE" --provenance --access public --tag latest');
    expect(s.indexOf(check)).toBeLessThan(s.indexOf(pub));
    expect(s.find((x) => x.uses?.startsWith("actions/setup-node@")).with["node-version"]).toMatch(/^24\./);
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
  test("no npm sign-in or publish; the caller's tokens are dropped before an install or a server", () => {
    const code = SMOKE.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    for (const s of ["npm publish", "npm login", "npm adduser", "--otp", "~/.bun"]) expect([s, code.includes(s)]).toEqual([s, false]);
    const unset = code.slice(code.indexOf("unset GITHUB_TOKEN"), code.indexOf("export HOME="));
    for (const v of ["GITHUB_TOKEN", "NODE_AUTH_TOKEN", "NPM_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_URL", "BUN_INSTALL_GLOBAL_DIR"]) expect([v, unset.includes(v)]).toEqual([v, true]);
    expect(code).toContain('export HOME="$W/home" BUN_INSTALL="$W/bun" BUN_INSTALL_CACHE_DIR="$W/cache"');
  });

  test("--link-deps (no network): the packed tarball at the global place passes every check, and nothing is left", () => {
    const work = join(tmp, "work");
    const r = Bun.spawnSync(["/bin/bash", join(ROOT, "scripts", "package-smoke.sh"), "--link-deps", "--work", work], {
      cwd: tmp, env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, TMPDIR: tmp }, stdout: "pipe", stderr: "pipe", timeout: 170_000,
    });
    const out = r.stdout.toString() + r.stderr.toString();
    expect([r.exitCode, out.includes("package-smoke: passed"), out.includes("FAIL") ? out : ""]).toEqual([0, true, ""]);
    for (const s of ["(npm, bun ", "install npm", "the web build is ok", "of piayn's own packages found", "nothing written into the installed folder", "no process left"]) expect([s, out.includes(s)]).toEqual([s, true]);
    expect(existsSync(work)).toBe(false); // removed (no --keep)
  }, 180_000);
});
