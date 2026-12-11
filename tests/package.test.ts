// related: whole-tree bin/ src/ web/ public/ vendor/
// (Stage 10.9s, D550) piayn as a bun global package (`bun install -g pi-all-you-need` / `github:kht6163/pi-all-you-need`): what
// `bun pm pack` puts in the tarball (what the runtime reads, nothing else), package.json's shape (no lifecycle script,
// exact dependencies, engines), and a start from a global install's layout without the network (the design's E20): the
// tarball unpacked at <t>/bun/install/global/node_modules/pi-all-you-need (Stage 11.0a, D554: the package's name), this checkout's node_modules entries linked beside it
// (bun hoists piayn's dependencies there), the global package.json naming its spec. Never the real ~/.bun, npm or a
// registry: the pack goes to a temporary folder, nothing is installed with bun.
// Run: bun run t tests/package.test.ts
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { join, relative } from "node:path";
import { VENDOR_PUBLIC } from "../src/vendor.ts";
import { buildWeb } from "../src/web-build.ts";
import { cleanEnv, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { spawnServe } from "./helpers/server.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-package-");
const PKG = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const LIFECYCLE = ["preinstall", "install", "postinstall", "prepare", "preprepare", "postprepare", "prepack", "postpack", "prepublish", "prepublishOnly", "publish", "postpublish", "preuninstall", "uninstall", "postuninstall", "dependencies"];
let tgz = "";
let listing: string[] = [];

/** Runs argv to its end (a time limit), in cwd; stdout + stderr. */
function run(argv: string[], o: { cwd?: string; env?: Record<string, string | undefined>; ms?: number } = {}): { code: number | null; out: string } {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...o.env })) if (v !== undefined) env[k] = v;
  const r = Bun.spawnSync(argv, { cwd: o.cwd ?? tmp, env, stdin: "ignore", timeout: o.ms ?? 60_000 });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
}

