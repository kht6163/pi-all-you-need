// Skill installs from git (Stage 11.1c, D560; design 11.1 §5, §9): the source checks (https only, public addresses
// only), the fixed argv and environment of every git, the path refusals and limits of a skill, and a real fetch from the
// loopback git-http-backend (tests/helpers/git-remote.ts, anonymous) into $PIAYN_HOME/skills — never GitHub.
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GIT_SAFE_ARGS } from "../src/git-safe.ts";
import { findSkills, pathRefusal, SKILL_LIMITS, SKILLS_MAX, tidySkillsFolder, type TreeEntry } from "../src/skills/extract.ts";
import { bareDirOf, FETCH_REF, skillGitArgs, skillGitEnv } from "../src/skills/git.ts";
import { createGitSkills, PREVIEW_MS, SKILL_MDS_MAX } from "../src/skills/install.ts";
import { RunMark } from "../src/run-mark.ts";
import { SkillError, skillJob } from "../src/skills/job.ts";
import { createSkillLock, LOCK_MAX } from "../src/skills/lock.ts";
import { registerSkillManager } from "../src/skills/managers.ts";
import { checkSourceAddress, parseGitSource, type GitSource } from "../src/skills/source.ts";
import { tmpHome } from "./helpers/env.ts";
import { commitSkillRepo, GIT_PATH, gitHttpRemote, HTTP_BACKEND, type GitHttpRemote } from "./helpers/git-remote.ts";
// (Stage 11.8u, FX10) run markers of this run's own: a fixed one is another run's too (tests/lint-fixed-nonce.test.ts)
const NONCE = randomBytes(16).toString("hex");

const tmp = tmpHome("piayn-skills-git-");
const STUB = { PIAYN_STUB: "1", PIAYN_SKILLS_GIT: "loopback", PATH: GIT_PATH } as const;
const PUBLIC = { PATH: GIT_PATH } as const;
const code = (fn: () => unknown): unknown => { try { fn(); return "ok"; } catch (e) { return e instanceof SkillError ? [e.code, e.params?.reason] : String(e); } };
const acode = async (p: Promise<unknown>): Promise<unknown> => { try { await p; return "ok"; } catch (e) { return e instanceof SkillError ? [e.code, (e.params as any)?.reason ?? (e.params as any)?.by ?? (e.params as any)?.what] : String(e); } };
const lookupOf = (map: Record<string, string[]>) => async (h: string) => { const a = map[h]; if (!a) throw new Error("ENOTFOUND"); return a.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })); };

