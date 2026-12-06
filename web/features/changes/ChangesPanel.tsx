// The Changes tab's inside (Stage 2.5a; React since Stage 8.3e; #aside's tab "changes" since Stage 9.9b, D465): the head
// (back, title, refresh), the bar ("All" / "π only", Open file, Revert), the meta line, the body: the list (a row per file:
// its mark, path, π, +/-), or one file's diff (lib changeHunks + diffDom as a DOM island; binary, no diff, truncated as
// notes), and the band (.pf) under it. A row without a change opens the file viewer (the open session's only); a masked
// path is never asked for. Revert asks in #confirm first; the server refuses a renamed file and a merge conflict, so
// those have no Revert. Backspace (not in a field) goes from a file's diff back to the list; Esc is #aside's (it closes).
// (D481) The places the later features draw into: a row's lead and tail, the band, a diff's lines (./slots.ts).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useDomIsland } from "../../core/dom-island.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { openViewer } from "../viewer/store.ts";
import { openChangeFile, refreshChanges, revertChange, setChangesFilter } from "./panel-actions.ts";
import { backToChangeList, changes, closeChanges, type ChangeRow, type ChangesState } from "./store.ts";
import { ChangesPlace, decorateDiff, DIFF_PARTS, FOOT, markDiffLines, ROW_LEAD, ROW_TAIL, useHasParts, type DiffInfo } from "./slots.ts";
import { page } from "../../core/page-ref.ts";
import { diffDom } from "../../lib/core-highlight.ts";
import { changeHunks, isBinaryDiff } from "../../lib/core-pane.ts";
import { CHANGE_STATUS, changeCount, changeRows } from "../../lib/core-paths.ts";

const cur = () => page.currentSession() ?? "";

/** A file's +/- counts (none: binary or not counted). */
function Nums({ f }: { f: ChangeRow }) {
  const t = useT();
  if (typeof f.added !== "number") return <span className="ch-n none">{f.noChange ? t("changes.noChange") : ""}</span>;
  return <span className="ch-n"><span className="a">{`+${f.added}`}</span><span className="d">{`−${f.removed}`}</span></span>;
}

function ListBody({ s, rows: rowRefs }: { s: ChangesState; rows: Map<string, HTMLButtonElement> }) {
  const t = useT();
  const c = s.data;
  if (!c) return null;
  const rows = changeRows(c, s.filter === "pi") as ChangeRow[];
  const notes = !c.git ? <p className="fv-note">{t("changes.notGit")}</p> : c.noCommits ? <p className="fv-note">{t("changes.noCommits")}</p> : null;
  if (!rows.length) return <>{notes}<p className="fv-note">{t(s.filter === "pi" || !c.git ? "changes.nonePi" : "changes.none")}</p></>;
  const current = cur();
  return (
    <>
      {notes}
      <ul className="ch-list">
        {rows.map((f, i) => {
          const cls = f.status ? (f.status === "??" ? "new" : f.status) : "none";
          const mark = f.status ? t(CHANGE_STATUS[f.status]) : t("changes.noChange");
          // a path that holds a known secret comes masked: it cannot be asked for; a file without a change opens in the
          // viewer, which shows the current session's files only
          const off = f.masked ? t("changes.masked") : f.noChange && s.sid !== current ? t("changes.otherSession") : null;
          return (
            <li key={`${i}:${f.path}:${f.noChange ? 1 : 0}`} className="ch-item">
              <ChangesPlace name={ROW_LEAD} props={{ row: f, sid: s.sid }} />
              <button className="ch-row" type="button" disabled={off !== null} {...(off !== null ? { title: off } : {})}
                ref={(b) => { if (b) rowRefs.set(f.path, b); else rowRefs.delete(f.path); }}
                onClick={() => { void openChangeFile(f); }}>
                <span className={`ch-st ${cls}`} title={mark} aria-label={mark}>{f.status ? (f.status === "??" ? "U" : f.status) : "·"}</span>
                <span className="ch-path">{f.from ? `${f.from} → ${f.path}` : f.path}</span>
                {f.byPi ? <span className="ch-pi" title={t("changes.byPi")} aria-label={t("changes.byPi")}>π</span> : null}
                <Nums f={f} />
              </button>
              <ChangesPlace name={ROW_TAIL} props={{ row: f, sid: s.sid }} />
            </li>
          );
        })}
      </ul>
      {c.more ? <p className="fv-note">{t("changes.more", { count: c.more })}</p> : null}
    </>
  );
}

