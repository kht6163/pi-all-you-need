// The sandboxes a dead server of this home left are killed at the next start, and only those (Stage 5.8h, D314,
// src/sandbox-orphans.ts): a bwrap with PPID 1, of this user, whose program is bwrap and whose argv binds a file of this
// home's data/run at /run/piayn/... A server that dies while a sandbox's pid 1 sets up leaves it (no launch prefix could
// cover it), running its command (with the proxy, fwd.py for good) until something kills
// it. The rows of the predicate (another user, another home, a live parent, not bwrap, the run folder's path anywhere
// but as a bind source at /run/piayn, "..") are checked on made-up rows. (Stage 6.4a, D351: the server starts no
// sandbox any more; the reaper stays one release for what an older version left, and the real-process checks went with
// the sandboxes that made those orphans.) Run:
//   bun test tests/sandbox-orphans.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bwrapBinds, bwrapPath, dropSandboxFiles, isOrphanSandbox, reapOrphanSandboxes, type ProcRow } from "../src/sandbox-orphans.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();

describe("which process is an orphaned sandbox of this home", () => {
  const RUN = "/home/u/.piayn/data/run", BW = "/usr/bin/bwrap", o = { runDir: RUN, uid: 1000, bwrap: BW };
  const ENTRY = ["--ro-bind", `${RUN}/entry.sh`, "/run/piayn/entry.sh"];
  const HEAD = ["--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--ro-bind-try", "/etc/hosts", "/etc/hosts", "--proc", "/proc", "--dev", "/dev",
    "--tmpfs", "/tmp", "--tmpfs", "/run", "--bind", "/p", "/p", "--bind", "/home/u/.piayn/homes/p1", "/run/piayn/home"];
  const TAIL = ["--chdir", "/p", "--unshare-all", "--die-with-parent", "--new-session", "--hostname", "piayn-sandbox", "--clearenv", "--setenv", "HOME", "/run/piayn/home"];
  const CMD = ["/bin/bash", "/run/piayn/entry.sh", "-c", 'exec "$@"', "piayn-run", "sleep", "9"];
  const row = (opts: string[], over: Partial<ProcRow> = {}): ProcRow => ({ pid: 9, ppid: 1, start: "7", uids: [1000, 1000, 1000, 1000], exe: BW, argv: [BW, ...opts, ...CMD], ...over });

  test("a command sandbox or a file helper of this home, orphaned: yes; anything else: no", () => {
    const yes: Record<string, ProcRow> = {
      "a command sandbox": row([...HEAD, ...ENTRY, ...TAIL]),
      "a file helper": row([...HEAD, "--ro-bind", `${RUN}/fs-helper.js`, "/run/piayn/fs-helper.js", ...TAIL]),
      "bwrap upgraded since (its file replaced)": row([...HEAD, ...ENTRY, ...TAIL], { exe: `${BW} (deleted)` }),
    };
    const no: Record<string, ProcRow> = {
      "its parent alive": row([...HEAD, ...ENTRY, ...TAIL], { ppid: 4242 }),
      ...Object.fromEntries([0, 1, 2, 3].map((i) => [`another user (uid ${i})`, row([...HEAD, ...ENTRY, ...TAIL], { uids: [1000, 1000, 1000, 1000].map((u, j) => (j === i ? 1001 : u)) })])),
      "another program called bwrap": row([...HEAD, ...ENTRY, ...TAIL], { exe: "/usr/bin/sleep" }),
      "another home": row([...HEAD, "--ro-bind", "/home/u/.piayn2/data/run/entry.sh", "/run/piayn/entry.sh", ...TAIL]),
      "another home's run2": row([...HEAD, "--ro-bind", `${RUN}2/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "this home's path under another": row([...HEAD, "--ro-bind", `/x${RUN}/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "the run folder itself": row([...HEAD, "--ro-bind", RUN, "/run/piayn/x", ...TAIL]),
      "a file further down": row([...HEAD, "--ro-bind", `${RUN}/x/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "a home inside this one's run folder": row([...HEAD, "--ro-bind", `${RUN}/h2/data/run/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "a relative path": row([...HEAD, "--ro-bind", "data/run/entry.sh", "/run/piayn/entry.sh", ...TAIL]),
      "out of it with ..": row([...HEAD, "--ro-bind", `${RUN}/../../../../etc/passwd`, "/run/piayn/entry.sh", ...TAIL]),
      "a doubled slash": row([...HEAD, "--ro-bind", `${RUN}//entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "a project there (its own path)": row([...HEAD, "--bind", `${RUN}/x`, `${RUN}/x`, ...TAIL]),
      "in a variable": row([...HEAD, "--setenv", "X", `${RUN}/entry.sh`, ...TAIL]),
      "a variable named like the option": row([...HEAD, "--setenv", "--ro-bind", `${RUN}/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "the working folder": row([...HEAD, "--chdir", `${RUN}/entry.sh`, "--symlink", `${RUN}/entry.sh`, "/run/piayn/entry.sh", ...TAIL]),
      "after an option the server never gives": row(["--unshare-user", ...HEAD, ...ENTRY, ...TAIL]),
      "in the command's arguments": { ...row([...HEAD, ...TAIL]), argv: [BW, ...HEAD, ...TAIL, ...CMD, ...ENTRY] },
      "an option cut short": { ...row([]), argv: [BW, ...HEAD, "--ro-bind", `${RUN}/entry.sh`] },
    };
    const got = (rows: Record<string, ProcRow>) => Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, isOrphanSandbox(r, o)]));
    expect(got(yes)).toEqual(Object.fromEntries(Object.keys(yes).map((k) => [k, true])));
    expect(got(no)).toEqual(Object.fromEntries(Object.keys(no).map((k) => [k, false])));
    // the run folder given with a trailing slash means the same
    expect(isOrphanSandbox(yes["a command sandbox"]!, { ...o, runDir: `${RUN}/` })).toBe(true);
  });

  test("a word an object has (constructor, __proto__, toString) is no option: the reading stops there (Stage 5.8j)", () => {
    for (const w of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      expect([w, bwrapBinds([BW, w, ...ENTRY, ...CMD])]).toEqual([w, { binds: [], end: 1 }]);
      expect([w, bwrapBinds([BW, ...ENTRY, w, ...ENTRY])]).toEqual([w, { binds: [[`${RUN}/entry.sh`, "/run/piayn/entry.sh"]], end: 4 }]);
      expect([w, isOrphanSandbox(row([w, ...ENTRY, ...TAIL]), o)]).toEqual([w, false]);
    }
  });
  // (Stage 6.4e) src/sandbox.ts and its bwrapPath are gone: the reaper resolves the program itself, and without one
  // looks for nothing (a host with no bwrap starts as it does)
  test("bwrapPath: PIAYN_BWRAP's real path, else none when it names nothing; then the start reaps nothing", () => {
    const was = process.env.PIAYN_BWRAP;
    try {
      process.env.PIAYN_BWRAP = "/usr/bin/../bin/true";
      expect(bwrapPath()).toBe(realpathSync("/usr/bin/true"));
      process.env.PIAYN_BWRAP = "/nonexistent/piayn-no-bwrap";
      expect([bwrapPath(), reapOrphanSandboxes("/nonexistent/piayn-run")]).toEqual([undefined, 0]);
    } finally { if (was === undefined) delete process.env.PIAYN_BWRAP; else process.env.PIAYN_BWRAP = was; }
  });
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
