// The shipped language servers on an SSH host (Stage 3.9q, D176; the wiki's LSP design page §3): what a local server
// runs in place (src/lsp/bundle.ts LSP_PACKAGES) goes to the host as one gzipped tar, made here in memory (no host
// tar runs on this machine) and pinned for the life of the process like the remote helper's bundle; the host keeps it
// at ~/.cache/piayn/lsp/<hash's first 12>/ (a `.ok` file marks a complete one), unpacked by its own tar through the
// run mode, with the archive on stdin. The host's helper runtime (node >= 20 or bun) runs the servers. Posix hosts only.
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SSH_HOST_ID } from "../ssh/types.ts";
import { LSP_PACKAGES, lspPackage } from "./bundle.ts";

export type LspArchive = { bytes: Uint8Array; sha12: string };
export const LSP_REMOTE_DIR = ".cache/piayn/lsp";

/** A ustar archive of the packages (regular files and folders; links left out), gzipped. Throws when one is missing. */
export function buildLspArchive(): LspArchive {
  const blocks: Uint8Array[] = [];
  const enc = new TextEncoder();
  const header = (name: string, size: number, mode: number, type: "0" | "5") => {
    const h = new Uint8Array(512);
    let prefix = "", base = name;
    if (enc.encode(name).length > 100) {
      const cut = name.lastIndexOf("/", 155);
      if (cut <= 0 || enc.encode(name.slice(cut + 1)).length > 100) throw new Error(`a path too long for the archive: ${name}`);
      prefix = name.slice(0, cut); base = name.slice(cut + 1);
    }
    const put = (s: string, off: number, len: number) => h.set(enc.encode(s).subarray(0, len), off);
    const oct = (n: number, len: number) => n.toString(8).padStart(len - 1, "0");
    put(base, 0, 100); put(oct(mode, 8), 100, 8); put(oct(0, 8), 108, 8); put(oct(0, 8), 116, 8);
    put(oct(size, 12), 124, 12); put(oct(0, 12), 136, 12); put("        ", 148, 8); put(type, 156, 1);
    put("ustar\0", 257, 6); put("00", 263, 2); put(prefix, 345, 155);
    let sum = 0;
    for (const b of h) sum += b;
    put(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
    return h;
  };
  const walk = (abs: string, rel: string) => {
    for (const e of readdirSync(abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = join(abs, e.name), r = `${rel}/${e.name}`;
      const st = lstatSync(p);
      if (st.isDirectory()) { blocks.push(header(`${r}/`, 0, 0o755, "5")); walk(p, r); }
      else if (st.isFile()) {
        const data = readFileSync(p);
        blocks.push(header(r, data.length, st.mode & 0o111 ? 0o755 : 0o644, "0"), data);
        if (data.length % 512) blocks.push(new Uint8Array(512 - (data.length % 512)));
      }
    }
  };
  for (const name of LSP_PACKAGES) {
    const dir = lspPackage(name);
    if (!dir) throw new Error(`${name} is not installed with piayn (run bun install in piayn's folder)`);
    blocks.push(header(`${name}/`, 0, 0o755, "5"));
    walk(dir, name);
  }
  blocks.push(new Uint8Array(1024));
  const tar = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0));
  let off = 0;
  for (const b of blocks) { tar.set(b, off); off += b.length; }
  const bytes = Bun.gzipSync(tar, { level: 6 });
  return { bytes, sha12: createHash("sha256").update(bytes).digest("hex").slice(0, 12) };
}
let pinned: LspArchive | undefined;
/** The archive, built on first use and kept (a failure is thrown again on the next call: it is tried again). */
export function lspArchive(): LspArchive { return (pinned ??= buildLspArchive()); }

/**
 * (Stage 11.4q, AU3 #12) How long an older version piayn put in an SSH host's ~/.cache/piayn may go unused before a newer
 * one's install removes it: its mark (a bundle's or binary's `.ok`, the helper's file) is touched whenever a server checks
 * it (checkScript, hostCheckScript; the helper's hash mode at every connection), so another server that still uses it —
 * another piayn home or computer, a version older or newer — keeps it.
 */
export const REMOTE_UNUSED_DAYS = 30;
/**
 * (Stage 11.4q, AU3 #12) The sh (no single quote: it may go inside one) that removes, in $HOME/`dir`, the older versions
 * of what was just installed there (`keep`): helper `<12 hex>.mjs` files, bundle `<12 hex>` folders, or a binary's
 * `<name>-<digit>…` folders (`name`). One goes only when no process's arguments name it (ps; one in use now), it has a
 * mark and no mark touched in REMOTE_UNUSED_DAYS (one another server uses); a ps or find that fails removes nothing (no
 * answer, nothing removed). It always exits 0. (They stayed for ever: a bundle of about 70 MB per language server update.)
 */
