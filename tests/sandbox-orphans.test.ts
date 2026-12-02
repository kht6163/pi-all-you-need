// What an older version's sandbox left in data/run is removed at the start (Stage 6.4f, D351, src/sandbox-orphans.ts
// dropSandboxFiles). (Stage 7.0c, D376) The reaper of the sandboxes a dead server of this home left with PPID 1
// (Stage 5.8h, D314) and its checks are gone. Run:
//   bun test tests/sandbox-orphans.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as mod from "../src/sandbox-orphans.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

const { dropSandboxFiles } = mod;
cleanEnv();

test("(Stage 7.0c, D376) the orphaned sandboxes' reaper is gone: the module has the old run files' removal alone", () => {
  expect(Object.keys(mod).sort()).toEqual(["SANDBOX_FILES", "dropSandboxFiles"]);
});

// (Stage 6.4f, 6.4i) the files an older version's sandbox kept in data/run: those four names only, a link removed (never
// followed: its target and what is in it stay), the rest of data/run left
describe("dropSandboxFiles", () => {
  const tmp = tmpHome("piayn-dropsb-");
  test("removes entry.sh, fwd.py, node-proxy.cjs and proxy/ (a link as a link); keeps the others; nothing there: nothing", () => {
    const run = join(tmp, "run"), far = join(tmp, "far");
    mkdirSync(join(run, "sh"), { recursive: true });
    mkdirSync(far, { recursive: true });
    writeFileSync(join(far, "keep.txt"), "far\n");
    for (const f of ["entry.sh", "fwd.py", "entry-host.sh", "fs-helper.js", "sh/p1"]) writeFileSync(join(run, f), "x");
    symlinkSync(far, join(run, "proxy"));
    symlinkSync(join(far, "keep.txt"), join(run, "node-proxy.cjs"));
    expect(dropSandboxFiles(run)).toEqual(["entry.sh", "fwd.py", "node-proxy.cjs", "proxy"]);
    expect(["entry.sh", "fwd.py", "node-proxy.cjs", "proxy"].map((f) => existsSync(join(run, f)))).toEqual([false, false, false, false]);
    expect([readFileSync(join(far, "keep.txt"), "utf8"), ...["entry-host.sh", "fs-helper.js", "sh/p1"].map((f) => existsSync(join(run, f)))]).toEqual(["far\n", true, true, true]);
    expect(dropSandboxFiles(run)).toEqual([]);
  });
});
