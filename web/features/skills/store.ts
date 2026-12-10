// Settings > Skills' state and requests (Stage 11.1e, D563; the pane's lazy chunk). The scope (global, or a project:
// what a session of it at its root finds, with that project's and the global overrides), its rows (GET
// /api/skills[?project=]), a load mode changed or reset (POST /api/skills/mode {name, mode | null, project?}), a path
// copied. The list loads when the tab shows, after a change, and on `event: skills` for this scope (./state.ts).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { SKILL_MODES, SKILL_SOURCES, type SkillMode, type SkillModeFrom, type SkillRow, type SkillSource } from "../../../src/shared/skills.ts";
import { skillsUi } from "./state.ts";

export type Row = Pick<SkillRow, "name" | "description" | "path" | "mode" | "modeFrom" | "source"> & { managed?: { ref?: string; short?: string } };
export type SkillsTab = {
  /** "" (global) or a project id */
  scope: string;
  /** the rows of `rowsFor` (null: none loaded for it yet) */
  rows: Row[] | null;
  rowsFor: string;
  loadFailed: boolean;
  /** the skill whose change is on its way ("" : none) */
  busy: string;
  /** the skill whose ⋯ menu is open ("" : none) */
  menu: string;
  msg: { fn: () => string; kind: string } | null;
};
const KEY = "piayn.skills.scope";
const stored = (): string => { try { return globalThis.localStorage?.getItem(KEY) ?? ""; } catch { return ""; } };
export const initial = (): SkillsTab => ({ scope: stored(), rows: null, rowsFor: "", loadFailed: false, busy: "", menu: "", msg: null });
export const skillsTab = createStore<SkillsTab>(() => initial());
const get = () => skillsTab.getState();
const set = (p: Partial<SkillsTab>) => skillsTab.setState(p);
export const projects = () => page.projects() ?? [];
/** A project of the list (none: the global scope). */
export const projectOf = (id: string) => (id ? projects().find((p) => p.id === id) : undefined);

const FROM: SkillModeFrom[] = ["project", "global", "frontmatter", "source"];
const str = (v: unknown, n = 4096): string => (typeof v === "string" ? v.slice(0, n) : "");
/** A row of the answer as the pane draws it (a malformed one: null). */
function rowOf(x: any): Row | null {
  if (!x || typeof x !== "object" || typeof x.name !== "string" || !x.name) return null;
  const source = (SKILL_SOURCES as readonly string[]).includes(x.source) ? (x.source as SkillSource) : null;
  const mode = (SKILL_MODES as readonly string[]).includes(x.mode) ? (x.mode as SkillMode) : null;
  if (!source || !mode) return null;
  const m = x.managed && typeof x.managed === "object" ? { ref: str(x.managed.ref, 200), short: str(x.managed.short, 40) } : undefined;
  return { name: str(x.name, 200), description: str(x.description), path: str(x.path), source, mode, modeFrom: FROM.includes(x.modeFrom) ? x.modeFrom : "frontmatter", ...(m ? { managed: m } : {}) };
}

let seq = 0;
let taken = 0;
/** What ⋯ > Skills asked (./state.ts openSkills): taken once per ask. */
function takeWant(): void {
  const u = skillsUi.getState();
  if (u.wantN === taken) return;
  taken = u.wantN;
  pick(u.want);
}
function pick(scope: string): void {
  try { globalThis.localStorage?.setItem(KEY, scope); } catch {}
  set({ scope, menu: "", msg: null });
}

/** Loads the scope's rows (a scope whose project is gone: the global one). */
export async function load(): Promise<void> {
  takeWant();
  const my = ++seq;
  await page.loadProjects().catch(() => {});
  if (my !== seq) return;
  let scope = get().scope;
  if (scope && !projectOf(scope)) { scope = ""; set({ scope }); }
  try {
    const r: any = await api(`/api/skills${scope ? `?project=${encodeURIComponent(scope)}` : ""}`);
    if (my !== seq) return;
    const rows = (Array.isArray(r?.skills) ? r.skills : []).map(rowOf).filter((x: Row | null): x is Row => !!x);
    set({ rows, rowsFor: scope, loadFailed: false });
  } catch (err) {
    if (loggedOut(err) || my !== seq) return;
    set({ loadFailed: true, rows: null, rowsFor: scope });
  }
}

/** Another scope picked: its rows. */
export function setScope(scope: string): void {
  if (scope === get().scope) return;
  pick(scope);
  void load();
}

/** `event: skills` while the tab shows: loads again when it names this scope's project or the global overrides. */
export function onEvent(project: string): void {
  if (!project || project === get().scope) void load();
}

/** Skill `row`'s mode in this scope (null: its override removed — back to what decides it otherwise). */
export async function setMode(row: Row, mode: SkillMode | null): Promise<void> {
  if (get().busy) return;
  const scope = get().scope;
  set({ busy: row.name, msg: null });
  try {
    await api("/api/skills/mode", { method: "POST", body: JSON.stringify({ name: row.name, mode, ...(scope ? { project: scope } : {}) }) });
    set({ msg: { fn: () => t(mode ? "skills.changed" : "skills.resetDone", { name: row.name }), kind: "ok" } });
  } catch (err) {
    const e = err as ApiError;
    if (!loggedOut(err)) set({ msg: { fn: () => (e.code ? requestErrorText(e.code, e.message, e.params) : t("skills.saveFailed")), kind: "error" } });
  }
  set({ busy: "" });
  await load();
}

/** ⋯ > Copy path. */
export async function copyPath(row: Row): Promise<void> {
  set({ menu: "" });
  const ok = await page.copyText(row.path).catch(() => false);
  set({ msg: { fn: () => t(ok ? "skills.copied" : "skills.copyFailed"), kind: ok ? "ok" : "error" } });
}

export const toggleMenu = (name: string) => set({ menu: get().menu === name ? "" : name });
