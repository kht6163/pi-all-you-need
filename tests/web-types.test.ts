// Stage 8.1b (D414): the web frontend's type check. Bun.build only strips the types of web/**; `tsc --noEmit -p
// web/tsconfig.json` (strict) checks them, with the repository's typescript.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";

// (tsc turns on node's compile cache, which bun keeps in $TMPDIR/node-compile-cache: off, as the run's TMPDIR must end
// empty, D410)
test("tsc --noEmit -p web/tsconfig.json: no errors (strict)", async () => {
  const p = Bun.spawn([process.execPath, join(ROOT, "node_modules", "typescript", "bin", "tsc"), "--noEmit", "-p", join(ROOT, "web", "tsconfig.json")], { cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, NODE_DISABLE_COMPILE_CACHE: "1" } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  expect(`${code}\n${out}${err}`.trim()).toBe("0");
  const cfg = JSON.parse(await Bun.file(join(ROOT, "web", "tsconfig.json")).text());
  expect([cfg.compilerOptions.strict, cfg.compilerOptions.noEmit, cfg.compilerOptions.jsx]).toEqual([true, true, "react-jsx"]);
}, 60_000);
