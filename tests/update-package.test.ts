// Update apply of a bun global package (Stage 10.9o, D551): src/update-package.ts and its branch in src/update-apply.ts.
// Offline and outside the real ~/.bun: dependency-free fake `piayn` tarballs (bun pm pack in temporary folders) served
// by a loopback fake npm registry (Bun.serve: the packument and the tarballs), installed with the real bun
// (`bun add -g`) into a temporary BUN_INSTALL with its own HOME and cache — the global layout piayn is in after
// `bun install -g piayn`. A test server takes the package install only with PIAYN_UPDATE_BUN and PIAYN_UPDATE_NPM
// (PIAYN_STUB=1), so no test server ever runs bun on the owner's global folder.
// Run: bun run t tests/update-package.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prepareRestart } from "../src/deps.ts";
import { installKind } from "../src/install-kind.ts";
import { createUpdater } from "../src/update-apply.ts";
import {
  applyPackage, fetchPackument, gateSeconds, installArgv, installPackageEnv, manifestSpecOf, NPM_REGISTRY, packageInstaller,
  packagePreflight, packageSpec, supervisorHash,
} from "../src/update-package.ts";
import { getGithubJson, updateSource } from "../src/update.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { fakeGithub, ghRelease, type FakeGithub } from "./helpers/fake-github.ts";
import { client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-update-package-");
const BUN = process.execPath;
const REPO = "piayn-test/piayn";
const CACHE = join(tmp, "bun-cache");
const HOUR = 3600_000;
const now0 = Date.now();
const put = (dir: string, f: string, text: string) => { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), text); };

type Pkg = { tgz: Buffer; meta: Record<string, unknown>; at: number };
const pkgs: Record<string, Record<string, Pkg>> = {};
async function pack(name: string, version: string, at: number, o: { startExit?: number; deps?: Record<string, string> } = {}) {
  const d = join(tmp, "src", `${name}-${version}`);
  const manifest: Record<string, unknown> = { name, version, ...(name === "piayn" ? { bin: { piayn: "bin/piayn.ts" } } : {}), ...(o.deps ? { dependencies: o.deps } : {}) };
  put(d, "package.json", JSON.stringify(manifest));
  if (name === "piayn") {
    put(d, "bin/piayn.ts", `#!/usr/bin/env bun\nconsole.log("piayn ${version}");\n`);
    put(d, "src/start-check.ts", `process.exit(process.argv.includes("--home") ? ${o.startExit ?? 0} : 9);\n`);
    put(d, "src/supervise.ts", "export {};\n");
  } else put(d, "index.js", `module.exports = "${version}";\n`);
  const p = Bun.spawn([BUN, "pm", "pack", "--destination", join(tmp, "tgz"), "--quiet", "--ignore-scripts"], { cwd: d, env: { PATH: process.env.PATH!, HOME: join(tmp, "home"), BUN_INSTALL_CACHE_DIR: CACHE }, stdout: "pipe", stderr: "pipe" });
  const err = await new Response(p.stderr).text();
  if ((await p.exited) !== 0) throw new Error(`pack ${name}@${version}: ${err}`);
  (pkgs[name] ??= {})[version] = { tgz: readFileSync(join(tmp, "tgz", `${name}-${version}.tgz`)), meta: manifest, at };
}

