// Push's host git (Stage 3.5d, D116; src/git-host.ts; design push.md §4, §8.2), without GitHub and without any network:
// - the argv allowlist: every builder's exact argv, the runner's rebuild (allowedGitHostArgs) taking those and nothing
//   else (--upload-pack, another -c, a forced or `+` push, tags, other lease forms, a non-hex id, an odd branch, another
//   URL, a file: remote), refused before any spawn; (Stage 11.6z, D584) and each of those without its step's one newer
//   option (an older git's form: --no-write-fetch-head, --no-object-names), at its place only;
// - the fixed prefix byte for byte (review S2: the credential settings' order), the remote override changing exactly the
//   URL base, the protocol and the helper's scope, and the production default;
// - the environments: built from a polluted server environment (no GIT_DIR / GIT_SSH_COMMAND / proxies / traces /
//   GIT_CONFIG_* / GIT_EXEC_PATH / XDG_CONFIG_HOME), HOME the server's empty folder, gh only for remote steps, the jail's
//   (no gh, no token, the mirror as the alternate);
// - isPushBranch, the version check, gitHostPath (Linux: only under /usr; Stage 10.5e c2, D520, macOS: the Command Line
//   Tools' or Xcode's git in a chain of root's folders, never /usr/bin/git's xcrun shim, homebrew's or a writable folder's);
// - (Stage 10.5e c2, D520) the limits as /bin/sh's ulimit (no prlimit): -f in 512-byte blocks, -n, -v in KiB;
// - the mirror and quarantine allowlists (lstat: links, planted files, a changed config);
// - the runner: refusals without a spawn (allowlist, gh's config with http_unix_socket, no git; Stage 6.5j, D354: no
//   project list), the sh ulimit prefix on every spawn (prlimit and setpriv until Stage 10.5e), a pgid file while a git runs,
//   a jail step on the host (Stage 6.3f, D349: no bwrap, none needed: the jail's environment as the whole environment,
//   the quarantine repository as cwd, the mirror untouched through the alternate, killed with its group), and
//   (git-http-backend behind a loopback server) gh's credential helper as the only credential: a ~/.netrc in the
//   server's HOME is never read, an abort kills the group.
// Run: bun test tests/git-host.test.ts
import { describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createGhChecks, ghEnv } from "../src/github.ts";
import {
  allowedGitHostArgs, createGitHost, GIT_HOST_CONFIG, GITHUB_REMOTE, gitHostArgs, gitHostEnv, gitHostPath, gitHostPrefix, gitJailEnv, gitRemote,
  gitVersionOk, isPushBranch, MIRROR_CONFIG, mirrorState, olderGitArgs, PushError, quarantinePack, remoteUrl, dropRefsInput, ulimitPrefix, type GitHost,
} from "../src/git-host.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { FAKE_GH_TOKEN, gitHttpRemote, gitIn, HTTP_BACKEND } from "./helpers/git-remote.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();
const tmp = tmpHome("piayn-githost-");
/** (Stage 10.6g) This computer's OS as the host steps take it: their ulimit prefix (macOS: soft) and where git is pinned. */
const OS = process.platform === "darwin" ? "darwin" : "linux";
/** Where this computer's host git is pinned: under /usr (Linux); the Command Line Tools' or Xcode's (macOS, D520). */
const HOST_GIT_DIR = OS === "darwin" ? /^\/(Library\/Developer\/CommandLineTools|Applications\/Xcode[^/]*\.app)\// : /^\/usr\//;
const H = "a".repeat(40), H2 = "b".repeat(40), H3 = "c".repeat(40);
const refused = (f: () => unknown): string => { try { f(); return "built"; } catch (e: any) { return e instanceof PushError ? `${e.code}: ${e.message}` : String(e); } };

