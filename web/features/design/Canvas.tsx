// Design mode's canvas (Stage 4.0b, D189; the spec: the Notion design doc of D189 §3–§4, §9; React since Stage 8.3l,
// D420 — this file is its lazy chunk): a session's designs (HTML designs Pi saves, Archify diagrams; GET
// /api/sessions/:id/design) beside the chat. From 900 px the main column becomes chat | grip | canvas (.main.dsn-open, a
// CSS grid; the split is a whole percent in <main>'s data-dsn-split, one CSS rule per step); below 900 px the canvas
// covers the chat (← and Chat go back). The top row: the design picker (newest change first; "Design system" first
// when the folder has one), the size seg (phone 390×844, tablet 820×1180, desktop 1280×800, or fit: the board), the
// mode seg (View / Comment / Text), the page's check mark, the scale, Compare, the board's light / dark ground, the
// panel, Close; the side panel (a bottom sheet under 900 px): Changes (comparing), Comments, Versions (a phone), Details.
// The page is an <iframe> of GET …/design/<did>/v/<n>/page with sandbox "allow-scripts" (an Archify diagram: "allow-
// scripts allow-downloads"), never allow-same-origin: an opaque origin with no network (the server's CSP has the same
// sandbox), no referrer. Sizes are attributes and data-* (one CSS rule per scale step): no inline style.
// D420: the frame is its own memo component whose key is its page (`${sid}/${did}/${n}`, a reload's generation after
// it; compare: each cell's version under `cmp/…`), and the board's children before it (the label, the note) have fixed
// keys, so drawing again never moves or remakes the frame (a moved <iframe> loads again); only its size attributes
// change. The System view (web/features/design-system's View) takes the board's place.
import { lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon, UiSeg } from "../../ui/controls.tsx";
import { dssClear, dssOptions, systemView } from "../design-system/store.ts";
import { Listbox, type Option } from "../../ui/listbox.tsx";
import { click, current, focusNext, frameLoad, gripDown, gripKey, modesOf, pick, rowsOf, sandboxOf, sentBefore, setMode, sizeKey, syncPins } from "./actions.ts";
import { cv, dz, isMobile, look, memOf, read, render, write, type Canvas as Cv } from "./store.ts";
import { formatBytes } from "../../lib/core-errors.ts";
import { designCheck, designFit, designNewest, designOptions, designOrigin, designPageUrl, designSizeChoice, designSizeKeys, designTargetLabel, designTime, designVersionLine } from "../../lib/design.ts";
import { DESIGN_SYSTEM_ROW } from "../../lib/design-system.ts";

// (Stage 10.0z) the System view's chunk and stylesheet: started as the canvas loads, drawn in a Suspense
const SystemView = lazy(systemView);
void systemView();

/** A button of the canvas: its icon, text, data-act and label (data-cid / data-n for a row's). */
function Btn({ cls, icon, text, act, label, cid, n, disabled, pressed, expanded }: { cls: string; icon?: string; text?: string; act: string; label?: string; cid?: string; n?: number; disabled?: boolean; pressed?: boolean; expanded?: boolean }) {
  return (
    <button type="button" className={cls} data-act={act} data-cid={cid} data-n={n === undefined ? undefined : String(n)} aria-label={label} title={label} disabled={disabled}
      aria-pressed={pressed === undefined ? undefined : String(pressed) as "true" | "false"} aria-expanded={expanded === undefined ? undefined : String(expanded) as "true" | "false"}>
      {icon ? <Icon name={icon} /> : null}
      {text ? <span>{text}</span> : null}
    </button>
  );
}

/** Under 900 px (the size seg's choices, the panel as a sheet, the version row in a tab). */
function useMobile(): boolean {
  const [m, set] = useState(isMobile);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const q = matchMedia("(max-width: 899px)");
    const on = () => set(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return m;
}
/** An element's client size, measured after each draw and when it resizes. */
function useSize<E extends HTMLElement>(): [React.RefObject<E | null>, { w: number; h: number }] {
  const ref = useRef<E | null>(null);
  const [s, set] = useState({ w: 0, h: 0 });
  const measure = () => { const el = ref.current; if (!el) return; const w = el.clientWidth, h = el.clientHeight; set((p) => (p.w === w && p.h === h ? p : { w, h })); };
  useLayoutEffect(measure);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, s];
}

