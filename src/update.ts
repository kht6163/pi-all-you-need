/**
 * Update check (Stage 10.9o, D548): whether a newer piayn release is out, from GitHub's release list of one fixed
 * repository (the official one, UPDATE_REPO), kept in $PIAYN_HOME/data/update.json (600). Settings > General > About
 * shows it (with the notes) and the sidebar's settings button a dot (/api/me `update`, SSE `update`).
 *
 * Safety: the server itself GETs https://api.github.com/repos/<repo>/releases?per_page=20 — no credentials, no cookies,
 * no redirects (a 3xx is update_redirect: a moved repository is not followed), 20 s, 2 MiB; only the tag, its version,
 * the title, the notes (plain text: control and bidi characters removed, 32 000 characters) and the date are kept, of
 * non-draft, non-prerelease releases whose tag is vYYYY.M.D[-n]; the link is built here, never taken from the answer.
 * No git runs to check (src/update-apply.ts runs git only when the owner presses [Update], D549). When: 60 s after
 * listen, then hourly looks that check when the last good check is a day old; a failure waits about an hour (a rate
 * limit until GitHub's reset), across restarts too (data/update.json); [Check for updates] at most once a minute; the
 * daily look can be switched off (POST /api/update {auto}).
 * The source: UPDATE_REPO unless PIAYN_UPDATE_SOURCE says "off" (no check, no update), another github.com repository
 * ("owner/name", a fork), or — with PIAYN_STUB=1 only — a loopback http://127.0.0.1:<port>/<owner>/<name> (the tests'
 * fake GitHub, tests/helpers/fake-github.ts). A stub server with no value checks nothing (tests never reach GitHub).
 * A release is newer when its version is above package.json's (YYYY.M.D[-n], -n counted from 1): an equal version is
 * not an update, also when the checkout has commits after the release (a development checkout).
 * Imports no server module (src/server.ts and src/features/update.ts import this).
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { writeFileAtomic } from "./home.ts";
import { errLine } from "./mask.ts";
import { Refusal, refuse } from "./refusal.ts";
import { readResponseCapped } from "./stream-read.ts";
import { pkgVersion } from "./version.ts";
import type { MeUpdate, UpdateBadge, UpdateLast, UpdateRelease, UpdateStatus, UpdateStep } from "./shared/update.ts";

export type { MeUpdate, UpdateBadge, UpdateLast, UpdateRelease, UpdateStatus, UpdateStep };

/** The official repository (README's). */
export const UPDATE_REPO = "kht6163/pi-all-you-need";
export const GITHUB_API = "https://api.github.com";
export const GITHUB_WEB = "https://github.com";
export const UPDATE_TIMEOUT_MS = 20_000;
export const UPDATE_MAX_BYTES = 2 * 1024 * 1024;
/** How old the last good check may get before the hourly look checks again. */
export const UPDATE_TTL_MS = 24 * 3600_000;
/** The hourly look (also how long a failure waits); a limit counts as reached within half of it (src/prices.ts within). */
export const UPDATE_CHECK_MS = 3600_000;
/** The first look after listen: not at once (a start has other work; a restart loop does not ask every time). */
export const UPDATE_FIRST_MS = 60_000;
/** [Check for updates] at most this often (429 update_too_soon). */
export const UPDATE_CHECK_MIN_MS = 60_000;
/** A rate limit's reset further ahead than this is cut to it (a hostile or broken header does not stop checks for good). */
export const UPDATE_MAX_WAIT_MS = 24 * 3600_000;
export const MAX_RELEASES = 20;
export const NOTES_MAX = 32_000;
export const NAME_MAX = 200;
/** A release tag piayn makes (AGENTS.md §1, the version rule): vYYYY.M.D, a second push the same day vYYYY.M.D-2. */
export const RELEASE_TAG = /^v(\d{4})\.(\d{1,2})\.(\d{1,2})(?:-(\d{1,3}))?$/;
/** A github.com repository a fork names in PIAYN_UPDATE_SOURCE. */
export const REPO_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

// ---- versions -------------------------------------------------------------------------------------------------------

