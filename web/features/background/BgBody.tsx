// The background tasks panel's inside (Stage 3.9v, D180; adapted from pi-pocket (MIT) 0.24.0–0.26.0; React since Stage
// 8.2l — this file is its lazy chunk). "This session" lists the session's tasks (command, how it stands, exit code, when
// it started, how long it ran, pid) each with Stop while it runs; "Running now" lists every session's running tasks (a
// tap opens that session's task). Choosing a task shows its output live: the end of it first, then its `bg-output`
// pieces (lib bgMerge by byte offsets; a gap is read again), kept to BG_VIEW_MAX characters; the view follows the end
// unless the reader scrolled up ("Jump to end" brings it back); Copy copies what it shows. On a phone the list and the
// output take the whole panel in turn (Back). Times tick each second. Server strings go in as text only.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { bg, bgLoadOutput, bgShow, closeBg, focusClose, openBg, panel, type Task } from "./store.ts";
import { bgStop } from "./requests.ts";
import { page } from "../../core/page-ref.ts";
import { BG_VIEW_MAX, bgBadge, bgRan } from "../../lib/background.ts";
import { relTime, sessionTitle } from "../../lib/core-sessions.ts";
import { openAgyRun } from "../antigravity/open.ts";

const phone = () => typeof matchMedia === "function" && matchMedia("(max-width: 699px)").matches;
const running = (task: Task) => task.status === "running" || task.status === "starting";

function meta(task: Task, all: boolean, t: (k: string, p?: Record<string, unknown>) => string): string {
  const b = bgBadge(task), parts = [t(b.key, b.params)];
  if (task.startedAt) parts.push(t("bg.started", { time: relTime(task.startedAt) }));
  parts.push(t(running(task) ? "bg.runningFor" : "bg.ranFor", { time: bgRan(task) }));
  if (task.pid && running(task)) parts.push(`pid ${task.pid}`);
  if (all) { const s = (page.knownSessions() ?? []).find((x) => x.id === task.sessionId); parts.push(s ? sessionTitle(s.title) : `#${task.sessionId}`); }
  return parts.join(" · ");
}

function choose(task: Task): void {
  const p = panel.getState();
  if (!p.open) return;
  if (p.view === "all") { openBg("session", task.sessionId, task.id); return; }
  panel.setState((x) => ({ selected: task.id, buf: null, follow: true, draw: { n: x.draw.n + 1, full: true } }));
  void bgLoadOutput();
  if (phone()) requestAnimationFrame(() => document.getElementById("bg-pre")?.focus({ preventScroll: true }));
}

/** (Stage 12.4a, D631) A row's preview: the last two lines of `text` that say something (a line a carriage return
 *  rewrote as it shows last), each at most 300 characters (the row cuts it with …). */
export function bgPreviewLines(text = ""): string[] {
  const out: string[] = [];
  for (const raw of text.split("\n").reverse()) {
    const l = raw.split("\r").filter((x) => x.trim()).pop() ?? "";
    if (l.trim()) out.unshift(l.trimEnd().slice(0, 300));
    if (out.length >= 2) break;
  }
  return out;
}

function Row({ task, all, selected }: { task: Task; all: boolean; selected: boolean }) {
  const t = useT();
  const b = bgBadge(task);
  const p = useStore(panel, (x) => x);
  const tail = bgPreviewLines(p.tails?.[task.id]);
  const stop = useRef<HTMLButtonElement>(null);
  return (
    <div className="bg-row" data-tone={b.tone} data-selected={selected ? "1" : undefined}>
      <button className="bg-row-main" type="button" data-bg-key={`open:${task.id}`} aria-pressed={selected ? "true" : "false"} onClick={() => choose(task)}>
        <span className="bg-dot" />
        <span className="bg-row-text"><code className="bg-row-cmd" title={task.command || ""}>{task.command || ""}</code><span className="bg-row-meta">{meta(task, all, t)}</span>
          {tail.length ? <span className="bg-row-tail">{tail.map((l, i) => <span key={i}>{l}</span>)}</span> : null}</span>
      </button>
      {task.kind === "antigravity" ? (
        <button className="btn btn-outline btn-sm bg-agy-open" type="button" data-bg-key={`agy:${task.id}`} onClick={() => openAgyRun(String((all ? task.sessionId : p.sid) ?? ""), task.id)}><span>{t("agy.run.open")}</span></button>
      ) : null}
      {running(task) ? (
        <button ref={stop} className="btn btn-outline btn-sm bg-stop" type="button" data-bg-key={`stop:${task.id}`} aria-label={t("bg.stopTitle", { command: task.command || task.id })}
          onClick={() => void bgStop(all ? task.sessionId : p.sid, task.id, stop.current)}><Icon name="square" /><span>{t("bg.stop")}</span></button>
      ) : null}
    </div>
  );
}

