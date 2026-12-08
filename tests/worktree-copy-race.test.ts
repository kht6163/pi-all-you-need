// (Stage 10.3z; security review SR3 S3, fixed in 10.3s) copyIntoSync checks the source it opened on its descriptor
// (since Stage 10.5c, D514: src/fs-ops.ts sameOpened's dev and inode, no /proc): a parent folder swapped for a link
// between the realpath check and the open never copies a file from outside the checkout. The race made certain:
// node:fs's realpathSync is wrapped (this file's own process) so that right after it answers for the source, the
// source's folder becomes a link to a folder outside. On every system (Stage 10.6o: no longer Linux only).
// Run: bun test tests/worktree-copy-race.test.ts
import { describe, expect, mock, test } from "bun:test";
import * as realFs from "node:fs";
import { existsSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpHome } from "./helpers/env.ts";

const tmp = tmpHome("piayn-wtcopy-race-");
const FROM = join(tmp, "from"), INTO = join(tmp, "into"), OUT = join(tmp, "outside");
let swapAt = "";
const realpath = realFs.realpathSync;
// (once, at the source's own path: its folder moved away and a link to OUT put in its place)
const wrapped = Object.assign((p: any, o?: any) => {
  const r = realpath(p, o);
  if (swapAt && p === swapAt) {
    swapAt = "";
    renameSync(join(FROM, "cfg"), join(tmp, "cfg-moved"));
    symlinkSync(OUT, join(FROM, "cfg"));
  }
  return r;
}, { native: realpath.native });
mock.module("node:fs", () => ({ ...realFs, realpathSync: wrapped, default: { ...realFs, realpathSync: wrapped } }));
const { copyIntoSync } = await import("../src/fs-ops.ts");

describe("copyIntoSync: the source on its descriptor (SR3 S3)", () => {
  test("a parent folder swapped for a link after the realpath check: skipped outside, the outside file not copied", () => {
    for (const d of [join(FROM, "cfg"), INTO, OUT]) mkdirSync(d, { recursive: true });
    writeFileSync(join(FROM, "cfg", "a.env"), "inside\n");
    writeFileSync(join(OUT, "a.env"), "OUTSIDE SECRET\n");
    swapAt = join(realpath(FROM), "cfg", "a.env");
    const r = copyIntoSync({ from: FROM, into: INTO, files: ["cfg/a.env"] });
    expect([swapAt, r.copied, r.skipped, existsSync(join(INTO, "cfg", "a.env"))]).toEqual(["", [], [{ path: "cfg/a.env", why: "outside" }], false]);
  });
});