/** "2026.12.9" -> [2026, 12, 9, 1], "2026.12.9-3" -> [2026, 12, 9, 3]; anything else (0.0.0, a semver prerelease): undefined. */
export function parseVersion(v: string): [number, number, number, number] | undefined {
  const m = /^(\d{4})\.(\d{1,2})\.(\d{1,2})(?:-(\d{1,3}))?$/.exec(v);
  if (!m) return undefined;
  const n = m[4] === undefined ? 1 : Number(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), n];
}
/** <0, 0, >0 as a is below, equal to, above b (both parsed; an unparsed one is below every parsed one). */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

// ---- the list (plain text only) -------------------------------------------------------------------------------------

const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;
// (Stage 10.9w, SR13 O3) every format character (bidi overrides, isolates and marks, zero widths, BOM, soft hyphen, tags:
// \p{Cf}, as web/lib/mcp.ts mcpVisible) and the line and paragraph separators
const INVISIBLE = /[\p{Cf}\u2028\u2029]/gu;
/** Notes as plain text: no \r, no control characters but \n and \t, no format characters, at most NOTES_MAX characters. */
export function cleanNotes(s: unknown): string {
  if (typeof s !== "string") return "";
  const t = s.toWellFormed().replace(/\r/g, "").replace(CONTROL, "").replace(INVISIBLE, "");
  return t.length > NOTES_MAX ? `${t.slice(0, NOTES_MAX)}…` : t;
}
/** A title: one line of plain text, at most NAME_MAX characters. */
export function cleanName(s: unknown): string {
  if (typeof s !== "string") return "";
  const t = s.toWellFormed().replace(/[\r\n\t]+/g, " ").replace(CONTROL, "").replace(INVISIBLE, "").trim();
  return t.length > NAME_MAX ? `${t.slice(0, NAME_MAX)}…` : t;
}
export const releaseUrl = (repo: string, tag: string) => `${GITHUB_WEB}/${repo}/releases/tag/${tag}`;

const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const own = (o: Record<string, unknown>, k: string) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

/** One kept release from its parts (the answer's or data/update.json's), or undefined when its tag is not a release tag. */
function keep(repo: string, tag: unknown, name: unknown, notes: unknown, published: unknown): UpdateRelease | undefined {
  if (typeof tag !== "string" || !RELEASE_TAG.test(tag)) return undefined;
  const at = typeof published === "number" ? published : typeof published === "string" ? Date.parse(published) : NaN;
  return { tag, version: tag.slice(1), name: cleanName(name), notes: cleanNotes(notes), ...(Number.isFinite(at) && at > 0 ? { publishedAt: at } : {}), url: releaseUrl(repo, tag) };
}
const newestFirst = (list: UpdateRelease[]) => {
  const seen = new Set<string>();
  return list.sort((a, b) => compareVersions(b.version, a.version)).filter((r) => (seen.has(r.tag) ? false : (seen.add(r.tag), true))).slice(0, MAX_RELEASES);
};

/**
 * GitHub's release list -> the kept releases, newest first, one per tag, at most MAX_RELEASES: not a draft, not a
 * prerelease, a release tag; only tag, version, name, notes, publishedAt (html_url, author, assets, target_commitish are
 * dropped). Not an array: undefined (update_bad_answer).
 */
export function pickReleases(repo: string, json: unknown): UpdateRelease[] | undefined {
  if (!Array.isArray(json)) return undefined;
  const out: UpdateRelease[] = [];
  for (const item of json.slice(0, 100)) {
    const o = rec(item);
    if (!o || own(o, "draft") === true || own(o, "prerelease") === true) continue;
    const r = keep(repo, own(o, "tag_name"), own(o, "name"), own(o, "body"), own(o, "published_at"));
    if (r) out.push(r);
  }
  return newestFirst(out);
}

// ---- the source -----------------------------------------------------------------------------------------------------