/** A loopback npm registry: GET /<name> (the packument) and /<name>/-/<name>-<v>.tgz. */
type Registry = { url: string; requests: string[]; noProvenance: Set<string>; integrity: Map<string, string>; redirect: boolean; stop(): void };
function fakeRegistry(): Registry {
  const reg = { requests: [] as string[], noProvenance: new Set<string>(), integrity: new Map<string, string>(), redirect: false } as Registry;
  const srv = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch(req) {
      const u = new URL(req.url);
      reg.requests.push(`${req.method} ${u.pathname}${req.headers.get("authorization") ? " AUTH" : ""}${req.headers.get("cookie") ? " COOKIE" : ""}`);
      if (reg.redirect) return new Response(null, { status: 302, headers: { location: "http://127.0.0.1:1/elsewhere" } });
      const name = decodeURIComponent(u.pathname.slice(1));
      const all = pkgs[name];
      if (all) {
        const versions: Record<string, unknown> = {}, time: Record<string, string> = { created: new Date(now0 - 100 * HOUR).toISOString() };
        for (const [v, p] of Object.entries(all)) {
          versions[v] = { ...p.meta, dist: {
            tarball: `${reg.url}/${name}/-/${name}-${v}.tgz`, shasum: "x",
            integrity: reg.integrity.get(v) ?? `sha512-${createHash("sha512").update(p.tgz).digest("base64")}`,
            ...(reg.noProvenance.has(v) ? {} : { attestations: { url: `${reg.url}/-/npm/v1/attestations/${name}@${v}`, provenance: { predicateType: "https://slsa.dev/provenance/v1" } } }),
          } };
          time[v] = new Date(p.at).toISOString();
        }
        return Response.json({ name, "dist-tags": { latest: Object.keys(all).at(-1) }, versions, time, readme: "x".repeat(1000) });
      }
      const m = /^\/((?:@[^/]+\/)?[^/]+)\/-\/[^/]+-(\d[^/]*)\.tgz$/.exec(u.pathname);
      const p = m ? pkgs[m[1]!]?.[m[2]!] : undefined;
      return p ? new Response(p.tgz) : new Response("not found", { status: 404 });
    },
  });
  reg.url = `http://127.0.0.1:${srv.port}`;
  reg.stop = () => srv.stop(true);
  return reg;
}

let reg: Registry, gh: FakeGithub;
beforeAll(async () => {
  mkdirSync(join(tmp, "home"), { recursive: true });
  // piayn 2026.1.1 (3 days old), 2026.1.2 (2 hours: depends on a package that has a newer version from after it),
  // 2026.1.3 (an hour: its start check fails), 2026.1.4 (in the list, never on npm)
  await Promise.all([
    pack("piayn", "2026.1.1", now0 - 72 * HOUR),
    pack("piayn", "2026.1.2", now0 - 2 * HOUR, { deps: { "piayn-test-dep": "^1.0.0" } }),
    pack("piayn", "2026.1.3", now0 - HOUR, { startExit: 3 }),
    pack("piayn-test-dep", "1.0.0", now0 - 96 * HOUR),
    pack("piayn-test-dep", "1.1.0", now0 - HOUR / 2), // after 2026.1.2: the gate keeps it out
  ]);
  reg = fakeRegistry();
  gh = fakeGithub({ repo: REPO, releases: [ghRelease("v2026.1.2", "two", { published_at: new Date(now0 - 2 * HOUR).toISOString() })] });
}, 60_000);
afterAll(() => { reg?.stop(); gh?.stop(); });

/** A fresh global install (its own BUN_INSTALL) of piayn@version from the fake registry, as `bun install -g piayn@<v>`. */
let n = 0;
async function globalInstall(version: string): Promise<{ bunInstall: string; root: string; G: string }> {
  const bunInstall = join(tmp, `g-${++n}`, "bun");
  mkdirSync(join(tmp, `g-${n}`, "cwd"), { recursive: true });
  const p = Bun.spawn([BUN, "--no-env-file", "add", "--global", "--ignore-scripts", "--no-progress", `piayn@${version}`], {
    cwd: join(tmp, `g-${n}`, "cwd"), stdout: "pipe", stderr: "pipe",
    env: { PATH: process.env.PATH!, HOME: join(tmp, "home"), BUN_INSTALL: bunInstall, BUN_INSTALL_CACHE_DIR: CACHE, NPM_CONFIG_REGISTRY: `${reg.url}/`, NO_COLOR: "1" },
  });
  const err = await new Response(p.stderr).text();
  if ((await p.exited) !== 0) throw new Error(`install piayn@${version}: ${err}`);
  const G = join(bunInstall, "install", "global");
  return { bunInstall, G, root: join(G, "node_modules", "piayn") };
}
const versionIn = (root: string) => JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const manifestOf = (G: string) => JSON.parse(readFileSync(join(G, "package.json"), "utf8")).dependencies.piayn;
const source = () => updateSource(`http://127.0.0.1:${gh.port}/piayn-test/piayn`, true).source!;
const installer = () => ({ bun: BUN, registry: reg.url, loopback: true });
const env = () => ({ PATH: process.env.PATH, HOME: join(tmp, "home"), BUN_INSTALL_CACHE_DIR: CACHE, GITHUB_TOKEN: "ghp_not_passed", NPM_CONFIG_TOKEN: "npm_not_passed", BUN_INSTALL: "/nowhere/else" });