type FrameProps = { fkey: string; src: string; sandbox: string; title: string; w: number; h: number; scale: number; bridge: boolean };
/** (D420) The page's frame: made once per key; new props change its title and size attributes only. */
const Frame = memo(function Frame({ fkey, src, sandbox, title, w, h, scale, bridge }: FrameProps) {
  // (sandbox before src: the frame never loads without it; the page's own URL only)
  return <iframe className="dsn-frame" sandbox={sandbox} referrerPolicy="no-referrer" loading="lazy" src={src} title={title} width={String(w)} height={String(h)} data-scale={String(scale)}
    onLoad={bridge ? (e) => frameLoad(e.currentTarget, fkey) : undefined} />;
});

/**
 * (Stage 9.3m) What the last draw was for: the board and the size it fitted the frame to, the draw count (dz's tick) it
 * drew, and whether it still waited for an answer (the list; the shown design's comments).
 */
let drawnFor: { board: HTMLElement | null; w: number; h: number; tick: number; waits: boolean } | null = null;
/**
 * (Stage 9.3m) Is the canvas drawn (window.__piayn.dsn.drawn: a getter the canvas puts on what it draws, from this
 * chunk, so the first chunk carries nothing for it)? The list and the shown design's comments answered and
 * drawn, no draw asked for since (render() grows the tick), the board as laid out now the size the frame was fitted
 * to (a board that changed size — the panel, the Text mode's bar, the version row, the split — refits the frame a
 * draw later, through its ResizeObserver), and the single page's frame loaded. Not: what the page lays out inside
 * its frame after its load (the steps read that in the frame), nor a compare's cells (each fits to its own cell).
 */
function drawn(): boolean {
  const x = drawnFor, c = cv;
  if (!c || !x || x.waits || x.tick !== dz.getState().tick || !x.board || !x.board.isConnected) return false;
  if (x.board.clientWidth !== x.w || x.board.clientHeight !== x.h) return false;
  const f = c.compare ? null : x.board.querySelector<HTMLIFrameElement & { __loaded?: boolean }>(":scope > iframe.dsn-frame");
  return !f || !!f.__loaded;
}

