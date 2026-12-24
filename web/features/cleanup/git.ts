// (Stage 11.9z, D604) The cleanup sheet's git kind, its view: what GET /api/cleanup/git?project= says (src/cleanup-git.ts
// lookGit — the API's shape is in .wt/notes/11.8/W3a.md) turned into rows and words: the groups (inside a session's
// worktree, piayn's folder without a session, outside piayn), the branches, the first picks (clean and safe only), what
// the picked ones lose (a confirm row: its uncommitted changes and env files; a branch: its own commits) and each row's
// words as [key, params] for the dictionary. (Stage 12.9c, D662) The worktrees an agent made (recorded on its session):
// the group `agent`, each with its owner (also beside why it cannot be ticked); a branch an agent made: its owner. No React here (tests/web-cleanup.test.tsx reads it directly).

export type GitOwner = { id: string; title?: string; state: "live" | "trash" | "deleted" };
export type GitLoss = { changes: number; env: number; unknown: boolean; inner: number; locked: number };
export type WtRow = {
  key: string; path: string; group: "nested" | "piayn" | "agent" | "outside"; owner?: GitOwner; branch?: string; head?: string; detached?: true;
  loss: GitLoss | null; bytes: number | null; locked: { reason?: string } | null;
  remove: "clean" | "confirm" | "manual" | "in_use"; why?: "changes" | "locked" | "unknown"; unlock?: string; left?: true;
  /** (Stage 13.3a) a session in the trash that worked there: never clean */
  trash?: { count: number; title: string; project: string; more: number };
  /** (Stage 13.3a) the project in the list whose folder it is, or that is in it: not picked at first */
  project?: string;
};
export type BranchRow = {
  name: string; tip: string; unique: number | null; last: { subject: string; at: number } | null; owner?: GitOwner;
  why: "unused" | "owner_gone" | "no_worktree"; remove: "safe" | "confirm" | "checked_out" | "manual"; where?: string; unlock?: string; agent?: true;
};
export type GitRecords = { prunable: number; locked: { path: string; reason?: string; unlock: string }[]; gone: { id: string; title: string }[] };
export type GitLook = { project?: string; ms?: number; worktrees: WtRow[]; records: GitRecords; branches: BranchRow[]; unknown: string[]; more: boolean };
/** A word for the dictionary: its key and params. */
export type Word = [string, Record<string, unknown>?];
export type Picks = Record<string, true>;

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
/** The look as sent, its lists always lists (a missing part: empty). */
export function gitLookOf(r: unknown): GitLook {
  const o = (r && typeof r === "object" ? r : {}) as Record<string, any>;
  const rec = (o.records && typeof o.records === "object" ? o.records : {}) as Record<string, unknown>;
  return {
    worktrees: arr<WtRow>(o.worktrees), branches: arr<BranchRow>(o.branches), unknown: arr<string>(o.unknown), more: !!o.more,
    records: { prunable: Number(rec.prunable) || 0, locked: arr(rec.locked), gone: arr(rec.gone) },
  };
}
export const GROUPS = ["nested", "piayn", "agent", "outside"] as const;
export const GROUP_KEY: Record<WtRow["group"], string> = { nested: "cleanup.gitNested", piayn: "cleanup.gitPiayn", agent: "cleanup.gitAgent", outside: "cleanup.gitOutside" };
export const wtPick = (r: WtRow) => `w:${r.key}`;
export const brPick = (b: BranchRow) => `b:${b.name}`;
/** A box to tick: a worktree that is clean or shows its loss (confirm), a branch safe or with its own commits (confirm). */
export const wtCheckable = (r: WtRow) => r.remove === "clean" || r.remove === "confirm";
export const brCheckable = (b: BranchRow) => b.remove === "safe" || b.remove === "confirm";

