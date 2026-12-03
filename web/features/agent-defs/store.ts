// Settings > Agent definitions' state and its server calls (Stage 3.9l, D174; React since Stage 8.2i): the view the
// scope picker chooses (global, or a project's .piayn/agents with the global ones below), the list or one definition's
// editor; GET / PUT / DELETE /api/agents (src/features/agent-defs.ts). The composer's @ list, the "agent-call" item and
// `event: agents` stay app.d/agent-defs.js's: the event calls reload() (PiaynBridge.provided agentDefsReload), a save
// or a delete here clears its @ cache (legacy agMentionsClear).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { legacy, pageLib } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";

export const TAB = "agent-defs";
const SCOPE_KEY = "piayn.agents.scope";

export type Draft = { name: string; description: string; model: string; thinking: string; toolset: string; use: string[]; lock: string[]; instructions: string };
export type Edit = { was: string; d: Draft; msg: (() => string) | null; fresh: boolean; fileOpen: boolean };
export type AgentsState = {
  /** "global" or a project id (null: not chosen yet; e2e: __piayn.agScope). */
  scope: string | null;
  /** agentDefsView of the last answer (null: none yet). */
  data: any;
  loadFailed: boolean;
  edit: Edit | null;
  busy: boolean;
  msg: { fn: () => string; kind: string } | null;
  /** The owner's allowed models (GET /api/settings/subagent-models), null before the first load. */
  allowed: string[] | null;
  /** data-ui-key of the control to focus once drawn. */
  focus: string | null;
  /** Bumped when app.js's model rows came (the editor's levels and labels follow). */
  models: number;
};
export const agentsInitial = (): AgentsState => ({ scope: null, data: null, loadFailed: false, edit: null, busy: false, msg: null, allowed: null, focus: null, models: 0 });
export const agStore = createStore<AgentsState>(() => agentsInitial());

let seq = 0;
/** Test only. */
export function resetAgents(): void { seq = 0; agStore.setState(agentsInitial(), true); }

const set = (p: Partial<AgentsState>) => agStore.setState(p);
const get = () => agStore.getState();
type Host = { projects?: () => { id: string }[]; currentProjectId?: () => string; modelRows?: unknown[] | null; loadModels?: () => Promise<unknown>; confirmDanger?: (o: object) => Promise<boolean>; agMentionsClear?: () => void };
const host = () => legacy() as Host;
const projects = () => host().projects?.() ?? [];
const errFn = (err: any) => () => pageLib().requestErrorText(err?.code, err?.message, err?.params);

/** The view the tab opens on: the last one chosen, else the open session's project, else global. */
export function pickScope(): string {
  const { scope } = get();
  const has = (id: string) => projects().some((p) => p.id === id);
  if (scope && (scope === "global" || has(scope))) return scope;
  let saved = "";
  try { saved = localStorage.getItem(SCOPE_KEY) || ""; } catch {}
  const cur = host().currentProjectId?.() || "";
  const next = saved && (saved === "global" || has(saved)) ? saved : cur && has(cur) ? cur : "global";
  set({ scope: next });
  return next;
}
export function setScope(v: string): void {
  const scope = v || "global";
  try { localStorage.setItem(SCOPE_KEY, scope); } catch {}
  set({ scope, data: null, edit: null, msg: null });
  void agFetch();
}

export async function agFetch(): Promise<void> {
  const my = ++seq, scope = pickScope();
  set({ loadFailed: false });
  try {
    const r = await api(`/api/agents?scope=${encodeURIComponent(scope)}`);
    if (my !== seq) return;
    set({ data: pageLib().agentDefsView(r) });
  } catch (err) {
    if (my !== seq) return;
    set({ loadFailed: true, msg: { fn: errFn(err), kind: "error" } });
  }
  if (get().allowed === null) {
    set({ allowed: [] });
    api("/api/settings/subagent-models").then((r: any) => set({ allowed: Array.isArray(r.subagentModels) ? r.subagentModels.filter((k: unknown) => typeof k === "string") : [] }), () => {});
  }
  const h = host();
  if (!h.modelRows && h.loadModels) h.loadModels().then(() => set({ models: get().models + 1 }), () => {});
}

/** The vanilla side (`event: agents`: a save or delete anywhere): the open view reloads, not under an open editor. */
export function reload(): void {
  const u = stores().ui.getState();
  if (u.page === "settings" && u.settingsTab === TAB && !get().edit) void agFetch();
}