/** The output view: its head (command, meta, Copy, Stop), "trimmed", the text, Jump to end. */
function Output({ sel }: { sel: Task | null }) {
  const t = useT();
  const p = useStore(panel, (x) => x);
  const pre = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = useRef<HTMLButtonElement>(null);
  const buf = p.buf;
  // the end kept in view while following
  useLayoutEffect(() => { if (p.follow && pre.current) pre.current.scrollTop = pre.current.scrollHeight; }, [buf, p.follow, sel?.id]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onScroll = () => {
    const n = pre.current;
    if (!n) return;
    const f = n.scrollTop + n.clientHeight >= n.scrollHeight - 24;
    if (f !== panel.getState().follow) panel.setState({ follow: f });
  };
  const copy = async () => {
    const b = panel.getState().buf;
    if (!b) return;
    const ok = await (page.copyText(b.text) ?? Promise.resolve(false));
    setCopied(ok ? "code.copied" : "code.copyFailed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), 1500);
  };
  const back = () => {
    flushSync(() => panel.setState({ selected: null, buf: null }));
    (document.querySelector("#bg-list .bg-row-main") as HTMLElement | null)?.focus();
  };
  return (
    <div id="bg-out" className="bg-out" hidden={!sel} data-tone={sel ? bgBadge(sel).tone : undefined}>
      <div className="bg-out-head">
        <button className="icon-btn bg-back" type="button" aria-label={t("bg.back")} title={t("bg.back")} onClick={back}><Icon name="arrow-left" /></button>
        <div className="bg-out-title"><code className="bg-out-cmd" title={sel?.command || ""}>{sel?.command || ""}</code><span className="bg-out-meta">{sel ? meta(sel, false, t) : ""}</span></div>
        <button className="btn btn-outline btn-sm bg-copy" type="button" onClick={() => void copy()}><Icon name="copy" /><span>{t(copied ?? "code.copy")}</span></button>
        <button ref={stop} id="bg-out-stop" className="btn btn-outline btn-sm bg-stop" type="button" hidden={!(sel && running(sel))} aria-label={sel ? t("bg.stopTitle", { command: sel.command || sel.id }) : undefined}
          onClick={() => { const q = panel.getState(); if (q.selected) void bgStop(q.sid, q.selected, stop.current); }}><Icon name="square" /><span>{t("bg.stop")}</span></button>
      </div>
      <p className="bg-trim" hidden={!(buf && buf.trimmed)}>{buf && buf.trimmed ? t("bg.trimmed", { kb: Math.round(BG_VIEW_MAX / 1024) }) : ""}</p>
      <pre ref={pre} id="bg-pre" className="term bg-pre" tabIndex={0} aria-label={t("bg.output")} onScroll={onScroll}>
        {!buf ? <span className="bg-wait">{t("bg.loading")}</span> : buf.text ? buf.text : <span className="bg-wait">{t("bg.noOutput")}</span>}
      </pre>
      <button id="bg-jump" className="btn btn-sm bg-jump" type="button" hidden={p.follow} onClick={() => { panel.setState({ follow: true }); if (pre.current) pre.current.scrollTop = pre.current.scrollHeight; }}><Icon name="arrow-down" /><span>{t("bg.jump")}</span></button>
    </div>
  );
}

export default function BgBody() {
  const t = useT();
  useNow(); // (times: started, ran for)
  const p = useStore(panel, (x) => x);
  const info = useStore(bg, (d) => d.info);
  const current = page.currentSession() || "";
  const view = !current && p.view === "session" ? "all" : p.view;
  let sel = view === "session" && p.selected ? (p.tasks || []).find((x) => x.id === p.selected) || null : null;
  // the chosen task left the session's list (a refresh without it): the list again
  if (view === "session" && p.selected && !sel && p.tasks.length) { sel = null; queueMicrotask(() => panel.setState({ selected: null, buf: null })); }
  useLayoutEffect(() => {
    const box = document.getElementById("bg-panel");
    if (box) box.dataset.detail = sel ? "1" : "";
  });
  useLayoutEffect(() => {
    if (!focusClose.next) return;
    focusClose.next = false;
    document.getElementById("bg-close")?.focus();
  });
  const rows = view === "all" ? p.all : [...(p.tasks || [])];
  return (
    <>
      <div className="bg-head">
        <h2 id="bg-title" className="cf-title bg-title"><Icon name="terminal" /><span className="bg-title-text">{t("bg.title")}</span></h2>
        <div className="seg bg-tabs" role="group" aria-label={t("bg.views")}>
          {(["session", "all"] as const).map((v) => (
            <button key={v} className="seg-btn" type="button" data-bg-view={v} aria-pressed={view === v ? "true" : "false"} disabled={v === "session" && !current} onClick={() => bgShow(v)}>{t(v === "all" ? "bg.viewAll" : "bg.viewSession")}</button>
          ))}
        </div>
        <button id="bg-close" className="icon-btn bg-close" type="button" aria-label={t("bg.close")} title={t("bg.close")} onClick={() => closeBg(true)}><Icon name="x" /></button>
      </div>
      <div className="bg-body">
        <div id="bg-list" className="bg-list">
          {view === "session" && info.enabled === false ? <p className="bg-empty">{t("bg.off")}</p> : null}
          {!rows.length ? <p className="bg-empty">{t(view === "all" ? "bg.noneRunning" : "bg.none")}</p> : null}
          {rows.map((task) => <Row key={`${task.sessionId ?? ""}:${task.id}`} task={task} all={view === "all"} selected={task.id === p.selected && view === "session"} />)}
        </div>
        <Output sel={sel} />
      </div>
      <p id="bg-msg" className="bg-msg" role="status">{p.msg}</p>
    </>
  );
}
