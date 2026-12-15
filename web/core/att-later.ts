// The draft's attachments' later code (web/core/attachments.ts; its own lazy chunk since Stage 12.4p, D639 — off the
// first screen):
//   upload (Stage 8.7b, its enqueue): a file read as base64, POST /api/sessions/<id>/uploads by XHR (its progress), the
//     entry changed in place (done: the server's name; an error: its code), `after` at each change
//   restore (Stage 4.6b, D213): the open session's first state since the load puts its stored references back (those
//     the server still has and no message took), each with its token (12.4p)
//   tokensGone / tokensBack (12.4p): the files whose token left the text leave the draft (kept aside when uploaded), an
//     undo brings them back
//   insertTokens / removeToken (12.4p, web/core/composer.ts's): a token into the text at the caret (a space where words
//     touch it; the undo kept where insertText works) or after a session's parked words; out of it with a space after it
import type { StoreApi } from "zustand/vanilla";
import { MAX_ATTACH, type Att, type Attachments, type AttachmentsEnv, type PutTokens } from "./attachments.ts";
import type { ComposerState } from "./stores";
import { attachedBack, readAttached, readDraft, writeDraft } from "../lib/core-composer.ts";
import type { Composer, ComposerEnv } from "./composer.ts";

export type RestoreCtx = {
  env: AttachmentsEnv; sid: () => string | null; keptChecked: Set<string>; keptWaiting: Map<string, any[]>; listOf: (id: string) => Att[];
  nextKey: () => number; tokenFor: (id: string, want: unknown, image: boolean, out: PutTokens) => string; touched: (id: string) => void;
};

/** detail: the server's message, shown only for a code without a text of its own. */
const fail = (a: Att, code: string, detail?: string) => { Object.assign(a, { status: "error", code, detail }); };
export function upload(id: string, a: Att, after: () => void, { env, show }: { env: AttachmentsEnv; show: () => void }): Promise<void> {
  return new Promise((resolve) => {
    if (a.removed || !a.file) { resolve(); return; }
    const fr = new FileReader();
    fr.onerror = () => { fail(a, "bad_data"); after(); resolve(); };
    fr.onload = () => {
      if (a.removed) { resolve(); return; }
      const r = String(fr.result || "");
      const data = r.slice(r.indexOf(",") + 1); // "data:<type>;base64,<data>"
      const xhr = env.xhr ? env.xhr() : new XMLHttpRequest(); // XHR, not fetch: upload progress. Same-origin POST: the browser sends Origin.
      a.xhr = xhr;
      a.status = "uploading";
      after();
      xhr.open("POST", `/api/sessions/${id}/uploads`);
      xhr.setRequestHeader("content-type", "application/json");
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) { a.progress = e.loaded / e.total; show(); } };
      xhr.onload = () => {
        a.xhr = null;
        let body: Record<string, any> = {};
        try { body = JSON.parse(xhr.responseText || "{}"); } catch {}
        if (xhr.status === 201 && body.name) Object.assign(a, { status: "done", name: body.name, display: body.display || a.display, size: body.size, image: !!body.image, file: null });
        else if (xhr.status === 401) { fail(a, "login"); env.showLogin(); }
        else fail(a, body.code || `http_${xhr.status}`, body.error || `HTTP ${xhr.status}`);
        after();
        resolve();
      };
      xhr.onerror = () => { a.xhr = null; fail(a, "network"); after(); resolve(); };
      xhr.onabort = () => { a.xhr = null; resolve(); }; // removed by the person: nothing to show
      xhr.send(JSON.stringify({ name: a.uploadName, data }));
    };
    fr.readAsDataURL(a.file);
  });
}

/** The open session's first state since the load: its stored references back as chips (those still there). */
export async function restore(state: { items?: unknown[] } | null, x: RestoreCtx): Promise<void> {
  const { env, sid, keptChecked, keptWaiting, listOf } = x;
  const id = sid();
  if (!id || keptChecked.has(id)) return;
  keptChecked.add(id);
  const kept = keptWaiting.get(id) || readAttached(env.storage(), id);
  if (!kept.length) { keptWaiting.delete(id); return; }
  keptWaiting.set(id, kept); // (a chip added meanwhile is stored with them)
  let files: unknown;
  try { ({ files } = await env.api(`/api/sessions/${id}/uploads?names=${kept.map((a: any) => a.name).join(",")}`)); }
  catch { keptChecked.delete(id); return; } // (the next state asks again; the stored list stays)
  if (!keptWaiting.has(id)) return; // forgotten meanwhile
  keptWaiting.delete(id);
  const list = listOf(id);
  const back = attachedBack(kept, state && state.items, files, id).filter((a: any) => !list.some((b) => b.name === a.name));
  // (Stage 12.4p) each with its stored token (the stored draft's text holds it); one without (kept before tokens) or
  // whose token a file added since took gets the next one, at the text's end
  const out: PutTokens = { renames: {}, added: [] }, n = list.length;
  for (const a of back.slice(0, Math.max(0, MAX_ATTACH - n))) {
    list.push({ key: x.nextKey(), sid: id, file: null, uploadName: a.display, display: a.display, size: a.size, status: "done", progress: 1, name: a.name, image: a.image, token: x.tokenFor(id, a.token, a.image === true, out) });
  }
  list.unshift(...list.splice(n));
  x.touched(id);
  const more = [...Object.values(out.renames), ...out.added];
  if (more.length) env.insertTokens?.(id, more);
}