/** Opens the editor: a new definition (d null), `d` itself, or a copy (`copy`; `fromGlobal`: into this project, its name kept). */
export function agOpen(d: any, copy = false, fromGlobal = false): void {
  const L = pageLib(), data = get().data;
  const taken = (n: string) => !!data && data.defs.some((x: any) => x.name === n);
  const draft = d ? (copy ? L.agentDraft(d, fromGlobal ? () => false : taken) : L.agentDraft(d)) : L.agentDraft(null);
  set({ edit: { was: d && !copy ? d.name : "", d: draft, msg: null, fresh: !d || copy, fileOpen: false }, msg: null, focus: "ag-name" });
}
export function agClose(): void {
  const was = get().edit?.was;
  set({ edit: null, focus: was ? `ag-edit:${was}` : "ag-add" });
}
/** A change to the draft (the editor's line under the top clears). */
export function draft(patch: Partial<Draft>): void {
  const e = get().edit;
  if (e) set({ edit: { ...e, d: { ...e.d, ...patch }, msg: null } });
}
export function setFileOpen(open: boolean): void { const e = get().edit; if (e && e.fileOpen !== open) set({ edit: { ...e, fileOpen: open } }); }

export async function agSave(): Promise<void> {
  const e = get().edit, L = pageLib();
  if (!e || get().busy || L.agentDraftProblem(e.d)) return;
  set({ busy: true });
  try {
    const r = await api(`/api/agents?scope=${encodeURIComponent(pickScope())}`, { method: "PUT", body: JSON.stringify({ def: L.agentDefBody(e.d), ...(e.was ? { was: e.was } : {}) }) }) as any;
    const name = r.def && r.def.name;
    set({ edit: null, msg: { fn: () => t("agents.saved", { name }), kind: "" }, focus: `ag-edit:${name || ""}` });
    host().agMentionsClear?.();
    await agFetch();
  } catch (err) {
    const cur = get().edit;
    if (cur) set({ edit: { ...cur, msg: errFn(err) } });
  } finally { set({ busy: false }); }
}
export async function agDelete(name: string): Promise<void> {
  if (get().busy || !name) return;
  const where = get().data ? get().data.where : "";
  const yes = await host().confirmDanger?.({ title: () => t("agents.deleteTitle", { name }), body: () => [["", t("agents.deleteBody", { file: `${where}/${name}.md` })]], ok: () => t("agents.delete"), cancel: () => t("agents.cancel") });
  if (!yes) return;
  set({ busy: true });
  try {
    await api(`/api/agents?scope=${encodeURIComponent(pickScope())}&name=${encodeURIComponent(name)}`, { method: "DELETE" });
    set({ edit: null, msg: { fn: () => t("agents.deleted", { name }), kind: "" }, focus: "ag-add" });
    host().agMentionsClear?.();
    await agFetch();
  } catch (err) {
    set({ msg: { fn: errFn(err), kind: "error" } });
  } finally { set({ busy: false }); }
}

/** "provider/id" -> {provider, modelId} (null: not a key). */
export const agRef = (key: string) => { const i = String(key).indexOf("/"); return i > 0 ? { provider: key.slice(0, i), modelId: key.slice(i + 1) } : null; };
const rows = (): any[] => (Array.isArray(host().modelRows) ? (host().modelRows as any[]) : []);
export const agModelLabel = (key: string): string => { const r = agRef(key); return r ? pageLib().modelRefLabel(r, host().modelRows) : key; };
/** The levels the editor offers: the chosen model's (when it is known and reasons), else every level; lowest first. */
export function agLevels(d: Draft): string[] {
  const data = get().data;
  const all: string[] = data ? data.levels : ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
  const r = d.model ? agRef(d.model) : null;
  const row = r ? rows().find((m) => m.provider === r.provider && m.id === r.modelId) : null;
  const own = row && row.reasoning && Array.isArray(row.thinkingLevels) && row.thinkingLevels.length ? row.thinkingLevels : null;
  return own ? all.filter((l) => own.includes(l)) : all.filter((l) => l !== "max");
}
/** The file as it will be written (the server's formatDef, for the preview). */
export function agFileText(d: Draft): string {
  const b = pageLib().agentDefBody(d);
  const lines = ["---", `name: ${b.name}`, `description: ${JSON.stringify(b.description)}`];
  if (b.model) lines.push(`model: ${b.model}`);
  if (b.thinking) lines.push(`thinking: ${b.thinking}`);
  if (b.toolset === "read-only") lines.push("toolset: read-only");
  lines.push(`use: [${b.use.join(", ")}]`);
  if (b.lock.length) lines.push(`lock: [${b.lock.join(", ")}]`);
  lines.push("---");
  const body = b.instructions.replace(/^\n+|\s+$/g, "");
  return `${lines.join("\n")}\n${body ? `${body}\n` : ""}`;
}