export function tidyScript(dir: string, keep: string, kind: "helper" | "bundle" | { binary: string }): string {
  if (!/^[A-Za-z0-9._/-]+$/.test(dir) || dir.includes("..") || !/^[A-Za-z0-9.-]+$/.test(keep)) throw new Error("bad token");
  if (typeof kind === "object" && !/^[a-z-]+$/.test(kind.binary)) throw new Error("bad token");
  const glob = kind === "helper" ? "*.mjs" : kind === "bundle" ? "*" : `${kind.binary}-[0-9]*`;
  const mark = kind === "helper" ? "*.mjs" : ".ok";
  // (a version's name: 12 hex, before .mjs for the helper; a binary's: its glob)
  const named = typeof kind === "object" ? "" : `n=\${x%.mjs}; case "$n" in *[!0-9a-f]*) continue;; esac; [ \${#n} -eq 12 ] || continue; `;
  return `(a=$(ps -A -ww -o args= 2>/dev/null) && [ -n "$a" ] && cd "$HOME/${dir}" && for x in ${glob}; do [ "$x" = "${keep}" ] && continue; [ -e "$x" ] || continue; ${named}`
    + `case "$a" in *"/$x"*) continue;; esac; m=$(find "$x" -name "${mark}" 2>/dev/null) && [ -n "$m" ] || continue; `
    + `m=$(find "$x" -name "${mark}" -mtime -${REMOTE_UNUSED_DAYS} 2>/dev/null) && [ -z "$m" ] || continue; rm -rf "$x"; done) || true`;
}

/** The check: prints "ok <home>" when the archive is installed (its mark touched: in use), else "no <home>". */
export function checkScript(sha12: string): string {
  if (!/^[0-9a-f]{12}$/.test(sha12)) throw new Error("bad token");
  return `d="$HOME/${LSP_REMOTE_DIR}/${sha12}"; if [ -f "$d/.ok" ]; then touch "$d/.ok" 2>/dev/null; echo "ok $HOME"; else echo "no $HOME"; fi`;
}
/**
 * The install (the archive on stdin): unpacked into a private temporary folder, marked complete, renamed in place.
 * (Stage 11.3f, D571: no umask — the host's own is left as it is) Code the host runs: the folder is made 700 (mkdir -m),
 * what the archive holds is made not writable by the group or others and the folder 755 after it is unpacked, and
 * piayn's folders above it are not writable by the group or others (chmod), whatever the host's umask.
 */
export function installScript(sha12: string): string {
  if (!/^[0-9a-f]{12}$/.test(sha12)) throw new Error("bad token");
  const rand = randomBytes(6).toString("hex");
  return `set -e; p="$HOME/${LSP_REMOTE_DIR}"; d="$p/${sha12}"; t="$p/.tmp-${rand}"; mkdir -p "$p"; chmod go-w "$HOME/.cache/piayn" "$p"; rm -rf "$t"; mkdir -m 700 "$t"; `
    + `tar -xzf - -C "$t"; chmod -R go-w "$t"; chmod 755 "$t"; touch "$t/.ok"; if [ -f "$d/.ok" ]; then rm -rf "$t"; else rm -rf "$d"; mv "$t" "$d"; fi; ${tidyScript(LSP_REMOTE_DIR, sha12, "bundle")}; echo "ok $HOME"`;
}
/**
 * The resident memory (KiB) of the run-mode command whose pidfile is ~/.cache/piayn/<serverId>/run/<host>/<nonce>.json
 * (Stage 11.6s, D581: the host entry's folder) and of its descendants, from ps (Linux and macOS print the same columns).
 */
export function memoryScript(serverId: string, host: string, nonce: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(serverId) || !SSH_HOST_ID.test(host) || !/^[0-9a-f]{16,64}$/.test(nonce)) throw new Error("bad token");
  return `f="$HOME/.cache/piayn/${serverId}/run/${host}/${nonce}.json"; [ -f "$f" ] || exit 3; `
    + `pid=$(sed -n 's/.*"pid":\\([0-9]*\\).*/\\1/p' "$f"); [ -n "$pid" ] || exit 3; `
    + `ps -A -o pid= -o ppid= -o rss= | awk -v root="$pid" '{p[NR]=$1; pp[NR]=$2; r[NR]=$3} END {in_[root]=1; for (k=0;k<20;k++) for (i=1;i<=NR;i++) if (in_[pp[i]]) in_[p[i]]=1; s=0; for (i=1;i<=NR;i++) if (in_[p[i]]) s+=r[i]; print s}'`;
}
