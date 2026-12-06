// PR create's requests and sheet state (Stage 9.9f, D477-D478; lazy: the band's and the sheet's chunks): GET
// /api/sessions/<id>/pr (the switch, the folder's branch, piayn's push of it), POST {action: "preview", title?, body?,
// draft} (a title left empty: the server's default), POST {action: "create", token, expect: hash} (exactly what was
// previewed), then, when asked and PR watch is on, POST /api/sessions/<id>/watch {pr: url}. A branch not pushed yet (or
// a folder ahead of its push) opens the push sheet first; its onPushed goes on to the PR sheet. The fields shown are
// what is sent: an edit after the preview makes the sheet's one button "Check" (a new preview) before "Create PR".
// An answer for an older opening is dropped (gen).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { openExtension } from "../extensions/shared.ts";
import { openPush } from "../push/index.ts";
import { closePush } from "../push/store.ts";
import { wantSheet } from "./index.ts";
import { PR_UNAVAILABLE, prExisting, prInfo, prMade, prPreview, prUnknownUrl, type PrPreview } from "../../lib/pr-create.ts";

export type Phase = "loading" | "off" | "checking" | "ready" | "creating" | "done" | "existing" | "unknown" | "error";
export type Err = { code?: string; message?: string; params?: Record<string, unknown> } | null;
export type PrState = SheetState & {
  sid: string; phase: Phase; preview: PrPreview | null; title: string; body: string; draft: boolean; watch: boolean; err: Err;
  existing: { number: number; url: string } | null; made: { number: number; url: string; draft: boolean; headMoved: boolean } | null;
  unknownUrl: string; watched: "" | "ok" | "failed"; watchErr: Err;
  /** (review SR2 O2) The title is the server's default (the session's title or the pushed commit's subject): said under it until edited. */
  titleDefault: boolean;
};
const fresh = () => ({ sid: "", phase: "loading" as Phase, preview: null, title: "", body: "", draft: false, watch: true, err: null, existing: null, made: null, unknownUrl: "", watched: "" as const, watchErr: null, titleDefault: false });
export const prc = createStore<PrState>(() => ({ ...sheetClosed(), ...fresh() }));
let gen = 0;

const prPath = (sid: string) => `/api/sessions/${encodeURIComponent(sid)}/pr`;
const errOf = (e: unknown): Err => { const x = e as ApiError; return { code: x.code, message: x.message, params: x.params }; };
const quiet = (e: unknown) => loggedOut(e) || (e as ApiError).message === "unauthorized";

/** Whether the fields differ from what was previewed (the token covers the preview's, not these). */
export function prDirty(s: PrState = prc.getState()): boolean {
  const p = s.preview;
  return !p || s.title !== p.title || s.body !== p.body || s.draft !== p.draft;
}
export const prBusy = (s: PrState = prc.getState()) => s.phase === "checking" || s.phase === "creating" || s.phase === "loading";

/** The band's "Create PR" for session `sid`: push first when piayn has not pushed the branch (or the folder is ahead). */
export async function startPr(sid: string): Promise<void> {
  if (!sid || prc.getState().open) return;
  const g = ++gen;
  let r: unknown;
  try { r = await api(prPath(sid)); } catch (e) {
    if (quiet(e) || g !== gen) return;
    openPr(sid, { phase: "error", err: errOf(e) });
    return;
  }
  if (g !== gen) return;
  const info = prInfo(r);
  if (!info) { openPr(sid, { phase: "error", err: { code: "pr_gh_failed" } }); return; }
  if (!info.enabled) { openPr(sid, { phase: "off" }); return; }
  if (info.unavailable) { openPr(sid, { phase: "error", err: { code: PR_UNAVAILABLE[info.unavailable] } }); return; }
  if ((!info.pushed || info.ahead) && sid === page.currentSession()) { pushFirst(sid); return; }
  openPr(sid);
}
/** The push sheet, going on to the PR sheet once its push has landed. */
export function pushFirst(sid: string): void {
  openPush("", { onPushed: () => { closePush(false); setTimeout(() => { if (sid === page.currentSession()) openPr(sid); }, 0); } });
}
/** Opens the PR sheet for `sid` (its lazy chunk wanted) and previews, unless `more` says how it opens. */
export function openPr(sid: string, more: Partial<PrState> = {}): void {
  wantSheet();
  if (!openSheet(prc, { ...fresh(), sid, phase: "checking", ...more })) return;
  if (!more.phase) void prPreviewNow();
}
export function closePr(refocus: boolean): void {
  gen++;
  closeSheet(prc, refocus);
}
/** A field typed or a box checked. */
export const setPr = (o: Partial<Pick<PrState, "title" | "body" | "draft" | "watch">>) => prc.setState(o.title !== undefined ? { ...o, titleDefault: false } : o);

