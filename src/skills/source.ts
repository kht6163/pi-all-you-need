/**
 * A git skill source (Stage 11.1c, D560; design 11.1 §5): what the owner typed in Settings > Skills (a repository URL,
 * a ref, a folder in it), checked before any git runs.
 * - URL: https only, no user or password, no query or fragment, no host name ending in "." (Stage 11.1j), a path of [A-Za-z0-9._~/-] without "." / ".."
 *   segments (nor "%"), no trailing "/", printable ASCII without "=" (src/update-apply.ts fetchConfig puts it in -c keys), at most 512
 *   characters. file:, ext::, ssh://, git@host:path, http:// are refused (skill_source_refused {reason: "scheme"}).
 *   A stub server with PIAYN_SKILLS_GIT=loopback (the tests' default, NO_SKILLS) takes loopback addresses only, http
 *   too (the loopback git-http-backend of tests/helpers/git-remote.ts).
 * - The host's addresses (src/egress.ts classifyHost, the server's own addresses read again first: they are loopback
 *   class): public only (D229's classes; loopback, LAN, tailnet 100.64/10 and "never" ones refused, reason
 *   "address"; a name of mixed classes "address"; no answer in 5 s "dns"). No confirmation that lets a private class
 *   through (the owner's private git servers need credentials anyway, which piayn does not use). The checked address is
 *   given to git (http.curloptResolve host:port:ip), so git connects to what was checked: a name that resolves
 *   elsewhere a moment later is not followed (git 2.37 and later; an older git ignores the key — the check stays, the
 *   pin does not: a limit the docs name).
 * - ref: a branch, a tag or a commit id (40 or 64 hex); none: the remote's HEAD. git's ref-name rules, narrowed to
 *   [A-Za-z0-9._/-], never starting with "-" (an option) or "/".
 * - path: a folder in the repository (segments [A-Za-z0-9._-], no "." / ".." / ".git"); none: the whole repository.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { refreshOwnAddresses, type LookupFn } from "../addresses.ts";
import { classifyHost, urlHost, urlPort } from "../egress.ts";
import { refuse } from "../refusal.ts";
import { SkillError } from "./job.ts";

export const SKILL_URL_MAX = 512;
export const SKILL_DNS_MS = 5_000;

export type GitSource = {
  /** The URL git fetches (normalized: origin + path). */
  url: string;
  host: string;
  port: number;
  /** A stub's loopback http source (fetchConfig's protocol.http.allow). */
  loopback: boolean;
  ref?: string;
  /** A folder in the repository ("" none). */
  path: string;
};

const refused = (reason: string, message: string) => refuse(SkillError, "skill_source_refused", message, { status: 400, params: { reason } });

/** PIAYN_SKILLS_GIT=loopback on a stub server: loopback sources only (http taken). */
export const loopbackOnly = (env: Readonly<Record<string, string | undefined>>): boolean => env.PIAYN_STUB === "1" && env.PIAYN_SKILLS_GIT === "loopback";

export const REF_RE = /^(?!-)(?!\/)(?!.*\/\/)(?!.*\.\.)(?!.*\/$)(?!.*\.lock$)(?!.*(?:^|\/)\.)[A-Za-z0-9._/-]{1,200}$/;
export const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A folder in the repository: "" or segments joined by "/" (leading and trailing "/" dropped). */
export function skillSubdir(v: unknown): string {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v !== "string" || v.length > 512) throw refused("path", "the folder is not a path in the repository");
  const segs = v.replace(/^\/+|\/+$/g, "").split("/");
  if (segs.length > 16 || segs.some((s) => !/^[A-Za-z0-9._-]{1,100}$/.test(s) || s === "." || s === ".." || s.toLowerCase() === ".git")) throw refused("path", "the folder is not a path in the repository");
  return segs.join("/");
}

/** The source as typed -> its checked form (no network). */
export function parseGitSource(input: { source?: unknown; ref?: unknown; path?: unknown }, env: Readonly<Record<string, string | undefined>>): GitSource {
  const raw = input.source;
  if (typeof raw !== "string" || !raw.trim()) throw refused("url", "a repository URL is required");
  const s = raw.trim();
  if (s.length > SKILL_URL_MAX || !/^[\x21-\x7e]+$/.test(s) || s.includes("=")) throw refused("url", "the URL is not one git may fetch");
  // (before URL's normalization drops them: "." / ".." segments, percent-escapes of them)
  if (s.includes("%") || /\/\.\.?(?:\/|$)/.test(s)) throw refused("url", "the URL's path is not a repository's");
  let u: URL;
  try { u = new URL(s); } catch { throw refused("scheme", "only https:// repository URLs are taken"); }
  const loop = loopbackOnly(env);
  if (!(u.protocol === "https:" || (loop && u.protocol === "http:"))) throw refused("scheme", "only https:// repository URLs are taken");
  if (u.username || u.password) throw refused("credentials", "a URL with a user or password is not taken (public repositories only)");
  if (u.search || u.hash || s.includes("#") || s.includes("?")) throw refused("url", "a URL with a query or a fragment is not taken");
  // (Stage 11.1j, SR16 F3) a name ending in ".": checked and pinned without it, git would connect to it with it —
  // http.curloptResolve not matching, git resolving the name again
  if (u.hostname.endsWith(".")) throw refused("url", "a host name ending in a dot is not taken");
  const host = urlHost(u);
  if (!host) throw refused("url", "the URL has no host");
  const path = u.pathname;
  if (!/^\/[A-Za-z0-9._~/-]+$/.test(path) || path.split("/").some((x) => x === "." || x === "..") || path.includes("//") || path.endsWith("/")) throw refused("url", "the URL's path is not a repository's");
  const url = `${u.origin}${path}`;
  let ref: string | undefined;
  if (input.ref !== undefined && input.ref !== null && input.ref !== "") {
    if (typeof input.ref !== "string" || !REF_RE.test(input.ref) || input.ref.includes("@{")) throw refused("ref", "the ref is not a branch, tag or commit name");
    ref = input.ref;
  }
  return { url, host, port: urlPort(u), loopback: u.protocol === "http:", ...(ref ? { ref } : {}), path: skillSubdir(input.path) };
}

export type AddressDeps = { lookup?: LookupFn; timeoutMs?: number };

/**
 * The host's class checked (see the head of this file); the address git is pinned to (undefined for an IP literal:
 * nothing to resolve).
 */
export async function checkSourceAddress(src: GitSource, env: Readonly<Record<string, string | undefined>>, deps: AddressDeps = {}): Promise<{ pin?: string }> {
  try { refreshOwnAddresses(); } catch {}
  const { net, addresses } = await classifyHost(src.host, deps.lookup ?? (dnsLookup as unknown as LookupFn), deps.timeoutMs ?? SKILL_DNS_MS, (why) =>
    why === "dns" ? refused("dns", "the repository's host name did not resolve") : refused("address", "the repository's host is not a public address"));
  const loop = loopbackOnly(env);
  if (loop ? net !== "loopback" : net !== "public") throw refused("address", loop ? "this server fetches skills from loopback addresses only (PIAYN_SKILLS_GIT)" : "the repository's host is not a public address (loopback, LAN and tailnet hosts are refused)");
  if (src.loopback && net !== "loopback") throw refused("scheme", "only https:// repository URLs are taken");
  return isIP(src.host) ? {} : { pin: addresses[0] };
}

/** git's -c http.curloptResolve value for a pinned name. */
export const resolvePin = (src: Pick<GitSource, "host" | "port">, ip: string): string => `${src.host}:${src.port}:${isIP(ip) === 6 ? `[${ip}]` : ip}`;
