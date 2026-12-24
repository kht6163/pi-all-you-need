// The home (Stage 10.0b, D469; design 9.8 §3d 10.0b, F24, F29, mock d2 / p2): the empty view's body (place main.home, a
// lazy chunk with home.css). From the session list's own rows (no new server API):
//   Needs you n  the most urgent question as its card, answered in place (web/features/ask AskCards with the home's
//                head: GET / POST /api/sessions/:id/ask, the same as the dock's and the Priority view's); a failed run
//                as a card (the cause's code and token counts read from the row's `failed` text when it has them;
//                "Summarize and send again": POST /compact, then /continue — or "Send again", /continue, for another
//                cause; "View log" opens it); a run waiting for a provider's limit, "Retry now" (POST /limit); the
//                other questions, failed subagents and stalls as rows.
//   Running n    at work (lib/priority's working group but the limits): what it does now (the plan's step, the list
//                row's progress.now), since when (startedAt, each second). (Stage 10.8i, D536, P-a) Under that line
//                its newest step (its newest ended one, else the one at work; a linked row's working child's, by
//                name): verb, target, result (web/features/running/steps.ts), from GET /api/running asked only while
//                a running row shows and the tab is seen (web/features/running/poll.ts: 5 s / 15 s, as the board).
//   Finished     ended since this browser looked (the unread dot), its changed lines (the row's diff).
//   Recent       the rest, the newest few.
// (Stage 10.1c, mock d2) Needs you always comes first: nothing waiting (no session yet either), one quiet line; one open: nothing. Every row: its project's dot (named: aria-label, title), the title
// (a link: the session opens), a line under it and its end (a time or a button). Every model text goes in as text.
import { useEffect, useId, useState, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { AskCards } from "../ask/Dock.tsx";
import { askCardsOf, type AskCardData } from "../ask/store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { projectColor, projectLabel, sessionProject, sessionTitle } from "../../lib/core-sessions.ts";
import { priorityGroups, priorityNeed, priorityStalledText } from "../../lib/priority.ts";
import { useNow } from "../../core/tick.ts";
import { clockText } from "../topbar/Topbar.tsx";
import { useRunning, run as runPoll } from "../running/poll.ts";
import { stepResult, stepVerb, type Step, type Steps } from "../running/steps.ts";

export { Tools } from "./Tools.tsx"; // (the composer row's part, ./index.ts: the same chunk)

/** How many rows Recent shows. */
export const RECENT_MAX = 8;

/**
 * How long ago, short ("3 minutes ago", "yesterday"), in the page's language. Its own, not lib relTime: importing that
 * here made the first chunk export it, about 0.25 KB more on the first screen (measured, Stage 10.0b).
 */
export function relTime(at: number, now = Date.now()): string {
  if (!at) return "";
  const s = Math.max(0, Math.round((now - at) / 1000)), I = (globalThis as any).PiaynI18n;
  const f = new Intl.RelativeTimeFormat(I?.locale?.() || undefined, { numeric: "auto", style: "short" });
  if (s < 60) return f.format(0, "second");
  if (s < 3600) return f.format(-Math.floor(s / 60), "minute");
  if (s < 86_400) return f.format(-Math.floor(s / 3600), "hour");
  return f.format(-Math.floor(s / 86_400), "day");
}

const say = (e: unknown) => { const err = e as ApiError; if (!loggedOut(err)) page.notice(() => requestErrorText(err.code || "", err.message, err.params), "info"); };
const post = (id: string, verb: string, body: unknown = {}) => api(`/api/sessions/${encodeURIComponent(id)}/${verb}`, { method: "POST", body: JSON.stringify(body) });
const open = (s: any) => { page.leaveSettings(); page.openSession(s.id, sessionTitle(s.title)); page.setDrawer(false); };

/** What a failure's text names: an error code (snake_case) and "used / max tokens", when it has them. */
export function failureParts(why: string): { code: string; used: number; max: number; context: boolean } {
  const code = /\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\b/.exec(why)?.[1] ?? "";
  const m = /(\d[\d,.]*)\s*(?:\/|>|of)\s*(\d[\d,.]*)\s*tokens?\b/i.exec(why);
  const num = (s: string | undefined) => Number(String(s ?? "").replace(/[,.]/g, "")) || 0;
  const used = m ? num(m[1]) : 0, max = m ? num(m[2]) : 0;
  return { code, used, max, context: !!m || /context|too long|token/i.test(why) };
}

export type Proj = { id: string; name?: string; path?: string } | undefined;

/** A project's dot, named (no project: an empty cell). */
function Dot({ p }: { p: Proj }): ReactNode {
  if (!p) return <span className="hm-dot hm-none" aria-hidden="true" />;
  const name = projectLabel(p);
  return <span className="hm-dot" data-color={projectColor(p)} role="img" aria-label={name} title={name} />;
}

function Row({ s, p, s2, end, unread, s3 }: { s: any; p: Proj; s2: ReactNode; end?: ReactNode; unread?: boolean; s3?: ReactNode }): ReactNode {
  const t = useT();
  return <div className="hm-row" data-id={s.id}>
    <Dot p={p} />
    <a className="hm-t" href={`#${s.id}`} onClick={(e) => { e.preventDefault(); open(s); }}>{sessionTitle(s.title)}{unread ? <i className="unread" role="img" aria-label={t("sessions.unread")} /> : null}</a>
    <span className="hm-s2">{s2}</span>
    <span className="hm-end">{end}</span>
    {s3}
  </div>;
}

/** (Stage 10.8i, D536, P-a) A running row's newest step: its newest ended one, else the one at work; a linked row's first working child's. */
export function newestStep(st: Steps | undefined): { step: Step; name?: string } | undefined {
  if (!st) return undefined;
  const done = [...st.steps].reverse().find((x) => x.s !== "run") ?? st.steps.at(-1);
  if (done) return { step: done };
  const a = st.agentSteps[0];
  return a ? { step: a.step, name: a.name } : undefined;
}
/** Its line: (the child's name,) the verb, the target (mono), the result (a failure .st-fail; an edit's +/−). */
function StepLine({ st }: { st: Steps | undefined }): ReactNode {
  const n = newestStep(st);
  if (!n) return null;
  const { step, name } = n, verb = stepVerb(step), r = stepResult(step);
  return <span className="hm-step" data-s={step.s} aria-label={[name, verb, step.arg].filter(Boolean).join(" ") + (r.title || r.text ? `, ${r.title || r.text}` : "")}>
    {name ? <span className="hm-sa" aria-hidden="true">{name}</span> : null}
    <span className="hm-sv" aria-hidden="true">{verb}</span>
    <code className="hm-so" aria-hidden="true">{step.arg}</code>
    {r.tone === "diff"
      ? <span className="hm-sr hm-diff" aria-hidden="true"><span className="a">+{step.add ?? 0}</span> <span className="d">−{step.del ?? 0}</span></span>
      : r.text ? <span className={r.tone === "fail" ? "hm-sr st-fail" : "hm-sr"} aria-hidden="true" title={r.title || undefined}>{r.text}</span> : null}
  </span>;
}

/** A card's head: the dot, the session's title, its project and time. */
// (Stage 10.1c: `brief`, a board column's card: the time only — the dot names the project; the title has the room)
const meta = (p: Proj, at: number, brief?: boolean) => <span className="hm-meta">{p && !brief ? `${projectLabel(p)} · ` : ""}{relTime(at)}</span>;

/** The most urgent question: its cards (GET /ask), answered in place; a row while they load or once none waits. (Stage 10.1c: the board's too, mock d3.) */
export function AskBox({ s, p, sig, brief }: { s: any; p: Proj; sig: string; brief?: boolean }): ReactNode {
  const t = useT();
  const [cards, setCards] = useState<AskCardData[] | null>(null);
  useEffect(() => {
    let gone = false;
    api(`/api/sessions/${encodeURIComponent(s.id)}/ask`).then((r) => { if (!gone) setCards(askCardsOf(r)); }, () => { if (!gone) setCards([]); });
    return () => { gone = true; };
  }, [s.id, sig]);
  if (!cards || !cards.length) return <Row s={s} p={p} s2={t("home.askWaits")} end={<button type="button" className="btn btn-sm hm-answer" onClick={() => open(s)}>{t("home.answer")}</button>} />;
  return <div className="hm-ask" data-for={s.id}><AskCards sid={s.id} cards={cards} head={{ title: sessionTitle(s.title), dot: <Dot p={p} />, meta: meta(p, s.updatedAt, brief) }} /></div>;
}

/** A failed run: why (its code and tokens), View log, and Summarize and send again (or Send again). (Stage 10.1c: the board's too.) */
export function FailCard({ s, p, brief }: { s: any; p: Proj; brief?: boolean }): ReactNode {
  const t = useT();
  const hid = `hm-f-${useId().replace(/[^\w-]/g, "")}`;
  const [busy, setBusy] = useState(false);
  const why = String(s.failed), f = failureParts(why);
  const run = async (compact: boolean) => {
    setBusy(true);
    try {
      if (compact) {
        const r = (await post(s.id, "compact")) as { outcome?: string; error?: string };
        if (r.outcome === "started") { page.notice(() => t("ctx.compacting"), "info"); return; }
        if (r.outcome !== "done" && r.outcome !== "nothing") { const error = String(r.error || ""); page.notice(() => t("ctx.compactFailed", { error })); return; }
      }
      await post(s.id, "continue", { requestId: `continue:${page.uuid() ?? crypto.randomUUID()}` });
    } catch (e) { say(e); } finally { setBusy(false); }
  };
  const tokens = f.used && f.max ? t("home.tokens", { used: f.used.toLocaleString(), max: f.max.toLocaleString() }) : "";
  return <section className="hm-card hm-fail" data-for={s.id} aria-labelledby={hid}>
    <div className="hm-cb">
      <div className="hm-ch"><Dot p={p} /><h3 className="hm-ct" id={hid}>{sessionTitle(s.title)}</h3>{meta(p, s.updatedAt, brief)}</div>
      <p className="hm-lead">{t("home.failedLead")}</p>
      <p className="hm-fail-l" title={why}>{f.code ? <><code className="hm-code">{f.code}</code>{tokens ? ` ${tokens}` : ""}</> : why}</p>
    </div>
    <div className="card-f">
      <button type="button" className="btn btn-sm hm-log" onClick={() => open(s)}>{t("home.viewLog")}</button>
      {f.context
        ? <button type="button" className="btn btn-outline btn-sm hm-compact" disabled={busy} onClick={() => void run(true)}>{t("runfail.compactRetry")}</button>
        : <button type="button" className="btn btn-outline btn-sm hm-retry" disabled={busy} onClick={() => void run(false)}>{t("runfail.continue")}</button>}
    </div>
  </section>;
}

function RetryNow({ s }: { s: any }): ReactNode {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return <button type="button" className="btn btn-sm hm-retry-now" disabled={busy} onClick={async () => { setBusy(true); try { await post(s.id, "limit"); } catch (e) { say(e); } finally { setBusy(false); } }}>{t("home.retryNow")}</button>;
}

/** A running row's clock ("0:42", as the sidebar's and the top's), each second; `at` is the server's clock. */
function Clock({ at }: { at: number }): ReactNode {
  return <>{clockText(useNow() - at)}</>;
}
/** A finished row's changed lines: + green, − red. */
const Diff = ({ d }: { d: number[] }) => <span className="hm-diff"><span className="a">+{d[0]}</span> <span className="d">−{d[1]}</span></span>;

function Section({ id, head, n, children }: { id: string; head: string; n?: number; children: ReactNode }): ReactNode {
  const hid = `${id}-h`;
  return <section className="hm-sec" id={id} aria-labelledby={hid}>
    <h2 className="hm-h" id={hid}><span>{head}</span>{n !== undefined ? <span className="hm-n">{n}</span> : null}</h2>
    {children}
  </section>;
}

// (Stage 11.7h) body.hm-on while the home is drawn: home.css reads it, not body:has(.empty > .hm-root) (Chrome re-checks a
// :has() anchor's style on every change under it, here the whole page). A class only this lazy chunk names, so its rules
// stay in home's lazy stylesheet (src/web-build.ts cssSplit). One function: called on attach and detach only.
const homeMark = (n: HTMLElement | null) => { document.body.classList.toggle("hm-on", !!n); };

export function Home(): ReactNode {
  const t = useT();
  const l = useStore(stores().list, (s) => s);
  const sid = useStore(stores().session, (s) => s.sid);
  const rows = (l.sessions as any[]).filter((s) => s && !s.archived);
  // (Stage 10.8i, P-a) GET /api/running only while a running row shows (the home drawn, one at work, not on a limit)
  useRunning(!sid && rows.some((s) => (s.busy && !s.limited) || s.linkedBusy));
  if (sid) return null;
  const proj = (s: any): Proj => (l.projects as any[]).find((p) => p.id === sessionProject(s));
  const by: Record<string, any[]> = { needs: [], ready: [], working: [], quiet: [] };
  for (const g of priorityGroups(rows, l.seen, l.since, {}, l.marked)) by[g.group] = g.rows;
  const limited = by.working!.filter((s) => s.busy && s.limited), running = by.working!.filter((s) => !(s.busy && s.limited));
  const firstAsk = by.needs!.find((s) => priorityNeed(s) === "ask");
  const needs: ReactNode[] = [];
  for (const s of by.needs!) {
    const p = proj(s), need = priorityNeed(s);
    if (s === firstAsk) needs.push(<AskBox key={s.id} s={s} p={p} sig={String(s.updatedAt)} />);
    else if (need === "failed") needs.push(<FailCard key={s.id} s={s} p={p} />);
    else if (need === "ask") needs.push(<Row key={s.id} s={s} p={p} s2={t("home.askWaits")} end={<button type="button" className="btn btn-sm hm-answer" onClick={() => open(s)}>{t("home.answer")}</button>} />);
    else needs.push(<Row key={s.id} s={s} p={p} s2={need === "agents" ? t("priority.agents", { names: s.failedAgents.join(", "), count: s.failedAgents.length }) : priorityStalledText(s)} end={relTime(s.updatedAt)} />);
  }
  for (const s of limited) needs.push(<Row key={s.id} s={s} p={proj(s)} s2={t("home.limited")} end={<RetryNow s={s} />} />);
  const work = (s: any) => { const p = s.progress; return p && p.now ? String(p.now) : p && p.total > 0 ? t("home.step", { done: p.done, total: p.total }) : t(s.busy ? "sessions.working" : "sessions.linked"); };
  const place = (s: any) => { const p = proj(s); return [p ? projectLabel(p) : "", s.worktree && s.worktree.branch ? s.worktree.branch : ""].filter(Boolean).join(" · "); };
  return <div ref={homeMark} className="hm-root" id="home" aria-label={t("home.label")}>
    <Section id="hm-needs" head={t("home.needs")} n={needs.length || undefined}>{needs.length ? needs : <p className="hm-quiet">{t("home.quiet")}</p>}</Section>
    {running.length ? <Section id="hm-running" head={t("home.running")} n={running.length}>{running.map((s) => <Row key={s.id} s={s} p={proj(s)} s2={work(s)} end={Number.isFinite(s.startedAt) ? <Clock at={s.startedAt} /> : relTime(s.updatedAt)} s3={<StepLine st={runPoll.steps.get(s.id)} />} />)}</Section> : null}
    {by.ready!.length ? <Section id="hm-finished" head={t("home.finished")}>{by.ready!.map((s) => <Row key={s.id} s={s} p={proj(s)} s2={place(s)} end={<>{Array.isArray(s.diff) && s.diff[0] + s.diff[1] > 0 ? <Diff d={s.diff} /> : null}{relTime(s.endedAt || s.updatedAt)}</>} unread />)}</Section> : null}
    {by.quiet!.length ? <Section id="hm-recent" head={t("home.recent")}>{by.quiet!.slice(0, RECENT_MAX).map((s) => <Row key={s.id} s={s} p={proj(s)} s2={place(s)} end={relTime(s.updatedAt)} />)}</Section> : null}
  </div>;
}
