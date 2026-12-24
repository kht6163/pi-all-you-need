// Settings > Webhooks' state and requests (Stage 3.2g; React since Stage 8.2d — was app.d/webhooks.js). The pane
// (WebhooksPane.tsx) draws this store; every change goes through change(): the tab's buttons are off meanwhile, the
// answer's list replaces the old one, a refusal says why (its code kept in failCode). A change refused with
// no_such_webhook (the hook deleted in another tab, Stage 3.5j) loads the list again; a Save so refused closes its form
// and drops its card at once. The focus after a change goes where the vanilla tab put it (`focus`: a selector the pane
// focuses after its next render). A secret is never kept in the browser beyond `made` (the card shown once).
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { expose } from "../../core/test-window.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { want } from "./want.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { webhookEvents, webhookEventsText, webhookSecret, webhookView } from "../../lib/webhooks.ts";

export type Hook = {
  id: string; name: string; kind: "github" | "generic"; session: string; sessionTitle?: string; sessionGone?: boolean;
  instructions: string; events: string[]; lastAt?: number; refused?: { count: number; at: number; why: string }; [k: string]: unknown;
};
export type Data = { enabled: boolean; limits: { name: number; instructions: number; hooks: number }; hooks: Hook[] };
export type Session = { id: string; title: string; projectId: string };
/** The hook being edited: the fields as typed ("" session: not chosen; events: the text typed). */
export type Draft = { id: string; name: string; session: string; instructions: string; events: string };
/** The create form's fields ("" session: the open session, else the first). */
export type AddForm = { name: string; session: string; kind: "github" | "generic"; events: string; instructions: string };
export type Msg = { fn: () => string; kind: string };

export type WhState = {
  data: Data | null;
  sessions: Session[];
  projects: { id: string; [k: string]: unknown }[];
  busy: boolean;
  made: { id: string; kind: string; url: string; secret: string } | null;
  msg: Msg | null;
  loadFailed: boolean;
  draft: Draft | null;
  add: AddForm;
  /** Selectors the pane tries in order after its next render, focusing the first found (null: none). */
  focus: string[] | null;
  /** Bumped by render(): a redraw with the same state (the e2e's catch-up stand-in). */
  rev: number;
};

const emptyAdd = (): AddForm => ({ name: "", session: "", kind: "github", events: "", instructions: "" });
export const initial = (): WhState => ({ data: null, sessions: [], projects: [], busy: false, made: null, msg: null, loadFailed: false, draft: null, add: emptyAdd(), focus: null, rev: 0 });
export const wh = createStore<WhState>(() => initial());

let seq = 0;
/** The refusal code of the last change that failed ("": none). */
export let failCode = "";

const set = (p: Partial<WhState>) => wh.setState(p);
const get = () => wh.getState();
export const setMsg = (fn: (() => string) | null, kind = "") => set({ msg: fn ? { fn, kind } : null });
const failed = (err: ApiError) => () => (err.code ? requestErrorText(err.code, err.message, err.params) : t("hook.saveFailed"));
const view = (r: unknown): Data => webhookView(r) as Data;
const quote = (s: string) => JSON.stringify(s);

/** The list, the sessions and the projects (not under a change: typing lives in the store, which a load keeps). */
export async function load(): Promise<void> {
  if (get().busy) return;
  const my = ++seq;
  try {
    const [r, s, p] = await Promise.all([api("/api/webhooks"), api("/api/sessions"), api("/api/projects").catch(() => ({}))]) as [unknown, any, any];
    if (my !== seq) return;
    const data = view(r);
    const sessions = (Array.isArray(s?.sessions) ? s.sessions : []).filter((x: any) => x && typeof x.id === "string")
      .map((x: any) => ({ id: x.id, title: typeof x.title === "string" ? x.title : "", projectId: typeof x.projectId === "string" ? x.projectId : "" }));
    const projects = (Array.isArray(p?.projects) ? p.projects : []).filter((x: any) => x && typeof x.id === "string");
    set({ data, sessions, projects, loadFailed: false });
    // the hook being edited was deleted meanwhile (another browser tab): its draft goes, and the tab says why
    const d = get().draft;
    if (d && !data.hooks.some((h) => h.id === d.id)) { set({ draft: null }); setMsg(() => t("err.no_such_webhook"), "error"); }
  } catch (err) {
    if ((err as Error).message === "unauthorized" || my !== seq) return;
    set({ loadFailed: true, data: null });
  }
}

