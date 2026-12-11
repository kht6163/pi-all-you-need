// Host-mode projects (Stage 4.7c, D220, src/host-mode.ts until Stage 6.6o, now src/host-shell.ts): a project whose sandbox the owner turned off ran its tools
// on this computer; since Stage 6.4a (D351) every local project does (tests/host-runner.test.ts: the runner itself),
// and since Stage 6.5a (D353) the switch "host-projects", its decision and guards, POST /api/projects/:id/sandbox and
// the rows' `sandbox` are gone; since Stage 7.0d (D377) projects.json's sandboxOff is not read or written back either
// (a file that has it loads; the next write drops it). In-process: the commands' environment, the stored setting.
// (Stage 11.7q) Over HTTP the same are asserted where each lives: no switch, no route, no row field and the bash and
// file tools on this computer (a path outside the project too) in tests/host-launch.test.ts "a project on the host";
// the preamble in tests/prompt-sections.test.ts and tests/old-home-sandbox.test.ts; what the server's account cannot
// read in tests/view.test.ts and tests/files-tree.test.ts.
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { archifyRunEnv } from "../src/archify.ts";
import { HELPER_ENV } from "../src/fs-pool.ts";
import { HOST_PATH, hostToolEnv } from "../src/host-shell.ts";
import { utf8Locale } from "../src/platform/index.ts";
import { ProjectStore } from "../src/projects.ts";

cleanEnv();

describe("the environment", () => {
  test("hostToolEnv: the PATH, HOME, the session's D-Bus / runtime / ssh agent variables; nothing else of the server's", () => {
    const env = hostToolEnv("/home/u", { PATH: "/evil", TZ: "UTC", XDG_RUNTIME_DIR: "/run/user/1", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus", SSH_AUTH_SOCK: "bad\nvalue", PIAYN_KEY: "k", OPENAI_API_KEY: "s" });
    expect(env).toMatchObject({ PATH: HOST_PATH, HOME: "/home/u", LANG: utf8Locale(), TERM: "dumb", TZ: "UTC", XDG_RUNTIME_DIR: "/run/user/1", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1/bus" });
    expect(Object.keys(env).filter((k) => !["PATH", "HOME", "LANG", "TERM", "TZ", "USER", "LOGNAME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"].includes(k))).toEqual([]);
  });
  test("(Stage 11.6e, D579) no TZ of the server's: none (the system's zone, not Korea's); the UTF-8 locale this OS has", () => {
    const env = hostToolEnv("/home/u", {});
    expect(["TZ" in env, "TZ" in archifyRunEnv("/h", "/t", "/c") === !!process.env.TZ, env.LANG, archifyRunEnv("/h", "/t", "/c").LANG, HELPER_ENV.LANG]).toEqual([false, true, utf8Locale(), utf8Locale(), utf8Locale()]);
    expect([utf8Locale("darwin"), utf8Locale("linux")]).toEqual(["en_US.UTF-8", "C.UTF-8"]); // (macOS has no C.UTF-8)
    // perl takes it (a locale it lacks: "Setting locale failed" on every run); macOS on the CI
    const perl = Bun.which("perl", { PATH: env.PATH });
    if (!perl) return;
    const r = Bun.spawnSync([perl, "-MPOSIX", "-e", "print setlocale(LC_CTYPE)"], { env, stdout: "pipe", stderr: "pipe" });
    expect([r.stdout.toString(), r.stderr.toString()]).toEqual([env.LANG, ""]);
  });
});

describe("the old stored setting (projects.json sandboxOff, Stage 7.0d, D377)", () => {
  const root = tmpHome("hostmode-store");
  test("a file with it loads every project as before; it is not read, and the next write drops it, local and remote", () => {
    const ws = (n: string) => { const d = join(root, n); mkdirSync(d, { recursive: true }); return realpathSync(d); };
    const file = join(root, "data", "projects.json"), remoteFile = join(root, "data", "ssh", "projects.json");
    mkdirSync(join(root, "data", "ssh"), { recursive: true });
    const row = (id: string, path: string, sandboxOff?: unknown) => ({ id, path, name: "", color: null, createdAt: 1, lastUsed: 1, ...(sandboxOff === undefined ? {} : { sandboxOff }) });
    writeFileSync(file, JSON.stringify({ v: 1, projects: [row("paaaaaaaaaa", ws("a"), 5), row("pbbbbbbbbbb", ws("b"), "5"), row("pcccccccccc", ws("c"), -1), row("pdddddddddd", ws("d"), 1.5), row("peeeeeeeeee", ws("e"), true)] }));
    writeFileSync(remoteFile, JSON.stringify({ v: 1, projects: [{ id: "prrrrrrrrrr", host: "habcdefghij", path: "/home/u/p", name: "", color: null, createdAt: 1, lastUsed: 1, sandboxOff: 9 }] }));
    const s = new ProjectStore({ file, remoteFile });
    s.load();
    expect(s.listAll().map((p) => [p.id, "sandboxOff" in p])).toEqual(["paaaaaaaaaa", "pbbbbbbbbbb", "pcccccccccc", "pdddddddddd", "peeeeeeeeee", "prrrrrrrrrr"].map((id) => [id, false]));
    s.rename("pbbbbbbbbbb", "b2");
    s.rename("prrrrrrrrrr", "r2");
    const stored = JSON.parse(readFileSync(file, "utf8")).projects;
    expect([stored.map((p: any) => "sandboxOff" in p), stored[1].name]).toEqual([[false, false, false, false, false], "b2"]);
    expect(JSON.parse(readFileSync(remoteFile, "utf8")).projects.map((p: any) => ["sandboxOff" in p, p.name])).toEqual([[false, "r2"]]);
    expect("setSandboxOff" in s).toBe(false);
  });
});
