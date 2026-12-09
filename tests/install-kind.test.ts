// (Stage 10.9s, D550) How piayn was installed (src/install-kind.ts installKind: no git, files only) and what that
// decides here: the commit shown (a checkout's only — a global package inside a dotfiles repository showed that
// repository's, the design's E7), --version's words, a service's working folder (a reinstall replaces the package's
// folder), Bun against engines. Layouts in temporary folders only (never the real ~/.bun).
// Run: bun run t tests/install-kind.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bunVersionProblem, findPackage, installKind, installName, specVia } from "../src/install-kind.ts";
import { serviceCwd, unitText } from "../src/service.ts";
import { plistText } from "../src/service-launchd.ts";
import { packagePreflight } from "../src/update-package.ts";
import { gitSha, versionLine, versionOf } from "../src/version.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";

cleanEnv();

const tmp = tmpHome("piayn-install-kind-");
const hostGit = hostGitFor(tmp, { trim: true });
const git = (cwd: string, ...args: string[]) => hostGit(cwd, ["-c", "commit.gpgsign=false", ...args]);
let n = 0;
const fresh = (name: string) => { const d = join(tmp, `${name}-${++n}`); mkdirSync(d, { recursive: true }); return d; };
/** (Stage 11.0a, D554) the package's name (npm refused "piayn"; the command stays piayn) */
const NAME = "pi-all-you-need";
const piayn = (dir: string, version = "2026.12.10", name = NAME) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version })); return dir; };
/** <base>/install/global/node_modules/<name>, G's package.json naming spec (and a bun.lock when given). */
function global(base: string, spec: string | undefined, lock?: string, name = NAME) {
  const G = join(base, "install", "global"), r = piayn(join(G, "node_modules", name), undefined, name);
  writeFileSync(join(G, "package.json"), JSON.stringify({ dependencies: spec === undefined ? {} : { [name]: spec } }));
  if (lock) writeFileSync(join(G, "bun.lock"), lock);
  return { G, r };
}
const SHA = "0123456789abcdef0123456789abcdef01234567";
const ghLock = (spec: string, sha = SHA, name = NAME) => `{\n  "lockfileVersion": 1,\n  "packages": {\n    "${name}": ["${name}@${spec.replace(/#.*$/, "")}#${sha}", {}, "x"],\n  },\n}\n`;

