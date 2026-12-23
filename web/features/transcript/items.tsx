// The log's basic item views as React (Stage 8.6e; was app.js fillUser / fillNote / fillAnswer / fillThinking /
// makeGroup / fillGroup / fillTool / fillScript / fillCall): each renders its row element itself (data-key, and
// data-eid / data-itype for the stored entry it shows: find places a match by them) with the same classes, ARIA and
// texts as before, and keeps the node's expandos the vanilla page reads (__entryId, __text, __item: find, the context
// panel, Edit / Resend / Fork, drafts' ↑). What lib builds as DOM (an answer's markdown, a diff, a code block, a message's
// attachments, a tool's images) is a DOM island in its element. A queued write is this view too (Stage 8.6l: its
// "Waiting" is the queue's part, web/features/queue Queued.tsx; a queued message is a composer chip, Stage 9.9q). The parts features add (toolCard, userCard) run after each draw of the card
// (hostSlotDom: the hub's handlers and React's contribute() parts, in one order).
import { createContext, memo, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { flushSync } from "react-dom";
import { api } from "../../core/api.ts";
import { page } from "../../core/page-ref.ts";
import { hostSlotDom } from "../../core/host-slot.tsx";
import { t, useLocale } from "../../core/i18n.ts";
import { askMasked, masking, maskRev } from "../../core/masking.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { cardChoice, foldActivity, foldStore, foldVersion, groupChoice, isWhole, setCardChoice, setGroupChoice, setUnfolded, setWhole, unfoldedText } from "./folds.ts";
import { fillMarkdown } from "../rich/markdown.ts";
import { QueuedPart } from "../queue/Queued.tsx";
import { JobChips } from "../progress/JobChips.tsx";
import { TokenText } from "../att-tokens/index.ts";
import { moreView } from "./more.tsx";
import { json, type RowView } from "./rows.tsx";
import { commandOfItem, longMessage } from "../../lib/core-composer.ts";
import { attachmentList, requestErrorText, toolImages } from "../../lib/core-errors.ts";
import { diffDom } from "../../lib/core-highlight.ts";
import { carryFold, codeBlock } from "../../lib/core-markdown.ts";
import { thinkingShown } from "../../lib/core-models.ts";
import { fullTime, msgTime } from "../../lib/core-sessions.ts";
import { CALL_STATUS, fmtDuration, groupCut, groupOpen, groupSummary, speedView, thoughtLabel, thoughtSpoken, TOOL, toolHunks, toolName, toolOpen, toolPeek, toolSummary } from "../../lib/core-tools.ts";

const PATH_TOOLS = new Set(["read", "write", "edit"]);
/** Tools whose target is a path or a command: set in mono (any other target is the tool's arguments, as text). */
const MONO_TARGET = new Set(["read", "write", "edit", "bash", "grep", "find", "ls", "codemode"]);
/** Rows of a script's calls the server keeps before the gap when it made over 256 calls (codemode.ts MAX_CALL_ROWS). */
const CALL_ROWS_HEAD = 50;
type ViewProps = { item: any; rowKey: string; rowRef: (n: HTMLElement | null) => void };
type Expando = HTMLElement & Record<string, unknown>;

/**
 * (Stage 11.3j, D574) The log a row is drawn in: none, the open session's (#log); a session preview's (web/features/peek
 * Body.tsx) — its session, state, scroll box and whether it follows its end, the working row's clock. In a preview a
 * row acts on that session or, for what only the open one can do (Edit / Resend, Retry, Fork, the parts features add
 * to a card, a path's viewer), shows none of it.
 */
export type LogScope = { sid: string; state: any; log: () => HTMLElement | null; stick: () => boolean; clock: { liveNow: any; compacting: boolean; liveActive: boolean } };
export const LogScopeCtx = createContext<LogScope | null>(null);
export const useScope = (): LogScope | null => useContext(LogScopeCtx);
/** The session of the log the row is in. */
export function useSid(): string | null { const sc = useScope(), sid = useStore(stores().session, (s) => s.sid); return sc ? sc.sid : sid; }
/**
 * Re-render on a hand's fold change of row `rowKey` or Keep activity folded (Stage 12.1d, W1: not on another row's; with
 * no key, on any fold change).
 */
export const useFolds = (rowKey?: string) => useStore(foldStore, (s) => (rowKey === undefined ? s.writes : foldVersion(s, rowKey)));
/** The stored entry a row shows (not a queued one). */
export const eidOf = (item: any): Record<string, string> => (typeof item.entryId === "number" && !item.queued ? { "data-eid": String(item.entryId), "data-itype": item.type } : {});

/** The row's ref: the list's, and the expandos set on the node after each render. */
export function useRow<E extends HTMLElement>(rowRef: ViewProps["rowRef"], expandos: Record<string, unknown>) {
  const ref = useRef<E | null>(null);
  const cb = useRef<((n: E | null) => void) | null>(null);
  cb.current ??= (n) => { ref.current = n; rowRef(n); };
  useLayoutEffect(() => { const n = ref.current as unknown as Expando | null; if (n) Object.assign(n, expandos, { __view: true }); });
  return [ref, cb.current] as const;
}

/**
 * A DOM island that takes over a lib-built node: its class, attributes, children and expandos go to this element (a
 * React element of the same tag), rebuilt when `deps` change. `carry(old, built)` before (a code block's fold).
 */
function useAdopt<E extends HTMLElement>(build: () => HTMLElement | null, deps: unknown[], carry?: (old: E, built: HTMLElement) => void) {
  const ref = useRef<E | null>(null);
  useLayoutEffect(() => {
    const el = ref.current as (E & Record<string, unknown>) | null;
    if (!el) return;
    const x = build() as (HTMLElement & Record<string, unknown>) | null;
    if (!x) { el.replaceChildren(); return; }
    if (el.childNodes.length) carry?.(el, x);
    for (const a of [...el.attributes]) if (!x.hasAttribute(a.name)) el.removeAttribute(a.name);
    for (const a of [...x.attributes]) el.setAttribute(a.name, a.value);
    for (const k of Object.keys(x)) (el as Record<string, unknown>)[k] = x[k];
    el.replaceChildren(...x.childNodes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

/** A host place's parts after each draw of a new item (the card's toolCard, the message's userCard). */
function useHostParts(name: string, item: unknown, args: () => [HTMLElement | null, ...unknown[]], el: () => HTMLElement | null) {
  const sc = useScope(); // (a preview: none — they act on the open session)
  useLayoutEffect(() => {
    if (sc) return;
    const a = args(), e = el();
    if (a[0] && e) hostSlotDom(name, a, e);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);
}

/** A details element whose open state is `open` unless changed outside React (a hand, find): then it is kept by key. */
export function useFold(rowKey: string, open: boolean) {
  const shown = useRef(open);
  shown.current = open;
  return (e: SyntheticEvent<HTMLDetailsElement>) => {
    const d = e.currentTarget;
    if (d.open !== shown.current) setCardChoice(rowKey, d.open);
  };
}

/** A message's time (Stage 2.3c): a small <time> with the full date and time as its tooltip, or nothing. */
export function MsgTime({ at }: { at: unknown }): ReactNode {
  const d = new Date((at as number) || NaN);
  if (!Number.isFinite(d.getTime())) return null; // (toISOString throws on an out-of-range time)
  return <time className="msg-time" dateTime={d.toISOString()} title={fullTime(at)}>{msgTime(at)}</time>;
}
/** An answer's speed (Stage 2.5o: TTFT and tokens/s of its model call), every figure in the tooltip. */
function Speed({ speed }: { speed: unknown }): ReactNode {
  const v = speedView(speed), f = (speed as any)?.fast; // (Stage 10.4s, D505) the tier it was asked with
  return v ? <span className="msg-speed" title={v.title}>{v.text}{f && <> <span className="tag">{f == "ultrafast" && "Ultra "}Fast</span></>}</span> : null;
}

// ---- a user message (stored): its attachments, bubble (or the typed command), Edit / Resend and its time
function Attachments({ sid, atts }: { sid: string | null; atts: unknown[] }): ReactNode {
  const ref = useAdopt<HTMLDivElement>(() => attachmentList(document, sid, atts), [sid, JSON.stringify(atts)]);
  return <div ref={ref} />;
}
/**
 * A long message (Stage 2.5n, lib longMessage): folded to its first lines with Show more / Show less; a folded one that
 * fits after all (a wide column) shows whole, without the fade or the button (re-checked as its width changes).
 */
function UserBubble({ rowKey, text, atts = [], sid = null }: { rowKey: string; text: string; atts?: unknown[]; sid?: string | null }): ReactNode {
  useFolds(rowKey);
  const long = longMessage(text);
  const open = unfoldedText(rowKey) === text;
  const ref = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => {
    const b = ref.current;
    if (!long || open || !b || typeof ResizeObserver !== "function") return;
    const check = () => { if (b.clientHeight) setFits(b.scrollHeight <= b.clientHeight + 2); };
    const ro = new ResizeObserver(check);
    ro.observe(b);
    check();
    return () => ro.disconnect();
  }, [long, open, text]);
  // (Stage 12.4p, D639) its files' tokens drawn as the composer's, each opening its file's card
  const words = atts.some((a: any) => a && typeof a.token === "string" && text.includes(a.token)) ? <TokenText text={text} atts={atts as any[]} sid={sid} /> : text;
  if (!long) return <div className="bubble">{words}</div>;
  return <>
    <div ref={ref} className={`bubble long${open ? "" : " folded"}${!open && fits ? " fits" : ""}`}>{words}</div>
    <button type="button" className="link-btn msg-more" aria-expanded={open} hidden={!open && fits} onClick={(e) => { e.stopPropagation(); setUnfolded(rowKey, open ? null : text); }}>{t(open ? "chat.showLess" : "chat.showMore")}</button>
  </>;
}
/** A command message's fold line: "Template /name" and (Stage 12.7b, D659) "Skill a, b" for the skills it expanded. */
const cmdSummary = (c: { kind: string; name: string; skills: string[] }) => [
  ...(c.kind === "template" ? [t("cmd.expandedTemplate", { name: c.name })] : []),
  ...(c.skills.length ? [t("cmd.expandedSkill", { name: c.skills.join(", ") })] : []),
].join(" · ");
const UserView: RowView = ({ item, rowKey, rowRef }) => {
  const sid = useSid();
  useLocale();
  const atts: unknown[] = Array.isArray(item.attachments) ? item.attachments : [];
  const cmd = commandOfItem(item);
  // (Stage 12.4p) the files whose token the text holds are drawn there, not in the row above it
  const above = atts.filter((a: any) => !(a && typeof a.token === "string" && !cmd && (item.text || "").includes(a.token)));
  const [ref, cb] = useRow<HTMLDivElement>(rowRef, { __entryId: item.entryId, __text: cmd ? cmd.typed : item.text || "" });
  useHostParts("userCard", item, () => [ref.current, item], () => ref.current);
  const sc = useScope();
  const queued = !!item.queued, stored = !queued && typeof item.entryId === "number" && !sc;
  return <div ref={cb} className={queued ? "msg-user queued" : "msg-user"} data-key={rowKey} {...eidOf(item)}>
    {above.length ? <Attachments sid={sid} atts={above} /> : null}
    {/* (Stage 12.3c, D625) its job when it is not the one of the chip before (the open session's log only) */}
    <JobChips item={item} off={!!sc || queued} />
    {item.scheduled ? <div className="sched-mark"><Icon name="clock" /><span>{t("sched.mark")}</span></div> : null}
    {cmd
      ? <div className="bubble cmd-msg"><div className="cmd-typed">{cmd.typed}</div><details className="cmd-expanded"><summary>{cmdSummary(cmd)}</summary><div className="cmd-expanded-text">{item.text || ""}</div></details></div>
      : item.text || !atts.length ? <UserBubble rowKey={rowKey} text={item.text || ""} atts={atts} sid={sid} /> : null}
    {stored
      ? <div className="user-actions">
        <button type="button" className="msg-edit" title={t("resend.edit")} aria-label={t("resend.edit")}><Icon name="pencil" /></button>
        <button type="button" className="msg-resend" aria-haspopup="menu" aria-expanded="false"><Icon name="rotate-ccw" /><span>{t("resend.action")}</span></button>
        <MsgTime at={item.at} />
      </div>
      : queued ? null : <MsgTime at={item.at} />}
    {/* queued, not yet placed (a queued write: a queued message is a chip in the composer, Stage 9.9q): "Waiting" */}
    {queued ? <QueuedPart /> : null}
  </div>;
};

// ---- a note: one quiet line (also every type nobody registered: its text), its own parts only for type "note"
function Folded({ label, text, cls }: { label: string; text: string; cls: string }): ReactNode {
  // a scroll box: focusable, so a long text scrolls from the keyboard
  return <details className="summary"><summary>{label}</summary><div className={cls} tabIndex={0} role="region" aria-label={label}>{text}</div></details>;
}
export const NoteView: RowView = ({ item, rowKey, rowRef }) => {
  useLocale();
  const [, cb] = useRow<HTMLDivElement>(rowRef, { __entryId: item.entryId });
  const sc = useScope();
  const note = item.type === "note";
  // server notes carry a code (+ params): shown in the UI language; text is the server's English fallback
  const key = note && typeof item.code === "string" ? `note.${item.code}` : "";
  const I = (globalThis as any).PiaynI18n;
  const shown = key && I?.has?.(key) ? t(key, item.params || {}) : item.text;
  const title = item.at ? fullTime(item.at) : undefined;
  let body: ReactNode = shown;
  if (note && typeof item.handoff === "string" && item.handoff) body = <><div>{t("note.reset_handoff")}</div><div className="handoff">{item.handoff}</div></>;
  else if (note && typeof item.summary === "string" && item.summary) body = <><div>{shown}</div><Folded label={t("note.compaction_summary")} text={item.summary} cls="summary-text" /></>;
  else if (note && typeof item.output === "string" && item.output) body = <><div>{shown}</div><Folded label={t("note.goal_output")} text={item.output} cls="summary-text check-output" /></>;
  else if (note && item.retryable && typeof item.entryId === "number" && !sc) {
    body = <><span>{shown}</span><button type="button" className="note-retry" title={t("resend.retryMenu")} aria-haspopup="menu" aria-expanded="false"><Icon name="rotate-ccw" /><span>{t("resend.action")}</span></button></>;
  }
  // (data-code, Stage 10.1c: a model error's note hides under the run's failure card, which says its message)
  return <div ref={cb} className="note" title={title} data-key={rowKey} data-code={note && typeof item.code === "string" ? item.code : undefined} {...eidOf(item)}>{body}</div>;
};

// ---- an answer: its markdown (lib renderMarkdown through web/features/rich fillMarkdown: only changed blocks are replaced while it
// streams), and once finished Copy (its Markdown source), Fork (a stored answer that called no tools), its time and speed
const AnswerView: RowView = ({ item, rowKey, rowRef }) => {
  const sid = useSid();
  const loc = useLocale();
  const [, cb] = useRow<HTMLDivElement>(rowRef, { __entryId: item.entryId, __text: item.text });
  const sc = useScope();
  const md = useRef<HTMLDivElement & { __locale?: string }>(null);
  useLayoutEffect(() => {
    const el = md.current;
    if (!el) return;
    if (el.__locale !== loc) { el.__locale = loc; el.replaceChildren(); } // (code blocks carry translated labels)
    fillMarkdown(el, item.text || "", sid);
  }, [item.text, sid, loc]);
  const [copied, setCopied] = useState<"" | "ok" | "fail">("");
  const timer = useRef(0);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (e: SyntheticEvent) => {
    e.stopPropagation();
    const ok = await page.copyText(item.text || "");
    setCopied(ok ? "ok" : "fail");
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(""), 1500);
  };
  const forkable = !!item.forkable && typeof item.entryId === "number";
  return <div ref={cb} className={`msg-assistant${item.live ? " live" : ""}`} data-key={rowKey} {...eidOf(item)}>
    <JobChips item={item} off={!!sc} />
    <div className="md" ref={md} />
    {item.live ? null : <div className="answer-actions">
      <button type="button" className="ans-copy" title={t("answer.copy")} aria-label={t("answer.copy")} onClick={copy}>
        <Icon name={copied === "ok" ? "check" : copied === "fail" ? "alert" : "copy"} /><span>{t(copied === "ok" ? "code.copied" : copied === "fail" ? "code.copyFailed" : "code.copy")}</span>
      </button>
      {forkable && !sc ? <button type="button" className="ans-fork" aria-haspopup="menu" aria-expanded="false" title={t("fork.menu")} aria-label={t("fork.menu")}><Icon name="git-fork" /><span>{t("fork.action")}</span></button> : null}
      <MsgTime at={item.at || 0} />
      <Speed speed={item.speed} />
    </div>}
  </div>;
};

// ---- reasoning: open while it streams with nothing after it yet (item.open), folded once the answer starts, unless the
// reader toggled it; Settings > General > Thinking hides it (a root class), Keep activity folded keeps it folded
/**
 * (Stage 9.9d, D467) How long a reasoning took, as this page saw it (the server keeps no time for it): from its first
 * draw while it streams with nothing after it (item.open) to its first draw without; by session and row key. A
 * reasoning this page did not see stream (a stored one, a reload) has no seconds: its plain label.
 */
const thought = new Map<string, { start: number; secs?: number }>();
export function thoughtSecs(key: string, open: boolean, now = Date.now()): number | undefined {
  let t0 = thought.get(key);
  if (open) {
    if (!t0) thought.set(key, (t0 = { start: now }));
    if (thought.size > 2000) thought.delete(thought.keys().next().value!); // (a tab open for days: the oldest go)
    return undefined;
  }
  if (t0 && t0.secs === undefined) t0.secs = Math.max(1, Math.round((now - t0.start) / 1000));
  return t0?.secs;
}
const ThinkingView: RowView = ({ item, rowKey, rowRef }) => {
  useFolds(rowKey);
  useLocale();
  const sid = useSid();
  const secs = thoughtSecs(`${sid}\u0000${rowKey}`, !!item.open);
  const [, cb] = useRow<HTMLDetailsElement>(rowRef, { __auto: !!item.open });
  const choice = cardChoice(rowKey);
  const open = choice ?? thinkingShown(item.open, foldActivity());
  const toggle = useFold(rowKey, open);
  return <details ref={cb} className={`reasoning${item.live ? " live" : ""}`} open={open} onToggle={toggle} data-user={choice === undefined ? undefined : "1"} data-key={rowKey} {...eidOf(item)}>
    {/* (Stage 12.1t, D620) English in every language, as the tools' names; the seconds spoken in words */}
    <summary aria-label={thoughtSpoken(!!item.open, secs) || undefined}><Icon name="chevron" cls="chev" /><span>{thoughtLabel(!!item.open, secs)}</span></summary>
    <div className="reasoning-text">{item.text}</div>
  </details>;
};

// ---- a tool card: <details> folded in every state unless toggled (Stage 10.9x, D553), its preview under the row;
// summary, diff and output are separate nodes, so streaming output only rewrites the output text
function Diff({ hunks, sig }: { hunks: unknown[]; sig: string }): ReactNode {
  const ref = useAdopt<HTMLDivElement>(() => diffDom(document, hunks), [sig]);
  return <div ref={ref} />;
}
function ToolImages({ sid, item }: { sid: string | null; item: any }): ReactNode {
  const loc = useLocale();
  const ref = useAdopt<HTMLDivElement>(() => toolImages(document, sid, item), [sid, item.resultEntryId, item.images, loc]);
  return <div ref={ref} />;
}
function Target({ text, path, plain }: { text: string; path?: string; plain?: boolean }): ReactNode {
  // a path opens the viewer (web/features/rich paths.ts: the log's click and Enter / Space)
  const sc = useScope();
  if (plain) return <span className="target plain">{text}</span>;
  return path && !sc
    ? <code className="target" data-path={path} role="button" tabIndex={0} title={t("viewer.open", { path })}>{text}</code>
    : <code className="target">{text}</code>;
}
function ScriptBlock({ code, pending }: { code: string; pending: boolean }): ReactNode {
  const loc = useLocale();
  const ref = useAdopt<HTMLDivElement>(() => {
    const nb = codeBlock(document, "js", code, pending) as HTMLElement;
    nb.classList.add("script");
    const lang = nb.querySelector(".cb-lang");
    if (lang) lang.textContent = t("tool.script");
    return nb;
  }, [code, pending, loc], (old, built) => carryFold(old, built));
  return <div ref={ref} />;
}
function CallRow({ c }: { c: any }): ReactNode {
  const tool = TOOL[c.name];
  const verb = toolName(c.name);
  const status = CALL_STATUS[c.status] ? c.status : "pending";
  const word = status === "error" ? t("tool.badge.error") : t(`tool.call.${status}`);
  const d = fmtDuration(c.durationMs);
  // a read / write / edit call opens its whole path (codemode.ts callPath; the target may be cut), at a read's offset
  const path = PATH_TOOLS.has(c.name) && typeof c.path === "string" && c.path ? (c.line > 1 ? `${c.path}:${c.line}` : c.path) : undefined;
  const first = c.error ? String(c.error).split("\n")[0] : "";
  return <li className="call" data-status={status} title={`${verb} ${c.target || ""} · ${word}${c.error ? `\n${c.error}` : ""}`}>
    <div className="call-row">
      <Icon name={CALL_STATUS[status]} cls="cst" /><Icon name={tool ? tool.icon : "wrench"} cls="cti" /><span className="verb">{verb}</span><Target text={c.target || ""} path={path} />
      {d ? <span className="dur">{d}</span> : null}
      {status === "error" || status === "cancelled" ? <span className={`badge ${status === "error" ? "st-fail" : "st-q"}`}>{word}</span> : null}
    </div>
    {/* a short one-line error as is; a longer one folds behind its first line (it stays open across updates of the row) */}
    {c.error ? (first === c.error && c.error.length <= 80 ? <div className="call-err">{c.error}</div> : <details className="call-err"><summary>{first}</summary><pre>{c.error}</pre></details>) : null}
    {status === "running" && c.output && c.truncated ? <div className="call-cut">{t("tool.callCut")}</div> : null}
    {status === "running" && c.output ? <pre className="term mini">{c.output}</pre> : null}
  </li>;
}
/**
 * (Stage 10.9x, D553) A folded card's preview (lib toolPeek): its lines under the row, in the summary (a folded details
 * draws only that; a click on it opens the card). Hidden from a screen reader: the summary's name stays the row, and the
 * open card has it all. A script's calls are one line each (status, verb, target: no path link inside the summary).
 */
function Peek({ p }: { p: NonNullable<ReturnType<typeof toolPeek>> }): ReactNode {
  if (!p.calls) return <span className="tool-peek" aria-hidden="true">{p.lines!.map((l, i) => <span key={i} className="pk-line">{l}</span>)}</span>;
  return <span className="tool-peek" aria-hidden="true">
    {p.rest ? <span className="pk-line pk-more">{t("tool.peekMore", { count: p.rest })}</span> : null}
    {p.calls.map((c, i) => {
      const status = CALL_STATUS[c.status] ? c.status : "pending";
      return <span key={c.id ?? i} className="pk-line pk-call" data-status={status}><Icon name={CALL_STATUS[status]} cls="cst" /><span className="pk-verb">{toolName(c.name)}</span><span className="pk-target">{c.target || ""}</span></span>;
    })}
  </span>;
}
const ToolView: RowView = ({ item, rowKey, rowRef }) => {
  const sid = useSid();
  useFolds(rowKey);
  const loc = useLocale();
  // (Stage 13.0k) what Show full loaded goes once the "secret-masking" switch changes: the state's text again, and the button
  const rev = useStore(masking, (s) => s.rev);
  const [full, setFull] = useState<{ id: number; text: string; cut: boolean; rev: number } | null>(null);
  // (RV6 #2) arguments the server cut (argsClipped: a long string's start), loaded whole on Show full
  const [fullArgs, setFullArgs] = useState<{ key: string; args: any; rev: number } | null>(null);
  const [ref, cb] = useRow<HTMLDetailsElement>(rowRef, { __item: item });
  const body = useRef<HTMLDivElement>(null);
  useHostParts("toolCard", item, () => [ref.current, item, body.current], () => body.current);
  const choice = cardChoice(rowKey);
  const open = choice ?? toolOpen(item.status, foldActivity());
  const toggle = useFold(rowKey, open);
  // (Stage 12.1d, W10) the summary and the hunks once per item, arguments and locale (a fold or Show full draws again)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sm = useMemo(() => toolSummary(item), [item, loc]);
  const a = item.args || {};
  const path = PATH_TOOLS.has(item.name) && typeof a.path === "string" && a.path && !a.path.includes("\n") ? a.path : undefined;
  // a clipped output (the server keeps its last 8000 characters) loads in full from the result's entry (masked, ≤ 1 MiB)
  const shownFull = full && full.id === item.resultEntryId && full.rev === rev ? full : null;
  const out = shownFull ? (shownFull.cut ? `${shownFull.text}\n${t("tool.fullCut")}` : shownFull.text)
    : item.output || (item.status === "running" || item.status === "pending" || item.images > 0 ? "" : t("tool.noOutput")); // (running: its head says so)
  const canFull = !!item.truncated && typeof item.resultEntryId === "number" && !shownFull;
  const loading = useRef(false);
  const loadFull = async (): Promise<void> => {
    const id = item.resultEntryId as number, at = sid;
    if (loading.current || !at) return;
    loading.current = true;
    try {
      const r: any = await askMasked(() => api(`/api/sessions/${at}/entry/${id}`));
      if (!ref.current?.isConnected) return; // (another session opened meanwhile, or the preview closed)
      flushSync(() => setFull({ id, text: String(r.text ?? ""), cut: !!r.truncated, rev: maskRev() }));
    } catch (err: any) {
      page.notice(() => t("tool.showFullFailed", { error: requestErrorText(err.code, err.message, err.params) }));
    } finally { loading.current = false; }
  };
  const fullRef = (b: (HTMLButtonElement & { __load?: () => Promise<void> }) | null) => { if (b) b.__load = loadFull; };
  const fullBtn = canFull ? <button ref={fullRef} type="button" className="tool-full" data-entry={String(item.resultEntryId)} onClick={(e) => { e.stopPropagation(); void loadFull(); }}>{t("tool.showFull")}</button> : null;
  const callKey = `${item.entryId}:${item.id}`, whole = fullArgs && fullArgs.key === callKey && fullArgs.rev === rev ? fullArgs.args : null;
  const args = whole ?? item.args, cutArgs = !!item.argsClipped && !whole;
  // hunk headers are translated: a language switch rebuilds; an edit's real diff (item.diff) comes with its result;
  // cut arguments make none (a part of a file would read as the whole) until they come whole
  const shape = useMemo(() => (item.name === "codemode" ? null : {
    hunks: toolHunks(item.name, cutArgs ? {} : args, item.diff, item.diffMore) as unknown[],
    argsSig: loc + JSON.stringify(args ?? {}) + (typeof item.diff === "string" ? `\u0000${item.diffMore ?? 0}\u0000${item.diff}` : ""),
  }), [item, args, cutArgs, loc]);
  const term = (label?: string) => <pre className="term" hidden={out === ""} aria-label={label}>{out}</pre>;
  let inner: ReactNode;
  if (item.name === "codemode") {
    const calls: any[] = Array.isArray(item.calls) ? item.calls : [];
    // over 256 calls the server keeps the first CALL_ROWS_HEAD rows and the last ones: "N more calls not shown" in the gap
    const dropped = Number(item.callsDropped) || 0;
    const rows = dropped ? [...calls.slice(0, CALL_ROWS_HEAD), { gap: dropped }, ...calls.slice(CALL_ROWS_HEAD)] : calls;
    inner = <>
      <ScriptBlock code={typeof a.code === "string" ? a.code : ""} pending={item.status === "pending"} />
      <ol className="calls" hidden={!calls.length} aria-label={t("tool.callsLabel", { n: calls.length })}>
        {rows.map((c) => (c.gap ? <li key="gap" className="calls-more">{t("tool.callsDropped", { count: c.gap })}</li> : <CallRow key={`c:${c.id}`} c={c} />))}
      </ol>
      {fullBtn}
      {term(t("tool.output"))}
    </>;
  } else {
    const { hunks, argsSig } = shape!;
    const loadArgs = async (): Promise<void> => {
      const at = sid;
      if (loading.current || !at) return;
      loading.current = true;
      try {
        const r: any = await askMasked(() => api(`/api/sessions/${at}/entry/${item.entryId}?call=${encodeURIComponent(String(item.id))}`));
        if (!ref.current?.isConnected) return;
        flushSync(() => setFullArgs({ key: callKey, args: r.args ?? {}, rev: maskRev() }));
      } catch (err: any) {
        page.notice(() => t("tool.showFullFailed", { error: requestErrorText(err.code, err.message, err.params) }));
      } finally { loading.current = false; }
    };
    const argsBtn = cutArgs && typeof item.entryId === "number" && item.id !== undefined
      ? <button type="button" className="tool-full-args" onClick={(e) => { e.stopPropagation(); void loadArgs(); }}>{t("tool.showFull")}</button> : null;
    inner = <>
      {hunks.length ? <Diff hunks={hunks} sig={argsSig} /> : item.name === "bash" || item.name === "read" ? null : <pre className="args">{JSON.stringify(args ?? {}, null, 2)}</pre>}
      {hunks.length ? null : argsBtn}
      {item.images > 0 && typeof item.resultEntryId === "number" ? <ToolImages sid={sid} item={item} /> : null}
      {fullBtn}
      {term()}
    </>;
  }
  // (Stage 9.9d, D467) a Trace row, no card: the tool's own name (quiet; Stage 12.1t, D620: in every language, no
  // translated verb), the target (a path or a command in mono, else text), the result (the +/- counts, the lines read
  // or calls made, failed / stopped in a word, running), the chevron only on hover
  const verb = sm.verb;
  const target = item.name === "bash" ? sm.target.replace(/^\$ /, "") : sm.target;
  const live = item.status === "running" || item.status === "pending";
  // (Stage 10.9x, D553) the preview's lines (data-peek: the summary's room for them, so its height is the lines'), none
  // with Keep activity folded (the card's one line, as that setting says)
  const peek = foldActivity() ? null : toolPeek(item);
  const peekN = peek ? (peek.calls ? peek.calls.length + (peek.rest ? 1 : 0) : peek.lines!.length) : 0;
  return <details ref={cb} className={`tool tr${live ? " live" : ""}`} data-status={item.status} open={open} onToggle={toggle} data-user={choice === undefined ? undefined : "1"} data-key={rowKey} {...eidOf(item)}>
    <summary title={sm.target} data-peek={peekN || undefined} data-more={peek?.more ? "1" : undefined}>
      <span className="verb">{verb}</span><Target text={target} path={path} plain={!MONO_TARGET.has(item.name)} />
      {sm.chip ? <span className="r">{sm.chip}</span> : null}
      {sm.count && (sm.count.add || sm.count.del) ? <span className="r num count">{sm.count.add ? <span className="add">+{sm.count.add}</span> : null}{sm.count.add && sm.count.del ? " " : null}{sm.count.del ? <span className="del">−{sm.count.del}</span> : null}</span> : null}
      {sm.badge ? <span className={`r badge ${sm.tone === "danger" ? "bad st-fail" : "st-q"}`}>{sm.badge}</span> : null}
      {/* (Stage 13.0b) the working row right below says it ("Working… 0s"): the word for a screen reader only there */}
      {item.status === "running" ? <span className={item.liveBelow ? "r r-sr" : "r"}>{t("trace.running")}</span> : null}
      {/* images the tool returned (Stage 2.5m): counted on the summary, so a folded row says it has them */}
      {item.images > 0 ? <span className="img-count"><Icon name="image" /><span>{t("tool.images", { count: item.images })}</span></span> : null}
      <Icon name="chevron" cls="chev" />
      {peek ? <Peek p={peek} /> : null}
    </summary>
    <div className="tool-body" ref={body}>{inner}</div>
  </details>;
};

// ---- a tool-call group (Stage 2.5h; adapted from pi-pocket (MIT) transcript.js ActivityGroup): two or more calls in a
// row under one line with a failed and an interrupted count; open while it runs and in the newest turn (groupOpen), else
// folded; a click keeps the reader's choice. A long group draws its newest 24 steps (Stage 3.8d, groupCut) with "Show N
// earlier steps"; while it runs the drawn part follows the newest steps, a reader who scrolled up keeps the place.
const Member = ({ item, rowKey }: { item: any; rowKey: string; loc: string }): ReactNode => {
  const V = item.type === "tool" ? ToolView : ThinkingView;
  return <V item={item} rowKey={rowKey} rowRef={noRef} />;
};
const noRef = () => {};
const GroupView: RowView = ({ item, rowKey, rowRef }) => {
  useFolds(rowKey);
  const loc = useLocale();
  const [ref, cb] = useRow<HTMLDivElement>(rowRef, { __item: item });
  const open = groupOpen(item, groupChoice(rowKey), foldActivity());
  const cut = groupCut(item, isWhole(rowKey));
  const sm = groupSummary(item.members);
  const body = useRef<HTMLDivElement>(null);
  // the steps that leave the drawn part: the first that stays, where it was (browsers without scroll anchoring)
  const keep = useRef<{ n: Element; top: number } | null>(null);
  const before = useRef<string[]>([]);
  keep.current = null;
  const sc = useScope();
  const log = sc ? sc.log() : typeof document !== "undefined" ? document.getElementById("log") : null;
  if (!(sc ? sc.stick() : stores().session.getState().stick) && open && ref.current?.isConnected && body.current && log && before.current.some((k) => !cut.keys.includes(k))) {
    const want = new Set(cut.keys as string[]);
    const anchor = [...body.current.children].find((c) => want.has((c as HTMLElement).dataset.key ?? ""));
    if (anchor && anchor.getBoundingClientRect().top <= log.getBoundingClientRect().bottom) keep.current = { n: anchor, top: anchor.getBoundingClientRect().top };
  }
  before.current = cut.keys;
  useLayoutEffect(() => {
    const k = keep.current;
    if (k && log) { const d = k.n.isConnected ? k.n.getBoundingClientRect().top - k.top : 0; if (d) log.scrollTop += d; }
  });
  const whole = () => {
    flushSync(() => setWhole(rowKey));
    const first = body.current?.firstElementChild, sm2 = first?.querySelector(":scope > summary") as HTMLElement | null;
    (sm2 ?? (ref.current?.firstElementChild as HTMLElement | null))?.focus({ preventScroll: true });
  };
  return <div ref={cb} className={`tool-group${open ? " open" : ""}`} data-key={rowKey} data-live={item.live ? "1" : ""}>
    {/* (Stage 9.9d, D467) folded: one line (Stage 12.9m, D665: in words, no step count); open: the steps under one 1px guide line */}
    <button type="button" className="tool-group-head" aria-expanded={open} title={sm.text} onClick={() => setGroupChoice(rowKey, !open)}>
      <Icon name="chevron" cls="chev" /><span className="tool-group-text">{sm.text}</span>
      {sm.failed ? <span className="badge st-fail">{t("toolGroup.failed", { count: sm.failed })}</span> : null}
      {sm.interrupted ? <span className="badge st-q">{t("toolGroup.interrupted", { count: sm.interrupted })}</span> : null}
      {item.live ? <Icon name="loader" cls="st" /> : null}
    </button>
    <button type="button" className="link-btn tool-group-earlier" hidden={!cut.hidden} onClick={whole}>{cut.hidden ? t("toolGroup.earlier", { count: cut.hidden }) : ""}</button>
    <div className="tool-group-body" ref={body} hidden={!open}>
      {(cut.members as any[]).map((m, i) => <MemoMember key={cut.keys[i]} rowKey={cut.keys[i]} item={m} loc={loc} />)}
    </div>
  </div>;
};
// (Stage 12.1d, W2) drawn again when its locale or its item changed: the same object, or else its JSON once per object
// (rows.tsx json; the group's row signature made it already) — not each member stringified again on every state
const MemoMember = memo(Member, (a, b) => a.rowKey === b.rowKey && a.loc === b.loc && (a.item === b.item || json(a.item) === json(b.item)));

/** The row views of the basic types. */
export function itemView(item: any): RowView | undefined {
  switch (item?.type) {
    case "user": return UserView;
    case "note": return NoteView;
    case "assistant": return AnswerView;
    case "thinking": return ThinkingView;
    case "tool": return ToolView;
    case "group": return GroupView;
    default: return item ? moreView(item.type) : undefined;
  }
}
