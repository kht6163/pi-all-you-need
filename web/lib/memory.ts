// Settings > Memory (Stage 3.1b; pi-pocket's Memory sheet): a project's notes, from GET /api/memory/<project>
// (src/features/memory.ts). The agent's proposals wait for the owner (approve / edit / reject); approved notes go into
// the project's sessions' system prompt. The tab (before general) and the helpers
// public/app.d/memory.js renders with. Stage 3.2f: changes the agent proposed to notes in force (a note's `proposal`)
// wait with the proposals; memoryCallState says what a remember call's card shows (waiting, or what became of it).
import type { LibRoot } from "./core";
import { registerSettingsTab } from "./core";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const t = (key: any, params: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);

const MEMORY_DEFAULT_LIMITS: Record<string, any> = { text: 300, approved: 40, pending: 20 };
/** One note from the server (a malformed one is null). */
function memoryNote(n: any) {
  if (!n || !Number.isSafeInteger(n.id) || n.id <= 0 || typeof n.text !== "string" || (n.status !== "pending" && n.status !== "approved")) return null;
  return {
    id: n.id, text: n.text, status: n.status, by: n.by === "user" ? "user" : "agent",
    createdAt: Number(n.createdAt) || 0, updatedAt: Number(n.updatedAt) || 0,
    session: typeof n.session === "string" && /^\d{1,15}$/.test(n.session) ? n.session : "",
    // Stage 3.2f: the owner changed the agent's text before approving it; a change proposed to a note in force
    ...(n.edited === true ? { edited: true } : {}),
    ...(n.status === "approved" ? memoryProposal(n.proposal) : {}),
  };
}
/** A note's proposed change ({proposal: {text} | {forget: true}}), or nothing. */
function memoryProposal(p: any) {
  if (!p || typeof p !== "object") return {};
  if (p.forget === true && p.text === undefined) return { proposal: { forget: true } };
  if (typeof p.text === "string" && p.text && p.forget !== true) return { proposal: { text: p.text } };
  return {};
}
/** The notes of a GET / POST /api/memory/<project> answer (malformed ones out). */
export const memoryNotes = (body: any) => (body && Array.isArray(body.notes) ? body.notes.map(memoryNote).filter(Boolean) : []);
/**
 * A project's notes as the tab shows them: {projectId, enabled, limits, pending: [...], approved: [...]} (each oldest
 * first, as the server sends them). A body without notes gives empty lists. pending also has the notes in force with a
 * proposed change (Stage 3.2f), each as {...note, change: {text} | {forget: true}} (the note itself stays in approved).
 */
export function memoryView(body: any) {
  const notes = memoryNotes(body);
  const l = body && body.limits && typeof body.limits === "object" ? body.limits : {};
  const limits: Record<string, any> = {};
  for (const k of Object.keys(MEMORY_DEFAULT_LIMITS)) limits[k] = Number.isSafeInteger(l[k]) && l[k] > 0 ? l[k] : MEMORY_DEFAULT_LIMITS[k];
  return {
    projectId: body && typeof body.projectId === "string" ? body.projectId : "",
    enabled: !(body && body.enabled === false), limits,
    pending: notes.filter((n: any) => n.status === "pending" || n.proposal).map((n: any) => (n.proposal ? { ...n, change: n.proposal } : n)),
    approved: notes.filter((n: any) => n.status === "approved"),
  };
}
/**
 * What the owner sees waiting on note `n` (an approval or a rejection says it: the server refuses it when something
 * else waits by then, memory_changed): the proposed change of a note in force, else the note's text.
 */
export function memoryExpect(n: any) {
  if (n && n.status === "approved" && n.proposal) return n.proposal.forget ? { forget: true } : { text: n.proposal.text };
  return { text: n ? n.text : "" };
}
/**
 * What a remember call's card shows (Stage 3.2f): `call` is the item's memory {id, kind: "add" | "update" | "remove",
 * text?} (what the call proposed), `notes` the project's notes now (null: not loaded yet). Returns null (no call),
 * {state: "loading"}, {state: "waiting", what: "add" | "update" | "remove", note, text, old?} (the owner decides:
 * approve / reject), or what became of it: "approved", "edited" (approved with the owner's changes), "applied" (the
 * new text in force), "removed" (forgotten), "replaced" (another change waits on the note now: a newer proposal took
 * this one's place, one per note), "kept" (not applied: the note as it was), "gone" (rejected, or no longer in
 * memory), with the note's text in force where there is one. (Neither "kept" nor "gone" claims a rejection: the owner
 * may have rejected it, or edited the note, or approved and then removed it; no outcome is stored.)
 */
export function memoryCallState(call: any, notes: any) {
  if (!call || !Number.isSafeInteger(call.id) || call.id <= 0) return null;
  if (!Array.isArray(notes)) return { state: "loading" };
  const n = notes.find((x) => x && x.id === call.id);
  const kind = call.kind === "update" || call.kind === "remove" ? call.kind : "add";
  if (!n) return { state: kind === "remove" ? "removed" : "gone" };
  if (n.status === "pending") return { state: "waiting", what: "add", note: n, text: n.text };
  if (kind === "add") return { state: n.edited ? "edited" : "approved", note: n, text: n.text };
  const p = n.proposal;
  if (kind === "remove") return p && p.forget ? { state: "waiting", what: "remove", note: n, text: n.text } : { state: p ? "replaced" : "kept", note: n, text: n.text };
  if (p && p.text !== undefined && p.text === call.text) return { state: "waiting", what: "update", note: n, text: p.text, old: n.text };
  // (the note has this call's text: applied, even when a later change waits on it now)
  return { state: n.text === call.text ? "applied" : p ? "replaced" : "kept", note: n, text: n.text };
}
/** The session state's memory field ({projectId, pending, approved}) as the header pill needs it; null: no pill. */
export function memoryChip(state: any) {
  const m = state && state.memory;
  if (!m || typeof m.projectId !== "string" || !(Number(m.pending) > 0)) return null;
  return { projectId: m.projectId, pending: Number(m.pending) };
}
/** The project chooser's line: its name and, when proposals wait, how many. */
export const memoryProjectText = (name: any, pending: any) => (pending > 0 ? t("mem.projectPending", { name, count: pending }) : name);
/** Who wrote a note and when (`when`: the date as the page formats it). */
export const memoryNoteMeta = (n: any, when: any) => t(n.by === "user" ? "mem.byUser" : "mem.byAgent", { when });
/**
 * The project the tab opens on: the one asked for (the pill, a project's menu), else the open session's, else the
 * one shown last, else the first with proposals waiting, else the first. Only ids in `projects` count.
 */
export function memoryPick(ids: any, { want, session, last, counts }: any = {}) {
  const has = (id: any) => typeof id === "string" && ids.includes(id);
  if (has(want)) return want;
  if (has(session)) return session;
  if (has(last)) return last;
  const waiting = ids.find((id: any) => counts && counts[id] && counts[id].pending > 0);
  return waiting || ids[0] || "";
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("memory");
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  register();
  Object.assign(api, { memoryView, memoryChip, memoryProjectText, memoryNoteMeta, memoryPick, memoryNotes, memoryExpect, memoryCallState });
}