/** The first picks (design §4.9): the clean worktrees (not a project's folder, Stage 13.3a) and the safe branches only. */
export function gitDefaults(look: GitLook): Picks {
  const out: Picks = {};
  for (const r of look.worktrees) if (r.remove === "clean" && !r.project) out[wtPick(r)] = true;
  for (const b of look.branches) if (b.remove === "safe") out[brPick(b)] = true;
  return out;
}
/** What the picks hold: how many worktrees and branches, and what the confirm ones lose. */
export function gitTally(look: GitLook, picks: Picks): { wt: number; br: number; changes: number; env: number; commits: number } {
  const t = { wt: 0, br: 0, changes: 0, env: 0, commits: 0 };
  for (const r of look.worktrees) {
    if (!picks[wtPick(r)] || !wtCheckable(r)) continue;
    t.wt++;
    if (r.remove === "confirm" && r.loss) { t.changes += r.loss.changes; t.env += r.loss.env; }
  }
  for (const b of look.branches) {
    if (!picks[brPick(b)] || !brCheckable(b)) continue;
    t.br++;
    if (b.remove === "confirm") t.commits += b.unique ?? 0;
  }
  return t;
}
/** The requests for the picks: the plain ones (clean, safe) first without force, then the confirm ones with it — so a
 *  row that turned confirm since the look is never forced (the server looks again either way, design §4.8). (Stage 13.3a)
 *  `loss`: this one showed what it loses; one that showed nothing keeps the changes made since. */
export function gitBodies(project: string, look: GitLook, picks: Picks): Record<string, unknown>[] {
  const part = (forced: boolean) => {
    const worktrees = look.worktrees.filter((r) => picks[wtPick(r)] && wtCheckable(r) && (r.remove === "confirm") === forced).map((r) => ({ key: r.key, head: r.head ?? "", ...(wtLoss(r).length ? { loss: true } : {}) }));
    const branches = look.branches.filter((b) => picks[brPick(b)] && brCheckable(b) && (b.remove === "confirm") === forced).map((b) => ({ name: b.name, tip: b.tip }));
    if (!worktrees.length && !branches.length) return null;
    return { project, ...(worktrees.length ? { worktrees } : {}), ...(branches.length ? { branches } : {}), ...(forced ? { force: true } : {}) };
  };
  return [part(false), part(true)].filter((b): b is NonNullable<typeof b> => !!b);
}

