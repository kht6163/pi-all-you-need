// Running now's sessions tab (Stage 4.5a, D208; after pi-pocket (MIT) 0.28.0-beta.2–3 web/running-board.js; React since
// Stage 8.4b). Its line counts the sessions at work (not those with only a schedule) and the scheduled messages.
// "Coming up": a timeline of the next 24 hours, a lane per session with its scheduled messages as pins (lib.d/running.js
// runningTimeline; a pin's place a data-x step — no inline styles: CSP), the time on the schedule's own clock with its
// zone's name when it is not this browser's, what goes out next as a snippet. Under it a row per session: those at work
// (its title previews it over the board, app.d's peek since 5.8u; its folder, the message its run works on, its pills
// and a Stop), then the idle ones that have schedules, each with its next three. Drawn again each 15 s (the clocks).
import { useEffect, useState } from "react";
import { i18nApi } from "../../core/globals.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { closeRunning, rnLight, rnStore } from "./store.ts";
import { rnStop } from "./requests.ts";
import { scheduleWhen } from "../../lib/core-composer.ts";
import { sessionTitle } from "../../lib/core-sessions.ts";
import { priorityStalledText } from "../../lib/priority.ts";
import { runningClock, runningCounts, runningFolder, runningIn, runningRows, runningSnippet, runningTimeline, runningZoneName } from "../../lib/running.ts";
import { subagentGroupText, subagentProgressText } from "../../lib/subagents.ts";
import { runningWorkflowText } from "../../lib/workflows.ts";

const I = () => i18nApi() as any;
/** This browser's time zone: a schedule in another one says its zone's name. */
const here = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } })();
/** "in 2 hours" (Intl.RelativeTimeFormat in the UI's language). */
function rnIn(ms: number): string { const [n, unit] = runningIn(ms); return I().relative(n, unit); }
/** A schedule's time on its own clock, with its zone's name when that is not this browser's. */
function rnWhen(at: number, zone: string, now: number): string {
  const z = runningZoneName(zone, at, here);
  return `${runningClock(at, zone, I().locale(), now)}${z ? ` ${z}` : ""}`;
}
/** A schedule's repeat in words (the schedules list's), or "once". */
function rnRepeat(t: (k: string, p?: Record<string, unknown>) => string, s: unknown): string {
  const w = scheduleWhen(s, I().locale());
  return w.repeat ? t(w.repeat.key, w.repeat.params) : t("rn.once");
}
const title = (raw: unknown) => sessionTitle(raw);

