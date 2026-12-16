// Settings > Agent definitions' state and its server calls (Stage 3.9l, D174; React since Stage 8.2i): the view the
// scope picker chooses (global, or a project's .piayn/agents with the global ones below), the list or one definition's
// editor; GET / PUT / DELETE /api/agents (src/features/agent-defs.ts). `event: agents` calls reload() (./index.ts); a
// save or a delete here clears the composer's @ lists (./mentions.ts).
import { api } from "../../core/api.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { agMentionsClear } from "./mentions.ts";
import { agStore, agentsInitial, TAB, type AgentsState, type Draft } from "./state.ts";
import { page } from "../../core/page-ref.ts";
import { agentDef, agentDefBody, agentDefsView, agentDraft, agentDraftProblem } from "../../lib/agent-defs.ts";
import { VERIFIER_DEF } from "../../../src/shared/verifier.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { modelRefLabel } from "../../lib/core-models.ts";

// (Stage 8.8g2, D432) the tab's lazy chunk: the store itself is ./state.ts's (first chunk)
export { agStore, agentsInitial, TAB, type AgentsState, type Draft, type Edit } from "./state.ts";

const SCOPE_KEY = "piayn.agents.scope";

let seq = 0;
/** Test only. */
export function resetAgents(): void { seq = 0; agStore.setState(agentsInitial(), true); }

const set = (p: Partial<AgentsState>) => agStore.setState(p);
const get = () => agStore.getState();
const projects = () => page.projects() ?? [];
const errFn = (err: any) => () => requestErrorText(err?.code, err?.message, err?.params);

/** The view the tab opens on: the last one chosen, else the open session's project, else global. */
export function pickScope(): string {
  const { scope } = get();
  const has = (id: string) => projects().some((p) => p.id === id);
  if (scope && (scope === "global" || has(scope))) return scope;
  let saved = "";
  try { saved = localStorage.getItem(SCOPE_KEY) || ""; } catch {}
  const cur = page.currentProjectId() || "";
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
    set({ data: agentDefsView(r) });
  } catch (err) {
    if (my !== seq) return;
    set({ loadFailed: true, msg: { fn: errFn(err), kind: "error" } });
  }
  if (get().allowed === null) {
    set({ allowed: [] });
    api("/api/settings/subagent-models").then((r: any) => set({ allowed: Array.isArray(r.subagentModels) ? r.subagentModels.filter((k: unknown) => typeof k === "string") : [] }), () => {});
  }
  if (!page.modelRows && page.has("loadModels")) page.loadModels()!.then(() => set({ models: get().models + 1 }), () => {});
}

/** The vanilla side (`event: agents`: a save or delete anywhere): the open view reloads, not under an open editor. */
export function reload(): void {
  const u = stores().ui.getState();
  if (u.page === "settings" && u.settingsTab === TAB && !get().edit) void agFetch();
}

/** Opens the editor: a new definition (d null), `d` itself, or a copy (`copy`; `fromGlobal`: into this project, its name kept). */
export function agOpen(d: any, copy = false, fromGlobal = false): void {
  const data = get().data;
  const taken = (n: string) => !!data && data.defs.some((x: any) => x.name === n);
  const draft = d ? (copy ? agentDraft(d, fromGlobal ? () => false : taken) : agentDraft(d)) : agentDraft(null);
  set({ edit: { was: d && !copy ? d.name : "", d: draft, msg: null, fresh: !d || copy, fileOpen: false }, msg: null, focus: "ag-name" });
}
/**
 * (Stage 12.6e, D654) "Add the verifier template": the editor opens on a new definition from it (src/shared/verifier.ts),
 * in the view shown; its name free there (verifier-2 when verifier is taken). Saved, it is an ordinary definition.
 */
export function agOpenVerifier(): void { agOpen(agentDef(VERIFIER_DEF), true); }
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
  const e = get().edit;
  if (!e || get().busy || agentDraftProblem(e.d)) return;
  set({ busy: true });
  try {
    const r = await api(`/api/agents?scope=${encodeURIComponent(pickScope())}`, { method: "PUT", body: JSON.stringify({ def: agentDefBody(e.d), ...(e.was ? { was: e.was } : {}) }) }) as any;
    const name = r.def && r.def.name;
    set({ edit: null, msg: { fn: () => t("agents.saved", { name }), kind: "" }, focus: `ag-edit:${name || ""}` });
    agMentionsClear();
    await agFetch();
  } catch (err) {
    const cur = get().edit;
    if (cur) set({ edit: { ...cur, msg: errFn(err) } });
  } finally { set({ busy: false }); }
}
export async function agDelete(name: string): Promise<void> {
  if (get().busy || !name) return;
  const where = get().data ? get().data.where : "";
  const yes = await page.confirmDanger({ title: () => t("agents.deleteTitle", { name }), body: () => [["", t("agents.deleteBody", { file: `${where}/${name}.md` })]], ok: () => t("agents.delete"), cancel: () => t("agents.cancel") });
  if (!yes) return;
  set({ busy: true });
  try {
    await api(`/api/agents?scope=${encodeURIComponent(pickScope())}&name=${encodeURIComponent(name)}`, { method: "DELETE" });
    set({ edit: null, msg: { fn: () => t("agents.deleted", { name }), kind: "" }, focus: "ag-add" });
    agMentionsClear();
    await agFetch();
  } catch (err) {
    set({ msg: { fn: errFn(err), kind: "error" } });
  } finally { set({ busy: false }); }
}

/** "provider/id" -> {provider, modelId} (null: not a key). */
export const agRef = (key: string) => { const i = String(key).indexOf("/"); return i > 0 ? { provider: key.slice(0, i), modelId: key.slice(i + 1) } : null; };
const rows = (): any[] => { const r = page.modelRows; return Array.isArray(r) ? r : []; };
export const agModelLabel = (key: string): string => { const r = agRef(key); return r ? modelRefLabel(r, page.modelRows) : key; };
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
  const b = agentDefBody(d);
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
