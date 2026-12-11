// Language servers that are native binaries, installed by piayn on the computer where the project is (Stage 3.9s,
// D177; the owner's choice 2026-10-26: "install the Rust language server on that computer", not detect one): today
// rust-analyzer. The server downloads the official release asset for the target's OS and CPU (a pinned version, each
// asset's sha256 pinned here), checks the hash, and keeps it in $PIAYN_HOME/data/lsp/bin/<name>-<version>/<target>/
// (the gzip as downloaded, then the unpacked executable). A local project's server runs it from there (Stage 6.4a: a
// sandbox bound that folder read-only before); an SSH host gets the unpacked binary uploaded over the run mode (src/ssh/remote.ts lspBinary) into
// ~/.cache/piayn/lsp/bin/: the host itself needs no network and no toolchain.
// Egress (AGENTS.md: reviewed like the others): HTTPS GET of the pinned URL only, redirects followed only to GitHub's
// release-asset hosts, 120 s, at most 64 MiB, refused unless the sha256 matches. PIAYN_LSP_BIN_MANIFEST (tests: a JSON
// manifest whose URLs are loopback http) replaces the pinned one; with PIAYN_LSP_DIR set (every test server) and no
// manifest, nothing is ever downloaded.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tidyScript } from "./remote.ts";

export type LspTarget = "linux-x64" | "linux-arm64" | "darwin-x64" | "darwin-arm64";
export type BinaryManifest = { version: string; assets: Partial<Record<LspTarget, { url: string; sha256: string }>> };

/** rust-analyzer's release 2026-10-26 (0.3.3097), https://github.com/rust-lang/rust-analyzer/releases/tag/2026-10-26 */
const RA = "https://github.com/rust-lang/rust-analyzer/releases/download/2026-10-26";
export const PINNED: Record<"rust-analyzer", BinaryManifest> = {
  "rust-analyzer": {
    version: "2026-10-26",
    assets: {
      "linux-x64": { url: `${RA}/rust-analyzer-x86_64-unknown-linux-gnu.gz`, sha256: "4c83773525f93b636ed79761389568b4d2a89c05fa7ecc440245032d49ad80ce" },
      "linux-arm64": { url: `${RA}/rust-analyzer-aarch64-unknown-linux-gnu.gz`, sha256: "1b225c4c9ae329ca96e8a75a5bbcb5562a7f1d25c57c8b55d3e02299a3dbe836" },
      "darwin-x64": { url: `${RA}/rust-analyzer-x86_64-apple-darwin.gz`, sha256: "b3e4904877bcf7013a4a342c449cff1bf0ea0b91d5a1a30ac8df3d32142519c0" },
      "darwin-arm64": { url: `${RA}/rust-analyzer-aarch64-apple-darwin.gz`, sha256: "8fb90cb58f5910d8d8b24ac1a93cca49f053365cbf0eb3c682144ad0a0027dcf" },
    },
  },
};
export type BinaryName = keyof typeof PINNED;

const MAX_BYTES = 64 * 1024 * 1024;
const TIMEOUT_MS = 120_000;
/** The hosts a pinned download may be redirected to (GitHub's release assets). */
const REDIRECT_HOSTS = new Set(["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"]);

/** The manifest in force: PIAYN_LSP_BIN_MANIFEST's (tests), none while tests run without one, else the pinned one. */
export function manifestOf(name: BinaryName): BinaryManifest | undefined {
  const file = process.env.PIAYN_LSP_BIN_MANIFEST;
  if (file) { try { return JSON.parse(readFileSync(file, "utf8"))?.[name]; } catch { return undefined; } }
  if (process.env.PIAYN_LSP_DIR !== undefined) return undefined; // a test server: never the network
  return PINNED[name];
}

/** The target of an OS and a CPU as uname / node name them, or undefined (no asset for it). */
export function targetOf(os: string, arch: string): LspTarget | undefined {
  const o = os === "linux" || os === "Linux" ? "linux" : os === "darwin" || os === "Darwin" ? "darwin" : undefined;
  const a = /^(x64|x86_64|amd64)$/i.test(arch) ? "x64" : /^(arm64|aarch64)$/i.test(arch) ? "arm64" : undefined;
  return o && a ? (`${o}-${a}` as LspTarget) : undefined;
}

let dataDir: string | undefined;
let logFn: (l: string) => void = () => {};
/** The server's $PIAYN_HOME/data/lsp/bin and its log (set once at start; a local server runs the binary from there). */
export function setLspBinDir(dir: string, log: (l: string) => void = () => {}): void { dataDir = dir; logFn = log; mkdirSync(dir, { recursive: true, mode: 0o700 }); }
export const lspBinDir = () => dataDir;

/** A fetch that follows redirects itself: https only (http only to loopback, for a test manifest), allowed hosts. */
async function download(url: string, testing: boolean): Promise<Uint8Array<ArrayBuffer>> {
  let u = new URL(url);
  const ok = (x: URL) => testing ? x.protocol === "http:" && (x.hostname === "127.0.0.1" || x.hostname === "localhost") : x.protocol === "https:" && REDIRECT_HOSTS.has(x.hostname);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; hop < 5; hop++) {
    if (!ok(u)) throw new Error(`refused download address ${u.origin}`);
    const r = await fetch(u, { redirect: "manual", signal });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { u = new URL(r.headers.get("location")!, u); continue; }
    if (!r.ok || !r.body) throw new Error(`download failed: HTTP ${r.status}`);
    const parts: Uint8Array[] = [];
    let n = 0;
    for await (const c of r.body as any as AsyncIterable<Uint8Array>) {
      n += c.length;
      if (n > MAX_BYTES) throw new Error("download over 64 MiB");
      parts.push(c);
    }
    const out = new Uint8Array(n);
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
  }
  throw new Error("too many redirects");
}

