// SSH remote projects, without a host (Stage 3.9e2, D165; the wiki's SSH remote projects design §7.5, §7.6, §7.8): the
// win32 path flavor of a Windows host's project (src/path-flavor.ts) through the modules that split and join a
// project's paths — the viewer, the Files tile, @ files, worktrees (worktreeRootOf, the free folder, git's "/" answers;
// Stage 6.9c: the check in one helper call, the helper's step under the win32 rules), uploads — driven by a fake backend
// whose root is a Windows path; the posix flavor is node:path's as always. The
// ssh_host section's bytes (src/ssh/remote-files.ts sshHostSection) and the remote prompt files' rules over a fake fs:
// only a changed file read again, the caps and the masking of context-files.ts, the last text kept while the host
// cannot be read, nothing before a first read.
// Run:
//   bun test tests/ssh-remote-paths.test.ts
import { describe, expect, test } from "bun:test";
import { win32 } from "node:path";
import type { Located, PathKind, ProjectBackend, RemoteWorktreeCheck } from "../src/backend.ts";
import type { RunResult } from "../src/project-runner.ts";
import { POSIX, WIN32 } from "../src/ssh/confine.ts";
import { LINUX } from "../src/ssh/remote-os.ts";
import { worktreeMethods, type WorktreeFs } from "../src/ssh/remote-worktree.ts";
import { listFiles } from "../src/files.ts";
import { maskingOn, registerSecret, setMasking } from "../src/mask.ts";
import { POSIX_PATHS, WIN32_PATHS } from "../src/path-flavor.ts";
import { createRemoteFiles, sshHostSection } from "../src/ssh/remote-files.ts";
import { expandCommand, type CommandSet } from "../src/prompts.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpHome } from "./helpers/env.ts";
import type { SshPlatform } from "../src/ssh/types.ts";
import { listTree } from "../src/tree.ts";
import { Uploads } from "../src/upload.ts";
import { viewFile } from "../src/view.ts";
import { checkWorktreeSupport, createWorktree, worktreeRootOf } from "../src/worktrees.ts";

const ROOT = "C:\\Users\\u\\proj";

/** A Windows host's backend: files and folders by Windows path (case-insensitive), the helper's calls answered here. */
function winBackend(o: { files?: Record<string, string>; dirs?: string[]; run?: (argv: readonly string[]) => { code: number; stdout: string } } = {}) {
  const key = (p: string) => win32.normalize(p).toLowerCase();
  const files = new Map(Object.entries(o.files ?? {}).map(([k, v]) => [key(k), { path: k, text: v }]));
  const dirs = new Map([ROOT, ...(o.dirs ?? [])].map((d) => [key(d), d]));
  const calls: { m: string; a: unknown[] }[] = [];
  const kids = (p: string) => [...[...files.values()].map((f) => ({ path: f.path, dir: false })), ...[...dirs.values()].map((d) => ({ path: d, dir: true }))]
    .filter((x) => key(win32.dirname(x.path)) === key(p) && key(x.path) !== key(p));
  const b: ProjectBackend = {
    kind: "ssh", envId: "ssh:hwindowsaaa", root: ROOT, path: WIN32_PATHS, remote: { hostId: "hwindowsaaa", name: "winbox" },
    fs: {
      call: async (m: string, a: unknown[]) => {
        calls.push({ m, a });
        const p = String(a[0]);
        if (m === "fileInfo") return files.has(key(p)) ? { ok: true, value: { kind: "file", size: files.get(key(p))!.text.length } } : dirs.has(key(p)) ? { ok: true, value: { kind: "directory", size: 0 } } : { ok: false, error: { code: "not_found" } };
        if (m === "listDir") return { ok: true, value: kids(p).map((x) => ({ name: win32.basename(x.path), kind: x.dir ? "directory" : "file" })) };
        if (m === "readBinaryFile") return files.has(key(p)) ? { ok: true, value: { __b64: Buffer.from(files.get(key(p))!.text).toString("base64") } } : { ok: false, error: { code: "not_found" } };
        if (m === "createDir" || m === "createNewFile") return { ok: true, value: null };
        return { ok: false, error: { code: "not_supported" } };
      },
      openReader: async () => ({ ok: false, error: { code: "not_supported" } }),
    } as any,
    run: async (argv) => { const r = o.run?.(argv) ?? { code: 1, stdout: "" }; return { ...r, stderr: "", truncated: false, timedOut: false }; },
    locate: async (lo = {}): Promise<Located> => {
      const cwdReal = lo.cwd && dirs.has(key(lo.cwd)) ? dirs.get(key(lo.cwd))! : ROOT;
      return {
        rootReal: ROOT, cwdReal,
        // the helper's answer: the stored case of an existing path (Windows' realpath), inside the root
        safe: async (p: string) => {
          if (p.startsWith("~")) throw new Error(`path outside the project: ${p}`);
          const abs = win32.resolve(cwdReal, p);
          if (!WIN32_PATHS.within(abs, ROOT)) throw new Error(`path outside the project: ${p}`);
          return files.get(key(abs))?.path ?? dirs.get(key(abs)) ?? abs;
        },
      };
    },
    pathKind: async (p): Promise<PathKind> => (files.has(key(p)) ? "file" : dirs.has(key(p)) ? "dir" : "missing"),
    repoAbove: async () => false,
    realpath: async (p) => dirs.get(key(p)) ?? files.get(key(p))?.path,
  };
  return { b, calls };
}