describe("the source (no network)", () => {
  test("only https URLs (http only for a stub's loopback); file:, ext::, ssh, git@, credentials, queries and odd paths refused", () => {
    const table: [string, unknown, Record<string, string>?][] = [
      ["https://github.com/o/r.git", "ok"],
      ["https://github.com/o/r", "ok"],
      ["https://gitlab.example.com:8443/g/sub/r.git", "ok"],
      ["file:///tmp/repo", ["skill_source_refused", "scheme"]],
      ["ext::sh", ["skill_source_refused", "scheme"]],
      ["ext::sh -c touch% /tmp/x", ["skill_source_refused", "url"]],
      ["ssh://git@github.com/o/r.git", ["skill_source_refused", "scheme"]],
      ["git@github.com:o/r.git", ["skill_source_refused", "scheme"]],
      ["git://github.com/o/r.git", ["skill_source_refused", "scheme"]],
      ["http://github.com/o/r.git", ["skill_source_refused", "scheme"]],
      ["http://127.0.0.1:9/o/r.git", ["skill_source_refused", "scheme"]], // (not a stub)
      ["http://127.0.0.1:9/o/r.git", "ok", STUB],
      ["http://127.0.0.1:9/o/r.git", ["skill_source_refused", "scheme"], { PIAYN_SKILLS_GIT: "loopback" }], // (no PIAYN_STUB)
      ["https://x-access-token:t@github.com/o/r.git", ["skill_source_refused", "credentials"]],
      ["https://github.com/o/r.git?x=1", ["skill_source_refused", "url"]],
      ["https://github.com/o/r.git#main", ["skill_source_refused", "url"]],
      ["https://github.com/o/../r.git", ["skill_source_refused", "url"]],
      ["https://github.com/o/%2e%2e/r.git", ["skill_source_refused", "url"]],
      ["https://github.com/o/r.git/", ["skill_source_refused", "url"]],
      ["https://github.com//r.git", ["skill_source_refused", "url"]],
      ["https://github.com", ["skill_source_refused", "url"]],
      ["-c core.sshCommand=x", ["skill_source_refused", "url"]],
      ["--upload-pack=x", ["skill_source_refused", "url"]],
      [`https://github.com/${"a".repeat(600)}`, ["skill_source_refused", "url"]],
      ["", ["skill_source_refused", "url"]],
      // (Stage 11.1j, SR16 F3) a host ending in ".": checked and pinned without it, git would resolve it again
      ["https://github.com./o/r.git", ["skill_source_refused", "url"]],
      ["https://git.example.com../o/r.git", ["skill_source_refused", "url"]],
      ["http://127.0.0.1.:9/o/r.git", "ok", STUB], // (an IPv4 literal's trailing dot: URL drops it — nothing resolved)
    ];
    for (const [s, want, env] of table) expect([s, code(() => parseGitSource({ source: s }, env ?? {}))]).toEqual([s, want]);
    expect(parseGitSource({ source: " https://github.com/o/r.git " }, {})).toEqual({ url: "https://github.com/o/r.git", host: "github.com", port: 443, loopback: false, path: "" });
  });

  test("refs and folders: git's names narrowed; never an option, a parent or .git", () => {
    const src = "https://github.com/o/r.git";
    for (const [ref, want] of [["main", "ok"], ["v1.2.0", "ok"], ["feat/x-y_z", "ok"], ["a".repeat(40).replace(/a/g, "0"), "ok"], ["-x", "ref"], ["--upload-pack=x", "ref"], ["a..b", "ref"], ["a//b", "ref"], ["/a", "ref"], ["a/", "ref"], ["a.lock", "ref"], [".hidden", "ref"], ["a/.b", "ref"], ["a@{1}", "ref"], ["a b", "ref"], ["a\nb", "ref"], [3, "ref"]] as const) {
      expect([ref, code(() => parseGitSource({ source: src, ref }, {}))]).toEqual([ref, want === "ok" ? "ok" : ["skill_source_refused", want]]);
    }
    for (const [path, want] of [["skills/x", "skills/x"], ["/skills/x/", "skills/x"], ["", ""], ["../x", "path"], ["a/../b", "path"], [".git", "path"], ["a/.GIT/b", "path"], ["a\\b", "path"], ["a b", "path"], ["a/./b", "path"]] as const) {
      const got = code(() => parseGitSource({ source: src, path }, {}));
      expect([path, got === "ok" ? parseGitSource({ source: src, path }, {}).path : got]).toEqual([path, want === "path" ? ["skill_source_refused", "path"] : want]);
    }
  });

  test("the host's address class: public only (loopback, LAN, tailnet 100.64/10, link-local and mixed names refused); a stub's loopback mode the reverse", async () => {
    const lookup = lookupOf({ "pub.example": ["93.184.216.34"], "lan.example": ["192.168.1.5"], "ts.example": ["100.101.102.103"], "lo.example": ["127.0.0.1"], "meta.example": ["169.254.169.254"], "mix.example": ["93.184.216.34", "10.0.0.1"], "v6.example": ["2606:2800:220:1:248:1893:25c8:1946"] });
    const at = (url: string, env: Record<string, string> = {}) => acode((async () => checkSourceAddress(parseGitSource({ source: url }, env), env, { lookup, timeoutMs: 1000 }))());
    expect(await checkSourceAddress(parseGitSource({ source: "https://pub.example/o/r.git" }, {}), {}, { lookup })).toEqual({ pin: "93.184.216.34" });
    expect(await checkSourceAddress(parseGitSource({ source: "https://v6.example/o/r.git" }, {}), {}, { lookup })).toEqual({ pin: "2606:2800:220:1:248:1893:25c8:1946" });
    expect(await checkSourceAddress(parseGitSource({ source: "https://93.184.216.34/o/r.git" }, {}), {}, { lookup })).toEqual({});
    for (const u of ["https://lan.example/o/r", "https://ts.example/o/r", "https://lo.example/o/r", "https://meta.example/o/r", "https://mix.example/o/r", "https://10.1.2.3/o/r", "https://100.64.0.1/o/r", "https://127.0.0.1/o/r", "https://[::1]/o/r", "https://172.16.0.9/o/r"]) {
      expect([u, await at(u)]).toEqual([u, ["skill_source_refused", "address"]]);
    }
    expect(await at("https://nowhere.example/o/r")).toEqual(["skill_source_refused", "dns"]);
    expect(await at("https://pub.example/o/r", STUB)).toEqual(["skill_source_refused", "address"]); // (a test server never reaches a public host)
    expect(await at("http://lo.example/o/r", STUB)).toEqual("ok");
    expect(await at("http://pub.example/o/r", { PIAYN_STUB: "1" })).toEqual(["skill_source_refused", "scheme"]); // (refused before DNS)
  });

  test("every git's argv and environment, whole (the network ones: fetchConfig, no proxy, the checked address pinned)", () => {
    const src: GitSource = { url: "https://git.example/o/r.git", host: "git.example", port: 443, loopback: false, path: "" };
    const dir = "/h/data/skills/git/0123456789abcdef.git";
    const u = src.url;
    const net = [
      ...GIT_SAFE_ARGS, `--git-dir=${dir}`,
      "-c", "protocol.allow=never", "-c", "protocol.https.allow=always",
      "-c", "protocol.ext.allow=never", "-c", "protocol.fd.allow=never", "-c", "protocol.file.allow=never",
      "-c", "credential.helper=", "-c", "http.extraHeader=", "-c", "http.followRedirects=false", "-c", "http.sslVerify=true", "-c", "http.cookieFile=",
      "-c", `http.${u}.extraHeader=`, "-c", `http.${u}.followRedirects=false`, "-c", `http.${u}.sslVerify=true`, "-c", `http.${u}.cookieFile=`,
      "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=60",
      "-c", "transfer.fsckObjects=true", "-c", "fetch.fsckObjects=true", "-c", "fetch.recurseSubmodules=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false",
      "-c", "http.proxy=", "-c", "http.curloptResolve=git.example:443:93.184.216.34",
    ];
    expect(skillGitArgs.fetch(dir, src, "93.184.216.34", "refs/heads/main")).toEqual([...net, "fetch", "--depth=1", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--no-progress", "--upload-pack=git-upload-pack", u, `+refs/heads/main:${FETCH_REF}`]);
    expect(skillGitArgs.lsRemote(dir, src, "93.184.216.34", ["HEAD"])).toEqual([...net, "ls-remote", u, "HEAD"]);
    expect(skillGitArgs.lsRemote(dir, src, "2001:db8::1", ["HEAD"]).filter((a) => a.startsWith("http.curlopt"))).toEqual(["http.curloptResolve=git.example:443:[2001:db8::1]"]);
    expect(skillGitArgs.lsRemote(dir, { ...src, url: "http://127.0.0.1:9/o/r.git", host: "127.0.0.1", port: 9, loopback: true }, undefined, ["HEAD"]).filter((a) => /^protocol\.|curlopt/.test(a))).toEqual(["protocol.allow=never", "protocol.https.allow=always", "protocol.http.allow=always", "protocol.ext.allow=never", "protocol.fd.allow=never", "protocol.file.allow=never"]);
    const c = "a".repeat(40);
    expect(skillGitArgs.init(dir)).toEqual([...GIT_SAFE_ARGS, "init", "--bare", "--quiet", dir]);
    expect(skillGitArgs.revParse(dir, FETCH_REF)).toEqual([...GIT_SAFE_ARGS, `--git-dir=${dir}`, "rev-parse", "--verify", "--quiet", `${FETCH_REF}^{commit}`]);
    expect(skillGitArgs.lsTree(dir, c)).toEqual([...GIT_SAFE_ARGS, `--git-dir=${dir}`, "ls-tree", "-r", "-z", "--full-tree", "--long", c]);
    expect(skillGitArgs.catFile(dir)).toEqual([...GIT_SAFE_ARGS, `--git-dir=${dir}`, "cat-file", "--batch"]);
    expect(skillGitArgs.keep(dir, c)).toEqual([...GIT_SAFE_ARGS, `--git-dir=${dir}`, "update-ref", "--no-deref", `refs/piayn/keep/${c}`, c]);
    expect(skillGitArgs.drop(dir, `refs/piayn/keep/${c}`)).toEqual([...GIT_SAFE_ARGS, `--git-dir=${dir}`, "update-ref", "--no-deref", "-d", `refs/piayn/keep/${c}`]);
    expect(skillGitArgs.hasCommit(dir, c)).toEqual([...GIT_SAFE_ARGS, `--git-dir=${dir}`, "cat-file", "-e", `${c}^{commit}`]);
    expect(GIT_SAFE_ARGS.slice(0, 4)).toEqual(["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"]);
    // (Stage 11.1j, SR16 F4) HOME: piayn's own empty folder (libcurl reads $HOME/.netrc), never the server's
    const env = skillGitEnv({ PATH: "/usr/bin:rel:/bin", HOME: "/home/x", USER: "x", HTTPS_PROXY: "http://p:1", http_proxy: "http://p:1", NO_PROXY: "x", GIT_DIR: "/x", GIT_SSH_COMMAND: "x", GITHUB_TOKEN: "t", GH_TOKEN: "t", GIT_CONFIG_COUNT: "1", LANG: "ko_KR.UTF-8", SSL_CERT_FILE: "/etc/ca.pem" }, NONCE, "/h/data/skills/git-home");
    expect(env).toEqual({
      HOME: "/h/data/skills/git-home", USER: "x", SSL_CERT_FILE: "/etc/ca.pem", PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C",
      GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1",
      GIT_ASKPASS: "", SSH_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never", PIAYN_RUN: NONCE,
    });
    expect(bareDirOf("/h/data", u)).toMatch(/^\/h\/data\/skills\/git\/[0-9a-f]{16}\.git$/);
    expect(() => skillGitArgs.fetch(dir, { ...src, url: "https://x/a=b" }, undefined, "HEAD")).toThrow(); // (fetchConfig: no "=" in a -c key)
  });
});

describe("a skill's paths and limits (no network)", () => {
  const e = (path: string, o: Partial<TreeEntry> = {}): TreeEntry => ({ mode: "100644", type: "blob", id: "b".repeat(40), size: 10, path, ...o });
  test("refused paths", () => {
    for (const [p, want] of [["a.md", undefined], ["dir/x.sh", undefined], ["", "path"], ["/abs", "path"], ["a/../b", "path"], ["./a", "path"], ["a//b", "path"], [".git/config", "path"], ["x/.Git/hooks/pre", "path"], ["a\u0001b", "path"], ["a\\b", "path"], ["a\u007fb", "path"], ["a".repeat(256), "path"], [`${"a/".repeat(600)}b`, "path"]] as const) {
      expect([p, pathRefusal(p)]).toEqual([p, want]);
    }
  });
  test("skills found (the asked folder, else up to 3 below), links and submodules named and not taken, executables named, collisions and limits refuse the skill", () => {
    const tree = [
      e("README.md"), e("skills/a/SKILL.md"), e("skills/a/run.sh", { mode: "100755" }), e("skills/a/ln", { mode: "120000" }), e("skills/a/sub", { mode: "160000", type: "commit" }),
      e(".agents/skills/b/SKILL.md"), e(".claude/skills/c/SKILL.md"), e("skills/a/inner/SKILL.md"), e("deep/1/2/3/SKILL.md"),
      e("skills/d/SKILL.md"), e("skills/d/A.md"), e("skills/d/a.md"),
      e("skills/n/SKILL.md"), e("skills/n/caf\u00e9.md"), e("skills/n/cafe\u0301.md"),
      e("skills/big/SKILL.md"), e("skills/big/x", { size: SKILL_LIMITS.file + 1 }),
      e("skills/sum/SKILL.md"), ...Array.from({ length: 5 }, (_, i) => e(`skills/sum/f${i}`, { size: SKILL_LIMITS.bytes / 4 })),
      e("skills/many/SKILL.md"), ...Array.from({ length: SKILL_LIMITS.files }, (_, i) => e(`skills/many/f${i}`)),
    ];
    const found = findSkills(tree, "");
    const by = (dir: string) => found.find((s) => s.dir === dir)!;
    expect(found.map((s) => [s.dir, s.refused ?? null])).toEqual([
      [".agents/skills/b", null], [".claude/skills/c", null], ["skills/a", null], ["skills/big", "file"], ["skills/d", "collision"], ["skills/many", "files"], ["skills/n", "collision"], ["skills/sum", "bytes"],
    ]);
    expect([by("skills/a").files.map((f) => [f.rel, f.exec]), by("skills/a").executables, by("skills/a").links, by("skills/a").submodules]).toEqual([[["SKILL.md", false], ["run.sh", true], ["inner/SKILL.md", false]], ["run.sh"], ["ln"], ["sub"]]);
    expect(findSkills(tree, "skills/a").map((s) => s.dir)).toEqual(["skills/a"]); // (its own SKILL.md: that folder alone)
    expect(findSkills([e("SKILL.md"), e("skills/x/SKILL.md")], "").map((s) => s.dir)).toEqual([""]);
    expect(findSkills(tree, "deep").map((s) => s.dir)).toEqual(["deep/1/2/3"]); // (3 below deep; 4 below the root: not in the list above)
    // (Stage 11.1j, SR16 F2) at most SKILLS_MAX skills: more is 413 skill_too_large {what: "skills"} (before their files are sorted)
    const many = (n: number) => Array.from({ length: n }, (_, i) => [e(`skills/s${i}/SKILL.md`), e(`skills/s${i}/x.md`)]).flat();
    expect(findSkills(many(SKILLS_MAX), "").map((s) => s.files.map((f) => f.rel))).toEqual(Array.from({ length: SKILLS_MAX }, () => ["SKILL.md", "x.md"]));
    expect(code(() => findSkills(many(SKILLS_MAX + 1), ""))).toEqual(["skill_too_large", undefined]);
    try { findSkills(many(SKILLS_MAX + 1), ""); } catch (x) { expect((x as SkillError).params).toEqual({ what: "skills", count: SKILLS_MAX + 1 }); }
  });
  test("each start tidies what a write that did not finish left", () => {
    const dir = join(tmp, "tidy");
    for (const d of [".piayn-tmp-0123456789ab", ".piayn-old-a-0123456789ab", ".piayn-old-b-0123456789ab", "b", ".piayn-gone-c-0123456789ab", ".hidden", "mine"]) mkdirSync(join(dir, d, "x"), { recursive: true });
    writeFileSync(join(dir, ".piayn-old-a-0123456789ab", "SKILL.md"), "old a");
    expect(tidySkillsFolder(dir).sort()).toEqual(["removed .piayn-gone-c-0123456789ab", "removed .piayn-old-b-0123456789ab", "removed .piayn-tmp-0123456789ab", "restored a"]);
    expect(readdirSync(dir).sort()).toEqual([".hidden", "a", "b", "mine"]);
    expect(readFileSync(join(dir, "a", "SKILL.md"), "utf8")).toBe("old a");
  });
  test("(AU5 #9) the lock: a file that does not parse or is over LOCK_MAX read as empty (one log line each) and kept as .bad before the next write (Stage 13.1g); an entry that does not check out left out, the rest kept; the next write a whole lock", () => {
    const dir = join(tmp, "lock");
    mkdirSync(dir, { recursive: true });
    const lines: string[] = [];
    const l = createSkillLock(dir, (x) => lines.push(x));
    // (Stage 13.2o) an unquoted word of the file, which the parser's message repeats, is not logged
    writeFileSync(l.file, "{\"skills\":[unquotedword");
    expect(l.read()).toEqual({ version: 1, skills: {} });
    l.read();
    expect([readFileSync(l.file, "utf8"), existsSync(`${l.file}.bad`), lines]).toEqual(["{\"skills\":[unquotedword", false, ["skills: data/skill-lock.json could not be read (not valid JSON); no skill counts as installed from git until the next change replaces it"]]);
    const good = { name: "a", url: "https://example.com/a.git", refKind: "head", path: "", commit: "a".repeat(40), hash: "h", files: {}, installedAt: 1, updatedAt: 1, history: [{ commit: "b".repeat(40), at: 1 }, { commit: "nope", at: 2 }] };
    writeFileSync(l.file, JSON.stringify({ version: 1, lastCheck: 5, skills: { a: good, b: { ...good, name: "b", commit: "short" }, c: { ...good, name: "other" } } }));
    expect(l.read()).toEqual({ version: 1, lastCheck: 5, skills: { a: { ...good, history: [good.history[0]!] } } as any });
    writeFileSync(l.file, " ".repeat(LOCK_MAX + 1));
    expect(l.read()).toEqual({ version: 1, skills: {} });
    expect([statSync(l.file).size, existsSync(`${l.file}.bad`), lines.length]).toEqual([LOCK_MAX + 1, false, 2]);
    l.change((x) => { x.autoCheck = true; });
    expect([statSync(`${l.file}.bad`).size, statSync(`${l.file}.bad`).mode & 0o777]).toEqual([LOCK_MAX + 1, 0o600]);
    l.change(() => {});
    expect(existsSync(`${l.file}.bad-2`)).toBe(false);
    expect([JSON.parse(readFileSync(l.file, "utf8")), statSync(l.file).mode & 0o777]).toEqual([{ version: 1, autoCheck: true, skills: {} }, 0o600]);
  });
  test("one skill job at a time", async () => {
    let release!: () => void;
    const first = skillJob("one", () => new Promise<void>((r) => { release = r; }));
    expect(await acode(skillJob("two", async () => {}))).toEqual(["skill_busy", undefined]);
    release(); await first;
    expect(await skillJob("three", async () => 3)).toBe(3);
  });
});

const ps = (pgid: number) => spawnSync("ps", ["-o", "pid=", "-g", String(pgid)], { encoding: "utf8" }).stdout.trim();
const md = (name: string, desc = `the ${name} skill`) => `---\nname: ${name}\ndescription: ${desc}\n---\n# ${name}\nDo it.\n`;

describe.skipIf(!HTTP_BACKEND)("a real fetch from the loopback git-http-backend (anonymous)", () => {
  let remote: GitHttpRemote;
  let first = "";
  beforeAll(() => {
    remote = gitHttpRemote(join(tmp, "remote"), null);
    const sub = commitSkillRepo(remote, "o/other", { "x.txt": "x" });
    first = commitSkillRepo(remote, "o/r", {
      "README.md": "repo", "skills/alpha/SKILL.md": md("alpha"), "skills/alpha/run.sh": { text: "#!/bin/sh\necho hi\n", exec: true }, "skills/alpha/ref/notes.md": "notes",
      "skills/alpha/ln": { link: "../../README.md" }, "skills/alpha/sub": { submodule: sub }, "skills/beta/SKILL.md": md("beta"), "skills/nodesc/SKILL.md": "---\nname: nodesc\n---\nx\n",
    }, { tag: "v1" });
  });
  afterAll(() => remote?.stop());
  const mk = (name: string, o: Partial<Parameters<typeof createGitSkills>[0]> = {}) => {
    const spawned: { pid: number; args: string[] }[] = [];
    const gs = createGitSkills({ home: join(tmp, name), env: STUB, mark: new RunMark(undefined, NONCE), onSpawn: (pid, args) => spawned.push({ pid, args }), ...o });
    return { gs, spawned, home: join(tmp, name) };
  };

  test("preview -> install: written by piayn into $PIAYN_HOME/skills/<name> (no checkout: no link, no submodule; 755 only for the executable), locked; every git one of the fixed argv; anonymous requests only", async () => {
    const { gs, spawned, home } = mk("h1");
    const url = `${remote.base}o/r.git`;
    const p = await gs.preview({ source: url });
    expect([p.url, p.refKind, p.commit]).toEqual([url, "head", first]);
    expect(p.skills.map((s) => [s.path, s.name, s.refused ?? null, s.files, s.executables, s.links, s.submodules])).toEqual([
      ["skills/alpha", "alpha", null, 3, ["run.sh"], ["ln"], ["sub"]], ["skills/beta", "beta", null, 1, [], [], []], ["skills/nodesc", "nodesc", "description", 1, [], [], []],
    ]);
    expect(p.skills[0]!.body).toBe("# alpha\nDo it.");
    expect(await acode(gs.install(p.previewId, ["nodesc"], false))).toEqual(["bad_skill_pick", undefined]);
    expect(await gs.install(p.previewId, ["alpha", "beta"], false)).toEqual({ installed: [{ id: "git:alpha", name: "alpha", path: join(home, "skills", "alpha") }, { id: "git:beta", name: "beta", path: join(home, "skills", "beta") }] });
    const a = join(home, "skills", "alpha");
    expect(readdirSync(a).sort()).toEqual(["SKILL.md", "ref", "run.sh"]);
    expect([statSync(join(a, "run.sh")).mode & 0o777, statSync(join(a, "SKILL.md")).mode & 0o777, statSync(join(a, "ref", "notes.md")).mode & 0o777]).toEqual([0o755, 0o644, 0o644]);
    expect(readFileSync(join(a, "SKILL.md"), "utf8")).toBe(md("alpha"));
    expect(readdirSync(join(home, "skills")).sort()).toEqual(["alpha", "beta"]); // (no .piayn-tmp left)
    const lock = JSON.parse(readFileSync(join(home, "data", "skill-lock.json"), "utf8"));
    expect([statSync(join(home, "data", "skill-lock.json")).mode & 0o777, Object.keys(lock.skills), lock.skills.alpha.commit, lock.skills.alpha.url, lock.skills.alpha.path, Object.keys(lock.skills.alpha.files).sort()]).toEqual([0o600, ["alpha", "beta"], first, url, "skills/alpha", ["SKILL.md", "ref/notes.md", "run.sh"]]);
    expect(await acode(gs.install(p.previewId, ["alpha"], false))).toEqual(["skill_preview_gone", undefined]);
    // every git run: GIT_SAFE_ARGS first, a subcommand of the fixed set, in the bare repository of that URL
    const bare = bareDirOf(join(home, "data"), url);
    const subs = spawned.map(({ args }) => {
      expect(args.slice(0, GIT_SAFE_ARGS.length)).toEqual([...GIT_SAFE_ARGS]);
      const sub = args.find((x) => /^(init|ls-remote|fetch|rev-parse|ls-tree|cat-file|update-ref)$/.test(x));
      if (sub !== "init") expect(args[GIT_SAFE_ARGS.length]).toBe(`--git-dir=${bare}`);
      return sub;
    });
    expect(subs).toEqual(["init", "ls-remote", "fetch", "rev-parse", "update-ref", "ls-tree", "cat-file", "cat-file", "cat-file"]);
    expect(remote.requests.length).toBeGreaterThan(0);
    expect(remote.requests.filter((r) => r.auth !== "")).toEqual([]);
    expect(lstatSync(join(bare, "HEAD")).isFile()).toBe(true);
    expect(existsSync(join(bare, "hooks", "post-checkout"))).toBe(false);
  }, 30_000);

  test("a folder there already: 409 skill_exists {by: local | git}; replace keeps the old one as a backup; a tag and a commit as the ref; a missing ref 404", async () => {
    const { gs, home } = mk("h2");
    const url = `${remote.base}o/r.git`;
    mkdirSync(join(home, "skills", "alpha"), { recursive: true });
    writeFileSync(join(home, "skills", "alpha", "SKILL.md"), "mine");
    const p = await gs.preview({ source: url, ref: "v1" });
    expect(p.refKind).toBe("tag");
    expect(await acode(gs.install(p.previewId, ["alpha"], false))).toEqual(["skill_exists", "local"]);
    await gs.install(p.previewId, ["alpha"], true);
    const backups = readdirSync(join(home, "data", "skills", "backup"));
    expect(backups.length).toBe(1);
    expect(readFileSync(join(home, "data", "skills", "backup", backups[0]!, "SKILL.md"), "utf8")).toBe("mine");
    const q = await gs.preview({ source: url, ref: first, path: "skills/alpha" });
    expect([q.refKind, q.skills.map((s) => s.name)]).toEqual(["commit", ["alpha"]]);
    expect(await acode(gs.install(q.previewId, ["alpha"], false))).toEqual(["skill_exists", "git"]);
    expect(await acode(gs.preview({ source: url, ref: "nope" }))).toEqual(["skill_ref_missing", undefined]);
    expect(await acode(gs.preview({ source: `${remote.base}o/missing.git` }))).toEqual(["skill_git_failed", undefined]);
    expect(await acode(gs.preview({ source: url, path: "README.md" }))).toEqual(["skill_none", undefined]);
  }, 30_000);

  test("(Stage 11.1j, SR16 F2) a preview of more than SKILLS_MAX skills, or of SKILL.md files over SKILL_MDS_MAX together: 413 skill_too_large before any cat-file", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i <= SKILLS_MAX; i++) files[`skills/s${i}/SKILL.md`] = md(`s${i}`);
    commitSkillRepo(remote, "o/many", files);
    const a = mk("f2a");
    expect(await acode(a.gs.preview({ source: `${remote.base}o/many.git` }))).toEqual(["skill_too_large", "skills"]);
    expect(a.spawned.map((x) => x.args.find((y) => /^(ls-tree|cat-file)$/.test(y))).filter(Boolean)).toEqual(["ls-tree"]);
    const big: Record<string, string> = {};
    const n = Math.floor(SKILL_MDS_MAX / (250 * 1024)) + 1;
    for (let i = 0; i < n; i++) big[`skills/b${i}/SKILL.md`] = md(`b${i}`) + "x".repeat(250 * 1024);
    commitSkillRepo(remote, "o/mds", big);
    const b = mk("f2b");
    expect(await acode(b.gs.preview({ source: `${remote.base}o/mds.git` }))).toEqual(["skill_too_large", "skill_md"]);
    expect(b.spawned.map((x) => x.args.find((y) => /^(ls-tree|cat-file)$/.test(y))).filter(Boolean)).toEqual(["ls-tree"]);
  }, 30_000);

  test("(Stage 11.1j, SR16 F4) the skill git's HOME is piayn's own empty folder (700): a ~/.netrc's credentials are never sent", async () => {
    const locked = gitHttpRemote(join(tmp, "remote-netrc"), "netrc-secret");
    try {
      commitSkillRepo(locked, "o/n", { "skills/n/SKILL.md": md("n") });
      const fakeHome = join(tmp, "netrc-home");
      mkdirSync(fakeHome, { recursive: true });
      writeFileSync(join(fakeHome, ".netrc"), "machine 127.0.0.1 login x-access-token password netrc-secret\n", { mode: 0o600 });
      const { gs, home } = mk("f4", { env: { ...STUB, HOME: fakeHome } });
      expect(await acode(gs.preview({ source: `${locked.base}o/n.git` }))).toEqual(["skill_git_failed", undefined]);
      expect(locked.requests.length).toBeGreaterThan(0);
      expect(locked.requests.filter((r) => r.auth !== "")).toEqual([]);
      const gh = join(home, "data", "skills", "git-home");
      expect([statSync(gh).isDirectory(), statSync(gh).mode & 0o777, readdirSync(gh)]).toEqual([true, 0o700, []]);
    } finally { locked.stop(); }
  }, 30_000);

  test("(AU2 #1) replacing another manager's skill (its CLI's remove takes the folder): the folder, edited by hand, kept as a backup first", async () => {
    commitSkillRepo(remote, "o/swap", { "skills/swap/SKILL.md": md("swap") });
    const { gs, home } = mk("swap");
    const dir = join(home, "skills", "swap");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "edited by hand");
    const held = new Set(["swap"]);
    const removed: string[] = [];
    registerSkillManager("npx-fake", {
      list: () => [...held].map((name) => ({ kind: "npx-fake", id: `npx-fake:${name}`, name, source: "o/swap" })),
      check: async () => [], update: async () => { throw new Error("not here"); },
      remove: async (n) => {
        removed.push(n); held.delete(n); rmSync(join(home, "skills", n), { recursive: true, force: true });
        // (RV2 #4) the skills folder as a server stopped now would leave it, then its next start's tidy: the old one back
        const snap = join(home, "snap");
        cpSync(join(home, "skills"), snap, { recursive: true, verbatimSymlinks: true });
        tidySkillsFolder(snap);
        restored = readFileSync(join(snap, n, "SKILL.md"), "utf8");
      },
    });
    let restored = "";
    const p = await gs.preview({ source: `${remote.base}o/swap.git` });
    expect(await acode(gs.install(p.previewId, ["swap"], false))).toEqual(["skill_exists", "npx-fake"]);
    await gs.install(p.previewId, ["swap"], true);
    expect([removed, restored, readFileSync(join(dir, "SKILL.md"), "utf8"), Object.keys(gs.lock.read().skills), readdirSync(join(home, "skills"))]).toEqual([["swap"], "edited by hand", md("swap"), ["swap"], ["swap"]]);
    const b = join(home, "data", "skills", "backup");
    expect(readdirSync(b).map((x) => readFileSync(join(b, x, "SKILL.md"), "utf8"))).toEqual(["edited by hand"]);
  }, 30_000);

  test("(AU2 #7) a bare repository goes once nothing uses it (a failed preview's, an expired preview's at the next one); one already over repoMax is made again", async () => {
    const { gs, home } = mk("bare", { limits: { repoMax: 256 * 1024 } });
    const url = `${remote.base}o/r.git`, other = `${remote.base}o/other.git`;
    const bare = (u: string) => bareDirOf(join(home, "data"), u);
    expect(await acode(gs.preview({ source: url, path: "README.md" }))).toEqual(["skill_none", undefined]);
    expect(existsSync(bare(url))).toBe(false);
    await gs.preview({ source: url });
    expect(existsSync(bare(url))).toBe(true);
    setSystemTime(new Date(Date.now() + PREVIEW_MS + 60_000));
    try { expect(await acode(gs.preview({ source: other }))).toEqual(["skill_none", undefined]); } finally { setSystemTime(); }
    expect([existsSync(bare(url)), existsSync(bare(other))]).toEqual([false, false]);
    const p = await gs.preview({ source: url });
    await gs.install(p.previewId, ["beta"], false);
    writeFileSync(join(bare(url), "objects", "junk"), Buffer.alloc(300 * 1024));
    expect((await gs.preview({ source: url })).skills.length).toBe(3);
    expect(existsSync(join(bare(url), "objects", "junk"))).toBe(false);
  }, 30_000);

  test("limits: the fetched repository's size (the group killed, nothing of it left), the time limit (the group killed, no git left)", async () => {
    const big = new Uint8Array(randomBytes(300 * 1024)); // (random: the pack does not shrink it)
    commitSkillRepo(remote, "o/big", { "skills/x/SKILL.md": md("x"), "skills/x/blob.bin": { text: big } });
    const s1 = mk("h3", { limits: { repoMax: 64 * 1024, watchMs: 20 } });
    expect(await acode(s1.gs.preview({ source: `${remote.base}o/big.git` }))).toEqual(["skill_too_large", "repository"]);
    expect(s1.spawned.map((x) => ps(x.pid))).toEqual(s1.spawned.map(() => ""));
    const s2 = mk("h4", { limits: { lsRemoteMs: 400 } });
    remote.delayMs = 4000;
    try {
      const t0 = Date.now();
      expect(await acode(s2.gs.preview({ source: `${remote.base}o/r.git` }))).toEqual(["skill_git_failed", undefined]);
      expect(Date.now() - t0).toBeLessThan(3500);
    } finally { remote.delayMs = 0; }
    expect(s2.spawned.map((x) => x.args.find((a) => a === "ls-remote"))).toContain("ls-remote");
    expect(s2.spawned.map((x) => ps(x.pid))).toEqual(s2.spawned.map(() => ""));
  }, 30_000);
});

