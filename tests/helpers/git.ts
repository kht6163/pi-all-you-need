// A test's own git on the host (Stage 5.4k: ten test files kept a copy of this): the setup and checks a test does
// itself, not the server's git (which runs in the sandbox). tests/helpers/git-remote.ts gitIn is the other one: fixed
// dates and identities for a remote's history.

/**
 * A git for the test's own work trees: `git -c user.name=t -c user.email=t@example.com -c init.defaultBranch=main
 * <args>` in `cwd`, with `home` as HOME (the test's fake home: the developer's ~/.gitconfig never applies) and no
 * system config, `env` over that; a non-zero exit throws with git's stderr. Returns stdout (`trim`: trimmed).
 */
export function hostGitFor(home: string, o: { trim?: boolean } = {}) {
  return (cwd: string, args: string[], env: Record<string, string> = {}): string => {
    const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: "1", ...env } });
    if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
    const out = r.stdout.toString();
    return o.trim ? out.trim() : out;
  };
}
