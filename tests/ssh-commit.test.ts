// A commit from the Changes view on an SSH remote project (Stage 9.9e, D474-D476; src/commit.ts over the host's run mode):
// the private sshd (tests/helpers/sshd.ts; never ~/.ssh or a real host) and the server's SSH remote backend, as
// tests/worktree-calls.test.ts builds it. The host account's own git config gives the author (no GIT_CONFIG_GLOBAL
// there) and its commit.gpgSign is refused; GIT_INDEX_FILE and the author reach the host's git (the run's environment);
// no hook runs; the temporary index is removed; the undo moves the branch back.
// Run: bun test tests/ssh-commit.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commitInfo, makeCommit, previewCommit, undoCommit } from "../src/commit.ts";
import type { Project } from "../src/projects.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import { createSshRemote, type SshRemote } from "../src/ssh/remote.ts";
import { createSshTransport, type SshTransport } from "../src/ssh/transport.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { withGitPath } from "./helpers/git-remote.ts";
import { sshEnv } from "./helpers/ssh.ts";
import { privateSshd, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-commit-");
mkdirSync(join(tmp, "fake-home"), { recursive: true });
const ownGit = hostGitFor(join(tmp, "fake-home"), { trim: true });
/** (Stage 10.6ax) The test's git with git's own program first in PATH (macOS: not /usr/bin/git, the xcrun shim). */
const hostGit = (cwd: string, args: string[], env: Record<string, string> = {}) => ownGit(cwd, args, { PATH: withGitPath(), ...env });

(sshdAvailable ? describe : describe.skip)("a commit on an SSH remote project (the private sshd)", () => {
  let d: PrivateSshd, t: SshTransport, r: SshRemote;
  const list: Project[] = [];
  afterAll(async () => { r?.stop(); await t?.close(); await d?.stop(); });

  test("the host's git: the author from the account's config, signing refused, no hook, the temporary index removed, the undo", async () => {
    d = await privateSshd(tmp);
    const home = join(tmp, "home-sshd");
    mkdirSync(join(home, "spill"), { recursive: true, mode: 0o700 });
    const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
    hosts.load();
    const env = sshEnv({ kind: "sshd", bin: d.bin, config: d.config });
    t = createSshTransport({ home, hosts, enabled: () => true, log: () => {}, env });
    r = createSshRemote({ transport: t, hosts, projects: { get: (id) => list.find((p) => p.id === id), listAll: () => list }, enabled: () => true, log: () => {}, spillDir: join(home, "spill"), env });
    const res = await t.resolve({ dest: d.alias });
    const hostId = (await hosts.add({ dest: d.alias }, { approved: res.hash, addedBy: "t" })).id;
    expect((await t.connect(hostId)).state).toBe("ready");

    const root = join(d.home, "proj");
    mkdirSync(root, { recursive: true });
    hostGit(root, ["init", "-q"]);
    writeFileSync(join(root, "a.txt"), "a\n"); writeFileSync(join(root, "b.txt"), "b\n");
    hostGit(root, ["add", "-A"]); hostGit(root, ["commit", "-qm", "first"]);
    const marks = join(tmp, "marks");
    mkdirSync(marks);
    for (const h of ["pre-commit", "post-commit", "reference-transaction"]) { writeFileSync(join(root, ".git/hooks", h), `#!/bin/sh\ntouch '${join(marks, h)}'\n`); chmodSync(join(root, ".git/hooks", h), 0o755); }
    // the account's global config on the host (the fake remote home)
    writeFileSync(join(d.home, ".gitconfig"), "[user]\n\tname = Host Account\n\temail = host@example.com\n");
    writeFileSync(join(root, "a.txt"), "a2\n"); writeFileSync(join(root, "b.txt"), "b2\n");
    const real = realpathSync(root);
    const p: Project = { id: "psshcommit1", path: real, name: "", color: null, createdAt: 0, lastUsed: 0, defaultModel: null, host: hostId };
    list.push(p);
    // the host's system config: a file of the test's (GIT_CONFIG_SYSTEM over the run), never the host's /etc/gitconfig
    const sys = join(tmp, "system.gitconfig");
    writeFileSync(sys, "");
    const o = { runner: r.get(p), root: real, globalFiles: [join(tmp, "never-read")], systemFile: sys };

    const info = await commitInfo(o, { worktree: false });
    expect(info).toMatchObject({ git: true, branch: "main", identity: { name: "Host Account", email: "host@example.com", from: "global" }, signing: false });
    expect(info.hooks.sort()).toEqual(["post-commit", "pre-commit"]);
    const head0 = hostGit(root, ["rev-parse", "HEAD"]);
    const pv = await previewCommit(o, { paths: [{ path: "a.txt" }] });
    expect(pv).toMatchObject({ head: head0, branch: "main", files: [{ path: "a.txt", status: "M" }], stats: { files: 1, added: 1, removed: 1 } });
    const c = await makeCommit(o, { paths: [{ path: "a.txt" }], message: "on the host", head: pv.head, tree: pv.tree });
    expect(c.indexStale).toBeUndefined();
    expect(hostGit(root, ["log", "-1", "--format=%s|%an <%ae>|%P"])).toBe(`on the host|Host Account <host@example.com>|${head0}`);
    expect(hostGit(root, ["status", "--porcelain=v1"])).toBe("M b.txt");
    expect(readdirSync(join(root, ".git")).filter((f) => f.startsWith("piayn-commit-"))).toEqual([]);
    expect(await undoCommit(o, { sha: c.sha, parent: c.parent, ref: c.ref, at: 1 }, c.sha, [])).toEqual({ sha: c.sha, branch: "main", parent: head0 });
    expect(hostGit(root, ["rev-parse", "HEAD"])).toBe(head0);
    expect(readdirSync(marks)).toEqual([]);
    // the account's commit.gpgSign: refused
    writeFileSync(join(d.home, ".gitconfig"), "[user]\n\tname = Host Account\n\temail = host@example.com\n[commit]\n\tgpgSign = true\n");
    expect((await commitInfo(o, { worktree: false })).signing).toBe(true);
    expect(await previewCommit(o, { paths: [{ path: "a.txt" }] }).then(() => "made", (e: any) => e.code)).toBe("commit_needs_signing");
    // (SR1 S2) the account's core.hooksPath (~/ expanded on the host); (F1) the system file's signing
    mkdirSync(join(d.home, "acct-hooks"));
    writeFileSync(join(d.home, "acct-hooks/commit-msg"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(d.home, "acct-hooks/commit-msg"), 0o755);
    writeFileSync(join(d.home, ".gitconfig"), "[user]\n\tname = Host Account\n\temail = host@example.com\n[core]\n\thooksPath = ~/acct-hooks\n");
    expect(await commitInfo(o, { worktree: false })).toMatchObject({ hooks: ["commit-msg"], signing: false });
    writeFileSync(sys, "[commit]\n\tgpgSign = true\n");
    expect((await commitInfo(o, { worktree: false })).signing).toBe(true);
  }, 90_000);
});
