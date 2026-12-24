// What the session preview shows (Stage 5.8s, D320; React since Stage 8.4a): a lazy chunk, drawn while it is open. Its
// head (the session's name and icon, its context use, Working / Reconnecting, Go to session, Close), its log (Stage
// 11.3j, D574: drawn as the main log draws its own — the transcript's rows and row views in that session's LogScope, Load
// earlier messages; before it PiP's short rows), a line for what went wrong, and a box that sends the session a message
// as its own composer does: while it works, as the app's busy mode says (steer by default; ⌘/Ctrl+Shift+Enter the other
// one), one request id per message until it is taken (lib.d/send-id.js). A deleted session says so and takes no message.
// (Stage 10.0d, D471; sheet s6 Peek; Stage 10.4m, D502: a modal in the middle on every screen again) its
// head has the child's model chip (another model than the parent's) and its read-only chip (the subagents' store).
// (Stage 12.4b, D633) Opened from a Work map card (store `card`): that card's feedback box in the message box's place.
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t as tt, useLocale, useT } from "../../core/i18n.ts";
import { masking } from "../../core/masking.ts";
import { earlierInitial, stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { rowsClick, useStick } from "../../ui/pip-rows.tsx";
import { progressShown } from "../../core/session.ts";
import { MeterFace } from "../ctx/Meter.tsx";
import { dropEarlier, earlierNext, fillGapIn, gapFailed, loadEarlierIn, useGapRetry, type EarlierBox } from "../transcript/earlier.ts";
import { LogScopeCtx, type LogScope } from "../transcript/items.tsx";
import { KeyedRows, type Row as TRow } from "../transcript/rows.tsx";
import { histRows, liveRows, views } from "../transcript/Transcript.tsx";
import { drafts, peekClose, peekGo, peekStore, setText } from "./store.ts";
import { saStore } from "../subagents/store.ts";
import { meterView, modelRefLabel } from "../../lib/core-models.ts";
import { rememberSent } from "../../lib/core-composer.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { atBottom, sessionTitle } from "../../lib/core-sessions.ts";
import { liveClock } from "../../lib/core-tools.ts";
import { plainClick } from "../../lib/core-ui.ts";
import { sendFingerprint, sendIdDrop, sendIdFor } from "../../lib/send-id.ts";
import { otherMode, sendKey } from "../../lib/send-other.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";

/** (Stage 12.4b, D633) Opened from a Work map card: that card's feedback box in the message box's place (a lazy chunk, the map's). */
const CardFeedback = lazy(() => chunk(withCss("agent-graph", import("../agent-graph/PeekFeedback.tsx"))).then((m) => ({ default: m.PeekFeedback })));

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const coarse = () => matchMedia("(pointer: coarse)").matches;
const storage = (): Storage | null => { try { return localStorage; } catch { return null; } };
const KIND_ICON: Record<string, string> = { team: "users", workflow: "activity", session: "message" };

/** Its name in the head: what the link named it (a child's name), else its listed title, else its number. */
function nameOf(id: string, label: string): string {
  if (label) return label;
  const row = (page.knownSessions() ?? []).find((s: { id: string } | null) => s && s.id === id);
  return row ? sessionTitle(row.title) : `#${id}`;
}

/**
 * Sends the box's words to the previewed session, as its own composer does (app.js form onsubmit): while it works, as
 * the app's busy mode says (`other`: the other one), one request id per message until it is taken.
 */
export async function send(other: boolean): Promise<void> {
  const p = peekStore.getState();
  if (!p.open || p.sending || p.gone) return;
  const sid = p.id, value = p.text;
  if (!value.trim()) return;
  const mine = () => { const s = peekStore.getState(); return s.open && s.id === sid; };
  peekStore.setState({ sending: true, err: null });
  try {
    const busyMode = page.busyMode || "steer";
    const body: Record<string, unknown> = { text: value, whenBusy: other ? otherMode(busyMode) : busyMode };
    body.requestId = sendIdFor(storage(), sid, sendFingerprint(["messages", body.text, [], body.whenBusy]), () => page.uuid());
    await api(`/api/sessions/${sid}/messages`, { method: "POST", body: JSON.stringify(body) });
    sendIdDrop(storage(), sid, body.requestId);
    rememberSent(storage(), value);
    if (drafts.get(sid) === value || !drafts.has(sid)) drafts.delete(sid);
    if (mine() && peekStore.getState().text === value) peekStore.setState((s) => ({ text: "", bottom: s.bottom + 1 }));
  } catch (err) {
    const e = err as ApiError;
    if (mine() && !loggedOut(e)) peekStore.setState({ err: () => tt("send.failed", { error: requestErrorText(e.code, e.message, e.params) }) });
  } finally {
    if (mine()) peekStore.setState({ sending: false });
  }
}

/**
 * (Stage 10.8e, SM; was the spawn card's row, Stage 3.9l D174) The head's second line when the link named the agent
 * definition the child came from: which, where, who called; what the call replaced.
 */
function AgentLine({ raw }: { raw: string }) {
  const t = useT();
  let a: { name?: unknown; scope?: unknown; by?: unknown; over?: unknown } | null = null;
  try { a = raw ? JSON.parse(raw) : null; } catch {}
  if (!a || typeof a.name !== "string") return null;
  const over = Array.isArray(a.over) ? a.over.filter((k): k is string => typeof k === "string") : [];
  const scope = t(a.scope === "global" ? "agents.scope.global" : "agents.scope.project");
  return (
    <div className="peek-def">
      <span className="ag-def"><Icon name="file" /><span>{t(a.by === "person" ? "agents.card.byPerson" : "agents.card.def", { name: a.name, scope })}</span></span>
      {over.length ? (
        <span className="ag-over"><span className="ag-over-t">{t("agents.card.replaced")}</span>{over.map((k) => <span className="chip" key={k}>{t(`agents.over.${k}`)}</span>)}</span>
      ) : null}
    </div>
  );
}

/** (Stage 11.3j, D574) Every key of the preview's rows: its own fold keys (folds.ts keeps them by key), never the log's. */
const keyed = (P: string, rows: TRow[]): TRow[] => rows.map((r) => ({ key: P + r.key, sig: r.sig, item: r.item.type === "group" ? { ...r.item, memberKeys: r.item.memberKeys.map((k: string) => P + k) } : r.item }));

/**
 * The log (Stage 11.3j, D574; the user, 2026-12-10: "what it does, the same as the main session"): the session's last
 * state drawn as the main log draws it — its rows (transcript liveRows: thinking, the working row and its time, tool
 * cards and their groups, notes, the parent's brief and the team's messages, reports) with the same row views
 * (Transcript.tsx views), in a LogScope of this session (items.tsx: what only the open session can do shows none), and
 * Load earlier messages above them (transcript earlier.ts with this log's box). A deleted session: that line; nothing
 * yet: loading, or nothing after a failure.
 */
function Log() {
  const t = useT();
  const locale = useLocale();
  const ref = useRef<HTMLDivElement>(null);
  const id = useStore(peekStore, (s) => s.id);
  const last = useStore(peekStore, (s) => s.last);
  const gone = useStore(peekStore, (s) => s.gone);
  const failed = useStore(peekStore, (s) => !!s.err);
  const bottom = useStore(peekStore, (s) => s.bottom);
  const [col, setCol] = useState<HTMLDivElement | null>(null), [hist, setHist] = useState<HTMLDivElement | null>(null);
  // the working row's clock, once per state (as the session store's take): its start, when this tab first saw it work
  const seen = useRef<number | undefined>(undefined);
  const clock = useMemo(() => {
    if (!last || !Array.isArray(last.items)) return { liveNow: null, compacting: false, liveActive: false };
    const qi = last.items.findIndex((i: any) => i.queued), compacting = !!last.compacting;
    seen.current = last.busy || compacting ? seen.current ?? Date.now() : undefined;
    return { liveNow: liveClock(last.live, Date.now(), seen.current), compacting, liveActive: progressShown(qi < 0 ? last.items : last.items.slice(0, qi)) };
  }, [last]);
  const now = useRef({ last, clock });
  now.current = { last, clock };
  const atEnd = () => { const n = ref.current; return !n || atBottom(n.scrollHeight, n.scrollTop, n.clientHeight); };
  const scope: LogScope = useMemo(() => ({ sid: id, get state() { return now.current.last; }, log: () => ref.current, stick: atEnd, get clock() { return now.current.clock; } }), [id]);
  // the earlier part: this log's (the session store's is the open session's)
  const [early, setEarly] = useState(() => earlierInitial(id));
  const e = useRef(early);
  e.current = early;
  const alive = useRef(true);
  useLayoutEffect(() => () => { alive.current = false; }, []);
  const box = (): EarlierBox => ({
    sid: id, fresh: () => alive.current && e.current.sid === id, get: () => e.current,
    set: (p, later) => { const f = () => { e.current = p ? { ...e.current, ...p } : earlierInitial(id); setEarly(e.current); }; if (later) f(); else flushSync(f); },
    live: () => now.current.last?.items ?? [], log: () => ref.current!, rows: () => [...(hist?.children ?? []), ...(col?.children ?? [])], kept: () => [...(col?.children ?? [])],
    stick: atEnd, land: (f) => f(ref.current!), after: () => {},
  });
  // (Stage 13.0k) the masking switch changed: the loaded items go, as the main log's
  const drop = useRef(() => {});
  drop.current = () => { if (ref.current) dropEarlier(box()); };
  useEffect(() => masking.subscribe(() => drop.current()), []);
  const day = new Date().toDateString(), loc = locale + day, P = `pk${id}:`;
  const show = !!last && !gone && Array.isArray(last.items);
  const live: any[] = show ? last.items : [];
  const rows = useMemo(() => (show ? keyed(P, liveRows(last, { compacting: clock.compacting, liveActive: clock.liveActive, loc })) : []), [show, last, clock, loc, P]);
  const hr = useMemo(() => histRows(early.items, live, loc, gapFailed(live, early)), [early, live, loc]); // eslint-disable-line react-hooks/exhaustive-deps
  useGapRetry(live, early);
  const histKeyed = useMemo(() => keyed(P, hr.rows), [hr, P]);
  const next = show ? earlierNext(last, live, early) : { gap: undefined, more: false };
  useLayoutEffect(() => { if (next.gap !== undefined) void fillGapIn(box(), next.gap); });
  const note = gone ? "gone" : !last ? (failed ? "" : "loading") : show && !rows.length && !hr.count ? "empty" : "";
  useStick(ref, [rows, histKeyed, locale]);
  useLayoutEffect(() => { if (bottom && ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [bottom]);
  return (
    // (a long conversation scrolls from the keyboard)
    <div className="peek-log" id="peek-log" tabIndex={0} role="log" aria-label={t("peek.log")} ref={ref} onClick={(ev) => { rowsClick(ev.nativeEvent); }}>
      {note ? <div className="note peek-note">{t(`peek.${note}`)}</div> : null}
      {show && (next.more || hr.count) ? (
        <div className="peek-earlier">
          {next.more ? (
            <button className="earlier-btn" type="button" disabled={early.loading} onClick={() => { void loadEarlierIn(box()); }}>
              <Icon name="arrow-up" /><span>{t(early.loading ? "log.loadingEarlier" : "log.loadEarlier")}</span>
            </button>
          ) : null}
          <div className="hist" ref={setHist} />
        </div>
      ) : null}
      <div className="peek-col" ref={setCol} hidden={!show} />
      <LogScopeCtx.Provider value={scope}>
        {col ? <KeyedRows container={col} rows={rows} views={views} /> : null}
        {hist && show ? <KeyedRows container={hist} rows={histKeyed} views={views} /> : null}
      </LogScopeCtx.Provider>
    </div>
  );
}

/** (Stage 11.3j, D574) The head's context use: the main meter's inside (ctx Meter.tsx MeterFace) for this session's usage, its numbers as its title. */
function PeekMeter() {
  const usage = useStore(peekStore, (s) => (s.last && !s.gone ? s.last.usage : undefined));
  const v = meterView(usage);
  if (!v) return null;
  return <span className="meter peek-meter" id="peek-meter" role="img" aria-label={v.title} title={v.title} data-level={v.level}><MeterFace v={v} /></span>;
}

export default function Body() {
  const t = useT();
  const s = useStore(peekStore, (x) => x);
  const ta = useRef<HTMLTextAreaElement>(null), close = useRef<HTMLButtonElement>(null);
  // opened: the focus in its box (a phone's keyboard comes up only when asked for: there on Close)
  // (a Work map card's feedback box: it takes the focus itself once loaded, Close until then)
  useLayoutEffect(() => { (((page.desktop() ?? true) && ta.current) || close.current)?.focus(); }, []);
  // a box that goes disabled drops the focus to the page: it stays in the preview (read before the box is disabled)
  const had = useRef(false);
  had.current = s.gone && !!ta.current && !ta.current.disabled && document.activeElement === ta.current;
  useLayoutEffect(() => { if (had.current) close.current?.focus(); }, [s.gone]);
  const name = nameOf(s.id, s.label);
  const kid = useStore(saStore, (x) => x.children.find((c) => c.id === s.id) ?? null);
  const model = kid && kid.model && kid.status !== "deleted" ? kid.model : null;
  const busy = !!(s.last && s.last.busy);
  const word = s.conn === "reconnecting" ? t("status.reconnecting") : s.last && s.last.compacting ? t("status.compacting") : busy ? t("status.working") : "";
  const mode = t(page.busyMode === "followUp" ? "queue.followUp" : "queue.steer");
  const err = s.err ? s.err() : "";
  return (
    <>
      <div className="peek-head">
        <h2 className="cf-title peek-title" id="peek-title"><Icon name={KIND_ICON[s.kind] ?? "sparkle"} /><span className="peek-name">{name}</span></h2>
        {model ? <span className="chip sa-model" title={t("sa.modelTitle", { model: `${model.provider}/${model.modelId}` })}>{modelRefLabel(model, stores().me.getState().models)}</span> : null}
        {kid && kid.toolset === "read-only" ? <span className="chip sa-ro" title={t("sa.readOnlyTitle")}><Icon name="lock" /><span className="sa-ro-text">{t("sa.readOnly")}</span></span> : null}
        <PeekMeter />
        <span className="peek-state" id="peek-state" hidden={!word} data-busy={busy ? "1" : undefined}>{word}</span>
        <a
          className="btn btn-sm peek-go" id="peek-go" href={`#${s.id}`} title={t("peek.goTitle")}
          onClick={(e) => { if (plainClick(e.nativeEvent)) { e.preventDefault(); peekGo(s.id); } }} // (a new tab: the browser's)
        >
          <Icon name="external" /><span className="peek-go-text">{t("peek.go")}</span>
        </a>
        <button className="icon-btn peek-close" id="peek-close" type="button" aria-label={t("peek.close")} title={t("peek.close")} ref={close} onClick={() => peekClose(true)}><Icon name="x" /></button>
        <AgentLine raw={s.agent} />
      </div>
      <Log key={s.id} />
      <p className="peek-line" id="peek-line" role="status" hidden={!err}>{err}</p>
      {s.card ? <Suspense fallback={null}><CardFeedback card={s.card} /></Suspense> : (
      <form className="peek-form" id="peek-form" data-sending={s.sending ? "" : undefined} onSubmit={(e) => { e.preventDefault(); void send(false); }}>
        <textarea
          className="peek-text" id="peek-text" rows={2} enterKeyHint="enter" aria-label={t("peek.textLabel")} ref={ta}
          value={s.text} disabled={s.gone} readOnly={s.sending}
          placeholder={busy ? t("peek.placeholderBusy", { name, mode }) : t("peek.placeholder", { name })}
          onChange={(e) => setText(e.currentTarget.value)}
          // as the session's composer (Stage 4.8j): Enter is a new line, ⌘/Ctrl+Enter sends, with Shift the other of Steer and Queue
          onKeyDown={(e) => { const k = sendKey(e.nativeEvent, { mac: isMac(), touch: coarse() }); if (k) { e.preventDefault(); void send(k === "other"); } }}
        />
        <button className="send peek-send" id="peek-send" type="submit" aria-label={t("peek.send")} title={t("peek.send")} disabled={s.gone || s.sending || !s.text.trim()}><Icon name="arrow-up" /></button>
      </form>
      )}
    </>
  );
}
