// What the session preview shows (Stage 5.8s, D320; React since Stage 8.4a): a lazy chunk, drawn while it is open. Its
// head (the session's name and icon, Working / Reconnecting, Go to session, Close), its log (lib.d peekRows' rows by key,
// web/ui/pip-rows.tsx: an opened report stays open; answers through every answer's renderer with that session's folder),
// a line for what went wrong, and a box that sends the session a message as its own composer does: while it works, as
// the app's busy mode says (steer by default; ⌘/Ctrl+Shift+Enter the other one), one request id per message until it is
// taken (lib.d/send-id.js). A deleted session says so and takes no message.
// (Stage 10.0d, D471; sheet s6 Peek; Stage 10.4m, D502: a modal in the middle on every screen again) its
// head has the child's model chip (another model than the parent's) and its read-only chip (the subagents' store).
import { useLayoutEffect, useMemo, useRef } from "react";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t as tt, useLocale, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { PeekRow, rowKey, rowsClick, useStick, type Row } from "../../ui/pip-rows.tsx";
import { drafts, peekClose, peekGo, peekStore, setText } from "./store.ts";
import { saStore } from "../subagents/store.ts";
import { stores } from "../../core/store.ts";
import { modelRefLabel } from "../../lib/core-models.ts";
import { rememberSent } from "../../lib/core-composer.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { sessionTitle } from "../../lib/core-sessions.ts";
import { peekRows, plainClick } from "../../lib/peek.ts";
import { sendFingerprint, sendIdDrop, sendIdFor } from "../../lib/send-id.ts";
import { otherMode, sendKey } from "../../lib/send-other.ts";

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

/** The log: the session's last state's rows (a deleted one: that line; nothing yet: loading, or nothing after a failure). */
function Log() {
  const t = useT();
  const locale = useLocale();
  const ref = useRef<HTMLDivElement>(null);
  const id = useStore(peekStore, (s) => s.id);
  const last = useStore(peekStore, (s) => s.last);
  const gone = useStore(peekStore, (s) => s.gone);
  const failed = useStore(peekStore, (s) => !!s.err);
  const bottom = useStore(peekStore, (s) => s.bottom);
  const rows: Row[] = useMemo(() => {
    const note = (key: string): Row[] => [{ kind: "note", key, text: t(`peek.${key}`), code: "", params: {} }];
    const r: Row[] = gone ? note("gone") : !last ? (failed ? [] : note("loading")) : peekRows(last);
    if (last && !gone && !r.length) r.push(...note("empty"));
    return r;
  }, [last, gone, failed, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  useStick(ref, [rows, locale]);
  useLayoutEffect(() => { if (bottom && ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [bottom]);
  return (
    // (a long conversation scrolls from the keyboard)
    <div className="peek-log" id="peek-log" tabIndex={0} role="log" aria-label={t("peek.log")} ref={ref} onClick={(e) => { rowsClick(e.nativeEvent); }}>
      {rows.map((r) => <PeekRow key={rowKey(r)} row={r} sid={id} />)}
    </div>
  );
}

export default function Body() {
  const t = useT();
  const s = useStore(peekStore, (x) => x);
  const ta = useRef<HTMLTextAreaElement>(null), close = useRef<HTMLButtonElement>(null);
  // opened: the focus in its box (a phone's keyboard comes up only when asked for: there on Close)
  useLayoutEffect(() => { ((page.desktop() ?? true) ? ta.current : close.current)?.focus(); }, []);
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
      <Log />
      <p className="peek-line" id="peek-line" role="status" hidden={!err}>{err}</p>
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
    </>
  );
}
