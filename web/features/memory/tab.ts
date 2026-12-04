// Settings > Memory's state and requests (Stage 3.1b, 3.2f; adapted from pi-pocket (MIT) web/sheets/memory.js,
// src/features/memory.ts; React since Stage 8.2e, in the pane's lazy chunk — was app.d/memory.js). A project's notes:
// the agent's proposals wait (Approve / Edit / Reject), approved notes can be edited and deleted, the owner adds their
// own. While a change is in flight the buttons are off; a failed one says why. The focus after a change goes where the
// vanilla tab put it (`focus`: selectors the pane tries in order after its render).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { currentProjectId, memCallsTake, openWant, tabLink } from "./calls.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { memoryExpect, memoryPick, memoryView } from "../../lib/memory.ts";

export type Note = { id: number; status: "pending" | "approved"; text: string; createdAt?: number; updatedAt?: number; change?: { forget?: boolean; text?: string }; [k: string]: unknown };
export type View = { projectId: string; enabled: boolean; limits: { text: number; approved: number }; pending: Note[]; approved: Note[] };
export type MemTab = {
  pid: string;
  want: string;
  data: View | null;
  counts: Record<string, { pending: number; approved: number }>;
  busy: boolean;
  /** The note whose editor is open (0: none), its text as typed; a proposal to open once the tab has loaded. */
  editId: number;
  editText: string;
  editWant: number;
  msg: { fn: () => string; kind: string } | null;
  loadFailed: boolean;
  addText: string;
  focus: string[] | null;
  /** The focused textarea's caret goes to its end (an editor just opened). */
  caretEnd: boolean;
};
export const initial = (): MemTab => ({ pid: "", want: "", data: null, counts: {}, busy: false, editId: 0, editText: "", editWant: 0, msg: null, loadFailed: false, addText: "", focus: null, caretEnd: false });
export const mem = createStore<MemTab>(() => initial());
const set = (p: Partial<MemTab>) => mem.setState(p);
const get = () => mem.getState();
let seq = 0;
export const setMsg = (fn: (() => string) | null, kind = "") => set({ msg: fn ? { fn, kind } : null });
const failed = (err: ApiError) => () => (err.code ? requestErrorText(err.code, err.message, err.params) : t("mem.saveFailed"));
const view = (r: unknown): View => memoryView(r) as View;
export const projects = () => page.projects() ?? [];
const focus = (...sel: string[]) => set({ focus: sel });
const note = (id: number | string) => `#sme-list [data-note="${id}"]`;
/** The focus on note `id`'s button `act` (or the first control of its card, or the project chooser). */
const memFocus = (id: number, act: string) => focus(`${note(id)} [data-mem-act="${act}"]`, `${note(id)} button`, `${note(id)} textarea`, "#sme-project");

/** What openMemory asked (the pill, a project's menu, Edit under a call): taken now and whenever it asks again. */
let taken = 0;
function takeWant(): void {
  if (openWant.n === taken) return;
  taken = openWant.n;
  set({ want: openWant.pid, editWant: openWant.edit, editId: 0, msg: null });
}
tabLink.open = takeWant;
takeWant();
// a decision under a call: the tab shows its answer when it shows that project and nothing is open
tabLink.take = (pid, body) => { const s = get(); if (s.pid === pid && !s.busy && !s.editId) set({ data: view(body) }); };

export async function load(): Promise<void> {
  // not under a save, nor while a note is edited
  if (get().busy || get().editId) return;
  const my = ++seq;
  try {
    // a page opened on #settings/memory: the project list may not be there yet
    await page.loadProjects().catch(() => {});
    if (my !== seq) return;
    const all: any = await api("/api/memory");
    if (my !== seq) return;
    const counts: MemTab["counts"] = {};
    for (const p of Array.isArray(all?.projects) ? all.projects : []) if (p && typeof p.id === "string") counts[p.id] = { pending: Number(p.pending) || 0, approved: Number(p.approved) || 0 };
    const s = get();
    const pid = memoryPick(projects().map((p) => p.id), { want: s.want, session: currentProjectId(), last: s.pid, counts });
    set({ counts, pid, want: "" });
    if (pid) {
      const r = await api(`/api/memory/${encodeURIComponent(pid)}`);
      if (my !== seq) return;
      set({ data: view(r) });
    }
    set({ loadFailed: false });
  } catch (err) {
    if ((err as Error).message === "unauthorized" || my !== seq) return;
    set({ loadFailed: true, data: null });
  }
  // Edit under the agent's call: that proposal's editor, once it is listed
  const s = get(), want = s.editWant;
  set({ editWant: 0 });
  const n = want && s.data && s.data.projectId === s.pid ? s.data.pending.find((x) => x.id === want && !x.change) : null;
  if (n) startEdit(n);
}

