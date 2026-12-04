// (Stage 8.8w2, D432) What the first screen takes of all-designs.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of all-designs.ts (a chunk takes a module whole); all-designs.ts
// imports these back and exports them as before.
import { registerCommand } from "./core-composer";

const ID = /^[1-9]\d{0,14}$/;
/** A design's id (src/design/limits.ts designId: h-<name> for an HTML design, a-<name> for an Archify diagram). */
const DID = /^([ha])-([a-z0-9][a-z0-9._-]{0,99})$/;
const str = (v: any) => (typeof v === "string" ? v : "");
const count = (v: any) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
const time = (v: any) => (Number.isFinite(v) && v > 0 ? v : 0);

/**
 * The server's answer, read safely: {sessions: [{id, title, projectId, branch, updatedAt, at, designs: [{id, source,
 * name, title, type, version, at, versions, pruned, open}], more}], more, on, now}. A malformed session or design is
 * left out (and a session left without designs); the source follows the id's prefix.
 */
export function allDesignsView(data: any) {
  const sessions = [];
  for (const s of data && Array.isArray(data.sessions) ? data.sessions : []) {
    if (!s || typeof s !== "object" || !ID.test(String(s.id))) continue;
    const designs = [];
    for (const d of Array.isArray(s.designs) ? s.designs : []) {
      const m = d && typeof d.id === "string" ? DID.exec(d.id) : null;
      if (!m || !count(d.version)) continue;
      designs.push({
        id: d.id, source: m[1] === "h" ? "html" : "archify", name: m[2], title: str(d.title), type: str(d.type),
        version: d.version, at: time(d.at), versions: Math.max(count(d.versions), 1), pruned: count(d.pruned), open: count(d.open),
      });
    }
    if (!designs.length) continue;
    const branch = s.worktree && typeof s.worktree.branch === "string" ? s.worktree.branch : "";
    sessions.push({ id: String(s.id), title: str(s.title), projectId: str(s.projectId), branch, updatedAt: time(s.updatedAt), at: time(s.at), designs, more: count(s.more) });
  }
  return { sessions, more: count(data && data.more), on: !!(data && data.on === true), now: time(data && data.now) };
}
/** What opens it in the canvas (App.design's want): that design at its current version. */
export function allDesignsWant(d: any) { return { design: d.id, version: d.version }; }
/** Where an arrow key moves the focus in a list of `n` stops from stop `i` (-1: none yet): an index, or -1 (not a move). */
export function allDesignsStep(n: any, i: any, key: any) {
  if (!n) return -1;
  if (key === "ArrowDown") return i < 0 ? 0 : Math.min(n - 1, i + 1);
  if (key === "ArrowUp") return i < 0 ? n - 1 : Math.max(0, i - 1);
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return -1;
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerCommand({ name: "designs" }); // its runner: web/features/all-designs/index.ts (no session needed)
}

/** (Stage 8.8w2) index.ts's install: the registrations (all-designs.ts's install puts the names on the object). */
export function install(_root: any): void {
  register();
}
