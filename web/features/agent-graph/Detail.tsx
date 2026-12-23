// A Work map card's detail (Stage 12.2f, D621·D622; design 12.2 §3.4–§3.6): in the pane, in the graph's place (a
// drill-in at every width; a phone: one step more of history, Back the graph). Its head: ← Work map, ↑ ↓ (the band's
// previous and next card, in the graph's order), Close; the state pill, the id, the level, what it waits for; the
// whole title (h2); its owner (the chip, the model, the tools it may use), when the work was handed, its tool calls and
// tokens; Retry (a failed workflow node). (Stage 12.4b, D633) Only a card with no session of its own shows a detail (mine,
// a step planned for an agent not started, a workflow node not started): a card with one opens its conversation (the
// preview, D607, its feedback box at the foot: PeekFeedback.tsx) — the detail's View session is gone. Its parts (h3): the work handed (the message sent, a node's brief), the decisions (oldest
// first, each with its source: the agent's decision, a note, a report, an output, the person's answer — and "Quote in
// feedback", which gives its words to the feedback box: store quoteFeedback, the box is track E2's), what it did (an
// ol of its last tool calls: a file's +/−, a test run's counts, a commit's hash and subject; reads in a row one line,
// "read ×9"; the call that runs now in the live colour; how many came before), what changed (files, commits, the last
// tests, the files' list) and the feedback sent about it (read only: the words, to whom, sent → taken (after which
// call) → answered, the answer). Everything the server sends is text (the server masks it; no markup, no link made).
// Its data: GET /api/sessions/<parent>/work/<key> (Stage 12.2c) when it shows, then ?since=<cursor> when the card's
// state changes (its word, its linked session's last record or tool count, its feedback counts; my own node at work:
// each state of the session), one request at a time and none closer than detailPace.ms; the calls merged by id, the
// last 40 kept. GET …/feedback?key=<key> (Stage 12.2d) when it shows and when its feedback counts change. Hidden (back
// to the graph, the pane closed): no request. Esc: back to the graph (before the pane's Esc, which closes the pane).
// (Stage 12.2g, D623) At its foot the feedback box (Feedback.tsx, a lazy chunk of its own; sent: the list asks again);
// an answer in the list has "View in conversation" (this session's: the log scrolled to it; a child's: its preview);
// the answers shown are this browser's seen ones (auto.ts markAnswersSeen: the summary's count).
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { chunk } from "../../core/chunk.ts";
import { page } from "../../core/page-ref.ts";
import { api } from "../../core/api.ts";
import { useT } from "../../core/i18n.ts";
import { useLayer } from "../../core/layers.ts";
import { Icon } from "../../ui/controls.tsx";
import { fmtClock } from "../../lib/core-sessions.ts";
import { errText, fmtTokens } from "../../lib/core-models.ts";
import { agState, type MapFeedback, type MapProgress, type MapRun } from "../../lib/agent-graph.ts";
import { wfAsk } from "../workflows/ask.ts";
import { desktop, markAnswersSeen, subWide } from "./auto.ts";
import { Pill } from "./Body.tsx";
import { closeAgentMap, quoteFeedback } from "./store.ts";

/** (Stage 12.2g) The feedback box: a lazy chunk of its own. */
const FeedbackBox = lazy(() => chunk(import("./Feedback.tsx")).then((m) => ({ default: m.FeedbackBox })));

/** What the body knows of the card from the state (Body.tsx detailOf). */
export type DetailTarget = {
  /** the card's data-f key; `work`: its key on the server (todo:<id>, wf:<run>:<node>, agent:<kind>:<sid>) */
  k: string; work: string; id: string; title: string;
  /** its state's word for the class (amap-n--<w>) and as shown, its time */
  w: string; word: string; time: string; chip: ReactNode; waits: string[]; level: number;
  /** its band's card keys in the graph's order (↑ ↓) */
  order: string[];
  sid?: string; peekName?: string; peekKind?: string; p?: MapProgress; fb?: MapFeedback; mine: boolean; reopened?: number;
  /** (Stage 12.9z) who gets its feedback, by a short name (the owner's, a workflow node's id; none: mine); `unstarted`: that
   * owner has not started (no session yet, a workflow node pending) — the server refuses it, the main agent may take it;
   * (Stage 13.0a) `whole`: handed to a whole workflow, no node named (refused too: feedback_workflow_run) */
  who?: string; unstarted?: boolean; whole?: boolean;
  model?: string; toolset?: string; retry?: { run: MapRun; node: string };
};

