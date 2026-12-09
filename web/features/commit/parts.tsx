// The commit's parts in the Changes tab (Stage 9.9e, D474, D481; the lazy chunk with ./store.ts): a row's check box
// (place "changes.rowLead": a git change only; a masked path, a conflict and a folder show a box that cannot be
// checked, with why) and the band (place "changes.foot"): its line — "{branch} into {base}: n files picked", or
// after a commit "Commit abc1234 made" with Undo — and "Commit…", the band's one filled button while files are
// picked (useFootLook "commit", want 20; design 06c §6.4a; outlined while a sheet shows over it, Stage 10.8e).
import { useEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { useFootLook, type FootProps, type RowProps } from "../changes/slots.ts";
import { commitKey, commitPickable, commitPicked, commitPickedText } from "../../lib/commit.ts";
import { commit, keepUnpicked, loadCommitInfo, openCommitSheet, setPicked, undoLastCommit, unpickedOf } from "./store.ts";

/** A row's check box "Put in the commit" (none for a row that is no git change). */
export function CommitPick({ row, sid }: RowProps) {
  const t = useT();
  const unpicked = useStore(commit, (s) => unpickedOf(s, sid));
  const why = commitPickable(row);
  if (why === "none") return null;
  const on = !why && !unpicked.has(commitKey(row));
  const title = why ? t(`commit.pickOff.${why}`) : t("commit.pick");
  return (
    <label className="ui-check cmt-pick" title={title}>
      <input className="ui-check-input" type="checkbox" checked={on} disabled={!!why} aria-label={`${t("commit.pick")}: ${row.path}`}
        onChange={(e) => setPicked(sid, row, e.currentTarget.checked)} />
      <span className="ui-check-box" aria-hidden="true"><Icon name="check" cls="ui-check-mark" /></span>
    </label>
  );
}

/** The band's line and buttons. */
export function CommitBar({ sid, data }: FootProps) {
  const t = useT();
  const s = useStore(commit, (x) => x);
  const unpicked = unpickedOf(s, sid);
  // the folder's branch and base when the tab opens on a git folder (and after a commit or an undo: ./store.ts)
  const git = !!data?.git;
  useEffect(() => { if (git) void loadCommitInfo(sid); }, [sid, git]);
  useEffect(() => { keepUnpicked(sid, data?.files); }, [sid, data]);
  // the tab opened again: the last commit's or undo's line is old news (Undo stays while that commit is the last)
  useEffect(() => { if (commit.getState().line) commit.setState({ line: null }); }, [sid]);
  const picked = data?.git ? commitPicked(data.files, unpicked) : [];
  const info = s.info[sid], off = info?.unavailable;
  const look = useFootLook("commit", picked.length > 0 && !off ? 20 : 0);
  if (!data?.git) return null;
  const line = s.line && s.line.sid === sid ? s.line : null;
  const text = line ? line.text() : off ? t("commit.unavailable", { reason: t(`commit.reason.${off}`) }) : commitPickedText(picked.length, info?.branch, info?.base);
  const undo = !!s.last && s.last.sid === sid; // (the session's last commit made here, until it is undone)
  return (
    <>
      <span id="cmt-text" className={`pf-text cmt-text${line && !line.ok ? " cmt-err" : ""}`} aria-live="polite" title={text}>{text}</span>
      {undo ? <button id="cmt-undo" className="btn" type="button" disabled={s.undoing} onClick={() => { void undoLastCommit(sid); }}>{t("commit.undo")}</button> : null}
      <button id="cmt-open" className={look} type="button" disabled={!picked.length || !!off}
        onClick={(e) => { e.currentTarget.focus(); openCommitSheet(sid, picked); }}>{t("commit.button")}</button>
    </>
  );
}