export default function Canvas({ box, grip }: { box: HTMLElement; grip: HTMLElement }) {
  const t = useT();
  const tick = useStore(dz, (s) => s.tick);
  const on = useStore(dz, (s) => s.on);
  const mobile = useMobile();
  const [boardRef, boardSize] = useSize<HTMLDivElement>();
  useEffect(() => {
    box.addEventListener("click", click);
    grip.addEventListener("pointerdown", gripDown);
    grip.addEventListener("keydown", gripKey);
    return () => { box.removeEventListener("click", click); grip.removeEventListener("pointerdown", gripDown); grip.removeEventListener("keydown", gripKey); };
  }, [box, grip]);
  const c = cv;
  const m = c ? memOf(c.sid) : null;
  const sysOn = !!(c && m && m.sys && c.system !== undefined);
  const { d, v } = sysOn ? ({} as { d?: any; v?: any }) : current();
  if (c && !Object.prototype.hasOwnProperty.call(c, "drawn")) Object.defineProperty(c, "drawn", { get: drawn });
  if (d && m) m.did = d.id;
  if (m && !sysOn && !modesOf(d).includes(m.mode)) setMode("view", true);
  useLayoutEffect(() => {
    grip.setAttribute("aria-valuenow", String(look.split));
    grip.setAttribute("aria-label", t("design.split", { pct: look.split }));
    box.dataset.sys = sysOn ? "on" : "off";
    box.dataset.bg = look.light ? "light" : "dark";
    box.dataset.panel = look.panelOff ? "off" : "on";
    box.dataset.sheet = m && m.sheet ? "open" : "closed";
    if (!sysOn) dssClear();
    // (the field a step asked for, once it is drawn)
    if (focusNext.sel) { const x = document.querySelector<HTMLElement>(focusNext.sel); focusNext.sel = null; x?.focus({ preventScroll: true }); }
    syncPins();
    const one = !!(c && !sysOn && d && !c.compare);
    drawnFor = { board: boardRef.current, w: boardSize.w, h: boardSize.h, tick, waits: !c || !c.list && !c.error || (one && !(c.comments && c.comments.did === d.id)) };
  });
  if (!c || !m) return null;
  const list: any[] = c.list ? c.list.designs : [];
  const keys: string[] = designSizeKeys(mobile);
  const size: string = designSizeChoice(read(sizeKey()), mobile);
  const chk = v ? designCheck(v) : null;
  const switchOn = c.list ? c.list.on !== false : on !== false;
  // the single frame's fit to the board as it is now (the scale chip, the label, the frame's attributes)
  const fit = d && v && !c.compare ? designFit(size, boardSize) as { w: number; h: number; scale: number } : null;
  return (
    <>
      <div className="dsn-top">
        <Btn cls="icon-btn dsn-back" icon="arrow-left" act="close" label={t("design.back")} />
        <span className="dsn-top-title">{sysOn ? t("design.sys.title") : d ? t("design.titleOf", { name: d.title || d.name }) : t("design.title")}</span>
        <Btn cls="pill dsn-chat" icon="message" text={t("design.chat")} act="close" />
      </div>
      <div className="dsn-tool">
        {list.length || c.system || sysOn ? (
          <Listbox uiKey="dsn-pick" label="" name={t("design.pick")} options={(dssOptions(list, c.sid, !!m.sys) || designOptions(list)) as Option[]}
            value={sysOn ? DESIGN_SYSTEM_ROW : d ? d.id : ""} onPick={pick} />
        ) : null}
        {!sysOn ? <UiSeg uiKey="dsn-size" label={t("design.size")} choices={keys.map((k) => [k, t(`design.size.${k}`)] as [string, string])} value={size} onPick={(k) => { write(sizeKey(), k); render(); }} disabled={!d} /> : null}
        {!sysOn ? <UiSeg uiKey="dsn-mode" label={t("design.mode")} choices={modesOf(d).map((k) => [k, t(`design.mode.${k}`)] as [string, string])} value={m.mode} onPick={(k) => setMode(k)} disabled={!d} /> : null}
        {chk ? <span className="dsn-chip dsn-check" data-status={chk.status}>{chk.text}</span> : null}
        <span className="dsn-grow" />
        <span className="dsn-chip dsn-scale" id="dsn-scale" hidden={!fit || size === "fit"} title={fit && size !== "fit" ? t("design.scale", { pct: fit.scale }) : undefined}>{fit && size !== "fit" ? `${fit.scale}%` : ""}</span>
        {d && d.versions.length > 1 ? <Btn cls={`btn btn-sm ${c.compare ? "btn-primary" : "btn-outline"} dsn-cmp-btn`} text={c.compare ? t("design.comparing", { a: c.compare.a, b: c.compare.b }) : t("design.compare")} act="compare" pressed={!!c.compare} /> : null}
        <Btn cls="icon-btn dsn-bg" icon={look.light ? "moon" : "sun"} act="bg" label={t(look.light ? "design.bgDark" : "design.bgLight")} />
        {!sysOn ? <Btn cls="icon-btn dsn-panel-btn" icon="panel" act="panel" label={t(look.panelOff ? "design.panelShow" : "design.panelHide")} pressed={!look.panelOff} /> : null}
        <Btn cls="icon-btn dsn-close" icon="x" act="close" label={t("design.close")} />
      </div>
      <EditBar c={c} d={d} v={v} />
      <div className="dsn-stage">
        <p className="dsn-off-line" hidden={!(c.list && c.list.on === false && d)}>{t("design.offLine")}</p>
        <Board c={c} d={d} v={v} size={size} sysOn={sysOn} switchOn={switchOn} fit={fit} boardRef={boardRef} />
        <Side c={c} d={d} v={v} mobile={mobile} />
      </div>
      <div className="dsn-versions" role="toolbar" hidden={!(d && v) || mobile}>{d && v && !mobile ? <Versions c={c} d={d} v={v} vertical={false} /> : null}</div>
    </>
  );
}