/** One change (POST / DELETE), then the answer's notes; `msg`: the line it leaves. */
async function change(path: string, method: string, body: unknown, msg: () => string): Promise<boolean> {
  set({ busy: true });
  seq++;
  const pid = get().pid;
  let ok = false;
  try {
    const r = await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const v = view(r);
    set({ ...(pid === get().pid ? { data: v } : {}), counts: { ...get().counts, [pid]: { pending: v.pending.length, approved: v.approved.length } } });
    memCallsTake(pid, r);
    setMsg(msg, "ok");
    ok = true;
  } catch (err) {
    if (!loggedOut(err)) setMsg(failed(err as ApiError), "error");
  }
  set({ busy: false });
  return ok;
}
const notePath = (n: Note) => `/api/memory/${encodeURIComponent(get().pid)}/${n.id}`;
const DONE: Record<string, string> = { reject: "mem.rejected.done", discard: "mem.rejected.done", delete: "mem.deleted.done" };

export async function act(n: Note, what: "approve" | "reject" | "discard" | "delete"): Promise<void> {
  if (what === "delete") {
    const yes = await page.confirmDanger({ title: () => t("mem.deleteTitle"), body: () => [["", n.text]], ok: () => t("mem.delete"), cancel: () => t("mem.cancel") });
    if (!yes) return;
  }
  const done = what === "approve" ? (n.change && n.change.forget ? "mem.change.removed" : "mem.approved.done") : DONE[what]!;
  // (approve and discard say what the owner saw: memory_changed when something else waits by now)
  const body = what === "approve" || what === "discard" ? { action: what, expect: memoryExpect(n) } : null;
  const ok = await change(notePath(n), body ? "POST" : "DELETE", body, () => t(done));
  // the focus stays in the list: the same note's next button, else the first note's, else the add box
  if (ok && what === "approve") focus(`${note(n.id)} [data-mem-act="edit"]`, `${note(n.id)} button`, "#sme-list .sme-note button", "#sme-add-text");
  else if (!ok) focus(`${note(n.id)} [data-mem-act="${what}"]`, `${note(n.id)} button`, "#sme-list .sme-note button", "#sme-add-text");
  else focus("#sme-list .sme-note button", "#sme-add-text");
}

export function startEdit(n: Note): void {
  seq++; // a load already on its way is dropped (it would close the editor)
  set({ editId: n.id, editText: n.text, focus: [`#sme-edit-${n.id}`], caretEnd: true });
}
export function cancelEdit(n: Note): void { set({ editId: 0 }); memFocus(n.id, "edit"); }

export async function saveEdit(n: Note): Promise<void> {
  const text = get().editText;
  if (!text.trim()) { setMsg(() => t("err.bad_memory"), "error"); return; }
  const ok = await change(notePath(n), "POST", { action: "edit", text }, () => t("mem.saved"));
  if (ok) { set({ editId: 0 }); memFocus(n.id, "edit"); }
  else focus(`#sme-edit-${n.id}`);
}

export function pickProject(pid: string): void {
  set({ pid, editId: 0, data: null, msg: null, want: pid });
  void load();
}

export async function add(): Promise<void> {
  const s = get();
  if (s.busy) return;
  if (!s.addText.trim()) { setMsg(() => t("err.bad_memory"), "error"); focus("#sme-add-text"); return; }
  const ok = await change(`/api/memory/${encodeURIComponent(s.pid)}`, "POST", { text: s.addText }, () => t("mem.added"));
  if (ok) set({ addText: "" });
  focus("#sme-add-text");
}

/** The "memory" switch changed anywhere (`event: extensions`): the tab's "off" banner follows, with no request. */
export function switched(on: boolean): void {
  const d = get().data;
  if (d && d.enabled !== on) set({ data: { ...d, enabled: on } });
}
tabLink.switched = switched;