function Diff({ hunks, info }: { hunks: { numbered?: boolean; lines: { t: string; o?: number; n?: number }[] }[]; info: DiffInfo }) {
  const t = useT();
  // lib diffDom's <div class="diff" role="table">: this element is it, its rows (the lines as text, their numbers and
  // marks) the builder's, each marked with its side and numbers; the decorators run after each draw (their cleanups
  // before the next one and when the diff goes)
  const locale = useLocale();
  const undo = useRef<(() => void) | null>(null);
  const [drawn, setDrawn] = useState<{ root: HTMLElement | null; n: number }>({ root: null, n: 0 });
  const infoRef = useRef(info);
  infoRef.current = info;
  const ref = useDomIsland<HTMLDivElement>(() => {
    undo.current?.();
    undo.current = null;
    const nodes = [...diffDom(document, hunks).childNodes];
    markDiffLines(nodes, hunks);
    return nodes;
  }, [hunks, locale], (el) => {
    undo.current = decorateDiff(el, infoRef.current);
    setDrawn((d) => ({ root: el, n: d.n + 1 }));
  });
  useEffect(() => () => { undo.current?.(); undo.current = null; }, []);
  return (
    <>
      <div ref={ref} className="diff" role="table" aria-label={t("diff.label")} />
      <ChangesPlace name={DIFF_PARTS} props={{ ...info, root: drawn.root, drawn: drawn.n }} />
    </>
  );
}

