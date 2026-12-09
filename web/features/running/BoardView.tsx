// The board view (Stage 10.0c, D470; design 9.8 F10·F11, mock d3): a lazy chunk with running.css. The sidebar's
// "List | Board" (Host.tsx BoardToggle, place side.toggle) shows it in the main place (main.board) over the log; the
// sidebar is its filter (BoardFilter: the projects with their counts, the linked sessions shown or not, the scheduled
// messages). Four columns, a hairline between them:
//   Waiting for you  a question (a card: its primary button opens the session at its Ask card), a failed run (a card:
//                    its reason), a failed or stalled subagent, a provider's limit (rows)
//   Running          busy (not on a limit) or its linked sessions work, each row with a mini log under it (GET
//                    /api/running, asked while the board shows: 5 s while one works, else 15 s; none while the browser
//                    tab is hidden). (Stage 10.8i, D536, U1) The row's second line its message; under it its newest
//                    three steps (verb, target, result: steps.ts; a linked row's working children's, by name; none
//                    yet: what it does now) and one meta line (the plan's n/m, turns, tool calls, agents, workflows).
//   Review           (Q3) ended, not read in this browser, uncommitted changes in its folder: GET /api/sessions/<id>/
//                    changes for the newest UNREAD_ASK such sessions (once per ended run); a card with +/- and "Review
//                    changes" (the session and its Changes tab)
//   Done             the rest, the newest first, a date on each row (at most DONE_ROWS; "All n sessions": the list)
// A row's title is a link with data-peek (D320: a plain click previews it). The head's "Details" opens the Running now
// modal (#rn-board: the timeline and the subagents board stay, Q2).
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { useT, t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { fmtClock, projectColor, projectLabel, rowStatus, sessionProject, sessionTitle, relTime } from "../../lib/core-sessions.ts";
import { priorityNeed, priorityStalledText } from "../../lib/priority.ts";
import { runningView } from "../../lib/running.ts";
import { subagentNowText } from "../../lib/subagents.ts";
import { metaLine, stepResult, stepVerb, stepsView, type Step, type Steps } from "./steps.ts";
import { openChanges } from "../changes/store.ts";
import { bvStore, openRunning, showBoardView } from "./store.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";

// (Stage 10.1c, mock d3) a question's and a failed run's cards are the home's, from its own chunk with css-home (a static
// import would make one chunk of both features: the home's rules would go to the first stylesheet, +0.7 KB)
const AskBox = lazyPart(() => withCss("home", import("../home/Home.tsx")).then((m) => m.AskBox));
const FailCard = lazyPart(() => withCss("home", import("../home/Home.tsx")).then((m) => m.FailCard));

/** How many ended, unread sessions have their changes asked for; how many rows Done shows. */
export const UNREAD_ASK = 8, DONE_ROWS = 30;
type Ch = { files: number; added: number; removed: number };
/** Changes asked: "<id>:<endedAt>" -> the answer (null: on its way or failed). */
const asked = new Map<string, Ch | null>();
const chStore = { n: 0, subs: new Set<() => void>() };
const bump = () => { chStore.n++; for (const f of chStore.subs) f(); };
function askChanges(id: string, at: number): void {
  const k = `${id}:${at}`;
  if (asked.has(k)) return;
  asked.set(k, null);
  void api(`/api/sessions/${encodeURIComponent(id)}/changes`).then((c: any) => {
    const files = Array.isArray(c?.files) ? c.files : [];
    asked.set(k, { files: files.length + (Number(c?.more) || 0), added: files.reduce((n: number, f: any) => n + (Number(f.added) || 0), 0), removed: files.reduce((n: number, f: any) => n + (Number(f.removed) || 0), 0) });
    bump();
  }, () => {});
}
const changesOf = (s: any): Ch | null => asked.get(`${s.id}:${s.endedAt}`) ?? null;

// ---- GET /api/running while the board shows (the Running column's mini logs, the filter's schedules)
const run: { view: any; steps: Map<string, Steps>; subs: Set<() => void> } = { view: null, steps: new Map(), subs: new Set() };
function useRunning(): any {
  const [, draw] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | 0 = 0, live = true;
    const f = () => draw((n) => n + 1);
    run.subs.add(f);
    const ask = async () => {
      timer = 0;
      if (!document.hidden) {
        try { const raw = await api("/api/running"); run.view = runningView(raw); run.steps = stepsView(raw); } catch {}
        if (!live) return;
        for (const g of run.subs) g();
      }
      if (live) timer = setTimeout(ask, run.view && run.view.sessions.some((s: any) => s.busy || s.linked) ? 5000 : 15000);
    };
    void ask();
    return () => { live = false; run.subs.delete(f); clearTimeout(timer || undefined); };
  }, []);
  return run.view;
}