function Board({ c, d, v, size, sysOn, switchOn, fit, boardRef }: { c: Cv; d: any; v: any; size: string; sysOn: boolean; switchOn: boolean; fit: { w: number; h: number; scale: number } | null; boardRef: React.RefObject<HTMLDivElement | null> }) {
  const t = useT();
  let kids: ReactNode;
  if (sysOn) {
    c.frameKey = "";
    kids = <Suspense key="sys" fallback={null}><SystemView sid={c.sid} on={switchOn} /></Suspense>;
  } else if (d && v && c.compare) {
    // two versions side by side (a phone: one over the other, Q8); no bridge in them
    const key = `cmp/${c.sid}/${d.id}/${c.compare.a}/${c.compare.b}`;
    c.frameKey = key;
    kids = <div key="cmp" className="dsn-cmp">{[c.compare.a, c.compare.b].map((n) => <Cell key={`cmp/${c.sid}/${d.id}/${n}/${c.gen}`} c={c} d={d} n={n} size={size} />)}</div>;
  } else if (d && v) {
    const key = `${c.sid}/${d.id}/${v.n}/${c.gen}`;
    if (c.frameKey !== key) {
      // a new page: no port, no note, no edits yet
      c.frameKey = key;
      c.navigated = false;
      c.quiet = false;
      c.edits = new Map();
      c.applying = false;
      if (c.port) { try { c.port.close(); } catch {} c.port = null; c.ready = null; }
    }
    const f = fit!;
    const label = [size === "fit" ? t("design.size.fit") : "", `${f.w} × ${f.h}`, `v${v.n}`].filter(Boolean).join(" · ");
    kids = [
      <div key="label" className="dsn-label" id="dsn-label">{label}</div>,
      <div key="note" className="dsn-note" id="dsn-note" hidden={!c.navigated && !c.quiet}>
        {c.navigated ? <><span>{t("design.navigated")}</span><Btn cls="link-btn" text={t("design.reload")} act="reload" /></> : c.quiet ? <span>{t("design.quiet")}</span> : null}
      </div>,
      <Frame key={key} fkey={key} src={designPageUrl(c.sid, d.id, v.n)} sandbox={sandboxOf(d)} title={t("design.frameTitle", { name: d.title || d.name, n: v.n })} w={f.w} h={f.h} scale={f.scale} bridge />,
    ];
  } else {
    c.frameKey = "";
    kids = (
      <div key="empty" className="dsn-empty">
        {c.error ? <p className="dsn-error">{t("design.failed", { error: c.error })}</p>
          : !c.list ? <p>{t("design.loading")}</p>
          : !switchOn ? <><p>{t("design.offEmpty")}</p><Btn cls="btn btn-sm btn-outline" icon="puzzle" text={t("design.openSwitch")} act="switch" /></>
          : <p>{t("design.empty")}</p>}
      </div>
    );
  }
  return <div className="dsn-board" id="dsn-board" ref={boardRef} data-size={d && v && !c.compare && !sysOn ? size : undefined}>{kids}</div>;
}

