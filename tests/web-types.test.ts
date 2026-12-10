// Stage 8.1b (D414): the web frontend's type check. Bun.build only strips the types of web/**; `tsc --noEmit -p
// web/tsconfig.json` (strict) checks them, with the repository's typescript.
// (Stage 10.6ay, wave 10.6 SW W1) incremental: tsc keeps what it learned in a build-info file under
// node_modules/.cache/piayn-tsc (TSC_CACHE; CI restores that folder with actions/cache) and checks again only what
// changed since and what depends on it — with a warm cache about a quarter of the cold check. tsc itself decides what
// is stale (each file's hash is in the build info, the errors of unchanged files are kept there and reported again), so
// a warm cache never hides an error: the second test holds that on a project of its own.
import { expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, tmpHome } from "./helpers/env.ts";

/** Where the build info of a project's check is kept (one file per project name, CI caches the folder). */
const TSC_CACHE = join(ROOT, "node_modules", ".cache", "piayn-tsc");
const tscBuildInfo = (name: string, dir = TSC_CACHE) => join(dir, `${name}.tsbuildinfo`);

/**
 * `tsc --noEmit --incremental -p <tsconfig>` with the build info `info`: tsc works on a copy of it (this run's own, so
 * two runs at once never read a half-written file) that replaces it when tsc is done. The exit code and output.
 */
async function tscIncremental(tsconfig: string, info: string): Promise<{ code: number; out: string }> {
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

const dir = tmpHome("piayn-tsc-warm-");

test("tsc --noEmit -p web/tsconfig.json: no errors (strict)", async () => {
  const r = await tscIncremental(join(ROOT, "web", "tsconfig.json"), tscBuildInfo("web"));
  expect(`${r.code}\n${r.out}`.trim()).toBe("0");
  const cfg = JSON.parse(await Bun.file(join(ROOT, "web", "tsconfig.json")).text());
  expect([cfg.compilerOptions.strict, cfg.compilerOptions.noEmit, cfg.compilerOptions.jsx]).toEqual([true, true, "react-jsx"]);
}, 60_000);

test("(10.6ay) a warm build info hides no error: a changed file's, a dependent unchanged file's, an unchanged file's kept one", async () => {
  const info = tscBuildInfo("probe", join(dir, "cache"));
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, target: "ES2022", lib: ["ES2022"], types: [], skipLibCheck: true }, include: ["./*.ts"] }));
  const put = (f: string, s: string) => writeFileSync(join(dir, f), s);
  const check = () => tscIncremental(join(dir, "tsconfig.json"), info);
  put("a.ts", "export const n: number = 1;\n");
  put("b.ts", "import { n } from \"./a\";\nexport const m: number = n + 1;\n");
  put("c.ts", "export const s: string = \"x\";\n");
  expect([(await check()).code, existsSync(info)]).toEqual([0, true]); // cold: clean, the build info is written
  // a changed file's own error
  put("c.ts", "export const s: string = 2;\n");
  let r = await check();
  expect([r.code, r.out]).toEqual([2, expect.stringContaining("c.ts(1,14): error TS2322")]);
  // the error stays with nothing changed (tsc keeps the unchanged file's errors in the build info)
  r = await check();
  expect([r.code, r.out]).toEqual([2, expect.stringContaining("c.ts(1,14): error TS2322")]);
  // c.ts fixed (its error goes) and a changed export breaks a file that did not change (Stage 11.4g: one check, not two)
  put("c.ts", "export const s: string = \"x\";\n");
  put("a.ts", "export const n: string = \"1\";\n");
  r = await check();
  expect([r.code, r.out]).toEqual([2, expect.stringContaining("b.ts(2,14): error TS2322")]);
  expect([r.out.includes("a.ts("), r.out.includes("c.ts(")]).toEqual([false, false]);
}, 60_000);
