// Stage 12.6a (D649): a trial's project — the task's environment/ copied into a neutral folder and made a git
// repository with a fixed author and date (the same commit hash every trial: a grader may compare hashes; no history of
// another trial). Its tests/ and solution/ are never copied in (the model does not see them).
import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** The project folder's name in a trial home: nothing in it says eval, test or benchmark (design §9 F6). */
export const PROJECT_NAME = "app";
export const FIXED_DATE = "2026-01-05T10:00:00Z";
export const GIT_ID = { GIT_AUTHOR_NAME: "Dana Lee", GIT_AUTHOR_EMAIL: "dana@example.com", GIT_COMMITTER_NAME: "Dana Lee", GIT_COMMITTER_EMAIL: "dana@example.com" } as const;

function git(dir: string, args: string[], env: Record<string, string> = {}): string {
  const r = Bun.spawnSync(["git", ...args], { cwd: dir, env: { ...process.env, ...GIT_ID, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...env }, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} in ${dir}: ${r.stderr.toString().slice(0, 400)}`);
  return r.stdout.toString().trim();
}

/** Makes <parent>/app from `env` (a task's environment folder) and commits it; returns the folder and the commit. */
export function makeProject(env: string, parent: string): { dir: string; commit: string } {
  const dir = join(parent, PROJECT_NAME);
  mkdirSync(parent, { recursive: true });
  cpSync(env, dir, { recursive: true, filter: (src) => !src.endsWith("/FROM") });
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "initial"], { GIT_AUTHOR_DATE: FIXED_DATE, GIT_COMMITTER_DATE: FIXED_DATE });
  return { dir, commit: git(dir, ["rev-parse", "HEAD"]) };
}

/** Runs a task script (solve.sh, test.sh) with bash in `cwd`: exit code and the output's end. */
export async function runScript(script: string, cwd: string, ms = 60_000): Promise<{ code: number | null; out: string }> {
  const p = Bun.spawn(["bash", script], { cwd, env: { ...process.env, ...GIT_ID }, stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => p.kill("SIGKILL"), ms);
  const [o, e, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(timer);
  return { code, out: (o + e).slice(-2000) };
}

/** `git status --porcelain` of the project ("" = clean). */
export const gitStatus = (dir: string) => git(dir, ["status", "--porcelain"]);
