// The trash's list, as the sheet and the card read it (Stage 9.5g3, D449): GET /api/trash's items (src/features/deleted.ts)
// in groups — a session and those deleted with it (`by`, all the way down) under it — and each one's time left.

export type TrashItem = {
  id: string; title: string; projectId?: string; at: number; expiresAt: number; state: "trash" | "purging";
  archived?: true; by?: string; link?: string; old?: true; restorable: boolean;
  /** (Stage 13.2k) a worktree not removed yet; `left`: why it was not, once deleted for good */
  worktree?: { left?: string[] };
};
export type TrashGroup = { item: TrashItem; children: TrashItem[] };
const DAY = 24 * 60 * 60 * 1000;

/** The answer's items that look right (a bad one left out). */
export function trashItems(r: any): TrashItem[] {
  const list = r && Array.isArray(r.items) ? r.items : [];
  return list.filter((x: any) => x && typeof x.id === "string" && Number.isFinite(x.at) && Number.isFinite(x.expiresAt));
}
/**
 * The groups, in the answer's order (the newest delete first): a session whose `by` is not in the list leads one; its
 * children (and theirs) follow it in the list's order.
 */
export function trashGroups(items: TrashItem[]): TrashGroup[] {
  const ids = new Set(items.map((x) => x.id));
  const under = new Map<string, TrashItem[]>();
  for (const x of items) if (x.by && ids.has(x.by) && x.by !== x.id) under.set(x.by, [...(under.get(x.by) ?? []), x]);
  const out: TrashGroup[] = [];
  const seen = new Set<string>();
  for (const x of items) {
    if (x.by && ids.has(x.by) && x.by !== x.id) continue;
    const children: TrashItem[] = [];
    seen.add(x.id);
    const walk = (id: string) => { for (const c of under.get(id) ?? []) if (!seen.has(c.id)) { seen.add(c.id); children.push(c); walk(c.id); } };
    walk(x.id);
    out.push({ item: x, children });
  }
  // (a `by` loop: what no group took leads its own)
  for (const x of items) if (!seen.has(x.id)) { seen.add(x.id); out.push({ item: x, children: [] }); }
  return out;
}
/** Whole days left in the trash (0: less than a day), or null when it is no longer restorable. */
export function daysLeft(it: TrashItem, now = Date.now()): number | null {
  if (it.state !== "trash") return null;
  return Math.max(0, Math.floor((it.expiresAt - now) / DAY));
}
/** (Stage 13.2k) The server's reasons a worktree was not removed (src/deleted-doc.ts LeftWhy); one it does not know: failed. */
const WHY_KEY: Record<string, string> = {
  in_use: "trash.why.in_use", nested: "trash.why.nested", offline: "trash.why.offline", unread: "trash.why.unread",
  no_project: "trash.why.no_project", failed: "trash.why.failed", project: "trash.why.project",
};
/** "A worktree was not removed: why, why" ("" for none). */
export function leftText(left: unknown, t: (key: string, params?: Record<string, unknown>) => string): string {
  const whys = Array.isArray(left) ? [...new Set(left.map((x) => t(WHY_KEY[String(x)] ?? "trash.why.failed")))] : [];
  return whys.length ? t("trash.wtLeft", { why: whys.join(", ") }) : "";
}
/** How many "Empty the trash" takes: the ones still in the trash (not being deleted for good). */
export const inTrash = (items: TrashItem[]): number => items.filter((x) => x.state === "trash").length;
