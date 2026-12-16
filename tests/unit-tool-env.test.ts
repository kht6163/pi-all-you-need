// The tools' environment on this computer (Stage 6.4e, D351: tests/unit-sandbox.test.ts before, whose bwrap checks went
// with the sandbox): the commands' environment is an allowlist (no server variable); ConfinedEnv's path confinement for
// the file tools (createConfinedEnv without `unconfined`: tests only now, the server gives every project unconfined
// tools); createTemp prefixes; workspace safety (chmod 700 only for piayn's own folders). No test here opens the
// developer's real ~/.pi or ~/.ssh.
// Run: bun test tests/unit-tool-env.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and project).
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createConfinedEnv } from "../src/confined-env.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { testRunner } from "./helpers/runner.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_PORT is taken from the caller; ambient provider credentials are removed.
cleanEnv();

const tmp = tmpHome("piayn-qa-");
// A project exactly like the server's (tests/helpers/runner.ts testRunner): the default project (workspace) inside a fake
// PIAYN_HOME under tmp, its entry's shell script and the one helper pool.
const { home, ws, sh, fsPool, shell } = await testRunner(tmp);

describe("the commands' environment", () => {
  test("an allowlist: no CLIPROXYAPI_API_KEY or other variable of the server's process", () => {
    const had = process.env.CLIPROXYAPI_API_KEY;
    if (!had) process.env.CLIPROXYAPI_API_KEY = "dummy-key-for-the-env-test"; // the caller's env need not have it
    const r = shell("env | cut -d= -f1 | sort | tr '\\n' ' '");
    if (!had) delete process.env.CLIPROXYAPI_API_KEY;
    const names = r.out.trim().split(" ");
    // (Stage 10.5b, D512) PIAYN_RUN: the server's marker (a run id, no secret), which the reapers sweep
    for (const n of names) expect(["HOME", "LANG", "PATH", "PWD", "SHLVL", "TERM", "TZ", "USER", "LOGNAME", "PIAYN_RUN", "_", "OLDPWD"]).toContain(n);
    expect(names).toContain("PATH");
  });
});


describe("read/write/edit confinement (ConfinedEnv, used by every file tool)", () => {
  const env: any = createConfinedEnv(ws, sh, { fs: fsPool });
  symlinkSync(join(home, "models.json"), join(ws, "homelink"));
  symlinkSync(join(tmp, "does-not-exist", "x"), join(ws, "dangling"));
  test.each([
    ["../ traversal to PIAYN_HOME", "../models.json"],
    ["deep ../", "notes/../../../../../../../etc/passwd"],
    ["symlink file -> $PIAYN_HOME/models.json", "homelink"],
    ["data dir", join(home, "data", "piayn.sqlite")],
  ])("read denied: %s", async (_name, p) => {
    const r = await env.readTextFile(p, ctx);
    expect(r.ok).toBe(false); // permission_denied, or not_found when "~" maps to the workspace itself
    expect(["permission_denied", "not_found"]).toContain(r.error.code);
  });
  test("write/append/rename/remove outside are denied; dangling symlink write denied; inside works", async () => {
    // (Stage 12.6b, D650) the refusal says the reach and where a scratch file goes
    expect((await env.writeFile("../evil.txt", "x", ctx)).error.message).toBe("path outside the project: ../evil.txt — read, write and edit reach only files under the project; give a path inside it (a scratch file: the folder the session_tmp section names)");
    expect((await env.writeFile("dangling", "x", ctx)).ok).toBe(false);
    expect((await env.appendFile(join(home, "models.json"), "x", ctx)).ok).toBe(false);
    expect((await env.renameFile("inside.txt", "../moved.txt", ctx)).ok).toBe(false);
    expect((await env.remove(join(home, "models.json"), {}, ctx)).ok).toBe(false);
    expect(existsSync(join(tmp, "does-not-exist"))).toBe(false);
    expect(existsSync(join(home, "evil.txt"))).toBe(false);
    expect((await env.writeFile("sub/ok.txt", "fine", ctx)).ok).toBe(true);
    const r = await env.readTextFile("sub/ok.txt", ctx);
    expect(r.ok && r.value).toBe("fine");
    expect(readFileSync(join(home, "models.json"), "utf8")).toBe('{"secret":"in-home"}');
  });
  test("createTempDir/createTempFile: prefixes with '/' or '..' are refused", async () => {
    for (const bad of ["../", "../../x", "a/b", ".."]) {
      expect((await env.createTempDir(bad, ctx)).ok).toBe(false);
      expect((await env.createTempFile({ prefix: bad }, ctx)).ok).toBe(false);
      expect((await env.createTempFile({ suffix: `/${bad}` }, ctx)).ok).toBe(false);
    }
  });
});


describe("workspace safety", () => {
  test("no default project: ensureDirs makes no workspace folder and leaves an existing one alone", async () => {
    const { ensureDirs, resolvePaths } = await import("../src/home.ts");
    const ph = join(tmp, "dphome");
    const p = resolvePaths(ph);
    expect("workspace" in p).toBe(false);
    ensureDirs(p);
    expect(existsSync(join(ph, "workspace"))).toBe(false);
    for (const d of ["data", "logs", "homes"]) expect((statSync(join(ph, d)).mode & 0o777).toString(8)).toBe("700");
    // the old default project's folder (kept on disk; legacy.ts may turn it into a project): its mode is not touched
    mkdirSync(join(ph, "workspace"));
    chmodSync(join(ph, "workspace"), 0o755);
    ensureDirs(p);
    expect((statSync(join(ph, "workspace")).mode & 0o777).toString(8)).toBe("755");
    expect(p.legacyWorkspace).toBe(join(ph, "workspace"));
  });

  test("the shared bun transpiler cache of the host children (Stage 7.9h, D413): made 700; emptied at start past its cap", async () => {
    const { prepareTranspilerCache, resolvePaths, TRANSPILER_CACHE_MAX } = await import("../src/home.ts");
    const ph = join(tmp, "tchome"), dir = resolvePaths(ph).transpilerCache;
    expect([dir, TRANSPILER_CACHE_MAX]).toEqual([join(ph, "data", "cache", "bun-transpiler"), 64 * 1024 * 1024]);
    expect(prepareTranspilerCache(dir, 100)).toEqual({ bytes: 0, cleared: false });
    expect((statSync(dir).mode & 0o777).toString(8)).toBe("700");
    // under the cap (and at it): left; past it: emptied, the folder itself kept (700 again)
    writeFileSync(join(dir, "a"), "x".repeat(60));
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", "b"), "x".repeat(40));
    chmodSync(dir, 0o755);
    expect(prepareTranspilerCache(dir, 100)).toEqual({ bytes: 100, cleared: false });
    expect([readdirSync(dir).sort(), (statSync(dir).mode & 0o777).toString(8)]).toEqual([["a", "sub"], "700"]);
    writeFileSync(join(dir, "c"), "x");
    expect(prepareTranspilerCache(dir, 100)).toEqual({ bytes: 101, cleared: true });
    expect([readdirSync(dir), (statSync(dir).mode & 0o777).toString(8)]).toEqual([[], "700"]);
  });
});