/** Where releases are looked up and fetched from. */
export type UpdateSource = {
  /** "owner/name". */
  repo: string;
  /** The repository's REST base: https://api.github.com/repos/<repo> (a stub's loopback: <base>/repos/<repo>). */
  api: string;
  /** The repository's git URL: https://github.com/<repo>.git (a stub's loopback: <base>/git/<repo>.git). */
  git: string;
  /** A stub's loopback fake (git over http: allowed). */
  loopback: boolean;
};
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const githubSource = (repo: string): UpdateSource => ({ repo, api: `${GITHUB_API}/repos/${repo}`, git: `${GITHUB_WEB}/${repo}.git`, loopback: false });
const okRepo = (repo: string) => REPO_NAME.test(repo) && !repo.split("/").some((p) => p === "." || p === ".." || p.endsWith(".git"));

/**
 * PIAYN_UPDATE_SOURCE -> the source (none: off). Unset or empty: the official repository, except on a stub server
 * (none: tests never reach GitHub). "off": none. "owner/name": that github.com repository. With `stub` only:
 * http://127.0.0.1|localhost|[::1]:<port>/<owner>/<name> (no user, query or fragment). Anything else: error bad_source
 * (none, and the server logs it).
 */
/** Why PIAYN_UPDATE_SOURCE is refused (the server logs it). */
const SOURCE_ERRORS = { bad_source: {} } as const;
export function updateSource(env: string | undefined, stub: boolean): { source?: UpdateSource; error?: keyof typeof SOURCE_ERRORS } {
  const v = (env ?? "").trim();
  if (!v) return stub ? {} : { source: githubSource(UPDATE_REPO) };
  if (v.toLowerCase() === "off") return {};
  if (okRepo(v)) return { source: githubSource(v) };
  if (!stub) return { error: "bad_source" };
  let u: URL;
  try { u = new URL(v); } catch { return { error: "bad_source" }; }
  if (u.protocol !== "http:" || !LOOPBACK.has(u.hostname) || u.username || u.password || u.search || u.hash) return { error: "bad_source" };
  const repo = u.pathname.replace(/^\/+|\/+$/g, "");
  if (!okRepo(repo)) return { error: "bad_source" };
  return { source: { repo, api: `${u.origin}/repos/${repo}`, git: `${u.origin}/git/${repo}.git`, loopback: true } };
}

/**
 * (D549) The checkout an update looks at and moves: the server's own (bin/piayn.ts `repo`) — but on a stub server only
 * PIAYN_UPDATE_ROOT (an absolute path, the tests' temporary checkout), else none: a test server never touches the
 * worktree it runs from.
 */
export function updateRoot(env: string | undefined, stub: boolean, repo: string): string | undefined {
  if (!stub) return repo;
  const v = (env ?? "").trim();
  return v && isAbsolute(v) ? v : undefined;
}

// ---- GitHub GET -----------------------------------------------------------------------------------------------------

/** A refusal of [Check for updates] (src/features/update.ts answers it unmasked: fixed English texts). */
export class UpdateError extends Refusal {
  static override mask = "none" as const;
}
/** GitHub's failures: their sentences (502). */
const FETCH_ERRORS = {
  update_redirect: "GitHub answered with a redirect (not followed): the repository may have moved",
  update_http: "GitHub answered with an error",
  update_rate_limited: "GitHub's rate limit for this address is used up; try again later",
  update_too_large: "GitHub's answer is larger than allowed",
  update_timeout: "GitHub did not answer in time",
  update_unreachable: "cannot reach GitHub",
  update_bad_answer: "GitHub's answer is not a release list",
} as const;
type FetchErrorCode = keyof typeof FETCH_ERRORS;
export const fetchError = (code: FetchErrorCode, params?: Record<string, unknown>) => refuse(UpdateError, code, FETCH_ERRORS[code], { status: 502, params });

export type GetJsonOptions = { fetch?: typeof fetch; timeoutMs?: number; maxBytes?: number; signal?: AbortSignal; userAgent?: string; now?: () => number };

/**
 * GETs one GitHub REST URL as JSON: no credentials, no redirects, `timeoutMs`, `maxBytes`. UpdateError (502) with
 * update_redirect, update_http {status}, update_rate_limited {resetAt?}, update_timeout, update_unreachable,
 * update_too_large, update_bad_answer (not JSON).
 */
