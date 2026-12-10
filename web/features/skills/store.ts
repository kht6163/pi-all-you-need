// Settings > Skills' state and requests (Stage 11.1e, D563; the pane's lazy chunk). The scope (global, or a project:
// what a session of it at its root finds, with that project's and the global overrides), its rows (GET
// /api/skills[?project=]), a load mode changed or reset (POST /api/skills/mode {name, mode | null, project?}), a path
// copied. The list loads when the tab shows, after a change, and on `event: skills` for this scope (./state.ts).
// (Stage 11.1h) What piayn installed (src/features/skills-install.ts, D560-D561): the answer's `install` {on} (the
// "skills-install" switch) and `check` {auto}; each managed row's kind, version, `modified`, `update`. [Check for
// updates] (POST /api/skills/check: a failure remembered per skill until the next check), ⋯'s Update (409
// skill_modified: the changed files asked about, then force), Roll back (git: a commit of GET /api/skills/managed's
// history), Remove (asked first), the automatic check (POST /api/skills/auto-check). The add sheet is ./add.ts's.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { SKILL_MODES, SKILL_SOURCES, type SkillMode, type SkillModeFrom, type SkillRow, type SkillSource } from "../../../src/shared/skills.ts";
import { skillsUi } from "./state.ts";

/** A managed skill's row fields (src/features/skills-install.ts's answer hook). */
export type Managed = { kind: string; id: string; ref?: string; short?: string; modified: boolean; update?: { commit?: string; newerTag?: string }; rollback: boolean };
export type Row = Pick<SkillRow, "name" | "description" | "path" | "mode" | "modeFrom" | "source"> & { managed?: Managed };
export type SkillsTab = {
  /** "" (global) or a project id */
  scope: string;
  /** the rows of `rowsFor` (null: none loaded for it yet) */
  rows: Row[] | null;
  rowsFor: string;
  loadFailed: boolean;
  /** the skill whose change is on its way ("" : none; "*": the update check, the automatic check's setting) */
  busy: string;
  /** the skill whose ⋯ menu is open ("" : none) */
  menu: string;
  msg: { fn: () => string; kind: string } | null;
  /** (Stage 11.1h) the "skills-install" switch (null: not said yet), the automatic check */
  install: boolean | null;
  autoCheck: boolean;
  /** the last check's failures by managed id: their codes */
  failed: Record<string, string>;
  /** the open ⋯'s roll back choices (null: not asked) */
  history: { id: string; list: { commit: string; at: number }[] } | null;
  /** (Stage 11.1h c2) the npx skills CLI (GET /api/skills `cli`; null: not said) */
  cli: Cli | null;
};
/** The npx skills CLI's state (src/features/skills-npx.ts): off (the switch), ready {version}, missing, changed, no_git. */
export type Cli = { state: "off" | "ready" | "missing" | "changed" | "no_git"; version?: string };
const CLI_STATES = new Set(["off", "ready", "missing", "changed", "no_git"]);
const cliOf = (c: any): Cli | null => (c && typeof c === "object" && CLI_STATES.has(c.state) ? { state: c.state, ...(typeof c.version === "string" ? { version: c.version.slice(0, 40) } : {}) } : null);
const KEY = "piayn.skills.scope";
const stored = (): string => { try { return globalThis.localStorage?.getItem(KEY) ?? ""; } catch { return ""; } };
export const initial = (): SkillsTab => ({ scope: stored(), rows: null, rowsFor: "", loadFailed: false, busy: "", menu: "", msg: null, install: null, autoCheck: false, failed: {}, history: null, cli: null });
export const skillsTab = createStore<SkillsTab>(() => initial());
const get = () => skillsTab.getState();
const set = (p: Partial<SkillsTab>) => skillsTab.setState(p);
export const projects = () => page.projects() ?? [];
/** A project of the list (none: the global scope). */
export const projectOf = (id: string) => (id ? projects().find((p) => p.id === id) : undefined);

