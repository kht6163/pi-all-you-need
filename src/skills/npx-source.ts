/**
 * The source of an npx skills add (Stage 11.1d, D562): piayn reads it before the CLI does and gives the CLI only what it
 * built from checked parts — a public github.com or gitlab.com repository over https. The CLI's own parser (skills
 * 1.10.1 parseSource) takes far more: local paths, ssh and git@ URLs, any host's git URL, GitHub Enterprise hosts
 * (GH_HOST), Azure Repos, mirrored paths, well-known sites and bare domains, download URLs (raw.githubusercontent.com,
 * archive/releases), notion; every one of them is refused here.
 * Taken:
 * - `owner/repo`, `owner/repo@skill` (the skill goes to `-s`; a version or commit after @ is a ref, as the CLI reads it),
 *   `owner/repo/<path>` (no ref: given as that shorthand, rebuilt from its checked parts — the CLI's https form needs a
 *   ref before a path), `github:owner/repo…`, `gitlab:group/…/repo`;
 * - `https://github.com/o/r[.git][/tree/<ref>[/<path>]]`, `https://gitlab.com/<g>/…/<r>[.git][/-/tree/<ref>[/<path>]]`.
 * The parts: a GitHub owner [A-Za-z0-9][A-Za-z0-9-]*, a GitLab group or a repository [A-Za-z0-9][A-Za-z0-9._-]*, a ref's
 * and a path's segments [A-Za-z0-9_.][A-Za-z0-9._-]* and never ., .. or .git in any case (Stage 11.1j, SR16 F8) (no %, no -, nothing a URL decoder or the CLI's
 * other branches read differently). At most NPX_SOURCE_MAX characters, no control or bidi characters, no leading -.
 * The answer to anything else: NpxError 400 skill_source_refused {reason}.
 */
import { Refusal, refuse } from "../refusal.ts";

/** A refusal of the npx skills runner (fixed English texts; src/skills/npx-run.ts re-exports it). */
export class NpxError extends Refusal {}

export const NPX_SOURCE_MAX = 512;

export type NpxSource = {
  /** What the CLI gets as its source argument. */
  arg: string;
  host: "github.com" | "gitlab.com";
  /** owner/repo, or a GitLab group path and repo. */
  repo: string;
  ref?: string;
  path?: string;
  /** A skill named after @ (the runner passes it with -s). */
  skill?: string;
};

export type SourceRefusal = "empty" | "too_long" | "control" | "dash" | "ssh" | "http" | "file" | "ext" | "scheme" | "local" | "fragment" | "query" | "userinfo" | "port" | "host" | "shape" | "name";

const reject = (reason: SourceRefusal): never => { throw refuse(NpxError, "skill_source_refused", `this skill source is not taken (${reason})`, { status: 400, params: { reason } }); };

const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const PART = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SEGMENT = /^(?!\.\.?$)(?!\.[Gg][Ii][Tt]$)[A-Za-z0-9_.][A-Za-z0-9._-]{0,99}$/;
const NAME = /^[A-Za-z0-9_][\w.-]{0,63}$/;
const VERSION_PIN = /^(?:v?\d+(?:\.\d+)+(?:-[0-9A-Za-z.-]+)?|[0-9a-f]{40})$/;
// C0, DEL, C1, zero-width, bidi and line separators
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

const repoName = (r: string): string => { const s = r.replace(/\.git$/, ""); if (!PART.test(s) || s === "." || s === "..") reject("name"); return s; };
const segments = (parts: string[], max: number): string[] => { if (parts.length > max || parts.some((p) => !SEGMENT.test(p))) reject("name"); return parts; };

function github(owner: string, repo: string, ref: string | undefined, path: string[], skill?: string): NpxSource {
  if (!OWNER.test(owner)) reject("name");
  const r = repoName(repo);
  if (ref !== undefined) segments([ref], 1);
  segments(path, 16);
  const base = `https://github.com/${owner}/${r}`;
  const p = path.join("/");
  const arg = ref !== undefined ? `${base}/tree/${ref}${p ? `/${p}` : ""}` : p ? `${owner}/${r}/${p}` : base;
  return { arg, host: "github.com", repo: `${owner}/${r}`, ...(ref !== undefined ? { ref } : {}), ...(p ? { path: p } : {}), ...(skill !== undefined ? { skill } : {}) };
}

