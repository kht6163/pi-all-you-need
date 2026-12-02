// A project exactly like the server's, for the masking, tool-env and file-helper unit tests (Stage 3.0b: moved out of
// unit.test.ts so every unit-*.test.ts file builds its own). Call it at module scope (it registers an afterAll).
// (Stage 6.3d) testHostRunner: its pair for a project without a sandbox (host mode then). (Stage 6.4e, D351) The
// sandbox is gone: both are a ProjectRunners entry on this computer (src/project-runner.ts), testRunner's HOME its
// workspace (as the bare sandbox layout it built had), testHostRunner's a HOME of its own. (tests/helpers/sandbox.ts,
// testSandbox, testHostSandbox and their sandbox(cmd) until Stage 6.6t named them after the sandbox.)
import { afterAll } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildFsHelper } from "../../src/fs-pool.ts";
import { createConfinedEnv } from "../../src/confined-env.ts";

export type TestRunner = Awaited<ReturnType<typeof testRunner>>;
export type TestHostRunner = Awaited<ReturnType<typeof testHostRunner>>;

/** A ProjectRunners entry for `ws` in a fake PIAYN_HOME `home` (registers an afterAll that stops it). */
async function entry(home: string, ws: string, id: string, hostHome: string) {
  const runDir = join(home, "data", "run"), pgids = join(runDir, "pgids");
  for (const d of [pgids, ws, hostHome]) mkdirSync(d, { recursive: true, mode: 0o700 });
  writeFileSync(join(home, "models.json"), '{"secret":"in-home"}');
  const helperJs = join(runDir, "fs-helper.js");
  await buildFsHelper(helperJs, true); // test build: keeps the __sleep RPC
  // (loaded here: a file of these helpers alone does not load the server's project modules, which register a switch)
  const { hostToolEnv } = await import("../../src/host-shell.ts");
  const { ProjectRunners } = await import("../../src/project-runner.ts");
  const runners = new ProjectRunners({ runDir, pgids, helperJs, hostHome, hostEnv: (h) => hostToolEnv(h, {}) });
  afterAll(() => runners.stop());
  const project = { id, path: realpathSync(ws) };
  const runner = runners.get(project);
  /** `cmd` through the project's shell script with the test process's environment deliberately full (its env -i drops it). */
  const shell = (cmd: string) => {
    const r = Bun.spawnSync([runner.shellPath, "-c", cmd], { cwd: ws, env: { ...process.env } as any });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  return { runDir, pgids, helperJs, runners, runner, project, shell };
}

/** The project id of testRunner's workspace. */
export const RUNNER_PROJECT = "prunnertest";
/**
 * The default project (workspace) inside a fake PIAYN_HOME under `root` (`<root>/runner-home`): its entry's shell script
 * (`sh`), the server's one helper pool (`fsPool`), HOME the workspace itself. `models.json` in the home holds
 * '{"secret":"in-home"}' (a test can tell when it shows). `shell(cmd)` runs `cmd` through the shell script with the
 * host env deliberately full.
 */
export async function testRunner(root: string) {
  const home = join(root, "runner-home");
  const ws = join(home, "workspace");
  mkdirSync(ws, { recursive: true });
  const e = await entry(home, ws, RUNNER_PROJECT, realpathSync(ws));
  return { home, ws: e.project.path, runDir: e.runDir, sh: e.runner.shellPath, helperJs: e.helperJs, fsPool: e.runner.fs, runners: e.runners, runner: e.runner, shell: e.shell };
}

/** The project id of testHostRunner's workspace. */
export const HOST_RUNNER_PROJECT = "phostrunner";

/**
 * (Stage 6.3d, wave 6.3 T0, D348) testRunner's pair with a HOME of its own (`<root>/host-runner-home/host-home`, 700, writable:
 * never the developer's), in the same fake PIAYN_HOME layout (`<root>/host-runner-home`, its models.json marker, the workspace):
 * the project's entry exactly as the server builds it (its shell script data/run/sh/<id>, which leads its own session and
 * records it under data/run/pgids/host/<id>; the one helper pool on this computer; run() and spawnLong() through that
 * script). The commands get exactly hostToolEnv's variables over nothing — PATH, HOME, LANG, TERM, TZ, USER, LOGNAME —
 * never one of the test process's (a login session's D-Bus or XDG_RUNTIME_DIR included: tests/helpers/env.ts
 * SESSION_VARS). `run` is the entry's run(); `env()` the tool environment the server gives (createConfinedEnv
 * unconfined: a path outside the workspace or "~", the HOME above, is the host's). After the scope (it registers an
 * afterAll, so call it at module scope or in a describe) every session its shell still runs is killed
 * (ProjectRunners.stop), a background child too.
 */
export async function testHostRunner(root: string) {
  const home = join(root, "host-runner-home");
  const ws = join(home, "workspace"), hostHome = join(home, "host-home");
  const e = await entry(home, ws, HOST_RUNNER_PROJECT, hostHome);
  const env = () => createConfinedEnv(e.project.path, e.runner.shellPath, { fs: e.runner.fs, homePath: hostHome, unconfined: true });
  return { home, ws: e.project.path, hostHome, runDir: e.runDir, pgids: e.pgids, sh: e.runner.shellPath, helperJs: e.helperJs, fsPool: e.runner.fs, runners: e.runners, runner: e.runner, project: e.project, run: e.runner.run, shell: e.shell, env };
}