/** A long path's end (a phone): its last three parts after "…/" (the whole path is the row's title). */
export function shortPath(p: string): string {
  const parts = p.split("/").filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : p;
}
/** The first line's words after the branch: the loss (or that it was not checked), the size, a lock. */
export function wtMeta(r: WtRow): Word[] {
  const out: Word[] = [];
  if (r.locked) out.push(["cleanup.gitLocked", { reason: r.locked.reason || "—" }]);
  else if (!r.loss || r.loss.unknown) out.push(["cleanup.rowUnknown"]);
  else {
    if (!r.loss.changes && !r.loss.env) out.push(["cleanup.gitClean"]);
    if (r.loss.changes) out.push(["cleanup.rowChanges", { count: r.loss.changes }]);
    if (r.loss.env) out.push(["cleanup.rowEnv", { count: r.loss.env }]);
    if (r.loss.inner) out.push(["cleanup.gitInner", { count: r.loss.inner }]);
  }
  if (!r.locked && (r.remove === "clean" || r.remove === "confirm")) out.push(r.bytes === null || r.bytes === undefined ? ["cleanup.sizeNA"] : ["", { bytes: r.bytes }]);
  return out;
}
/** (Stage 12.9c) An agent's worktree's owner: the session that made it (live, in the trash, deleted). */
function agentOwner(o: GitOwner | undefined): Word {
  const title = o ? o.title || `#${o.id}` : "";
  return o?.state === "trash" ? ["cleanup.gitAgentTrash", { title }] : o?.state === "deleted" ? ["cleanup.gitAgentDeleted", { title }] : ["cleanup.gitAgentBy", { title }];
}
/** The second line's words: an agent's worktree's owner first (Stage 12.9c), then wtSub's (unless that is the owner); (Stage 13.3a) the project whose folder it is, a session in the trash that worked there. */
export function wtSubs(r: WtRow): Word[] {
  const trash: Word[] = [...(r.project ? [["cleanup.gitIsProject", { name: r.project }] as Word] : []), ...(r.trash ? [["cleanup.gitTrashUsed", { title: r.trash.title, more: r.trash.more }] as Word] : [])];
  if (r.group !== "agent") return [wtSub(r), ...trash];
  const w = wtSub(r), left: Word[] = r.left ? [["cleanup.gitAgentLeft"]] : []; // (its owner's finish left it: Stage 12.9b's mw.left)
  return r.remove === "manual" || r.remove === "in_use" ? [agentOwner(r.owner), ...left, w, ...trash] : [w, ...left, ...trash];
}
/** The second line: why it cannot be ticked, or whose it is. */
export function wtSub(r: WtRow): Word {
  if (r.remove === "in_use") return ["cleanup.gitInUse"];
  if (r.remove === "manual") return r.why === "locked" ? ["cleanup.gitManualLocked"] : r.why === "unknown" ? ["cleanup.gitManualUnknown"] : ["cleanup.gitManualChanges"];
  if (r.group === "outside") return ["cleanup.gitOutsideNote"];
  if (r.group === "agent") return agentOwner(r.owner);
  const o = r.owner;
  if (!o) return ["cleanup.gitPiaynUnknown"];
  const title = o.title || `#${o.id}`;
  if (r.group === "piayn") return o.state === "deleted" ? ["cleanup.gitPiaynDeleted", { id: o.id }] : ["cleanup.gitInTrash", { title }];
  return o.state === "live" ? ["cleanup.gitInSession", { title }] : o.state === "trash" ? ["cleanup.gitInTrash", { title }] : ["cleanup.gitInDeleted", { title }];
}
/** What a picked confirm worktree loses (red, under it). */
export function wtLoss(r: WtRow): Word[] {
  if (r.remove !== "confirm" || !r.loss) return [];
  const out: Word[] = [];
  if (r.loss.changes) out.push(["cleanup.gitLossChanges", { count: r.loss.changes }]);
  if (r.loss.env) out.push(["cleanup.gitLossEnv", { count: r.loss.env }]);
  return out;
}
/** A branch's reason on its first line. */
export function brMeta(b: BranchRow): Word {
  if (b.remove === "checked_out") return ["cleanup.gitBranchOut"];
  if (b.unique === null || b.remove === "manual") return ["cleanup.rowUnknown"];
  return b.unique ? ["cleanup.gitBranchUnique", { count: b.unique }] : ["cleanup.gitBranchSafe"];
}
/** A branch's second line: where it is held, or whose it was and its last commit. */
export function brSub(b: BranchRow): Word[] {
  const o = b.owner;
  // (Stage 12.9c) a branch an agent made: its owner, after where it is checked out
  const agent: Word[] = b.agent && o ? [agentOwner(o)] : [];
  if (b.remove === "checked_out") return [["cleanup.gitBranchHeld", { path: b.where || "" }], ...agent];
  const out: Word[] = [];
  if (agent.length) out.push(...agent);
  else if (b.why === "unused") out.push(["cleanup.gitBranchUnused", { title: o?.title || (o ? `#${o.id}` : "") }]);
  else if (o && o.state === "trash") out.push(["cleanup.gitInTrash", { title: o.title || `#${o.id}` }]);
  else if (o && o.state === "deleted") out.push(["cleanup.gitBranchDeleted"]);
  else out.push(["cleanup.gitBranchNoSession"]);
  if (b.last) out.push(["cleanup.gitLast", { subject: b.last.subject, date: dayOf(b.last.at) }]);
  return out;
}
/** A unix time as MM-DD (the row's last commit). */
export function dayOf(at: number): string {
  const d = new Date(at * 1000);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** A stayed row's why, as the dictionary's key (an unknown one: failed). */
export const WHY_KEY: Record<string, string> = {
  moved: "cleanup.gitWhy.moved", in_use: "cleanup.gitWhy.in_use", trash: "cleanup.gitWhy.trash", dirty: "cleanup.gitWhy.dirty", locked: "cleanup.gitWhy.locked",
  checked_out: "cleanup.gitWhy.checked_out", commits: "cleanup.gitWhy.commits", not_offered: "cleanup.gitWhy.not_offered",
  look_failed: "cleanup.gitWhy.look_failed", failed: "cleanup.gitWhy.failed",
};