function FileBody({ s }: { s: ChangesState }) {
  const t = useT();
  const raw = s.diff?.diff;
  const hunks = useMemo(() => (typeof raw === "string" && !isBinaryDiff(raw) ? (changeHunks(raw) as { numbered?: boolean; lines: { t: string; o?: number; n?: number }[] }[]) : []), [raw]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = s.file!;
  const info = useMemo(() => ({ sid: s.sid, path: f.path, status: f.status }), [s.sid, f.path, f.status]);
  if (s.diffError) return <p className="fv-error">{s.diffError()}</p>;
  const d = s.diff;
  if (!d) return <p className="fv-note">{t("changes.loading")}</p>;
  if (isBinaryDiff(d.diff)) return <p className="fv-note">{t("changes.binary")}</p>;
  if (!hunks.some((h) => h.lines.some((l) => l.t !== "meta"))) return <>{hunks.length ? <Diff hunks={hunks} info={info} /> : null}<p className="fv-note">{t("changes.noDiff")}</p></>;
  return <><Diff hunks={hunks} info={info} />{d.truncated ? <p className="fv-note">{t("changes.truncated")}</p> : null}</>;
}

export default function ChangesPanel() {
  const t = useT();
  const s = useStore(changes, (x) => x);
  const f = s.file, c = s.data;
  const body = useRef<HTMLDivElement | null>(null);
  const rows = useRef(new Map<string, HTMLButtonElement>()).current;
  const filterRef = useRef<HTMLDivElement | null>(null);
  const foot = useHasParts(FOOT);
  // the focus after a draw that asked for it: the tab (opened), the body (a file opened, a revert), a row (back)
  useLayoutEffect(() => {
    const to = s.focus.to;
    if (to === "tab") document.getElementById("aside-tab-changes")?.focus();
    else if (to === "body") { if (body.current) { body.current.scrollTop = 0; body.current.focus(); } }
    else (rows.get(to.row) ?? body.current)?.focus();
  }, [s.focus.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // (Stage 9.9b) #changes (outside #app, no longer a modal) shows while the tab has drawn: the page's and the tests'
  // "Changes open" (it was the modal's host)
  useLayoutEffect(() => {
    const host = document.getElementById("changes");
    if (host) host.hidden = false;
  }, []);
  const key = (e: KeyboardEvent<HTMLElement>) => {
    const n = e.target as HTMLElement;
    if (e.key === "Backspace" && changes.getState().file && !/^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName) && !n.isContentEditable) { e.preventDefault(); backToChangeList(); }
  };
  let meta = "";
  if (s.msg) meta = s.msg.text();
  else if (f) meta = [t(CHANGE_STATUS[f.status] || "changes.status.M"), typeof f.added === "number" ? `+${f.added} −${f.removed}` : "", f.from ? t("changes.renamedFrom", { path: f.from }) : "", f.conflict ? t("deny.conflict") : ""].filter(Boolean).join(" · ");
  else if (s.loading && !c) meta = t("changes.loading");
  // (Stage 8.8s: lib's count reads a list without files / piOnly as 0; Stage 10.1c: none, no line — the body says it)
  else if (c && changeCount(c)) meta = t(c.git ? "changes.count" : "changes.countPi", { count: changeCount(c) });
  const pick = (filter: "all" | "pi", e: { currentTarget: HTMLButtonElement }) => { setChangesFilter(filter); e.currentTarget.focus(); };
  const filterKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const other = [...(filterRef.current?.querySelectorAll<HTMLButtonElement>(".seg-btn") ?? [])].find((b) => b.getAttribute("aria-checked") !== "true");
    if (other) other.click();
  };
  const seg = (filter: "all" | "pi", label: string, title?: string) => {
    const on = s.filter === filter;
    return <button type="button" className="seg-btn" role="radio" data-filter={filter} aria-checked={on ? "true" : "false"} tabIndex={on ? 0 : -1} {...(title ? { title } : {})} onClick={(e) => pick(filter, e)}>{label}</button>;
  };
  const current = cur();
  return (
    <section id="ch-panel" className="ch-panel" aria-labelledby="ch-title" aria-describedby="ch-meta" onKeyDown={key}>
      {/* (Stage 9.9b) one row under #aside's tabs (mockup d4): the list's filter, or a file's back, path and actions */}
      <div className="ch-head">
        <button id="ch-back" className="icon-btn" type="button" aria-label={t("changes.back")} title={t("changes.back")} hidden={!f} onClick={() => backToChangeList()}><Icon name="corner-left-up" /></button>
        <h2 id="ch-title" className="fv-title" hidden={!f} title={f ? (f.from ? `${f.from} → ${f.path}` : f.path) : ""}>{f ? f.path : t("changes.title")}</h2>
        <div ref={filterRef} id="ch-filter" className="seg ch-seg" role="radiogroup" aria-label={t("changes.filter")} hidden={!!f} onKeyDown={filterKey}>
          {seg("all", t("changes.all"))}
          {seg("pi", t("changes.piOnly"), t("changes.piOnlyTitle"))}
        </div>
        <div className="ch-actions">
          <button id="ch-open" className="btn btn-sm btn-outline" type="button" hidden={!f || f.status === "D" || s.sid !== current}
            onClick={() => { if (f && s.sid === cur()) openViewer(f.path); }}><Icon name="file" /><span>{t("changes.openFile")}</span></button>
          {/* the server refuses a renamed file and a merge conflict (not_revertible): no button that can only fail */}
          <button id="ch-revert" className="btn btn-sm danger" type="button" disabled={s.reverting} hidden={!f || !!f.noChange || !!f.masked || f.status === "R" || !!f.conflict}
            onClick={() => { void revertChange(); }}><Icon name="rotate-ccw" /><span>{t("changes.revert")}</span></button>
          <button id="ch-refresh" className="icon-btn" type="button" aria-label={t("changes.refresh")} title={t("changes.refresh")} onClick={() => refreshChanges()}><Icon name="rotate-ccw" /></button>
          {/* #aside's tab row closes it; this one stays for the page's and the tests' hands */}
          <button id="ch-close" className="icon-btn" type="button" aria-label={t("changes.close")} title={t("changes.close")} hidden onClick={() => closeChanges()}><Icon name="x" /></button>
        </div>
      </div>
      <div id="ch-meta" className={`fv-meta${s.msg && s.msg.ok ? " ch-ok" : ""}${s.msg && !s.msg.ok ? " ch-err" : ""}`} aria-live="polite">{meta}</div>
      <div id="ch-body" ref={body} className="fv-body ch-body" tabIndex={0} aria-label={t("changes.title")}>
        {f ? <FileBody s={s} /> : s.error ? <p className="fv-error">{s.error()}</p> : <ListBody s={s} rows={rows} />}
      </div>
      {foot ? <div className="pf ch-foot"><ChangesPlace name={FOOT} props={{ sid: s.sid, data: c, filter: s.filter, file: f }} /></div> : null}
    </section>
  );
}
