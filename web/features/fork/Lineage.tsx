// The line above the transcript of a fork (Stage 8.6i; was app.d/fork.js syncForked / lookupLineage, Stage 2.3e):
// "Forked from “<title>”", a link to the source (#<id>), or "Forked from a deleted session". Drawn into #forked (kept in
// index.html, at the top of #log), whose `hidden` it sets. The lineage comes from the fork's row (or the fork's POST
// answer, /state: the forks store), the title from the source's row; a fork whose source is in no list asks /state
// (deleted since, or older than the lists): one request at a time per fork, a failed one asked again on the next draw.
import { useEffect, useLayoutEffect, type ReactNode } from "react";
import { legacy, pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { pageStores } from "../../core/stores.ts";
import { forks, setFork, type ForkOf } from "./store.ts";
import { iconHref } from "../../core/icons.ts";

type Row = { id: string; title?: unknown; forkedFrom?: ForkOf };
const known = () => ((legacy().knownSessions as (() => Row[]) | undefined)?.() ?? []);
const lib = () => pageLib() as { sessionTitle: (raw: unknown) => string };

const asked = new Set<string>();
/** /state for fork `id`: its lineage, final for a source in no list (`asked`). */
function lookup(id: string): void {
  if (asked.has(id)) return;
  asked.add(id);
  const api = legacy().api;
  if (!api) return;
  api(`/api/sessions/${id}/state`).then((r) => {
    asked.delete(id);
    const f = r ? (r as { forkedFrom?: ForkOf }).forkedFrom : undefined;
    if (f && f.sessionId) setFork(id, { ...f, asked: true });
  }, () => { asked.delete(id); });
}

/** The line's text and target for the open session, or null (not a fork). Asks /state when it cannot tell. */
function lineage(id: string | null, of: Record<string, ForkOf>): { gone: boolean; title: string; src: string } | null {
  if (!id) return null;
  const rows = known();
  const row = rows.find((x) => x.id === id);
  const f = (row && row.forkedFrom) || of[id];
  if (!f || !f.sessionId) return null;
  const cached = of[id] && of[id]!.sessionId === f.sessionId ? of[id]! : null;
  const src = rows.find((x) => x.id === f.sessionId);
  if (!src && !(cached && (cached.asked || cached.gone))) queueMicrotask(() => lookup(id));
  const gone = !src && !!(cached && cached.gone);
  const title = src ? lib().sessionTitle(src.title) : cached && typeof cached.title === "string" ? lib().sessionTitle(cached.title) : `#${f.sessionId}`;
  return { gone, title, src: f.sessionId };
}

export function Lineage({ host }: { host: HTMLElement }): ReactNode {
  const t = useT();
  const sid = useStore(pageStores().session, (s) => s.sid);
  const state = useStore(pageStores().session, (s) => s.state) as { forkedFrom?: ForkOf } | null;
  useStore(pageStores().list, (s) => s); // (the lists: a source's title, a source deleted meanwhile)
  const of = useStore(forks, (s) => s.of);
  // a /state answer given while the source was listed says nothing of a later delete (the source leaving the lists)
  useEffect(() => {
    const f = state && state.forkedFrom;
    if (!sid || !f) return;
    const isAsked = !known().some((x) => x.id === f.sessionId);
    const was = forks.getState().of[sid];
    if (!was || was.sessionId !== f.sessionId || was.entryId !== f.entryId || was.title !== f.title || !!was.gone !== !!f.gone || !!was.asked !== isAsked) setFork(sid, { ...f, asked: isAsked });
  }, [sid, state]);
  const l = lineage(sid, of);
  useLayoutEffect(() => { host.hidden = !l; });
  if (!l) return null;
  return (
    <div className="forked-line">
      <svg className="i" aria-hidden="true"><use href={iconHref("git-fork")} /></svg>
      {l.gone ? <span>{t("fork.fromGone")}</span> : <a className="forked-link" href={`#${l.src}`}>{t("fork.from", { title: l.title })}</a>}
    </div>
  );
}
