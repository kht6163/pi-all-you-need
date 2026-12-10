// The branch picker's inside (Stage 3.1e, 3.2c, 3.2i; adapted from pi-pocket (MIT) web/sheets/branch.js; React since
// Stage 8.3g; a lazy chunk): a filter (a combobox over the list; focused when it opens), the warning lines (whose folder
// switches and how many other sessions work there, uncommitted changes, a working session), the session folder's local
// branches (the current one first with its upstream line, ones checked out in another worktree shown but not pickable,
// with where), (Stage 11.1n, D565) the remote group (remote-tracking branches with no local one: picking one makes it,
// tracking) and the head's Fetch (the server fetches the folder's remotes, then the list again), a row that makes a new
// branch from HEAD when the typed name is none, and a refusal's line. The pointer
// makes a row active as it moves over it; a click picks it (the focus stays in the field). Every name is text.
import { Fragment, useEffect, useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { fetchBranches, pickBranch, setActive, typed } from "./actions.ts";
import { bp, closeBranchPicker, type Row } from "./store.ts";
import { iconHref } from "../../core/icons.ts";
import { branchTrack } from "../../lib/branch.ts";
import { relTime } from "../../lib/core-sessions.ts";

const I = ({ n }: { n: string }) => <svg className="i" aria-hidden="true"><use href={iconHref(n)} /></svg>;

function Opt({ r, i, active, list }: { r: Row; i: number; active: boolean; list: any }) {
  const t = useT();
  if (r.kind === "create") {
    const from = list && list.head ? (list.head.branch || list.head.detached || "") : "";
    return (
      <li className="ln-opt bp-opt bp-create" id={`bp-opt-${i}`} data-i={String(i)} role="option" aria-selected={active}>
        <I n="plus" /><span className="ln-text"><span className="ln-label">{t("branch.create", { name: r.name, from })}</span></span>
      </li>
    );
  }
  const b = r.branch;
  const detail = r.block ? t(r.block.key, r.block.params) : [b.subject || "", b.at ? relTime(b.at) : ""].filter(Boolean).join(" · ");
  if (r.kind === "remote") {
    // (Stage 11.1n, D565) a remote branch with no local one: picking it makes the local branch, tracking it
    return (
      <li className={`ln-opt bp-opt bp-remote${r.block ? " bp-blocked" : ""}`} id={`bp-opt-${i}`} data-i={String(i)} role="option" aria-selected={active} aria-disabled={r.block ? "true" : undefined}>
        <I n="globe" />
        <span className="ln-text">
          <span className="ln-label bp-name" title={b.name}>{b.name}</span>
          {detail ? <span className="ln-detail">{detail}</span> : null}
        </span>
      </li>
    );
  }
  const track = b.current ? branchTrack(list) : null; // its upstream, as of the last fetch (Stage 3.2c)
  return (
    <li className={`ln-opt bp-opt${b.current ? " bp-current" : ""}${r.block ? " bp-blocked" : ""}`} id={`bp-opt-${i}`} data-i={String(i)} role="option" aria-selected={active} aria-disabled={r.block ? "true" : undefined}>
      <I n={b.current ? "check" : "git-branch"} />
      <span className="ln-text">
        {/* (a long name wraps on a phone; the whole name on hover too) */}
        <span className="ln-label bp-name" title={b.name}>{b.name}</span>
        {detail ? <span className="ln-detail">{detail}</span> : null}
        {track ? <span className="ln-detail bp-track" title={t("branch.trackHint")}>{t(track.key, track.params)}</span> : null}
      </span>
      {b.current ? <span className="ln-kind">{t("branch.current")}</span> : null}
    </li>
  );
}

export default function Body() {
  const t = useT();
  const s = useStore(bp, (x) => x);
  const L = s.list;
  useEffect(() => { document.getElementById("bp-q")?.focus(); }, []);
  // the active row in view
  useLayoutEffect(() => { if (s.i >= 0) document.getElementById(`bp-opt-${s.i}`)?.scrollIntoView?.({ block: "nearest" }); }, [s.i]);
  const lines: [string, string][] = [];
  if (L && L.folder === "root") lines.push(["bp-shared", L.shared ? t("branch.shared", { count: L.shared }) : t("branch.sharedNone")]);
  if (L && L.folder === "worktree") lines.push(L.shared ? ["bp-shared", t("branch.sharedWorktree", { count: L.shared })] : ["bp-own", t("branch.ownWorktree")]); // (shared: its owner and subagents, Stage 3.2i)
  if (L && L.changed > 0) lines.push(["bp-dirty", t("branch.dirty", { count: L.changed })]);
  if (s.busy) lines.push(["bp-busy", t("branch.busy")]);
  const rowAt = (e: { target: EventTarget }) => (e.target as Element).closest?.(".bp-opt") as HTMLElement | null;
  return (
    <>
      <div className="bp-head">
        <h2 className="cf-title bp-title" id="bp-title"><I n="git-branch" /><span className="bp-title-text">{t("branch.title")}</span></h2>
        {/* (Stage 11.1n, D565) the server's git fetch of the folder's remotes, then the list again */}
        <button className="btn btn-sm btn-outline bp-fetch" id="bp-fetch" type="button" disabled={s.fetching} aria-busy={s.fetching ? "true" : undefined} title={t("branch.fetchHint")}
          onClick={() => void fetchBranches()}>
          <svg className={s.fetching ? "i spin" : "i"} aria-hidden="true"><use href={iconHref(s.fetching ? "loader" : "download")} /></svg><span>{t(s.fetching ? "branch.fetching" : "branch.fetch")}</span>
        </button>
        <button className="icon-btn bp-close" id="bp-close" type="button" aria-label={t("branch.close")} title={t("branch.close")} onClick={() => closeBranchPicker(true)}><I n="x" /></button>
      </div>
      <div className="ln-search">
        <I n="search" />
        <input className="ln-q" id="bp-q" type="search" autoComplete="off" spellCheck={false} maxLength={200} enterKeyHint="go" role="combobox" aria-expanded="true" aria-controls="bp-list"
          aria-autocomplete="list" aria-activedescendant={s.i >= 0 ? `bp-opt-${s.i}` : undefined} placeholder={t("branch.placeholder")} aria-label={t("branch.placeholder")}
          value={s.q} onChange={(e) => { typed(e.currentTarget.value); const l = document.getElementById("bp-list"); if (l) l.scrollTop = 0; }} />
      </div>
      <div className="bp-warn" id="bp-warn" role="status" hidden={!lines.length}>{lines.map(([cls, text], k) => <p key={k} className={cls}>{text}</p>)}</div>
      <ul className="ln-list bp-list" id="bp-list" role="listbox" aria-label={t("branch.list")} aria-busy={String(!!s.working) as "true" | "false"}
        onMouseMove={(e) => { const li = rowAt(e); if (li && Number(li.dataset.i) !== bp.getState().i && !li.classList.contains("bp-blocked")) setActive(Number(li.dataset.i)); }}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => { const li = rowAt(e); if (li) void pickBranch(Number(li.dataset.i)); }}>
        {s.rows.map((r, i) => (
          <Fragment key={r.kind === "create" ? `+${r.name}` : r.kind === "remote" ? `r:${r.branch.name}` : r.branch.name}>
            {r.kind === "remote" && (i === 0 || s.rows[i - 1]!.kind !== "remote") ? <li className="bp-group" role="presentation">{t("branch.remote")}</li> : null}
            <Opt r={r} i={i} active={i === s.i} list={L} />
          </Fragment>
        ))}
        {!L ? <li className="ln-empty" role="presentation">{s.error ? "" : t("branch.loading")}</li> : !s.rows.length ? <li className="ln-empty" role="presentation">{t("branch.empty")}</li> : null}
        {L && L.more + (L.remoteMore || 0) > 0 ? <li className="ln-empty bp-more" role="presentation">{t("branch.more", { count: L.more + (L.remoteMore || 0) })}</li> : null}
      </ul>
      <p className="bp-msg" id="bp-msg" role="alert" hidden={!s.error}>{s.error || ""}</p>
    </>
  );
}
