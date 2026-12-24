// (Stage 10.9o, D548) GET /api/update's answer, the SSE `update` event and /api/me's `update`, shared by the server
// (src/update.ts, src/features/update.ts) and the web UI (web/features/about). Types only (D415): no node: or Bun API.

/** One GitHub release kept from the list (src/update.ts pickReleases): plain text only, the link built by the server. */
export type UpdateRelease = {
  /** The tag, vYYYY.M.D[-n]. */
  tag: string;
  /** The tag without its "v". */
  version: string;
  /** The release's title (at most 200 characters). */
  name: string;
  /** The release notes as plain text (control and bidi characters removed, at most 32 000 characters). */
  notes: string;
  /** When it was published, ms (absent when GitHub gave no date). */
  publishedAt?: number;
  /** https://github.com/<owner>/<name>/releases/tag/<tag>, made by the server (never the answer's own URL). */
  url: string;
};

/**
 * (D549) Whether [Update] can move this checkout, or why not (a code with its params; `params.commands`: what to run by
 * hand). (D551) how "package": a bun global package, reinstalled at the release with `bun add -g`.
 */
export type UpdateApply = { ok: true; how: "branch" | "detached" } | { ok: true; how: "package"; via: "npm" | "github" } | { ok: false; code: string; params?: Record<string, unknown> };
/** (D551) "install": a package install's `bun add -g` (it has verify, install, deps, check; a checkout fetch, verify, move, deps, check). */
export type UpdateStep = "fetch" | "verify" | "move" | "install" | "deps" | "check";
/**
 * (D549) The last [Update] this home made (data/update.json). (Stage 10.9w, SR13 O1; Stage 13.3e: before the checkout
 * moves, taken back when nothing moved) Written before its check, as {ok: false, pending: true, code: "update_unchecked"}, then replaced by the result ({ok: true} or
 * update_check_failed with rolledBack): `pending` while no [Update] is under way (`applying` absent) means the server
 * ended in the middle — the checkout may be at `to` unchecked (back by hand: `git reset --keep <from.sha>`).
 * (D551) A package install's has `spec` (G's spec of piayn before; the one installed) instead of the commits.
 * (Stage 13.2f) depsRestored false: rolled back, but the old bun.lock's packages could not be installed again. `back`:
 * the spec that installs a package's version before (from.spec may be a range). A record from before has neither.
 * (Stage 13.3e) Once the disk was seen as it was before, by hand too, `rolledBack` is true and `pending` gone; seen
 * whole at another version, `pending` alone is gone.
 */
export type UpdateLast = {
  at: number; ok: boolean; code?: string; pending?: true;
  from: { sha?: string; version: string; branch?: string; spec?: string };
  to: { sha?: string; tag: string; spec?: string };
  rolledBack?: boolean; depsRestored?: false; back?: string; restart?: "auto" | "manual";
};
/**
 * (Stage 13.2f) What the last [Update] left on disk that a restart may not come up with, as the disk is now: "back" (the
 * new version is there and was not rolled back) or "deps" (rolled back, the packages are not the old bun.lock's).
 * `commands`: what to run by hand (a checkout's in piayn's folder), absent when none is known to be right.
 * (Stage 13.3e) `lock`: git's index.lock is there (its path, from piayn's folder), so the commands are refused until it is gone.
 */
export type UpdateUnfinished = { what: "back" | "deps"; lock?: string; commands?: string[] };

export type UpdateStatus = {
  /** The repository releases are looked up in ("owner/name"), or "off" (PIAYN_UPDATE_SOURCE=off, a stub server without one, a refused value). */
  source: string;
  /** The daily look (Settings > General > About; data/update.json). [Check for updates] works either way. */
  auto: boolean;
  /** A check is under way. */
  checking: boolean;
  /** The last check that worked, ms. */
  checkedAt?: number;
  /** The last check's failure (resetAt: GitHub's rate limit lifts then, ms). */
  lastError?: { code: string; at: number; resetAt?: number };
  /** The running server's version (read when it started). */
  current: { version: string; commit?: string };
  /** The checkout on disk (absent when this server updates no checkout: a stub server without PIAYN_UPDATE_ROOT). */
  disk?: { version: string; commit?: string };
  /** The checkout's version is not the one it had when this server started (an update, a hand-run pull): a restart takes it. */
  restartNeeded: boolean;
  /** Under a supervisor (a restart can be made from the page); `service`: a systemd / launchd service's. */
  supervised: boolean;
  service: boolean;
  /** The newest release (without its notes). */
  latest?: Omit<UpdateRelease, "notes">;
  /** The releases newer than this checkout, newest first (at most 20). */
  releases: UpdateRelease[];
  /** Every release on the list's page is newer: older ones are on GitHub only. */
  more?: true;
  /** The newest release is newer than this checkout. */
  available: boolean;
  /** This checkout is newer than the newest release (a development checkout). */
  ahead?: true;
  /** (D549) Only while `available`. */
  apply?: UpdateApply;
  /** (D549) An [Update] under way: its step and since when. */
  applying?: { step: UpdateStep; since: number };
  last?: UpdateLast;
  unfinished?: UpdateUnfinished;
};

/** The SSE `update` event (every open stream gets it, so no notes). */
export type UpdateBadge = { available: boolean; version?: string; applying?: { step: UpdateStep; since: number }; restartNeeded: boolean };
/** /api/me's `update` (absent when there is nothing to update to): the settings button's dot. */
export type MeUpdate = { available: true; version: string };
