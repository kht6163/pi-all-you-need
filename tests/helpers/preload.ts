// Loaded before every test file (Stage 5.8f, bunfig.toml [test] preload). Its afterAll runs after the file's own hooks,
// after each file of a --parallel run and after the last of a serial one, and also when a -t filter left out every
// test of the file (when the file's own hooks do not run): it removes the temp folders made at load that are still
// there (tests/helpers/env.ts tmpHome, removedAtEnd).
// (Stage 7.8g, D410) Then it fails the file when a folder tmpHome made and removed is there again: something of the file
// wrote into it after its removal (what tests/ssh-remote-leak.test.ts checked for tests/ssh-remote.test.ts alone). A
// writer later still (after the file's end) is caught by the run's own TMPDIR, empty at its end (scripts/test-run.ts).
// (Stage 10.7e) With PIAYN_TEST_SETUP_LOG=1 (CI) it says, when a second or more, how long the file's load and hooks took
// before its first test and its teardown after its last; at its end it always names a server start still waiting (a
// setup hook that ran out of time: bun says "(unnamed)" alone). tests/helpers/setup-log.ts.
import { afterAll, afterEach, beforeEach } from "bun:test";
import { recreatedFolders, removeLeftFolders, serversLeft } from "./env.ts";
import { serverFaults, SETUP_LOG, setupLog, startsLeft } from "./setup-log.ts";

const loaded = performance.now();
if (SETUP_LOG) {
  let first = true, lastEnd = 0;
  beforeEach(() => { if (first) { first = false; setupLog("load and hooks before the first test", performance.now() - loaded); } });
  afterEach(() => { lastEnd = performance.now(); });
  afterAll(() => { if (lastEnd) setupLog("teardown after the last test", performance.now() - lastEnd); });
}

afterAll(() => {
  for (const l of startsLeft()) console.error(l);
  // (Stage 11.9g) a test server still serving in a folder left here (tmpHome leaves the folder of a server still running)
  const servers = serversLeft();
  removeLeftFolders();
  if (servers.length) throw new Error(servers.join("\n"));
  const back = recreatedFolders();
  if (back.length) throw new Error(`temp folders written again after the file's teardown removed them (a server or child of this file still running?): ${back.join(", ")}`);
  // (Stage 11.6o) a test server of this file logged a faulted durable task or an unhandled rejection (tests/helpers/server.ts FAULT_LINE)
  if (serverFaults.length) throw new Error(`a test server logged a fault (a durable task's phase threw, or a promise went unhandled; a test that means it: startServer allowFaults):\n${serverFaults.join("\n")}`);
});
