// Loaded before every test file (Stage 5.8f, bunfig.toml [test] preload). Its afterAll runs after the file's own hooks,
// after each file of a --parallel run and after the last of a serial one, and also when a -t filter left out every
// test of the file (when the file's own hooks do not run): it removes the temp folders made at load that are still
// there (tests/helpers/env.ts tmpHome, removedAtEnd).
// (Stage 7.8g, D410) Then it fails the file when a folder tmpHome made and removed is there again: something of the file
// wrote into it after its removal (what tests/ssh-remote-leak.test.ts checked for tests/ssh-remote.test.ts alone). A
// writer later still (after the file's end) is caught by the run's own TMPDIR, empty at its end (scripts/test-run.ts).
import { afterAll } from "bun:test";
import { recreatedFolders, removeLeftFolders } from "./env.ts";

afterAll(() => {
  removeLeftFolders();
  const back = recreatedFolders();
  if (back.length) throw new Error(`temp folders written again after the file's teardown removed them (a server or child of this file still running?): ${back.join(", ")}`);
});