export async function getGithubJson(url: string, o: GetJsonOptions = {}): Promise<unknown> {
  const now = o.now ?? Date.now;
  const signal = AbortSignal.any([AbortSignal.timeout(o.timeoutMs ?? UPDATE_TIMEOUT_MS), ...(o.signal ? [o.signal] : [])]);
  const timedOut = (e: any) => signal.aborted || e?.name === "TimeoutError" || e?.name === "AbortError";
  let res: Response;
  try {
    // redirect "manual": a 3xx is answered as is, never followed; no credentials or cookies are sent
    res = await (o.fetch ?? fetch)(url, {
      redirect: "manual", signal, credentials: "omit",
      headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": o.userAgent ?? "piayn" },
    });
  } catch (e: any) { throw fetchError(timedOut(e) ? "update_timeout" : "update_unreachable"); }
  try {
    if (res.status >= 300 && res.status < 400) throw fetchError("update_redirect");
    const remaining = res.headers.get("x-ratelimit-remaining"), retry = res.headers.get("retry-after");
    if (res.status === 429 || (res.status === 403 && (remaining === "0" || retry !== null))) {
      const t = now();
      let at = retry !== null && /^\d{1,9}$/.test(retry.trim()) ? t + Number(retry.trim()) * 1000 : NaN;
      const reset = res.headers.get("x-ratelimit-reset");
      if (!Number.isFinite(at) && reset && /^\d{1,12}$/.test(reset.trim())) at = Number(reset.trim()) * 1000;
      const resetAt = Number.isFinite(at) ? Math.min(Math.max(at, t), t + UPDATE_MAX_WAIT_MS) : undefined;
      throw fetchError("update_rate_limited", resetAt !== undefined ? { resetAt } : undefined);
    }
    if (res.status < 200 || res.status >= 300) throw fetchError("update_http", { status: res.status });
    let text: string;
    try { text = await readResponseCapped(res, o.maxBytes ?? UPDATE_MAX_BYTES, () => fetchError("update_too_large")); } catch (e: any) {
      if (e instanceof UpdateError) throw e;
      throw fetchError(timedOut(e) ? "update_timeout" : "update_unreachable");
    }
    try { return JSON.parse(text); } catch { throw fetchError("update_bad_answer"); }
  } finally {
    if (!res.bodyUsed) await res.body?.cancel().catch(() => {});
  }
}

// ---- the book (timer, file, status) ---------------------------------------------------------------------------------

export type UpdateBookOptions = {
  file: string;
  log?: (...a: unknown[]) => void;
  /** PIAYN_STUB=1: no source unless `source` names one (a loopback one is taken then only). */
  stub?: boolean;
  /** PIAYN_UPDATE_SOURCE as set. */
  source?: string;
  /** The running server's version (src/version.ts versionInfo). */
  current: () => { version: string; commit?: string };
  /** The checkout the update looks at (updateRoot); undefined: none (no `disk`, no apply). */
  root?: string;
  supervised?: boolean;
  service?: boolean;
  now?: () => number;
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  ttlMs?: number;
  checkMs?: number;
  firstMs?: number;
  checkMinMs?: number;
  /** The timers start() sets (tests give their own: no wall-clock waits). */
  timers?: { after(ms: number, fn: () => void): () => void; every(ms: number, fn: () => void): () => void };
};

export type UpdateBook = {
  status(): UpdateStatus;
  /** /api/me's `update`: only when a newer release is out. */
  badge(): MeUpdate | undefined;
  setAuto(on: boolean): UpdateStatus;
  /** [Check for updates] (coalesced): UpdateError update_off 409, update_too_soon / update_rate_limited 429, fetch codes 502. */
  check(): Promise<UpdateStatus>;
  /** The SSE `update` event's listener (called when what it carries changes, and when the switch changes). */
  onChange(fn: (b: UpdateBadge) => void): void;
  /** The background look once (the timers' callback; a test calls it with its own clock): the check it started, if any. */
  tick(): Promise<unknown> | undefined;
  /** After listen: the first look UPDATE_FIRST_MS later, then hourly. */
  start(): void;
  close(): void;
  readonly source: UpdateSource | undefined;
  readonly root: string | undefined;
  /** (D549) GitHub's REST GET with this book's limits (the apply's tag check). */
  getJson(url: string): Promise<unknown>;
  /** (D549) An [Update]'s step (undefined: none under way): in the status and the SSE event; a check meanwhile is 409 update_busy. */
  setApplying(step: UpdateStep | undefined): void;
  /** (D549) The last [Update]'s result, kept in data/update.json. */
  setLast(last: UpdateLast | undefined): void;
  /** (D549) The checkout's package.json is read again at the next status (after a move). */
  refreshDisk(): void;
  /** Resolves once no check is under way (an apply waits for one to land, and judges by its result). */
  idle(): Promise<void>;
};

