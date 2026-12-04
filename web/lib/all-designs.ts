// Every design in every session (Stage 4.5b, D209; after pi-pocket (MIT) 4a8dbaa8 "All artifacts", e70e46a3): the
// server's answer (GET /api/design/all, src/features/all-designs.ts) read safely, and the list's groups (one per
// session, the newest design first), the search, the counts and the words of a row, without the DOM. The list itself:
// web/features/all-designs (React since Stage 8.3j); /designs opens it.
import type { LibRoot } from "./core";
import { registerCommand } from "./core";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const t = (key: any, params?: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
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

/** What a row shows first: the design's title, else its name. */
export function allDesignsLabel(d: any) { return (d && (d.title || d.name)) || ""; }
/** A row's second line: the source (HTML / Archify), an Archify diagram's kind, and the name when the title shows. */
export function allDesignsWhat(d: any) {
  if (!d) return "";
  const parts = [t(d.source === "archify" ? "design.src.archify" : "design.src.html")];
  if (d.source === "archify" && d.type) parts.push(d.type);
  if (d.title && d.title !== d.name) parts.push(d.name);
  return parts.join(" · ");
}
/**
 * The version pill: {text: "v3", title: "Current version: 3 (3 versions kept)"}. The current version is the newest
 * (a restore or an edit makes a new one), so its number is how many were made; fewer are kept once old ones are pruned.
 */
export function allDesignsVersion(d: any) {
  const n = (d && d.version) || 0, kept = (d && d.versions) || 1;
  return { text: `v${n}`, title: t("ad.versionTitle", { n, count: kept }) };
}
/** What opens it in the canvas (App.design's want): that design at its current version. */
export function allDesignsWant(d: any) { return { design: d.id, version: d.version }; }

/**
 * The groups to show: the sessions (the newest design first; equal: the higher id) with their designs (the newest
 * version first), kept when every word of `q` is found in the session's words (title, project, branch) and the
 * design's (title, name, source, kind). `projectName(id)`: a project's name. A session whose words hold every word
 * keeps all its designs.
 */
export function allDesignsGroups(view: any, q: any, projectName: any) {
  const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
  const name = (id: any) => { try { return String((projectName && projectName(id)) || ""); } catch { return ""; } };
  const has = (hay: any) => words.every((w) => hay.includes(w));
  const out = [];
  for (const s of (view && view.sessions) || []) {
    const sw = `${s.title} ${name(s.projectId)} ${s.branch}`.toLowerCase();
    const all = !words.length || has(sw);
    const designs = s.designs
      .map((d: any, i: any) => ({ d, i }))
      .filter(({ d }: any) => all || has(`${sw} ${d.title} ${d.name} ${allDesignsWhat(d)}`.toLowerCase()))
      .sort((a: any, b: any) => b.d.at - a.d.at || a.i - b.i)
      .map(({ d }: any) => d);
    if (designs.length) out.push({ ...s, designs, at: Math.max(s.at, ...designs.map((d: any) => d.at)) });
  }
  return out.sort((a, b) => b.at - a.at || Number(b.id) - Number(a.id));
}
/** The groups' counts: {sessions, designs}. */
export function allDesignsCount(groups: any) {
  return { sessions: groups.length, designs: groups.reduce((n: any, g: any) => n + g.designs.length, 0) };
}
/** The list's line under the groups: the sessions left out (the server's `more`), or "". */
export function allDesignsMore(view: any) { return view && view.more ? t("ad.moreSessions", { count: view.more }) : ""; }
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

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  register();
  Object.assign(api, { allDesignsView, allDesignsLabel, allDesignsWhat, allDesignsVersion, allDesignsWant, allDesignsGroups, allDesignsCount, allDesignsMore, allDesignsStep });
}
