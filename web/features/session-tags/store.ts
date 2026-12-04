// Session tags' state and actions (Stage 3.8h, D151; after pi-pocket 0.20.0's session-tags extension, MIT; React since
// Stage 8.5e, was app.d/session-tags.js): the "session-tags" switch as last seen (null: not known yet, nothing shows),
// this tab's filter (sessionStorage, lib readTagFilter / writeTagFilter) and whether its strip shows; the rows' tags
// (the list store's rows, patched in place, then the list drawn), the tag editor in the shared context dialog
// (app.d/ctx-dialog.js openCtxDialog: no overlay of its own), a new session's tags while the filter is on.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { extEventBody, extSwitches } from "../extensions/shared.ts";
import { t } from "../../core/i18n.ts";
import { pageList } from "../../core/list.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { hasTags, readTagFilter, rowTags, TAG_MAX, TAG_MAX_CHARS, tagList, writeTagFilter } from "../../lib/session-tags.ts";

const tagStore = (): Storage | null => { try { return sessionStorage; } catch { return null; } };

export type TagsState = { on: boolean | null; filter: string[]; stripOpen: boolean };
export const tags = createStore<TagsState>(() => {
  const filter: string[] = readTagFilter ? readTagFilter(tagStore()) : [];
  return { on: null, filter, stripOpen: filter.length > 0 };
});
let seq = 0; // (an event or a newer GET leaves out a GET's late answer)

/** The filter is on: the switch on and a tag chosen. */
export const filtering = (s: TagsState = tags.getState()) => s.on === true && s.filter.length > 0;
/** The row of session `id` in the lists this tab has, or undefined (a subagent, a session older than the lists). */
export const tagRowOf = (id: string | number) => (pageList().knownSessions() as any[]).find((s) => s.id === String(id));

/** The list's filter (hook sessionFilter 13): while on, the sessions with every chosen tag. */
export function tagKeep(): ((s: unknown) => boolean) | undefined {
  const s = tags.getState();
  return filtering(s) ? (r: unknown) => hasTags(r, s.filter) : undefined;
}
/** The chosen tags become `next` (stored for the tab); the list follows. */
export function setFilter(next: string[]): void {
  tags.setState((s) => ({ filter: next, stripOpen: next.length ? true : s.stripOpen }));
  writeTagFilter(tagStore(), next);
  page.renderSessions();
}
export const toggleStrip = () => tags.setState((s) => ({ stripOpen: !s.stripOpen }));

/** The rows of session `id` (every list) take `list`; the list draws again when one did. */
export function takeTags(id: string, list: string[]): void {
  let hit = false;
  for (const s of pageList().knownSessions() as any[]) if (s.id === id) { hit = true; if (list.length) s.tags = [...list]; else delete s.tags; }
  if (hit) { pageList().touch(); page.renderSessions(); }
}
/** Sets session `id`'s tags to `list` (the whole list); its rows follow. Throws the request's error. */
export async function postTags(id: string, list: string[]): Promise<unknown> {
  const r = (await api(`/api/sessions/${id}/tags`, { method: "POST", body: JSON.stringify({ tags: list }) })) as { tags?: unknown };
  takeTags(String(id), Array.isArray(r.tags) ? r.tags.filter((x): x is string => typeof x === "string") : []);
  return r;
}