const timersReal = {
  after(ms: number, fn: () => void) { const t = setTimeout(fn, ms); (t as any).unref?.(); return () => clearTimeout(t); },
  every(ms: number, fn: () => void) { const t = setInterval(fn, ms); (t as any).unref?.(); return () => clearInterval(t); },
};
const CODE = /^[a-z_]{1,40}$/;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

export function createUpdateBook(o: UpdateBookOptions): UpdateBook {
  const log = o.log ?? (() => {});
  const now = o.now ?? Date.now;
  const ttlMs = o.ttlMs ?? UPDATE_TTL_MS, checkMs = o.checkMs ?? UPDATE_CHECK_MS, firstMs = o.firstMs ?? UPDATE_FIRST_MS, checkMinMs = o.checkMinMs ?? UPDATE_CHECK_MIN_MS;
  const timers = o.timers ?? timersReal;
  const src = updateSource(o.source, !!o.stub);
  if (src.error) log("update: PIAYN_UPDATE_SOURCE refused (\"off\", a github.com \"owner/name\", or a loopback URL on a stub server); updates are not checked");
  const source = src.source;
  const repo = source?.repo;

  let auto = true;
  let checkedAt: number | undefined;
  let lastError: { code: string; at: number; resetAt?: number } | undefined;
  let releases: UpdateRelease[] = [];
  let lastAttempt = -Infinity;
  let inflight: Promise<UpdateStatus> | undefined;
  let stops: Array<() => void> = [];
  let closed = false;
  const closer = new AbortController();
  const listeners: Array<(b: UpdateBadge) => void> = [];
  let sentBadge = "";
  let applying: { step: UpdateStep; since: number } | undefined;
  let last: UpdateLast | undefined;

  // data/update.json (a missing or broken file: the defaults, the daily look on)
  if (existsSync(o.file)) {
    try {
      const raw = JSON.parse(readFileSync(o.file, "utf8"));
      if (raw?.v !== 1) throw new Error("unknown version");
      if (typeof raw.auto === "boolean") auto = raw.auto;
      checkedAt = num(raw.checkedAt);
      const e = rec(raw.lastError);
      if (e && typeof e.code === "string" && CODE.test(e.code) && num(e.at)) lastError = { code: e.code, at: e.at as number, ...(num(e.resetAt) ? { resetAt: Math.min(e.resetAt as number, now() + UPDATE_MAX_WAIT_MS) } : {}) }; // (SR13 O4: from now — the file's `at` may be ahead)
      // the kept list is checked again (the file is not trusted more than GitHub's answer); another source's is dropped
      if (repo && raw.repo === repo && Array.isArray(raw.releases)) {
        releases = newestFirst(raw.releases.slice(0, 100).map((r: any) => (rec(r) ? keep(repo, r.tag, r.name, r.notes, r.publishedAt) : undefined)).filter((r: UpdateRelease | undefined): r is UpdateRelease => !!r));
      } else checkedAt = undefined;
      last = lastOf(raw.last);
    } catch (e: any) {
      log(`update: ${o.file} unreadable (${errLine(e, 120)}); starting with the defaults`);
    }
  }
  const save = () => {
    try {
      writeFileAtomic(o.file, JSON.stringify({ v: 1, auto, ...(repo ? { repo } : {}), ...(checkedAt !== undefined ? { checkedAt } : {}), ...(lastError ? { lastError } : {}), releases, ...(last ? { last } : {}) }));
    } catch (e: any) { log(`update: cannot write ${o.file}: ${errLine(e, 120)}`); }
  };

  // the checkout on disk: package.json's version, read again at most every 10 s (no git here: /api/me asks on the request
  // path, and a synchronous git would hold the server)
  let diskAt = -Infinity, diskCached: { version: string } | undefined;
  // the checkout's version when this server started: another one now means an update (or a hand-run pull) since
  const startDisk = o.root ? pkgVersion(o.root) : undefined;
  const getJson = (url: string) => getGithubJson(url, { fetch: o.fetch, timeoutMs: o.timeoutMs, maxBytes: o.maxBytes, signal: closer.signal, userAgent: `piayn/${o.current().version}`, now });
  const disk = () => {
    if (!o.root) return undefined;
    if (now() - diskAt >= 10_000 || now() < diskAt) { diskCached = { version: pkgVersion(o.root) }; diskAt = now(); }
    return diskCached;
  };

  const status = (): UpdateStatus => {
    const current = o.current();
    const d = disk();
    const base = d?.version ?? current.version;
    const newer = source ? releases.filter((r) => compareVersions(r.version, base) > 0) : [];
    const top = source ? releases[0] : undefined;
    const available = newer.length > 0;
    return {
      source: repo ?? "off", auto, checking: !!inflight,
      ...(checkedAt !== undefined ? { checkedAt } : {}),
      ...(lastError ? { lastError: { ...lastError } } : {}),
      current: { version: current.version, ...(current.commit ? { commit: current.commit } : {}) },
      ...(d ? { disk: { ...d } } : {}),
      restartNeeded: !!d && startDisk !== undefined && d.version !== startDisk,
      supervised: !!o.supervised, service: !!o.service,
      ...(top ? { latest: { tag: top.tag, version: top.version, name: top.name, ...(top.publishedAt ? { publishedAt: top.publishedAt } : {}), url: top.url } } : {}),
      releases: newer,
      ...(available && newer.length === releases.length && releases.length >= MAX_RELEASES ? { more: true as const } : {}),
      available,
      ...(top && parseVersion(base) && compareVersions(base, top.version) > 0 ? { ahead: true as const } : {}),
      ...(applying ? { applying: { ...applying } } : {}),
      ...(last ? { last: { ...last } } : {}),
    };
  };
  const badgeOf = (s: UpdateStatus): UpdateBadge => ({ available: s.available, ...(s.available && s.latest ? { version: s.latest.version } : {}), ...(s.applying ? { applying: s.applying } : {}), restartNeeded: s.restartNeeded });
  const tell = (force = false) => {
    const b = badgeOf(status());
    const k = JSON.stringify(b);
    if (!force && k === sentBadge) return;
    sentBadge = k;
    for (const fn of listeners) { try { fn(b); } catch {} }
  };

  const settled = (): UpdateStatus => { inflight = undefined; return status(); };
  const run = (): Promise<UpdateStatus> => {
    lastAttempt = now();
    const was = releases[0]?.tag;
    inflight = (async () => {
      try {
        const json = await getJson(`${source!.api}/releases?per_page=${MAX_RELEASES}`);
        const list = pickReleases(source!.repo, json);
        if (!list) throw fetchError("update_bad_answer");
        if (closer.signal.aborted) return settled();
        releases = list;
        checkedAt = now();
        lastError = undefined;
        save();
        if (list[0] && list[0].tag !== was) log(`update: the newest release is ${list[0].tag}${compareVersions(list[0].version, disk()?.version ?? o.current().version) > 0 ? " (newer than this checkout)" : ""}`);
        const s = settled();
        tell();
        return s;
      } catch (e: any) {
        const err = e instanceof UpdateError ? e : fetchError("update_unreachable");
        if (closer.signal.aborted) throw err;
        const resetAt = num(err.params?.resetAt);
        lastError = { code: err.code, at: now(), ...(resetAt ? { resetAt } : {}) };
        save();
        log(`update: check failed (${err.code}${resetAt ? `, until ${new Date(resetAt).toISOString()}` : ""})`);
        throw err;
      } finally { inflight = undefined; }
    })();
    return inflight;
  };

  /** Whether `at` is less than `limit` ago, within half a look (a time ahead of the clock is not). */
  const within = (at: number, limit: number) => { const age = now() - at; return age >= 0 && age < limit - checkMs / 2; };
  const tick = () => {
    if (!auto || !source || inflight || closed) return undefined;
    if (checkedAt !== undefined && within(checkedAt, ttlMs)) return undefined;
    if (lastError) {
      if (lastError.resetAt !== undefined ? now() < lastError.resetAt : within(lastError.at, checkMs)) return undefined;
    }
    return run().catch(() => {});
  };

  return {
    status,
    badge() {
      const s = status();
      return s.available && s.latest ? { available: true, version: s.latest.version } : undefined;
    },
    setAuto(on: boolean) {
      if (auto !== on) { auto = on; save(); } // (the route logs it, with the peer)
      tell(true);
      return status();
    },
    check() {
      if (!source) return Promise.reject(refuse(UpdateError, "update_off", "this server does not check for updates (PIAYN_UPDATE_SOURCE)", { status: 409 }));
      if (inflight) return inflight;
      if (applying) return Promise.reject(refuse(UpdateError, "update_busy", "an update is under way", { status: 409 }));
      if (now() - lastAttempt < checkMinMs) return Promise.reject(refuse(UpdateError, "update_too_soon", "updates were just checked; try again in a minute", { status: 429 }));
      if (lastError?.resetAt !== undefined && now() < lastError.resetAt) return Promise.reject(refuse(UpdateError, "update_rate_limited", FETCH_ERRORS.update_rate_limited, { status: 429, params: { resetAt: lastError.resetAt } }));
      return run();
    },
    onChange(fn) { listeners.push(fn); },
    tick,
    start() {
      if (stops.length || closed) return;
      stops.push(timers.after(firstMs, () => {
        if (closed) return;
        void tick();
        stops.push(timers.every(checkMs, () => void tick()));
      }));
    },
    close() {
      closed = true;
      for (const s of stops) s();
      stops = [];
      closer.abort();
    },
    source,
    root: o.root,
    getJson,
    setApplying(step) {
      applying = step ? { step, since: applying?.since ?? now() } : undefined; // since: when the [Update] began
      tell();
    },
    setLast(l) { last = l; save(); },
    refreshDisk() { diskAt = -Infinity; tell(); },
    async idle() { try { await inflight; } catch {} },
  };
}