describe("the win32 path flavor", () => {
  test("within / same / rel without case; posix is node:path's and fs-browse's within as always", () => {
    expect([WIN32_PATHS.within("c:\\users\\U\\PROJ\\a", ROOT), WIN32_PATHS.within("C:\\Users\\u\\projx", ROOT), WIN32_PATHS.within(ROOT, `${ROOT}\\`), WIN32_PATHS.within("D:\\x", "D:\\")]).toEqual([true, false, true, true]);
    expect([WIN32_PATHS.same("C:/Users/u/proj", ROOT), WIN32_PATHS.same("C:\\Users\\u\\proj\\..\\proj", ROOT), WIN32_PATHS.same("C:\\Users\\u\\pro", ROOT)]).toEqual([true, true, false]);
    expect([WIN32_PATHS.rel(ROOT, `${ROOT}\\sub\\a.txt`), WIN32_PATHS.join(ROOT, ".piayn/worktrees", "7")]).toEqual(["sub/a.txt", `${ROOT}\\.piayn\\worktrees\\7`]);
    expect([POSIX_PATHS.within("/a/b", "/a"), POSIX_PATHS.within("/ab", "/a"), POSIX_PATHS.within("/a", "/a/"), POSIX_PATHS.same("/a/", "/a")]).toEqual([true, false, false, false]);
  });

  test("worktreeRootOf: a Windows session folder's worktree top; the posix rule unchanged", () => {
    expect(worktreeRootOf(ROOT, `${ROOT}\\.piayn\\worktrees\\42\\src`, WIN32_PATHS)).toBe(`${ROOT}\\.piayn\\worktrees\\42`);
    expect(worktreeRootOf(ROOT, `c:\\users\\u\\proj\\.PIAYN\\worktrees\\42`, WIN32_PATHS)).toBe(`${ROOT}\\.piayn\\worktrees\\42`);
    expect([worktreeRootOf(ROOT, `${ROOT}\\src`, WIN32_PATHS), worktreeRootOf(ROOT, `${ROOT}\\.piayn\\worktrees`, WIN32_PATHS)]).toEqual([undefined, undefined]);
    // a Windows path given the posix rule is no worktree (the default stays posix)
    expect(worktreeRootOf(ROOT, `${ROOT}\\.piayn\\worktrees\\42`)).toBeUndefined();
    expect(worktreeRootOf("/p", "/p/.piayn/worktrees/42/x")).toBe("/p/.piayn/worktrees/42");
  });

  test("the viewer, the Files tile and @ files on a Windows root: paths joined and shown the Windows way, \"/\" for the browser", async () => {
    const { b, calls } = winBackend({ files: { [`${ROOT}\\Sub\\A.txt`]: "on windows\n", [`${ROOT}\\top.md`]: "# t\n" }, dirs: [`${ROOT}\\Sub`] });
    const v = await viewFile({ runner: b, root: ROOT }, "sub\\a.txt");
    expect(v).toMatchObject({ kind: "text", path: `${ROOT}\\Sub\\A.txt`, display: "Sub/A.txt", lang: "txt", text: "on windows\n" });
    const d = await viewFile({ runner: b, root: ROOT }, "Sub");
    expect(d).toMatchObject({ kind: "dir", display: "Sub", parent: ROOT, entries: [{ name: "A.txt", dir: false }] });
    await expect(viewFile({ runner: b, root: ROOT }, "C:\\Windows\\win.ini")).rejects.toMatchObject({ status: 403, code: "outside_project" });
    const t = await listTree({ runner: b, root: ROOT }, "Sub");
    expect([t.path, t.entries.map((e: any) => e.name)]).toEqual(["Sub", ["A.txt"]]);
    const files = await listFiles({ runner: b, root: ROOT });
    expect([files.source, files.files]).toEqual(["walk", ["top.md", "Sub/A.txt"]]); // (nearest folders first)
    expect(calls.every((c) => typeof c.a[0] !== "string" || /^C:\\/i.test(c.a[0] as string))).toBe(true);
  });

  test("worktrees on a Windows root: git's \"/\" answers compared the Windows way, the folder joined with \\", async () => {
    const runs: string[] = [];
    const { b } = winBackend({
      dirs: [`${ROOT}\\.git`],
      run: (argv) => {
        const a = argv.join(" ");
        runs.push(a);
        // (Stage 6.8c) one rev-parse: the top level, the common git folder, HEAD
        if (a.includes("--show-toplevel")) return { code: 0, stdout: "C:/Users/u/proj\nC:/Users/u/proj/.git\n0123456789abcdef0123456789abcdef01234567\n" };
        if (a.includes("show-ref")) return { code: 1, stdout: "" };
        return { code: 0, stdout: "" };
      },
    });
    await checkWorktreeSupport(b, ROOT);
    // (Stage 6.8d) a Windows host's worktree: the steps one by one, never the helper's worktreeAdd (posix only; Stage
    // 6.9c, D369: its check is one call, its make still the steps one by one)
    b.batch = { appendExclude: async () => {}, copyNew: async () => ({ skipped: [] }), countNew: async () => [], worktreeAdd: async () => { throw new Error("not on a Windows host"); } };
    const made = await createWorktree(b, ROOT, "42");
    expect(made.worktree.path).toBe(`${ROOT}\\.piayn\\worktrees\\42`);
    expect(runs.some((r) => r.includes(`worktree add -q -b piayn/42 ${ROOT}\\.piayn\\worktrees\\42 HEAD`))).toBe(true);
  });

  // (Stage 6.9c, D369) a Windows host's check is its helper's worktreeCheck, as a posix host's (6.8e): one file call
  // instead of the .git's file call and a command (a channel and a new helper process on the host) for git's rev-parse.
  // The server reads the look with the code it reads the calls one by one with (the same .git kind, git result and
  // .git above give the same answer: git's "/" answers, another case, CRLF, each reason, a refusal); that the helper's
  // git result is the run mode's is its code (the same runCommand, argv, environment and folder: the next test, and
  // tests/ssh-worktree.test.ts on a posix host). A helper that cannot (not_supported): the calls one by one, as before.
  test("(Stage 6.9c) a Windows host's check: one worktreeCheck call, the same answers as the calls one by one", async () => {
    const HEAD = "0123456789abcdef0123456789abcdef01234567";
    const r = (stdout: string, code: number | null = 0, o: Partial<RunResult> = {}): RunResult => ({ code, stdout, stderr: "", truncated: false, timedOut: false, ...o });
    const refusal = new Error("the project folder cannot be used (project_missing)");
    const looks: RemoteWorktreeCheck[] = [
      { dotGit: "dir", above: false, r: r(`C:/Users/u/proj\nC:/Users/u/proj/.git\n${HEAD}\n`) },
      { dotGit: "dir", above: false, r: r(`c:/users/U/PROJ\nc:/Users/u/proj/.GIT\n${HEAD}\n`) }, // (another case: the same folder)
      { dotGit: "dir", above: false, r: r(`C:/Users/u/proj\r\nC:/Users/u/proj/.git\r\n${HEAD}\r\n`) },
      { dotGit: "link", above: false, r: r(`C:/Users/u/proj\nC:/Users/u/proj/.git\n${HEAD}\n`) },
      { dotGit: "file", above: false, r: r(`C:/Users/u/proj\nC:/Users/u/repo/.git/worktrees/proj\n${HEAD}\n`) },
      { dotGit: "missing", above: false, r: r("", 128) },
      { dotGit: "missing", above: true, r: r("", 128) },
      { dotGit: "dir", above: false, r: r(`C:/Users/u/proj/sub\nC:/Users/u/proj/.git\n${HEAD}\n`) },
      { dotGit: "dir", above: false, r: r(`C:/Users/u/proj\nD:/elsewhere/.git\n${HEAD}\n`) },
      { dotGit: "dir", above: false, r: r("C:/Users/u/proj\nC:/Users/u/proj/.git\n", 1) },
      { dotGit: "dir", above: false, r: r("", null, { timedOut: true }) },
      { dotGit: "dir", above: false, error: refusal },
    ];
    const outcome = (p: Promise<{ top: string }>) => p.then((c) => c.top, (e) => e?.params?.reason ?? e);
    // the calls one by one: the .git's kind (a file call), git's rev-parse (a command), a .git above (a file call)
    const oneByOne = (l: RemoteWorktreeCheck) => {
      const { b } = winBackend();
      b.pathKind = async (p) => (p === `${ROOT}\\.git` ? l.dotGit : "missing");
      b.run = async () => { if (l.error) throw l.error; return l.r!; };
      b.repoAbove = async () => l.above;
      return outcome(checkWorktreeSupport(b, ROOT));
    };
    const viaHelper = async (l: RemoteWorktreeCheck) => {
      const { b, calls } = winBackend();
      const runs: unknown[] = [];
      b.run = async (argv) => { runs.push(argv); throw new Error("no command"); };
      b.pathKind = async () => { throw new Error("no pathKind"); };
      b.repoAbove = async () => { throw new Error("no repoAbove"); };
      b.batch = { appendExclude: async () => {}, copyNew: async () => ({ skipped: [] }), countNew: async () => [], worktreeCheck: async () => l };
      let made: string[] | undefined;
      const out = await outcome(checkWorktreeSupport(b, ROOT).then((c) => { made = c.stats.calls.map((x) => x.what); return c; }));
      return { out, calls: made, more: runs.length + calls.length };
    };
    const helper = await Promise.all(looks.map(viaHelper));
    expect(helper.map((h) => h.out)).toEqual(await Promise.all(looks.map(oneByOne)));
    expect(helper.map((h) => h.out)).toEqual(["C:/Users/u/proj", "c:/users/U/PROJ", "C:/Users/u/proj", "not_main", "not_main", "not_git", "not_toplevel", "not_toplevel", "not_main", "no_commits", "not_git", refusal]);
    // one call, no command and no other file call (before: pathKind and git's rev-parse, 2 calls: 1 command)
    expect([helper[0]!.calls, helper.every((h) => h.more === 0)]).toEqual([["worktreeCheck"], true]);
    const { b: old } = winBackend({ dirs: [`${ROOT}\\.git`], run: () => ({ code: 0, stdout: looks[0]!.r!.stdout }) });
    old.batch = { appendExclude: async () => {}, copyNew: async () => ({ skipped: [] }), countNew: async () => [], worktreeCheck: async () => undefined };
    const c = await checkWorktreeSupport(old, ROOT);
    expect([c.top, c.stats.calls.map((x) => x.what).sort()]).toEqual(["C:/Users/u/proj", ["git rev-parse --show-toplevel --git-common-dir --verify --quiet HEAD", "pathKind", "worktreeCheck"]]);
  });

  // (Stage 6.9c) the helper's side on a Windows host: worktreeCheck looks at the root's .git by its Windows path and runs
  // its git step as the run mode does there: runCommand with the helper's win32 rules. This machine has no C:\ root (the
  // step is refused as the run mode refuses it); a root that starts with two slashes shows the rules apart: to the win32
  // ones a UNC path, refused before it is resolved (project_missing), to the posix ones a path whose real path differs
  // (project_replaced). worktreeAdd still answers not_supported there (D369: the server's steps one by one).
  const HERE = tmpHome("piayn-win-root-");
  test("(Stage 6.9c) a Windows host's helper: worktreeCheck's look and git step under the win32 rules; worktreeAdd still not_supported", async () => {
    const asked: string[] = [];
    const no = async (): Promise<never> => { throw new Error("not asked"); };
    const t: WorktreeFs = {
      root: ROOT, flavor: WIN32, dirIn: no, appendExclude: no, copyNew: no, newFile: no, smallFile: no, removeFile: no,
      kind: async (o) => { asked.push(o.path); return "missing"; },
      repoAbove: async () => false,
    };
    const host = { os: () => LINUX, home: () => HERE };
    const m = worktreeMethods(t, host);
    const env = { Path: "C:\\Windows\\System32", SystemRoot: "C:\\Windows" };
    expect(await m.worktreeCheck({ env, serverId: "srv-win", host: "h0123456789" })).toEqual({ dotGit: "missing", above: false, refused: { code: "project_missing", message: "the project folder is gone" } });
    expect(asked).toEqual([`${ROOT}\\.git`]);
    expect(await m.worktreeCheck({ env: { "A-B": "x" }, serverId: "srv-win", host: "h0123456789" }).catch((e) => e.code)).toBe("invalid");
    expect(await m.worktreeAdd({ source: ROOT, sessionId: "5", max: 0, env, serverId: "srv-win", host: "h0123456789" }).catch((e) => e.code)).toBe("not_supported");
    // the step's root under the win32 rules, then under the posix ones
    const unc = `/${HERE}`;
    const sh = { PATH: "/usr/bin:/bin", HOME: HERE };
    const under = async (flavor: typeof WIN32) => (await worktreeMethods({ ...t, root: unc, flavor }, host).worktreeCheck({ env: sh, serverId: "srv-win", host: "h0123456789" })).refused?.code;
    expect([await under(WIN32), await under(POSIX)]).toEqual(["project_missing", "project_replaced"]);
    expect(asked.slice(1)).toEqual([win32.join(unc, ".git"), `${HERE}/.git`]);
  });

  test("uploads on a Windows root: the session's folder checked the Windows way", async () => {
    const { b, calls } = winBackend({ dirs: [`${ROOT}\\.piayn`, `${ROOT}\\.piayn\\uploads`, `${ROOT}\\.piayn\\uploads\\7`] });
    const loc = await b.locate({ tilde: false });
    const up = new Uploads({ fs: b.fs as any, workspace: ROOT, prefix: ".piayn/uploads", images: async () => { throw new Error("no images"); }, confiner: { rootReal: ROOT, safe: loc.safe }, exists: async (p) => (await b.pathKind(p)) !== "missing", path: WIN32_PATHS });
    const r = await up.save("7", "note.txt", new TextEncoder().encode("hi"));
    expect(r.name).toBe("note.txt");
    expect(calls.find((c) => c.m === "createNewFile")!.a[0]).toBe(`${ROOT}\\.piayn\\uploads\\7\\note.txt`);
  });
});

