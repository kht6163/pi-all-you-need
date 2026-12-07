// (Stage 10.4e, D496) pi-durable's env conformance suite (createEnvConformance, @earendil-works/pi-durable/testing) over
// the local tool environment (src/confined-env.ts createConfinedEnv over the one file-helper pool and a project's shell
// script, tests/helpers/runner.ts testHostRunner): as the server builds it (unconfined: every local project, D351) and
// confined to the project root (the bare agent of tests, agent.ts openAgent without envFor). Each case gets a fresh empty
// folder as the project root and cwd. tests/ssh-remote-env.test.ts runs the same suite over the SSH remote env.
// Left out (SKIPPED, the same as the remote env's): the directory reader and watch (not_supported in piayn), and
// "binary reader follows symlinks unless noFollow refuses the final one" (the helper resolves a path to its real path
// before it opens it, so a link is followed — what the confinement check needs), and "argv exec reports missing
// programs and empty argv as spawn errors" (on purpose: an argv is quoted into a command of the project's shell script,
// which starts every command with its env -i environment, createConfinedEnv exec — a missing program is the shell's
// exit 127, an empty argv an empty command, exit 0).
// Found and fixed (Stage 10.4e): a file call or a binary reader call whose context was already aborted still ran (the
// helper's calls take no context); it now answers "aborted" (tests/unit-fs-helper.test.ts).
// Run: bun test tests/confined-env-conformance.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { createEnvConformance } from "@earendil-works/pi-durable/testing";
import { createConfinedEnv } from "../src/confined-env.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { testHostRunner } from "./helpers/runner.ts";

cleanEnv();
const tmp = tmpHome("piayn-confined-conformance-");
const { sh, fsPool, hostHome, runDir } = await testHostRunner(tmp);
const spill = join(runDir, "spill");
mkdirSync(spill, { recursive: true, mode: 0o700 });
let n = 0;
/** A fresh, empty project folder. */
const fresh = () => { const d = join(tmp, "projects", `p${++n}`); mkdirSync(d, { recursive: true }); return realpathSync(d); };

const assertions = {
  ok: (v: unknown, m?: string) => expect(Boolean(v), m).toBe(true),
  strictEqual: (a: unknown, b: unknown) => expect(a).toBe(b),
  deepEqual: (a: unknown, b: unknown) => expect(a).toEqual(b),
  partialDeepEqual: (a: unknown, b: unknown) => expect(a).toMatchObject(b as any),
  greaterThan: (a: number, b: number) => expect(a).toBeGreaterThan(b),
  rejects: async (p: Promise<unknown>, s: string) => { await expect(p).rejects.toThrow(s); },
};
const SKIPPED = /directory reader|^watch |binary reader follows symlinks unless noFollow|argv exec reports missing programs/;

for (const [name, unconfined] of [["as the server builds it (unconfined)", true], ["confined to the project root", false]] as const) {
  describe(`pi-durable's env conformance over the local env, ${name}`, () => {
    const cases = createEnvConformance({
      assertions,
      withEnv: async (use) => {
        const dir = fresh();
        await use(createConfinedEnv(dir, sh, { fs: fsPool, spillDir: spill, ...(unconfined ? { homePath: hostHome, unconfined: true } : {}) }) as any);
      },
    });
    for (const k of cases) if (!SKIPPED.test(k.name)) test(k.name, () => k.run(), k.timeoutMs ?? 30_000);
  });
}
