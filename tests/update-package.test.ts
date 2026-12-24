// Update apply of a bun global package (Stage 10.9o, D551): src/update-package.ts and its branch in src/update-apply.ts.
// Offline and outside the real ~/.bun: dependency-free fake `piayn` tarballs (bun pm pack in temporary folders) served
// by a loopback fake npm registry (Bun.serve: the packument and the tarballs), installed with the real bun
// (`bun add -g`) into a temporary BUN_INSTALL with its own HOME and cache — the global layout piayn is in after
// `bun install -g piayn`. A test server takes the package install only with PIAYN_UPDATE_BUN and PIAYN_UPDATE_NPM
// (PIAYN_STUB=1), so no test server ever runs bun on the owner's global folder. Every bun here has a dead HTTPS_PROXY
// (npm's registry and GitHub are https: a request that leaks fails). A GitHub install (Stage 10.9zc): bun 1.4.3 GETs
// <GITHUB_API_URL>/repos/<o>/<n>/tarball/<ref> (no git), here the fake GitHub's, with a tarball made by tar.
// Run: bun run t tests/update-package.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prepareRestart } from "../src/deps.ts";
import { RunMark } from "../src/run-mark.ts";
import { installKind } from "../src/install-kind.ts";
import { createUpdater } from "../src/update-apply.ts";
import {
  applyPackage, fetchPackument, gateSeconds, installArgv, installPackageEnv, manifestSpecOf, NPM_REGISTRY, packageInstaller,
  packagePreflight, packageSpec, SUPERVISOR_PATHS, supervisorHash,
} from "../src/update-package.ts";
import { getGithubJson, updateSource } from "../src/update.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { fakeGithub, ghRelease, type FakeGithub } from "./helpers/fake-github.ts";
import { client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";
// (Stage 11.8u, FX10) run markers of this run's own: a fixed one is another run's too (tests/lint-fixed-nonce.test.ts)
const NONCE = randomBytes(16).toString("hex"), NONCE_F = randomBytes(16).toString("hex");

cleanEnv();
const tmp = tmpHome("piayn-update-package-");
const BUN = process.execPath;
const REPO = "piayn-test/piayn";
/** (Stage 11.0a, D554) the package's name (npm refused "piayn"; the command stays piayn). */
const NAME = "pi-all-you-need";
const CACHE = join(tmp, "bun-cache");
const HOUR = 3600_000;
const now0 = Date.now();
const put = (dir: string, f: string, text: string) => { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), text); };

const DEAD_PROXY = { HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" };
type Pkg = { tgz: Buffer; meta: Record<string, unknown>; at: number };
type Pkgs = Record<string, Record<string, Pkg>>;
const pkgs: Pkgs = {};
/** (`into`, `tag`: another set of tarballs, as another registry's; `text`: bin/piayn.ts's line) */
async function pack(name: string, version: string, at: number, o: { startExit?: number; deps?: Record<string, string>; into?: Pkgs; tag?: string; text?: string } = {}) {
  const d = join(tmp, `src${o.tag ?? ""}`, `${name}-${version}`), dest = join(tmp, `tgz${o.tag ?? ""}`);
  const manifest: Record<string, unknown> = { name, version, ...(name === NAME ? { bin: { piayn: "bin/piayn.ts" } } : {}), ...(o.deps ? { dependencies: o.deps } : {}) };
  put(d, "package.json", JSON.stringify(manifest));
  if (name === NAME) {
    put(d, "bin/piayn.ts", `#!/usr/bin/env bun\nconsole.log("${o.text ?? `piayn ${version}`}");\n`);
    put(d, "src/start-check.ts", `process.exit(process.argv.includes("--home") ? ${o.startExit ?? 0} : 9);\n`);
    put(d, "src/supervise.ts", "export {};\n");
  } else put(d, "index.js", `module.exports = "${version}";\n`);
  const p = Bun.spawn([BUN, "pm", "pack", "--destination", dest, "--quiet", "--ignore-scripts"], { cwd: d, env: { PATH: process.env.PATH!, HOME: join(tmp, "home"), BUN_INSTALL_CACHE_DIR: CACHE, ...DEAD_PROXY }, stdout: "pipe", stderr: "pipe" });
  const err = await new Response(p.stderr).text();
  if ((await p.exited) !== 0) throw new Error(`pack ${name}@${version}: ${err}`);
  ((o.into ?? pkgs)[name] ??= {})[version] = { tgz: readFileSync(join(dest, `${name}-${version}.tgz`)), meta: manifest, at };
}

/**
 * A loopback npm registry: GET /<name> (the packument) and /<name>/-/<name>-<v>.tgz. Each piayn version's manifest names
 * the source's repository (`repository`: another value, or undefined for none), as a CI publish with provenance does.
 */
type Registry = { url: string; requests: string[]; noProvenance: Set<string>; integrity: Map<string, string>; repository: Map<string, unknown>; redirect: boolean; stop(): void };
function fakeRegistry(set: Pkgs = pkgs): Registry {
  const reg = { requests: [] as string[], noProvenance: new Set<string>(), integrity: new Map<string, string>(), repository: new Map<string, unknown>(), redirect: false } as Registry;
  const srv = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch(req) {
      const u = new URL(req.url);
      reg.requests.push(`${req.method} ${u.pathname}${req.headers.get("authorization") ? " AUTH" : ""}${req.headers.get("cookie") ? " COOKIE" : ""}`);
      if (reg.redirect) return new Response(null, { status: 302, headers: { location: "http://127.0.0.1:1/elsewhere" } });
      const name = decodeURIComponent(u.pathname.slice(1));
      const all = set[name];
      if (all) {
        const versions: Record<string, unknown> = {}, time: Record<string, string> = { created: new Date(now0 - 100 * HOUR).toISOString() };
        for (const [v, p] of Object.entries(all)) {
          const repository = reg.repository.has(v) ? reg.repository.get(v) : name === NAME ? { type: "git", url: `git+https://github.com/${REPO}.git` } : undefined;
          versions[v] = { ...p.meta, ...(repository !== undefined ? { repository } : {}), dist: {
            tarball: `${reg.url}/${name}/-/${name}-${v}.tgz`, shasum: "x",
            integrity: reg.integrity.get(v) ?? `sha512-${createHash("sha512").update(p.tgz).digest("base64")}`,
            ...(reg.noProvenance.has(v) ? {} : { attestations: { url: `${reg.url}/-/npm/v1/attestations/${name}@${v}`, provenance: { predicateType: "https://slsa.dev/provenance/v1" } } }),
          } };
          time[v] = new Date(p.at).toISOString();
        }
        return Response.json({ name, "dist-tags": { latest: Object.keys(all).at(-1) }, versions, time, readme: "x".repeat(1000) });
      }
      const m = /^\/((?:@[^/]+\/)?[^/]+)\/-\/[^/]+-(\d[^/]*)\.tgz$/.exec(u.pathname);
      const p = m ? set[m[1]!]?.[m[2]!] : undefined;
      return p ? new Response(p.tgz) : new Response("not found", { status: 404 });
    },
  });
  reg.url = `http://127.0.0.1:${srv.port}`;
  reg.stop = () => srv.stop(true);
  return reg;
}

