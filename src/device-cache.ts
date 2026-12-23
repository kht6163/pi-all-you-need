/**
 * The session cache on the device (Stage 4.3d, D206; after pi-pocket (MIT) 2cf83526 src/server/build.ts): what /api/me
 * tells a tab so it may keep the sessions it opened in the browser (IndexedDB, public/app.d/device-cache.js) and show one
 * from there at once after a reload, a tab the system closed or a server restart.
 *
 * - build: a short hash of this server's code and package (src/, public/, bin/, vendor/, package.json, bun.lock): a
 *   state is as this code made it, so what a tab kept is good across a restart with the same code and not across new
 *   code. Hashed once per process (file reads only, nothing is run).
 * - owner: who the tab is to this server, with which rights: a hash of the auth mode, the login token's sha256 (token
 *   mode; never the token, and auth.json holds only the hash) and this home. A new token (`piayn token`), another auth
 *   mode or another home on the same origin names another owner, so nothing kept for the old one shows.
 * - device: false with PIAYN_SESSION_CACHE=off: tabs keep sessions in their memory only and drop what their browser
 *   stored on the device.
 *
 * A session stream starts with the full state (src/server.ts events), which replaces what showed from the cache, unless
 * the tab names what it kept (Stage 4.5c, src/state-cursor.ts: `?have=`, a cursor whose hash also binds this build and
 * owner): then, when the server finds the kept items unchanged, only what is new.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { maskingOn } from "./mask.ts";

const ROOT = join(import.meta.dir, "..");
/** What the build covers: these files and every file under these folders, in a fixed order. */
const BUILD_FILES = ["package.json", "bun.lock"];
const BUILD_DIRS = ["bin", "public", "src", "vendor"];

function walk(root: string, rel: string, out: string[]): void {
  let entries;
  try { entries = readdirSync(join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const p = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(root, p, out);
    else if (e.isFile()) out.push(p);
  }
}

/** The build of the code in `root` as it is now: 16 hex digits (sha256 over each file's path and bytes). */
export function serverBuild(root = ROOT): string {
  const files = [...BUILD_FILES];
  for (const d of BUILD_DIRS) walk(root, d, files);
  const h = createHash("sha256");
  for (const f of files) {
    h.update(f).update("\0");
    try { h.update(readFileSync(join(root, f))); } catch {} // gone as it was listed: counts as empty
    h.update("\0");
  }
  return h.digest("hex").slice(0, 16);
}

/**
 * The owner a tab's kept sessions are for: 32 hex digits. `tokenSha256`: the login token's sha256 (token mode), from
 * which nothing leads back to the token.
 */
export function cacheOwner(auth: "off" | "token", tokenSha256: Uint8Array | undefined, home: string, masking = false): string {
  const h = createHash("sha256").update("piayn device cache owner\0").update(auth).update("\0");
  if (auth === "token") h.update(tokenSha256 ? Buffer.from(tokenSha256).toString("hex") : "-");
  if (masking) h.update("\0masked"); // (Stage 13.0g) what a tab kept unmasked is not shown once masking is on
  return h.update("\0").update(home).digest("hex").slice(0, 32);
}

/** Whether browsers may keep sessions on the device: not with PIAYN_SESSION_CACHE=off. */
export function deviceCacheOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env.PIAYN_SESSION_CACHE ?? "").trim().toLowerCase() !== "off";
}

export type DeviceCacheInfo = { build: string; owner: string; device: boolean };

/** /api/me's `cache` maker: the build hashed on the first call, the owner each time (a token may change meanwhile). */
export function deviceCacheInfo(o: { auth: "off" | "token"; tokenSha256: () => Uint8Array | undefined; home: string; device: boolean }): () => DeviceCacheInfo {
  let build: string | undefined;
  return () => {
    build ??= serverBuild();
    return { build, owner: cacheOwner(o.auth, o.tokenSha256(), o.home, maskingOn()), device: o.device };
  };
}
