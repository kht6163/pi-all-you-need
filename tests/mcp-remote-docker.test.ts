// A docker MCP server of an SSH host, the pure parts (Stage 7.7e, D407; src/mcp/remote-env.ts, src/mcp/remote-docker.ts,
// src/mcp/remote-tidy.ts): where its docker CLI is looked for on each OS, its environment (docker's three from the
// host's login environment, never a server entry's), its argv (as this computer's docker kind: no -t, -i --rm
// --pull=never, the container's name and this home's label, the pinned reference), what its approval pins (the docker
// CLI) and how the image pin outlives an approval, a Windows host's docker.exe, the SSH side's docker errors, and what
// the tidy of a host sweeps (the pins it uses, when).
// Run: bun test tests/mcp-remote-docker.test.ts
import { randomBytes } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { configWarnings, McpRefused } from "../src/mcp/config.ts";
import { mcpPaths, readInstall } from "../src/mcp/host.ts";
import { specHash } from "../src/mcp/install.ts";
import { carryRemoteImage, pinnedOf, remoteDockerResolved, remoteLaunch, remoteMcpEnv, remotePinPaths, remoteRuntimeNames, runtimeOf, sshRefusal, windowsResolved, writeRemotePin, type RemotePinned } from "../src/mcp/remote-env.ts";
import { containerTail } from "../src/docker-names.ts";
import { remoteDockerEnv, remoteImageOf } from "../src/mcp/remote-docker.ts";
import { createRemoteTidy } from "../src/mcp/remote-tidy.ts";
import { runtimesOnHost } from "../src/mcp/remote-runtimes.ts";
import type { LaunchSpec, McpServer } from "../src/mcp/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-mcp-remote-docker-");
const HOST = "hhost000001", TAG = "0123456789abcdef", NONCE = randomBytes(16).toString("hex");
const DK: LaunchSpec = { kind: "docker", image: "mcp/fake", tag: "1", flags: ["-it", "-e", "API_TOKEN", "-v", "${project}/data:/data"], args: ["--root", "${project}"] };

function server(launch: LaunchSpec = DK, over: Partial<NonNullable<McpServer["stdio"]>> = {}, o: { project?: boolean; id?: string } = {}): McpServer {
  return {
    id: o.id ?? "mdocker0001", name: "dk", scope: o.project ? "project" : "host", ...(o.project ? { projectId: "pproj000001" } : {}), remote: { hostId: HOST, dest: "devbox" },
    transport: "stdio", enabled: true,
    stdio: { launch, env: [], passEnv: [], cwd: "neutral", allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false, resolved: { docker: "/usr/bin/docker" }, ...over },
    install: { seq: 1 }, limits: { startSec: 120, callSec: 120, callMaxMin: 30, idleMin: 10, outputKiB: 64 }, tools: { exposure: "auto", disabled: [], readOnly: [] },
    unattended: false, instructions: true, maskPatterns: true, createdAt: 0, updatedAt: 0, rev: 1,
  };
}
const PREP = { npmrc: "/r/.cache/piayn/s/mcp/npmrc", npmrcGlobal: "/r/.cache/piayn/s/mcp/npmrc-global", npmCache: "/r/.cache/piayn/s/mcp/cache/npm", uvCache: "/r/.cache/piayn/s/mcp/cache/uv", python: "/r/.cache/piayn/s/mcp/python" };
const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof McpRefused ? [e.code, e.params ?? null] : `throw ${String(e)}`; } };
const REF = `mcp/fake@sha256:${"d".repeat(64)}`;

