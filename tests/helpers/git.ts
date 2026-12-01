// A test's own git on the host (Stage 5.4k: ten test files kept a copy of this): the setup and checks a test does
// itself, not the server's git (the project's, project-runner.ts git()). tests/helpers/git-remote.ts gitIn is the
// other one: fixed dates and identities for a remote's history.

/**
 * A git for the test's own work trees: `git -c user.name=t -c user.email=t@example.com -c init.defaultBranch=main
 * <args>` in `cwd`, with `home` as HOME (the test's fake home: the developer's ~/.gitconfig never applies) and no
 * system config, `env` over that; a non-zero exit throws with git's stderr. Returns stdout (`trim`: trimmed).
 * No GIT_* variable of the process reaches it (Stage 5.5j): the author / committer identity and dates, GIT_EDITOR,
 * GIT_DIR and the rest of a caller's shell (AGENTS.md 1c's merge exports the identity) would win over the -c identity.
 */
export function hostGitFor(home: string, o: { trim?: boolean } = {}) {
  return (cwd: string, args: string[], env: Record<string, string> = {}): string => {
    const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
    const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...own, HOME: home, GIT_CONFIG_NOSYSTEM: "1", ...env } });
    if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
    const out = r.stdout.toString();
    return o.trim ? out.trim() : out;
  };
}