describe("installKind", () => {
  test("a checkout (a .git folder, a worktree's .git file, bun link's global link to it); an unpacked archive", () => {
    const co = piayn(fresh("co"));
    mkdirSync(join(co, ".git"));
    expect(installKind(co)).toEqual({ kind: "checkout", root: co });
    const wt = piayn(fresh("wt"));
    writeFileSync(join(wt, ".git"), "gitdir: /elsewhere\n");
    expect(installKind(wt).kind).toBe("checkout");
    // bun link: the global node_modules/pi-all-you-need is a link to the checkout
    const G = join(fresh("link"), "install", "global");
    mkdirSync(join(G, "node_modules"), { recursive: true });
    writeFileSync(join(G, "package.json"), JSON.stringify({ dependencies: { [NAME]: `link:${NAME}` } }));
    symlinkSync(co, join(G, "node_modules", NAME));
    expect(installKind(join(G, "node_modules", NAME))).toEqual({ kind: "checkout", root: co });
    const tree = piayn(fresh("tree"));
    expect(installKind(tree)).toEqual({ kind: "tree", root: tree });
    expect(installName(installKind(tree))).toBe("tree");
  });

  test("bun's global install from npm (an exact version, a range, a tag) and from GitHub (the commit bun.lock pins); a file spec", () => {
    for (const spec of ["2026.12.10", "^2026.12.9-3", "latest"]) {
      const base = fresh("npm");
      const { G, r } = global(base, spec);
      expect(installKind(r)).toEqual({ kind: "package", root: r, via: "npm", spec, globalDir: G, managed: true, bunInstall: base });
    }
    const base = fresh("gh"), spec = "github:kht6163/pi-all-you-need#v2026.12.10";
    const { G, r } = global(base, spec, ghLock(spec));
    expect(installKind(r)).toEqual({ kind: "package", root: r, via: "github", spec, globalDir: G, managed: true, bunInstall: base, commit: SHA.slice(0, 7) });
    expect(installName(installKind(r))).toBe("github");
    // (Stage 10.9zc) bun 1.4.3's `github:` install pins the short commit of GitHub's tarball folder (owner-name-<7 hex>)
    const short = global(fresh("gh"), spec, `{\n  "packages": {\n    "pi-all-you-need": ["pi-all-you-need@github:kht6163/pi-all-you-need#7e517b7", { "bin": { "piayn": "bin/piayn.ts" } }, "kht6163-pi-all-you-need-7e517b7", "sha512-x"],\n  }\n}\n`);
    expect(installKind(short.r)).toMatchObject({ via: "github", commit: "7e517b7" });
    expect(installKind(global(fresh("gh"), spec, ghLock(spec, "7e517b")).r)).not.toHaveProperty("commit");
    const file = global(fresh("file"), "file:/tmp/pi-all-you-need-2026.12.10.tgz");
    expect(installKind(file.r)).toMatchObject({ kind: "package", via: "file", managed: true });
    expect(installName(installKind(file.r))).toBe("package");
  });

  test("not bun's global folder (a project's bun add, BUN_INSTALL_GLOBAL_DIR elsewhere) or no spec: a package, not managed", () => {
    const proj = fresh("proj");
    piayn(join(proj, "node_modules", NAME));
    writeFileSync(join(proj, "package.json"), JSON.stringify({ dependencies: { [NAME]: "2026.12.10" } }));
    expect(installKind(join(proj, "node_modules", NAME))).toEqual({ kind: "package", root: join(proj, "node_modules", NAME), via: "npm", spec: "2026.12.10", globalDir: proj, managed: false });
    const nospec = global(fresh("nospec"), undefined);
    expect(installKind(nospec.r)).toMatchObject({ kind: "package", via: "other", spec: "", managed: false });
  });

  test("(Stage 11.0a, D554) the old name: a GitHub install of v2026.12.9-4 at node_modules/piayn is legacy, and [Update] refuses it with the commands that remove it first", () => {
    const spec = "github:kht6163/pi-all-you-need#v2026.12.9-4";
    const old = global(fresh("legacy"), spec, ghLock(spec, SHA, "piayn"), "piayn");
    const k = installKind(old.r);
    expect(k).toMatchObject({ kind: "package", via: "github", spec, managed: true, commit: SHA.slice(0, 7), legacy: true });
    expect(installName(k)).toBe("github");
    expect(packagePreflight(k, "v2026.12.11", "kht6163/pi-all-you-need")).toEqual({ ok: false, code: "update_legacy_name", params: { commands: ["bun remove -g piayn", "bun install -g github:kht6163/pi-all-you-need#v2026.12.11"] } });
    const npm = global(fresh("legacy"), "2026.12.9-4", undefined, "piayn");
    expect(packagePreflight(installKind(npm.r), "v2026.12.11", "kht6163/pi-all-you-need")).toEqual({ ok: false, code: "update_legacy_name", params: { commands: ["bun remove -g piayn", "bun install -g pi-all-you-need@2026.12.11"] } });
    // the new name: not legacy, and the spec [Update] installs names it
    const now = global(fresh("npm"), "2026.12.9-4");
    expect(installKind(now.r)).not.toHaveProperty("legacy");
    expect(packagePreflight(installKind(now.r), "v2026.12.11", "kht6163/pi-all-you-need")).toMatchObject({ ok: true, via: "npm", spec: "pi-all-you-need@2026.12.11" });
  });

  test("specVia", () => {
    const cases: [string, string][] = [
      ["2026.12.10", "npm"], ["^1.2.3", "npm"], [">=1 <2", "npm"], ["latest", "npm"], ["npm:piayn@1", "npm"], ["*", "npm"],
      ["github:o/n#v1", "github"], ["git+https://github.com/o/n.git#v1", "github"], ["https://github.com/o/n", "github"], ["git+ssh://git@github.com/o/n.git", "github"], ["o/n#v1", "github"],
      ["file:../p", "file"], ["git+file:///r#v1", "file"], ["/abs/p.tgz", "file"], ["./p", "file"], ["https://example.com/p.tgz", "file"],
      ["git+https://gitlab.com/o/n.git", "other"],
    ];
    for (const [spec, via] of cases) expect([spec, specVia(spec)]).toEqual([spec, via]);
  });

  test("findPackage: node's lookup, from the folder up", () => {
    const top = fresh("lookup"), deep = join(top, "node_modules", "piayn");
    piayn(deep);
    mkdirSync(join(top, "node_modules", "a"), { recursive: true });
    writeFileSync(join(top, "node_modules", "a", "package.json"), "{}");
    expect(findPackage("a", deep)).toBe(join(top, "node_modules", "a"));
    mkdirSync(join(deep, "node_modules", "a"), { recursive: true });
    writeFileSync(join(deep, "node_modules", "a", "package.json"), "{}");
    expect(findPackage("a", deep)).toBe(join(deep, "node_modules", "a"));
    expect(findPackage("not-there-at-all-x", deep)).toBeUndefined();
  });
});