const FROM: SkillModeFrom[] = ["project", "global", "frontmatter", "source"];
const str = (v: unknown, n = 4096): string => (typeof v === "string" ? v.slice(0, n) : "");
const KIND = /^[a-z][a-z0-9-]{0,15}$/;
/** A row's `managed` (malformed: none). Roll back: the answer's `rollback` when it says, else git's only. */
function managedOf(m: any): Managed | undefined {
  if (!m || typeof m !== "object" || typeof m.id !== "string" || !m.id) return undefined;
  const kind = typeof m.kind === "string" && KIND.test(m.kind) ? m.kind : m.id.split(":")[0]!;
  const u = m.update && typeof m.update === "object" ? { ...(str(m.update.commit, 64) ? { commit: str(m.update.commit, 64) } : {}), ...(str(m.update.newerTag, 100) ? { newerTag: str(m.update.newerTag, 100) } : {}) } : undefined;
  // (an npx skill's update is {at} only: the CLI names no commit — there is one all the same)
  return {
    kind, id: str(m.id, 100), ...(str(m.ref, 200) ? { ref: str(m.ref, 200) } : {}), ...(str(m.short, 40) ? { short: str(m.short, 40) } : {}),
    modified: m.modified === true, ...(u ? { update: u } : {}), rollback: typeof m.rollback === "boolean" ? m.rollback : kind === "git",
  };
}
/** A row of the answer as the pane draws it (a malformed one: null). */
function rowOf(x: any): Row | null {
  if (!x || typeof x !== "object" || typeof x.name !== "string" || !x.name) return null;
  const source = (SKILL_SOURCES as readonly string[]).includes(x.source) ? (x.source as SkillSource) : null;
  const mode = (SKILL_MODES as readonly string[]).includes(x.mode) ? (x.mode as SkillMode) : null;
  if (!source || !mode) return null;
  const m = managedOf(x.managed);
  return { name: str(x.name, 200), description: str(x.description), path: str(x.path), source, mode, modeFrom: FROM.includes(x.modeFrom) ? x.modeFrom : "frontmatter", ...(m ? { managed: m } : {}) };
}

/** 400 skill_source_refused's reasons (src/skills/source.ts) and 409 skill_update_refused's (src/skills/install.ts skillIn) said in their own words. */
const SOURCE_REASONS = new Set(["url", "scheme", "credentials", "ref", "path", "address", "dns", "host", "local", "shape"]);
/** (c2) the npx source parser's reasons (src/skills/npx-source.ts) said as the git ones where they mean the same */
const SAME_REASON: Record<string, string> = { http: "scheme", ssh: "scheme", file: "scheme", ext: "scheme", userinfo: "credentials" };
const UPDATE_REASONS = new Set(["gone", "renamed"]);
/** A failed skill request's words: a reason the skill codes carry in their own keys, else the page's request errors. */
export function skillErrorText(e: ApiError | undefined, fallback = "skills.saveFailed"): string {
  if (!e?.code) return t(fallback);
  const p = (e.params ?? {}) as Record<string, unknown>;
  const r0 = typeof p.reason === "string" && /^[a-z_]{1,40}$/.test(p.reason) ? p.reason : "";
  const reason = SAME_REASON[r0] ?? r0;
  if (e.code === "skill_source_refused") return t(SOURCE_REASONS.has(reason) ? `skills.refused.${reason}` : "err.skill_source_refused");
  if (e.code === "skill_update_refused") return t(UPDATE_REASONS.has(reason) ? `skills.updateRefused.${reason}` : "err.skill_update_refused");
  if (e.code === "skill_exists") return t("err.skill_exists", { name: String(p.name ?? ""), by: byText(p.by) });
  if (e.code === "skill_cli_failed") return t(p.timeout === true ? "skills.cliTimeout" : "err.skill_cli_failed");
  // (Stage 11.1j, SR16 F1, F5) a name the npx skills CLI would store under another folder; a lock source piayn does not take
  if (e.code === "bad_skill_pick" && reason === "folder") return t("skills.add.refused.folder");
  if (e.code === "skills_npx_lock" && p.why === "source") return t("skills.npxLock.source");
  // (Stage 11.1j, SR16 F2) a git preview of too many skills or SKILL.md bytes
  if (e.code === "skill_too_large" && (p.what === "skills" || p.what === "skill_md")) return t(`skills.tooLarge.${p.what}`);
  if (e.code === "skill_busy" || e.code === "skill_git_failed" || e.code === "skill_too_large") return t(`err.${e.code}`);
  return requestErrorText(e.code, e.message, e.params);
}
/** Who has a skill folder (409 skill_exists's `by`): git, npx, or a hand-placed one. */
export const byText = (by: unknown): string => t(`skills.by.${by === "git" || by === "npx" ? by : "local"}`);
const fail = (err: unknown, fallback?: string) => { if (!loggedOut(err)) set({ msg: { fn: () => skillErrorText(err as ApiError, fallback), kind: "error" } }); };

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
  set({ scope, menu: "", msg: null, history: null });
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
    set({ rows, rowsFor: scope, loadFailed: false, install: typeof r?.install?.on === "boolean" ? r.install.on : get().install, autoCheck: r?.check?.auto === true, cli: cliOf(r?.cli) });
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
    fail(err);
  }
  set({ busy: "" });
  await load();
}