/** The least time between two requests of a detail (ms; the linked sessions' progress comes every 3 s). Tests set it. */
export const detailPace = { ms: 3000 };
const KEEP = 40;

type Call = { id: string; at?: number; tool: string; arg?: string; state: "running" | "ok" | "error"; file?: { path: string; added: number; removed: number }; tests?: { pass: number; fail: number }; commit?: { hash: string; subject: string } };
type Decision = { kind: string; text: string; at?: number };
type Work = {
  asked?: { text: string; at?: number }; decisions: Decision[]; timeline: Call[]; earlier: number; cursor: number;
  changes: { files: { path: string; added: number; removed: number }[]; filesTotal: number; commits: { hash: string; subject: string; at?: number }[]; tests?: { pass: number; fail: number; at?: number; command: string } };
};
type Fb = { id: number; at: number; text: string; state: string; target: { kind: string; name?: string; sessionId?: string }; takenAt?: number; takenAfter?: string; answer?: { text: string; at: number; sessionId?: string; entryId?: number }; why?: string; endedAt?: number };

// ---- the server's answers read safely (text only, cut)
const n0 = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : 0);
const at0 = (v: unknown): number | undefined => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : undefined);
const s0 = (v: unknown, n: number): string => (typeof v === "string" ? v.slice(0, n) : "");
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const opt = <K extends string, V>(k: K, v: V | undefined): { [P in K]?: V } => (v === undefined || v === "" ? {} : ({ [k]: v } as { [P in K]?: V }));
const fileOf = (f: any) => (f && typeof f === "object" && typeof f.path === "string" ? { path: s0(f.path, 300), added: n0(f.added), removed: n0(f.removed) } : undefined);
function callOf(c: any): Call | undefined {
  if (!c || typeof c !== "object" || typeof c.id !== "string" || typeof c.tool !== "string") return undefined;
  const state = c.state === "running" || c.state === "error" ? c.state : "ok";
  const file = fileOf(c.file);
  return {
    id: c.id.slice(0, 200), tool: c.tool.slice(0, 64), state, ...opt("at", at0(c.at)), ...opt("arg", s0(c.arg, 300)), ...opt("file", file),
    ...(c.tests && typeof c.tests === "object" ? { tests: { pass: n0(c.tests.pass), fail: n0(c.tests.fail) } } : {}),
    ...(c.commit && typeof c.commit === "object" && typeof c.commit.hash === "string" ? { commit: { hash: s0(c.commit.hash, 40), subject: s0(c.commit.subject, 200) } } : {}),
  };
}
function workOf(x: any): Work {
  const ch = x?.changes && typeof x.changes === "object" ? x.changes : {};
  const t = ch.tests;
  return {
    ...(x?.asked && typeof x.asked.text === "string" ? { asked: { text: s0(x.asked.text, 4000), ...opt("at", at0(x.asked.at)) } } : {}),
    decisions: arr(x?.decisions).filter((d) => d && typeof d.text === "string" && d.text).map((d) => ({ kind: s0(d.kind, 20), text: s0(d.text, 2000), ...opt("at", at0(d.at)) })),
    timeline: arr(x?.timeline).map(callOf).filter((c): c is Call => !!c), earlier: n0(x?.earlier), cursor: n0(x?.cursor),
    changes: {
      files: arr(ch.files).map(fileOf).filter((f): f is NonNullable<ReturnType<typeof fileOf>> => !!f), filesTotal: n0(ch.filesTotal),
      commits: arr(ch.commits).filter((c) => c && typeof c.hash === "string").map((c) => ({ hash: s0(c.hash, 40), subject: s0(c.subject, 200), ...opt("at", at0(c.at)) })),
      ...(t && typeof t === "object" ? { tests: { pass: n0(t.pass), fail: n0(t.fail), command: s0(t.command, 300), ...opt("at", at0(t.at)) } } : {}),
    },
  };
}
function fbOf(i: any): Fb | undefined {
  if (!i || typeof i !== "object" || typeof i.text !== "string") return undefined;
  const sid = (v: unknown) => (typeof v === "string" && /^\d{1,12}$/.test(v) ? v : undefined);
  const a = i.answer && typeof i.answer.text === "string" ? { text: s0(i.answer.text, 600), at: n0(i.answer.at), ...opt("sessionId", sid(i.answer.sessionId)), ...opt("entryId", at0(i.answer.entryId)) } : undefined;
  return {
    id: n0(i.id), at: n0(i.at), text: s0(i.text, 4000), state: s0(i.state, 20), target: { kind: s0(i.target?.kind, 20), ...opt("name", s0(i.target?.name, 64)), ...opt("sessionId", sid(i.target?.sessionId)) },
    ...opt("takenAt", at0(i.takenAt)), ...opt("takenAfter", s0(i.takenAfter, 64)), ...opt("answer", a), ...opt("why", s0(i.why, 600)), ...opt("endedAt", at0(i.endedAt)),
  };
}
/** The calls of an answer merged into those shown (the same id: its newer form), the last KEEP. */
export function mergeCalls(was: readonly Call[], add: readonly Call[]): Call[] {
  const out = [...was];
  for (const c of add) { const i = out.findIndex((x) => x.id === c.id); if (i >= 0) out[i] = c; else out.push(c); }
  return out.slice(-KEEP);
}
/** Reads in a row as one line ("read ×9"; failed when one of them did). */
export function groupCalls(calls: readonly Call[]): { c: Call; n: number; args: string[] }[] {
  const out: { c: Call; n: number; args: string[] }[] = [];
  for (const c of calls) {
    const last = out[out.length - 1];
    if (last && c.tool === "read" && last.c.tool === "read" && c.state !== "running" && last.c.state !== "running") { last.n++; if (c.arg) last.args.push(c.arg); if (c.state === "error") last.c = { ...last.c, state: "error" }; continue; }
    out.push({ c, n: 1, args: c.arg ? [c.arg] : [] });
  }
  return out;
}

