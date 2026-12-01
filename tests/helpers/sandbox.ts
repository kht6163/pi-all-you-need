// A bash sandbox and file helper exactly like the server's, for the sandbox/masking unit tests (Stage 3.0b: moved out
// of unit.test.ts so every unit-*.test.ts file builds its own). Call it at module scope (it registers an afterAll).
import { afterAll } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SandboxFs, writeSandboxShell } from "../../src/sandbox.ts";
import { buildFsHelper } from "../../src/fs-pool.ts";

export type TestSandbox = Awaited<ReturnType<typeof testSandbox>>;

/**
 * The default project (workspace) inside a fake PIAYN_HOME under `root` (`<root>/sbhome`). Only the project folder is
 * bound; nothing inside it is hidden (no path masks). `models.json` in the home holds '{"secret":"in-home"}' so a test
 * can tell when it leaks into the sandbox. `sandbox(cmd)` runs `cmd` with the host env deliberately full.
 */
export async function testSandbox(root: string) {
  const home = join(root, "sbhome");
  const ws = join(home, "workspace");
  mkdirSync(join(home, "data", "run", "pgids"), { recursive: true });
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(home, "models.json"), '{"secret":"in-home"}');
  const runDir = join(home, "data", "run");
  const layout = { workspace: ws, net: "off" as const, runDir };
  const sh = writeSandboxShell(runDir, join(runDir, "pgids"), layout);
  const helperJs = join(runDir, "fs-helper.js");
  await buildFsHelper(helperJs, true); // test build: keeps the __sleep RPC
  const sfs = new SandboxFs(helperJs, layout);
  afterAll(() => sfs.stop());
  const sandbox = (cmd: string) => {
    const r = Bun.spawnSync([sh, "-c", cmd], { cwd: ws, env: { ...process.env } as any }); // host env deliberately full
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  return { home, ws, runDir, layout, sh, helperJs, sfs, sandbox };
}