/** ⋯ > Copy path. */
export async function copyPath(row: Row): Promise<void> {
  set({ menu: "", history: null });
  const ok = await page.copyText(row.path).catch(() => false);
  set({ msg: { fn: () => t(ok ? "skills.copied" : "skills.copyFailed"), kind: ok ? "ok" : "error" } });
}

export const toggleMenu = (name: string) => set({ menu: get().menu === name ? "" : name, history: null });

// ---- (Stage 11.1h) updates, roll back, remove, the automatic check

/** Runs one change as the tab's one request (another on its way: nothing); the list again after it. */
async function change(who: string, fn: () => Promise<void>): Promise<void> {
  if (get().busy) return;
  set({ busy: who, msg: null });
  try { await fn(); } catch (err) { fail(err, "skills.actionFailed"); }
  set({ busy: "" });
  await load();
}
const managedPath = (id: string) => `/api/skills/managed/${encodeURIComponent(id)}`;
/** At most this many changed files in the overwrite question (the rest: a count). */
const FILES_SHOWN = 12;

/**
 * POSTs `path` with `body`; a 409 skill_modified asks (the files changed since piayn wrote the folder) and, on yes, posts
 * again with force. Null: the person said no.
 */
async function withForce(path: string, body: Record<string, unknown>, name: string): Promise<any | null> {
  try {
    return await api(path, { method: "POST", body: JSON.stringify(body) });
  } catch (err) {
    const e = err as ApiError;
    if (e.code !== "skill_modified") throw err;
    const files = Array.isArray(e.params?.files) ? (e.params!.files as unknown[]).filter((f): f is string => typeof f === "string") : [];
    const lines = (): [string, string][] => [
      ["", t("skills.modified.body", { name })],
      ...files.slice(0, FILES_SHOWN).map((f): [string, string] => ["cf-note ssk-cf-file", f]),
      ...(files.length > FILES_SHOWN ? [["cf-note", t("skills.modified.more", { count: files.length - FILES_SHOWN })] as [string, string]] : []),
    ];
    const yes = await page.confirmDanger({ title: () => t("skills.modified.title", { name }), body: lines, ok: () => t("skills.overwrite"), cancel: () => t("skills.cancel") });
    if (!yes) return null;
    return api(path, { method: "POST", body: JSON.stringify({ ...body, force: true }) });
  }
}