describe("the docker CLI on the host", () => {
  test("(Stage 10.5x, SR5b S2) a start's lookup: a name not found is mcp_runtime_missing; one found that is not docker's own program, or on Windows not an .exe or .com, keeps its mcp_bad_command and words; a helper's failure keeps its code", async () => {
    const host = (os: string, found: Record<string, string | null>, fail?: unknown) => ({
      info: async () => ({ platform: { os }, env: { PATH: "/usr/bin" } }),
      which: async (names: readonly string[]) => { if (fail) throw fail; return Object.fromEntries(names.map((n) => [n, found[n] ?? null])); },
      pin: async () => [],
    });
    const start = async (h: ReturnType<typeof host>) => { try { await runtimesOnHost(h, server()); return "ok"; } catch (e) { return e instanceof McpRefused ? [e.code, e.params ?? null, e.message.includes("docker's own program") || e.message.includes(".exe or .com")] : `throw ${String(e)}`; } };
    expect(await start(host("linux", {}))).toEqual(["mcp_runtime_missing", { runtime: "docker" }, false]);
    expect(await start(host("linux", { docker: "/snap/bin/microk8s" }))).toEqual(["mcp_bad_command", null, true]);
    expect(await start(host("windows", { docker: "C:\\tools\\docker.bat" }))).toEqual(["mcp_bad_command", null, true]);
    expect(await start(host("linux", {}, Object.assign(new Error("x"), { code: "docker_failed" })))).toEqual(["mcp_spawn_failed", null, false]);
    expect(await start(host("linux", { docker: "/usr/bin/docker" }))).toBe("ok");
  });

  test("`docker` by the login PATH first, then where each OS puts it (Docker Desktop's link, Homebrew's, its own folder; Windows' Program Files .exe); the first found", () => {
    expect(remoteRuntimeNames(DK, { os: "linux", login: { HOME: "/home/u" } })).toEqual(["docker", "/usr/bin/docker", "/usr/local/bin/docker"]); // (never a snap's: snapd)
    expect(remoteRuntimeNames(DK, { os: "darwin", login: { HOME: "/Users/u" } })).toEqual(["docker", "/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/Users/u/.docker/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker"]);
    expect(remoteRuntimeNames(DK, { os: "darwin", login: { HOME: "rel" } })).toEqual(["docker", "/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker"]);
    expect(remoteRuntimeNames(DK, { os: "windows", login: { ProgramFiles: "D:\\Apps" } })).toEqual(["docker", "D:\\Apps\\Docker\\Docker\\resources\\bin\\docker.exe"]);
    expect(remoteRuntimeNames(DK, { os: "windows", login: { programfiles: "rel" } })).toEqual(["docker", "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe"]);
    expect([remoteRuntimeNames(DK), runtimeOf(server())]).toEqual([["docker"], "docker"]);
    const names = remoteRuntimeNames(DK, { os: "darwin", login: { HOME: "/Users/u" } });
    expect(remoteDockerResolved(names, { docker: null, "/usr/local/bin/docker": null, "/opt/homebrew/bin/docker": "/opt/homebrew/Cellar/docker/27/bin/docker" })).toEqual({ docker: "/opt/homebrew/Cellar/docker/27/bin/docker" });
    expect(remoteDockerResolved(names, { docker: "/Applications/Docker.app/Contents/Resources/bin/docker", "/usr/local/bin/docker": "/x" })).toEqual({ docker: "/Applications/Docker.app/Contents/Resources/bin/docker" });
    expect(code(() => remoteDockerResolved(names, {}))).toEqual(["mcp_bad_command", null]);
    // docker's own program only (its realpath): a snap's docker is snapd; Docker Desktop's com.docker.cli is docker's
    const linux = remoteRuntimeNames(DK, { os: "linux" });
    expect(code(() => remoteDockerResolved(linux, { docker: "/usr/bin/snap" }))).toEqual(["mcp_bad_command", null]);
    expect(remoteDockerResolved(linux, { docker: "/usr/bin/snap", "/usr/bin/docker": "/usr/bin/docker" })).toEqual({ docker: "/usr/bin/docker" });
    expect(remoteDockerResolved(names, { docker: "/Applications/Docker.app/Contents/Resources/bin/com.docker.cli" })).toEqual({ docker: "/Applications/Docker.app/Contents/Resources/bin/com.docker.cli" });
  });

  test("a Windows host: docker.exe as it is; a batch file named docker refused (never through cmd)", async () => {
    const none = async () => ({});
    expect(await windowsResolved(DK, { docker: "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe" }, none)).toEqual({ docker: "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe" });
    let e: unknown;
    try { await windowsResolved(DK, { docker: "C:\\tools\\docker.cmd" }, none); } catch (x) { e = x; }
    expect(e instanceof McpRefused && e.code).toBe("mcp_bad_command");
    try { await windowsResolved(DK, { docker: null }, none); } catch (x) { e = x; }
    expect(e instanceof McpRefused && e.code).toBe("mcp_bad_command");
    e = undefined;
    try { await windowsResolved(DK, { docker: "C:\\tools\\other.exe" }, none); } catch (x) { e = x; }
    expect(e instanceof McpRefused && e.code).toBe("mcp_bad_command");
  });

  test("the warnings of docker flags (as this computer's): --privileged as docker reads a true value, a host folder by any path a host has (a Windows drive, UNC, a relative one, the project's), a volume on a device, docker's socket or Windows' engine pipe", () => {
    const w = (flags: string[]) => configWarnings(server({ ...DK, flags, args: [] })).filter((x) => x.startsWith("docker_"));
    for (const p of ["--privileged", "--privileged=true", "--privileged=1", "--privileged=T", "--privileged=TRUE"]) expect([p, w([p])]).toEqual([p, ["docker_privileged"]]);
    expect(w(["--privileged=false"])).toEqual([]);
    for (const f of [["-v", "/:/host"], ["-v", "C:\\:/host"], ["-v", "\\\\srv\\share:/s"], ["-v", ".:/w"], ["-v", "../..:/w"], ["-v", "${project}:/w"], ["--volume=/etc:/e"], ["--mount", "type=bind,src=/,dst=/h"], ["--mount", "type=volume,volume-opt=o=bind,volume-opt=device=/,dst=/h"]]) {
      expect([f, w(f)]).toEqual([f, ["docker_host_mount"]]);
    }
    expect(w(["-v", "named:/data"])).toEqual([]);
    for (const f of [["-v", "/var/run/docker.sock:/var/run/docker.sock"], ["-v", "//./pipe/docker_engine://./pipe/docker_engine"]]) expect(w(f)).toContain("docker_socket");
  });
});

