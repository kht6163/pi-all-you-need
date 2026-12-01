// A bash sandbox and file helper exactly like the server's, for the sandbox/masking unit tests (Stage 3.0b: moved out
// of unit.test.ts so every unit-*.test.ts file builds its own). Call it at module scope (it registers an afterAll).
// (Stage 6.3d) testHostSandbox: its pair for a project without a sandbox (host mode), where the unit tests move once
// the sandbox goes (D348).
import { afterAll } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SandboxFs, writeSandboxShell } from "../../src/sandbox.ts";
import { buildFsHelper } from "../../src/fs-pool.ts";
import { createConfinedEnv } from "../../src/confined-env.ts";

export type TestSandbox = Awaited<ReturnType<typeof testSandbox>>;
export type TestHostSandbox = Awaited<ReturnType<typeof testHostSandbox>>;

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

/** The project id of testHostSandbox's workspace. */
export const HOST_SANDBOX_PROJECT = "phostsbtest";

/**
 * (Stage 6.3d, wave 6.3 T0, D348) testSandbox's pair for a project without a sandbox (host mode, src/host-mode.ts: the
 * way every local project runs once the sandbox goes): the same fake PIAYN_HOME under `root` (`<root>/hshome`, its
 * models.json marker, the workspace) and the project's entry in host mode exactly as the server builds it
 * (ProjectSandboxes with hostMode on: its shell script data/run/sh/<id>, which leads its own session and records it
 * under data/run/pgids/host/<id>; its file helper started on this computer; run() and spawnLong() through that script),
 * with a HOME of its own (`<root>/hshome/host-home`, 700, writable: never the developer's). The commands get exactly
 * hostToolEnv's variables over nothing — PATH, HOME, LANG, TERM, TZ, USER, LOGNAME — never one of the test process's
 * (a login session's D-Bus or XDG_RUNTIME_DIR included: tests/helpers/env.ts SESSION_VARS). `sandbox(cmd)` runs `cmd`
 * through the shell script with the test process's environment deliberately full (the script's env -i drops it);
 * `run` is the entry's run(); `env()` a host-mode tool environment (createConfinedEnv unconfined: a path outside the
 * workspace or "~", the HOME above, is the host's). After the scope (it registers an afterAll, so call it at module
 * scope or in a describe) every session its shell still runs is killed (ProjectSandboxes.stop), a background child too.
 */
export async function testHostSandbox(root: string) {
  const home = join(root, "hshome");
  const ws = join(home, "workspace"), hostHome = join(home, "host-home");
  const runDir = join(home, "data", "run"), pgids = join(runDir, "pgids");
  for (const d of [pgids, ws, hostHome]) mkdirSync(d, { recursive: true, mode: 0o700 });
  writeFileSync(join(home, "models.json"), '{"secret":"in-home"}');
  const helperJs = join(runDir, "fs-helper.js");
  await buildFsHelper(helperJs, true); // test build: keeps the __sleep RPC
  // (loaded here: a file of testSandbox's alone does not load the server's project modules, which register a switch)
  const { hostToolEnv } = await import("../../src/host-mode.ts");
  const { ProjectSandboxes } = await import("../../src/project-sandbox.ts");
  const sbs = new ProjectSandboxes({ runDir, pgids, helperJs, net: "off", homesDir: join(home, "homes"), hostMode: () => true, hostHome, hostEnv: (h) => hostToolEnv(h, {}) });
  afterAll(() => sbs.stop());
  const project = { id: HOST_SANDBOX_PROJECT, path: realpathSync(ws) };
  const sb = sbs.get(project);
  const sandbox = (cmd: string) => {
    const r = Bun.spawnSync([sb.shellPath, "-c", cmd], { cwd: ws, env: { ...process.env } as any }); // host env deliberately full
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  const env = () => createConfinedEnv(project.path, sb.shellPath, { fs: sb.fs, homePath: hostHome, unconfined: true });
  return { home, ws: project.path, hostHome, runDir, pgids, sh: sb.shellPath, helperJs, sfs: sb.fs, sbs, sb, project, run: sb.run, sandbox, env };
}
