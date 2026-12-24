// The cleanup sheet's worktrees and branches of one project's repository (Stage 11.9v, D604; design
// .wt/notes/11.8/design-worktree-life.md §4.8–4.9, design-fix.md §4.3–4.5; user decisions 2026-12-13: a worktree outside
// piayn goes only when it has nothing to lose, a piayn branch left with commits of its own is shown with why). git only
// through the project's backend (this computer, or an SSH host's run mode, one step a channel); it knows no session:
// the caller (src/features/cleanup.ts) gives this home's sessions of the project (GitHome).
// - lookGit: git's worktree list once; each worktree with a folder that no session holds (a live session's own, a deleted
//   one's its finish will remove) is a row: `nested` (inside a session's worktree, live or deleted), `piayn`
//   (<root>/.piayn/worktrees/<n> no session holds: n a session of this home that is deleted, or one it does not know —
//   another piayn server's, maybe) or `outside` (anything else but the main worktree). Its loss is its own and every
//   worktree's inside it, any depth (design-fix §4.4): `clean` when nothing at all is lost and none is locked; with a loss
//   `confirm` (the person may remove it forced after seeing the numbers) only for a deleted session's (nested, piayn),
//   else `manual` (outside piayn, an unknown owner, a live session's: MKW (1) — "in a terminal"); a locked one, one not
//   known (null, or the budget ran out) `manual`; a session's folder inside it `in_use` (Stage 12.9f, D663: any live
//   session on the project's host, of any project, or one not read: GitHome.inUse). Records without a folder:
//   counted (prune's), a locked one listed with the terminal line that unlocks it (piayn never unlocks), a live
//   session's own (its banner's). Branches: refs/heads/piayn/* and this home's sessions' `made` ones (another prefix),
//   unless a live session's own worktree has it checked out; each with branchVerdict (one rev-list against every other
//   branch, remote and tag: its own commits, `unique`) — `safe` (0), `confirm` (n: lost when forced), `checked_out`
//   (in a worktree: where, and the unlock line when that is a locked record), `manual` (not known).
// - actGit: the picks looked at again (a worktree by key and head, a branch by name and tip; else `moved`): deepest
//   worktrees first, each by removeChecked (a clean one with plain removes only — git refuses one that changed; a
//   `confirm` one with `force` forced, the inner ones too: discardNested), its branch by settleBranch's rule (inside a
//   session's worktree any name, a piayn folder's piayn/* one; outside piayn none: not piayn's); then prune (records
//   without a folder, not the locked ones); then the branches (update-ref -d <ref> <tip>: CAS; one with commits of its
//   own only with `force`). The caller holds the repository gate (src/worktrees.ts withRepoGate).
// - (Stage 12.9c, D662) A worktree outside piayn that a session of this home made itself (its meta.madeWorktrees, not
//   gone: src/worktree-track.ts) is in the group `agent` with that session as its owner: a record matches the row whose
//   path its admin folder's gitdir names now (<common>/worktrees/<admin>/gitdir — git rewrites it on a move) while that
//   folder's logs/HEAD still gives the record's fingerprint (`mark`: not another worktree that took the same admin name
//   later). Its loss: `confirm` when its owner is not live (in the trash or deleted: its end removes it forced, the user's
//   decision Q1), else `manual` as outside piayn; its removal settles the branch the record says it made (D601). Its
//   `made` branch is a branch row with its owner (`agent`). One that is not recorded stays outside piayn.
//   (Stage 12.9e) actGit names the records of the `agent` rows it removed (`madeGone`): the caller marks them gone on
//   their owner's meta, so a removal by hand counts no more (the delete line's `made`, the finish's look).
// - (Stage 13.3a, D674) A folder a session in the trash worked in (GitHome.trashed: it can still be restored) says which
//   (`trash`) and is never `clean`: `confirm` at least. One with nothing to lose goes with `force` by plain removes all
//   the same (git refuses one that changed meanwhile); without `force` it stays, `trash`. `force` takes changes only from a
//   pick that says the person saw a loss (`loss`): one that had none when it was looked at stays, `dirty`. A row that is or
//   holds a project's folder says so (`project`: the page does not pick it at first).
// Paths, branch names and subjects are the repository's text: masked. A path inside the root is shown relative to it.
import { createHash } from "node:crypto";
import { maskAll, maskClip } from "./mask.ts";
import { POSIX_PATHS, type PathFlavor } from "./path-flavor.ts";
import type { NamedTrashed } from "./live-folders.ts";
import { projectKeyOs, sameKey, withinKey } from "./platform/path-key.ts";
import { git } from "./project-runner.ts";
import { WORKTREES_DIR } from "./worktree-gone.ts";
import { lookRecorded } from "./worktree-track.ts";
import { branchVerdict, listWorktrees, lookNested, removeChecked, type RemoveErrorCode, type WtBackend, type WtEntry } from "./worktree-life.ts";
import { folderBytes, lossesWithin, worktreeLoss, type WorktreeLoss } from "./worktree-loss.ts";

