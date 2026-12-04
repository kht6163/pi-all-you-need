// (Stage 8.8w2, D432) What the first screen takes of memory.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of memory.ts (a chunk takes a module whole); memory.ts
// imports these back and exports them as before.
import { registerSettingsTab } from "./core-models";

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
 * What the owner sees waiting on note `n` (an approval or a rejection says it: the server refuses it when something
 * else waits by then, memory_changed): the proposed change of a note in force, else the note's text.
 */
export function memoryExpect(n: any) {
  if (n && n.status === "approved" && n.proposal) return n.proposal.forget ? { forget: true } : { text: n.proposal.text };
  return { text: n ? n.text : "" };
}
/** The session state's memory field ({projectId, pending, approved}) as the header pill needs it; null: no pill. */
export function memoryChip(state: any) {
  const m = state && state.memory;
  if (!m || typeof m.projectId !== "string" || !(Number(m.pending) > 0)) return null;
  return { projectId: m.projectId, pending: Number(m.pending) };
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("memory");
}

/** (Stage 8.8w2) index.ts's install: the registrations (memory.ts's install puts the names on the object). */
export function install(_root: any): void {
  register();
}