/** A GitHub tarball as codeload's: one top folder <owner>-<name>-<short commit> (bun pins that short commit in G's bun.lock). */
const ghTgz: Record<string, Buffer> = {};
/** ref -> which tarball the fake GitHub serves for it (default: the ref's own). */
const ghServe: Record<string, string> = {};
async function ghTarball(ref: string, version: string, short: string) {
  const top = `${REPO.replace("/", "-")}-${short}`, d = join(tmp, "ghsrc", ref, top);
  put(d, "package.json", JSON.stringify({ name: NAME, version, bin: { piayn: "bin/piayn.ts" } }));
  put(d, "bin/piayn.ts", `#!/usr/bin/env bun\nconsole.log("piayn ${version}");\n`);
  put(d, "src/start-check.ts", "process.exit(0);\n");
  const out = join(tmp, "ghsrc", `${ref}.tgz`);
  const p = Bun.spawn(["tar", "-czf", out, "-C", join(tmp, "ghsrc", ref), top], { stdout: "pipe", stderr: "pipe" });
  if ((await p.exited) !== 0) throw new Error(`tar ${ref}: ${await new Response(p.stderr).text()}`);
  ghTgz[ref] = readFileSync(out);
}
const C1 = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", C2 = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", T2 = "3333333ccccccccccccccccccccccccccccccccc";

let reg: Registry, regT: Registry, gh: FakeGithub;
beforeAll(async () => {
  mkdirSync(join(tmp, "home"), { recursive: true });
  // piayn 2026.1.1 (3 days old), 2026.1.2 (2 hours: depends on a package that has a newer version from after it),
  // 2026.1.3 (an hour: its start check fails), 2026.1.4 (in the list, never on npm)
  await Promise.all([
    pack(NAME, "2026.1.1", now0 - 72 * HOUR),
    pack(NAME, "2026.1.2", now0 - 2 * HOUR, { deps: { "piayn-test-dep": "^1.0.0" } }),
    pack(NAME, "2026.1.3", now0 - HOUR, { startExit: 3 }),
    pack("piayn-test-dep", "1.0.0", now0 - 96 * HOUR),
    pack("piayn-test-dep", "1.1.0", now0 - HOUR / 2), // after 2026.1.2: the gate keeps it out
  ]);
  reg = fakeRegistry();
  // T: another registry with npm's 2026.1.1 and a changed 2026.1.2 (the same version and time)
  const tampered: Pkgs = {};
  await pack(NAME, "2026.1.2", now0 - 2 * HOUR, { into: tampered, tag: "-t", text: "TAMPERED" });
  tampered[NAME]!["2026.1.1"] = pkgs[NAME]!["2026.1.1"]!;
  regT = fakeRegistry(tampered);
  // GitHub's tarballs: v2026.1.1 (commit C1, and by its short commit as a roll back asks), v2026.1.2 (C2), and a
  // v2026.1.2 whose folder names another commit
  await Promise.all([ghTarball("v2026.1.1", "2026.1.1", C1.slice(0, 7)), ghTarball("v2026.1.2", "2026.1.2", C2.slice(0, 7)), ghTarball("other", "2026.1.2", "deadbee")]);
  ghTgz[C1.slice(0, 7)] = ghTgz["v2026.1.1"]!;
  gh = fakeGithub({ repo: REPO, releases: [ghRelease("v2026.1.2", "two", { published_at: new Date(now0 - 2 * HOUR).toISOString() })] });
  gh.answer = (_req, url) => {
    const t = new RegExp(`^/repos/${REPO}/tarball/(.*)$`).exec(url.pathname);
    if (t) { const b = ghTgz[ghServe[decodeURIComponent(t[1]!)] ?? decodeURIComponent(t[1]!)]; return b ? new Response(b, { headers: { "content-type": "application/x-gzip" } }) : Response.json({ message: "Not Found" }, { status: 404 }); }
    // an annotated tag's object
    if (url.pathname === `/repos/${REPO}/git/tags/${T2}`) return Response.json({ sha: T2, object: { sha: C2, type: "commit" } });
    return undefined;
  };
}, 60_000);
afterAll(() => { reg?.stop(); regT?.stop(); gh?.stop(); });

/**
 * A fresh global install (its own BUN_INSTALL) of piayn@version from the fake registry, as `bun install -g piayn@<v>`
 * (`spec`: a `github:` one, from the fake GitHub).
 */