function pkgUpdater(root: string, o: { published?: (tag: string) => number | undefined; dataDir?: string } = {}) {
  const lines: string[] = [];
  const dataDir = o.dataDir ?? join(tmp, `data-${++n}`);
  mkdirSync(dataDir, { recursive: true });
  const u = createUpdater({
    root, source: source(), env: env(), log: (l) => lines.push(l), nonce: "0123456789abcdef0123456789abcdef",
    getJson: (url) => getGithubJson(url),
    prepare: (onCheck) => prepareRestart(root, { dataDir, env: { PATH: process.env.PATH, HOME: join(tmp, "home") }, execPath: BUN, log: (l) => lines.push(l), onCheck, start: { home: dataDir, auth: "off" } }),
    ensureDeps: async () => ({ ok: true, installed: false, check: { ok: true, checked: 0 } }),
    pkg: { installer: installer(), runDir: join(dataDir, "run", "update"), published: o.published ?? (() => now0 - 2 * HOUR) },
  });
  const rec = { steps: [] as string[], records: [] as any[] };
  const apply = (tag: string) => u.apply(tag, { step: (s) => rec.steps.push(s), record: (r) => rec.records.push(r) });
  return { u, apply, rec, lines };
}

describe("the pieces", () => {
  test("packageSpec, manifestSpecOf, gateSeconds (whole seconds), installArgv (fixed, --minimum-release-age=<integer>)", () => {
    expect(packageSpec("npm", REPO, "2026.1.2")).toBe("piayn@2026.1.2");
    expect(packageSpec("github", "kht6163/pi-all-you-need", "2026.1.2")).toBe("github:kht6163/pi-all-you-need#v2026.1.2");
    expect(() => packageSpec("npm", REPO, "1.0.0 --global")).toThrow();
    expect(() => packageSpec("github", "a/b#x", "2026.1.2")).toThrow();
    expect(manifestSpecOf("piayn@2026.1.2")).toBe("2026.1.2");
    expect(manifestSpecOf("github:kht6163/pi-all-you-need#v2026.1.2")).toBe("github:kht6163/pi-all-you-need#v2026.1.2");
    expect(gateSeconds(now0 - 2 * HOUR, now0)).toBe(7140);
    expect(gateSeconds(now0 - 2 * HOUR - 999, now0)).toBe(7140); // floor
    expect(gateSeconds(now0 - 30_000, now0)).toBe(0);
    expect(gateSeconds(now0 + HOUR, now0)).toBe(0);
    expect(Number.isInteger(gateSeconds(now0 - 1234567, now0))).toBe(true);
    const argv = installArgv("/usr/local/bin/bun", "piayn@2026.1.2", 7140);
    expect(argv).toEqual(["/usr/local/bin/bun", "--no-env-file", "add", "--global", "--ignore-scripts", "--no-progress", "--no-summary", "--minimum-release-age=7140", "piayn@2026.1.2"]);
    expect(installArgv("/b", "piayn@2026.1.2", undefined)).not.toContain(expect.stringMatching(/minimum-release-age/));
    expect(() => installArgv("/b", "piayn@2026.1.2", 1.5)).toThrow();
    expect(() => installArgv("/b", "-x", 1)).toThrow();
  });

  test("packageInstaller: a real server runs its own bun against npm's registry (the variables ignored); a stub server only with an absolute PIAYN_UPDATE_BUN and a loopback PIAYN_UPDATE_NPM, else off", () => {
    expect(packageInstaller({ PIAYN_UPDATE_BUN: "/tmp/evil", PIAYN_UPDATE_NPM: "http://127.0.0.1:1" }, false, "/usr/local/bin/bun")).toEqual({ installer: { bun: "/usr/local/bin/bun", registry: NPM_REGISTRY, loopback: false } });
    expect(NPM_REGISTRY).toBe("https://registry.npmjs.org");
    expect(packageInstaller({}, true, "/usr/local/bin/bun").installer).toBeUndefined();
    expect(packageInstaller({ PIAYN_UPDATE_BUN: BUN }, true, BUN).installer).toBeUndefined();
    expect(packageInstaller({ PIAYN_UPDATE_NPM: reg.url }, true, BUN).installer).toBeUndefined();
    expect(packageInstaller({ PIAYN_UPDATE_BUN: "bun", PIAYN_UPDATE_NPM: reg.url }, true, BUN).installer).toBeUndefined();
    for (const bad of ["https://registry.npmjs.org", "http://example.com:1", "http://u:p@127.0.0.1:1", "http://127.0.0.1:1/?q", "file:///x"]) {
      expect(packageInstaller({ PIAYN_UPDATE_BUN: BUN, PIAYN_UPDATE_NPM: bad }, true, BUN).installer).toBeUndefined();
    }
    expect(packageInstaller({ PIAYN_UPDATE_BUN: BUN, PIAYN_UPDATE_NPM: `${reg.url}/` }, true, "/x").installer).toEqual({ bun: BUN, registry: reg.url, loopback: true });
  });

  test("installPackageEnv: made — BUN_INSTALL from where piayn is, git's global and system config off, no token or npm variable, the server's marker; the registry only for a stub's loopback", () => {
    const e = installPackageEnv({ ...env(), GH_TOKEN: "x", NPM_TOKEN: "y", BUN_INSTALL_GLOBAL_DIR: "/g", BUN_INSTALL_BIN: "/b", PIAYN_RUN: "f".repeat(32), GIT_DIR: "/x", LD_PRELOAD: "/x.so" }, "/home/u/.bun", { mark: "0123456789abcdef0123456789abcdef" });
    expect(e).toMatchObject({ BUN_INSTALL: "/home/u/.bun", HOME: join(tmp, "home"), BUN_INSTALL_CACHE_DIR: CACHE, NO_COLOR: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never", PIAYN_RUN: "0123456789abcdef0123456789abcdef" });
    for (const k of Object.keys(e)) expect(k).not.toMatch(/TOKEN|^NPM_|^GH_|^GITHUB|GLOBAL_DIR|INSTALL_BIN|^GIT_DIR$|LD_PRELOAD/);
    expect(installPackageEnv(env(), "/b", { registry: `${reg.url}` }).NPM_CONFIG_REGISTRY).toBe(`${reg.url}/`);
  });

  test("fetchPackument: that version's integrity, provenance and time only; a version without provenance, one not published, a non-sha512 integrity, a redirect, an answer too large refused", async () => {
    const p = await fetchPackument(reg.url, "2026.1.2", { also: ["2026.1.1"] });
    expect(p).toEqual({ version: "2026.1.2", integrity: expect.stringMatching(/^sha512-/), publishedAt: now0 - 2 * HOUR, times: { "2026.1.2": now0 - 2 * HOUR, "2026.1.1": now0 - 72 * HOUR } });
    expect(reg.requests.filter((r) => /AUTH|COOKIE/.test(r))).toEqual([]);
    await expect(fetchPackument(reg.url, "2026.1.4")).rejects.toMatchObject({ code: "update_not_published", status: 409 });
    reg.noProvenance.add("2026.1.2");
    try { await expect(fetchPackument(reg.url, "2026.1.2")).rejects.toMatchObject({ code: "update_no_provenance", status: 409 }); } finally { reg.noProvenance.delete("2026.1.2"); }
    reg.integrity.set("2026.1.2", "sha1-abc");
    try { await expect(fetchPackument(reg.url, "2026.1.2")).rejects.toMatchObject({ code: "update_no_provenance" }); } finally { reg.integrity.delete("2026.1.2"); }
    reg.redirect = true;
    try { await expect(fetchPackument(reg.url, "2026.1.2")).rejects.toMatchObject({ code: "update_registry", status: 502, params: { reason: "redirect" } }); } finally { reg.redirect = false; }
    await expect(fetchPackument(reg.url, "2026.1.2", { maxBytes: 500 })).rejects.toMatchObject({ code: "update_registry", params: { reason: "too_large" } });
    await expect(fetchPackument("http://127.0.0.1:1", "2026.1.2", { timeoutMs: 2000 })).rejects.toMatchObject({ code: "update_registry", params: { reason: "unreachable" } });
  });

  test("the real bun takes the gate in whole seconds: a version younger than it is not installed (and the folder stays), an older one is", async () => {
    const g = await globalInstall("2026.1.1");
    const run = async (gate: number) => {
      const p = Bun.spawn(installArgv(BUN, "piayn@2026.1.2", gate), { cwd: join(g.G, ".."), env: installPackageEnv(env(), g.bunInstall, { registry: reg.url }), stdout: "pipe", stderr: "pipe" });
      const err = await new Response(p.stderr).text();
      return { code: await p.exited, err };
    };
    const blocked = await run(3 * 3600); // 2026.1.2 is two hours old
    expect(blocked.code).not.toBe(0);
    expect(blocked.err).toMatch(/minimum[- ]release[- ]age(: | of )10800 seconds/);
    expect([versionIn(g.root), manifestOf(g.G)]).toEqual(["2026.1.1", "2026.1.1"]);
    expect((await run(gateSeconds(now0 - 2 * HOUR, Date.now()))).code).toBe(0);
    expect(versionIn(g.root)).toBe("2026.1.2");
    // the dependency's newer version is from after 2026.1.2: not taken
    expect(JSON.parse(readFileSync(join(g.G, "node_modules", "piayn-test-dep", "package.json"), "utf8")).version).toBe("1.0.0");
  }, 30_000);

  test("packagePreflight: managed npm and official GitHub installs go; a project's or another global folder's, a file's, a fork's, an unwritable one refuse with what to run", async () => {
    const tag = "v2026.1.2";
    const g = await globalInstall("2026.1.1");
    expect(packagePreflight(installKind(g.root), tag, REPO)).toMatchObject({ ok: true, via: "npm", spec: "piayn@2026.1.2", bunInstall: g.bunInstall });
    // the layout of the others, made by hand (installKind reads files only)
    const lay = (where: string, spec: string) => {
      const G = join(tmp, where), root = join(G, "node_modules", "piayn");
      put(root, "package.json", JSON.stringify({ name: "piayn", version: "2026.1.1" }));
      put(G, "package.json", JSON.stringify({ dependencies: { piayn: spec } }));
      return installKind(root);
    };
    const project = packagePreflight(lay("proj", "2026.1.1"), tag, REPO);
    expect(project).toEqual({ ok: false, code: "update_unmanaged", params: { commands: ["bun install -g piayn@2026.1.2"] } });
    expect(packagePreflight(lay("other/install/global", "/tmp/piayn-2026.1.1.tgz"), tag, REPO)).toEqual({ ok: false, code: "update_local_install", params: { commands: ["bun install -g piayn@2026.1.2"] } });
    expect(packagePreflight(lay("fork/install/global", "github:someone/piayn-fork#v2026.1.1"), tag, REPO)).toEqual({ ok: false, code: "update_fork_install", params: { repo: "someone/piayn-fork", commands: [`bun install -g github:${REPO}#v2026.1.2`] } });
    expect(packagePreflight(lay("gh/install/global", `github:${REPO}#v2026.1.1`), tag, REPO)).toMatchObject({ ok: true, via: "github", spec: `github:${REPO}#v2026.1.2` });
    expect(packagePreflight(lay("gh2/install/global", `git+https://github.com/${REPO.toUpperCase()}.git#v2026.1.1`), tag, REPO)).toMatchObject({ ok: true, via: "github" });
    chmodSync(join(g.G, "node_modules"), 0o555);
    try {
      expect(packagePreflight(installKind(g.root), tag, REPO)).toEqual({ ok: false, code: "update_not_writable", params: { commands: ["bun install -g piayn@2026.1.2"] } });
    } finally { chmodSync(join(g.G, "node_modules"), 0o755); }
  }, 30_000);

  test("supervisorHash: the bytes of what a staying supervisor runs (bin, src/supervise.ts, ...), not other files", () => {
    const d = join(tmp, "hash");
    put(d, "bin/piayn.ts", "a");
    put(d, "src/supervise.ts", "b");
    put(d, "src/other.ts", "c");
    const h = supervisorHash(d);
    put(d, "src/other.ts", "changed");
    expect(supervisorHash(d)).toBe(h);
    put(d, "src/supervise.ts", "changed");
    expect(supervisorHash(d)).not.toBe(h);
  });
});

describe("[Update] of an npm install (the real bun, the fake registry)", () => {
  test("2026.1.1 -> 2026.1.2: the packument checked, `bun add -g` with the gate, the same folder at the new version, the manifest's exact spec, the bin link kept; recorded; the start check passed", async () => {
    const g = await globalInstall("2026.1.1");
    // as `bun install -g piayn` writes it (a range)
    writeFileSync(join(g.G, "package.json"), JSON.stringify({ dependencies: { piayn: "^2026.1.1" } }));
    const link = readlinkSync(join(g.bunInstall, "bin", "piayn"));
    const { u, apply, rec, lines } = pkgUpdater(g.root);
    expect(await u.check("v2026.1.2")).toEqual({ ok: true, how: "package", via: "npm" });
    const before = reg.requests.length;
    const done = await apply("v2026.1.2");
    expect(done).toMatchObject({ how: "package", installed: false, supervisorChanged: true /* bin/piayn.ts differs */, from: { version: "2026.1.1", spec: "^2026.1.1" }, to: { tag: "v2026.1.2", spec: "piayn@2026.1.2" } });
    expect(rec.steps).toEqual(["verify", "install", "deps", "check"]);
    expect(rec.records.map((r) => [r.ok, r.pending ?? false, r.code ?? ""])).toEqual([[false, true, "update_unchecked"], [true, false, ""]]);
    expect(rec.records[1]).toMatchObject({ from: { version: "2026.1.1", spec: "^2026.1.1" }, to: { tag: "v2026.1.2", spec: "piayn@2026.1.2" } });
    expect([realpathSync(g.root), versionIn(g.root), manifestOf(g.G), readlinkSync(join(g.bunInstall, "bin", "piayn"))]).toEqual([realpathSync(g.root), "2026.1.2", "2026.1.2", link]);
    expect(reg.requests.slice(before)[0]).toBe("GET /piayn");
    expect(lines.join("\n")).toMatch(/--minimum-release-age=71\d\d piayn@2026\.1\.2/);
    // the indirect package's version from after the release: not taken
    expect(JSON.parse(readFileSync(join(g.G, "node_modules", "piayn-test-dep", "package.json"), "utf8")).version).toBe("1.0.0");
    expect(existsSync(join(tmp, "home", ".bun"))).toBe(false); // (HOME is the tests'; nothing of bun's under it)
    expect(await apply("v2026.1.2").catch((e) => e)).toMatchObject({ code: "update_none", status: 409 });
  }, 30_000);

  test("a release that does not start: back at 2026.1.1 (the same argv, the old version's gate), 409 update_check_failed with rolledBack", async () => {
    const g = await globalInstall("2026.1.1");
    const { apply, rec, lines } = pkgUpdater(g.root, { published: () => now0 - HOUR });
    const err: any = await apply("v2026.1.3").catch((e) => e);
    expect([err.code, err.status, err.params.stage, err.params.rolledBack]).toEqual(["update_check_failed", 409, "start", true]);
    expect([versionIn(g.root), manifestOf(g.G)]).toEqual(["2026.1.1", "2026.1.1"]);
    expect(rec.records.at(-1)).toMatchObject({ ok: false, code: "update_check_failed", rolledBack: true });
    expect(lines.join("\n")).toMatch(/--minimum-release-age=\d+ piayn@2026\.1\.1/);
  }, 30_000);

  test("refused before any install: no provenance (409), not on npm (409), an install's gate that blocks it (500 update_install, nothing changed)", async () => {
    const g = await globalInstall("2026.1.1");
    const { apply } = pkgUpdater(g.root);
    reg.noProvenance.add("2026.1.2");
    try { expect(await apply("v2026.1.2").catch((e) => e)).toMatchObject({ code: "update_no_provenance", status: 409 }); } finally { reg.noProvenance.delete("2026.1.2"); }
    expect(await apply("v2026.1.4").catch((e) => e)).toMatchObject({ code: "update_not_published", status: 409 });
    expect(versionIn(g.root)).toBe("2026.1.1");
    // a release time the list gives as later than npm's (a gate that keeps piayn itself out): bun refuses
    const late = await applyPackage({
      root: g.root, kind: installKind(g.root), tag: "v2026.1.2", source: source(), installer: installer(), runDir: join(tmp, "late-run"),
      env: env(), log: () => {}, published: () => now0 - 2 * HOUR, prepare: async () => ({ ok: true, installed: false }),
      hooks: { step: () => {}, record: () => {} }, now: () => Date.now() + 10 * HOUR,
    }).catch((e) => e);
    expect(late).toMatchObject({ code: "update_install", status: 500 });
    expect(late.params.detail).toMatch(/minimum[- ]release[- ]age/);
    expect([versionIn(g.root), manifestOf(g.G)]).toEqual(["2026.1.1", "2026.1.1"]);
  }, 30_000);

  test("a stub updater without an installer (no PIAYN_UPDATE_BUN / PIAYN_UPDATE_NPM): update_off, nothing run", async () => {
    const g = await globalInstall("2026.1.1");
    const u = createUpdater({
      root: g.root, source: source(), env: env(), getJson: (url) => getGithubJson(url),
      prepare: async () => ({ ok: true, installed: false }), ensureDeps: async () => ({ ok: true, installed: false, check: { ok: true, checked: 0 } }),
      pkg: { runDir: join(tmp, "off-run") },
    });
    expect(await u.check("v2026.1.2")).toEqual({ ok: false, code: "update_off", params: {} });
    expect(await u.apply("v2026.1.2", { step: () => {}, record: () => {} }).catch((e) => e)).toMatchObject({ code: "update_off", status: 409 });
    expect(existsSync(join(tmp, "off-run"))).toBe(false);
  }, 30_000);
});

describe("HTTP: POST /api/update/apply of a package install", () => {
  let on: Srv, off: Srv, gOn: { root: string; G: string }, gOff: { root: string };
  beforeAll(async () => {
    [gOn, gOff] = await Promise.all([globalInstall("2026.1.1"), globalInstall("2026.1.1")]);
    [on, off] = await Promise.all([
      startServer({ home: join(tmp, "h-on"), env: { PIAYN_UPDATE_SOURCE: `http://127.0.0.1:${gh.port}/piayn-test/piayn`, PIAYN_UPDATE_ROOT: gOn.root, PIAYN_UPDATE_BUN: BUN, PIAYN_UPDATE_NPM: reg.url, BUN_INSTALL_CACHE_DIR: CACHE } }),
      startServer({ home: join(tmp, "h-off"), env: { PIAYN_UPDATE_SOURCE: `http://127.0.0.1:${gh.port}/piayn-test/piayn`, PIAYN_UPDATE_ROOT: gOff.root } }),
    ]);
  }, 60_000);
  afterAll(() => { on?.stop(); off?.stop(); });

  test("with the test's bun and registry: [Update] installs 2026.1.2 and says to restart by hand; without them: 409 update_off and the install as it was", async () => {
    const c = client(on.base);
    expect((await c.post("/api/update/check", {})).status).toBe(200);
    expect((await c.get("/api/update")).j).toMatchObject({ available: true, disk: { version: "2026.1.1" }, apply: { ok: true, how: "package", via: "npm" } });
    const r = await c.post("/api/update/apply", { tag: "v2026.1.2" });
    expect([r.status, r.j]).toEqual([200, { ok: true, from: { version: "2026.1.1", spec: "2026.1.1" }, to: { tag: "v2026.1.2", spec: "piayn@2026.1.2" }, installed: false, restart: "manual" }]);
    expect([versionIn(gOn.root), manifestOf(gOn.G)]).toEqual(["2026.1.2", "2026.1.2"]);
    expect((await c.get("/api/update")).j).toMatchObject({ available: false, restartNeeded: true, disk: { version: "2026.1.2" }, last: { ok: true, to: { tag: "v2026.1.2", spec: "piayn@2026.1.2" } } });
    expect(existsSync(join(tmp, "h-on", "data", "run", "update"))).toBe(true);
    const o = client(off.base);
    expect((await o.post("/api/update/check", {})).status).toBe(200);
    expect((await o.get("/api/update")).j.apply).toEqual({ ok: false, code: "update_off", params: {} });
    expect(await o.post("/api/update/apply", { tag: "v2026.1.2" })).toMatchObject({ status: 409, j: { code: "update_off" } });
    expect(versionIn(gOff.root)).toBe("2026.1.1");
  }, 60_000);
});
