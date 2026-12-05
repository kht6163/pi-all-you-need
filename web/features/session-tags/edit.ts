// Session tags' requests (Stage 9.1g, D442: out of ./store.ts, a lazy chunk): the tag editor in the shared context dialog
// and its save (POST /api/sessions/<id>/tags), and a new session's tags while the filter is on. ./store.ts keeps the switch,
// the filter, the rows' tags as events change them and the doors (editTags, tagNewSession) that load this.
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { rowTags, TAG_MAX, TAG_MAX_CHARS, tagList } from "../../lib/session-tags.ts";
import { filtering, plugEdit, tagRowOf, tags, takeTags } from "./store.ts";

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

/** A session this tab just made, while the filter is on: it gets the chosen tags. */
export function tagNewSession(id: string): void {
  if (!filtering()) return;
  postTags(id, [...tags.getState().filter]).then(() => (page.refreshSessions() as Promise<void> | undefined)?.catch(() => {}), (err) => {
    if (loggedOut(err)) return;
    const e = err as ApiError;
    page.notice(() => t("tags.newFailed", { error: requestErrorText(e.code, e.message, e.params) }));
  });
}

plugEdit({ editTags, tagNewSession });
