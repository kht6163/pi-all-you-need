// tsc --noEmit --incremental for the type-check tests (tests/web-types.test.ts, tests/src-types.test.ts).
// (Stage 10.6ay, wave 10.6 SW W1) tsc keeps what it learned in a build-info file under node_modules/.cache/piayn-tsc
// (TSC_CACHE; CI restores that folder with actions/cache) and checks again only what changed since and what depends on
// it. tsc itself decides what is stale (each file's hash is in the build info, the errors of unchanged files are kept
// there and reported again), so a warm cache never hides an error (web-types' second test).
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";

/** Where the build info of a project's check is kept (one file per project name, CI caches the folder). */
export const TSC_CACHE = join(ROOT, "node_modules", ".cache", "piayn-tsc");
export const tscBuildInfo = (name: string, dir = TSC_CACHE) => join(dir, `${name}.tsbuildinfo`);

/**
 * `tsc --noEmit --incremental -p <tsconfig>` with the build info `info`: tsc works on a copy of it (this run's own, so
 * two runs at once never read a half-written file) that replaces it when tsc is done. The exit code and output.
 */
export async function tscIncremental(tsconfig: string, info: string): Promise<{ code: number; out: string }> {
  mkdirSync(join(info, ".."), { recursive: true });
  const own = `${info}.${process.pid}.${crypto.randomUUID().slice(0, 8)}`;
  if (existsSync(info)) copyFileSync(info, own);
  try {
    // (tsc turns on node's compile cache, which bun keeps in $TMPDIR/node-compile-cache: off, as the run's TMPDIR must
    // end empty, D410)
    const p = Bun.spawn([process.execPath, join(ROOT, "node_modules", "typescript", "bin", "tsc"), "--noEmit", "--incremental", "--tsBuildInfoFile", own, "-p", tsconfig], { cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: "1" } });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    if (existsSync(own)) renameSync(own, info);
    return { code, out: `${out}${err}` };
  } finally { rmSync(own, { force: true }); }
}