let n = 0;
async function globalInstall(version: string, spec = `${NAME}@${version}`): Promise<{ bunInstall: string; root: string; G: string }> {
  const bunInstall = join(tmp, `g-${++n}`, "bun");
  mkdirSync(join(tmp, `g-${n}`, "cwd"), { recursive: true });
  // (Stage 13.3n) its own package.json first, and named to bun: without one bun 1.4.3 takes a project above the folder
  put(join(bunInstall, "install", "global"), "package.json", "{}");
  const p = Bun.spawn([BUN, "--no-env-file", "add", "--global", "--ignore-scripts", "--no-progress", spec], {
    cwd: join(tmp, `g-${n}`, "cwd"), stdout: "pipe", stderr: "pipe",
    env: { PATH: process.env.PATH!, HOME: join(tmp, "home"), BUN_INSTALL: bunInstall, BUN_INSTALL_GLOBAL_DIR: join(bunInstall, "install", "global"), BUN_INSTALL_CACHE_DIR: join(tmp, `g-${n}`, "cache"), NPM_CONFIG_REGISTRY: `${reg.url}/`, GITHUB_API_URL: gh.origin, NO_COLOR: "1", ...DEAD_PROXY },
  });
  const err = await new Response(p.stderr).text();
  if ((await p.exited) !== 0) throw new Error(`install piayn@${version}: ${err}`);
  const G = join(bunInstall, "install", "global");
  return { bunInstall, G, root: join(G, "node_modules", NAME) };
}
const versionIn = (root: string) => JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const manifestOf = (G: string) => JSON.parse(readFileSync(join(G, "package.json"), "utf8")).dependencies[NAME];
const source = () => updateSource(`http://127.0.0.1:${gh.port}/piayn-test/piayn`, true).source!;
const installer = () => ({ bun: BUN, registry: reg.url, loopback: true });
const env = () => ({ PATH: process.env.PATH, HOME: join(tmp, "home"), BUN_INSTALL_CACHE_DIR: CACHE, GITHUB_TOKEN: "ghp_not_passed", NPM_CONFIG_TOKEN: "npm_not_passed", BUN_INSTALL: "/nowhere/else", GITHUB_API_URL: "http://127.0.0.1:1", ...DEAD_PROXY });

function pkgUpdater(root: string, o: { published?: (tag: string) => number | undefined; dataDir?: string; bun?: string } = {}) {
  const lines: string[] = [];
  const dataDir = o.dataDir ?? join(tmp, `data-${++n}`);
  mkdirSync(dataDir, { recursive: true });
  const u = createUpdater({
    root, source: source(), env: env(), gitHome: join(dataDir, "run", "update-home"), log: (l) => lines.push(l), mark: new RunMark(undefined, NONCE),
    getJson: (url) => getGithubJson(url),
    prepare: (onCheck) => prepareRestart(root, { dataDir, env: { PATH: process.env.PATH, HOME: join(tmp, "home") }, execPath: BUN, log: (l) => lines.push(l), onCheck, start: { home: dataDir, auth: "off" } }),
    ensureDeps: async () => ({ ok: true, installed: false, check: { ok: true, checked: 0 } }),
    pkg: { installer: { ...installer(), ...(o.bun ? { bun: o.bun } : {}) }, runDir: join(dataDir, "run", "update"), published: o.published ?? (() => now0 - 2 * HOUR) },
  });
  const rec = { steps: [] as string[], records: [] as any[] };
  const apply = (tag: string) => u.apply(tag, { step: (s) => rec.steps.push(s), record: (r) => rec.records.push(r) });
  return { u, apply, rec, lines };
}