describe("the ssh_host section (§7.6)", () => {
  const linux: SshPlatform = { os: "linux", arch: "x86_64", flavor: "posix", home: "/home/u", family: "posix", shell: "bash", runtime: { kind: "node", path: "/usr/bin/node", version: "24.1.0" } };
  const base = "as its user account. Paths, programs and the network are that host's; nothing on the piayn server is reachable. The account's files outside the project folder are reachable from bash: work inside the project folder unless the user asks otherwise.";
  test("its bytes: the host's name, its stored OS and arch; Windows adds the shell; before a probe neither", () => {
    expect(sshHostSection("devbox", linux)).toBe(`Remote project: this session's tools run on the SSH host "devbox" (Linux x86_64) ${base}`);
    // (Stage 10.6r, D527) macOS: the keychain's fixed line (tests/unit-ssh-keychain.test.ts has its words)
    expect(sshHostSection("mac", { ...linux, os: "darwin", arch: "arm64" })).toBe(`Remote project: this session's tools run on the SSH host "mac" (macOS arm64) ${base} On this macOS host the login keychain may be locked for this SSH connection: then gh, git credential helpers and other commands that use the keychain fail (exit 36, "no oauth token" or "User interaction is not allowed"). Ask the user to unlock it with [Unlock keychain] in Settings > SSH; never ask for the password in the chat and never run \`security unlock-keychain\` yourself.`);
    expect(sshHostSection("win", { ...linux, os: "windows", arch: "AMD64", flavor: "win32", family: "cmd", shell: "pwsh" }))
      .toBe(`Remote project: this session's tools run on the SSH host "win" (Windows AMD64) ${base} On this host the bash tool and ! commands run in pwsh (bash or PowerShell); paths are Windows paths.`);
    expect(sshHostSection("new", undefined)).toBe(`Remote project: this session's tools run on the SSH host "new" ${base}`);
  });
});

