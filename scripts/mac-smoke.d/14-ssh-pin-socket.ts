// 14 (stage-2-3.md §7, D519): SSH with short homes under /tmp (the work folder's home is too long for a ControlPath on
// macOS). The ControlPath is <home>/data/run/ssh/<11>.sock = home + 30 bytes, at most 90 (Linux) / 86 (macOS):
//  - a home at the limit connects (tests/fixtures/fake-ssh as the ssh: no network), one byte longer is socket_path_long;
//  - the server SIGKILLed with the host connected: within 2 s its master (the fake's) is gone (pidfile + lifeline);
//  - macOS: /usr/bin/ssh passes the client check (pin, version) — a host on a closed 127.0.0.1 port fails to connect,
//    never with client_missing / client_too_old.
// A private sshd (a remote project over real ssh) is not run here: tests/helpers/sshd.ts needs the test runner.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BUN, DARWIN, FIX, W, below, freePort, get, goneWithin, must, post, procs, run, serve, shortHome, stop, stopAll, switchOn, until, PIAYN, type Server, type Step } from "./_lib.ts";

/**
 * A fake ssh: its wrapper (FAKE_SSH_DIR set, this bun runs the fixture; the remote PATH has this bun's folder first —
 * the fake's default /usr/local/bin:/usr/bin:/bin has no bun on a Mac: runtime_missing), its config with one host "smkbox".
 */
function fake(): { bin: string; config: string; dir: string } {
  const dir = join(W, "fake-ssh");
  for (const d of ["bin", "client", "remote"]) mkdirSync(join(dir, d), { recursive: true, mode: 0o700 });
  const config = join(dir, "config");
  writeFileSync(config, "# piayn test ssh config (tests/helpers/ssh.ts)\nHost smkbox\n  HostName 192.0.2.77\n", { mode: 0o600 });
  const bin = join(dir, "bin", "ssh");
  writeFileSync(bin, `#!/bin/sh\n# piayn fake ssh wrapper (tests/helpers/ssh.ts)\nFAKE_SSH_DIR='${dir}'; export FAKE_SSH_DIR\nFAKE_SSH_PATH='${dirname(BUN)}:/usr/bin:/bin'; export FAKE_SSH_PATH\nexec '${BUN}' '${join(FIX, "fake-ssh")}' "$@"\n`, { mode: 0o700 });
  return { bin, config, dir };
}

/** A server on `home` with `ssh` as its ssh, the switch on, host `dest` added: the host's view once it is not connecting. */
async function host(home: string, ssh: string, config: string, dest: string, more: Record<string, unknown> = {}): Promise<{ s: Server; h: any }> {
  mkdirSync(home, { recursive: true });
  must(run([BUN, PIAYN, "init", "--home", home]).code === 0, `init ${home}`);
  const s = await serve({ home, env: { PIAYN_SSH: ssh, PIAYN_SSH_CONFIG: config, PIAYN_SSH_SELF: "allow" } });
  await switchOn("ssh");
  const res = await post("/api/ssh/resolve", { dest, ...more });
  must(res.status === 200 && res.j.hash, `resolve ${dest}: ${res.status} ${res.t.slice(0, 200)}`);
  const add = await post("/api/ssh/hosts", { dest, expect: res.j.hash, ...more });
  must(add.status === 201, `add ${dest}: ${add.status} ${add.t.slice(0, 200)}`);
  const id = add.j.id;
  const h = await until(`host ${dest} connected or failed`, async () => {
    const v = (await get("/api/ssh")).j.hosts?.find((x: any) => x.id === id);
    return v && v.state !== "connecting" && v.state !== "idle" ? v : undefined;
  }, 40_000, 100);
  return { s, h };
}

export default {
  n: 14, name: "ssh-pin-socket", limitMs: 180_000,
  async run() {
    const max = DARWIN ? 86 : 90;
    const f = fake();
    const homes: string[] = [];
    const notes: string[] = [];
    try {
      // one byte over: socket_path_long
      const long = shortHome(max - 30 + 1, "long");
      homes.push(long);
      const a = await host(long, f.bin, f.config, "smkbox");
      must(JSON.stringify(a.h).includes("socket_path_long"), `a ${max + 1}-byte ControlPath: ${JSON.stringify(a.h).slice(0, 300)}`);
      await stop(a.s);
      // at the limit: connects; the server SIGKILLed: its master goes within 2 s
      const ok = shortHome(max - 30, "ok");
      homes.push(ok);
      const b = await host(ok, f.bin, f.config, "smkbox");
      must(b.h.state === "ready", `a ${max}-byte ControlPath: ${JSON.stringify(b.h).slice(0, 300)}`);
      const masters = procs().filter((p) => p.args.includes("fake-ssh") && p.args.includes(ok) && p.pid !== b.s.pid);
      must(masters.length > 0, "no ssh master process to watch");
      const kids = below(b.s.pid).map((p) => p.pid);
      await stop(b.s, "SIGKILL");
      const left = await goneWithin([...new Set([...masters.map((p) => p.pid), ...kids])], 2000);
      must(left.length === 0, `left 2 s after the server's SIGKILL: ${left.join(", ")}`);
      notes.push(`limit ${max}: ok, +1 socket_path_long, master ${masters.length} gone`);
      // macOS: the system ssh passes the client check
      if (DARWIN) {
        const home = shortHome(max - 30, "sys");
        homes.push(home);
        const cfg = join(W, "ssh-sys-config");
        writeFileSync(cfg, "# piayn test ssh config (tests/helpers/ssh.ts)\n", { mode: 0o600 });
        const c = await host(home, "/usr/bin/ssh", cfg, "127.0.0.1", { port: freePort() });
        const v = JSON.stringify(c.h);
        must(!/client_missing|client_too_old/.test(v), `/usr/bin/ssh refused: ${v.slice(0, 300)}`);
        notes.push(`/usr/bin/ssh: ${String(c.h.reason ?? c.h.state)}`);
        await stop(c.s);
      }
      notes.push("private sshd: not run");
      return notes.join("; ");
    } finally {
      await stopAll(); // (a failed check left its server on the home removed next: its own writes then failed in its log)
      for (const h of homes) rmSync(h, { recursive: true, force: true });
    }
  },
} satisfies Step;
