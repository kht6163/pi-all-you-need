// What run() and spawnLong() of src/project-sandbox.ts refuse before anything starts (Stage 5.5h: their argv, env and
// cwd checks are one copy, checkLaunch / sandboxCwd / launchArgv): the same messages, and each one's own order where
// they differ — spawnLong refuses a command name with "=" at once, run only with an env (env(1) would read it as an
// operand) and only after the cwd and the read-only folders. Refusals only: a fake sandbox whose spawn is never reached
// (sandbox-run.test.ts and host-mode.test.ts run real commands). It passes on the code before the shared checks too.
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run, spawnLong, type ProjectSandbox } from "../src/project-sandbox.ts";
import { tmpHome } from "./helpers/env.ts";

const tmp = tmpHome("piayn-launch-");
const P = join(tmp, "proj");
mkdirSync(join(P, "sub"), { recursive: true });
writeFileSync(join(P, "file.txt"), "x");
const sb = { layout: { workspace: P, runDir: join(tmp, "run") }, running: new Set(), shellPath: "/nonexistent/shell", homePath: join(tmp, "home") } as unknown as ProjectSandbox;
const why = async (p: Promise<unknown>) => { try { await p; return "started"; } catch (e: any) { return String(e?.message); } };

describe("run / spawnLong: the launch checks", () => {
  test("the same refusals, and each one's order", async () => {
    const cases: [string, string[], Record<string, any>][] = [
      ["no argv", [], {}],
      ["empty name", [""], {}],
      ["NUL", ["echo", "a\0b"], {}],
      ["not a string", [1 as any], {}],
      ["option as name", ["-c", "env"], {}],
      ["= with env", ["X=1"], { env: { A: "1" } }],
      ["bad env name", ["true"], { env: { "A-B": "1" } }],
      ["NUL env value", ["true"], { env: { A: "a\0" } }],
      ["outside", ["true"], { cwd: ".." }],
      ["absolute outside", ["true"], { cwd: "/etc" }],
      ["missing folder", ["true"], { cwd: "missing" }],
      ["a file", ["true"], { cwd: "file.txt" }],
      ["= with env, missing folder", ["X=1"], { env: { A: "1" }, cwd: "missing" }],
      ["bad env, missing folder", ["true"], { env: { "A-B": "1" }, cwd: "missing" }],
      ["option, bad env", ["-x"], { env: { "A-B": "1" } }],
      ["missing folder, bad read-only", ["true"], { cwd: "missing", readOnly: ["rel"] }],
      ["= with env, bad read-only", ["X=1"], { env: { A: "1" }, readOnly: ["rel"] }],
    ];
    const got: Record<string, [string, string]> = {};
    for (const [name, argv, opts] of cases) got[name] = [await why(run(sb, argv, opts)), await why(spawnLong(sb, argv, opts))];
    const outside = `path outside the project: ..`;
    expect(got).toEqual({
      "no argv": ["invalid argv", "invalid argv"],
      "empty name": ["invalid argv", "invalid argv"],
      "NUL": ["invalid argv", "invalid argv"],
      "not a string": ["invalid argv", "invalid argv"],
      "option as name": ["invalid argv", "invalid argv"],
      "= with env": ["invalid argv", "invalid argv"],
      "bad env name": ["invalid environment variable: A-B", "invalid environment variable: A-B"],
      "NUL env value": ["invalid environment variable: A", "invalid environment variable: A"],
      "outside": [outside, outside],
      "absolute outside": ["path outside the project: /etc", "path outside the project: /etc"],
      "missing folder": ["not a folder in the project: missing", "not a folder in the project: missing"],
      "a file": ["not a folder in the project: file.txt", "not a folder in the project: file.txt"],
      // run checks "=" after the cwd (and only with an env); spawnLong with the argv
      "= with env, missing folder": ["not a folder in the project: missing", "invalid argv"],
      "bad env, missing folder": ["invalid environment variable: A-B", "invalid environment variable: A-B"],
      "option, bad env": ["invalid argv", "invalid argv"],
      // read-only folders are run's own, after the cwd and before its "=" check (spawnLong has none)
      "missing folder, bad read-only": ["not a folder in the project: missing", "not a folder in the project: missing"],
      "= with env, bad read-only": ["invalid read-only folder: rel", "invalid argv"],
    });
  });
});
