// (Stage 8.8w2, D432) What the first screen takes of design.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of design.ts (a chunk takes a module whole); design.ts
// imports these back and exports them as before.
import type { LibRoot } from "./core";
import { registerCommand } from "./core-composer";
import { registerErrors } from "./core-errors";

let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const I18N = () => root.PiaynI18n;
export const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);
/** The chat column's share in % (the split; the CSS has one rule per whole percent). */
export const DESIGN_SPLIT = Object.freeze({ min: 25, max: 75, def: 38, key: 2 });
/** A stored or dragged split: an integer percent in [min, max]; anything else the default. */
export function designSplit(v: any) {
  const n = typeof v === "string" && /^\d{1,3}$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) ? Math.max(DESIGN_SPLIT.min, Math.min(DESIGN_SPLIT.max, n)) : DESIGN_SPLIT.def;
}
export const designListUrl = (sid: any) => `/api/sessions/${encodeURIComponent(sid)}/design`;
/** A design name (src/design/limits.ts DESIGN_NAME). */
export const DESIGN_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
/** The newest version's number of a design (0 without any). */
export const designNewest = (d: any) => (d && Array.isArray(d.versions) && d.versions.length ? Number(d.versions[d.versions.length - 1].n) || 0 : 0);
/** The diagram of an Archify card (item.archify.artifact ".../<name>/<name>.html"): its name, or "". */
export function designArchifyName(artifact: any) {
  if (typeof artifact !== "string") return "";
  const m = /\/([a-z0-9][a-z0-9._-]{0,99})\/([a-z0-9][a-z0-9._-]{0,99})\.html$/.exec(artifact);
  return m && m[1] === m[2] && !m[1].includes("..") ? m[1] : "";
}
/** The picker's rows: [{value, label, hint, icon}] in the list's order (newest change first). */
export function designOptions(list: any) {
  return (Array.isArray(list) ? list : []).map((d) => ({
    value: d.id,
    label: typeof d.title === "string" && d.title ? d.title : d.name,
    hint: `${t(d.source === "archify" ? "design.src.archify" : "design.src.html")} · v${designNewest(d)}`,
    icon: d.source === "archify" ? "git-branch" : "code",
  }));
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerErrors({
    design_off: "design.err.off", design_full: "design.err.full", no_such_design: "design.err.noSuch", bad_design: "design.err.bad",
    bad_design_name: "design.err.badName", not_a_frame: "design.err.notFrame", secret_in_file: "design.err.secret",
    bad_target: "design.err.badTarget", bad_comment: "design.err.badComment", no_such_comment: "design.err.noComment",
    gate_failed: "design.err.gateFailed", restore_unavailable: "design.err.restoreUnavailable",
    bad_edit: "design.err.badEdit", edit_conflict: "design.err.editConflict", edit_unavailable: "design.err.editUnavailable",
  });
  registerCommand({ name: "design-open", args: true, session: true }); // its runner: web/features/design/index.ts
}

/** (Stage 8.8w2) index.ts's install: the registrations (design.ts's install puts the names on the object). */
export function install(r: any): void {
  root = r;
  register();
}
