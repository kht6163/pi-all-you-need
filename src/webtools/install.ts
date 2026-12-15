// The renderer's install (Stage 12.4l, D637; design .wt/notes/12.4/design-web-tools.md §4.4): Settings > Extensions >
// Web fetch > [Install the renderer], only when the owner presses it. The pinned release (./obscura-pin.ts: URL, size,
// sha256 per target) is downloaded into memory — HTTPS GET of the pinned URL only, redirects followed only to GitHub's
// release-asset hosts (src/lsp/binaries.ts's rule), 120 s, at most 64 MiB — refused unless its sha256 matches, gunzipped
// and the one regular file `obscura` taken out with ./tar.ts (no host tar), then written as <file>.part, 755, renamed into
// $PIAYN_HOME/data/webtools/obscura-<version>/<target>/obscura (./renderer.ts installedPath). One install at a time; its
// progress is read by GET /api/webtools. [Remove] deletes that version's folder.
// PIAYN_WEB_RENDERER_MANIFEST (a pin: a JSON manifest file whose URLs are loopback http — tests) replaces the pinned one;
// with PIAYN_WEB_NET set (every test server: NO_WEB) and no manifest, nothing is ever downloaded.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { errLine } from "../mask.ts";
import { OBSCURA_PINNED, rendererTarget, type RendererAsset, type RendererTarget } from "./obscura-pin.ts";
import { installedPath } from "./renderer.ts";
import { tarFile } from "./tar.ts";
import { webRefuse, type WebtoolsErrorCode } from "./errors.ts";

const MiB = 1024 * 1024;
export const INSTALL_LIMITS = Object.freeze({ downloadBytes: 64 * MiB, downloadMs: 120_000, unpackedBytes: 512 * MiB, binaryBytes: 128 * MiB, redirects: 5 });
/** The hosts a pinned download may be redirected to (GitHub's release assets). */
const REDIRECT_HOSTS = new Set(["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"]);

export type RendererManifest = { version: string; assets: Partial<Record<RendererTarget, RendererAsset>> };
/** The manifest in force: the pin's file (tests), none on a test server without one, else the pinned release. */
export function rendererManifest(env: Readonly<Record<string, string | undefined>> = process.env): RendererManifest | undefined {
  const file = env.PIAYN_WEB_RENDERER_MANIFEST;
  if (file) { try { return JSON.parse(readFileSync(file, "utf8")) as RendererManifest; } catch { return undefined; } }
  if (env.PIAYN_WEB_NET !== undefined && env.PIAYN_WEB_NET !== "") return undefined; // (a test server: never the network)
  return OBSCURA_PINNED;
}

export type InstallState =
  | { state: "idle" }
  | { state: "installing"; got: number; total: number }
  | { state: "failed"; why: WebtoolsErrorCode; detail: string };

/** One server's installs (src/features/webtools.ts). */
export class RendererInstaller {
  private now: InstallState = { state: "idle" };
  private running: Promise<void> | undefined;
  constructor(private o: { dir: string; log: (line: string) => void; env?: Readonly<Record<string, string | undefined>>; target?: RendererTarget | undefined }) {}

  state(): InstallState { return this.now; }
  private target() { return "target" in this.o ? this.o.target : rendererTarget(); }
  /** The version this server would install, its place, and whether it is there. */
  pinned(): { version: string; path: string } | undefined {
    const m = rendererManifest(this.o.env), t = this.target();
    const p = m && t && m.assets[t] ? installedPath(this.o.dir, t, m.version) : undefined;
    return m && p ? { version: m.version, path: p } : undefined;
  }

