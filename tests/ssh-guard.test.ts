// The SSH unsafe-project guard (Stage 3.9c, D162; the wiki's SSH remote projects design §5.6, Q9, T3): a LOCAL project
// that holds ~/.ssh (here a fake account's), an identity file's folder, an Include file's folder, a program the config
// runs, $PIAYN_HOME, the piayn app folder, the ssh binary's folder, the agent socket's folder, or lies inside piayn's
// SSH folders, is refused with unsafe_project {project, what} (every match counts: the first is named); a config the
// scan cannot check is config_error (a holding project wins); the channel's check looks at $PIAYN_HOME only; a REMOTE
// project at "/" changes nothing (ProjectStore.list() is local only).
// Run:
//   bun test tests/ssh-guard.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ProjectStore } from "../src/projects.ts";
import { createSshGuard } from "../src/ssh/guard.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-guard-");
const ext = join(tmp, "ext");
const keys = join(tmp, "keys");
const progs = join(tmp, "progs");
for (const d of [ext, keys, progs]) mkdirSync(d, { recursive: true });
writeFileSync(join(progs, "hop"), "#!/bin/sh\n", { mode: 0o755 });
writeFileSync(join(ext, "more.conf"), "UserKnownHostsFile ~/.kh/known\n");

/** A server home, an app folder, a fake account whose config names files outside ~/.ssh. */
function world(config = [`Include ${join(ext, "more.conf")}`, `IdentityFile ${join(keys, "id")}`, `ProxyCommand ${join(progs, "hop")} %h`, ""].join("\n")) {
  const root = join(tmp, `w-${Math.random().toString(36).slice(2)}`);
  const home = join(root, "piayn-home"), app = join(root, "app"), acct = join(root, "acct"), bin = join(root, "usr-bin");
  for (const d of [home, app, join(acct, ".ssh"), bin, join(home, SSH_PATHS.run)]) mkdirSync(d, { recursive: true });
  writeFileSync(join(acct, ".ssh", "config"), config);
  const projects: { path: string; name: string }[] = [];
  const guard = createSshGuard({
    home, appDir: app, projects: () => projects, env: { SSH_AUTH_SOCK: join(root, "agent", "s.sock") }, userHome: acct, user: "alice",
    binaries: () => [join(bin, "ssh")], uid: undefined,
  });
  return { root, home, app, acct, bin, projects, guard };
}

describe("createSshGuard", () => {
  test("no project in the way: ok; the folders hold the config's, ~/.ssh, the app, $PIAYN_HOME, the ssh binary's and the agent socket's", () => {
    const w = world();
    expect(w.guard.check()).toEqual({ ok: true });
    const list = w.guard.folders().list.map((f) => f.path);
    for (const p of [join(w.acct, ".ssh"), ext, keys, progs, join(w.acct, ".kh"), w.app, w.home, w.bin, join(w.root, "agent")]) expect([p, list.includes(p)]).toEqual([p, true]);
  });

  test("a local project holding one of them latches unsafe_project {project, what}: by its name, else its folder's last part", () => {
    for (const [path, what] of [
      [(w: ReturnType<typeof world>) => w.acct, "~/.ssh"],
      [() => keys, "a file the ssh config names"],
      [() => ext, "the ssh config's folder"],
      [() => progs, "a program the ssh config runs"],
      [(w: ReturnType<typeof world>) => w.home, "PIAYN_HOME"],
      [(w: ReturnType<typeof world>) => w.app, "the piayn app folder"],
      [(w: ReturnType<typeof world>) => w.bin, "the ssh client's folder"],
      [(w: ReturnType<typeof world>) => join(w.root, "agent"), "the ssh agent socket's folder"],
      [(w: ReturnType<typeof world>) => join(w.home, SSH_PATHS.run, "inside"), "piayn's SSH run folder"],
      [(w: ReturnType<typeof world>) => join(w.home, "data", "ssh", "x"), "piayn's SSH folder"],
    ] as const) {
      const w = world();
      const p = path(w);
      mkdirSync(p, { recursive: true });
      w.projects.push({ path: p, name: what === "~/.ssh" ? "Home" : "" });
      const a = w.guard.check();
      expect([what, a]).toEqual([what, { ok: false, reason: "unsafe_project", params: { project: what === "~/.ssh" ? "Home" : p.split("/").at(-1)!, what } }]);
      expect(w.guard.homeCheck().ok).toBe(!(what === "PIAYN_HOME" || what.startsWith("piayn's SSH")));
    }
  });

  test("every match counts (the first is named); a project elsewhere is fine; the list is read at each check", () => {
    const w = world();
    w.projects.push({ path: join(w.root, "elsewhere"), name: "elsewhere" });
    expect(w.guard.check().ok).toBe(true);
    w.projects.push({ path: w.root, name: "everything" });
    expect(w.guard.check()).toMatchObject({ ok: false, params: { project: "everything", what: "PIAYN_HOME" } });
    w.projects.pop();
    expect(w.guard.check().ok).toBe(true);
  });

  test("a config the scan cannot check is config_error; a project holding a folder still wins (the owner can fix that without the config)", () => {
    const w = world(`ProxyCommand no-such-proxy-${TAG} %h\n`);
    const a = w.guard.check();
    expect([a.ok, (a as any).reason, String((a as any).detail).includes("is not on /usr/bin:/bin")]).toEqual([false, "config_error", true]);
    w.projects.push({ path: w.app, name: "app" });
    expect(w.guard.check()).toMatchObject({ reason: "unsafe_project", params: { project: "app" } });
  });

  test("a REMOTE project at / changes nothing: the guard reads ProjectStore.list(), the local projects", () => {
    const w = world();
    const dir = join(w.root, "store");
    mkdirSync(join(dir, "ssh"), { recursive: true });
    const ws = join(w.root, "ws");
    mkdirSync(ws);
    writeFileSync(join(dir, "projects.json"), JSON.stringify({ v: 1, projects: [{ id: "plocalaaaaa", path: ws, name: "", color: null, createdAt: 1, lastUsed: 1 }] }));
    writeFileSync(join(dir, "ssh", "projects.json"), JSON.stringify({ v: 1, projects: [{ id: "premoteaaaa", host: "habcdefghij", path: "/", name: "", color: null, createdAt: 2, lastUsed: 2 }] }));
    const store = new ProjectStore({ file: join(dir, "projects.json"), remoteFile: join(dir, "ssh", "projects.json") });
    store.load();
    expect(store.listAll().map((p) => p.path)).toEqual([ws, "/"]);
    const g = createSshGuard({ home: w.home, appDir: w.app, projects: () => store.list(), env: {}, userHome: w.acct, user: "alice", binaries: () => [] });
    expect(g.check()).toEqual({ ok: true });
    // the same row as a local project would refuse everything
    const all = createSshGuard({ home: w.home, appDir: w.app, projects: () => store.listAll(), env: {}, userHome: w.acct, user: "alice", binaries: () => [] });
    expect(all.check()).toMatchObject({ ok: false, reason: "unsafe_project", params: { project: "/" } });
  });
});