const clock = (ms?: number): string => (ms ? fmtClock(ms) : "");
/** A decision's source: its tag's word. */
const KIND: Record<string, string> = { decision: "ag.d.k.decision", note: "ag.d.k.note", report: "ag.d.k.report", output: "ag.d.k.output", answer: "ag.d.k.answer" };
/** A feedback's state: its word. */
const FB_STATE: Record<string, string> = { sent: "ag.d.fb.sentState", held: "ag.d.fb.heldState", answered: "ag.d.fb.answeredState", failed: "ag.d.fb.failedState", stopped: "ag.d.fb.stoppedState", withdrawn: "ag.d.fb.withdrawnState" };

export function Detail({ target, parent, state, onBack, onStep, asking }: { target: DetailTarget; parent: string; state: unknown; onBack: () => void; onStep: (k: string) => void; asking: string[] }) {
  const t = useT();
  const root = useRef<HTMLDivElement | null>(null), head = useRef<HTMLHeadingElement | null>(null);
  const wide = useSyncExternalStore(subWide, desktop, () => true);
  const [work, setWork] = useState<Work | null>(null);
  const [err, setErr] = useState("");
  const [fbs, setFbs] = useState<Fb[] | null>(null);
  const key = target.work;
  // a phone: one step of history more (Back: the graph)
  useLayer(!wide, "agent-map-detail", onBack);
  // Esc: the graph again (this listener is under the pane's, which would close the pane)
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onBack(); } };
    el.addEventListener("keydown", k);
    return () => el.removeEventListener("keydown", k);
  }, [onBack]);
  // opened: the focus on its title (a step with ↑ ↓ keeps it on the button)
  useLayoutEffect(() => { head.current?.focus({ preventScroll: true }); }, []);

  // ---- the work: one request at a time, none closer than detailPace.ms, none once hidden
  const run = useRef({ gen: 0, cursor: 0, busy: false, again: false, last: 0, timer: null as ReturnType<typeof setTimeout> | null });
  const load = () => {
    const r = run.current;
    if (!parent) return;
    if (r.busy) { r.again = true; return; }
    const wait = r.last + detailPace.ms - Date.now();
    if (wait > 0) { if (!r.timer) r.timer = setTimeout(() => { r.timer = null; load(); }, wait); return; }
    const gen = r.gen;
    r.busy = true;
    r.last = Date.now();
    api(`/api/sessions/${encodeURIComponent(parent)}/work/${encodeURIComponent(key)}${r.cursor ? `?since=${r.cursor}` : ""}`).then((x) => {
      if (gen !== r.gen) return;
      const w = workOf(x);
      setWork((was) => ({ ...w, timeline: was && r.cursor ? mergeCalls(was.timeline, w.timeline) : w.timeline.slice(-KEEP) }));
      setErr("");
      r.cursor = w.cursor || r.cursor;
    }).catch((e: any) => {
      if (gen === r.gen) setErr(errText(e?.code, e?.message, e?.params));
    }).finally(() => {
      if (gen !== r.gen) return;
      r.busy = false;
      if (r.again) { r.again = false; load(); }
    });
  };
  useEffect(() => {
    const r = run.current;
    r.gen++;
    r.cursor = 0; r.busy = false; r.again = false; r.last = 0;
    if (r.timer) { clearTimeout(r.timer); r.timer = null; }
    setWork(null); setErr("");
    load();
    return () => { r.gen++; if (r.timer) { clearTimeout(r.timer); r.timer = null; } };
  }, [key, parent]);
  // what makes it ask again: the card's state, its linked session's last record and calls, its feedback; my node at work: each state
  const states = useRef({ state, n: 0 });
  if (states.current.state !== state) states.current = { state, n: states.current.n + 1 };
  const mineAtWork = target.mine && target.w === "doing";
  const fbMark = `${target.fb?.open ?? 0}/${target.fb?.answered ?? 0}`;
  const mark = [target.w, target.p?.lastAt ?? "", target.p?.tools ?? "", fbMark, mineAtWork ? states.current.n : ""].join("|");
  const seen = useRef({ key, mark });
  useEffect(() => {
    if (seen.current.key !== key) { seen.current = { key, mark }; return; }
    if (seen.current.mark === mark) return;
    seen.current.mark = mark;
    load();
  }, [key, mark]);
  // the feedback sent about it: when it shows, when its counts change, when the box sent one (fbAsk)
  const [fbAsk, setFbAsk] = useState(0);
  // (Stage 12.2g) its answers shown: seen here
  const answered = target.fb?.answered ?? 0;
  useEffect(() => { if (parent) markAnswersSeen(parent, key, answered); }, [key, parent, answered]);
  useEffect(() => {
    if (!parent) return;
    let live = true;
    api(`/api/sessions/${encodeURIComponent(parent)}/feedback?key=${encodeURIComponent(key)}`).then((x: any) => {
      if (live) setFbs(arr(x?.items).map(fbOf).filter((i): i is Fb => !!i));
    }).catch(() => { if (live) setFbs([]); });
    return () => { live = false; };
  }, [key, parent, fbMark, fbAsk]);

  const i = target.order.indexOf(target.k), prev = i > 0 ? target.order[i - 1] : undefined, next = i >= 0 ? target.order[i + 1] : undefined;
  const p = target.p;
  const groups = useMemo(() => (work ? groupCalls(work.timeline) : []), [work]);
  const ch = work?.changes;
  const added = ch ? ch.files.reduce((a, f) => a + f.added, 0) : 0, removed = ch ? ch.files.reduce((a, f) => a + f.removed, 0) : 0;
  const owner = [target.model, target.toolset, work?.asked?.at ? t("ag.d.askedAt", { time: clock(work.asked.at) }) : "", p?.tools ? t("ag.d.tools", { count: p.tools }) : "", p?.tokens ? t("ag.d.tokens", { n: fmtTokens(p.tokens) }) : ""].filter(Boolean);
  const retry = target.retry;
  return (
    <div className="amap-d" ref={root} data-detail={target.k}>
      <div className="amap-head amap-d-nav">
        <button type="button" className="amap-d-back" onClick={onBack} aria-label={t("ag.d.backTitle")}><Icon name="arrow-left" /><span>{t("ag.title")}</span></button>
        <span className="amap-d-gap" />
        <button type="button" className="icon-btn amap-d-prev" disabled={!prev} aria-label={t("ag.d.prev")} title={t("ag.d.prev")} onClick={() => prev && onStep(prev)}><Icon name="arrow-up" /></button>
        <button type="button" className="icon-btn amap-d-next" disabled={!next} aria-label={t("ag.d.next")} title={t("ag.d.next")} onClick={() => next && onStep(next)}><Icon name="arrow-down" /></button>
        <button type="button" className="icon-btn amap-x" aria-label={t("ag.close")} title={t("ag.close")} onClick={() => closeAgentMap(true)}><Icon name="x" /></button>
      </div>
      <div className="amap-body amap-d-body">
        <header className={`amap-d-top amap-n--${agState(target.w)}`}>
          <p className="amap-d-l1">
            <Pill w={target.w} word={target.word} time={target.time} words />
            {target.id ? <span className="amap-id">{target.id}</span> : null}
            {target.level ? <span>{t("ag.wave", { n: target.level })}</span> : null}
            {target.waits.length ? <span>{t("ag.needs", { ids: target.waits.join(", ") })}</span> : null}
            {target.reopened ? <span>{t("ag.b.reopened", { count: target.reopened })}</span> : null}
          </p>
          <h2 className="amap-d-h" tabIndex={-1} ref={head}>{target.title}</h2>
          <p className="amap-d-who">{target.chip}{owner.map((x, j) => <span key={j}>{x}</span>)}</p>
          {retry ? (
            <p className="amap-d-acts">
              {retry ? <button className="chip-btn amap-retry" type="button" disabled={asking.includes(retry.run.id) || asking.includes(`${retry.run.id}/${retry.node}`)} onClick={() => void wfAsk(retry.run, "retry", [retry.node])}>{t("wf.retry")}</button> : null}
            </p>
          ) : null}
        </header>
        {err ? <p className="amap-d-err" role="alert">{err}</p> : !work ? <p className="amap-d-wait">{t("ag.d.loading")}</p> : null}
        {work?.asked ? (
          <section className="amap-d-s" data-part="asked">
            <h3>{t("ag.d.asked")}{work.asked.at ? <span className="amap-d-n">{clock(work.asked.at)}</span> : null}</h3>
            <p className="amap-d-box amap-d-pre">{work.asked.text}</p>
          </section>
        ) : null}
        {work?.decisions.length ? (
          <section className="amap-d-s" data-part="decisions">
            <h3>{t("ag.d.decisions")}<span className="amap-d-n">{work.decisions.length}</span></h3>
            <ul className="amap-d-list">
              {work.decisions.map((d, j) => (
                <li className="amap-d-box amap-d-dec" key={j}>
                  <span className="amap-d-meta"><span className={`amap-d-tag amap-d-tag--${KIND[d.kind] ? d.kind : "note"}`}>{t(KIND[d.kind] ?? KIND.note!)}</span>{d.at ? <span>{clock(d.at)}</span> : null}
                    <button type="button" className="amap-d-quote" onClick={() => quoteFeedback(key, d.text)}>{t("ag.d.quote")}</button></span>
                  <span className="amap-d-pre">{d.text}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {work ? (
          <section className="amap-d-s" data-part="timeline">
            <h3>{t("ag.d.timeline")}</h3>
            {groups.length ? (
              <ol className="amap-d-tl">
                {groups.map(({ c, n, args }) => (
                  <li key={c.id} className={`amap-d-call amap-d-call--${c.state}`} title={args.length > 1 ? args.join("\n") : undefined}>
                    <span className="amap-d-at">{clock(c.at)}</span>
                    <span className="amap-d-tool">{n > 1 ? t("ag.d.times", { tool: c.tool, count: n }) : c.tool}</span>
                    <span className="amap-d-arg">{n > 1 ? args[args.length - 1] || "" : c.file?.path || c.arg || ""}</span>
                    <span className="amap-d-res">{[
                      c.file ? `+${c.file.added} −${c.file.removed}` : "",
                      c.tests ? t("ag.b.tests", { pass: c.tests.pass, fail: c.tests.fail }) : "",
                      c.commit ? `${c.commit.hash.slice(0, 8)} ${c.commit.subject}` : "",
                      c.state === "error" && !c.tests ? "✕" : "",
                    ].filter(Boolean).join(" · ")}</span>
                  </li>
                ))}
              </ol>
            ) : <p className="amap-d-none">{t("ag.d.noCalls")}</p>}
            {work.earlier ? <p className="amap-d-more">{t("ag.d.earlier", { count: work.earlier })}</p> : null}
          </section>
        ) : null}
        {ch && (ch.filesTotal || ch.commits.length || ch.tests) ? (
          <section className="amap-d-s" data-part="changes">
            <h3>{t("ag.d.changes")}</h3>
            <p className="amap-d-stats">
              {ch.filesTotal ? <span className="amap-d-stat"><b>{t("ag.b.files", { count: ch.filesTotal })}</b><span>+{added} −{removed}</span></span> : null}
              {ch.commits.length ? <span className="amap-d-stat"><b>{t("ag.b.commits", { count: ch.commits.length })}</b><span>{ch.commits[ch.commits.length - 1]!.hash.slice(0, 8)}</span></span> : null}
              {ch.tests ? <span className={ch.tests.fail ? "amap-d-stat amap-d-stat--bad" : "amap-d-stat"} title={ch.tests.command}><b>{t("ag.b.tests", { pass: ch.tests.pass, fail: ch.tests.fail })}</b><span>{clock(ch.tests.at)}</span></span> : null}
            </p>
            {ch.files.length ? <ul className="amap-d-files">{ch.files.map((f) => <li key={f.path}><span className="amap-d-arg">{f.path}</span><span className="amap-d-res">+{f.added} −{f.removed}</span></li>)}</ul> : null}
            {ch.commits.length ? <ul className="amap-d-files">{ch.commits.map((c) => <li key={c.hash}><span className="amap-id">{c.hash.slice(0, 8)}</span><span className="amap-d-arg">{c.subject}</span></li>)}</ul> : null}
          </section>
        ) : null}
        {fbs?.length ? (
          <section className="amap-d-s" data-part="feedback">
            <h3>{t("ag.d.feedback")}<span className="amap-d-n">{fbs.length}</span></h3>
            <ul className="amap-d-list">
              {fbs.map((f) => (
                <li className={`amap-d-box amap-d-fb amap-d-fb--${FB_STATE[f.state] ? f.state : "sent"}`} key={f.id}>
                  <span className="amap-d-pre">{f.text}</span>
                  <span className="amap-d-meta">
                    <span>{f.target.kind === "me" ? t("todo.byMe") : f.target.name || ""}</span>
                    <span>{t("ag.d.fb.sent", { time: clock(f.at) })}</span>
                    {f.takenAt ? <span>{f.takenAfter ? t("ag.d.fb.takenAfter", { time: clock(f.takenAt), tool: f.takenAfter }) : t("ag.d.fb.taken", { time: clock(f.takenAt) })}</span> : null}
                    <span className="amap-d-fbst">{t(FB_STATE[f.state] ?? FB_STATE.sent!)}</span>
                  </span>
                  {f.answer ? <span className="amap-d-ans amap-d-pre">{f.answer.text}</span> : f.why ? <span className="amap-d-why">{f.why}</span> : null}
                  {f.answer?.sessionId ? <ViewAnswer parent={parent} sid={f.answer.sessionId} entry={f.answer.entryId} name={f.target.name || target.peekName || ""} kind={f.target.kind} /> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      <Suspense fallback={null}>
        <FeedbackBox target={target} parent={parent} onSent={() => setFbAsk((n) => n + 1)} />
      </Suspense>
    </div>
  );
}

/** (Stage 12.2g) An answer's "View in conversation": this session's — the log at its entry (a phone: the map screen closes first); a child's — its preview (data-peek). */
function ViewAnswer({ parent, sid, entry, name, kind }: { parent: string; sid: string; entry?: number; name: string; kind: string }) {
  const t = useT();
  if (sid !== parent) return <a className="amap-d-view" href={`#${sid}`} data-peek={sid} data-peek-name={name || undefined} data-peek-kind={kind === "team" || kind === "workflow" ? kind : "subagent"}>{t("ag.f.view")}</a>;
  const go = () => {
    if (!desktop()) closeAgentMap();
    if (entry) page.groupReveal?.(entry);
    requestAnimationFrame(() => {
      const n = entry ? document.querySelector<HTMLElement>(`#log [data-eid="${entry}"]`) : null;
      // (Stage 12.3v) a landing: a scroll with no hand in the log is the reader's only as one (web/features/transcript/scroll.ts)
      const land = () => { if (n) n.scrollIntoView({ block: "center" }); else document.getElementById("log")?.lastElementChild?.scrollIntoView?.({ block: "end" }); };
      if (page.has("landLog")) page.landLog(land); else land();
    });
  };
  return <button type="button" className="amap-d-view" onClick={go}>{t("ag.f.view")}</button>;
}