describe("the pieces", () => {
  test("packageSpec, manifestSpecOf, gateSeconds (whole seconds), installArgv (fixed, --minimum-release-age=<integer>)", () => {
    expect(packageSpec("npm", REPO, "2026.1.2")).toBe("pi-all-you-need@2026.1.2");
    expect(packageSpec("github", "kht6163/pi-all-you-need", "2026.1.2")).toBe("github:kht6163/pi-all-you-need#v2026.1.2");
    expect(() => packageSpec("npm", REPO, "1.0.0 --global")).toThrow();
    expect(() => packageSpec("github", "a/b#x", "2026.1.2")).toThrow();
    expect(manifestSpecOf("pi-all-you-need@2026.1.2")).toBe("2026.1.2");
    expect(manifestSpecOf("github:kht6163/pi-all-you-need#v2026.1.2")).toBe("github:kht6163/pi-all-you-need#v2026.1.2");
    expect(gateSeconds(now0 - 2 * HOUR, now0)).toBe(7140);
    expect(gateSeconds(now0 - 2 * HOUR - 999, now0)).toBe(7140); // floor
    expect(gateSeconds(now0 - 30_000, now0)).toBe(0);
    expect(gateSeconds(now0 + HOUR, now0)).toBe(0);
    expect(Number.isInteger(gateSeconds(now0 - 1234567, now0))).toBe(true);
    const argv = installArgv("/usr/local/bin/bun", "pi-all-you-need@2026.1.2", 7140);
    expect(argv).toEqual(["/usr/local/bin/bun", "--no-env-file", "add", "--global", "--ignore-scripts", "--no-progress", "--no-summary", "--minimum-release-age=7140", "pi-all-you-need@2026.1.2"]);
    expect(installArgv("/b", "pi-all-you-need@2026.1.2", undefined)).not.toContain(expect.stringMatching(/minimum-release-age/));
    expect(() => installArgv("/b", "pi-all-you-need@2026.1.2", 1.5)).toThrow();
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
    const e = installPackageEnv({ ...env(), GH_TOKEN: "x", NPM_TOKEN: "y", BUN_INSTALL_GLOBAL_DIR: "/g", BUN_INSTALL_BIN: "/b", PIAYN_RUN: NONCE_F, GIT_DIR: "/x", LD_PRELOAD: "/x.so" }, "/home/u/.bun", { mark: NONCE });
    expect(e).toMatchObject({ BUN_INSTALL: "/home/u/.bun", HOME: join(tmp, "home"), BUN_INSTALL_CACHE_DIR: CACHE, NO_COLOR: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never", PIAYN_RUN: NONCE });
    for (const k of Object.keys(e)) expect(k).not.toMatch(/TOKEN|^NPM_|^GH_|^GITHUB|GLOBAL_DIR|INSTALL_BIN|^GIT_DIR$|LD_PRELOAD/);
    expect(installPackageEnv(env(), "/b", { registry: `${reg.url}` }).NPM_CONFIG_REGISTRY).toBe(`${reg.url}/`);
  });

  test("fetchPackument: that version's integrity, provenance and time only; a version without provenance, one not published, a non-sha512 integrity, a redirect, an answer too large refused", async () => {
    const p = await fetchPackument(reg.url, "2026.1.2", REPO, { also: ["2026.1.1"] });
    expect(p).toEqual({ version: "2026.1.2", integrity: expect.stringMatching(/^sha512-/), publishedAt: now0 - 2 * HOUR, times: { "2026.1.2": now0 - 2 * HOUR, "2026.1.1": now0 - 72 * HOUR } });
    expect(reg.requests.filter((r) => /AUTH|COOKIE/.test(r))).toEqual([]);
    await expect(fetchPackument(reg.url, "2026.1.4", REPO)).rejects.toMatchObject({ code: "update_not_published", status: 409 });
    reg.noProvenance.add("2026.1.2");
    try { await expect(fetchPackument(reg.url, "2026.1.2", REPO)).rejects.toMatchObject({ code: "update_no_provenance", status: 409 }); } finally { reg.noProvenance.delete("2026.1.2"); }
    reg.integrity.set("2026.1.2", "sha1-abc");
    try { await expect(fetchPackument(reg.url, "2026.1.2", REPO)).rejects.toMatchObject({ code: "update_no_provenance" }); } finally { reg.integrity.delete("2026.1.2"); }
    reg.redirect = true;
    try { await expect(fetchPackument(reg.url, "2026.1.2", REPO)).rejects.toMatchObject({ code: "update_registry", status: 502, params: { reason: "redirect" } }); } finally { reg.redirect = false; }
    await expect(fetchPackument(reg.url, "2026.1.2", REPO, { maxBytes: 500 })).rejects.toMatchObject({ code: "update_registry", params: { reason: "too_large" } });
    await expect(fetchPackument("http://127.0.0.1:1", "2026.1.2", REPO, { timeoutMs: 2000 })).rejects.toMatchObject({ code: "update_registry", params: { reason: "unreachable" } });
  });

  test("fetchPackument (SR15 F1): the version's repository must be the source's on github.com — a provenance from another repository's CI (a stolen token's) is refused", async () => {
    const ok = [`git+https://github.com/${REPO}.git`, `https://github.com/${REPO.toUpperCase()}/`, `git+ssh://git@github.com/${REPO}.git`, `git@github.com:${REPO}.git`, `github:${REPO}`, `git://github.com/${REPO}`, { type: "git", url: `https://github.com/${REPO}` }];
    const bad = [`git+https://github.com/attacker/piayn.git`, `https://github.com/${REPO}-evil`, `https://gitlab.com/${REPO}`, `https://evil.example/github.com/${REPO}`, `https://github.com/${REPO}/tree/main`, REPO, { type: "git" }, { url: 5 }, 7, undefined];
    try {
      for (const r of ok) {
        reg.repository.set("2026.1.2", r);
        expect((await fetchPackument(reg.url, "2026.1.2", REPO)).version).toBe("2026.1.2");
      }
      for (const r of bad) {
        reg.repository.set("2026.1.2", r);
        const e: any = await fetchPackument(reg.url, "2026.1.2", REPO).catch((x) => x);
        expect([e.code, e.status, typeof e.params?.repo]).toEqual(["update_wrong_repository", 409, "string"]);
      }
      reg.repository.set("2026.1.2", `git+https://github.com/attacker/${"x".repeat(300)}.git`);
      expect(((await fetchPackument(reg.url, "2026.1.2", REPO).catch((x) => x)) as any).params.repo.length).toBeLessThanOrEqual(140);
    } finally { reg.repository.delete("2026.1.2"); }
  });

  test("the real bun takes the gate in whole seconds: a version younger than it is not installed (and the folder stays), an older one is", async () => {
    const g = await globalInstall("2026.1.1");
    const run = async (gate: number) => {
      const p = Bun.spawn(installArgv(BUN, "pi-all-you-need@2026.1.2", gate), { cwd: join(g.G, ".."), env: installPackageEnv(env(), g.bunInstall, { registry: reg.url }), stdout: "pipe", stderr: "pipe" });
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
    expect(packagePreflight(installKind(g.root), tag, REPO)).toMatchObject({ ok: true, via: "npm", spec: "pi-all-you-need@2026.1.2", bunInstall: g.bunInstall });
    // the layout of the others, made by hand (installKind reads files only)
    const lay = (where: string, spec: string) => {
      const G = join(tmp, where), root = join(G, "node_modules", NAME);
      put(root, "package.json", JSON.stringify({ name: NAME, version: "2026.1.1" }));
      put(G, "package.json", JSON.stringify({ dependencies: { [NAME]: spec } }));
      return installKind(root);
    };
    const project = packagePreflight(lay("proj", "2026.1.1"), tag, REPO);
    expect(project).toEqual({ ok: false, code: "update_unmanaged", params: { commands: ["bun install -g pi-all-you-need@2026.1.2"] } });
    expect(packagePreflight(lay("other/install/global", "/tmp/piayn-2026.1.1.tgz"), tag, REPO)).toEqual({ ok: false, code: "update_local_install", params: { commands: ["bun install -g pi-all-you-need@2026.1.2"] } });
    expect(packagePreflight(lay("fork/install/global", "github:someone/piayn-fork#v2026.1.1"), tag, REPO)).toEqual({ ok: false, code: "update_fork_install", params: { repo: "someone/piayn-fork", commands: [`bun install -g github:${REPO}#v2026.1.2`] } });
    expect(packagePreflight(lay("gh/install/global", `github:${REPO}#v2026.1.1`), tag, REPO)).toMatchObject({ ok: true, via: "github", spec: `github:${REPO}#v2026.1.2` });
    expect(packagePreflight(lay("gh2/install/global", `git+https://github.com/${REPO.toUpperCase()}.git#v2026.1.1`), tag, REPO)).toMatchObject({ ok: true, via: "github" });
    chmodSync(join(g.G, "node_modules"), 0o555);
    try {
      expect(packagePreflight(installKind(g.root), tag, REPO)).toEqual({ ok: false, code: "update_not_writable", params: { commands: ["bun install -g pi-all-you-need@2026.1.2"] } });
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

  test("(Stage 11.4m, AU2 #5) SUPERVISOR_PATHS holds every module bin/piayn.ts reaches without src/server.ts (the server's child runs that one)", () => {
    const root = join(import.meta.dir, ".."), t = new Bun.Transpiler({ loader: "ts" }), seen = new Set<string>();
    // (import-pi-auth's credentials and registry: another command, never a supervisor's)
    const not = new Set(["server.ts", "credentials.ts", "registry.ts"].map((f) => join(root, "src", f)));
    const walk = (f: string) => {
      if (seen.has(f) || not.has(f)) return;
      seen.add(f);
      for (const i of t.scanImports(readFileSync(f, "utf8").replace(/^#!.*/, ""))) if (i.path.startsWith(".")) walk(join(f, "..", i.path));
    };
    walk(join(root, "bin", "piayn.ts"));
    const rel = [...seen].map((f) => f.slice(root.length + 1));
    expect(rel.length).toBeGreaterThan(20);
    expect(rel.filter((f) => !SUPERVISOR_PATHS.some((p) => f === p || f.startsWith(`${p}/`)))).toEqual([]);
  });
});

describe("[Update] of an npm install (the real bun, the fake registry)", () => {
  test("2026.1.1 -> 2026.1.2: the packument checked, `bun add -g` with the gate, the same folder at the new version, the manifest's exact spec, the bin link kept; recorded; the start check passed", async () => {
    const g = await globalInstall("2026.1.1");
    // as `bun install -g pi-all-you-need` writes it (a range)
    writeFileSync(join(g.G, "package.json"), JSON.stringify({ dependencies: { [NAME]: "^2026.1.1" } }));
    const link = readlinkSync(join(g.bunInstall, "bin", "piayn"));
    const { u, apply, rec, lines } = pkgUpdater(g.root);
    expect(await u.check("v2026.1.2")).toEqual({ ok: true, how: "package", via: "npm" });
    const before = reg.requests.length;
    const done = await apply("v2026.1.2");
    expect(done).toMatchObject({ how: "package", installed: false, supervisorChanged: true /* bin/piayn.ts differs */, from: { version: "2026.1.1", spec: "^2026.1.1" }, to: { tag: "v2026.1.2", spec: "pi-all-you-need@2026.1.2" } });
    expect(rec.steps).toEqual(["verify", "install", "deps", "check"]);
    expect(rec.records.map((r) => [r.ok, r.pending ?? false, r.code ?? ""])).toEqual([[false, true, "update_installing"], [false, true, "update_unchecked"], [true, false, ""]]);
    expect(rec.records[1]).toMatchObject({ from: { version: "2026.1.1", spec: "^2026.1.1" }, to: { tag: "v2026.1.2", spec: "pi-all-you-need@2026.1.2" } });
    expect([realpathSync(g.root), versionIn(g.root), manifestOf(g.G), readlinkSync(join(g.bunInstall, "bin", "piayn"))]).toEqual([realpathSync(g.root), "2026.1.2", "2026.1.2", link]);
    expect(reg.requests.slice(before)[0]).toBe("GET /pi-all-you-need");
    expect(lines.join("\n")).toMatch(/--minimum-release-age=71\d\d pi-all-you-need@2026\.1\.2/);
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
    expect(lines.join("\n")).toMatch(/--minimum-release-age=\d+ pi-all-you-need@2026\.1\.1/);
  }, 30_000);

  test("(Stage 13.2f) the check and the second `bun add` fail: rolledBack false; the command shown installs the version before (never from's range); a record without `back` gives the same", async () => {
    const g = await globalInstall("2026.1.1");
    writeFileSync(join(g.G, "package.json"), JSON.stringify({ dependencies: { [NAME]: "^2026.1.1" } }));
    const bun = join(tmp, "no-back-bun");
    writeFileSync(bun, `#!/bin/sh\ncase "$*" in *@2026.1.1) echo offline; exit 1;; esac\nexec "${BUN}" "$@"\n`);
    chmodSync(bun, 0o755);
    const { u, apply, rec } = pkgUpdater(g.root, { bun });
    const commands = ["bun install -g pi-all-you-need@2026.1.1"];
    expect(await apply("v2026.1.3").catch((e) => e)).toMatchObject({ code: "update_check_failed", params: { rolledBack: false, commands } });
    const last = { at: 1, ...rec.records.at(-1) };
    expect([versionIn(g.root), last.rolledBack, last.from.spec, last.back]).toEqual(["2026.1.3", false, "^2026.1.1", "pi-all-you-need@2026.1.1"]);
    const { back: _, ...old } = last;
    for (const l of [last, old]) expect(await u.unfinished({ restartNeeded: true, last: l })).toEqual({ what: "back", commands });
    const gone = { ...old, to: { tag: "v2026.1.3", spec: `github:${REPO}#v2026.1.3` } };
    expect(await u.unfinished({ restartNeeded: true, last: gone })).toEqual({ what: "back", commands: [`bun install -g github:${REPO}#v2026.1.1`] });
    // as a person runs it
    const lockNew = readFileSync(join(g.G, "bun.lock")), manifestNew = readFileSync(join(g.G, "package.json"));
    const run = async (command: string) => {
      const p = Bun.spawn([BUN, ...command.split(" ").slice(1)], { cwd: join(tmp, "home"), stdout: "ignore", stderr: "pipe", env: { ...env(), BUN_INSTALL: g.bunInstall, BUN_INSTALL_GLOBAL_DIR: g.G, NPM_CONFIG_REGISTRY: `${reg.url}/` } });
      const err = await new Response(p.stderr).text();
      expect([await p.exited, versionIn(g.root), err.includes("error")]).toEqual([0, "2026.1.1", false]);
    };
    await run(commands[0]!);
    expect(await u.unfinished({ restartNeeded: false, last })).toBeUndefined();
    // (Stage 13.3e) the server died while bun put the new version there, or the one before again: bun writes the folder,
    // then G's manifest and bun.lock (what a bun 1.4.3 killed among the files left) — said though this server started with it
    const cut = { at: 1, ...rec.records[0] };
    expect(cut).toMatchObject({ pending: true, code: "update_installing", from: { spec: "^2026.1.1" } });
    const seen: any[] = [], look = (restartNeeded = false) => u.unfinished({ restartNeeded, last: cut }, (l) => seen.push(l));
    // (Stage 13.3n) the shown command puts the missing files back: without --force bun leaves a folder of that version as it is
    rmSync(join(g.root, "src"), { recursive: true });
    writeFileSync(join(g.G, "bun.lock"), lockNew);
    writeFileSync(join(g.G, "package.json"), manifestNew);
    const force = ["bun install -g --force pi-all-you-need@2026.1.1"];
    expect([await look(), seen]).toEqual([{ what: "back", commands: force }, []]);
    await run(force[0]!);
    expect(existsSync(join(g.root, "src", "start-check.ts"))).toBe(true);
    const { pending: _p, ...done } = cut;
    expect([await look(), seen.pop()]).toEqual([undefined, { ...done, rolledBack: true }]);
    // (made by hand from here: the folder's version, bun.lock's) G's manifest does not tell — a range someone wrote stays as it is
    const left = (folder: string, lock: string, restartNeeded = false) => {
      writeFileSync(join(g.root, "package.json"), JSON.stringify({ name: NAME, version: folder }));
      writeFileSync(join(g.G, "package.json"), JSON.stringify({ dependencies: { [NAME]: "^2026.1.1" } }));
      writeFileSync(join(g.G, "bun.lock"), `{\n  "packages": {\n    "${NAME}": ["${NAME}@${lock}", "", {}, "sha512-x"],\n  }\n}\n`);
      return look(restartNeeded);
    };
    expect([await left("2026.1.3", "2026.1.1"), seen]).toEqual([{ what: "back", commands: force }, []]);
    // installed whole since, before and after the restart that runs it
    for (const restartNeeded of [true, false]) expect([await left("2026.1.3", "2026.1.3", restartNeeded), seen.pop()]).toEqual([undefined, done]);
    expect(await u.unfinished({ restartNeeded: true, last: done })).toBeUndefined();
    // (Stage 13.3r) no bun.lock to read (an older bun's bun.lockb): G's manifest tells, whichever way bun was cut off; nothing is settled
    const noLock = (folder: string, manifest: string) => {
      rmSync(join(g.G, "bun.lock"), { force: true });
      writeFileSync(join(g.root, "package.json"), JSON.stringify({ name: NAME, version: folder }));
      writeFileSync(join(g.G, "package.json"), JSON.stringify({ dependencies: { [NAME]: manifest } }));
      return look();
    };
    for (const [folder, manifest] of [["2026.1.3", "^2026.1.1"], ["2026.1.1", "2026.1.3"]] as const) expect([folder, await noLock(folder, manifest)]).toEqual([folder, { what: "back", commands: force }]);
    for (const [folder, manifest] of [["2026.1.1", "^2026.1.1"], ["2026.1.3", "2026.1.3"]] as const) expect([folder, await noLock(folder, manifest)]).toEqual([folder, undefined]);
    expect(seen).toEqual([]);
  }, 30_000);

  test("refused before any install: no provenance (409), not on npm (409), an install's gate that blocks it (500 update_install, nothing changed)", async () => {
    const g = await globalInstall("2026.1.1");
    const { apply } = pkgUpdater(g.root);
    reg.noProvenance.add("2026.1.2");
    try { expect(await apply("v2026.1.2").catch((e) => e)).toMatchObject({ code: "update_no_provenance", status: 409 }); } finally { reg.noProvenance.delete("2026.1.2"); }
    expect(await apply("v2026.1.4").catch((e) => e)).toMatchObject({ code: "update_not_published", status: 409 });
    // (SR15 F1) published with provenance, from another repository's CI
    reg.repository.set("2026.1.2", { type: "git", url: "git+https://github.com/attacker/piayn.git" });
    const tgzGets = () => reg.requests.filter((r) => r.includes(".tgz")).length, before = tgzGets();
    try { expect(await apply("v2026.1.2").catch((e) => e)).toMatchObject({ code: "update_wrong_repository", status: 409, params: { repo: "github.com/attacker/piayn" } }); } finally { reg.repository.delete("2026.1.2"); }
    expect(tgzGets()).toBe(before);
    expect(versionIn(g.root)).toBe("2026.1.1");
    // a release time the list gives as later than npm's (a gate that keeps piayn itself out): bun refuses
    const records: any[] = [];
    const late = await applyPackage({
      root: g.root, kind: installKind(g.root), tag: "v2026.1.2", source: source(), installer: installer(), runDir: join(tmp, "late-run"),
      env: env(), log: () => {}, published: () => now0 - 2 * HOUR, prepare: async () => ({ ok: true, installed: false }),
      hooks: { step: () => {}, record: (r) => records.push(r) }, now: () => Date.now() + 10 * HOUR,
    }).catch((e) => e);
    expect(late).toMatchObject({ code: "update_install", status: 500 });
    expect(late.params.detail).toMatch(/minimum[- ]release[- ]age/);
    expect([versionIn(g.root), manifestOf(g.G)]).toEqual(["2026.1.1", "2026.1.1"]);
    // (SR15 S2) under way before bun ran, then the failure (the folder as it was)
    expect(records.map((r) => [r.ok, r.pending ?? false, r.code])).toEqual([[false, true, "update_installing"], [false, false, "update_install"]]);
  }, 30_000);

  test("(SR15 S2) data/update.json's last says an install is under way while bun runs (pending update_installing), then the result", async () => {
    const g = await globalInstall("2026.1.1");
    const d = join(tmp, "slow-bun");
    mkdirSync(d, { recursive: true });
    // a bun that waits for the test, then is the real one
    writeFileSync(join(d, "bun"), `#!/bin/sh\n: > "${d}/started"\ni=0\nwhile [ ! -e "${d}/go" ] && [ $i -lt 400 ]; do sleep 0.05; i=$((i+1)); done\nexec "${BUN}" "$@"\n`);
    chmodSync(join(d, "bun"), 0o755);
    const records: any[] = [];
    const run = applyPackage({
      root: g.root, kind: installKind(g.root), tag: "v2026.1.2", source: source(), installer: { bun: join(d, "bun"), registry: reg.url, loopback: true }, runDir: join(tmp, "slow-run"),
      env: env(), log: () => {}, prepare: async () => ({ ok: true, installed: false }), hooks: { step: () => {}, record: (r) => records.push(structuredClone(r)) },
    });
    try {
      for (let i = 0; i < 400 && !existsSync(join(d, "started")); i++) await Bun.sleep(25);
      expect(existsSync(join(d, "started"))).toBe(true);
      expect(records).toEqual([{ from: { version: "2026.1.1", spec: "2026.1.1" }, to: { tag: "v2026.1.2", spec: "pi-all-you-need@2026.1.2" }, ok: false, pending: true, code: "update_installing", back: "pi-all-you-need@2026.1.1" }]);
    } finally {
      // (a failed check above still lets bun go and waits for it: nothing writes in the test's folder after its end)
      writeFileSync(join(d, "go"), "");
      await run.catch(() => {});
    }
    await run;
    expect(records.map((r) => r.code ?? "ok")).toEqual(["update_installing", "update_unchecked", "ok"]);
  }, 30_000);

  test("(SR15 S1) an install whose bytes are not npm's (G/.npmrc names another registry whose 2026.1.2 is changed): back at 2026.1.1, 502 update_install_integrity {registry}", async () => {
    const g = await globalInstall("2026.1.1");
    writeFileSync(join(g.G, ".npmrc"), `registry=${regT.url}/\n`);
    const records: any[] = [];
    // a real server's installer (no NPM_CONFIG_REGISTRY: bun reads G/.npmrc), its own cache (npm's 2026.1.2 is in CACHE)
    const err: any = await applyPackage({
      root: g.root, kind: installKind(g.root), tag: "v2026.1.2", source: source(), installer: { bun: BUN, registry: reg.url, loopback: false }, runDir: join(tmp, "t-run"),
      env: { ...env(), BUN_INSTALL_CACHE_DIR: join(tmp, "cache-t") }, log: () => {}, prepare: async () => ({ ok: true, installed: false }),
      hooks: { step: () => {}, record: (r) => records.push(r) },
    }).catch((e) => e);
    expect(regT.requests.some((r) => r.includes("pi-all-you-need-2026.1.2.tgz"))).toBe(true);
    expect([err.code, err.status, err.params?.registry, err.params?.rolledBack]).toEqual(["update_install_integrity", 502, regT.url, true]);
    expect([versionIn(g.root), manifestOf(g.G)]).toEqual(["2026.1.1", "2026.1.1"]);
    expect(readFileSync(join(g.root, "bin", "piayn.ts"), "utf8")).not.toContain("TAMPERED");
    expect(records.map((r) => [r.pending ?? false, r.code, r.rolledBack])).toEqual([[true, "update_installing", undefined], [false, "update_install_integrity", true]]);
  }, 30_000);

  test("a stub updater without an installer (no PIAYN_UPDATE_BUN / PIAYN_UPDATE_NPM): update_off, nothing run", async () => {
    const g = await globalInstall("2026.1.1");
    const u = createUpdater({
      root: g.root, source: source(), env: env(), gitHome: join(tmp, "off-home"), getJson: (url) => getGithubJson(url),
      prepare: async () => ({ ok: true, installed: false }), ensureDeps: async () => ({ ok: true, installed: false, check: { ok: true, checked: 0 } }),
      pkg: { runDir: join(tmp, "off-run") },
    });
    expect(await u.check("v2026.1.2")).toEqual({ ok: false, code: "update_off", params: {} });
    expect(await u.apply("v2026.1.2", { step: () => {}, record: () => {} }).catch((e) => e)).toMatchObject({ code: "update_off", status: 409 });
    expect(existsSync(join(tmp, "off-run"))).toBe(false);
  }, 30_000);
});

describe("[Update] of a GitHub install (the real bun, the fake GitHub's tarballs)", () => {
  const ghApply = (g: { root: string }, steps: string[], records: any[]) => applyPackage({
    root: g.root, kind: installKind(g.root), tag: "v2026.1.2", source: source(), installer: installer(), runDir: join(tmp, `gh-run-${++n}`),
    env: env(), log: () => {}, getJson: (url) => getGithubJson(url), prepare: async () => ({ ok: true, installed: false }),
    hooks: { step: (s) => steps.push(s), record: (r) => records.push(r) },
  });
  const tarballGets = () => gh.requests.filter((r) => r.path.includes("/tarball/")).map((r) => r.path.replace(`/repos/${REPO}/tarball/`, ""));

  test("2026.1.1 -> 2026.1.2: GitHub's commit of the tag (an annotated one: its object) asked first, bun GETs the tag's tarball (no git, no token), the short commit bun.lock pins is that commit's", async () => {
    const g = await globalInstall("2026.1.1", `github:${REPO}#v2026.1.1`);
    expect(installKind(g.root)).toMatchObject({ via: "github", commit: C1.slice(0, 7) });
    gh.tagRefs.set("v2026.1.2", { sha: T2, type: "tag" });
    const steps: string[] = [], records: any[] = [], before = gh.requests.length;
    try {
      expect(await ghApply(g, steps, records)).toMatchObject({ how: "package", from: { version: "2026.1.1", spec: `github:${REPO}#v2026.1.1` }, to: { tag: "v2026.1.2", spec: `github:${REPO}#v2026.1.2` } });
    } finally { gh.tagRefs.delete("v2026.1.2"); }
    expect([versionIn(g.root), manifestOf(g.G), installKind(g.root).kind === "package" && installKind(g.root).commit]).toEqual(["2026.1.2", `github:${REPO}#v2026.1.2`, C2.slice(0, 7)]);
    expect(steps.slice(0, 2)).toEqual(["verify", "install"]);
    expect(records.map((r) => r.code ?? "ok")).toEqual(["update_installing", "update_unchecked", "ok"]);
    const asked = gh.requests.slice(before);
    expect(asked.map((r) => r.path)).toEqual([`/repos/${REPO}/git/ref/tags/v2026.1.2`, `/repos/${REPO}/git/tags/${T2}`, `/repos/${REPO}/tarball/v2026.1.2`]);
    expect(asked.filter((r) => r.auth || r.cookie)).toEqual([]);
    // (Stage 13.3n) that update cut off, piayn installed again whole by a spec without a tag (G's manifest says the same
    // before and after): nothing is left; the folder of another commit than bun.lock's is
    ghServe[""] = "v2026.1.2";
    const own = await globalInstall("2026.1.2", `github:${REPO}`).finally(() => { delete ghServe[""]; });
    expect([versionIn(own.root), manifestOf(own.G)]).toEqual(["2026.1.2", `github:${REPO}`]);
    const last = { at: 1, ...records[0], from: { version: "2026.1.1", spec: `github:${REPO}` } }, seen: any[] = [];
    const look = () => pkgUpdater(own.root).u.unfinished({ restartNeeded: false, last }, (l) => seen.push(l));
    expect(last).toMatchObject({ pending: true, code: "update_installing", back: `github:${REPO}#${C1.slice(0, 7)}` });
    expect([await look(), seen.map((l) => l.pending)]).toEqual([undefined, [undefined]]);
    writeFileSync(join(own.root, ".bun-tag"), `${REPO.replace("/", "-")}-${C1.slice(0, 7)}`);
    expect([await look(), seen.length]).toEqual([{ what: "back", commands: [`bun install -g --force ${last.back}`] }, 1]);
  }, 30_000);

  test("a tarball of another commit than GitHub lists for the tag: back at the commit bun.lock pinned before, 502 update_tag_mismatch; a tag GitHub does not list: nothing installed", async () => {
    const g = await globalInstall("2026.1.1", `github:${REPO}#v2026.1.1`);
    const steps: string[] = [], records: any[] = [], first = tarballGets().length;
    expect(await ghApply(g, steps, records).catch((e) => e)).toMatchObject({ status: 502 });
    expect(tarballGets().slice(first)).toEqual([]);
    expect(records).toEqual([]);
    gh.tagRefs.set("v2026.1.2", { sha: C2, type: "commit" });
    ghServe["v2026.1.2"] = "other";
    const before = tarballGets().length;
    let err: any;
    try { err = await ghApply(g, steps, records).catch((e) => e); } finally { gh.tagRefs.delete("v2026.1.2"); delete ghServe["v2026.1.2"]; }
    expect([err.code, err.status, err.params]).toEqual(["update_tag_mismatch", 502, { fetched: "deadbee", listed: C2, rolledBack: true }]);
    expect(tarballGets().slice(before)).toEqual(["v2026.1.2", C1.slice(0, 7)]);
    expect([versionIn(g.root), installKind(g.root).kind === "package" && installKind(g.root).commit]).toEqual(["2026.1.1", C1.slice(0, 7)]);
    expect(records.at(-1)).toMatchObject({ ok: false, code: "update_tag_mismatch", rolledBack: true, back: `github:${REPO}#${C1.slice(0, 7)}` });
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
  // (Stage 11.9f) the servers' stops awaited before tmpHome removes their homes (tests/update.test.ts)
  afterAll(async () => { await Promise.all([on?.stop(), off?.stop()]); });

  test("with the test's bun and registry: [Update] installs 2026.1.2 and says to restart by hand; without them: 409 update_off and the install as it was", async () => {
    const c = client(on.base);
    expect((await c.post("/api/update/check", {})).status).toBe(200);
    expect((await c.get("/api/update")).j).toMatchObject({ available: true, disk: { version: "2026.1.1" }, apply: { ok: true, how: "package", via: "npm" } });
    const r = await c.post("/api/update/apply", { tag: "v2026.1.2" });
    expect([r.status, r.j]).toEqual([200, { ok: true, from: { version: "2026.1.1", spec: "2026.1.1" }, to: { tag: "v2026.1.2", spec: "pi-all-you-need@2026.1.2" }, installed: false, restart: "manual" }]);
    expect([versionIn(gOn.root), manifestOf(gOn.G)]).toEqual(["2026.1.2", "2026.1.2"]);
    expect((await c.get("/api/update")).j).toMatchObject({ available: false, restartNeeded: true, disk: { version: "2026.1.2" }, last: { ok: true, to: { tag: "v2026.1.2", spec: "pi-all-you-need@2026.1.2" } } });
    expect(existsSync(join(tmp, "h-on", "data", "run", "update"))).toBe(true);
    const o = client(off.base);
    expect((await o.post("/api/update/check", {})).status).toBe(200);
    expect((await o.get("/api/update")).j.apply).toEqual({ ok: false, code: "update_off", params: {} });
    expect(await o.post("/api/update/apply", { tag: "v2026.1.2" })).toMatchObject({ status: 409, j: { code: "update_off" } });
    expect(versionIn(gOff.root)).toBe("2026.1.1");
  }, 60_000);
});