/** data/update.json's `last`, checked again (undefined: none or not that shape). */
function lastOf(raw: unknown): UpdateLast | undefined {
  const r = rec(raw), from = rec(r?.from), to = rec(r?.to);
  const hex = (v: unknown) => typeof v === "string" && /^[0-9a-f]{40,64}$/.test(v);
  // (D551) a package install's: specs instead of commits (printable, short)
  const spec = (v: unknown) => typeof v === "string" && /^[\x21-\x7e]{1,200}$/.test(v);
  const git = hex(from?.sha) && hex(to?.sha), pkg = !git && spec(to?.spec) && typeof from?.spec === "string" && from.spec.length <= 200;
  if (!r || !from || !to || !num(r.at) || typeof r.ok !== "boolean" || !(git || pkg) || typeof to.tag !== "string" || !RELEASE_TAG.test(to.tag)) return undefined;
  return {
    at: r.at as number, ok: r.ok,
    ...(typeof r.code === "string" && CODE.test(r.code) ? { code: r.code } : {}),
    ...(r.pending === true ? { pending: true as const } : {}),
    from: { ...(git ? { sha: from.sha as string } : { spec: cleanName(from.spec) }), version: typeof from.version === "string" ? cleanName(from.version).slice(0, 40) : "", ...(from.branch === "main" ? { branch: "main" } : {}) },
    to: { ...(git ? { sha: to.sha as string } : { spec: to.spec as string }), tag: to.tag },
    ...(typeof r.rolledBack === "boolean" ? { rolledBack: r.rolledBack } : {}),
    ...(r.depsRestored === false ? { depsRestored: false as const } : {}),
    ...(pkg && spec(r.back) ? { back: r.back as string } : {}),
    ...(r.restart === "auto" || r.restart === "manual" ? { restart: r.restart } : {}),
  };
}
