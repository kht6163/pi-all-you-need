// (Stage 11.5b) A run's pidfile is never seen half-written: the reaper (src/ssh/remote-helper.ts reapDir) removes a
// pidfile it cannot parse, so one it met between the write's open and its bytes (CI: tests/ssh-helper.test.ts read an
// empty one) was a live run's record gone — a helper that died after it left a group no reap could end. The race made
// certain: node:fs's writeFileSync (this file's own process) into the run folder opens, writes half, runs the real
// reaper on the folder, then writes the rest — as a reap from another process would land between two syscalls.
// Run: bun run t tests/ssh-pidfile-race.test.ts
import { randomBytes } from "node:crypto";
import { describe, expect, mock, test } from "bun:test";
import * as realFs from "node:fs";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-pidrace-");
const RUN = join(tmp, ".cache", "piayn", "srv-race", "run", "h0123456789");
const reaps: { killed: number; removed: number }[] = [];
let reapDir: (dir: string, os: any) => { killed: number; removed: number };
let HOST: any;
const realWrite = realFs.writeFileSync;
const wrapped = ((file: any, data: any, o?: any) => {
  if (typeof file !== "string" || !file.startsWith(`${RUN}/`) || typeof data !== "string") return realWrite(file, data, o);
  const fd = realFs.openSync(file, o?.flag ?? "w", o?.mode ?? 0o666);
  try {
    const half = Math.floor(data.length / 2);
    realFs.writeSync(fd, data.slice(0, half));
    reaps.push(reapDir(RUN, HOST));
    realFs.writeSync(fd, data.slice(half));
  } finally { realFs.closeSync(fd); }
}) as typeof realFs.writeFileSync;
mock.module("node:fs", () => ({ ...realFs, writeFileSync: wrapped, default: { ...realFs, writeFileSync: wrapped } }));
({ reapDir } = await import("../src/ssh/remote-helper.ts"));
const { hostAdapter } = await import("../src/ssh/remote-os.ts");
const { checkRunParams, runCommand } = await import("../src/ssh/remote-run.ts");
HOST = hostAdapter();

describe("a run's pidfile and a reap at the same moment", () => {
  test("a reap during the pidfile's write removes nothing; the pidfile is whole while the run lives, gone after", async () => {
    mkdirSync(join(tmp, "p"), { recursive: true });
    const root = realpathSync(join(tmp, "p"));
    const nonce = randomBytes(16).toString("hex");
    const v = checkRunParams({ argv: ["sleep", "30"], cwd: [], root, stdin: false, timeoutMs: 20_000, maxBytes: 4096, keepTail: false, nonce, serverId: "srv-race", host: "h0123456789" });
    if (!v.ok) throw new Error(v.message);
    let end = () => {};
    let exit: any;
    const done = runCommand(v.value, {
      send: () => true, drain: (cb) => cb(), finish: (_t, payload) => { exit = JSON.parse(payload); },
      frames: (_f, onEnd) => { end = onEnd; },
    }, HOST, tmp);
    const file = join(RUN, `${nonce}.json`);
    let rec: any;
    try {
      for (let i = 0; i < 500 && !reaps.length; i++) await Bun.sleep(10);
      rec = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
    } finally {
      end(); // the channel's end: the command killed, the pidfile removed
      await done;
    }
    expect([reaps, rec?.pgid, typeof rec?.start]).toEqual([[{ killed: 0, removed: 0 }], rec?.pid, "string"]);
    expect([exit?.signal, readdirSync(RUN)]).toEqual(["SIGKILL", []]);
  });
});