/** One tag of the editor's list (the context dialog's DOM): the tag and Remove (it goes when the dialog saves). */
function editRow(o: { tags: string[] }, tg: string): HTMLElement {
  const li = document.createElement("li"), tag = document.createElement("span"), x = document.createElement("button");
  li.className = "tags-row";
  tag.className = "s-tag";
  tag.textContent = tg;
  x.className = "btn btn-outline btn-sm tags-remove";
  x.type = "button";
  x.textContent = t("tags.remove");
  x.setAttribute("aria-label", t("tags.removeOne", { tag: tg }));
  x.onclick = () => { o.tags = o.tags.filter((y) => y !== tg); page.renderCtxDialog(); (document.getElementById("cx-text") as HTMLElement | null)?.focus(); };
  li.append(tag, x);
  return li;
}
/** The tag editor of session `id` (its row's tags): Remove in the list, new ones typed in the field, then Save. */
export function editTags(id: string): void {
  const sid = String(id), name = page.sessionName(sid) ?? `#${sid}`;
  const o: any = {
    tags: rowTags(tagRowOf(sid)),
    title: () => t("tags.title", { title: name }),
    lead: () => [["", t("tags.lead", { max: TAG_MAX, chars: TAG_MAX_CHARS })]],
    list: () => (o.tags.length ? o.tags.map((tg: string) => editRow(o, tg)) : [Object.assign(document.createElement("li"), { className: "tags-empty", textContent: t("tags.empty") })]),
    listSig: () => o.tags,
    label: () => t("tags.label"),
    placeholder: () => t("tags.placeholder"),
    ok: () => t("tags.save"),
    max: 400, text: "",
    submit: async (text: string) => {
      const r = tagList(o.tags, text);
      if (r.error === "bad") return () => t("tags.bad", { name: r.name, chars: TAG_MAX_CHARS });
      if (r.error === "many") return () => t("tags.many", { max: TAG_MAX });
      try { await postTags(sid, r.tags!); } catch (err) { const e = err as ApiError; return () => requestErrorText(e.code, e.message, e.params); }
    },
  };
  page.openCtxDialog(o);
}

/** A session this tab just made, while the filter is on (hook sessionCreated 13): it gets the chosen tags. */
export function tagNewSession(id: string): void {
  if (!filtering()) return;
  postTags(id, [...tags.getState().filter]).then(() => (page.refreshSessions() as Promise<void> | undefined)?.catch(() => {}), (err) => {
    if (loggedOut(err)) return;
    const e = err as ApiError;
    page.notice(() => t("tags.newFailed", { error: requestErrorText(e.code, e.message, e.params) }));
  });
}

/** `event: tags` {id, tags} (SSE 143): a session's tags changed (this tab or another): its rows follow. */
export function onTagsEvent(ev: { data: unknown }): void {
  let d: any;
  try { d = JSON.parse(String(ev.data)); } catch { return; }
  if (!(tags.getState().on === true && d && typeof d.id === "string" && Array.isArray(d.tags))) return;
  const id: string = d.id, list: string[] = d.tags.filter((x: unknown) => typeof x === "string");
  // (Stage 4.8g, D243) a list asked before this event and taken after it gets the tags again (web/core/list.ts heard)
  pageList().heard((rows: any[]) => { for (const s of rows) if (s.id === id) { if (list.length) s.tags = [...list]; else delete s.tags; } });
  takeTags(id, list);
}

/**
 * The "session-tags" switch from a list of switches ({extensions: [{id, on}]}: the event's or GET /api/extensions'). The
 * first value known draws the list with it (the rows already carry tags while it is on); a change brings the list again.
 */
export function takeSwitch(body: any): void {
  const x = body && Array.isArray(body.extensions) ? body.extensions.find((e: any) => e && e.id === "session-tags") : null;
  if (!x || typeof x.on !== "boolean" || x.on === tags.getState().on) return;
  const was = tags.getState().on;
  tags.setState((s) => ({ on: x.on, stripOpen: x.on ? s.stripOpen : s.filter.length > 0 })); // (back as it was at the load when it comes on again)
  page.renderSessions();
  const app = document.getElementById("app");
  if (was !== null && app && !app.hidden) (page.refreshSessions() as Promise<void> | undefined)?.catch(() => {});
}
/** The list Settings > Extensions took (its GET or a save's answer, extListTaken): the switch follows; a GET of ours in flight is left out. */
export function fromExtList(body: unknown): void { seq++; takeSwitch(body); }
/** `event: extensions` (SSE 123). */
export function onSwitchEvent(ev: unknown): void {
  const body = extEventBody(ev as { data?: unknown });
  if (!body) return;
  seq++;
  takeSwitch(body);
}
/** A stream opened or reconnected (SSE open 133): the switch as it is now (the GET the switches share, extSwitches). */
export async function loadSwitch(): Promise<void> {
  const mine = ++seq;
  let r: unknown;
  try { r = await extSwitches(); } catch { return; }
  if (mine === seq) takeSwitch(r);
}
/** Test only. */
export function resetTags(): void { seq = 0; tags.setState({ on: null, filter: [], stripOpen: false }); }