function gitlab(repoParts: string[], ref: string | undefined, path: string[]): NpxSource {
  if (repoParts.length < 2 || repoParts.length > 8) reject("shape");
  const parts = [...repoParts.slice(0, -1), repoName(repoParts.at(-1)!)];
  if (parts.some((p) => !PART.test(p))) reject("name");
  if (ref !== undefined) segments([ref], 1);
  segments(path, 16);
  const repo = parts.join("/"), p = path.join("/");
  const arg = `https://gitlab.com/${repo}${ref !== undefined ? `/-/tree/${ref}${p ? `/${p}` : ""}` : ""}`;
  return { arg, host: "gitlab.com", repo, ...(ref !== undefined ? { ref } : {}), ...(p ? { path: p } : {}) };
}

/** `owner/repo[@x]` or `owner/repo/<path>` (after github: or none). */
function githubShorthand(s: string): NpxSource {
  const segs = s.split("/");
  if (segs.length < 2 || segs.some((x) => x === "")) reject(segs.length < 2 ? "shape" : "name");
  if (segs.slice(1).some((x) => x.includes("@"))) {
    if (segs.length !== 2) reject("name");
    const at = segs[1]!.indexOf("@");
    const repo = segs[1]!.slice(0, at), after = segs[1]!.slice(at + 1);
    if (VERSION_PIN.test(after)) return github(segs[0]!, repo, after, []);
    if (!NAME.test(after)) reject("name");
    return github(segs[0]!, repo, undefined, [], after);
  }
  return github(segs[0]!, segs[1]!, undefined, segs.slice(2));
}

/** Parses an npx skills source; anything not taken: NpxError 400 skill_source_refused {reason}. */
export function parseNpxSource(input: unknown): NpxSource {
  if (typeof input !== "string") return reject("empty");
  const s = input.trim();
  if (!s) return reject("empty");
  if (s.length > NPX_SOURCE_MAX) return reject("too_long");
  if (CONTROL.test(input)) return reject("control");
  if (s.startsWith("-")) return reject("dash");
  if (s.includes("#")) return reject("fragment");
  if (/^git@/i.test(s) || /^[a-z+]*ssh[a-z+]*:/i.test(s)) return reject("ssh");
  if (/^http:/i.test(s)) return reject("http");
  if (/^file:/i.test(s)) return reject("file");
  if (/^ext::/i.test(s)) return reject("ext");
  if (/^github:/.test(s)) return githubShorthand(s.slice("github:".length));
  if (/^gitlab:/.test(s)) {
    const segs = s.slice("gitlab:".length).split("/");
    if (segs.includes("-") || segs.includes("")) return reject("shape");
    return gitlab(segs, undefined, []);
  }
  if (/^https:\/\//i.test(s)) {
    const m = s.match(/^https:\/\/([^/?#]*)([^?#]*)(\?.*)?$/i);
    if (!m) return reject("shape");
    const [, authority, path, query] = m;
    if (authority!.includes("@")) return reject("userinfo");
    if (authority!.includes(":")) return reject("port");
    if (query !== undefined) return reject("query");
    const host = authority!.toLowerCase();
    const raw = path!.replace(/\/$/, "");
    const segs = raw === "" ? [] : raw.split("/").slice(1);
    if (segs.includes("")) return reject("name");
    if (host === "github.com") {
      if (segs.length < 2) return reject("shape");
      const [owner, repo, marker, ...rest] = segs;
      if (marker === undefined) return github(owner!, repo!, undefined, []);
      if (marker !== "tree" || rest.length === 0) return reject("shape");
      return github(owner!, repo!, rest[0], rest.slice(1));
    }
    if (host === "gitlab.com") {
      const dash = segs.indexOf("-");
      if (dash < 0) return gitlab(segs, undefined, []);
      if (segs[dash + 1] !== "tree" || segs.length < dash + 3) return reject("shape");
      return gitlab(segs.slice(0, dash), segs[dash + 2], segs.slice(dash + 3));
    }
    return reject("host");
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return reject("scheme");
  if (s.startsWith("/") || s.startsWith("./") || s.startsWith("../") || s.startsWith("~") || s === "." || s === "..") return reject("local");
  if (s.split("/")[0]!.includes(".")) return reject("host");
  return githubShorthand(s);
}
