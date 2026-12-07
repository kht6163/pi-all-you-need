// launchd for tests (Stage 10.5i, D516): the fake launchctl (tests/fixtures/fake-launchctl) behind a wrapper that
// carries its state folder — with tests/helpers/server.ts's NO_LAUNCHCTL, the only place a test gives PIAYN_LAUNCHCTL a
// value (tests/service-launchd.test.ts checks). A test never runs a real launchctl: on Linux there is none, and every
// test server and CLI run of the helpers has a /nonexistent one.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";

export const FAKE_LAUNCHCTL = join(ROOT, "tests", "fixtures", "fake-launchctl");

export type FakeLaunchd = {
  /** The state folder (see the fixture's header). */
  dir: string;
  /** The uid whose GUI domain it has. */
  uid: number;
  /** What piayn is given: the wrapper. */
  env: { PIAYN_LAUNCHCTL: string };
  /** launchctl's calls so far, "verb args...", in order. */
  verbs(): string[];
  /** The PATH each call had, in order. */
  paths(): string[];
  /** A state file's text (set), or removed (undefined). */
  set(name: string, text: string | undefined): void;
  /** A job as the fake keeps it. */
  job(label: string): { path: string | undefined; state: string | undefined; pid: number | undefined; runs: number; disabled: boolean };
  /** Ends the pretend servers still running; an afterAll calls it. */
  end(): void;
};

const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return undefined; } };
const shellWord = (v: string) => `'${v.replaceAll("'", `'\\''`)}'`;

/** A fake launchd in `dir` with the GUI domain of `uid` (a screen login; set("gui", undefined): none). */
export function fakeLaunchd(dir: string, uid = 501): FakeLaunchd {
  mkdirSync(join(dir, "bin"), { recursive: true });
  writeFileSync(join(dir, "gui"), String(uid));
  writeFileSync(join(dir, "bun"), process.execPath);
  writeFileSync(join(dir, "bin", "launchctl"), `#!/bin/sh\nFAKE_LAUNCHD=${shellWord(dir)} exec ${shellWord(FAKE_LAUNCHCTL)} "$@"\n`, { mode: 0o755 });
  const calls = () => (read(join(dir, "calls")) ?? "").split("\x1f\n").filter(Boolean).map((rec) => {
    const [args, path] = rec.split("\x1d");
    return { argv: args!.split("\x1e").slice(1), path: path! };
  });
  return {
    dir, uid,
    env: { PIAYN_LAUNCHCTL: join(dir, "bin", "launchctl") },
    verbs: () => calls().map((c) => c.argv.join(" ")),
    paths: () => calls().map((c) => c.path),
    set(name, text) {
      const f = join(dir, name);
      if (text === undefined) { rmSync(f, { force: true }); return; }
      mkdirSync(join(f, ".."), { recursive: true });
      writeFileSync(f, text);
    },
    job(label) {
      const b = join(dir, "jobs", label);
      const pid = Number(read(`${b}.pid`));
      return { path: read(`${b}.path`)?.trim(), state: read(`${b}.state`)?.trim(), pid: pid > 0 ? pid : undefined, runs: Number(read(`${b}.runs`) ?? 0), disabled: existsSync(join(dir, "disabled", label)) };
    },
    end() {
      let names: string[] = [];
      try { names = readdirSync(join(dir, "jobs")).filter((n) => n.endsWith(".pid")); } catch {}
      for (const n of names) {
        const pid = Number(read(join(dir, "jobs", n)));
        // (its session, only while that pid is still the fake's pretend server: not a pid that came round again)
        const args = Number.isSafeInteger(pid) && pid > 1 ? Bun.spawnSync(["ps", "-o", "args=", "-p", String(pid)]).stdout.toString() : "";
        if (args.includes("hold-lock.ts")) try { process.kill(-pid, "SIGKILL"); } catch {}
        rmSync(join(dir, "jobs", n), { force: true });
      }
    },
  };
}
