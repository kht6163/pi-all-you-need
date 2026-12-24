// The trash sheet's inside (Stage 9.5g3, D449; this file is its lazy chunk): the deleted sessions (GET /api/trash: the
// newest delete first, at most 500), each with its project, when it was deleted and the days left (or "being deleted
// for good", or "deleted before the trash"; a worktree not removed, and why), the sessions deleted with it under it; Restore (POST /api/trash/<id>/restore,
// those deleted with it come back too), Delete for good (POST /api/trash/<id>/purge) and Empty the trash (POST
// /api/trash/purge), each asked in the sheet first (confirmDanger would close it). What a restore does not bring back
// is said once at the top. The list is read again on SSE `trash` and a stream's `open` (watchTrash). Server strings go
// in as text only.
import { useEffect, useLayoutEffect } from "react";
import { api } from "../../core/api.ts";
import { t as tr, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { page } from "../../core/page-ref.ts";
import { Icon } from "../../ui/controls.tsx";
import { requestErrorText } from "../../lib/core-errors.ts";
import { projectLabel, relTime, sessionTitle } from "../../lib/core-sessions.ts";
import { daysLeft, inTrash, leftText, trashGroups, trashItems, type TrashItem } from "./items.ts";
import { closeTrash, focus, trash, trashAsk, watchTrash, type Line, type TrashSheetState } from "./store.ts";

type ApiError = Error & { code?: string; params?: Record<string, unknown> };
const loggedOut = (err: unknown) => err instanceof Error && err.message === "unauthorized" && !(err as ApiError).code;
const OWN = new Set(["not_in_trash", "restore_too_late", "restore_parent_deleted", "restore_project_gone"]);
/** A request's error in words: the trash's own codes, else the app's. */
export const trashErrText = (err: ApiError | null | undefined): string =>
  err?.code && OWN.has(err.code) ? tr(`trash.err.${err.code}`) : requestErrorText(err?.code, err?.message, err?.params);
const set = (p: Partial<TrashSheetState>) => trash.setState(p);
const panelSel = "#tr-sheet .tr-pnl";

/** The list for the opening `run` (an answer for a closed or newer opening is dropped). */
export async function trLoad(run: number): Promise<void> {
  const mine = () => { const s = trash.getState(); return s.open && s.run === run; };
  try {
    const r = await api("/api/trash");
    if (mine()) set({ items: r, err: null });
  } catch (err) {
    if (!mine() || loggedOut(err)) return;
    set({ items: null, err: err as ApiError });
  }
}
/** A request from the sheet: busy while it goes, its outcome's line after, then the list again. */
async function act(run: number, path: string, done: (r: any) => Line): Promise<void> {
  const s = trash.getState();
  if (!s.open || s.busy) return;
  const mine = () => { const x = trash.getState(); return x.open && x.run === run; };
  set({ busy: true, note: null });
  let note: Line;
  try {
    note = done(await api(path, { method: "POST", body: "{}" }));
  } catch (err) {
    if (loggedOut(err)) { if (mine()) set({ busy: false }); return; }
    note = { cls: "tr-error", key: "trash.failed", params: { error: trashErrText(err as ApiError) } };
  }
  page.refreshSessions()?.catch(() => {});
  if (!mine()) return;
  focus.next = "#tr-body .tr-done, #tr-body .tr-error";
  set({ busy: false, ask: null, note });
  await trLoad(run);
}
const restore = (run: number, it: TrashItem) => act(run, `/api/trash/${encodeURIComponent(it.id)}/restore`, (r) => {
  const n = Array.isArray(r?.restored) ? r.restored.length : 1;
  return n > 1 ? { cls: "tr-done", key: "trash.restoredMore", params: { title: sessionTitle(it.title), count: n - 1 } } : { cls: "tr-done", key: "trash.restored", params: { title: sessionTitle(it.title) } };
});
const purge = (run: number, ask: string) => act(run, ask === "all" ? "/api/trash/purge" : `/api/trash/${encodeURIComponent(ask)}/purge`, (r) => ({ cls: "tr-done", key: "trash.purged", params: { count: Array.isArray(r?.purged) ? r.purged.length : 0 }, left: r?.left }));

const Note = ({ cls, text }: { cls?: string; text: string }) => <p className={`tr-note${cls ? ` ${cls}` : ""}`} tabIndex={cls === "tr-done" || cls === "tr-error" ? -1 : undefined}>{text}</p>;

/** Where it was, when it was deleted and what becomes of it. */
function meta(it: TrashItem, t: typeof tr): string[] {
  const p = it.projectId ? page.projectById(it.projectId) : null;
  const left = daysLeft(it);
  return [
    p ? projectLabel(p) : "",
    t("trash.deletedAt", { when: relTime(it.at) }),
    it.old ? t("trash.old") : left === null ? t("trash.purging") : left > 0 ? t("trash.left", { count: left }) : t("trash.leftHours"),
    it.archived ? t("trash.archived") : "",
    leftText(it.worktree?.left, t),
  ].filter(Boolean);
}

/** The question about one session (or all), asked in the sheet. */
function Ask({ text, more, s }: { text: string; more?: string; s: TrashSheetState }) {
  const t = useT();
  return (
    <div className="tr-ask" role="group" aria-label={t("trash.purge")}>
      <Note cls="cf-warn" text={text} />
      {more ? <Note cls="cf-warn" text={more} /> : null}
      <div className="tr-ask-acts">
        <button id="tr-no" className="btn btn-outline" type="button" disabled={s.busy} onClick={() => trashAsk(null)}>{t("trash.cancel")}</button>
        <button className="btn btn-outline danger" type="button" data-tr="yes" disabled={s.busy} onClick={() => void purge(s.run, s.ask!)}>{t("trash.yes")}</button>
      </div>
    </div>
  );
}

function Row({ it, kids, s }: { it: TrashItem; kids: TrashItem[]; s: TrashSheetState }) {
  const t = useT();
  const asking = s.ask === it.id;
  return (
    <li className={`tr-row${it.state === "trash" ? "" : " tr-gone"}`} data-id={it.id}>
      <div className="tr-line">
        <div className="tr-what">
          <span className="tr-name">{sessionTitle(it.title)}</span>
          <span className="tr-meta">{meta(it, t).join(" · ")}</span>
        </div>
        <div className="tr-acts">
          {it.restorable ? <button className="btn btn-outline" type="button" data-tr="restore" disabled={s.busy || s.ask !== null} onClick={() => void restore(s.run, it)}><Icon name="archive-restore" /><span>{t("trash.restore")}</span></button> : null}
          {it.state === "trash" ? <button className="btn btn-outline tr-purge" type="button" data-tr-ask={it.id} disabled={s.busy || s.ask !== null} onClick={() => trashAsk(it.id)}>{t("trash.purge")}</button> : null}
        </div>
      </div>
      {kids.length ? (
        <div className="tr-kids">
          <span className="tr-kids-head">{t("trash.children", { count: kids.length })}</span>
          <ul className="tr-kid-list">{kids.map((k) => <li key={k.id} className="tr-kid" data-id={k.id}>{[sessionTitle(k.title), leftText(k.worktree?.left, t)].filter(Boolean).join(" · ")}</li>)}</ul>
        </div>
      ) : null}
      {asking ? <Ask s={s} text={t("trash.askOne", { title: sessionTitle(it.title) })} more={kids.length ? t("trash.askChildren", { count: kids.length }) : undefined} /> : null}
    </li>
  );
}

function Body() {
  const t = useT();
  const s = useStore(trash, (x) => x);
  // the focus a step asked for, once it is drawn (none there: the panel)
  useLayoutEffect(() => {
    if (focus.next === null) return;
    const sel = focus.next;
    focus.next = null;
    ((document.querySelector(sel) ?? document.querySelector(panelSel)) as HTMLElement | null)?.focus();
  });
  const out = [];
  if (s.note) out.push(<Note key="note" cls={s.note.cls} text={[t(s.note.key, s.note.params), leftText(s.note.left, t)].filter(Boolean).join(" ")} />);
  if (s.items === undefined) out.push(<Note key="loading" text={t("trash.loading")} />);
  else if (s.items === null) out.push(<Note key="failed" cls="tr-error" text={t("trash.loadFailed", { error: trashErrText(s.err) })} />);
  else {
    const items = trashItems(s.items), n = inTrash(items);
    if (!items.length) out.push(<Note key="none" text={t("trash.none")} />);
    else {
      out.push(<ul key="list" className="tr-list" aria-label={t("trash.title")}>{trashGroups(items).map((g) => <Row key={g.item.id} it={g.item} kids={g.children} s={s} />)}</ul>);
      if (n) {
        out.push(
          <div key="foot" className="tr-foot">
            {s.ask === "all" ? <Ask s={s} text={t("trash.askAll", { count: n })} />
              : <button className="btn btn-outline danger" type="button" data-tr-ask="all" disabled={s.busy || s.ask !== null} onClick={() => trashAsk("all")}><Icon name="trash" /><span>{t("trash.purgeAll", { count: n })}</span></button>}
          </div>,
        );
      }
    }
  }
  return <div id="tr-body" className="tr-body" aria-busy={s.busy}>{out}</div>;
}

/** The sheet's inside: its head, lead and body; the list asked for when it shows, and again when the trash changes. */
export default function TrashBody() {
  const t = useT();
  const run = useStore(trash, (x) => x.run);
  const days = useStore(trash, (x) => (x.items && typeof (x.items as any).days === "number" ? (x.items as any).days : 7));
  useEffect(() => {
    (document.querySelector(panelSel) as HTMLElement | null)?.focus();
    void trLoad(run);
    return watchTrash(() => { if (!trash.getState().busy) void trLoad(run); });
  }, [run]);
  return (
    <>
      <div className="tr-head">
        <h2 id="tr-title" className="cf-title tr-title"><Icon name="trash" /><span className="tr-title-text">{t("trash.title")}</span></h2>
        <button id="tr-close" className="icon-btn tr-close" type="button" aria-label={t("trash.close")} title={t("trash.close")} onClick={() => closeTrash(true)}><Icon name="x" /></button>
      </div>
      <p id="tr-lead" className="tr-lead">{t("trash.lead", { days })}</p>
      <p className="tr-lead tr-lost">{t("trash.lost")}</p>
      <Body />
    </>
  );
}