/** A redraw now with what the store holds (the vanilla renderWebhooks; the e2e calls it as a catch-up would). */
export function render(): void { flushSync(() => set({ rev: get().rev + 1 })); }

/** One change, then the answer's list; `done`: the line it leaves. Returns the answer (undefined: it failed). */
export async function change(path: string, method: string, body: unknown, done: () => string): Promise<unknown> {
  set({ busy: true });
  seq++;
  failCode = "";
  let r: unknown;
  try {
    r = await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = view(r);
    const d = get().draft;
    set({ data, ...(d && !data.hooks.some((h) => h.id === d.id) ? { draft: null } : {}) });
    setMsg(done, "ok");
  } catch (err) {
    r = undefined;
    failCode = (err as ApiError).code || "";
    if (!loggedOut(err)) setMsg(failed(err as ApiError), "error");
  }
  set({ busy: false });
  // the hook was deleted meanwhile (another tab): the list again, which drops its card (and an edit's draft)
  if (failCode === "no_such_webhook") void load();
  return r;
}

const focus = (...sel: string[]) => set({ focus: sel });
const editBtn = (id: string) => `#swh-list [data-hook=${quote(id)}] [data-wh-act="edit"]`;

/** Edit on a card: its form, from what the hook has now (another card's draft is dropped). */
export function startEdit(h: Hook): void {
  set({ draft: { id: h.id, name: h.name, session: h.sessionGone ? "" : h.session, instructions: h.instructions, events: webhookEventsText(h.events) }, focus: ["#swh-e-name"] });
}
/** Focus on a hook's Edit button (after its form closes), or on the form to make one. */
const focusEdit = (id: string) => focus(editBtn(id), "#swh-name");
export function cancelEdit(): void {
  const id = get().draft?.id ?? "";
  set({ draft: null });
  focusEdit(id);
}
export function editDraft(p: Partial<Draft>): void {
  const d = get().draft;
  if (d) set({ draft: { ...d, ...p } });
}

/** Save: only the fields that changed (nothing changed: the form just closes); failed: the draft stays, with why (the hook gone: the form closes). */
export async function saveEdit(h: Hook): Promise<void> {
  const d = get().draft, data = get().data;
  if (!d || d.id !== h.id || !data) return;
  const patch: Record<string, unknown> = {};
  if (d.name !== h.name) patch.name = d.name;
  if (d.instructions !== h.instructions) patch.instructions = d.instructions;
  if (d.session && d.session !== h.session) patch.session = d.session;
  // (the list, not the text, decides: "push,issues" for "push, issues" is no change)
  if (h.kind === "github" && webhookEventsText(webhookEvents(d.events)) !== webhookEventsText(h.events)) patch.events = webhookEvents(d.events);
  if (patch.name !== undefined && !String(patch.name).trim()) { setMsg(() => t("err.bad_webhook_name", { max: data.limits.name }), "error"); focus("#swh-e-name"); return; }
  if (!Object.keys(patch).length) { cancelEdit(); return; }
  const was = (document.activeElement && document.activeElement.id) || "";
  const r = await change(`/api/webhooks/${encodeURIComponent(h.id)}`, "POST", patch, () => t("hook.saved"));
  if (r) { set({ draft: null }); focusEdit(h.id); return; }
  // the hook is gone (deleted in another tab): its form closes and its card goes now (a second Save would only fail again)
  if (failCode === "no_such_webhook") {
    const now = get().data;
    set({ draft: null, ...(now ? { data: { ...now, hooks: now.hooks.filter((x) => x.id !== h.id) } } : {}) });
    focus("#swh-name");
    return;
  }
  // failed: the field the refusal names (a bad filter: the events), else the one Save was pressed from, else the name
  focus(failCode === "bad_webhook_events" && h.kind === "github" ? "#swh-e-events" : /^swh-e-/.test(was) ? `#${was}` : "#swh-e-name");
}