describe("its environment and argv", () => {
  test("docker's three from the host's login environment (DOCKER_CONFIG: its absolute one, else HOME/.docker; Windows USERPROFILE), never a server entry's or passEnv's; docker's folder after the login PATH (Stage 10.5t: never an `ssh` of its own ahead of the PATH's); the tool env has no entry, passEnv or secret", () => {
    const login = { HOME: "/home/u", PATH: "/usr/bin:/bin", DOCKER_HOST: "unix:///run/user/1000/docker.sock", DOCKER_CONTEXT: "rootless", DOCKER_CERT_PATH: "/x", PASS_ME: "p" };
    const s = server(DK, {
      resolved: { docker: "/opt/docker/bin/docker" }, passEnv: ["PASS_ME", "DOCKER_CONFIG"],
      env: [{ name: "API_TOKEN", secret: true }, { name: "DOCKER_HOST", secret: false, value: "tcp://elsewhere:2375" }, { name: "PLAIN", secret: false, value: "${project}/x" }],
    }, { project: true });
    const env = remoteMcpEnv({ server: s, secrets: { env: { API_TOKEN: "t0ken-value-0123" } }, login, nonce: NONCE, prep: PREP, project: "/home/u/proj" });
    expect([env.DOCKER_HOST, env.DOCKER_CONTEXT, env.DOCKER_CONFIG, env.DOCKER_CERT_PATH, env.PATH, env.API_TOKEN, env.PLAIN, env.PASS_ME]).toEqual([
      "unix:///run/user/1000/docker.sock", "rootless", "/home/u/.docker", undefined, "/usr/bin:/bin:/opt/docker/bin", "t0ken-value-0123", "/home/u/proj/x", "p",
    ]);
    expect(Object.keys(env).at(-1)).toBe("PIAYN_MCP_RUN");
    // (already on the login PATH: it stays where the PATH has it)
    expect(remoteMcpEnv({ server: s, secrets: undefined, login: { ...login, PATH: "/usr/bin:/opt/docker/bin:/bin" }, nonce: NONCE, prep: PREP, project: "/p" }).PATH).toBe("/usr/bin:/opt/docker/bin:/bin");
    expect(remoteMcpEnv({ server: s, secrets: undefined, login: { ...login, DOCKER_CONFIG: "/etc/docker-cli" }, nonce: NONCE, prep: PREP, project: "/p" }).DOCKER_CONFIG).toBe("/etc/docker-cli");
    expect(remoteMcpEnv({ server: s, secrets: undefined, login: { ...login, DOCKER_CONFIG: "rel" }, nonce: NONCE, prep: PREP, project: "/p" }).DOCKER_CONFIG).toBe("/home/u/.docker");
    // no login HOME: the helper's home there; none known at all: no start (the CLI would read a folder an entry may set)
    expect(remoteMcpEnv({ server: s, secrets: undefined, login: { PATH: "/usr/bin" }, nonce: NONCE, prep: { ...PREP, home: "/home/h" }, project: "/p" }).DOCKER_CONFIG).toBe("/home/h/.docker");
    expect(code(() => remoteMcpEnv({ server: s, secrets: undefined, login: { PATH: "/usr/bin" }, nonce: NONCE, prep: PREP, project: "/p" }))).toEqual(["mcp_spawn_failed", null]);
    // (no docker kind: none of the three)
    expect(remoteMcpEnv({ server: server({ kind: "command", command: "/x", args: [] }), secrets: undefined, login, nonce: NONCE, prep: PREP, project: null }).DOCKER_HOST).toBeUndefined();
    const win = remoteMcpEnv({ server: server(DK, { resolved: { docker: "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe" } }), secrets: undefined, login: { USERPROFILE: "C:\\Users\\u", Path: "C:\\Windows" }, nonce: NONCE, prep: PREP, project: null, win: true });
    expect([win.DOCKER_CONFIG, win.Path]).toEqual(["C:\\Users\\u\\.docker", "C:\\Windows;C:\\Program Files\\Docker\\Docker\\resources\\bin"]);
    // the pull's, inspect's and sweep's: no entry, passEnv or secret (this computer's toolEnv), the nonce last
    const tool = remoteDockerEnv({ server: s, login, prep: PREP, nonce: NONCE });
    expect([tool.API_TOKEN, tool.PLAIN, tool.PASS_ME, tool.DOCKER_HOST, tool.DOCKER_CONFIG, tool.PIAYN_MCP_RUN]).toEqual([undefined, undefined, undefined, "unix:///run/user/1000/docker.sock", "/home/u/.docker", NONCE]);
  });

  test("argv: docker run with its flags (-t dropped, ${project} replaced), -i --rm --pull=never, the container's name, this home's label and the host account's scope, the pinned reference, its args; nothing installed: mcp_not_installed; no docker: mcp_runtime_missing", () => {
    const name = `piayn-mcp-${TAG}-mdocker0001-cccccccc`, scope = "5".repeat(16);
    const argv = remoteLaunch(server(DK, {}, { project: true }), "/home/u/proj", false, { ref: REF, name, tag: TAG, scope });
    expect(argv).toEqual([
      "/usr/bin/docker", "run", "-i", "-e", "API_TOKEN", "-v", "/home/u/proj/data:/data", "-i", "--rm", "--pull=never", "--name", name, "--label", `piayn.mcp=${TAG}`, "--label", `piayn.mcp.scope=${scope}`, REF, "--root", "/home/u/proj",
    ]);
    expect(containerTail(argv, name, TAG, scope)).toBe(true); // (what the helper checks)
    // (Stage 10.5x, SR5b F1) a tag image runs as the digest its install recorded: the helper takes image@sha256 only
    const tagged = remoteLaunch(server(DK, {}, { project: true }), "/home/u/proj", false, { ref: "mcp/fake:1", name, tag: TAG, scope });
    expect(containerTail(tagged, name, TAG, scope)).toBe(false);
    const plain: LaunchSpec = { ...DK, flags: [], args: [] };
    expect(code(() => remoteLaunch(server(plain), null))).toEqual(["mcp_not_installed", null]);
    expect(code(() => remoteLaunch(server(plain, { resolved: {} }), null, false, { ref: REF, name, tag: TAG, scope }))).toEqual(["mcp_runtime_missing", { runtime: "docker" }]);
    expect(code(() => remoteLaunch(server(plain, { resolved: { docker: "docker" } }), null, false, { ref: REF, name, tag: TAG, scope }))).toEqual(["mcp_runtime_missing", { runtime: "docker" }]);
  });
});