/** The rows the board looks at: the active list's, not archived; the filter's project; linked sessions or not. */
function boardRows(): any[] {
  const l = stores().list.getState(), f = bvStore.getState();
  return (l.sessions as any[]).filter((s) => s && s.id && !s.archived && (!f.project || sessionProject(s) === f.project) && (f.expand || !(s.link && s.link.sessionId)));
}
type Cols = { needs: any[]; running: any[]; review: any[]; done: any[] };
function columns(rows: any[]): Cols {
  const l = stores().list.getState();
  const c: Cols = { needs: [], running: [], review: [], done: [] };
  const unread: any[] = [];
  for (const s of rows) {
    if (priorityNeed(s) || (s.busy && s.limited)) c.needs.push(s);
    else if (s.busy || s.linkedBusy) c.running.push(s);
    else if (rowStatus(s, l.seen, l.since, l.marked) === "unread" && typeof s.endedAt === "number") unread.push(s);
    else c.done.push(s);
  }
  const rank: Record<string, number> = { ask: 0, failed: 1, agents: 2, stalled: 3, "": 4 };
  c.needs.sort((a, b) => rank[priorityNeed(a)]! - rank[priorityNeed(b)]! || (b.updatedAt || 0) - (a.updatedAt || 0));
  unread.sort((a, b) => b.endedAt - a.endedAt);
  unread.forEach((s, i) => { if (i < UNREAD_ASK) askChanges(s.id, s.endedAt); const ch = changesOf(s); (ch && ch.files ? c.review : c.done).push(s); });
  c.done.sort((a, b) => (b.endedAt || b.updatedAt || 0) - (a.endedAt || a.updatedAt || 0));
  return c;
}