/** A compared version's cell: its label and frame, fitted to the cell. */
function Cell({ c, d, n, size }: { c: Cv; d: any; n: number; size: string }) {
  const t = useT();
  const [ref, box] = useSize<HTMLDivElement>();
  const f = designFit(size, box);
  const key = `cmp/${c.sid}/${d.id}/${n}/${c.gen}`;
  return (
    <div className="dsn-cmp-cell" data-n={String(n)} ref={ref}>
      <div className="dsn-label dsn-cmp-label">{`v${n} · ${f.w} × ${f.h}${size === "fit" ? "" : ` · ${f.scale}%`}`}</div>
      <Frame fkey={key} src={designPageUrl(c.sid, d.id, n)} sandbox={sandboxOf(d)} title={t("design.frameTitle", { name: d.title || d.name, n })} w={f.w} h={f.h} scale={f.scale} bridge={false} />
    </div>
  );
}

/** The text edits' bar over the page: "N edits · Apply · Discard" (or Text mode's hint). */
function EditBar({ c, d, v }: { c: Cv; d: any; v: any }) {
  const t = useT();
  const m = memOf(c.sid);
  const n = c.edits ? c.edits.size : 0;
  const show = !!(d && v && !c.compare && (n || m.mode === "edit"));
  return (
    <div className="dsn-edits" id="dsn-edits" role="status" hidden={!show}>
      {!show ? null : n ? (
        <>
          <span className="dsn-edits-n">{t("design.edits", { count: n })}</span>
          <Btn cls="btn btn-sm btn-primary dsn-apply" icon="check" text={t(c.applying ? (d.source === "archify" ? "design.applyingArchify" : "design.applying") : "design.apply")} act="txt-apply" disabled={!!c.applying} />
          <Btn cls="btn btn-sm btn-outline dsn-discard" text={t("design.discard")} act="txt-discard" disabled={!!c.applying} />
        </>
      ) : <span className="dsn-hint">{t(d.source === "archify" ? "design.editHintArchify" : "design.editHint")}</span>}
      {show && v.n !== designNewest(d) ? <span className="dsn-hint">{t("design.editOlder", { n: v.n, newest: designNewest(d) })}</span> : null}
    </div>
  );
}

/** The panel: Changes / Comments / Versions / Details (a bottom sheet on a phone). */
function Side({ c, d, v, mobile }: { c: Cv; d: any; v: any; mobile: boolean }) {
  const t = useT();
  const m = memOf(c.sid);
  const rows = d && v ? rowsOf(d, v) : [];
  const openN = rows.filter((r) => r.here && !r.c.resolved).length;
  const tabs: [string, string][] = [["comments", `${t("design.tab.comments")}${openN ? ` ${openN}` : ""}`]];
  if (c.compare) tabs.unshift(["changes", t("design.tab.changes")]);
  if (mobile && d) tabs.push(["versions", t("design.tab.versions", { count: d.versions.length })]);
  tabs.push(["info", t("design.tab.info")]);
  if (!tabs.some(([k]) => k === m.tab)) m.tab = c.compare ? "changes" : "comments";
  return (
    <aside className="dsn-side" aria-label={t("design.panel")}>
      <Btn cls="dsn-handle" act="sheet" label={t(m.sheet ? "design.sheetClose" : "design.sheetOpen")} expanded={!!m.sheet} />
      <div className="dsn-tabs" role="tablist">
        {tabs.map(([k, label]) => <button key={k} type="button" className="dsn-tab" data-act={`tab-${k}`} role="tab" aria-selected={String(m.tab === k) as "true" | "false"}>{label}</button>)}
      </div>
      {m.tab === "info" ? <Info c={c} d={d} v={v} /> : m.tab === "changes" ? <Changes c={c} d={d} /> : m.tab === "versions" ? (d && v ? <Versions c={c} d={d} v={v} vertical /> : null) : <Comments c={c} d={d} v={v} rows={rows} />}
    </aside>
  );
}