export async function rotate(h: Hook): Promise<void> {
  const yes = await page.confirmDanger({ title: () => t("hook.rotateTitle"), body: () => [["", t("hook.rotateBody", { name: h.name })]], ok: () => t("hook.rotate"), cancel: () => t("hook.cancel") });
  if (!yes) return;
  const r = await change(`/api/webhooks/${encodeURIComponent(h.id)}/rotate`, "POST", null, () => t("hook.rotated"));
  if (r) set({ made: webhookSecret(r, location.origin) });
  // the hook is gone: its card goes with the list change() loads again, so the focus waits outside that list
  if (!r && failCode === "no_such_webhook") { focus("#swh-name"); return; }
  focus('#swh-made [data-wh-act="copy-url"]', `#swh-list [data-hook=${quote(h.id)}] button`);
}

export async function remove(h: Hook): Promise<void> {
  const yes = await page.confirmDanger({ title: () => t("hook.deleteTitle"), body: () => [["", h.name]], ok: () => t("hook.delete"), cancel: () => t("hook.cancel") });
  if (!yes) return;
  if (get().draft?.id === h.id) set({ draft: null });
  const r = await change(`/api/webhooks/${encodeURIComponent(h.id)}`, "DELETE", null, () => t("hook.deleted"));
  if (r && get().made?.id === h.id) set({ made: null });
  if (!r && failCode === "no_such_webhook") { focus("#swh-name"); return; } // gone: as in rotate
  focus("#swh-list .swh-hook button", "#swh-name");
}

/** The create form's Add. `session`: the session the picker shows. */
export async function submitAdd(session: string): Promise<void> {
  const s = get();
  if (s.busy) return;
  const a = s.add;
  if (!a.name.trim()) { setMsg(() => t("err.bad_webhook_name", { max: s.data ? s.data.limits.name : 60 }), "error"); focus("#swh-name"); return; }
  const r = await change("/api/webhooks", "POST", { name: a.name, session, kind: a.kind, instructions: a.instructions, events: a.kind === "github" ? webhookEvents(a.events) : [] }, () => t("hook.added"));
  if (r) {
    set({ made: webhookSecret(r, location.origin), add: { ...get().add, name: "", instructions: "", events: "" } });
    focus('#swh-made [data-wh-act="copy-url"]');
  } else focus(failCode === "bad_webhook_events" && a.kind === "github" ? "#swh-events" : "#swh-name");
}

export function doneMade(): void { set({ made: null }); focus("#swh-name"); }

export async function copy(value: string): Promise<void> {
  const ok: boolean = await page.copyText(value);
  setMsg(() => t(ok ? "hook.copied" : "hook.copyFailed"), ok ? "ok" : "error");
}

/** The open session's id (the create form's picker starts on it). */
export const currentSession = (): string => stores().session.getState().sid || "";

/**
 * A session picker's choice (the create form's and an edit's): `keep` when it is a choice, else `fallback`, else the
 * first. `extra`: an option before them all, for a value the list does not have.
 */
export function pickSession(sessions: Session[], keep: string, fallback: string, extra: { id: string } | null): string {
  const has = (id: string) => (!!extra && extra.id === id) || sessions.some((s) => s.id === id);
  return has(keep) ? keep : has(fallback) ? fallback : (sessions[0] || { id: "" }).id;
}

export { want };

// what the e2e reads as window.__piayn.loadWebhooks / renderWebhooks / whDraft (app.d/x-piayn-window.js)
expose("webhooks", { load, render, get draft() { return get().draft; } });