/** Rows of each kind one look gives at most (`more` past them). */
export const GIT_ITEMS_MAX = 200;

export type GitOwnerState = "live" | "trash" | "deleted";
export type GitOwner = { id: string; title?: string; state: GitOwnerState };
/**
 * A session of this home in the project: `holds` — its worktree is still its own (a live session's; a deleted one's
 * while it is in the trash or its finish has not ended).
 */
export type GitSession = { id: string; title: string; state: GitOwnerState; worktree?: { path: string; branch: string; made?: string }; holds: boolean; made?: readonly GitMade[]; left?: true };
/** (Stage 12.9c) A worktree the session made itself, as its record says (src/worktree-track.ts MadeWorktree, not gone). */
export type GitMade = { path: string; common: string; admin: string; at: number; mark: string; branch?: string; made?: string; how: "bash" | "background" | "shell" };
/** The made records a look reads at most (each: two small files). */
export const MADE_LOOK_MAX = 200;
/**
 * `inUse`: (Stage 12.9f, D663) whether a session works in that folder — any session not deleted, of any project, on
 * this project's host, or one not read (fail closed): src/live-folders.ts workersIn, as the trash's finish asks.
 * `trashed`: (Stage 13.3a, D674) the session in the trash, still restorable, that worked there; `project`: the name of
 * the project in the list whose folder that is, or that is in it.
 */
export type GitHome = { sessions: readonly GitSession[]; owner: (id: string) => Promise<GitOwner | undefined>; inUse: (path: string) => boolean; trashed: (path: string) => NamedTrashed | undefined; project: (path: string) => string | undefined };

export type GitLoss = { changes: number; env: number; unknown: boolean; inner: number; locked: number };
export type WtRow = {
  key: string; path: string; group: "nested" | "piayn" | "agent" | "outside"; owner?: GitOwner; branch?: string; head?: string; detached?: true;
  loss: GitLoss | null; bytes: number | null; locked: { reason?: string } | null;
  remove: "clean" | "confirm" | "manual" | "in_use"; why?: "changes" | "locked" | "unknown"; unlock?: string;
  /** (Stage 12.9c) an agent's worktree its owner's finish left (a worktree inside it with something to lose: Deleted.mw left) */
  left?: true;
  /** (Stage 13.3a, D674) a session in the trash worked there: restored, its folder would be gone */
  trash?: NamedTrashed;
  /** (Stage 13.3a) the project in the list whose folder it is, or that is in it */
  project?: string;
};
export type BranchRow = {
  name: string; tip: string; unique: number | null; last: { subject: string; at: number } | null; owner?: GitOwner;
  why: "unused" | "owner_gone" | "no_worktree"; remove: "safe" | "confirm" | "checked_out" | "manual"; where?: string; unlock?: string;
  /** (Stage 12.9c) a branch its owner's command made with a worktree it made (that record's `made`) */
  agent?: true;
};
export type GitRecords = { prunable: number; locked: { path: string; reason?: string; unlock: string }[]; gone: { id: string; title: string }[] };
export type GitLook = { worktrees: WtRow[]; records: GitRecords; branches: BranchRow[]; unknown: string[]; more: boolean };
/** A row with what only the server keeps: its real path, the branch its removal settles, (Stage 12.9e) an agent row's record. */
type WtFull = WtRow & { abs: string; settle?: string; rec?: { id: string; m: GitMade } };

