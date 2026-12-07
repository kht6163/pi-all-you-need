// systemd for tests (Stage 6.7a, D362): the fake systemctl and journalctl (tests/fixtures/fake-systemctl) behind
// wrappers that carry its state folder, the only place a test gives PIAYN_SYSTEMCTL / PIAYN_JOURNALCTL a value
// (tests/service-ctl.test.ts checks), and a PATH trap: a folder whose systemctl, journalctl, loginctl and systemd-run
// only record that they were called (piayn never looks them up on PATH). A test never reaches the user's systemd
// manager: every test server and CLI run of the helpers has /nonexistent programs (tests/helpers/server.ts
// NO_SYSTEMCTL), and a test's environment has no XDG_RUNTIME_DIR or DBUS_SESSION_BUS_ADDRESS (cleanEnv, NO_SESSION), so
// even the real systemctl could not connect (tests/service-ctl.test.ts proves it).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";

export const FAKE_SYSTEMCTL = join(ROOT, "tests", "fixtures", "fake-systemctl");
const SYSTEMCTL = "systemctl", JOURNALCTL = "journalctl";

export type FakeCall = { prog: string; argv: string[]; path: string; runtime: string; bus: string };

export type FakeSystemd = {
  /** The state folder (see the fixture's header). */
  dir: string;
  /** What a CLI run gives piayn: the wrappers. */
  env: { PIAYN_SYSTEMCTL: string; PIAYN_JOURNALCTL: string };
  /** A folder for the front of PATH whose systemctl, journalctl, loginctl and systemd-run record into trapped(). */
  trap: string;
  /** Every call so far, in order. */
  calls(): FakeCall[];
  /** systemctl's calls as "verb args..." without the --user that each has (checked). */
  verbs(): string[];
  /** The PATH-trap's calls ("<program> <args>"). */
  trapped(): string[];
  /** A state file's text (set), or removed (undefined). */
  set(name: string, text: string | undefined): void;
  /** A unit's state as the fake keeps it: loaded (its file), active, enabled, starts. */
  unit(u: string): { fragment: string | undefined; active: string; enabled: boolean; starts: number };
  /** Ends the pretend servers still running (server-lock: a flock and its `sleep 30` in a session); an afterAll calls it. */
  end(): void;
};

const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return undefined; } };
const shellWord = (v: string) => `'${v.replaceAll("'", `'\\''`)}'`;

/** A fake user manager in `dir` whose daemon-reload reads `unitDir`. */
export function fakeSystemd(dir: string, unitDir: string): FakeSystemd {
  mkdirSync(join(dir, "bin"), { recursive: true });
  mkdirSync(join(dir, "trap"), { recursive: true });
  writeFileSync(join(dir, "unitdir"), `${unitDir}\n`);
  writeFileSync(join(dir, "bun"), process.execPath); // (Stage 10.5a) the pretend server's (server-lock)
  for (const p of [SYSTEMCTL, JOURNALCTL]) writeFileSync(join(dir, "bin", p), `#!/bin/sh\nFAKE_SYSTEMD=${shellWord(dir)} exec ${shellWord(FAKE_SYSTEMCTL)} ${p} "$@"\n`, { mode: 0o755 });
  const trapLog = join(dir, "trapped");
  for (const p of [SYSTEMCTL, JOURNALCTL, "loginctl", "systemd-run"]) writeFileSync(join(dir, "trap", p), `#!/bin/sh\nprintf '%s\\n' "${p} $*" >> ${shellWord(trapLog)}\nexit 1\n`, { mode: 0o755 });
  const calls = (): FakeCall[] => (read(join(dir, "calls")) ?? "").split("\x1f\n").filter(Boolean).map((rec) => {
    const [args, path, runtime, bus] = rec.split("\x1d");
    const [prog, ...argv] = args!.split("\x1e");
    return { prog: prog!, argv, path: path!, runtime: runtime!, bus: bus! };
  });
  return {
    dir,
    env: { PIAYN_SYSTEMCTL: join(dir, "bin", SYSTEMCTL), PIAYN_JOURNALCTL: join(dir, "bin", JOURNALCTL) },
    trap: join(dir, "trap"),
    calls,
    verbs: () => calls().map((c) => {
      if (c.argv[0] !== "--user") throw new Error(`a call without --user: ${c.prog} ${c.argv.join(" ")}`);
      return c.prog === SYSTEMCTL ? c.argv.slice(1).join(" ") : `${c.prog} ${c.argv.slice(1).join(" ")}`;
    }),
    trapped: () => (read(trapLog) ?? "").split("\n").filter(Boolean),
    set(name, text) {
      const f = join(dir, name);
      if (text === undefined) { rmSync(f, { force: true }); return; }
      mkdirSync(join(f, ".."), { recursive: true });
      writeFileSync(f, text);
    },
    unit(u) {
      const b = join(dir, "units", u);
      return { fragment: read(`${b}.fragment`)?.trim(), active: read(`${b}.active`)?.trim() ?? "inactive", enabled: existsSync(`${b}.enabled`), starts: Number(read(`${b}.starts`) ?? 0) };
    },
    end() {
      let names: string[] = [];
      try { names = readdirSync(join(dir, "units")).filter((n) => n.endsWith(".mainpid")); } catch {}
      for (const n of names) {
        const pid = Number(read(join(dir, "units", n)));
        // (its session, only while that pid is still the fake's flock: not a pid that came round again)
        const cmd = read(`/proc/${pid}/cmdline`) ?? "";
        if (Number.isSafeInteger(pid) && pid > 1 && cmd.startsWith("flock\0")) try { process.kill(-pid, "SIGKILL"); } catch {}
        rmSync(join(dir, "units", n), { force: true });
      }
    },
  };
}