const inflight = new Map<string, Promise<{ dir: string; file: string; version: string; gz: string }>>();
/**
 * The binary for a target, downloaded and checked on first use (one download at a time per binary and target):
 * {dir: its folder, file: the executable's name in it, version, gz: the checked download kept beside it}. Throws (the server is then unavailable) when there is
 * no asset for the target, the download fails or the hash differs.
 */
export function ensureBinary(name: BinaryName, target: LspTarget): Promise<{ dir: string; file: string; version: string; gz: string }> {
  const log = logFn;
  const m = manifestOf(name);
  if (!m) return Promise.reject(new Error(`${name} cannot be installed here (no download for test servers)`));
  const a = m.assets[target];
  if (!a) return Promise.reject(new Error(`no ${name} build for ${target}`));
  if (!dataDir) return Promise.reject(new Error("the language server folder is not set"));
  const dir = join(dataDir, `${name}-${m.version}`, target), exe = join(dir, name);
  const key = `${name}:${m.version}:${target}`;
  if (existsSync(join(dir, ".ok"))) return Promise.resolve({ dir, file: name, version: m.version, gz: `${exe}.gz` });
  let p = inflight.get(key);
  if (!p) {
    p = (async () => {
      log(`lsp: downloading ${name} ${m.version} for ${target}`);
      const gz = await download(a.url, !!process.env.PIAYN_LSP_BIN_MANIFEST);
      const got = createHash("sha256").update(gz).digest("hex");
      if (got !== a.sha256) throw new Error(`${name}: the download's sha256 does not match (got ${got.slice(0, 12)}…)`);
      const bin = Bun.gunzipSync(gz);
      mkdirSync(dir, { recursive: true, mode: 0o755 });
      const tmp = `${exe}.tmp-${process.pid}`;
      writeFileSync(tmp, bin, { mode: 0o755 });
      chmodSync(tmp, 0o755);
      renameSync(tmp, exe);
      writeFileSync(`${exe}.gz`, gz, { mode: 0o644 }); // (what an SSH host gets)
      writeFileSync(join(dir, ".ok"), `${a.sha256}\n`, { mode: 0o644 });
      log(`lsp: installed ${name} ${m.version} (${Math.round(bin.length / 1048576)} MiB)`);
      return { dir, file: name, version: m.version, gz: `${exe}.gz` };
    })().finally(() => inflight.delete(key));
    p.catch(() => { try { rmSync(join(dir, `${name}.tmp-${process.pid}`), { force: true }); } catch {} });
    inflight.set(key, p);
  }
  return p;
}

/** A binary's place relative to the folder (here and in an SSH host's copy). */
export const binaryRel = (name: BinaryName, version: string, target: LspTarget) => `${name}-${version}/${target}`;
const REL = /^[a-z-]+-[0-9A-Za-z.-]+\/[a-z0-9-]+$/;
/**
 * The SSH host's install of a binary: the gzip on stdin, unpacked beside a .ok mark; prints "ok <home>". (Stage 11.3f,
 * D571: no umask — the host's own is left as it is) A program the host runs: its folder is 700 while it is written, then
 * 755, and piayn's folders above it are not writable by the group or others (chmod), whatever the host's umask.
 * (Stage 11.4q, AU3 #12) A new version's install removes the binary's older versions no one uses (remote.ts tidyScript).
 */
export function hostBinaryScript(rel: string, name: string): string {
  if (!REL.test(rel) || !/^[a-z-]+$/.test(name)) throw new Error("bad token");
  const up = `"$HOME/.cache/piayn" "$HOME/.cache/piayn/lsp" "$HOME/.cache/piayn/lsp/bin" "$HOME/.cache/piayn/lsp/bin/${rel.split("/")[0]}"`;
  return `set -e; d="$HOME/.cache/piayn/lsp/bin/${rel}"; if [ ! -f "$d/.ok" ]; then mkdir -p "$d"; chmod go-w ${up}; chmod 700 "$d"; t="$d/.tmp-$$"; gunzip -c > "$t"; chmod 755 "$t"; mv -f "$t" "$d/${name}"; touch "$d/.ok"; chmod 755 "$d"; ${tidyScript(".cache/piayn/lsp/bin", rel.split("/")[0]!, { binary: name })}; else cat > /dev/null; fi; echo "ok $HOME"`;
}
/** The check: "ok <home>" when the binary is installed on the host (its mark touched: in use), else "no <home>". */
export function hostCheckScript(rel: string): string {
  if (!REL.test(rel)) throw new Error("bad token");
  return `d="$HOME/.cache/piayn/lsp/bin/${rel}"; if [ -f "$d/.ok" ]; then touch "$d/.ok" 2>/dev/null; echo "ok $HOME"; else echo "no $HOME"; fi`;
}