beforeAll(() => {
  // the pack: its own HOME and caches (no network: pack reads the checkout only)
  const dest = join(tmp, "pack"), home = join(tmp, "pack-home");
  mkdirSync(dest, { recursive: true });
  mkdirSync(home, { recursive: true });
  const r = run([process.execPath, "pm", "pack", "--destination", dest, "--ignore-scripts", "--quiet", "--gzip-level", "1"], { cwd: ROOT, env: { HOME: home, BUN_INSTALL: join(home, ".bun"), BUN_INSTALL_CACHE_DIR: join(home, "cache") } });
  expect([r.code, r.out]).toEqual([0, expect.any(String)]);
  const made = readdirSync(dest).filter((f) => f.endsWith(".tgz"));
  expect(made.length).toBe(1);
  tgz = join(dest, made[0]!);
  const t = run(["tar", "-tzf", tgz]);
  expect(t.code).toBe(0);
  listing = t.out.split("\n").filter(Boolean).map((l) => l.replace(/^package\//, ""));
}, 60_000);

describe("the tarball (bun pm pack)", () => {
  test("every file the runtime reads, the license and the readmes; no tests, scripts, assets, GUIDE, bunfig.toml, bun.lock or .github", () => {
    const have = new Set(listing);
    const tracked = run(["git", "ls-files", "bin", "src", "web", "public", "vendor"], { cwd: ROOT }).out.split("\n").filter(Boolean);
    expect(tracked.length).toBeGreaterThan(500);
    expect(tracked.filter((f) => !have.has(f))).toEqual([]);
    for (const f of ["package.json", "LICENSE", "README.md", "THIRD_PARTY_NOTICES.md", "bin/piayn.ts", "src/start-check.ts", "web/tsconfig.json", ...VENDOR_PUBLIC.map((p) => `public/${p}`)]) expect([f, have.has(f)]).toEqual([f, true]);
    const stray = listing.filter((f) => /^(tests|scripts|assets|\.github|node_modules)\//.test(f) || ["bunfig.toml", "bun.lock", "GUIDE.md", "AGENTS.md"].includes(f));
    expect(stray).toEqual([]);
    // what is in it at all: the five folders and the files at the top
    const tops = [...new Set(listing.map((f) => (f.includes("/") ? `${f.split("/")[0]}/` : f)))].sort();
    expect(tops.filter((t) => !t.endsWith("/") ? !/^(LICENSE|README(\.[a-z-]+)?\.md|THIRD_PARTY_NOTICES\.md|package\.json)$/i.test(t) : !["bin/", "src/", "web/", "public/", "vendor/"].includes(t))).toEqual([]);
  }, TREE_LINT_MS);

  test("package.json: the name pi-all-you-need (D554; the command piayn), published (no private), its bin, engines, the files, exact dependencies and no lifecycle script", () => {
    expect(PKG.name).toBe("pi-all-you-need");
    expect("private" in PKG).toBe(false);
    expect(PKG.bin).toEqual({ piayn: "bin/piayn.ts" });
    // (Stage 11.7b, D585: run, not read) the file runs as a program by its first line, with bun the only program on PATH
    const only = join(tmp, "only-bun");
    mkdirSync(only, { recursive: true });
    if (!existsSync(join(only, "bun"))) symlinkSync(process.execPath, join(only, "bun"));
    const ran = Bun.spawnSync([join(ROOT, "bin", "piayn.ts"), "--version"], { env: { PATH: only, HOME: only }, stdout: "pipe", stderr: "pipe" });
    expect([ran.exitCode, ran.stdout.toString().startsWith("piayn "), ran.stderr.toString()]).toEqual([0, true, ""]);
    expect(PKG.files).toEqual(["bin/", "src/", "web/", "public/", "vendor/", "THIRD_PARTY_NOTICES.md"]);
    expect(PKG.engines).toEqual({ bun: ">=1.4.3" });
    expect(Bun.semver.satisfies("1.4.3", PKG.engines.bun)).toBe(true);
    expect(Bun.semver.satisfies("1.4.2", PKG.engines.bun)).toBe(false);
    expect(PKG.license).toBe("MIT");
    expect(PKG.repository).toEqual({ type: "git", url: "git+https://github.com/kht6163/pi-all-you-need.git" });
    expect(typeof PKG.description).toBe("string");
    expect(PKG.homepage).toBe("https://github.com/kht6163/pi-all-you-need#readme");
    expect(PKG.bugs).toBe("https://github.com/kht6163/pi-all-you-need/issues");
    // a global install never runs piayn's own scripts (it is the global root's dependency) and a git install's prepare
    // only when trusted: none is written, so none is ever expected to run
    expect(Object.keys(PKG.scripts ?? {}).filter((s) => LIFECYCLE.includes(s))).toEqual([]);
    for (const [name, v] of Object.entries<string>(PKG.dependencies)) expect([name, v]).toEqual([name, expect.stringMatching(/^\d+\.\d+\.\d+$/)]);
  });
});

// ---- a start from a global install's layout ------------------------------------------------------------------------
/** <t>/<name>/bun/install/global: the tarball (or `extra` over it) in node_modules/pi-all-you-need, the checkout's packages beside it. */
function globalInstall(name: string, spec: string, o: { lock?: string; extra?: (pkg: string) => void } = {}): { bun: string; G: string; pkg: string } {
  const bun = join(tmp, name, "bun"), G = join(bun, "install", "global"), pkg = join(G, "node_modules", "pi-all-you-need");
  mkdirSync(pkg, { recursive: true });
  expect(run(["tar", "-xzf", tgz, "-C", pkg, "--strip-components=1"]).code).toBe(0);
  for (const e of readdirSync(join(ROOT, "node_modules"))) {
    if (e === ".bin" || e === ".cache" || e === "pi-all-you-need") continue;
    symlinkSync(join(ROOT, "node_modules", e), join(G, "node_modules", e));
  }
  writeFileSync(join(G, "package.json"), `${JSON.stringify({ dependencies: { "pi-all-you-need": spec } }, null, 2)}\n`);
  if (o.lock) writeFileSync(join(G, "bun.lock"), o.lock);
  o.extra?.(pkg);
  return { bun, G, pkg };
}
/** Every file under dir (links not followed) changed after t. */
function changedSince(dir: string, t: number): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e), st = lstatSync(p);
      if (st.mtimeMs > t || st.ctimeMs > t) out.push(relative(dir, p));
      if (st.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out;
}
const SHA = "9d24b82aa0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5";
/** The installs' servers build their own web bundle: never into the test runs' shared cache (a GitHub install has the same source hash). */
const OWN_WEB_CACHE = { PIAYN_WEB_CACHE: join(tmp, "web-cache") };

describe("a global install (the design's E20: no network)", () => {
  test("npm: --version without a commit, the code loads, the language servers found by node's lookup, serve says it is an npm install and checks its own packages, writes nothing in the install", async () => {
    const { pkg } = globalInstall("npm", PKG.version);
    const bin = join(pkg, "bin", "piayn.ts");
    expect(run([process.execPath, bin, "--version"])).toEqual({ code: 0, out: `piayn ${PKG.version} (npm, bun ${Bun.version})\n` });
    expect(run([process.execPath, "--no-env-file", join(pkg, "src", "start-check.ts")], { ms: 60_000 }).code).toBe(0);
    const lsp = run([process.execPath, "-e", `const { lspPackage } = await import(${JSON.stringify(join(pkg, "src", "lsp", "bundle.ts"))}); console.log(lspPackage("typescript") ?? "none", lspPackage("basedpyright") ?? "none")`]); // (cleanEnv: no language-server folder set)
    expect(lsp.out.trim()).toBe(`${realpathSync(join(ROOT, "node_modules", "typescript"))} ${realpathSync(join(ROOT, "node_modules", "basedpyright"))}`);

    const t0 = Date.now();
    await Bun.sleep(20);
    const s = await spawnServe({ home: join(tmp, "npm", "home"), script: bin, env: OWN_WEB_CACHE, timeoutMs: 60_000 });
    try {
      await poll("the server", () => s.out().includes("piayn listening"), { ms: 60_000, every: 50 });
      expect(await (await fetch(`${s.base}/api/version`)).json()).toEqual({ version: PKG.version, bun: Bun.version, install: "npm" });
      expect((await (await fetch(`${s.base}/api/me`)).json()).webBuild).toEqual({ ok: true });
      expect(s.out()).toMatch(/dependencies: \d+ of piayn's own packages found \(an npm install: piayn installs none itself\)/);
      expect(s.out()).not.toContain("bun.lock");
    } finally { s.p.kill("SIGTERM"); await s.p.exited; }
    expect(changedSince(pkg, t0)).toEqual([]);
  }, 120_000);

  test("the web build from the install's folder (a path with node_modules in it): the first screen's dictionary part as the checkout's", async () => {
    const { pkg } = globalInstall("web", PKG.version);
    const [mine, theirs] = await Promise.all([buildWeb(ROOT), buildWeb(pkg)]);
    const first = (b: typeof mine, l: string) => new TextDecoder().decode(b.files.find((f) => f.name === b.dict![l]!.first)!.body);
    for (const l of Object.keys(mine.dict!)) expect([l, first(theirs, l)]).toEqual([l, first(mine, l)]);
    expect(first(theirs, "en")).toContain('"sidebar.label"');
  }, 120_000);

  test("GitHub (the design's E13): the whole repository with its bun.lock and no node_modules: no install is tried, the server starts; --version names the locked commit", async () => {
    // a fake install program: it must never run (until 10.9s: 253 packages "not installed", then bun install in the global folder)
    const fake = join(tmp, "fake-install");
    writeFileSync(fake, `#!/bin/sh\necho ran >> "${fake}.ran"\nexit 1\n`);
    chmodSync(fake, 0o755);
    const spec = "github:kht6163/pi-all-you-need#v" + PKG.version;
    const lock = `{\n  "lockfileVersion": 1,\n  "workspaces": { "": { "dependencies": { "pi-all-you-need": "${spec}" } } },\n  "packages": {\n    "pi-all-you-need": ["pi-all-you-need@github:kht6163/pi-all-you-need#${SHA}", {}, "kht6163-pi-all-you-need-${SHA.slice(0, 7)}"],\n  },\n}\n`;
    const { pkg } = globalInstall("github", spec, { lock, extra: (p) => { for (const f of ["bun.lock", "bunfig.toml"]) writeFileSync(join(p, f), readFileSync(join(ROOT, f))); mkdirSync(join(p, "tests")); } });
    const bin = join(pkg, "bin", "piayn.ts");
    expect(run([process.execPath, bin, "--version"])).toEqual({ code: 0, out: `piayn ${PKG.version} (github ${SHA.slice(0, 7)}, bun ${Bun.version})\n` });
    const s = await spawnServe({ home: join(tmp, "github", "home"), script: bin, env: { ...OWN_WEB_CACHE, PIAYN_DEPS_INSTALL: fake }, timeoutMs: 60_000 });
    try {
      expect(s.out()).toContain("piayn listening");
      expect(await (await fetch(`${s.base}/api/version`)).json()).toEqual({ version: PKG.version, commit: SHA.slice(0, 7), bun: Bun.version, install: "github" });
      expect(s.out()).toMatch(/dependencies: \d+ of piayn's own packages found \(a GitHub install: piayn installs none itself\)/);
    } finally { s.p.kill("SIGTERM"); await s.p.exited; }
    expect(existsSync(`${fake}.ran`)).toBe(false);
    expect(existsSync(join(pkg, "node_modules"))).toBe(false);
  }, 120_000);
});