/** [Check for updates]: every managed skill (git and npx); what failed is said on its row until the next check. */
export function checkUpdates(): Promise<void> {
  return change("*", async () => {
    const r: any = await api("/api/skills/check", { method: "POST", body: "{}" });
    const findings: any[] = Array.isArray(r?.findings) ? r.findings : [];
    const failed: Record<string, string> = {};
    for (const f of findings) if (f && typeof f.id === "string" && typeof f.error === "string") failed[f.id] = f.error;
    const n = findings.filter((f) => f?.update).length, bad = Object.keys(failed).length;
    set({ failed, msg: { fn: () => (bad ? t("skills.check.failed", { count: bad }) : n ? t("skills.check.found", { count: n }) : t("skills.check.none")), kind: bad ? "error" : "ok" } });
  });
}

/** ⋯ > Update. */
export function updateSkill(row: Row): Promise<void> {
  const m = row.managed;
  if (!m) return Promise.resolve();
  set({ menu: "", history: null });
  return change(row.name, async () => {
    const r = await withForce(`${managedPath(m.id)}/update`, {}, row.name);
    if (!r) return;
    set({ msg: { fn: () => (r.changed ? t("skills.updated", { name: row.name }) : t("skills.upToDate", { name: row.name })), kind: "ok" } });
  });
}

/** ⋯ > Roll back: its history's commits (GET /api/skills/managed), shown in the open menu to pick from. */
export async function showHistory(row: Row): Promise<void> {
  const m = row.managed;
  if (!m || get().busy) return;
  try {
    const r: any = await api("/api/skills/managed");
    const it = (Array.isArray(r?.managed) ? r.managed : []).find((x: any) => x?.id === m.id);
    const list = (Array.isArray(it?.history) ? it.history : []).filter((h: any) => h && typeof h.commit === "string" && /^[0-9a-f]{7,64}$/.test(h.commit))
      .map((h: any) => ({ commit: h.commit as string, at: typeof h.at === "number" ? h.at : 0 }));
    if (get().menu === row.name) set({ history: { id: m.id, list } });
  } catch (err) { fail(err, "skills.actionFailed"); }
}

/** A commit of the history picked. */
export function rollbackSkill(row: Row, commit: string): Promise<void> {
  const m = row.managed;
  if (!m) return Promise.resolve();
  set({ menu: "", history: null });
  return change(row.name, async () => {
    const r = await withForce(`${managedPath(m.id)}/rollback`, { commit }, row.name);
    if (r) set({ msg: { fn: () => t("skills.rolledBack", { name: row.name, commit: commit.slice(0, 12) }), kind: "ok" } });
  });
}

/** ⋯ > Remove (asked first). */
export async function removeSkill(row: Row): Promise<void> {
  const m = row.managed;
  if (!m || get().busy) return;
  set({ menu: "", history: null });
  const yes = await page.confirmDanger({ title: () => t("skills.remove.title", { name: row.name }), body: () => [["", t("skills.remove.body", { name: row.name })]], ok: () => t("skills.remove"), cancel: () => t("skills.cancel") });
  if (!yes) return;
  await change(row.name, async () => {
    await api(managedPath(m.id), { method: "DELETE" });
    set({ msg: { fn: () => t("skills.removed", { name: row.name }), kind: "ok" } });
  });
}

/** The automatic update check (off by default): once a day, it only says what it found. */
export function setAutoCheck(on: boolean): Promise<void> {
  return change("*", async () => {
    await api("/api/skills/auto-check", { method: "POST", body: JSON.stringify({ on }) });
    set({ autoCheck: on });
  });
}

/** After an install (./add.ts): the list again with what it says (`failed`: an npx install's names it could not). */
export function installed(names: string[], failed: string[] = []): void {
  set({ msg: { fn: () => t("skills.installed", { names: names.join(", ") }) + (failed.length ? ` ${t("skills.add.someFailed", { names: failed.join(", ") })}` : ""), kind: failed.length ? "error" : "ok" } });
  void load();
}