/** Previews with the fields as they are (an empty title: the server's default). */
export async function prPreviewNow(): Promise<void> {
  const s = prc.getState();
  if (!s.open || s.phase === "creating") return;
  const g = ++gen;
  prc.setState({ phase: "checking", err: null });
  const body: Record<string, unknown> = { action: "preview", draft: s.draft, ...(s.title ? { title: s.title } : {}), ...(s.body ? { body: s.body } : {}) };
  let r: any;
  try { r = await api(prPath(s.sid), { method: "POST", body: JSON.stringify(body) }); } catch (e) {
    if (quiet(e) || g !== gen) return;
    prc.setState({ phase: "ready", preview: null, err: errOf(e) });
    return;
  }
  if (g !== gen) return;
  const ex = prExisting(r);
  if (ex) { prc.setState({ phase: "existing", existing: ex, preview: null }); return; }
  const p = prPreview(r);
  if (!p) { prc.setState({ phase: "ready", preview: null, err: { code: "pr_gh_failed" } }); return; }
  const cur = prc.getState();
  prc.setState({ phase: "ready", preview: p, title: p.title, body: p.body, draft: p.draft, watch: p.watchable && (cur.preview ? cur.watch : true), titleDefault: !s.title || cur.titleDefault });
}

/** The sheet's one button: a preview of the edited fields, or the create of exactly the preview shown. */
export async function prGo(): Promise<void> {
  const s = prc.getState();
  if (!s.open || prBusy(s)) return;
  if (s.phase !== "ready") return;
  if (prDirty(s)) { await prPreviewNow(); return; }
  const p = s.preview!;
  const g = ++gen;
  prc.setState({ phase: "creating", err: null });
  let r: any;
  try { r = await api(prPath(s.sid), { method: "POST", body: JSON.stringify({ action: "create", token: p.token, expect: p.hash }) }); } catch (e) {
    if (quiet(e) || g !== gen) return;
    const err = errOf(e);
    if (err?.code === "pr_unknown") { prc.setState({ phase: "unknown", preview: null, err, unknownUrl: prUnknownUrl(err.params) }); return; }
    prc.setState({ phase: "ready", preview: null, err }); // (the token spent or refused: "Check" previews again)
    return;
  }
  if (g !== gen) return;
  const ex = prExisting(r);
  if (ex) { prc.setState({ phase: "existing", existing: ex, preview: null }); return; }
  const made = prMade(r);
  if (!made) { prc.setState({ phase: "unknown", preview: null, err: { code: "pr_unknown" }, unknownUrl: "" }); return; }
  prc.setState({ phase: "done", made, preview: null });
  if (s.watch && p.watchable) await prWatch(s.sid, made.url);
}
/** PR watch on a PR (the made one, or the one already open): POST /watch {pr: url}. */
export async function prWatch(sid: string, url: string): Promise<void> {
  try {
    await api(`/api/sessions/${encodeURIComponent(sid)}/watch`, { method: "POST", body: JSON.stringify({ pr: url }) });
    if (prc.getState().sid === sid) prc.setState({ watched: "ok", watchErr: null });
  } catch (e) {
    if (quiet(e)) return;
    if (prc.getState().sid === sid) prc.setState({ watched: "failed", watchErr: errOf(e) });
  }
}
/** Settings > Extensions at the switch (the sheet closed). */
export function prExtensions(): void { closePr(false); openExtension("pr-create"); }