/** A worktree row's key: its path's (git's) hash, so a request names a row and never a path. */
export const rowKey = (path: string): string => createHash("sha256").update(path).digest("hex").slice(0, 16);
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** Rows by path or name, numbers as numbers (.piayn/worktrees/9 before 13). */
const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
const quote = (P: PathFlavor, s: string) => (P.flavor === "win32" ? `"${s.replace(/"/g, '""')}"` : `'${s.replace(/'/g, `'\\''`)}'`);
/** The terminal line that unlocks a worktree (and prunes its record when its folder is gone): piayn never unlocks one. */
const unlockLine = (P: PathFlavor, root: string, path: string, prune: boolean) =>
  maskAll(`git -C ${quote(P, root)} worktree unlock ${quote(P, path)}${prune ? ` && git -C ${quote(P, root)} worktree prune` : ""}`);

/** The look's helpers of one backend. */
function pathsOf(r: WtBackend, root: string) {
  const P = r.path ?? POSIX_PATHS, os = projectKeyOs(r.kind);
  const same = (a: string, b: string) => sameKey(os, a, b) || P.same(a, b);
  const inside = (p: string, d: string) => (withinKey(os, p, d) || P.within(p, d)) && !same(p, d);
  const shown = (p: string) => maskAll(same(p, root) ? "." : inside(p, root) ? P.rel(root, p) : p);
  return { P, same, inside, shown };
}

/**
 * (Stage 12.9c) The sessions' made records by the folder each names now (src/worktree-track.ts lookRecorded, as the
 * finish reads them: the admin folder's gitdir, the same fingerprint). At most MADE_LOOK_MAX records, the newest first.
 */
async function madeByPath(r: WtBackend, home: GitHome): Promise<{ path: string; s: GitSession; m: GitMade }[]> {
  const remote = r.kind !== "local";
  if (remote && !r.fs) return [];
  const b = { fs: r.fs as NonNullable<WtBackend["fs"]>, path: r.path ?? POSIX_PATHS }; // (this computer's: read with node:fs, fs unused)
  const all = home.sessions.flatMap((s) => (s.made ?? []).map((m) => ({ s, m }))).sort((a, b) => b.m.at - a.m.at).slice(0, MADE_LOOK_MAX);
  const found = await Promise.all(all.map(async ({ s, m }) => {
    const x = await lookRecorded(b, remote, m);
    return "path" in x ? { path: x.path, s, m } : undefined;
  }));
  return found.filter((x): x is NonNullable<typeof x> => !!x);
}

const sumLoss = (own: WorktreeLoss | null, n: Awaited<ReturnType<typeof lookNested>> | null): GitLoss => {
  const inner = n && !("unknown" in n) ? n.looks : [];
  return {
    changes: (own?.changes?.count ?? 0) + inner.reduce((s, l) => s + (l.loss?.changes?.count ?? 0), 0),
    env: (own?.env?.count ?? 0) + inner.reduce((s, l) => s + (l.loss?.env?.count ?? 0), 0),
    unknown: !own || !own.changes || !own.env || !n || "unknown" in n || inner.some((l) => !l.loss || !l.loss.changes || !l.loss.env),
    inner: inner.length,
    locked: inner.filter((l) => l.locked).length,
  };
};

const loses = (x: WtRow) => !!x.loss && x.loss.changes + x.loss.env > 0;
/**
 * One project's look (above). `o.keys`: only these rows are looked at (a removal's); `o.names`: only these branches'
 * verdicts; `o.bytes` false: no sizes.
 */
export async function lookGit(r: WtBackend, root: string, home: GitHome, o: { budgetMs: number; parallel: number; keys?: ReadonlySet<string>; names?: ReadonlySet<string>; bytes?: boolean }): Promise<GitLook & { rows: WtFull[]; entries: WtEntry[] }> {
  const { P, same, inside, shown } = pathsOf(r, root);
  const records: GitRecords = { prunable: 0, locked: [], gone: [] };
  const list = await listWorktrees(r, root);
  if ("unknown" in list) return { worktrees: [], rows: [], entries: [], records, branches: [], unknown: [maskAll(list.unknown)], more: false };
  const entries = list.entries;
  // (never the main worktree, a bare one, the root or a folder that holds the root)
  const others = entries.filter((e) => !e.main && !e.bare && !same(e.path, root) && !inside(root, e.path));
  const kinds = await Promise.all(others.map((e) => r.pathKind(e.path, { follow: true }).catch(() => "other" as const)));
  const missing = new Set<string>();
  const unknown: string[] = [];
  const liveOwn = (path: string) => home.sessions.find((s) => s.holds && s.worktree && same(s.worktree.path, path));
  const ownerOf = (s: GitSession): GitOwner => ({ id: s.id, title: s.title, state: s.state });
  const piaynDir = P.join(root, WORKTREES_DIR);
  const made = home.sessions.some((s) => s.made?.length) ? await madeByPath(r, home) : [];
  const rows: WtFull[] = [];
  for (let i = 0; i < others.length; i++) {
    const e = others[i]!, kind = kinds[i];
    if (kind === "missing") {
      missing.add(e.path);
      const holder = liveOwn(e.path);
      if (e.locked) records.locked.push({ path: shown(e.path), ...(e.locked.reason ? { reason: maskClip(e.locked.reason, 200) } : {}), unlock: unlockLine(P, root, e.path, true) });
      else if (holder && holder.state === "live") records.gone.push({ id: holder.id, title: holder.title });
      else records.prunable++;
      continue;
    }
    if (kind !== "dir") { unknown.push(`${shown(e.path)}: not a folder`); continue; }
    const sameOwner = home.sessions.find((s) => s.worktree && same(s.worktree.path, e.path));
    if (sameOwner?.holds) continue; // (a session's own: the session list's, or its finish's)
    const branch = e.branch?.replace(/^refs\/heads\//, "");
    const container = home.sessions.filter((s) => s.worktree && inside(e.path, s.worktree.path)).sort((a, b) => b.worktree!.path.length - a.worktree!.path.length)[0];
    let group: WtRow["group"], owner: GitOwner | undefined, settle: string | undefined, left: true | undefined, made1: WtFull["rec"];
    if (container) { group = "nested"; owner = ownerOf(container); settle = branch; }
    else if (same(P.dirname(e.path), piaynDir)) {
      group = "piayn";
      const m = /^(\d+)(?:-\d+)?$/.exec(P.basename(e.path));
      owner = sameOwner ? ownerOf(sameOwner) : m ? await home.owner(String(Number(m[1]))) : undefined;
      settle = branch?.startsWith("piayn/") ? branch : sameOwner?.worktree?.made === branch ? branch : undefined;
    } else {
      const rec = made.find((x) => same(x.path, e.path));
      if (rec) { group = "agent"; owner = ownerOf(rec.s); settle = rec.m.made && rec.m.made === branch ? branch : undefined; left = rec.s.left; }
      else group = "outside";
      if (rec) made1 = { id: rec.s.id, m: rec.m };
    }
    rows.push({
      key: rowKey(e.path), path: shown(e.path), group, ...(owner ? { owner } : {}), ...(branch ? { branch: maskAll(branch) } : {}),
      ...(e.head ? { head: e.head } : {}), ...(e.detached ? { detached: true as const } : {}),
      ...(left ? { left } : {}), loss: null, bytes: null, locked: e.locked ? { ...(e.locked.reason ? { reason: maskClip(e.locked.reason, 200) } : {}) } : null,
      remove: "manual", why: "unknown", abs: e.path, ...(settle ? { settle } : {}), ...(made1 ? { rec: made1 } : {}),
    });
  }
  const order = { nested: 0, piayn: 1, agent: 2, outside: 3 } as const;
  rows.sort((a, b) => order[a.group] - order[b.group] || byName(a.path, b.path));
  const more = rows.length > GIT_ITEMS_MAX;
  const shownRows = rows.slice(0, GIT_ITEMS_MAX).filter((x) => !o.keys || o.keys.has(x.key));
  const looked = await lossesWithin(shownRows.map((x) => async () => {
    const [own, nested, bytes] = await Promise.all([
      worktreeLoss(r, x.abs, { from: root }).catch(() => null), lookNested(r, root, x.abs, { from: root }).catch(() => null), o.bytes === false ? Promise.resolve(null) : folderBytes(r, x.abs, { from: root }).catch(() => null),
    ]);
    return { loss: sumLoss(own, nested), bytes };
  }), { budgetMs: o.budgetMs, parallel: o.parallel });
  shownRows.forEach((x, i) => {
    const l = looked[i];
    if (l) { x.loss = l.loss; x.bytes = l.bytes; }
    const inUse = home.inUse(x.abs), trash = inUse ? undefined : home.trashed(x.abs);
    if (trash) x.trash = trash;
    const project = home.project(x.abs);
    if (project) x.project = project;
    const forceable = x.group !== "outside" && !!x.owner && x.owner.state !== "live";
    delete x.why;
    if (inUse) x.remove = "in_use";
    else if (x.locked) { x.remove = "manual"; x.why = "locked"; x.unlock = unlockLine(P, root, x.abs, false); }
    else if (!x.loss || x.loss.unknown) { x.remove = "manual"; x.why = "unknown"; }
    else if (x.loss.locked) { x.remove = "manual"; x.why = "locked"; }
    else if (!loses(x)) x.remove = trash ? "confirm" : "clean";
    else if (forceable) x.remove = "confirm";
    else { x.remove = "manual"; x.why = "changes"; }
  });
  const branches = await lookBranches(r, root, home, entries, missing, o);
  return { worktrees: shownRows.map(({ abs: _a, settle: _s, rec: _r, ...row }) => row), rows: shownRows, entries, records, branches: branches.rows, unknown: [...unknown, ...branches.unknown], more: more || branches.more };
}

async function lookBranches(r: WtBackend, root: string, home: GitHome, entries: readonly WtEntry[], missing: ReadonlySet<string>, o: { budgetMs: number; parallel: number; names?: ReadonlySet<string> }): Promise<{ rows: BranchRow[]; unknown: string[]; more: boolean }> {
  const { P, same, shown } = pathsOf(r, root);
  const madeOf = new Map<string, GitSession>();
  for (const s of home.sessions) if (s.worktree?.made) madeOf.set(s.worktree.made, s);
  // (Stage 12.9c) the branches the sessions' commands made with a worktree (a record's `made`)
  const agentMade = new Set<string>();
  for (const s of home.sessions) for (const m of s.made ?? []) if (m.made && !madeOf.has(m.made)) { madeOf.set(m.made, s); agentMade.add(m.made); }
  const extra = [...madeOf.keys()].filter((b) => !b.startsWith("piayn/")).slice(0, GIT_ITEMS_MAX).map((b) => `refs/heads/${b}`);
  const res = await git(r, root, ["for-each-ref", "--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(subject)", "refs/heads/piayn/", ...extra], { maxBytes: 4 * 1024 * 1024 });
  if (res.code !== 0 || res.truncated || res.timedOut) return { rows: [], unknown: ["git for-each-ref failed"], more: false };
  const found = res.stdout.split("\n").filter(Boolean).map((l) => l.split("\0")).filter((f) => f.length >= 4 && f[0]!.startsWith("refs/heads/") && SHA.test(f[1]!));
  const rows: (BranchRow & { look: boolean })[] = [];
  for (const [ref, tip, at, ...subject] of found) {
    const name = ref!.slice("refs/heads/".length);
    const holder = entries.find((e) => e.branch === ref);
    if (holder && home.sessions.some((s) => s.state === "live" && s.holds && s.worktree && same(s.worktree.path, holder.path))) continue; // (a live session's own)
    const sess = madeOf.get(name) ?? (() => { const m = /^piayn\/(\d+)(?:-\d+)?$/.exec(name); return m ? home.sessions.find((s) => s.id === String(Number(m[1]))) : undefined; })();
    const idOf = /^piayn\/(\d+)(?:-\d+)?$/.exec(name)?.[1];
    const owner: GitOwner | undefined = sess ? { id: sess.id, title: sess.title, state: sess.state } : idOf ? await home.owner(String(Number(idOf))) : undefined;
    const agent = agentMade.has(name);
    const why: BranchRow["why"] = owner?.state === "live" ? (!agent && sess?.worktree && sess.holds ? "unused" : "no_worktree") : "owner_gone";
    rows.push({
      name: maskAll(name), tip: tip!, unique: null, last: { subject: maskClip(subject.join("\0"), 200), at: Number(at) || 0 }, ...(owner ? { owner } : {}), why,
      remove: holder ? "checked_out" : "manual",
      ...(holder ? { where: shown(holder.path), ...(holder.locked && missing.has(holder.path) ? { unlock: unlockLine(P, root, holder.path, true) } : {}) } : {}),
      ...(agent ? { agent: true as const } : {}),
      look: !holder && (!o.names || o.names.has(name)),
    });
  }
  rows.sort((a, b) => byName(a.name, b.name));
  const kept = rows.slice(0, GIT_ITEMS_MAX), want = kept.filter((b) => b.look);
  const verdicts = await lossesWithin(want.map((b) => () => branchVerdict(r, root, b.name, { entries })), { budgetMs: o.budgetMs, parallel: o.parallel });
  want.forEach((b, i) => {
    const v = verdicts[i];
    if (!v) return;
    if ("ok" in v) { b.unique = 0; b.remove = "safe"; }
    else if (v.why === "commits") { b.unique = v.unique ?? null; b.remove = b.unique === null ? "manual" : "confirm"; }
    else if (v.why === "checked_out") b.remove = "checked_out";
  });
  return { rows: kept.map(({ look: _l, ...b }) => b), unknown: [], more: rows.length > kept.length };
}

export type GitPick = { worktrees: { key: string; head: string; loss?: true }[]; branches: { name: string; tip: string }[]; prune: boolean; force: boolean };
export type GitDone = { key: string } | { name: string } | { prune: true };
export type GitStayed = ({ key: string } | { name: string } | { prune: true }) & { why: string; message?: string };

const STAYED_OF: Record<RemoveErrorCode, string> = { nested_changes: "dirty", nested_locked: "locked", look_failed: "look_failed", remove_failed: "failed" };

/** The removal of what the person picked (above). Inside the repository gate. */
export async function actGit(r: WtBackend, root: string, home: GitHome, pick: GitPick, o: { budgetMs: number; parallel: number; slowMs: number }): Promise<{ done: GitDone[]; stayed: GitStayed[]; madeGone: { id: string; m: GitMade }[]; kept: string[] }> {
  const done: GitDone[] = [], stayed: GitStayed[] = [], madeGone: { id: string; m: GitMade }[] = [], kept: string[] = []; // (kept: D671)
  const P = r.path ?? POSIX_PATHS;
  const look = await lookGit(r, root, home, { budgetMs: o.budgetMs, parallel: o.parallel, keys: new Set(pick.worktrees.map((w) => w.key)), names: new Set(), bytes: false });
  if (look.unknown.length && !look.entries.length) {
    for (const w of pick.worktrees) stayed.push({ key: w.key, why: "look_failed" });
  } else {
    const byKey = new Map(look.rows.map((x) => [x.key, x]));
    const depth = (p: string) => P.resolve(p).split(/[\\/]+/).filter(Boolean).length;
    const picks = [...pick.worktrees].sort((a, b) => depth(byKey.get(b.key)?.abs ?? "") - depth(byKey.get(a.key)?.abs ?? ""));
    for (const w of picks) {
      const x = byKey.get(w.key);
      if (!x || x.head !== w.head) { stayed.push({ key: w.key, why: "moved" }); continue; }
      if (x.remove === "in_use") { stayed.push({ key: w.key, why: "in_use" }); continue; }
      if (x.remove === "manual") { stayed.push({ key: w.key, why: x.why === "locked" ? "locked" : x.why === "unknown" ? "look_failed" : "dirty" }); continue; }
      if (x.remove === "confirm" && !pick.force) { stayed.push({ key: w.key, why: loses(x) ? "dirty" : "trash" }); continue; }
      const forced = x.remove === "confirm" && loses(x); // (nothing to lose: plain removes, a trashed session's folder too)
      if (forced && !w.loss) { stayed.push({ key: w.key, why: "dirty" }); continue; } // (none was shown: the changes came since)
      const out = await removeChecked(r, root, { path: x.abs, ...(x.settle ? { made: x.settle } : {}) }, { slowMs: o.slowMs, from: root, ...(forced ? { discardNested: true } : { plainOuter: true }) });
      if (out.removed) { done.push({ key: w.key }); kept.push(...(out.kept ?? [])); if (x.rec) madeGone.push(x.rec); byKey.delete(w.key); continue; }
      stayed.push({ key: w.key, why: out.why === "remove_failed" && !forced ? "dirty" : STAYED_OF[out.why], ...(out.message ? { message: maskClip(out.message, 300) } : {}) });
    }
  }
  if (pick.prune) {
    const p = await git(r, root, ["worktree", "prune"]);
    if (p.code === 0) done.push({ prune: true }); else stayed.push({ prune: true, why: "failed" });
  }
  if (pick.branches.length) {
    // offered: a row of a look now (a worktree removed above may have let one go)
    const now = await lookBranches(r, root, home, (await listWorktrees(r, root).then((l) => ("unknown" in l ? [] : l.entries))), new Set(), { budgetMs: o.budgetMs, parallel: o.parallel, names: new Set() });
    const offered = new Set(now.rows.map((b) => b.name));
    for (const b of pick.branches) {
      if (!offered.has(b.name)) { stayed.push({ name: b.name, why: "not_offered" }); continue; }
      const v = await branchVerdict(r, root, b.name);
      if (!v.tip || v.tip !== b.tip) { stayed.push({ name: b.name, why: "moved" }); continue; }
      if (!("ok" in v) && !(v.why === "commits" && pick.force)) { stayed.push({ name: b.name, why: v.why === "commits" ? "commits" : v.why === "checked_out" ? "checked_out" : "look_failed" }); continue; }
      const d = await git(r, root, ["update-ref", "--no-deref", "-d", `refs/heads/${b.name}`, v.tip]);
      if (d.code === 0) done.push({ name: b.name }); else stayed.push({ name: b.name, why: "moved" });
    }
  }
  return { done, stayed, madeGone, kept };
}