/** The files of `tokens` leave session `id`'s draft (not while they go with a message): an uploaded one into `gone`, an upload called off. */
export function tokensGone(id: string, tokens: string[], store: StoreApi<ComposerState>, c: Attachments, gone: Map<string, Att[]>): void {
  const hold = store.getState().hold, list = c.list(id);
  const off = list.filter((a) => a.token && tokens.includes(a.token) && !(hold && hold.going.has(a.key)));
  if (!off.length) return;
  for (const a of off) {
    list.splice(list.indexOf(a), 1);
    if (a.status === "done") { const g = gone.get(id) || []; gone.set(id, [...g.filter((b) => b.token !== a.token), a]); }
    else { a.removed = true; a.xhr?.abort(); }
  }
  c.touched(id);
}
/** The files kept aside for `tokens` back into session `id`'s draft (a name or a token there once, at most MAX_ATTACH). */
export function tokensBack(id: string, tokens: string[], c: Attachments, gone: Map<string, Att[]>): void {
  const g = gone.get(id) || [], list = c.list(id);
  const back = g.filter((a) => tokens.includes(a.token!) && !list.some((b) => b.token === a.token || b.name === a.name) && list.length < MAX_ATTACH);
  if (!back.length) return;
  gone.set(id, g.filter((a) => !back.includes(a)));
  list.push(...back);
  c.touched(id);
}

/** Session `id`'s parked text (the open box's is the box). */
const parked = (c: Composer, env: ComposerEnv, id: string) => c.texts.get(id) ?? readDraft(env.storage(), id);
const park = (c: Composer, env: ComposerEnv, id: string, v: string) => { c.texts.set(id, v); writeDraft(env.storage(), id, v); };

/** At the open box's caret (a space where words touch; the undo kept where insertText works), else after the parked words. */
export function insertTokens(c: Composer, env: ComposerEnv, open: string | null, id: string, tokens: string[]): void {
  const label = tokens.join(" "), el = env.el();
  if (!label) return;
  if (id !== open || !el) { const old = parked(c, env, id); park(c, env, id, old ? `${old}${/\s$/.test(old) ? "" : " "}${label} ` : `${label} `); return; }
  const hold = c.store.getState().hold;
  // (its message on its way: after it — Stage 12.4w, D641: those whose file is still in the draft then)
  if (el.readOnly || (hold && hold.sid === id)) { c.put(id, { text: label, tokens }); return; }
  const s = el.selectionStart ?? el.value.length, end = el.selectionEnd ?? s;
  const text = `${s > 0 && !/\s/.test(el.value[s - 1]!) ? " " : ""}${label}${/\s/.test(el.value[end] ?? "") ? "" : " "}`;
  let done = false;
  if (el.ownerDocument.activeElement === el) { try { done = el.ownerDocument.execCommand("insertText", false, text); } catch {} }
  if (!done || !el.value.includes(label)) {
    el.setRangeText(text, s, end, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

/** `token` and a space after it out of session `id`'s text (not while the box holds still). */
export function removeToken(c: Composer, env: ComposerEnv, open: string | null, id: string, token: string): void {
  const el = env.el();
  if (id !== open || !el) {
    const v = parked(c, env, id), i = v.indexOf(token);
    if (i >= 0) park(c, env, id, v.slice(0, i) + v.slice(i + token.length + (v[i + token.length] === " " ? 1 : 0)));
    return;
  }
  const i = el.value.indexOf(token);
  if (i < 0 || el.readOnly) return;
  el.setRangeText("", i, i + token.length + (el.value[i + token.length] === " " ? 1 : 0), "preserve");
  c.autosize(); c.sync(); c.scheduleDraft();
}