describe.skipIf(!HTTP_BACKEND)("(c2, D561) check, update, roll back, remove", () => {
  let remote: GitHttpRemote;
  beforeAll(() => { remote = gitHttpRemote(join(tmp, "remote2"), null); });
  afterAll(() => remote?.stop());
  const mk = (name: string) => createGitSkills({ home: join(tmp, name), env: STUB, mark: new RunMark(undefined, NONCE) });

  test("a branch: check finds a new commit only when the skill's files changed; update refuses a changed folder (409 skill_modified) unless forced (a backup); roll back without the network; history; remove", async () => {
    const gs = mk("u1");
    const url = `${remote.base}o/u.git`;
    const c1 = commitSkillRepo(remote, "o/u", { "skills/alpha/SKILL.md": md("alpha", "one"), "README.md": "1" });
    const p = await gs.preview({ source: url });
    await gs.install(p.previewId, ["alpha"], false);
    const dir = join(tmp, "u1", "skills", "alpha");
    expect(await gs.check()).toEqual([{ id: "git:alpha" }]);
    const c2 = commitSkillRepo(remote, "o/u", { "README.md": "2" }); // (the skill's files the same)
    expect(await gs.check()).toEqual([{ id: "git:alpha" }]);
    expect(await gs.update("alpha", {})).toEqual({ id: "git:alpha", from: c1, to: c1, changed: false }); // (HEAD moved, the skill's files did not: nothing written, the lock stays at c1)
    const c3 = commitSkillRepo(remote, "o/u", { "skills/alpha/SKILL.md": md("alpha", "three"), "skills/alpha/new.md": "new" });
    expect(await gs.check()).toEqual([{ id: "git:alpha", update: { commit: c3 } }]);
    expect(gs.list().map((s) => [s.id, s.short, s.modified, s.update?.commit])).toEqual([["git:alpha", c1.slice(0, 12), false, c3]]);
    writeFileSync(join(dir, "SKILL.md"), "mine");
    writeFileSync(join(dir, "extra.md"), "mine too");
    expect(gs.list()[0]!.modified).toBe(true);
    expect(await acode(gs.update("alpha", {}))).toEqual(["skill_modified", undefined]);
    try { await gs.update("alpha", {}); } catch (e) { expect((e as SkillError).params).toEqual({ name: "alpha", files: ["SKILL.md", "extra.md"] }); }
    expect(await gs.update("alpha", { force: true })).toEqual({ id: "git:alpha", from: c1, to: c3, changed: true });
    expect([readFileSync(join(dir, "SKILL.md"), "utf8"), readdirSync(dir).sort()]).toEqual([md("alpha", "three"), ["SKILL.md", "new.md"]]);
    const backups = readdirSync(join(tmp, "u1", "data", "skills", "backup"));
    expect(backups.length).toBe(1);
    expect(readFileSync(join(tmp, "u1", "data", "skills", "backup", backups[0]!, "SKILL.md"), "utf8")).toBe("mine");
    const e = gs.lock.read().skills.alpha!;
    expect([e.commit, e.history.map((h) => h.commit), e.check]).toEqual([c3, [c1], undefined]);
    expect(c2).not.toBe(c3);
    // roll back: from the bare repository, no request to the remote
    const before = remote.requests.length;
    expect(await acode(gs.rollback("alpha", "f".repeat(40), {}))).toEqual(["bad_skill_commit", undefined]);
    expect(await gs.rollback("alpha", c1, {})).toEqual({ id: "git:alpha", from: c3, to: c1, changed: true });
    expect(remote.requests.length).toBe(before);
    expect([readFileSync(join(dir, "SKILL.md"), "utf8"), readdirSync(dir).sort()]).toEqual([md("alpha", "one"), ["SKILL.md"]]);
    expect(gs.lock.read().skills.alpha!.history.map((h) => h.commit)).toEqual([c3]);
    // a commit no longer in the cache: fetched by its id
    rmSync(bareDirOf(join(tmp, "u1", "data"), url), { recursive: true, force: true });
    expect(await gs.rollback("alpha", c3, {})).toMatchObject({ to: c3 });
    expect(remote.requests.length).toBeGreaterThan(before);
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe(md("alpha", "three"));
    // (Stage 11.5d) forget: the record only (another manager's add wrote the folder), the folder left
    const kept = gs.lock.read().skills.alpha!;
    await gs.manager.forget!("alpha");
    expect([readFileSync(join(dir, "SKILL.md"), "utf8"), gs.lock.read().skills]).toEqual([md("alpha", "three"), {}]);
    gs.lock.change((l) => { l.skills.alpha = kept; });
    await gs.remove("alpha");
    expect([existsSync(dir), gs.lock.read().skills, readdirSync(join(tmp, "u1", "skills"))]).toEqual([false, {}, []]);
    expect(existsSync(bareDirOf(join(tmp, "u1", "data"), url))).toBe(false); // (AU2 #7: no skill of that URL left)
    expect(await acode(gs.remove("alpha"))).toEqual(["no_such_skill", undefined]);
  }, 30_000);

  test("a tag: fixed (an update stays), a newer release tag only named; a commit: nothing to check", async () => {
    const gs = mk("u2");
    const url = `${remote.base}o/t.git`;
    const c1 = commitSkillRepo(remote, "o/t", { "SKILL.md": md("tagged") }, { tag: "v1.2.0" });
    const p = await gs.preview({ source: url, ref: "v1.2.0" });
    expect(p.skills.map((s) => [s.path, s.name])).toEqual([["", "tagged"]]);
    await gs.install(p.previewId, ["tagged"], false);
    commitSkillRepo(remote, "o/t", { "SKILL.md": md("tagged", "newer") }, { tag: "v1.10.0" });
    commitSkillRepo(remote, "o/t", { "x": "y" }, { tag: "nightly" });
    expect(await gs.check()).toEqual([{ id: "git:tagged", update: { newerTag: "v1.10.0" } }]);
    expect(await gs.update("tagged", {})).toEqual({ id: "git:tagged", from: c1, to: c1, changed: false });
    const q = await gs.preview({ source: url, ref: c1 });
    await gs.install(q.previewId, ["tagged"], true);
    expect(gs.lock.read().skills.tagged!.refKind).toBe("commit");
    const n = remote.requests.length;
    expect(await gs.check()).toEqual([{ id: "git:tagged" }]);
    expect(remote.requests.length).toBe(n);
  }, 30_000);
});