describe("the argv allowlist", () => {
  const R = GITHUB_REMOTE, PD = "/h/data/push";
  const ok = { remote: R, pushDir: PD };
  const all: [Parameters<typeof allowedGitHostArgs>[0], string[]][] = [
    ["init", gitHostArgs.init("/h/data/push/pabcdefghij/acme__api.git")],
    ["lsRemote", gitHostArgs.lsRemote(R, "acme/api", "feat/x", "main")],
    ["fetchRemote", gitHostArgs.fetchRemote(R, "acme/api", "12", "feat/x", "main")],
    ["fetchRemote", gitHostArgs.fetchRemote(R, "acme/api", "12", undefined, "main")],
    ["fetchBundle", gitHostArgs.fetchBundle("/h/data/push/tmp/0123.bundle", "feat/x")],
    ["revParse", gitHostArgs.revParse(H)], ["catExists", gitHostArgs.catExists(H)],
    ["isAncestor", gitHostArgs.isAncestor(H, H2)], ["mergeBase", gitHostArgs.mergeBase(H, H2)],
    ["count", gitHostArgs.count(H, [H2, H3])], ["count", gitHostArgs.count(H, [])], ["roots", gitHostArgs.roots(H, [H2])],
    ["log", gitHostArgs.log(H, [H2])], ["diffstat", gitHostArgs.diffstat(H2, H)], ["objects", gitHostArgs.objects(H, [H2, H3])],
    ["catBatch", gitHostArgs.catBatch()], ["packIndex", gitHostArgs.packIndex()],
    ["push", gitHostArgs.push(R, "acme/api", H, "feat/x", "")], ["push", gitHostArgs.push(R, "acme/api", H, "feat/x", H2)], ["dropRefs", gitHostArgs.dropRefs()],
    ["ciPaths", gitHostArgs.ciPaths(H2, H)], ["batchCheck", gitHostArgs.batchCheck()],
  ];

  test("every builder's exact argv", () => {
    expect(Object.fromEntries(all.map(([k, a], i) => [`${i} ${k}`, a.join(" ")]))).toEqual({
      "0 init": "init --bare --quiet --template= /h/data/push/pabcdefghij/acme__api.git",
      "1 lsRemote": "ls-remote --heads https://github.com/acme/api.git refs/heads/feat/x refs/heads/main",
      "2 fetchRemote": "-c fetch.fsckObjects=false -c transfer.fsckObjects=false fetch --quiet --no-tags --no-write-fetch-head --no-recurse-submodules https://github.com/acme/api.git +refs/heads/feat/x:refs/piayn/s12/remote +refs/heads/main:refs/piayn/s12/base",
      "3 fetchRemote": "-c fetch.fsckObjects=false -c transfer.fsckObjects=false fetch --quiet --no-tags --no-write-fetch-head --no-recurse-submodules https://github.com/acme/api.git +refs/heads/main:refs/piayn/s12/base",
      "4 fetchBundle": "-c transfer.fsckObjects=true -c fetch.fsckObjects=true -c fetch.unpackLimit=1 -c transfer.unpackLimit=1 fetch --quiet --no-tags --no-write-fetch-head /h/data/push/tmp/0123.bundle +refs/heads/feat/x:refs/piayn/head",
      "5 revParse": `rev-parse --verify --quiet ${H}^{commit}`,
      "6 catExists": `cat-file -e ${H}^{commit}`,
      "7 isAncestor": `merge-base --is-ancestor ${H} ${H2}`,
      "8 mergeBase": `merge-base ${H} ${H2}`,
      "9 count": `rev-list --count ${H} --not ${H2} ${H3}`,
      "10 count": `rev-list --count ${H} --not`,
      "11 roots": `rev-list --max-parents=0 ${H} --not ${H2}`,
      "12 log": `log -z --no-decorate --no-show-signature --format=%h%x00%s%x00%an%x00%ae%x00%cn%x00%ce -n 21 ${H} --not ${H2}`,
      "13 diffstat": `diff-tree -r -z --no-renames --raw --numstat ${H2} ${H}`,
      "14 objects": `rev-list --objects --no-object-names ${H} --not ${H2} ${H3}`,
      "15 catBatch": "cat-file --batch",
      "16 packIndex": "show-index",
      "17 push": `push --porcelain --no-verify --no-follow-tags --no-recurse-submodules --no-signed --force-with-lease=refs/heads/feat/x: https://github.com/acme/api.git ${H}:refs/heads/feat/x`,
      "18 push": `push --porcelain --no-verify --no-follow-tags --no-recurse-submodules --no-signed --force-with-lease=refs/heads/feat/x:${H2} https://github.com/acme/api.git ${H}:refs/heads/feat/x`,
      "19 dropRefs": "update-ref --stdin",
      "20 ciPaths": `diff-tree -r -z --no-renames --name-only ${H2} ${H} -- .github .husky .devcontainer .gitmodules .vscode/tasks.json`,
      "21 batchCheck": "cat-file --batch-check",
    });
    // (Stage 11.6z, D584) a git older than the step's one newer option: the same argv without it, the only other form
    expect(all.map(([k, a]) => olderGitArgs(k, a)?.join(" ")).filter(Boolean)).toEqual([
      "-c fetch.fsckObjects=false -c transfer.fsckObjects=false fetch --quiet --no-tags --no-recurse-submodules https://github.com/acme/api.git +refs/heads/feat/x:refs/piayn/s12/remote +refs/heads/main:refs/piayn/s12/base",
      "-c fetch.fsckObjects=false -c transfer.fsckObjects=false fetch --quiet --no-tags --no-recurse-submodules https://github.com/acme/api.git +refs/heads/main:refs/piayn/s12/base",
      "-c transfer.fsckObjects=true -c fetch.fsckObjects=true -c fetch.unpackLimit=1 -c transfer.unpackLimit=1 fetch --quiet --no-tags /h/data/push/tmp/0123.bundle +refs/heads/feat/x:refs/piayn/head",
      `rev-list --objects ${H} --not ${H2} ${H3}`,
    ]);
    expect(dropRefsInput(["12", "7"])).toBe("delete refs/piayn/s12/remote\ndelete refs/piayn/s12/base\ndelete refs/piayn/s7/remote\ndelete refs/piayn/s7/base\n");
  });

  test("allowedGitHostArgs takes exactly those and refuses every other argv", () => {
    for (const [step, a] of all) expect([allowedGitHostArgs(step, a, ok), allowedGitHostArgs(step, olderGitArgs(step, a) ?? a, ok)]).toEqual([true, true]);
    const push = gitHostArgs.push(R, "acme/api", H, "feat/x", "");
    const fr = gitHostArgs.fetchRemote(R, "acme/api", "12", "feat/x", "main"), fb = gitHostArgs.fetchBundle("/h/data/push/tmp/0123.bundle", "feat/x");
    const drop = (a: string[], x: string) => a.filter((y) => y !== x);
    const bad: [Parameters<typeof allowedGitHostArgs>[0], string[]][] = [
      ["push", [...push.slice(0, 6), "--upload-pack=x", ...push.slice(6)]],
      ["push", push.map((a) => a.replace(`${H}:`, `+${H}:`))],
      ["push", [...push.slice(0, 6), "--force", ...push.slice(7)]],
      ["push", push.map((a) => (a.startsWith("--force-with-lease") ? "--force-with-lease" : a))],
      ["push", push.map((a) => (a.startsWith("--force-with-lease") ? "--force-with-lease=refs/heads/other:" : a))],
      ["push", push.map((a) => (a.startsWith("--force-with-lease") ? `--force-with-lease=feat/x:${H2}` : a))],
      ["push", [...push, "--tags"]],
      ["push", [...push.slice(0, 1), "-o", "x", ...push.slice(1)]],
      ["push", push.map((a) => a.replace("https://github.com/", "https://evil.example/"))],
      ["push", push.map((a) => a.replace("https://github.com/acme/api.git", "file:///h/x.git"))],
      ["push", push.map((a) => a.replace("https://github.com/acme/api.git", "/h/x.git"))],
      ["push", push.map((a) => a.replace(":refs/heads/feat/x", ":refs/tags/v1"))],
      ["push", push.map((a) => a.replace(H, "HEAD"))],
      ["lsRemote", ["ls-remote", "--heads", "https://github.com/acme/api.git", "refs/heads/-x", "refs/heads/main"]],
      ["lsRemote", ["ls-remote", "--heads", "--upload-pack=touch /tmp/x", "https://github.com/acme/api.git", "refs/heads/a"]],
      ["lsRemote", ["ls-remote", "--heads", "https://github.com/acme/../api.git", "refs/heads/a", "refs/heads/main"]],
      ["fetchRemote", gitHostArgs.fetchRemote(R, "acme/api", "12", "feat/x", "main").map((a) => a.replace("transfer.fsckObjects=false", "core.fsmonitor=x"))],
      ["fetchRemote", [...gitHostArgs.fetchRemote(R, "acme/api", "12", "feat/x", undefined), "+refs/heads/b:refs/piayn/s13/base"]],
      ["fetchRemote", gitHostArgs.fetchRemote(R, "acme/api", "12", "feat/x", "main").map((a) => a.replace("refs/piayn/s12/remote", "refs/heads/main"))],
      ["fetchBundle", gitHostArgs.fetchBundle("/h/data/push/tmp/0123.bundle", "feat/x").map((a) => a.replace("/h/data/push/tmp", "/h/project"))],
      ["fetchBundle", gitHostArgs.fetchBundle("/h/data/push/tmp/0123.bundle", "feat/x").map((a) => a.replace("fsckObjects=true", "fsckObjects=false"))],
      ["init", ["init", "--bare", "--quiet", "--template=", "/h/project/x"]],
      ["init", ["init", "--bare", "--quiet", "--template=/h/t", "/h/data/push/x"]],
      ["init", ["init", "--bare", "--quiet", "--template=", "/h/data/push/../x"]],
      ["revParse", ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]],
      ["revParse", ["rev-parse", "--verify", "--quiet", `${H.toUpperCase()}^{commit}`]],
      ["count", ["rev-list", "--count", H, "--not", H2, H3, H]],
      ["count", ["rev-list", "--count", H, "--all"]],
      ["log", gitHostArgs.log(H, [H2]).map((a) => (a.startsWith("--format") ? "--format=%B" : a))],
      ["log", [...gitHostArgs.log(H, [H2]).slice(0, 1), "--ext-diff", ...gitHostArgs.log(H, [H2]).slice(1)]],
      ["catBatch", ["cat-file", "--batch", "--follow-symlinks"]],
      ["batchCheck", ["cat-file", "--batch-check", "--batch-all-objects"]],
      ["dropRefs", ["update-ref", "-d", "refs/heads/main"]],
      ["objects", ["rev-list", "--objects", H, "--not", H2, "--no-object-names"]],
      ["objects", ["rev-list", "--objects", "--no-object-names", "--no-object-names", H, "--not", H2]],
      // (Stage 11.6z) only the step's one newer option may be missing, and only that: never another, never it elsewhere
      ["fetchRemote", drop(fr, "--no-recurse-submodules")],
      ["fetchRemote", [...drop(fr, "--no-write-fetch-head"), "--no-write-fetch-head"]],
      ["fetchRemote", drop(drop(fr, "--no-write-fetch-head"), "--quiet")],
      ["fetchRemote", [...fr.slice(0, 7), "--no-auto-gc", ...fr.slice(7)]],
      ["fetchBundle", drop(fb, "--no-tags")],
      ["fetchBundle", drop(drop(fb, "--no-write-fetch-head"), "--no-tags")],
      ["fetchBundle", drop(fb, "--no-write-fetch-head").map((a) => a.replace("fsckObjects=true", "fsckObjects=false"))],
      ["revParse", gitHostArgs.revParse(H).filter((a) => a !== "--quiet")],
      ["revParse", gitHostArgs.catExists(H)],
      ["catExists", gitHostArgs.revParse(H)],
      ["ciPaths", [...gitHostArgs.ciPaths(H2, H).slice(0, 8), ".", ...gitHostArgs.ciPaths(H2, H).slice(8)]],
      ["ciPaths", gitHostArgs.ciPaths(H2, H).slice(0, 7)],
      ["ciPaths", gitHostArgs.ciPaths(H2, H).map((a) => (a === ".github" ? ":(glob).github" : a))],
      ["ciPaths", gitHostArgs.ciPaths(H2, H).map((a) => (a === "--name-only" ? "--raw" : a))],
      ["diffstat", gitHostArgs.ciPaths(H2, H)],
    ];
    expect(bad.map(([s, a]) => allowedGitHostArgs(s, a, ok)).map((x, i) => `${i} ${x}`)).toEqual(bad.map((_, i) => `${i} false`));
    // the builders refuse bad values (never escape them)
    expect([
      refused(() => gitHostArgs.push(R, "acme/api", H, "main~1", "")), refused(() => gitHostArgs.push(R, "acme/api", H, "refs/heads/x", "")),
      refused(() => gitHostArgs.push(R, "acme/api", H, "x", "HEAD")), refused(() => gitHostArgs.push(R, "acme", H, "x", "")),
      refused(() => gitHostArgs.fetchRemote(R, "acme/api", "x1", "a", "main")), refused(() => gitHostArgs.fetchRemote(R, "acme/api", "1", undefined, undefined)),
      refused(() => gitHostArgs.count(H, [H, H, H])), refused(() => gitHostArgs.init("relative/x")),
    ]).toEqual([
      "push_failed: refused: not a branch push takes", "push_failed: refused: not a branch push takes", "push_failed: refused: not an object id",
      "push_failed: refused: not a repository", "push_failed: refused: not a session id", "push_failed: refused: nothing to fetch",
      "push_failed: refused: too many excluded commits", "push_failed: refused: not a path",
    ]);
  });

  test("the remote: GitHub by default, a loopback http base only (URL, protocol and helper scope change together)", () => {
    expect(gitRemote()).toBe(GITHUB_REMOTE);
    expect(gitRemote("")).toBe(GITHUB_REMOTE);
    expect(remoteUrl(GITHUB_REMOTE, "o/n")).toBe("https://github.com/o/n.git");
    expect(gitRemote("http://127.0.0.1:4567/")).toEqual({ base: "http://127.0.0.1:4567/", protocol: "http", credential: "http://127.0.0.1:4567" });
    for (const bad of ["file:///tmp/x/", "http://localhost:1/", "https://127.0.0.1:1/", "http://127.0.0.1:1/x/", "http://127.0.0.1:99999/", "http://u@127.0.0.1:1/", "http://127.0.0.1:1", "http://127.0.0.1:0/", "http://127.0.0.2:1/"]) {
      expect(() => gitRemote(bad)).toThrow(/only http:\/\/127\.0\.0\.1/);
    }
    const T = gitRemote("http://127.0.0.1:4567/");
    const a = gitHostArgs.push(T, "o/n", H, "b", "");
    expect(a[7]).toBe("http://127.0.0.1:4567/o/n.git");
    expect(allowedGitHostArgs("push", a, { remote: T, pushDir: "/h" })).toBe(true);
    expect(allowedGitHostArgs("push", a, { remote: GITHUB_REMOTE, pushDir: "/h" })).toBe(false); // a runner takes its own remote's URLs only
    expect(allowedGitHostArgs("push", gitHostArgs.push(GITHUB_REMOTE, "o/n", H, "b", ""), { remote: T, pushDir: "/h" })).toBe(false);
  });
});