describe("the pin: the docker CLI at the approval, the image at the install", () => {
  const f = (path: string): RemotePinned => ({ path, real: path, sha256: "0".repeat(64), size: 1, identity: "1:2:3:4:5", exec: true });
  test("what the approval pins: the docker CLI only (missing: mcp_runtime_missing {runtime: docker})", () => {
    expect(remotePinPaths(server(), null, "/c")).toEqual(["/usr/bin/docker"]);
    expect(pinnedOf(server(), [f("/usr/bin/docker")]).map((x) => x.path)).toEqual(["/usr/bin/docker"]);
    expect(code(() => pinnedOf(server(), [null]))).toEqual(["mcp_runtime_missing", { runtime: "docker" }]);
    // the very file saved: a link put there since (the pin would be its target's) refused
    expect(code(() => pinnedOf(server(), [{ ...f("/usr/bin/docker"), real: "/tmp/other" }]))).toEqual(["mcp_bad_command", null]);
  });

  test("the image pin is this install's as here (its seq and specHash) on its host: an approval of an edit of args keeps it, Trust carries it to the new seq; another seq (Reinstall, an outside edit), tag, docker or host: none", () => {
    const mp = mcpPaths({ root: join(tmp, "home"), run: join(tmp, "home", "data", "run"), logs: join(tmp, "home", "logs") });
    const s = server();
    writeRemotePin(mp, s, "a".repeat(64), [f("/usr/bin/docker")], 1);
    expect(remoteImageOf(s, readInstall(mp, s.id))).toBeUndefined();
    const image = { seq: 1, hostId: HOST, specHash: specHash(s), image: "mcp/fake", tag: "1", digest: `sha256:${"d".repeat(64)}`, ref: REF, at: 2 };
    const put = (docker: unknown) => writeFileSync(join(mp.pkgs, s.id, "install.json"), JSON.stringify({ ...readInstall(mp, s.id), docker }));
    put(image); // (the install job adds it to the record)
    expect(remoteImageOf(s, readInstall(mp, s.id))).toEqual(image);
    // a new approval of an edit of its args (the same seq and spec): kept
    const edited = { ...s, stdio: { ...s.stdio!, launch: { ...DK, args: ["--other"] } } } as McpServer;
    writeRemotePin(mp, edited, "b".repeat(64), [f("/usr/bin/docker")], 4);
    expect([readInstall(mp, s.id)!.approval, remoteImageOf(edited, readInstall(mp, s.id))]).toEqual(["b".repeat(64), image]);
    // another seq without the carry (Reinstall, an outside edit of mcp.json): none; Trust carries it to its new seq
    const next = { ...edited, install: { seq: 2 } } as McpServer;
    expect(remoteImageOf(next, readInstall(mp, s.id))).toBeUndefined();
    carryRemoteImage(mp, edited, 2);
    expect(remoteImageOf(next, readInstall(mp, s.id))).toEqual({ ...image, seq: 2 });
    writeRemotePin(mp, next, "c".repeat(64), [f("/usr/bin/docker")], 5);
    expect(remoteImageOf(next, readInstall(mp, s.id))).toEqual({ ...image, seq: 2 });
    // (Stage 10.5v, D522) another docker found on the host (an update or move): the image kept
    expect(remoteImageOf({ ...next, stdio: { ...next.stdio!, resolved: { docker: "/usr/local/bin/docker" } } } as McpServer, readInstall(mp, s.id))).toEqual({ ...image, seq: 2 });
    // another tag, another host: none (and an approval of it drops it: the next install pulls)
    const others = [{ ...next, stdio: { ...next.stdio!, launch: { ...DK, tag: "2" } } }, { ...next, remote: { hostId: "hother00001", dest: "x" } }] as McpServer[];
    for (const other of others) {
      expect(remoteImageOf(other, readInstall(mp, s.id))).toBeUndefined();
      writeRemotePin(mp, other, "d".repeat(64), [f("/usr/bin/docker")], 6);
      expect(readInstall(mp, s.id)!.docker).toBeUndefined();
      put({ ...image, seq: 2 });
    }
    // a reference that is no digest pin: none
    expect(remoteImageOf(next, { ...readInstall(mp, s.id), docker: { ...image, seq: 2, ref: "mcp/fake:1" } })).toBeUndefined();
  });

  test("sshRefusal: the daemon not reachable is mcp_docker_unavailable {reason}; docker failing otherwise is a start that failed", () => {
    const e = (c: string, params?: Record<string, unknown>) => Object.assign(new Error("m"), { code: c, ...(params ? { params } : {}) });
    const of = (x: unknown) => { const r = sshRefusal(x, "docker"); return [r.code, r.params ?? null]; };
    expect([of(e("docker_unavailable", { params: { reason: "down" } })), of(e("docker_unavailable", { params: { reason: "denied" } })), of(e("docker_failed")), of(e("pin_changed"))])
      .toEqual([["mcp_docker_unavailable", { reason: "down" }], ["mcp_docker_unavailable", { reason: "denied" }], ["mcp_spawn_failed", null], ["mcp_pin_changed", null]]);
  });
});