const projectOf = (s: any) => stores().list.getState().projects.find((p: any) => p.id === sessionProject(s));
/** A project's dot: its color, its name for a screen reader and the tooltip. */
function Dot({ s }: { s: any }): ReactNode {
  const p = projectOf(s);
  return p ? <i className="bv-pd" data-color={projectColor(p)} role="img" aria-label={projectLabel(p)} title={projectLabel(p)} /> : <i className="bv-pd" aria-hidden="true" />;
}
/** A session's title as a link: a plain click previews it (peek, D320); the card's buttons open it. */
const Title = ({ s }: { s: any }) => <a className="bv-t" href={`#${s.id}`} data-peek={s.id} data-peek-name={sessionTitle(s.title)} data-peek-kind="session">{sessionTitle(s.title)}</a>;
function open(s: any, changes = false): void {
  page.leaveSettings();
  page.openSession(s.id, sessionTitle(s.title));
  showBoardView(false);
  if (changes) openChanges(s.id);
}
/** A Done row's date: today its time, yesterday, then the day. */
function doneDate(ms: number, now: number): string {
  const day = (x: number) => { const d = new Date(x); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const d = Math.round((day(now) - day(ms)) / 86_400_000);
  if (d <= 0) return fmtClock(ms);
  if (d === 1) return t("group.yesterday");
  const I = (globalThis as any).PiaynI18n;
  try { return I && I.dateTime ? I.dateTime(new Date(ms), { month: "short", day: "numeric" }) : new Date(ms).toLocaleDateString(); } catch { return ""; }
}

function Card({ s, kind, body, extra, act }: { s: any; kind: string; body: string; extra?: ReactNode; act: ReactNode }): ReactNode {
  return (
    <div className="bv-card" data-kind={kind} data-id={s.id}>
      <div className="bv-card-b">
        <div className="bv-card-h"><Dot s={s} /><Title s={s} /><span className="bv-tm">{relTime(s.updatedAt || s.endedAt)}</span></div>
        <p className="bv-p">{body}</p>
        {extra}
      </div>
      <div className="card-f">{act}</div>
    </div>
  );
}
function Row({ s, line, end, children, full }: { s: any; line: string; end?: ReactNode; children?: ReactNode; full?: boolean }): ReactNode {
  return (
    <div className="bv-li" data-id={s.id}>
      <Dot s={s} />
      <span className="bv-main"><Title s={s} /><span className="bv-s2" title={full ? line : undefined}>{line}</span></span>
      {end ? <span className="bv-end">{end}</span> : null}
      {children}
    </div>
  );
}

/** (Stage 10.8i, D536) A step's line: (a child's name,) the verb, the target, the result (a failure .st-fail; an edit's +/−). */
function StepLine({ st, name }: { st: Step; name?: string }): ReactNode {
  const verb = stepVerb(st), r = stepResult(st);
  return (
    <div className="bv-step" role="listitem" data-s={st.s} aria-label={[name, verb, st.arg].filter(Boolean).join(" ") + (r.title || r.text ? `, ${r.title || r.text}` : "")}>
      {name ? <span className="bv-sa" aria-hidden="true">{name}</span> : null}
      <span className="bv-sv" aria-hidden="true">{verb}</span>
      <code className="bv-so" aria-hidden="true" title={st.arg || undefined}>{st.arg}</code>
      {r.tone === "diff"
        ? <span className="bv-sr" aria-hidden="true"><span className="bv-add">+{st.add ?? 0}</span> <span className="bv-del">−{st.del ?? 0}</span></span>
        : r.text ? <span className={r.tone === "fail" ? "bv-sr st-fail" : "bv-sr"} aria-hidden="true" title={r.title || undefined}>{r.text}</span> : null}
    </div>
  );
}
/**
 * A running session's mini log (from GET /api/running's row; nothing before it came): its steps (a busy row's newest
 * three; a linked row's working children's newest, by name; none yet: what it does now, running), then the meta line.
 */
function MiniLog({ r, st }: { r: any; st?: Steps }): ReactNode {
  if (!r) return null;
  const p = r.progress, meta = metaLine(r);
  const lines: ReactNode[] = st ? [...st.steps.map((x, i) => <StepLine key={`s${i}`} st={x} />), ...st.agentSteps.map((a, i) => <StepLine key={`a${i}`} st={a.step} name={a.name} />)] : [];
  if (!lines.length && p && p.now) lines.push(<div className="bv-step" role="listitem" data-s="run" key="now"><span className="bv-sv">{t("board.v.now")}</span><span className="bv-so bv-now">{subagentNowText(p.now)}</span><span className="bv-sr">{t("trace.running")}</span></div>);
  if (!lines.length && !meta) return null;
  return (
    <div className="bv-mini">
      {lines.length ? <div className="bv-steps" role="list" aria-label={t("board.r.steps")}>{lines}</div> : null}
      {meta ? <div className="bv-meta">{meta}</div> : null}
    </div>
  );
}

export function BoardView(): ReactNode {
  const t = useT();
  useStore(stores().list, (s) => s);
  const f = useStore(bvStore, (s) => s);
  const [, draw] = useState(0);
  // (an answer that came between the drawing and this effect: drawn again once)
  useEffect(() => { const g = () => draw((n) => n + 1); chStore.subs.add(g); g(); return () => { chStore.subs.delete(g); }; }, []);
  const view = useRunning();
  const now = Date.now();
  const rows = boardRows(), c = columns(rows);
  const byId = new Map(((view && view.sessions) || []).map((r: any) => [r.id, r]));
  const p = f.project ? stores().list.getState().projects.find((x: any) => x.id === f.project) : null;
  const head = (col: string, n: number) => <h2 className="bv-h2">{t(`board.col.${col}`)}{n ? <span className="bv-n">{String(n)}</span> : null}</h2>;
  const needLine = (s: any) => (s.busy && s.limited && !priorityNeed(s) ? t("board.limited") : Array.isArray(s.failedAgents) && s.failedAgents.length ? t("priority.agents", { names: s.failedAgents.join(", "), count: s.failedAgents.length }) : priorityStalledText(s));
  return (
    <section className="bv-view" id="board-view" aria-labelledby="bv-h">
      <header className="bv-top">
        <h1 className="bv-h1" id="bv-h">{t("board.title")}</h1>
        <span className="bv-scope">{p ? projectLabel(p) : t("board.allProjects")}</span>
        <button className="btn bv-more" id="bv-more" type="button" aria-haspopup="dialog" onClick={() => openRunning()}>{t("board.details")}</button>
      </header>
      <div className="bv-cols">
        <div className="bv-col" data-col="needs">
          {head("needs", c.needs.length)}
          {/* (Stage 10.1c, R100 small 10) nothing waits: one quiet line (no session yet: that) */}
          {c.needs.length ? null : <p className="bv-quiet">{t(rows.length ? "home.quiet" : "board.empty")}</p>}
          {c.needs.map((s) => priorityNeed(s) === "ask"
            ? <AskBox key={s.id} s={s} p={projectOf(s)} sig={String(s.updatedAt)} brief />
            : priorityNeed(s) === "failed"
              ? <FailCard key={s.id} s={s} p={projectOf(s)} brief />
              : <Row key={s.id} s={s} line={needLine(s)} end={<button className="btn" type="button" onClick={() => open(s)}>{t("board.open")}</button>} />)}
        </div>
        <div className="bv-col" data-col="running">
          {head("running", c.running.length)}
          {c.running.map((s) => {
            const r: any = byId.get(s.id);
            const since = r && r.progress && r.progress.since ? relTime(r.progress.since) : "";
            // (Stage 10.8i, U1) the row's second line: the message its run works on ("Working" before it came)
            const asked = s.busy && r && r.prompt && r.prompt.text ? String(r.prompt.text) : "";
            return (
              <div className="bv-run" key={s.id}>
                <Row s={s} line={asked || (s.busy ? t("board.working") : t("board.linked"))} full={!!asked} end={since} />
                <MiniLog r={r} st={run.steps.get(s.id)} />
              </div>
            );
          })}
        </div>
        <div className="bv-col" data-col="review">
          {head("review", c.review.length)}
          {c.review.map((s) => {
            const ch = changesOf(s)!;
            return <Card key={s.id} s={s} kind="review" body={t("board.reviewBody", { count: ch.files })}
              extra={<p className="bv-p bv-diff"><span className="bv-add">+{ch.added}</span> <span className="bv-del">−{ch.removed}</span></p>}
              act={<button className="btn btn-outline" type="button" onClick={() => open(s, true)}>{t("board.review")}</button>} />;
          })}
        </div>
        <div className="bv-col" data-col="done">
          {head("done", 0)}
          {c.done.slice(0, DONE_ROWS).map((s) => <Row key={s.id} s={s} line={projectOf(s) ? projectLabel(projectOf(s)) : ""} end={<span className="bv-when">{doneDate(s.endedAt || s.updatedAt || now, now)}</span>} />)}
          {rows.length ? <button className="btn bv-all" type="button" onClick={() => showBoardView(false)}>{t("board.all", { count: rows.length })}</button> : null}
        </div>
      </div>
    </section>
  );
}

/** The sidebar on the board: its filter (the list and its view radios hidden while it shows: running.css). */
export function BoardFilter(): ReactNode {
  const t = useT();
  const l = useStore(stores().list, (s) => s);
  const f = useStore(bvStore, (s) => s);
  const view = run.view;
  const [, draw] = useState(0);
  useEffect(() => { const g = () => draw((n) => n + 1); run.subs.add(g); g(); return () => { run.subs.delete(g); }; }, []);
  const live = (l.sessions as any[]).filter((s) => s && !s.archived);
  const count = (pid: string) => live.filter((s) => sessionProject(s) === pid).length;
  const row = (key: string, on: boolean, label: string, end: string, click: () => void, dot?: ReactNode) => (
    <button className="bv-f" type="button" key={key} data-project={key} aria-pressed={String(on) as "true" | "false"} onClick={click}>{dot ?? <i className="bv-pd" aria-hidden="true" />}<span className="bv-ft">{label}</span><span className="bv-fn">{end}</span></button>
  );
  const scheds = view ? (view.schedules as any[]).slice(0, 5) : [];
  const sname = (sid: string) => { const s = live.find((x) => x.id === sid) || (view?.sessions || []).find((x: any) => x.id === sid); return s ? sessionTitle(s.title) : `#${sid}`; };
  return (
    <div className="bv-filter" id="bv-filter">
      <h3 className="bv-h3">{t("board.projects")}</h3>
      {row("", !f.project, t("board.allProjects"), String(live.length), () => bvStore.setState({ project: "" }))}
      {(l.projects as any[]).map((p) => row(p.id, f.project === p.id, projectLabel(p), String(count(p.id)), () => bvStore.setState({ project: p.id }), <i className="bv-pd" data-color={projectColor(p)} aria-hidden="true" />))}
      <h3 className="bv-h3">{t("board.show")}</h3>
      <button className="bv-f" type="button" id="bv-expand" aria-pressed={String(f.expand) as "true" | "false"} onClick={() => bvStore.setState({ expand: !f.expand })}><i className="bv-pd" aria-hidden="true" /><span className="bv-ft">{t("board.expand")}</span><span className="bv-fn">{t(f.expand ? "board.on" : "board.off")}</span></button>
      {scheds.length ? <><h3 className="bv-h3">{t("board.scheduled")}</h3>{scheds.map((x) => <div className="bv-f bv-sched" key={`${x.sid}:${x.id}`}><Icon name="clock" cls="bv-ic" /><span className="bv-ft" title={x.text}>{sname(x.sid)}</span><span className="bv-fn">{fmtClock(x.next)}</span></div>)}</> : null}
    </div>
  );
}