  /** Starts an install (202); throws web_renderer_busy / web_renderer_no_asset. `done` settles when it ends. */
  start(): { done: Promise<void> } {
    if (this.running) throw webRefuse("web_renderer_busy", "an install is running");
    const m = rendererManifest(this.o.env), t = this.target();
    const a = m && t ? m.assets[t] : undefined;
    if (!m || !t || !a) throw webRefuse("web_renderer_no_asset", `no renderer build for ${t ?? `${process.platform}-${process.arch}`}${m ? "" : " (no download here)"}`);
    const testing = !!(this.o.env ?? process.env).PIAYN_WEB_RENDERER_MANIFEST;
    this.now = { state: "installing", got: 0, total: a.size };
    const exe = installedPath(this.o.dir, t, m.version)!;
    this.running = (async () => {
      try {
        this.o.log(`webtools: installing the renderer Obscura ${m.version} for ${t}`);
        const gz = await this.download(a.url, testing);
        const got = createHash("sha256").update(gz).digest("hex");
        if (got !== a.sha256) throw Object.assign(new Error(`sha256 ${got.slice(0, 12)}… is not the pinned one`), { code: "web_renderer_hash_mismatch" });
        const bin = tarFile(gunzipSync(gz, { maxOutputLength: INSTALL_LIMITS.unpackedBytes }), "obscura", INSTALL_LIMITS.binaryBytes);
        if (!bin) throw new Error("the release holds no obscura");
        mkdirSync(dirname(exe), { recursive: true, mode: 0o755 });
        writeFileSync(`${exe}.part`, bin, { mode: 0o755 });
        chmodSync(`${exe}.part`, 0o755);
        renameSync(`${exe}.part`, exe);
        this.now = { state: "idle" };
        this.o.log(`webtools: the renderer installed at ${exe} (${Math.round(bin.length / MiB)} MiB)`);
      } catch (e) {
        try { rmSync(`${exe}.part`, { force: true }); } catch {}
        const code: WebtoolsErrorCode = (e as { code?: string }).code === "web_renderer_hash_mismatch" ? "web_renderer_hash_mismatch" : "web_renderer_download_failed";
        this.now = { state: "failed", why: code, detail: errLine(e, 200) };
        this.o.log(`webtools: the renderer's install failed: ${errLine(e, 200)}`);
      } finally { this.running = undefined; }
    })();
    return { done: this.running };
  }

  /** Removes piayn's install of the pinned version (web_renderer_none when there is none). */
  remove(): void {
    if (this.running) throw webRefuse("web_renderer_busy", "an install is running");
    const p = this.pinned();
    if (!p || !existsSync(p.path)) throw webRefuse("web_renderer_none", "the renderer is not installed by piayn");
    rmSync(join(this.o.dir, `obscura-${p.version}`), { recursive: true, force: true });
    this.now = { state: "idle" };
    this.o.log(`webtools: the renderer removed (${p.path})`);
  }

  /** A fetch that follows redirects itself: https to GitHub's hosts only (http to loopback only, for a test manifest). */
  private async download(url: string, testing: boolean): Promise<Uint8Array> {
    let u = new URL(url);
    const ok = (x: URL) => testing ? x.protocol === "http:" && x.hostname === "127.0.0.1" : x.protocol === "https:" && REDIRECT_HOSTS.has(x.hostname);
    const signal = AbortSignal.timeout(INSTALL_LIMITS.downloadMs);
    for (let hop = 0; hop <= INSTALL_LIMITS.redirects; hop++) {
      if (!ok(u)) throw new Error(`refused download address ${u.origin}`);
      const r = await fetch(u, { redirect: "manual", signal });
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { u = new URL(r.headers.get("location")!, u); continue; }
      if (!r.ok || !r.body) throw new Error(`download failed: HTTP ${r.status}`);
      const parts: Uint8Array[] = [];
      let n = 0;
      for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
        n += c.length;
        if (n > INSTALL_LIMITS.downloadBytes) throw new Error("the download is over 64 MiB");
        parts.push(c);
        if (this.now.state === "installing") this.now = { ...this.now, got: n };
      }
      const out = new Uint8Array(n);
      let off = 0;
      for (const p of parts) { out.set(p, off); off += p.length; }
      return out;
    }
    throw new Error("too many redirects");
  }
}