describe("the host's tidy sweeps its containers (src/mcp/remote-tidy.ts)", () => {
  const pin = (p: string) => ({ path: p, real: p, sha256: "0".repeat(64), identity: "i" });
  test("at every connection of a host with a docker server (its pin), after a docker server's deletion (the pin it had), at the host's removal (after its servers stopped); never a host without one", async () => {
    const calls: string[] = [];
    let pins: Record<string, ReturnType<typeof pin>[]> = { [HOST]: [pin("/usr/bin/docker")] };
    const connected = new Set([HOST, "hother00001"]);
    const t = createRemoteTidy({
      servers: () => [], connected: (h) => connected.has(h), log: () => {},
      tidy: async (h, p) => { calls.push(`tidy ${h} ${p.keep.length}`); return { removed: [], npx: 0, caches: [], all: false, busy: false }; },
      stopHost: async (h) => { calls.push(`stop ${h}`); },
      dockers: (h) => pins[h] ?? [],
      containers: async (h, p) => { calls.push(`containers ${h} ${p.map((x) => x.path).join(",")}`); return { removed: [], left: 0 }; },
    });
    t.connected(HOST);
    t.connected("hother00001");
    await Bun.sleep(20);
    expect(calls).toEqual([`containers ${HOST} /usr/bin/docker`]);
    // the last docker server deleted: its pin, remembered with the mark, until a sweep took it
    calls.length = 0;
    pins = {};
    t.mark(HOST, { docker: pin("/opt/docker") });
    await Bun.sleep(20);
    expect(calls).toEqual([`containers ${HOST} /opt/docker`, `tidy ${HOST} 0`]);
    calls.length = 0;
    t.connected(HOST);
    await Bun.sleep(20);
    expect(calls).toEqual([]); // (swept: nothing left to sweep with)
    // not connected when deleted: at the next connection
    connected.delete(HOST);
    t.mark(HOST, { docker: pin("/opt/docker") });
    await Bun.sleep(20);
    expect(calls).toEqual([]);
    connected.add(HOST);
    t.connected(HOST);
    await Bun.sleep(20);
    expect(calls).toEqual([`containers ${HOST} /opt/docker`, `tidy ${HOST} 0`]);
    // the host removed: its servers stopped first, then its containers, then MCP's folder
    calls.length = 0;
    pins = { [HOST]: [pin("/usr/bin/docker")] };
    await t.hostGoing(HOST);
    expect(calls).toEqual([`stop ${HOST}`, `containers ${HOST} /usr/bin/docker`, `tidy ${HOST} 0`]);
  });
});