/** The panel's details of design `d` at version `v`. */
function Info({ c, d, v }: { c: Cv; d: any; v: any }) {
  const t = useT();
  if (!d || !v) return <div className="dsn-info" />;
  const rows: [string, string][] = [
    [t("design.info.source"), t(d.source === "archify" ? "design.src.archify" : "design.src.html") + (d.type ? ` · ${d.type}` : "")],
    [t("design.info.name"), d.name],
    [t("design.info.version"), designVersionLine(v, Date.now())],
    [t("design.info.versions"), String(d.versions.length) + (designNewest(d) !== v.n ? ` · ${t("design.info.newest", { n: designNewest(d) })}` : "")],
    [t("design.info.size"), formatBytes(v.size)],
  ];
  if (d.pruned) rows.push([t("design.info.pruned"), String(d.pruned)]);
  if (!modesOf(d).includes("edit")) rows.push([t("design.info.text"), t("design.info.noEdit")]);
  const cm = c.list && c.list.comments && c.list.comments[d.id];
  if (cm && cm.total) rows.push([t("design.info.comments"), t("design.info.commentsOf", { open: cm.open, total: cm.total })]);
  return <div className="dsn-info"><dl className="dsn-dl">{rows.map(([k, val], i) => [<dt key={`t${i}`}>{k}</dt>, <dd key={`d${i}`}>{val}</dd>])}</dl></div>;
}