/** "Coming up": what goes out next, the axis (now, the 3-hour ticks on this browser's clock), a lane per session. */
function Timeline({ rows, now }: { rows: any[]; now: number }) {
  const t = useT();
  const lit = useStore(rnStore, (s) => s.lit);
  const tl = runningTimeline(rows, now);
  return (
    <section className="rn-tl" id="rn-tl" aria-labelledby="rn-tl-title">
      <div className="rn-tl-head">
        <h3 className="rn-tl-title" id="rn-tl-title">{t("rn.timeline")}</h3>
        {tl.next ? (
          <p className="rn-tl-next" title={tl.next.text}>
            <span className="rn-tl-when">{t("rn.next", { when: rnWhen(tl.next.at, tl.next.zone, now), in: rnIn(tl.next.at - now) })}</span>
            <span className="rn-tl-text">{runningSnippet(tl.next.text, 120)}</span>
          </p>
        ) : <p className="rn-tl-next">{t("rn.nextNone")}</p>}
      </div>
      <div className="rn-tl-grid">
        <span className="rn-axis-name" />
        <div className="rn-axis" aria-hidden="true">
          <span className="rn-now" data-x="0">{t("rn.now")}</span>
          {tl.ticks.map((k: { at: number; x: number; day?: boolean }, i: number) => (
            <span className="rn-tick" key={i} data-x={String(k.x)} data-day={k.day ? "1" : undefined}>
              {k.day ? I().dateTime(new Date(k.at), { weekday: "short" }) : I().dateTime(new Date(k.at), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
            </span>
          ))}
        </div>
        {tl.lanes.map((lane: any) => [
          <span className="rn-lane-name" key={`n:${lane.id}`} title={title(lane.title)}>{title(lane.title)}</span>,
          <div className="rn-track" key={`t:${lane.id}`} data-sid={lane.id} data-lit={lit === lane.id ? "1" : undefined} data-more={lane.more ? "1" : undefined} title={lane.more ? t("rn.goesOn") : undefined}>
            {lane.pins.map((p: any) => {
              const label = t("rn.pin", { text: runningSnippet(p.text, 80), when: `${rnWhen(p.at, p.zone, now)} · ${rnIn(p.at - now)}` }) + (p.count > 1 ? ` (+${p.count - 1})` : "");
              return (
                <button
                  className="rn-pin" type="button" key={`${p.key}:${p.x}`} data-x={String(p.x)} data-kind={p.repeat ? "repeat" : "once"} data-pin={p.sid}
                  data-rn-key={`pin:${p.key}:${p.x}`} aria-label={label} title={label} onClick={() => rnLight(p.sid)}
                >
                  {p.count > 1 ? <span className="rn-pin-n">{String(p.count)}</span> : null}
                </button>
              );
            })}
          </div>,
        ])}
        {tl.lanes.length ? null : <p className="rn-tl-empty">{t("rn.timelineEmpty")}</p>}
      </div>
    </section>
  );
}

/** A session's row: who (its title, folder, pills and Stop), what it works on, its scheduled messages. */
function Row({ r, now }: { r: any; now: number }) {
  const t = useT();
  const lit = useStore(rnStore, (s) => s.lit === r.id);
  const stopping = useStore(rnStore, (s) => s.stopping.includes(r.id));
  const name = title(r.title);
  const pills: [string, string, string?][] = [];
  if (r.busy) pills.push(["busy", t("rn.busy")]);
  if (r.linked) pills.push(["linked", t("rn.linked")]);
  if (r.limited) pills.push(["limited", t("rn.limited")]);
  if (r.asking) pills.push(["asking", t("rn.asking")]);
  // (Stage 5.0j, D265) the stall watch's word; its stalled subagents (Stage 5.6c, D291: the Priority view's words)
  if (r.stalled || r.stalledAgents.length) pills.push(["stalled", t("rn.stalled"), priorityStalledText(r)]);
  // (Stage 5.2d, D274) its plan progress: the numbers, the step now in the title
  if (r.checklist) pills.push(["checklist", t("progress.rn", { done: r.checklist.done, total: r.checklist.total }), r.checklist.now ? t(r.checklist.nowBlocked ? "progress.blockedNow" : "progress.now", { step: r.checklist.now }) : t("progress.allDone")]);
  if (!r.work) pills.push(["idle", t("rn.idle")]);
  if (r.archived) pills.push(["archived", t("rn.archived")]);
  const parts = r.progress ? subagentProgressText(r.progress, now, { coarse: true }) as { kind: string; text: string }[] : [];
  const work = [
    r.prompt && r.prompt.text
      ? <p className="rn-prompt" key="p" title={r.prompt.text}><span className="rn-label">{t("rn.workingOn")}</span><span className="rn-prompt-text">{runningSnippet(r.prompt.text, 160)}</span></p>
      : r.linked && !r.agents ? <p className="rn-note" key="p">{t("rn.linkedNote")}</p> : null,
    // (Stage 5.2c, D273) its run so far
    parts.length ? <p className="rn-progress" key="g">{parts.map((part, i) => <span className={`rn-progress-${part.kind}`} key={i}>{part.text}</span>)}</p> : null,
    // its subagents and members by state, "3 working · 1 queued · 2 done"
    r.agents ? <p className="rn-agents" key="a"><span className="rn-label">{t("rn.agents")}</span><span className="rn-agents-text">{subagentGroupText(r.agents)}</span></p> : null,
    // (Stage 5.2l, D276) its workflows under way
    ...(r.workflows || []).map((w: unknown, i: number) => <p className="rn-wf" key={`w${i}`}>{runningWorkflowText(w)}</p>),
  ].filter(Boolean);
  return (
    <div className="rn-row" role="listitem" data-sid={r.id} data-state={r.busy ? "busy" : r.linked ? "linked" : "idle"} data-lit={lit ? "1" : undefined}>
      <div className="rn-who">
        <a
          className="rn-name" href={`#${r.id}`} data-go={r.id} data-peek={r.id} data-peek-name={name} data-peek-kind="session" data-rn-key={`go:${r.id}`} title={t("rn.openSession", { title: name })}
          // (Stage 5.8u, D320) a plain click previews it over the board (web/features/peek); the open session's: the board closes
          onClick={(e) => { if (r.id === (stores().session.getState().sid || "")) { e.preventDefault(); closeRunning(false); } }}
        >
          <span className="rn-name-text">{name}</span>
        </a>
        {r.folder ? <span className="rn-folder" title={r.folder}>{runningFolder(r.folder, 56)}</span> : null}
        <div className="rn-pills">
          {pills.map(([kind, text, tip]) => <span className="rn-pill" key={kind} data-kind={kind} title={tip}>{text}</span>)}
          {r.busy ? (
            <button className="rn-stop" type="button" data-stop={r.id} data-rn-key={`stop:${r.id}`} disabled={stopping} aria-label={t("rn.stopTitle", { title: name })} title={t("rn.stopTitle", { title: name })} onClick={() => { void rnStop(r.id); }}>
              <Icon name="circle-stop" /><span>{t("rn.stop")}</span>
            </button>
          ) : null}
        </div>
      </div>
      {work.length ? <div className="rn-work">{work}</div> : null}
      {r.schedules.length ? (
        <ul className="rn-scheds" aria-label={t("rn.scheduled")}>
          {r.schedules.slice(0, 3).map((s: any, i: number) => (
            <li className="rn-sched" key={i} title={s.text}>
              <span className="rn-when" title={`${s.zone} · ${rnIn(s.next - now)}`}>{rnWhen(s.next, s.zone, now)}</span>
              <span className="rn-rep">{rnRepeat(t, s)}</span>
              {/* (Stage 4.9m, D257) a repeat that skipped turns while its last message waited */}
              {s.skipped ? <span className="rn-skip" title={t("sched.skippedWhy")}>{t("rn.skipped", { count: s.skipped })}</span> : null}
              {/* (Stage 5.0l, D268) paused by a person: it sends nothing */}
              {s.paused ? <span className="rn-paused">{t("rn.paused")}</span> : null}
              <span className="rn-text">{runningSnippet(s.text, 100)}</span>
            </li>
          ))}
          {r.schedules.length > 3 ? <li className="rn-sched-more">{t("rn.schedMore", { count: r.schedules.length - 3 })}</li> : null}
        </ul>
      ) : null}
    </div>
  );
}

export default function Sessions() {
  const t = useT();
  useLocale();
  const tab = useStore(rnStore, (s) => s.tab);
  const view = useStore(rnStore, (s) => s.view);
  const offset = useStore(rnStore, (s) => s.offset);
  const error = useStore(rnStore, (s) => s.error);
  const fresh = useStore(rnStore, (s) => s.fresh);
  const msg = useStore(rnStore, (s) => s.msg);
  const lit = useStore(rnStore, (s) => s.lit);
  // the clocks: drawn again each 15 s
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 15000); return () => clearInterval(i); }, []);
  // a pin picked: its session's row brought into view
  useEffect(() => { if (lit) document.querySelector(`#rn-matrix .rn-row[data-sid="${CSS.escape(lit)}"]`)?.scrollIntoView({ block: "nearest" }); }, [lit]);
  const now = Date.now() + offset;
  const rows: any[] = view ? runningRows(view) : [];
  const c = runningCounts(rows, view);
  const sub = !view ? "" : [t("rn.sub", { work: c.work, scheduled: c.scheduled }), ...(view.more.sessions ? [t("rn.moreSessions", { count: view.more.sessions })] : []), ...(fresh ? [] : [t("rn.refreshing")])].join(" · ");
  return (
    <div className="rn-pane" id="rn-pane-sessions" role="tabpanel" aria-labelledby="rn-tab-sessions" hidden={tab !== "sessions"}>
      <p className="rn-sub" id="rn-sub">{sub}</p>
      <div className="rn-body">
        {view ? <Timeline rows={rows} now={now} /> : <section className="rn-tl" id="rn-tl" aria-labelledby="rn-tl-title" hidden />}
        <div className="rn-matrix" id="rn-matrix" role="list" aria-label={t("rn.sessions")}>
          {!view ? <p className="rn-empty">{error ? t("rn.failed", { error }) : t("rn.loading")}</p> : (
            <>
              {error ? <p className="rn-empty rn-stale">{t("rn.failed", { error })}</p> : null}
              {rows.length ? null : <p className="rn-empty">{t("rn.empty")}</p>}
              {rows.map((r) => <Row r={r} now={now} key={r.id} />)}
            </>
          )}
        </div>
      </div>
      {/* the outcome of a Stop that failed: one live region */}
      <p className="rn-msg" id="rn-msg" role="status">{msg}</p>
    </div>
  );
}
