// Every design in every session (Stage 4.5b, D209; after pi-pocket (MIT) 4a8dbaa8 "All artifacts", e70e46a3): the
// server's answer (GET /api/design/all, src/features/all-designs.ts) read safely, and the list's groups (one per
// session, the newest design first), the search, the counts and the words of a row, without the DOM. The list itself:
// web/features/all-designs (React since Stage 8.3j); /designs opens it.
import type { LibRoot } from "./core";
import { allDesignsWant, allDesignsView, allDesignsStep } from "./all-designs-first";
export { allDesignsWant, allDesignsView, allDesignsStep };
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const t = (key: any, params?: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);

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

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, { allDesignsView, allDesignsLabel, allDesignsWhat, allDesignsVersion, allDesignsWant, allDesignsGroups, allDesignsCount, allDesignsMore, allDesignsStep });
}