describe("what it decides", () => {
  test("the commit: a checkout's own; a global package inside a dotfiles repository shows none (E7), a GitHub one the locked commit", () => {
    const dot = fresh("dotfiles");
    git(dot, "init", "-q");
    writeFileSync(join(dot, ".profile"), "x\n");
    git(dot, "add", "-A");
    git(dot, "commit", "-q", "-m", "dotfiles");
    const { r } = global(join(dot, ".bun"), "2026.12.10");
    expect(gitSha(r)).toBeUndefined();
    expect(versionOf(r)).toEqual({ version: "2026.12.10", bun: Bun.version, install: "npm" });
    expect(versionLine(versionOf(r))).toBe(`piayn 2026.12.10 (npm, bun ${Bun.version})`);
    const spec = "github:kht6163/pi-all-you-need#v2026.12.10";
    const gh = global(join(dot, "gh"), spec, ghLock(spec));
    expect(versionOf(gh.r)).toEqual({ version: "2026.12.10", commit: SHA.slice(0, 7), bun: Bun.version, install: "github" });
    expect(versionLine(versionOf(gh.r))).toBe(`piayn 2026.12.10 (github ${SHA.slice(0, 7)}, bun ${Bun.version})`);
    // an archive unpacked in the repository: no commit either; the repository itself is a checkout
    const tree = piayn(join(dot, "piayn-2026.12.10"));
    expect(versionOf(tree)).toEqual({ version: "2026.12.10", bun: Bun.version, install: "tree" });
    expect(versionLine(versionOf(tree))).toBe(`piayn 2026.12.10 (bun ${Bun.version})`);
    piayn(dot, "1.0.0");
    expect(versionOf(dot)).toEqual({ version: "1.0.0", commit: git(dot, "rev-parse", "--short", "HEAD"), bun: Bun.version, install: "checkout" });
    expect(versionLine({ version: "1.0.0", commit: "abc1234", bun: "1.4.3", install: "checkout" })).toBe("piayn 1.0.0 (abc1234, bun 1.4.3)");
  });

  test("a service's working folder: the checkout's own, else the serve's home (systemd unit and launchd plist)", () => {
    const co = piayn(fresh("svc-co"));
    mkdirSync(join(co, ".git"));
    const { r } = global(fresh("svc-pkg"), "2026.12.10");
    const tree = piayn(fresh("svc-tree"));
    expect([serviceCwd(co, "/h/.piayn"), serviceCwd(r, "/h/.piayn"), serviceCwd(tree, "/h/.piayn")]).toEqual([{}, { cwd: "/h/.piayn" }, { cwd: "/h/.piayn" }]);
    const unit = (repo: string) => unitText({ exec: "/b/bun", repo, serve: [], env: {}, ...serviceCwd(repo, "/h/.piayn") }).split("\n");
    expect(unit(co)).toContain(`WorkingDirectory=${co}`);
    expect(unit(r)).toContain("WorkingDirectory=/h/.piayn");
    expect(unit(r).find((l) => l.startsWith("ExecStart="))).toBe(`ExecStart=/b/bun ${r}/bin/piayn.ts serve --supervise`);
    expect(() => unitText({ exec: "/b/bun", repo: r, serve: [], env: {}, cwd: "rel" })).toThrow("must be absolute");
    const plist = (repo: string) => plistText({ label: "local.piayn", exec: "/b/bun", repo, serve: [], env: {}, log: "/h/.piayn/logs/service.log", ...serviceCwd(repo, "/h/.piayn") });
    expect(plist(co)).toContain(`<key>WorkingDirectory</key>\n\t<string>${co}</string>`);
    expect(plist(r)).toContain("<key>WorkingDirectory</key>\n\t<string>/h/.piayn</string>");
    expect(plist(r)).toContain(`<string>${r}/bin/piayn.ts</string>`);
  });

  test("Bun against engines: below 1.4 serve stops with a sentence, below engines a warning", () => {
    expect(bunVersionProblem("1.4.3", ">=1.4.3")).toEqual({});
    expect(bunVersionProblem("1.5.0", ">=1.4.3")).toEqual({});
    expect(bunVersionProblem("1.4.2", ">=1.4.3")).toEqual({ warn: "piayn is tested with Bun 1.4.3 or later (this is 1.4.2); run `bun upgrade` if something fails" });
    expect(bunVersionProblem("1.3.9", ">=1.4.3")).toEqual({ stop: "piayn needs Bun 1.4.3 or later (this is 1.3.9): run `bun upgrade`" });
    expect(bunVersionProblem("1.3.9", undefined)).toEqual({ stop: "piayn needs Bun 1.4.0 or later (this is 1.3.9): run `bun upgrade`" });
    expect(bunVersionProblem(Bun.version, ">=1.4.3")).toEqual({});
  });
});