/** The Comments tab: the ask after a new version, a new comment's form, the list, Send to Pi. */
function Comments({ c, d, v, rows }: { c: Cv; d: any; v: any; rows: any[] }) {
  const t = useT();
  if (!d || !v) return <div className="dsn-comments" />;
  const m = memOf(c.sid);
  const sent = sentBefore(d, rows);
  const open = rows.filter((r) => r.here && !r.c.resolved);
  const now = Date.now();
  const draft = c.draft && c.draft.design === d.id && c.draft.version === v.n ? c.draft : null;
  return (
    <div className="dsn-comments">
      {sent.length && m.asked !== designNewest(d) ? (
        <div className="dsn-ask" role="status">
          <p>{t("design.askResolve", { count: sent.length, n: designNewest(d) })}</p>
          <Btn cls="btn btn-sm btn-primary" icon="check" text={t("design.resolveSent")} act="resolve-sent" />
          <Btn cls="btn btn-sm btn-ghost" text={t("design.later")} act="ask-later" />
        </div>
      ) : null}
      {draft ? (
        <div className="cm cm-new">
          <div className="cm-h">{t("design.newComment", { target: designTargetLabel(draft.target) })}</div>
          {draft.target.text ? <div className="cm-tgt">{`"${draft.target.text.slice(0, 80)}"`}</div> : null}
          <textarea className="cm-text" id="dsn-new-text" maxLength={2000} rows={3} aria-label={t("design.commentLabel")} placeholder={t("design.commentPlaceholder")} />
          <div className="cm-acts"><Btn cls="btn btn-sm btn-primary" text={t("design.pin")} act="pin" /><Btn cls="btn btn-sm btn-outline" text={t("design.cancel")} act="draft-cancel" /></div>
        </div>
      ) : m.mode !== "comment" && !rows.length ? <p className="dsn-hint">{t("design.commentHint")}</p> : null}
      <div className="cm-list">
        {rows.map((r) => {
          const x = r.c;
          const where = x.version === v.n ? `v${x.version}` : r.here ? t("design.followed", { from: x.version, n: v.n }) : t("design.onlyOn", { n: x.version });
          return (
            <div key={x.id} className={`cm${x.resolved ? " done" : ""}${r.here ? "" : " other"}`}>
              <button type="button" className="cm-h" data-act="focus" data-n={String(r.n)} disabled={!r.here}>
                <span className="cm-num">{String(r.n)}</span><span>{`${designTime(x.createdAt, now)} · ${where}${x.sentAt ? ` · ${t("design.sent")}` : ""}`}</span>
              </button>
              <div className="cm-tgt">{designTargetLabel(x.target) + (x.target.text ? ` "${x.target.text.slice(0, 60)}"` : "")}</div>
              {c.editing === x.id ? (
                <>
                  <textarea className="cm-text" id="dsn-edit-text" maxLength={2000} rows={3} defaultValue={x.text} aria-label={t("design.commentLabel")} />
                  <div className="cm-acts"><Btn cls="btn btn-sm btn-primary" text={t("design.save")} act="edit-save" cid={x.id} /><Btn cls="btn btn-sm btn-outline" text={t("design.cancel")} act="edit-cancel" /></div>
                </>
              ) : (
                <>
                  <div className="cm-b">{x.text}</div>
                  <div className="cm-acts">
                    <Btn cls="link-btn" text={t(x.resolved ? "design.reopen" : "design.resolve")} act={x.resolved ? "reopen" : "resolve"} cid={x.id} />
                    <Btn cls="link-btn" text={t("design.edit")} act="edit" cid={x.id} />
                    <Btn cls="link-btn" text={t("design.delete")} act="delete" cid={x.id} />
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
      <div className="dsn-foot">
        <Btn cls="btn btn-primary dsn-send" text={t("design.send", { count: open.length })} act="send" disabled={!open.length} />
        <p className="dsn-hint">{t("design.sendHint")}</p>
      </div>
    </div>
  );
}

/** The version row (a phone: the sheet's Versions tab): each version, the one shown pressed, Restore. */
function Versions({ c, d, v, vertical }: { c: Cv; d: any; v: any; vertical: boolean }) {
  const t = useT();
  const now = Date.now();
  const back = c.compare ? c.compare.a : v.n !== designNewest(d) ? v.n : 0;
  return (
    <div className={`dsn-vlist${vertical ? " vertical" : ""}`}>
      <span className="dsn-vlbl">{t("design.versions")}</span>
      {d.pruned ? <span className="dsn-vnote">{t("design.pruned", { count: d.pruned })}</span> : null}
      {d.versions.map((x: any) => {
        const on = c.compare ? x.n === c.compare.b : x.n === v.n, cmp = !!c.compare && x.n === c.compare.a;
        const chk = designCheck(x);
        return (
          <button key={x.n} type="button" className={`dsn-ver${cmp ? " cmp" : ""}`} data-act="ver" data-n={String(x.n)} aria-pressed={String(!!on) as "true" | "false"} title={designVersionLine(x, now)}>
            <b>{`v${x.n}`}</b><small>{designTime(x.at, now)}</small><span className="dsn-vo">{[designOrigin(x), chk ? chk.text : ""].filter(Boolean).join(" · ")}</span>
          </button>
        );
      })}
      <span className="dsn-grow" />
      {back ? <Btn cls="btn btn-sm btn-outline dsn-restore" icon="rotate-ccw" text={t("design.restore", { n: back, next: designNewest(d) + 1 })} act="restore" n={back} /> : null}
    </div>
  );
}

/** The Changes tab (comparing): what changed between the two versions. */
function Changes({ c, d }: { c: Cv; d: any }) {
  const t = useT();
  if (!d || !c.compare) return <div className="dsn-changes" />;
  const df = c.diff;
  let body: ReactNode;
  if (!df || (!df.rows && !df.error)) body = <p className="dsn-hint">{t("design.loading")}</p>;
  else if (df.error) body = <p className="dsn-error">{t("design.failed", { error: df.error })}</p>;
  else if (!df.rows!.length) body = <p className="dsn-hint">{t(d.source === "archify" ? "design.noLabelChange" : "design.noTextChange")}</p>;
  else body = (
    <div className="dsn-diffs">
      {df.rows!.slice(0, 200).map((r: any, i: number) => (
        <div key={i} className="dsn-diff">
          <div className="dsn-dk">{r.key}</div>
          {r.before !== undefined ? <div className="dsn-del">{`- ${r.before}`}</div> : null}
          {r.after !== undefined ? <div className="dsn-add">{`+ ${r.after}`}</div> : null}
        </div>
      ))}
    </div>
  );
  return <div className="dsn-changes"><p className="dsn-hint">{t("design.changesOf", { a: c.compare.a, b: c.compare.b })}</p>{body}</div>;
}
