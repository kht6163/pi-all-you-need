// The options of every git the server runs in a project's folder (Stage 6.8d, D364: moved here from
// src/project-runner.ts, which re-exports them): a leaf module, so the SSH remote helper (src/ssh/remote-worktree.ts,
// bundled for node) builds the same argv and environment as the server's run() does for an SSH host.

/**
 * Options git() always sets, before the caller's arguments. The project's own .git/config, hooks and attributes are
 * written by the agent: nothing in them may run a program the server did not ask for, or wait for input.
 * - core.fsmonitor=false: no fsmonitor hook program; core.hooksPath=/dev/null: no hooks (pre-commit, post-checkout...).
 * - --no-pager: never a pager. GIT_TERMINAL_PROMPT=0 and stdin at /dev/null: never a credential prompt.
 * - GIT_CONFIG_NOSYSTEM=1: no /etc/gitconfig; on this computer no global config either (project-runner.ts gitSafeEnv).
 * - GIT_OPTIONAL_LOCKS=0: a read (status) does not take index.lock, so it never races the agent's own git.
 * - GIT_LITERAL_PATHSPECS=1: pathspecs are plain paths (they may come from the browser): no globs, no ":(...)" magic.
 * Not set here: --no-ext-diff / --no-textconv; a caller of diff, log -p, show or blame passes them. A local git has
 * this computer's network, as the agent's own git has (Stage 6.4a; no protocol.allow=never: it would also refuse local
 * paths and file://, e.g. for a worktree or a local clone; an SSH host's git gets it, GIT_REMOTE_ARGS below). Every
 * program git might still start from the repository's config (a filter driver, a merge driver) runs with the project's
 * environment, as the agent's bash would run it.
 * - color.ui=false and the per-command color.* (which override color.ui): no ANSI escapes even when the repository's
 *   config says "always"; core.quotePath=true: non-ASCII paths quoted the default way.
 * Other output-format settings (status.short, diff.noprefix, ...) stay the agent's: callers parse only porcelain, -z
 * or --format output and treat it as untrusted text.
 * The output is RAW (see run()): mask it before it reaches the browser or a log.
 */
export const GIT_SAFE_ARGS: readonly string[] = [
  "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.quotePath=true",
  ...["ui", "advice", "branch", "diff", "grep", "interactive", "push", "remote", "showBranch", "status", "transport"].flatMap((k) => ["-c", `color.${k}=false`]),
  "--no-pager",
];
export const GIT_SAFE_ENV: Record<string, string> = { GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_OPTIONAL_LOCKS: "0", GIT_LITERAL_PATHSPECS: "1" };
/**
 * An SSH host's git that may not use the network (RunOptions.net false, the default; the wiki's SSH remote projects
 * design §6.5): the network cannot be taken away on the host, so git is asked not to use it — before GIT_SAFE_ARGS in
 * its argv, beside the host's login environment (src/ssh/remote.ts run(), the helper's worktree steps).
 */
export const GIT_REMOTE_ARGS: readonly string[] = ["-c", "protocol.allow=never"];
export const GIT_REMOTE_ENV: Record<string, string> = { GIT_NO_LAZY_FETCH: "1" };
/** A new worktree's slow steps (git worktree add, stash create / apply, the new files' list and copy) may take a while on a large checkout (run()'s default is 10 s). */
export const WORKTREE_SLOW_MS = 120_000;
/** The new files' list git gives for a remote worktree's copy (ls-files --others -z): at most this much (more fails the worktree). */
export const WORKTREE_LIST_BYTES = 64 * 1024 * 1024;
/** (Stage 10.3s, SR3 O4) A list of paths given to one git as arguments: at most this many bytes (ARG_MAX is about 2 MB). */
export const GIT_ARG_BYTES = 64 * 1024;
/** `list` cut into pieces of at most `max` bytes as arguments (a name longer than that alone: left out). */
export function argChunks(list: readonly string[], max = GIT_ARG_BYTES): string[][] {
  const out: string[][] = [];
  let chunk: string[] = [], bytes = 0;
  for (const s of list) {
    const n = Buffer.byteLength(s) + 1;
    if (n > max) continue;
    if (bytes + n > max) { out.push(chunk); chunk = []; bytes = 0; }
    chunk.push(s); bytes += n;
  }
  if (chunk.length) out.push(chunk);
  return out;
}
/**
 * (Stage 10.3s, SR3 S1) A source's .worktreeinclude, read the same on this computer and on an SSH host (its helper): a
 * regular file (no link) of at most `bytes`, its first `lines` pattern lines (no blank line, no comment, no NUL) each
 * given to git as --exclude=<line>. Bigger: not read (the env files' rule instead).
 */
export const WORKTREE_INCLUDE = { bytes: 64 * 1024, lines: 1000 } as const;
export function includeLines(text: string | undefined): string[] | undefined {
  const lines = text?.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#") && !l.includes("\0")).slice(0, WORKTREE_INCLUDE.lines);
  return lines?.length ? lines : undefined;
}
/** stash create writes a commit object: the scratch HOME has no identity, and none should be the user's anyway. */
export const GIT_STASH_IDENTITY: Record<string, string> = { GIT_AUTHOR_NAME: "piayn", GIT_AUTHOR_EMAIL: "piayn@localhost", GIT_COMMITTER_NAME: "piayn", GIT_COMMITTER_EMAIL: "piayn@localhost" };