describe("the remote prompt files (§7.5)", () => {
  const LOCAL = tmpHome("piayn-remote-local-");
  /** A host's helper for scanContext / readCapped / scanCommands over an in-memory tree; `down` fails every call. */
  function fakeHost(global: CommandSet = { templates: [], skills: [] }) {
    const files = new Map<string, { text: string; mtimeMs: number }>();
    const state = { down: false, reads: 0 };
    const ans = (value: unknown) => ({ ok: true, value });
    const fs = {
      call: async (m: string, a: any[]) => {
        if (state.down) return { ok: false, error: { code: "ssh_unreachable", message: "ssh_unreachable: the SSH host cannot be used now (unreachable)" } };
        const o = a[0] ?? {};
        const found = (p: string) => ({ path: p, real: p, size: Buffer.byteLength(files.get(p)!.text), mtimeMs: files.get(p)!.mtimeMs });
        if (m === "scanContext" && o.names.includes("SYSTEM.md")) return ans([`${o.cwd}/SYSTEM.md`].filter((p) => files.has(p)).map(found));
        if (m === "scanContext") return ans([`${o.root}/AGENTS.md`, `${o.root}/sub/AGENTS.md`].filter((p) => files.has(p) && (p === `${o.root}/AGENTS.md` || o.cwd.startsWith(`${o.root}/sub`))).map(found));
        // (Stage 11.1b) the host account's ~/.agents/skills: files under /home/u/.agents/skills, asked with home: true
        const isHome = (p: string) => p.startsWith("/home/u/.agents/skills/");
        if (m === "scanCommands") return ans({ prompts: [...files.keys()].filter((p) => p.includes("/.pi/prompts/")).map(found), skills: [...files.keys()].filter((p) => p.endsWith("/SKILL.md") && !isHome(p)).map(found), ...(o.home === true ? { home: [...files.keys()].filter(isHome).map(found) } : {}) });
        if (m === "readCapped") {
          if (isHome(o.path) !== (o.home === true)) return { ok: false, error: { code: "permission_denied", message: `path outside the project: ${o.path}` } };
          state.reads++;
          const f = files.get(o.path)!;
          const all = Buffer.from(f.text);
          return ans({ bytes: { __b64: all.subarray(0, o.max).toString("base64") }, size: all.length, mtimeMs: f.mtimeMs, truncated: all.length > o.max });
        }
        return { ok: false, error: { code: "not_supported", message: m } };
      },
      openReader: async () => ({ ok: false, error: { code: "not_supported" } }),
    } as any;
    const logs: string[] = [];
    const rf = createRemoteFiles({ fs: () => fs, flavor: () => "posix", global: () => global, log: (l) => logs.push(l), hostName: () => "devbox" });
    return { files, state, rf, logs };
  }

  test("project_context: the host's files, re-read only when changed, capped like the local ones; the last text while the host is down", async () => {
    const h = fakeHost();
    h.files.set("/r/AGENTS.md", { text: "root rules\n", mtimeMs: 1 });
    h.files.set("/r/sub/AGENTS.md", { text: `${"x".repeat(70 * 1024)}\n`, mtimeMs: 1 });
    const t1 = (await h.rf.context("/r/sub", "/r"))!;
    expect(t1).toContain('<file path="/r/AGENTS.md">\nroot rules\n</file>');
    expect(t1).toContain("[... cut at 64 KB (the per-file limit); read the file for the rest]");
    const reads = h.state.reads;
    expect(await h.rf.context("/r/sub", "/r")).toBe(t1);
    expect(h.state.reads).toBe(reads); // nothing changed: no file read again
    h.files.set("/r/AGENTS.md", { text: "new root rules\n", mtimeMs: 2 });
    expect(await h.rf.context("/r/sub", "/r")).toContain("new root rules");
    expect(h.state.reads).toBe(reads + 1); // only the changed one
    const t2 = await h.rf.context("/r/sub", "/r");
    h.state.down = true;
    expect(await h.rf.context("/r/sub", "/r")).toBe(t2);
    expect(await h.rf.context("/r/sub", "/r")).toBe(t2);
    expect(h.logs.length).toBe(1); // one line for the failing streak
    // never read: no section
    expect(await h.rf.context("/other", "/other")).toBeUndefined();
  });

  test("the commands: templates and skills from the host's files (front matter, masking), the last set while down", async () => {
    const h = fakeHost();
    h.files.set("/r/.pi/prompts/greet.md", { text: "---\ndescription: say hello\n---\nHello $1\n", mtimeMs: 1 });
    h.files.set("/r/.pi/skills/s1/SKILL.md", { text: "---\nname: s1\ndescription: the first skill\n---\nDo it.\n", mtimeMs: 1 });
    h.files.set("/r/.pi/skills/nodesc/SKILL.md", { text: "no front matter\n", mtimeMs: 1 });
    const set = await h.rf.commands("/r", "/r");
    expect(set.templates.map((x) => [x.name, x.description, x.content, x.source])).toEqual([["greet", "say hello", "Hello $1", "project"]]);
    expect(set.skills.map((x) => [x.name, x.description, x.baseDir, x.body])).toEqual([["s1", "the first skill", "/r/.pi/skills/s1", "Do it."]]);
    expect(await h.rf.skillsSection("/r", "/r")).toContain("<location>/r/.pi/skills/s1/SKILL.md</location>");
    h.state.down = true;
    expect((await h.rf.commands("/r", "/r")).skills.map((x) => x.name)).toEqual(["s1"]);
  });

  test("(Stage 13.0k) the host down after the masking switch changed: the last files as they are masked now, none lost, both ways", async () => {
    const was = maskingOn(), key = `fake-${"k3y".repeat(12)}`, shaped = `sk-ant-api03-${"Fak3".repeat(12)}`;
    registerSecret(key);
    try {
      for (const first of [false, true]) {
        const h = fakeHost();
        h.files.set("/r/AGENTS.md", { text: `rules ${key} ${shaped} end\n`, mtimeMs: 1 });
        h.files.set("/r/sub/AGENTS.md", { text: `${"x".repeat(64 * 1024 - 10)}${key}${"y".repeat(2000)}\n`, mtimeMs: 1 }); // (the key across the cut)
        h.files.set("/r/.piayn/SYSTEM.md", { text: `system ${key} end`, mtimeMs: 1 });
        h.files.set("/r/.pi/prompts/greet.md", { text: `---\ndescription: say ${key}\n---\nHello ${shaped}\n`, mtimeMs: 1 });
        h.files.set("/r/.pi/skills/s1/SKILL.md", { text: `---\nname: s1\ndescription: with ${key}\n---\nDo it.\n`, mtimeMs: 1 });
        const all = async () => {
          const c = await h.rf.commands("/r/sub", "/r");
          return [await h.rf.context("/r/sub", "/r"), (await h.rf.system("/r")).system?.text, c.templates.map((x) => [x.name, x.description, x.content]), c.skills.map((x) => [x.name, x.description])];
        };
        setMasking(!first);
        const want = await all(); // (what a host that answers gives after the switch)
        setMasking(first);
        await all();
        h.state.down = true;
        setMasking(!first);
        const got = await all(), text = JSON.stringify(got);
        expect(got).toEqual(want);
        expect([first, text.includes(key), text.includes(shaped), text.includes("fake-k3y"), text.includes("[REDACTED]"), text.includes("rules ")]).toEqual([first, first, first, first, !first, true]);
      }
    } finally { setMasking(was); }
  });

  // (Stage 4.7n, D226; pi-pocket (MIT) ff123131 kept this machine's AGENTS.md and skills out of a remote session's
  // prompt; piayn already read them on the host since 3.9e2, this pins it)
  test("this machine's files never reach a remote prompt: not the local folder of the same path, not the global skills", async () => {
    const local = LOCAL;
    writeFileSync(join(local, "AGENTS.md"), "LOCAL rules\n");
    mkdirSync(join(local, ".pi", "skills", "loc"), { recursive: true });
    writeFileSync(join(local, ".pi", "skills", "loc", "SKILL.md"), "---\nname: loc\ndescription: a local skill\n---\nLOCAL\n");
    mkdirSync(join(local, ".pi", "prompts"), { recursive: true });
    writeFileSync(join(local, ".pi", "prompts", "loct.md"), "LOCAL template\n");
    const g: CommandSet = {
      templates: [{ name: "gt", description: "global template", content: "G", path: "/piayn-home/prompts/gt.md", source: "global" }],
      skills: [{ name: "gs", description: "a global skill", path: "/piayn-home/skills/gs/SKILL.md", baseDir: "/piayn-home/skills/gs", body: "G", source: "global" }],
    };
    const h = fakeHost(g);
    // the host has nothing at that path: no section, though this machine's folder of the same path has files
    expect(await h.rf.context(local, local)).toBeUndefined();
    expect(await h.rf.skillsSection(local, local)).toBeUndefined();
    const set = await h.rf.commands(local, local);
    // the server's own ones stay slash commands (/gt, /skill:gs: their text is sent), never listed in the prompt
    expect([set.templates.map((x) => x.name), set.skills.map((x) => x.name)]).toEqual([["gt"], ["gs"]]);
    // the host's file: only it
    h.files.set(`${local}/AGENTS.md`, { text: "HOST rules\n", mtimeMs: 1 });
    h.files.set(`${local}/.pi/skills/hs/SKILL.md`, { text: "---\nname: hs\ndescription: a host skill\n---\nH\n", mtimeMs: 1 });
    const ctx = (await h.rf.context(local, local))!, sk = (await h.rf.skillsSection(local, local))!;
    expect([ctx.includes("HOST rules"), ctx.includes("LOCAL"), sk.includes("a host skill"), sk.includes("local skill"), sk.includes("global skill")]).toEqual([true, false, true, false, false]);
  });

  test("(Stage 11.1b, D558) the host account's ~/.agents/skills: auto, after this server's; this server's account skills manual only and self-contained", async () => {
    const mk = (name: string, source: any, dir: string) => ({ name, description: `${name} (${source})`, path: `${dir}/${name}/SKILL.md`, baseDir: `${dir}/${name}`, body: name.toUpperCase(), source });
    const g: CommandSet = { templates: [], skills: [mk("archify", "builtin", "/builtin"), mk("gs", "global", "/piayn-home/skills"), mk("ag", "agents", "/me/.agents/skills"), mk("both", "agents", "/me/.agents/skills")] };
    const h = fakeHost(g);
    h.files.set("/r/.pi/skills/s1/SKILL.md", { text: "---\nname: s1\ndescription: the project's\n---\nS1\n", mtimeMs: 1 });
    h.files.set("/home/u/.agents/skills/hs/SKILL.md", { text: "---\ndescription: the host home's\n---\nHS\n", mtimeMs: 1 });
    h.files.set("/home/u/.agents/skills/both/SKILL.md", { text: "---\ndescription: shadowed by this server's\n---\nno\n", mtimeMs: 1 });
    h.files.set("/home/u/.agents/skills/hq/SKILL.md", { text: "---\ndescription: by command\ndisable-model-invocation: true\n---\nHQ\n", mtimeMs: 1 });
    const set = await h.rf.commands("/r", "/r");
    expect(set.skills.map((s) => `${s.name}:${s.source}:${s.mode}:${s.modeFrom}`)).toEqual([
      "s1:project:auto:frontmatter", "archify:builtin:auto:frontmatter", "gs:global:manual:source", "ag:agents:manual:source", "both:agents:manual:source",
      "hs:remote-agents:auto:frontmatter", "hq:remote-agents:manual:frontmatter",
    ]);
    const sk = (await h.rf.skillsSection("/r", "/r"))!;
    expect([...sk.matchAll(/<name>([^<]+)<\/name>/g)].map((m) => m[1])).toEqual(["s1", "archify", "hs"]);
    expect(sk).toContain("<location>/home/u/.agents/skills/hs/SKILL.md</location>");
    // a host home skill's /skill: names its folder (the host's tools read it); this server's account one does not
    expect(expandCommand("/skill:hs", set)!.text).toBe('<skill name="hs" location="/home/u/.agents/skills/hs/SKILL.md">\nReferences are relative to /home/u/.agents/skills/hs.\n\nHS\n</skill>');
    expect(expandCommand("/skill:ag", set)!.text).toBe('<skill name="ag" location="/me/.agents/skills/ag/SKILL.md">\nAG\n</skill>');
  });
});
