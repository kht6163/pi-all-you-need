// (Stage 10.9u) src/env-files.ts: the .env files bun read when a supervised serve started, and the keys that differ in
// them at a restart (the supervisor's log line: names only, never a value). The restart itself: tests/deps.test.ts.
// Run: bun run t tests/env-files.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { changedEnvKeys, envChangeNote, envFileNames, parseEnvText, readEnvFiles } from "../src/env-files.ts";
import { tmpHome } from "./helpers/env.ts";

const tmp = tmpHome("piayn-env-files-");

describe("the .env files of a start", () => {
  test("bun's files by NODE_ENV; the lines KEY=value (export, comments, quotes as written); later files win", () => {
    expect([envFileNames(undefined), envFileNames("production"), envFileNames("test")]).toEqual([
      [".env", ".env.development", ".env.local"], [".env", ".env.production", ".env.local"], [".env", ".env.test"],
    ]);
    expect([...parseEnvText("# a comment\nA=1\n  export B = 'two' \nnot a line\nC.D-E=x=y\n\n1X=no\n").entries()]).toEqual([["A", "1"], ["B", "'two'"], ["C.D-E", "x=y"]]);
    const d = join(tmp, "dir");
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, ".env"), "A=1\nB=2\n");
    writeFileSync(join(d, ".env.local"), "B=3\n");
    writeFileSync(join(d, ".env.production"), "P=9\n");
    expect([...readEnvFiles(d, undefined).entries()]).toEqual([["A", "1"], ["B", "3"]]);
    expect(readEnvFiles(join(tmp, "none"), undefined).size).toBe(0);
    rmSync(d, { recursive: true });
  });

  test("the keys added, removed or changed, sorted; the note names them, never a value; nothing changed: no note", () => {
    const before = new Map([["A", "secret-1"], ["B", "2"], ["GONE", "x"]]);
    const after = new Map([["A", "secret-2"], ["B", "2"], ["NEW", "secret-3"]]);
    expect(changedEnvKeys(before, after)).toEqual(["A", "GONE", "NEW"]);
    const note = envChangeNote(before, after)!;
    expect(note).toBe("a .env file changed since piayn started (A, GONE, NEW): the restarted server keeps the environment of that start; stop piayn (Ctrl+C) and start it again to use the change");
    expect(/secret/.test(note)).toBe(false);
    expect(envChangeNote(before, new Map(before))).toBeUndefined();
    const many = new Map(Array.from({ length: 14 }, (_, i) => [`K${String(i).padStart(2, "0")}`, "v"] as [string, string]));
    expect(envChangeNote(new Map(), many)).toContain("(K00, K01, K02, K03, K04, K05, K06, K07, K08, K09 and 4 more)");
  });
});