describe("the prefix and the environments", () => {
  test("the prefix, byte for byte (production: https, gh's helper scoped to https://github.com after the reset)", () => {
    const p = gitHostPrefix("/h/data/push/pabcdefghij/acme__api.git", "remote", GITHUB_REMOTE, "/usr/bin/gh");
    expect(p.join("\n")).toBe([
      "--git-dir=/h/data/push/pabcdefghij/acme__api.git", "--no-replace-objects",
      ...[
        "core.hooksPath=/dev/null", "core.fsmonitor=false", "core.attributesFile=/dev/null", "core.askPass=",
        "core.sshCommand=/bin/false", "core.gitProxy=", "core.alternateRefsCommand=", "safe.bareRepository=explicit",
        "gc.auto=0", "maintenance.auto=false", "pack.threads=1", "core.deltaBaseCacheLimit=32m", "core.bigFileThreshold=8m",
        "core.packedGitWindowSize=32m", "core.packedGitLimit=256m",
        "core.commitGraph=false", "core.multiPackIndex=false", "pack.useBitmaps=false", "push.useBitmaps=false",
        "fetch.writeCommitGraph=false", "pack.writeReverseIndex=false",
        "fetch.recurseSubmodules=false", "submodule.recurse=false",
        "transfer.bundleURI=false", "fetch.bundleURI=", "push.followTags=false", "push.gpgSign=false", "push.recurseSubmodules=no",
        "http.followRedirects=false", "http.lowSpeedLimit=1000", "http.lowSpeedTime=60",
        "http.proxy=", "http.sslVerify=true", "http.extraHeader=", "http.cookieFile=", "http.emptyAuth=false",
        "protocol.allow=never", "protocol.https.allow=always",
        "credential.helper=", "credential.useHttpPath=false",
        "credential.https://github.com.helper=!'/usr/bin/gh' auth git-credential",
      ].flatMap((c) => ["-c", c]),
    ].join("\n"));
    expect(GIT_HOST_CONFIG.some((c) => /sslCA/.test(c))).toBe(false); // (an empty CA file breaks every https request)
    // a step with no remote: no protocol, no helper; the bundle: file only; the test remote: http and its own origin
    const none = gitHostPrefix("/h/data/push/x", "none", GITHUB_REMOTE, "/usr/bin/gh");
    expect(none.slice(-6)).toEqual(["-c", "protocol.allow=never", "-c", "credential.helper=", "-c", "credential.useHttpPath=false"]);
    expect(gitHostPrefix("/h/data/push/x", "file", GITHUB_REMOTE).slice(-8, -4)).toEqual(["-c", "protocol.allow=never", "-c", "protocol.file.allow=always"]);
    const T = gitHostPrefix("/h/data/push/x", "remote", gitRemote("http://127.0.0.1:4567/"), "/t/gh");
    expect(T.slice(-8)).toEqual(["-c", "protocol.http.allow=always", "-c", "credential.helper=", "-c", "credential.useHttpPath=false", "-c", "credential.http://127.0.0.1:4567.helper=!'/t/gh' auth git-credential"]);
    // a gh path that could leave the helper's quotes is refused
    expect(refused(() => gitHostPrefix("/h/data/push/x", "remote", GITHUB_REMOTE, "/t/g'h"))).toBe("push_failed: refused: gh's path");
    expect(refused(() => gitHostPrefix("/h/data/push/x", "remote", GITHUB_REMOTE, "/t/g h"))).toBe("push_failed: refused: gh's path");
  });

  test("the host environment is built from a polluted one; the jail's has no gh, token or server variable", () => {
    const from = {
      PATH: "/evil/bin:/usr/bin", HOME: "/home/u", GH_TOKEN: "t", GITHUB_TOKEN: "t2", GH_CONFIG_DIR: "/home/u/.config/gh", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus",
      XDG_RUNTIME_DIR: "/run/user/1", XDG_CONFIG_HOME: "/home/u/.config", GIT_DIR: "/evil", GIT_SSH_COMMAND: "touch /tmp/x", HTTPS_PROXY: "http://evil:1", https_proxy: "http://evil:1",
      GIT_TRACE: "1", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "touch x", GIT_EXEC_PATH: "/evil", NETRC: "/evil", GIT_SSL_NO_VERIFY: "1",
      CURL_CA_BUNDLE: "/evil", SSH_AUTH_SOCK: "/evil", GH_HOST: "evil.example", GH_REPO: "o/n", LANG: "en_US.UTF-8", LC_CTYPE: "ko_KR.UTF-8", GIT_ALTERNATE_OBJECT_DIRECTORIES: "/evil",
    };
    const o = { from, pushHome: "/h/data/push/home", ghConfigDir: "/home/u/.config/gh" };
    const remote = gitHostEnv("remote", GITHUB_REMOTE, o);
    for (const k of ["GIT_DIR", "GIT_SSH_COMMAND", "HTTPS_PROXY", "https_proxy", "GIT_TRACE", "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_EXEC_PATH", "NETRC", "GIT_SSL_NO_VERIFY", "CURL_CA_BUNDLE", "SSH_AUTH_SOCK", "XDG_CONFIG_HOME", "GH_REPO", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CEILING_DIRECTORIES"]) expect(remote[k]).toBeUndefined();
    expect(remote).toMatchObject({
      PATH: "/usr/bin:/bin", HOME: "/h/data/push/home", GH_CONFIG_DIR: "/home/u/.config/gh", GH_TOKEN: "t", GITHUB_TOKEN: "t2", GH_HOST: "github.com", LC_ALL: "C",
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ATTR_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "/bin/false", GIT_PROTOCOL_FROM_USER: "0",
      GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_OPTIONAL_LOCKS: "0", GIT_ALLOW_PROTOCOL: "https", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus",
    });
    expect(gitHostEnv("remote", gitRemote("http://127.0.0.1:9/"), o).GIT_ALLOW_PROTOCOL).toBe("http");
    // gh's config folder is the one the server's checks were made for, even when the server's env named another way
    expect(gitHostEnv("remote", GITHUB_REMOTE, { ...o, from: { ...from, GH_CONFIG_DIR: undefined } }).GH_CONFIG_DIR).toBe("/home/u/.config/gh");
    const none = gitHostEnv("none", GITHUB_REMOTE, o);
    expect(Object.keys(none).filter((k) => /^(GH_|GITHUB_TOKEN|DBUS|XDG_)/.test(k))).toEqual([]);
    expect(none.GIT_ALLOW_PROTOCOL).toBe("");
    expect(gitJailEnv("file", "/h/data/push/tmp/q-1", "/h/data/push/p/o__n.git")).toEqual({
      PATH: "/usr/bin:/bin", LANG: "C.UTF-8", LC_ALL: "C", HOME: "/h/data/push/tmp/q-1", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_ATTR_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "/bin/false", GIT_PROTOCOL_FROM_USER: "0", GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_OPTIONAL_LOCKS: "0",
      GIT_ALLOW_PROTOCOL: "file", GIT_ALTERNATE_OBJECT_DIRECTORIES: "/h/data/push/p/o__n.git/objects",
    });
    expect(gitJailEnv("none", "/q", "/m").GIT_ALLOW_PROTOCOL).toBe("");
  });

  test("names: isPushBranch, the version, gitHostPath (only a git under /usr)", () => {
    maskingOn();
    const yes = ["feat", "feat/login", "fix-1.2_x", "a".repeat(100), "release/1.0"];
    const no = ["", "a".repeat(101), "HEAD", "refs/heads/x", "heads/x", "tags/v1", "remotes/o/x", "-x", "x..y", "x.lock", "x/", "x y", "x~1", "a^", "x:y", "ü", "a@{1}", "a".repeat(40), "A".repeat(40), "b".repeat(64), "x\ny", "ghp_" + "a".repeat(36)];
    expect(yes.filter((b) => !isPushBranch(b))).toEqual([]);
    expect(no.filter((b) => isPushBranch(b))).toEqual([]);
    expect(["git version 2.53.0", "git version 2.38.0", "git version 2.25.1", "git version 2.17.1", "git version 3.0.1"].map(gitVersionOk)).toEqual([true, true, true, true, true]);
    expect(["git version 2.16.6", "git version 1.99.0", "", "version 2.50", "git version x"].map(gitVersionOk)).toEqual([false, false, false, false, false]);
    expect(gitHostPath({ PATH: "/usr/bin:/bin" })?.real).toMatch(HOST_GIT_DIR);
    const fake = join(tmp, "fakegit");
    writeFileSync(fake, "#!/bin/sh\n");
    chmodSync(fake, 0o755);
    expect(gitHostPath({ PIAYN_GIT: fake })).toBeUndefined(); // (not under /usr: a folder of the user's, D349)
    // (a PATH without a git under /usr: none on Linux; macOS pins its git at fixed places, never by PATH, D520)
    expect(gitHostPath({ PATH: `${tmp}:relative` })).toEqual(OS === "darwin" ? gitHostPath({ PATH: "/usr/bin:/bin" }) : undefined);
    expect(gitHostPath({ PIAYN_GIT: "relative/git" })).toBeUndefined();
  });

  test("(Stage 10.5e c2, D520) gitHostPath on macOS: the Command Line Tools' or Xcode's git in a chain of root's folders; never /usr/bin/git (xcrun's shim), homebrew's, or one under a folder others can write", () => {
    // a pretend Mac: every path's owner, mode and kind (links resolved as realpath would); nothing on this disk is read
    type E = { uid: number; mode: number; kind: "f" | "d" | "l"; to?: string };
    const dir = (uid = 0, mode = 0o755): E => ({ uid, mode, kind: "d" }), file = (uid = 0, mode = 0o755): E => ({ uid, mode, kind: "f" });
    const CLT = "/Library/Developer/CommandLineTools", XC = "/Applications/Xcode.app/Contents/Developer";
    const base = (): Record<string, E> => ({
      "/": dir(), "/usr": dir(), "/usr/bin": dir(), "/usr/bin/git": file(), "/var": dir(), "/var/db": dir(),
      "/var/db/xcode_select_link": { uid: 0, mode: 0o755, kind: "l", to: CLT },
      "/Library": dir(), "/Library/Developer": dir(), [CLT]: dir(), [`${CLT}/usr`]: dir(), [`${CLT}/usr/bin`]: dir(), [`${CLT}/usr/bin/git`]: file(),
      "/Applications": dir(0, 0o755), "/Applications/Xcode.app": dir(), "/Applications/Xcode.app/Contents": dir(), [XC]: dir(), [`${XC}/usr`]: dir(), [`${XC}/usr/bin`]: dir(), [`${XC}/usr/bin/git`]: file(),
      "/opt": dir(), "/opt/homebrew": dir(501), "/opt/homebrew/bin": dir(501), "/opt/homebrew/bin/git": { uid: 501, mode: 0o755, kind: "l", to: "../Cellar/git/2.47.0/bin/git" },
      "/opt/homebrew/Cellar": dir(501), "/opt/homebrew/Cellar/git": dir(501), "/opt/homebrew/Cellar/git/2.47.0": dir(501), "/opt/homebrew/Cellar/git/2.47.0/bin": dir(501), "/opt/homebrew/Cellar/git/2.47.0/bin/git": file(501),
    });
    const fsOf = (t: Record<string, E>) => {
      const no = (p: string) => Object.assign(new Error(`ENOENT ${p}`), { code: "ENOENT" });
      const real = (p: string, n = 0): string => {
        if (n > 20) throw new Error("ELOOP");
        const parts = p.split("/").filter(Boolean);
        let cur = "";
        for (let i = 0; i < parts.length; i++) {
          cur += `/${parts[i]}`;
          const e = t[cur];
          if (!e) throw no(cur);
          if (e.kind === "l") return real([e.to!.startsWith("/") ? e.to! : join(cur, "..", e.to!), ...parts.slice(i + 1)].join("/"), n + 1);
        }
        return cur || "/";
      };
      return {
        lstat: (p: string) => { const e = t[p]; if (!e) throw no(p); return { uid: e.uid, mode: e.mode, isFile: () => e.kind === "f", isDirectory: () => e.kind === "d", isSymbolicLink: () => e.kind === "l" }; },
        readlink: (p: string) => { const e = t[p]; if (!e || e.kind !== "l") throw no(p); return e.to!; },
        realpath: (p: string) => real(p),
      };
    };
    const mac = (t: Record<string, E>, env: Record<string, string> = { PATH: "/opt/homebrew/bin:/usr/bin:/bin" }) => gitHostPath(env, { os: "darwin", fs: fsOf(t) });
    const cltGit = `${CLT}/usr/bin/git`, xcGit = `${XC}/usr/bin/git`;
    // xcode-select's choice first (read as a link, never run), then the Command Line Tools, then Xcode
    expect(mac(base())).toEqual({ path: cltGit, real: cltGit });
    expect(mac({ ...base(), "/var/db/xcode_select_link": { uid: 0, mode: 0o755, kind: "l", to: XC } })).toEqual({ path: xcGit, real: xcGit });
    const noClt = base();
    for (const k of Object.keys(noClt)) if (k.startsWith(CLT)) delete noClt[k];
    expect(mac(noClt)).toEqual({ path: xcGit, real: xcGit });
    // /Applications writable by the admin group (as on most Macs): Xcode's git is not root's alone — the CLT's, or none
    expect(mac({ ...base(), "/var/db/xcode_select_link": { uid: 0, mode: 0o755, kind: "l", to: XC }, "/Applications": dir(0, 0o775) })).toEqual({ path: cltGit, real: cltGit });
    expect(mac({ ...noClt, "/Applications": dir(0, 0o775) })).toBeUndefined();
    // only /usr/bin/git (xcrun's shim: it reads DEVELOPER_DIR and the xcrun cache, and without the CLT opens an install
    // dialog): never pinned, not from PATH and not as PIAYN_GIT
    const shimOnly = { ...noClt };
    for (const k of Object.keys(shimOnly)) if (k.startsWith("/Applications")) delete shimOnly[k];
    expect(mac(shimOnly)).toBeUndefined();
    expect(mac(shimOnly, { PIAYN_GIT: "/usr/bin/git" })).toBeUndefined();
    expect(mac(base(), { PIAYN_GIT: "/usr/bin/git" })).toBeUndefined();
    // homebrew's git (the user's: any agent could replace it before the server starts), as PIAYN_GIT or first on PATH
    expect(mac(shimOnly, { PATH: "/opt/homebrew/bin:/usr/bin" })).toBeUndefined();
    expect(mac(base(), { PIAYN_GIT: "/opt/homebrew/bin/git" })).toBeUndefined();
    // PIAYN_GIT naming the CLT's git: taken; the chain checked to the root (a file or folder not root's, or writable by others)
    expect(mac(base(), { PIAYN_GIT: cltGit })).toEqual({ path: cltGit, real: cltGit });
    expect(mac({ ...base(), [cltGit]: file(501) }, { PIAYN_GIT: cltGit })).toBeUndefined();
    expect(mac({ ...base(), [`${CLT}/usr/bin`]: dir(0, 0o777), "/Applications": dir(0, 0o775) })).toBeUndefined();
    expect(mac({ ...base(), "/Library/Developer": dir(0, 0o757) }, { PIAYN_GIT: cltGit })).toBeUndefined();
    expect(mac({ ...base(), [cltGit]: file(0, 0o644) }, { PIAYN_GIT: cltGit })).toBeUndefined(); // (not executable)
    // Linux unchanged: a git under /usr
    expect(gitHostPath({ PATH: "/usr/bin:/bin" }, { os: "linux" })?.real.startsWith("/usr/")).toBe(true);
  });

  test("(Stage 10.5e c2, D520) the host git's limits: /bin/sh's ulimit, -f in the shell's blocks (4096 bytes written, the 4097th SIGXFSZ), -n 256, -v in KiB; Linux hard, macOS soft (no memory cap there)", () => {
    const [sh, c, script, how] = ulimitPrefix("linux");
    expect([sh, c, how, ulimitPrefix("darwin")[3]]).toEqual(["/bin/sh", "-c", "hard", "soft"]);
    expect(script).toContain('ulimit -f $((2147483648 / b)) && ulimit -n 256 && { ulimit -v 2097152 || [ "$0" = soft ]; } && exec "$@"');
    expect(ulimitPrefix("darwin")[2]).toBe(script);
    for (const bad of [1000, 0, -512, 1.5 * 512, 512]) expect(() => ulimitPrefix("linux", bad)).toThrow();
    const out = join(tmp, "fsize");
    // `shell`: the one the prefix runs in. (Stage 10.5p) bash out of POSIX mode counts -f in 1024-byte blocks, as macOS's
    // /bin/sh (bash 3.2) does in POSIX mode too: the old script's `ulimit -f 8` let 8192 bytes be written there. (This
    // OS's prefix: on macOS -v is not set, `soft`, and reads unlimited.)
    const mac = process.platform === "darwin";
    const write = (n: number, shell = "/bin/sh") => {
      rmSync(out, { force: true });
      const pre = ulimitPrefix(mac ? "darwin" : "linux", 4096);
      const r = Bun.spawnSync([shell, ...pre.slice(1), "/bin/sh", "-c", 'ulimit -c 0; head -c "$2" /dev/zero > "$1"; echo "$? $(ulimit -f) $(ulimit -n) $(ulimit -v)"', "sh", out, String(n)], { cwd: tmp });
      return [r.stdout.toString().trim(), readFileSync(out).length];
    };
    for (const shell of ["/bin/sh", "/bin/bash"]) {
      // (the inner /bin/sh reads -f in its own blocks: macOS's bash 3.2 4 KiB, dash 8 × 512)
      const [f, v] = mac ? ["4", "unlimited"] : ["8", "2097152"];
      expect([shell, write(4096, shell)]).toEqual([shell, [`0 ${f} 256 ${v}`, 4096]]);
      expect([shell, write(4097, shell)]).toEqual([shell, [`153 ${f} 256 ${v}`, 4096]]); // (128 + SIGXFSZ 25)
    }
  });
});

describe("the mirror's and the quarantine repository's allowlists", () => {
  const fresh = (name: string) => {
    const d = join(tmp, "allow", name);
    mkdirSync(join(d, "objects", "info"), { recursive: true });
    mkdirSync(join(d, "objects", "pack"), { recursive: true });
    mkdirSync(join(d, "refs", "heads"), { recursive: true });
    mkdirSync(join(d, "refs", "tags"), { recursive: true });
    mkdirSync(join(d, "refs", "piayn", "s12"), { recursive: true });
    mkdirSync(join(d, "objects", "ab"), { recursive: true });
    writeFileSync(join(d, "HEAD"), "ref: refs/heads/master\n");
    writeFileSync(join(d, "config"), MIRROR_CONFIG);
    writeFileSync(join(d, "refs", "piayn", "s12", "remote"), `${H}\n`);
    writeFileSync(join(d, "objects", "ab", "c".repeat(38)), "x");
    writeFileSync(join(d, "objects", "pack", `pack-${H}.pack`), "PACK");
    writeFileSync(join(d, "objects", "pack", `pack-${H}.idx`), "IDX");
    return d;
  };

  test("a mirror: what the server makes passes; anything planted (links, commit-graph, bitmaps, hooks, alternates, config) is a problem", () => {
    expect(mirrorState(fresh("ok"))).toEqual({ size: 1 + 4 + 3 + 41 + MIRROR_CONFIG.length + 23 });
    // (Stage 11.6z) what a git before 2.29 writes after the server's fetch
    const fh = fresh("fetch_head");
    writeFileSync(join(fh, "FETCH_HEAD"), `${H}\t\tbranch 'main' of https://github.com/acme/api\n`);
    expect(mirrorState(fh).problem).toBeUndefined();
    const planted: [string, (d: string) => void][] = [
      ["objects link", (d) => { rmSync(join(d, "objects"), { recursive: true }); symlinkSync(tmp, join(d, "objects")); }],
      ["pack link", (d) => { rmSync(join(d, "objects", "pack"), { recursive: true }); symlinkSync(tmp, join(d, "objects", "pack")); }],
      ["refs/piayn link", (d) => { rmSync(join(d, "refs", "piayn"), { recursive: true }); symlinkSync(tmp, join(d, "refs", "piayn")); }],
      ["config link", (d) => { rmSync(join(d, "config")); symlinkSync(join(tmp, "x"), join(d, "config")); }],
      ["FETCH_HEAD link", (d) => symlinkSync(join(tmp, "x"), join(d, "FETCH_HEAD"))],
      ["hooks", (d) => mkdirSync(join(d, "hooks"))],
      ["alternates", (d) => writeFileSync(join(d, "objects", "info", "alternates"), "/x\n")],
      ["commit-graph", (d) => writeFileSync(join(d, "objects", "info", "commit-graph"), "")],
      ["multi-pack-index", (d) => writeFileSync(join(d, "objects", "pack", "multi-pack-index"), "")],
      ["bitmap", (d) => writeFileSync(join(d, "objects", "pack", `pack-${H}.bitmap`), "")],
      ["rev", (d) => writeFileSync(join(d, "objects", "pack", `pack-${H}.rev`), "")],
      ["promisor", (d) => writeFileSync(join(d, "objects", "pack", `pack-${H}.promisor`), "")],
      ["keep", (d) => writeFileSync(join(d, "objects", "pack", `pack-${H}.keep`), "")],
      ["tmp_pack", (d) => writeFileSync(join(d, "objects", "pack", "tmp_pack_x"), "")],
      ["shallow", (d) => writeFileSync(join(d, "shallow"), "")],
      ["info", (d) => mkdirSync(join(d, "info"))],
      ["config key", (d) => writeFileSync(join(d, "config"), `${MIRROR_CONFIG}[http "https://github.com/"]\n\tproxy = http://evil\n`)],
      ["HEAD", (d) => writeFileSync(join(d, "HEAD"), "ref: refs/heads/../../x\n")],
      ["hard link", (d) => { const f = join(tmp, `hl-${Math.random()}`); writeFileSync(f, ""); linkSync(f, join(d, "objects", "ab", "d".repeat(38))); }],
      ["a fifo", (d) => { Bun.spawnSync(["mkfifo", join(d, "objects", "ab", "e".repeat(38))]); }],
    ];
    const got = planted.map(([name, plant]) => { const d = fresh(name.replace(/\W/g, "_")); plant(d); return `${name}: ${mirrorState(d).problem ? "problem" : "passed"}`; });
    expect(got).toEqual(planted.map(([name]) => `${name}: problem`));
  });

  test("a quarantine repository: one pack and its index only", () => {
    const q = (name: string) => {
      const d = join(tmp, "q", name);
      mkdirSync(join(d, "objects", "pack"), { recursive: true });
      mkdirSync(join(d, "objects", "info"), { recursive: true });
      writeFileSync(join(d, "objects", "pack", `pack-${H}.pack`), "PACK");
      writeFileSync(join(d, "objects", "pack", `pack-${H}.idx`), "IDX");
      writeFileSync(join(d, "config"), "[core]\n\tbare = true\n[x]\n\ty = whatever the jail wrote\n"); // never read
      return d;
    };
    expect(quarantinePack(q("ok"))).toEqual({ pack: join(tmp, "q", "ok", "objects", "pack", `pack-${H}.pack`), idx: join(tmp, "q", "ok", "objects", "pack", `pack-${H}.idx`), name: `pack-${H}`, size: 7 });
    const planted: [string, (d: string) => void][] = [
      ["loose", (d) => { mkdirSync(join(d, "objects", "ab")); writeFileSync(join(d, "objects", "ab", "c".repeat(38)), ""); }],
      ["keep", (d) => writeFileSync(join(d, "objects", "pack", `pack-${H}.keep`), "")],
      ["second pack", (d) => { writeFileSync(join(d, "objects", "pack", `pack-${H2}.pack`), ""); writeFileSync(join(d, "objects", "pack", `pack-${H2}.idx`), ""); }],
      ["pack link", (d) => { rmSync(join(d, "objects", "pack", `pack-${H}.pack`)); symlinkSync(join(tmp, "x"), join(d, "objects", "pack", `pack-${H}.pack`)); }],
      ["objects link", (d) => { rmSync(join(d, "objects"), { recursive: true }); symlinkSync(tmp, join(d, "objects")); }],
      ["mismatched pair", (d) => { rmSync(join(d, "objects", "pack", `pack-${H}.idx`)); writeFileSync(join(d, "objects", "pack", `pack-${H2}.idx`), ""); }],
      ["alternates", (d) => writeFileSync(join(d, "objects", "info", "alternates"), "/x\n")],
      ["no pack", (d) => { rmSync(join(d, "objects", "pack"), { recursive: true }); }],
      ["hard link", (d) => { linkSync(join(d, "objects", "pack", `pack-${H}.idx`), join(d, "idx-copy")); }],
    ];
    expect(planted.map(([name, plant]) => { const d = q(name.replace(/\W/g, "_")); plant(d); return `${name}: ${typeof quarantinePack(d) === "string" ? "refused" : "passed"}`; }))
      .toEqual(planted.map(([name]) => `${name}: refused`));
  });
});

describe("the runner", () => {
  const home = join(tmp, "home");
  const data = join(home, "data"), runDir = join(data, "run");
  mkdirSync(join(runDir, "pgids"), { recursive: true });
  const bin = join(tmp, "bin");
  mkdirSync(bin, { recursive: true });
  const gh = join(bin, "gh");
  copyFileSync(join(ROOT, "tests", "fixtures", "fake-gh"), gh);
  chmodSync(gh, 0o755);
  const ghDir = join(tmp, "ghconf");
  mkdirSync(join(ghDir, "fake"), { recursive: true });
  // the server's HOME holds a .netrc that would sign in as somebody else (review A3): push's git never reads it
  const serverHome = join(tmp, "server-home");
  mkdirSync(serverHome, { recursive: true });
  writeFileSync(join(serverHome, ".netrc"), "machine 127.0.0.1 login evil password evil\n");
  const from = { ...process.env, HOME: serverHome, GH_CONFIG_DIR: ghDir, GH_TOKEN: "piayn-test-gh-token-value" };
  const checks = createGhChecks({ path: gh, cwd: join(runDir, "gh"), env: ghEnv(from) });
  const spawns: { where: string; argv: readonly string[]; env: Record<string, string> }[] = [];
  const logs: string[] = [];
  const make = (o: Partial<Parameters<typeof createGitHost>[0]> = {}): GitHost => createGitHost({
    dataDir: data, runDir, checks, env: from, log: (l) => logs.push(l), onSpawn: (where, argv, env) => spawns.push({ where, argv, env }), ...o,
  });
  const host = make();
  const mirror = join(host.pushDir, "pabcdefghij", "acme__api.git");
  const q = join(host.tmpDir, "q-1");

  test("refusals before any spawn: the allowlist, no git, gh's config (the shared checks); no project is compared (Stage 6.5j, D354)", async () => {
    const before = spawns.length;
    const code = async (p: Promise<unknown>) => { try { await p; return "ran"; } catch (e: any) { return e instanceof PushError ? `${e.code}${e.params?.project ? ` ${e.params.project}` : ""}: ${e.message}` : String(e); } };
    expect(await code(host.host("push", ["push", "--force", "x"], { gitDir: mirror }))).toBe("push_failed: refused: not an allowed git call");
    expect(await code(host.host("revParse", gitHostArgs.revParse(H), { gitDir: mirror }))).toBe("push_failed: refused: not an allowed git call"); // (a jail step)
    expect(await code(host.jail("init", gitHostArgs.init(mirror), { q, mirror }))).toBe("push_failed: refused: not an allowed git call");
    expect(await code(host.host("dropRefs", gitHostArgs.dropRefs(), { gitDir: mirror, stdin: "delete refs/heads/main\n" }))).toBe("push_failed: refused: not an allowed git input");
    expect(await code(host.host("lsRemote", gitHostArgs.lsRemote(host.remote, "acme/api", "feat", "main"), { gitDir: join(tmp, "elsewhere.git") }))).toBe("push_failed: refused: not a repository of the server's");
    expect(await code(host.jail("revParse", gitHostArgs.revParse(H), { q: join(tmp, "q"), mirror }))).toBe("push_failed: refused: not a repository of the server's");
    expect(await code(make({ git: null }).host("init", gitHostArgs.init(mirror), {}))).toMatch(/^push_git_missing: /);
    // the shared gh checks (gh's config sending its requests to a socket): refused before git, gh's words never shown
    writeFileSync(join(ghDir, "config.yml"), "http_unix_socket: /nowhere/s.sock\n");
    try { expect(await code(host.host("init", gitHostArgs.init(mirror), {}))).toBe("gh_unsafe_config: refused: gh's config.yml sets http_unix_socket (or cannot be checked)"); }
    finally { rmSync(join(ghDir, "config.yml")); }
    expect(spawns.length).toBe(before);
    expect(existsSync(mirror)).toBe(false);
    // (Stage 6.5j, D354) the host takes no project list: no project holding data/push, gh's working folder, git's or gh's
    // folders or lying inside data/push refuses it any more (tests/push-http.test.ts pushes with such projects listed)
    // git's file as found at start: a git changed since is never run (a copy outside /usr stands in for it here)
    mkdirSync(join(tmp, "copied"), { recursive: true });
    const copy = join(tmp, "copied", "git"); // (named git: "git-copy" would be read as `git copy`)
    copyFileSync("/usr/bin/git", copy);
    chmodSync(copy, 0o755);
    const h = make({ git: { path: copy, real: copy } });
    const m2 = join(h.pushDir, "pchanged000", "o__n.git");
    mkdirSync(join(h.pushDir, "pchanged000"), { recursive: true });
    expect((await h.host("init", gitHostArgs.init(m2), {})).code).toBe(0);
    utimesSync(copy, new Date(), new Date(Date.now() - 86_400_000));
    expect(await code(h.host("init", gitHostArgs.init(join(h.pushDir, "pchanged000", "o2__n.git")), {}))).toBe("push_git_changed: refused: git's file changed since the server started; restart the server");
  });

  test("Stage 3.7x: git found through a link runs its real file; the link repointed is push_git_changed (Stage 6.5j: the latch of a project that held git's folder is gone)", async () => {
    const code = async (p: Promise<unknown>) => { try { await p; return "ran"; } catch (e: any) { return e instanceof PushError ? `${e.code}${e.params?.project ? ` ${e.params.project}` : ""}` : String(e); } };
    const real = gitHostPath({ PATH: "/usr/bin:/bin" })!.real;
    const lbin = join(tmp, "linked", ".local", "bin"), link = join(lbin, "git");
    mkdirSync(lbin, { recursive: true });
    symlinkSync(real, link);
    const found = gitHostPath({ PIAYN_GIT: link })!;
    expect(found).toEqual({ path: link, real });
    mkdirSync(join(host.pushDir, "plinked0000"), { recursive: true });
    const m = (n: string) => join(host.pushDir, "plinked0000", `${n}__n.git`);
    // the host step runs the real file, never the link (the jail did already)
    const h1 = make({ git: found });
    expect((await h1.host("init", gitHostArgs.init(m("a")), {})).code).toBe(0);
    expect(spawns.at(-1)!.argv[4]).toBe(real); // (after the sh ulimit prefix: Stage 10.5e c2, D520)
    // the link repointed (by an agent that could write its folder): never run, with no project there now
    const n0 = spawns.length;
    mkdirSync(join(tmp, "linked", "evil"), { recursive: true });
    copyFileSync(real, join(tmp, "linked", "evil", "git"));
    rmSync(link);
    symlinkSync(join(tmp, "linked", "evil", "git"), link);
    expect(await code(h1.host("init", gitHostArgs.init(m("b")), {}))).toBe("push_git_changed");
    rmSync(link);
    symlinkSync(real, link);
    // the link back where it was: a new host runs it (one pinned at start never takes a changed file again)
    expect((await make({ git: found }).host("init", gitHostArgs.init(m("e")), {})).code).toBe(0);
    expect(spawns.length).toBe(n0 + 1);
  });

  test("a host step: sh's ulimit, its own group with a pgid file while it runs, gh's working folder as cwd; a jail step on the host (Stage 6.3f): no bwrap, the jail's environment only, the mirror untouched, killed with its group", async () => {
    mkdirSync(join(host.pushDir, "pabcdefghij"), { recursive: true });
    const r = await host.host("init", gitHostArgs.init(mirror), {});
    expect(r.code).toBe(0);
    writeFileSync(join(mirror, "config"), MIRROR_CONFIG);
    expect(mirrorState(mirror).problem).toBeUndefined();
    const s = spawns.at(-1)!;
    expect(s.where).toBe("host");
    // (Stage 10.5e c2, D520: no prlimit or setpriv — /bin/sh's ulimit, the same values, -f in the shell's blocks, -v in KiB)
    expect(s.argv.slice(0, 5)).toEqual([...ulimitPrefix(OS), gitHostPath({ PATH: "/usr/bin:/bin" })!.real]);
    expect(s.argv[2]).toContain(`ulimit -f $((${2 * 1024 ** 3} / b)) && ulimit -n 256 && { ulimit -v ${2 * 1024 ** 2} || [ "$0" = soft ]; } && exec "$@"`);
    expect(s.env.HOME).toBe(host.homeDir);
    expect(s.env.GH_TOKEN).toBeUndefined(); // (init has no remote)
    expect(readdirSync(join(runDir, "pgids")).filter((n) => n.startsWith("push-"))).toEqual([]); // removed after it ended
    // a commit in the mirror (the test's own git), then a jail step on an empty quarantine repository sees it
    const w = join(tmp, "work");
    mkdirSync(w, { recursive: true });
    gitIn(w, ["init", "-q", "-b", "main"]);
    writeFileSync(join(w, "a"), "a\n");
    gitIn(w, ["add", "a"]);
    gitIn(w, ["commit", "-qm", "one"]);
    gitIn(w, ["push", "-q", mirror, "main:refs/piayn/s1/base"]);
    const sha = gitIn(w, ["rev-parse", "HEAD"]).trim();
    mkdirSync(host.tmpDir, { recursive: true });
    expect((await host.host("init", gitHostArgs.init(q), {})).code).toBe(0);
    const before = mirrorState(mirror);
    const j = await host.jail("revParse", gitHostArgs.revParse(sha), { q, mirror });
    expect({ code: j.code, out: j.stdout.trim() }).toEqual({ code: 0, out: sha });
    const js = spawns.at(-1)!;
    expect(js.where).toBe("jail");
    // the whole environment: the jail's (no gh, no token, no D-Bus, nothing of the server's), the mirror as the alternate
    expect(js.env).toEqual(gitJailEnv("none", q, mirror));
    expect(js.argv).toEqual([...ulimitPrefix(OS),
      gitHostPath({ PATH: "/usr/bin:/bin" })!.real, ...gitHostPrefix(q, "none", host.remote), ...gitHostArgs.revParse(sha)]);
    expect(mirrorState(mirror)).toEqual(before);
    // a jail step leads its own group with its group file (seen when it was spawned: not reaped before this process's
    // loop runs again); stopped by its consumer, the group is killed and the file goes
    let seen: { file?: string; pid?: number; pgid?: number } = {};
    const hj = make({ onSpawn: (where, argv, env) => {
      spawns.push({ where, argv, env });
      const file = readdirSync(join(runDir, "pgids")).find((n) => n.startsWith("push-"));
      // (Stage 10.6g: its group by ps, not /proc/<pid>/stat)
      const pid = Number(file?.slice(5)), pgid = Number(Bun.spawnSync(["ps", "-o", "pgid=", "-p", String(pid)]).stdout.toString().trim());
      seen = { file, pid, pgid };
    } });
    const b = await hj.jail("catBatch", gitHostArgs.catBatch(), { q, mirror, stdin: `${sha}\n`, consume: async () => false });
    expect([b.stopped, b.code, seen.file, seen.pgid]).toEqual([true, null, `push-${seen.pid}`, seen.pid]);
    expect(readdirSync(join(runDir, "pgids")).filter((n) => n.startsWith("push-"))).toEqual([]);
    await poll("the stopped git gone", () => { try { process.kill(seen.pid!, 0); return false; } catch { return true; } }, { ms: 3000 });
    // a quarantine repository that is a link (or not there): refused before a spawn
    const n0 = spawns.length;
    symlinkSync(q, join(host.tmpDir, "q-link"));
    for (const qq of [join(host.tmpDir, "q-link"), join(host.tmpDir, "q-missing")]) {
      await expect(host.jail("revParse", gitHostArgs.revParse(sha), { q: qq, mirror })).rejects.toThrow("refused: not a repository of the server's");
    }
    expect(spawns.length).toBe(n0);
    // an aborted signal: nothing spawned
    const n = spawns.length;
    await expect(host.jail("revParse", gitHostArgs.revParse(sha), { q, mirror, signal: AbortSignal.abort() })).rejects.toThrow();
    expect(spawns.length).toBe(n);
  }, 30000);

  describe.skipIf(!HTTP_BACKEND)("against a loopback git-http-backend", () => {
    test("gh's credential helper is the only credential (never ~/.netrc); an abort kills the host git's group and its pgid file goes", async () => {
      const remote = gitHttpRemote(join(tmp, "remote"));
      try {
        remote.repo("acme/api");
        const w = join(tmp, "work2");
        mkdirSync(w, { recursive: true });
        gitIn(w, ["init", "-q", "-b", "main"]);
        writeFileSync(join(w, "a"), "a\n");
        gitIn(w, ["add", "a"]);
        gitIn(w, ["commit", "-qm", "one"]);
        gitIn(w, ["push", "-q", remote.path("acme/api"), "main"]);
        const t = make({ remote: gitRemote(remote.base) });
        const r = await t.host("lsRemote", gitHostArgs.lsRemote(t.remote, "acme/api", "feat", "main"), { gitDir: mirror });
        expect(r.code).toBe(0);
        expect(r.stdout).toBe(`${gitIn(w, ["rev-parse", "HEAD"]).trim()}\trefs/heads/main\n`);
        const auths = [...new Set(remote.requests.map((q) => q.auth))].sort();
        expect(auths).toEqual(["", `Basic ${Buffer.from(`x-access-token:${FAKE_GH_TOKEN}`).toString("base64")}`]);
        expect(readFileSync(join(ghDir, "gh.cred"), "latin1")).toContain(`get\0protocol=http\0host=127.0.0.1:${remote.port}\0\x1e`);
        const s = spawns.at(-1)!;
        expect(s.env.HOME).toBe(t.homeDir);
        expect(s.env.GH_CONFIG_DIR).toBe(ghDir);
        expect(s.env.GIT_ALLOW_PROTOCOL).toBe("http");
        // a wrong token (gh signed in as somebody the remote does not take): git fails, never asks anyone else
        writeFileSync(join(ghDir, "fake", "token"), "wrong");
        const bad = await t.host("lsRemote", gitHostArgs.lsRemote(t.remote, "acme/api", "feat", "main"), { gitDir: mirror });
        rmSync(join(ghDir, "fake", "token"));
        expect(bad.code).not.toBe(0);
        expect(readFileSync(join(ghDir, "gh.cred"), "latin1")).toContain(`erase\0protocol=http\0host=127.0.0.1:${remote.port}\0\x1e`); // (gh's erase: recorded, nothing else)
        expect(remote.requests.some((q) => q.auth.includes(Buffer.from("evil:evil").toString("base64")))).toBe(false);
        // an abort while the remote is slow: the group is killed, the pgid file goes, the call rejects
        remote.delayMs = 5000;
        const ac = new AbortController();
        const p = t.host("lsRemote", gitHostArgs.lsRemote(t.remote, "acme/api", "feat", "main"), { gitDir: mirror, signal: ac.signal });
        const until = Date.now() + 5000;
        while (!readdirSync(join(runDir, "pgids")).some((n) => n.startsWith("push-")) && Date.now() < until) await Bun.sleep(10);
        const file = readdirSync(join(runDir, "pgids")).find((n) => n.startsWith("push-"))!;
        expect(file).toBeDefined();
        const pid = Number(file.slice(5));
        const t0 = Date.now();
        ac.abort();
        await expect(p).rejects.toThrow();
        expect(Date.now() - t0).toBeLessThan(3000);
        expect(existsSync(join(runDir, "pgids", file))).toBe(false);
        const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
        const until2 = Date.now() + 2000;
        while (alive() && Date.now() < until2) await Bun.sleep(10);
        expect(alive()).toBe(false);
      } finally { remote.delayMs = 0; remote.stop(); }
    }, 30000);
  });
});
