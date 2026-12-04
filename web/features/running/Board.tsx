// The subagents board, Running now's second tab (Stage 3.8i, D152; adapted from pi-pocket (MIT) web/subagents-board.js,
// agent-tile.js, agent-now.js; Stage 5.6b, D291; React since Stage 8.4b): a state-colored square per subagent in a row
// per session, the sessions that need you first; under a row a sub-tile per subagent at work there with what it does
// now (6 per row, 3 on a phone, plus "Show N more"); a state bar and filter pills with counts; a search (name, task, what
// it does now, error); "Needs you" (failures nobody dismissed); the selected one's card (session, time, task, now, error)
// with Open, Stop and, for a failure, Dismiss. Arrows move between the squares (the focus goes along), Enter opens one;
// a square's second click opens it. Its opens preview the session over the board (web/features/peek: one layer more),
// Stage 4.9j: when one at work last did something, "No progress" when the stall watch says so, its waiting messages.
// Esc in the search with words clears them (else the board's Esc closes it). Server strings go in as text only.
import { useEffect, useLayoutEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocale, useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon, UiInput } from "../../ui/controls.tsx";
import { closeRunning, rnStore, sbStore, type SbState } from "./store.ts";
import { boardDismiss, boardStop, sbChosen, sbFilter, sbGo, sbMove, sbPick, sbQuery, sbRows, sbUnfold, sbUnpick } from "./requests.ts";
import { relTime, sessionTitle } from "../../lib/core-sessions.ts";
import { fmtElapsed } from "../../lib/core-tools.ts";
import { priorityStalledText } from "../../lib/priority.ts";
import { countsText, subagentNowText, subagentProgressText } from "../../lib/subagents.ts";
import { BOARD_STATES, boardBar, boardCounts, boardMatches, boardModelText, boardNeeds, boardNeedsList, boardStateKey, boardTiles } from "../../lib/subagents-board.ts";

type T = (k: string, p?: Record<string, unknown>) => string;

/** Whether the screen is a phone's (699 px or less), following it. */
function usePhone(): boolean {
  const q = "(max-width: 699px)";
  const [on, set] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q), f = () => set(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return on;
}

/** A state's words; a failure someone dismissed says so. */
const stateText = (t: T, a: any) => (a.state === "failed" && a.dismissed ? t("sb.dismissed") : t(boardStateKey(a.state)));
/** What a working subagent does now, in words; before the server knows, what it was asked. */
const nowText = (a: any): string => subagentNowText(a.now, a.asked);
/** When its run started (Stage 5.2b, D273: the run's first entry, which a steer does not move; else when it was asked). */
const since = (a: any): number => (a.progress && a.progress.since) || a.askedAt;
/** (Stage 4.9j) When its transcript last got something ("12 min ago"), by the server's clock. */
const lastText = (a: any, offset: number): string => (a.lastAt ? relTime(a.lastAt - offset) : "");
/** A sub-tile's last line: its workflow node, its turn, its model, its last activity, its waiting messages; "" when none. */
function metaText(t: T, a: any, offset: number): string {
  const parts: string[] = [];
  if (a.workflow) parts.push(t("wf.boardNode", { run: a.workflow.run, node: a.workflow.node })); // (Stage 5.2l)
  const turn = a.progress ? (subagentProgressText(a.progress, NaN) as { kind: string; text: string }[]).find((p) => p.kind === "turn") : null;
  if (turn) parts.push(turn.text); // (Stage 5.2c, D273)
  if (a.model) parts.push(`${boardModelText(a.model, false)}${a.model.other ? " ↗" : ""}`); // (Stage 5.0k, D267)
  if (a.lastAt) parts.push(t("sb.lastActivity", { when: lastText(a, offset) }));
  if (a.queued) parts.push(t("sb.queued", { count: a.queued }));
  return parts.join(" · ");
}

function Mark({ state, needs }: { state: string; needs: boolean }) {
  return <span className="sb-mark" data-state={state} aria-hidden="true">{needs ? "!" : ""}</span>;
}
/** The stall watch's mark on a working subagent: since when (the Priority view's words), and what it means. */
function Stalled({ a }: { a: any }) {
  const t = useT();
  return <span className="chip sb-stalled" title={[priorityStalledText({ stalled: a.stalled }), t("sb.stalledTitle")].filter(Boolean).join("\n")}>{t("sb.stalled")}</span>;
}
/** A working one's running time, each second (by the server's clock). */
function Elapsed({ at, offset }: { at: number; offset: number }) {
  const now = useNow();
  return <>{fmtElapsed(now + offset - at)}</>;
}
/** A link that previews its session over the board (a plain click: web/features/peek); the open session's closes the board. */
function GoLink(p: { cls: string; id: string; name: string; kind: string; keyName: string; title?: string; children: ReactNode }) {
  return (
    <a
      className={p.cls} href={`#${p.id}`} data-sb-key={p.keyName} data-go={p.id} data-peek={p.id} data-peek-name={p.name} data-peek-kind={p.kind} title={p.title}
      onClick={(e) => { if (p.id === (stores().session.getState().sid || "")) { e.preventDefault(); closeRunning(false); } }}
    >{p.children}</a>
  );
}

function Summary({ s, counts }: { s: SbState; counts: any }) {
  const t = useT();
  if (!counts.total) return <div className="sb-summary" id="sb-summary" hidden />;
  const pill = (k: string, label: string, n: number) => (
    <button className="sb-filter" type="button" key={k} data-filter={k} data-sb-key={`filter:${k}`} aria-pressed={String(s.filter === k) as "true" | "false"} onClick={() => sbFilter(k)}>
      {k !== "all" ? <Mark state={k} needs={false} /> : null}
      <span className="sb-filter-label">{label}</span>
      <span className="sb-filter-count">{String(n)}</span>
    </button>
  );
  return (
    <div className="sb-summary" id="sb-summary">
      <div className="sb-bar" aria-hidden="true">
        {boardBar(counts).map((x: { state: string; w: number }) => <span className="sb-seg" key={x.state} data-state={x.state} data-w={String(x.w)} data-dim={s.filter !== "all" && s.filter !== x.state ? "1" : undefined} />)}
      </div>
      <div className="sb-filters" role="group" aria-label={t("sb.filters")}>
        {pill("all", t("sb.all"), counts.total)}
        {(BOARD_STATES as string[]).filter((k) => counts[k] > 0).map((k) => pill(k, t(boardStateKey(k)), counts[k]))}
      </div>
    </div>
  );
}

function Main({ s, rows, phone }: { s: SbState; rows: any[]; phone: boolean }) {
  const t = useT();
  if (!s.view) return <div className="sb-main" id="sb-main"><p className="sb-empty">{s.error ? t("sb.failed", { error: s.error }) : t("sb.loading")}</p></div>;
  if (!rows.length) return <div className="sb-main" id="sb-main"><p className="sb-empty">{t("sb.empty")}</p></div>;
  return (
    <div className="sb-main" id="sb-main">
      {s.error ? <p className="sb-empty sb-stale">{t("sb.failed", { error: s.error })}</p> : null}
      {rows.map((r) => {
        const name = sessionTitle(r.title);
        const { tiles, more, all, folds } = boardTiles(r, { phone, filter: s.filter, query: s.query, unfolded: s.unfolded.includes(r.id), selected: s.selected });
        return (
          <div className="sb-row" key={r.id} data-sid={r.id}>
            <div className="sb-row-head">
              <GoLink cls="sb-session" id={r.id} name={name} kind="session" keyName={`session:${r.id}`} title={t("sb.openSession", { title: name })}>
                <span className="sb-session-name">{name}</span>
                {r.archived ? <span className="chip sb-archived">{t("sb.archived")}</span> : null}
                <span className="sb-row-summary" data-tone={r.needs ? "failed" : r.counts.working ? "working" : undefined}>{countsText(r.counts, BOARD_STATES)}</span>
              </GoLink>
              <div className="sb-cells" role="group" aria-label={name}>
                {r.agents.map((a: any) => (
                  <button
                    className="sb-cell" type="button" key={a.id} data-id={a.id} data-state={a.state} data-sb-key={`cell:${a.id}`}
                    data-needs={boardNeeds(a) ? "1" : undefined} data-dim={boardMatches(a, s.filter, s.query) ? undefined : "1"}
                    aria-pressed={String(a.id === s.selected) as "true" | "false"} aria-label={t("sb.cell", { name: a.name, state: stateText(t, a) })} title={a.name}
                    onClick={() => sbPick(a.id)}
                  >
                    <span className="sb-cell-core">{boardNeeds(a) ? "!" : ""}</span>
                  </button>
                ))}
                {r.older ? <span className="sb-older" title={t("sb.olderTitle", { count: r.older })}>{t("sb.older", { count: r.older })}</span> : null}
              </div>
            </div>
            {tiles.length ? (
              <div className="sb-live" role="group" aria-label={t("sb.atWork")}>
                {tiles.map((a: any) => {
                  const now = nowText(a), meta = metaText(t, a, s.offset);
                  return (
                    <button className="sb-tile" type="button" key={a.id} data-id={a.id} data-sb-key={`tile:${a.id}`} aria-pressed={String(a.id === s.selected) as "true" | "false"} aria-label={t("sb.tileLabel", { name: a.name, now })} title={`${a.name}: ${now}`} onClick={() => sbPick(a.id)}>
                      <span className="sb-tile-head">
                        <Mark state="working" needs={false} />
                        <span className="sb-tile-name">{a.name}</span>
                        <span className="sb-tile-state">{t("sa.status.working")}</span>
                        {a.stalled ? <Stalled a={a} /> : null}
                      </span>
                      <span className="sb-tile-now">{now}</span>
                      {meta ? <span className="sb-tile-meta">{meta}</span> : null}
                    </button>
                  );
                })}
                {folds ? <button className="sb-more" type="button" data-unfold={r.id} data-sb-key={`more:${r.id}`} onClick={() => sbUnfold(r.id)}>{all ? t("sb.fewer") : t("sb.more", { count: more })}</button> : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function Needs({ s, rows }: { s: SbState; rows: any[] }) {
  const t = useT();
  const needs = boardNeedsList(rows) as any[];
  if (!needs.length) return <div className="sb-needs" id="sb-needs" hidden />;
  const titles = new Map(rows.map((r) => [r.id, sessionTitle(r.title)]));
  return (
    <div className="sb-needs" id="sb-needs">
      <div className="sb-label"><span>{t("sb.needs")}</span><span className="sb-needs-count">{String(needs.length)}</span></div>
      {needs.map((a) => (
        <button className="sb-need" type="button" key={a.id} data-id={a.id} data-sb-key={`need:${a.id}`} aria-pressed={String(a.id === s.selected) as "true" | "false"} onClick={() => sbPick(a.id)}>
          <Mark state="failed" needs />
          <span className="sb-need-main">
            <span className="sb-need-head"><b>{a.name}</b><span className="sb-need-what">{t("sb.needsFailed")}</span></span>
            <span className="sb-need-session">{titles.get(a.sid) || ""}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function Detail({ s, rows, phone }: { s: SbState; rows: any[]; phone: boolean }) {
  const t = useT();
  const a = s.view ? sbChosen(s) : null;
  if (!a) return <div className="sb-detail" id="sb-detail" hidden />;
  const row = rows.find((r) => r.id === a.sid);
  const stitle = sessionTitle(row ? row.title : "");
  const needs = boardNeeds(a);
  const facts: [string, ReactNode][] = [];
  facts.push(["sb.session", <dd key="s"><GoLink cls="sb-link" id={a.sid} name={stitle} kind="session" keyName="detail-session">{stitle}</GoLink></dd>]);
  const working = a.state === "working";
  facts.push([working ? "sb.running" : "sb.ended", (
    <dd className="sb-when" key="w" data-at={working && since(a) ? String(since(a)) : undefined}>
      {working ? (since(a) ? <Elapsed at={since(a)} offset={s.offset} /> : "—") : a.answeredAt ? relTime(a.answeredAt - s.offset) : "—"}
    </dd>
  )]);
  if (a.asked) facts.push(["sb.asked", <dd className="sb-asked" key="a">{a.asked}</dd>]);
  // (Stage 5.0k, D267; after pi-pocket (MIT) a3783634) the model it runs on now, ↗ when not its parent's
  if (a.model) facts.push(["sb.model", <dd className="sb-model" key="m">{boardModelText(a.model, true)}{a.model.other ? <span className="sb-model-other" title={t("sb.modelOther")}> ↗</span> : null}</dd>]);
  if (a.workflow) facts.push(["wf.boardFactLabel", <dd className="sb-wf" key="f">{t("wf.boardFact", { run: a.workflow.run, node: a.workflow.node, attempt: a.workflow.attempt })}</dd>]); // (Stage 5.2l)
  if (working) facts.push(["sb.now", <dd className="sb-now" key="n">{nowText(a)}</dd>]);
  if (a.lastAt) facts.push(["sb.last", <dd className="sb-last" key="l">{lastText(a, s.offset)}{a.stalled ? <>{" "}<Stalled a={a} /></> : null}</dd>]);
  if (a.queued) facts.push(["sb.waiting", <dd className="sb-queued" key="q">{t("sb.queuedTitle", { count: a.queued })}</dd>]);
  if (a.state === "failed" && a.error) facts.push(["sb.error", <dd className="sb-error" key="e">{a.error}</dd>]);
  return (
    <div className="sb-detail" id="sb-detail" data-state={a.state}>
      <div className="sb-detail-head">
        <Mark state={a.state} needs={needs} />
        <span className="sb-detail-name">{a.name}</span>
        <span className="sb-detail-state" data-state={a.state}>{stateText(t, a)}</span>
        {phone ? <button className="icon-btn sb-detail-close" type="button" data-sb-key="detail-close" aria-label={t("sb.unselect")} title={t("sb.unselect")} onClick={sbUnpick}><Icon name="x" /></button> : null}
      </div>
      <dl className="sb-facts">{facts.flatMap(([k, v]) => [<dt key={`t:${k}`}>{t(k)}</dt>, v])}</dl>
      <div className="sb-actions">
        <GoLink cls="btn btn-primary sb-open" id={a.id} name={a.name} kind={a.workflow ? "workflow" : "subagent"} keyName="open" title={t("peek.openTitle")}>{t("sb.openOne")}</GoLink>
        {/* (Stage 5.6c, D276 supplement) a workflow node's Stop cancels the node: it says so */}
        {working ? <button className="btn btn-outline sb-stop" type="button" data-sb-key="stop" data-act="stop" title={a.workflow ? t("wf.cancelNodeTitle") : undefined} onClick={() => { void boardStop(); }}>{t(a.workflow ? "wf.cancelNode" : "sb.stop")}</button> : null}
        {needs ? <button className="btn btn-outline sb-dismiss" type="button" data-sb-key="dismiss" data-act="dismiss" title={t("sb.dismissTitle")} disabled={s.dismissing === `${a.id}:${a.answeredAt}`} onClick={() => { void boardDismiss(); }}>{t("sb.dismiss")}</button> : null}
      </div>
    </div>
  );
}

export default function Board() {
  const t = useT();
  useLocale();
  const tab = useStore(rnStore, (x) => x.tab);
  const s = useStore(sbStore, (x) => x);
  const phone = usePhone();
  const rows = sbRows(s);
  const counts = boardCounts(rows);
  // the focus goes with the selection (the arrows): what a screen reader says and what Enter opens are the square shown
  useLayoutEffect(() => {
    if (!s.focusCell.id) return;
    const c = document.querySelector<HTMLElement>(`#sb-main .sb-cell[data-id="${CSS.escape(s.focusCell.id)}"]`);
    if (c) { c.focus({ preventScroll: true }); c.scrollIntoView?.({ block: "nearest" }); }
  }, [s.focusCell.seq]); // eslint-disable-line react-hooks/exhaustive-deps
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!s.on || e.nativeEvent.isComposing || e.keyCode === 229) return;
    const target = e.target as HTMLElement;
    const typing = target.matches?.('[data-ui-key="sb-q"]');
    // Esc and Tab are the board's (it closes, Tab stays in the panel), but this Esc in the search with words clears them
    if (e.key === "Escape") {
      if (typing && s.query) { e.preventDefault(); e.stopPropagation(); sbQuery(""); }
      return;
    }
    if (e.key === "Tab" || typing || e.altKey || e.ctrlKey || e.metaKey) return;
    const cell = target.closest?.(".sb-cell") as HTMLElement | null;
    if (e.key === "Enter") {
      if (cell) { e.preventDefault(); sbGo(cell.dataset.id!); }
      else if (s.selected && !target.closest("button, a, input")) { e.preventDefault(); sbGo(s.selected); }
      return;
    }
    if (sbMove(e.key)) e.preventDefault();
  };
  return (
    <div className="sb-pane" id="sb-board" role="tabpanel" aria-labelledby="rn-tab-subagents" hidden={tab !== "subagents"} onKeyDown={keys}>
      <div className="sb-head">
        <p className="sb-sub" id="sb-sub">{s.view ? t("sb.sub", { count: counts.total, sessions: rows.length }) : ""}</p>
        <UiInput uiKey="sb-q" value={s.query} onInput={sbQuery} lead="search" cls="sb-search" placeholder={t("sb.search")} label={t("sb.search")} />
      </div>
      <Summary s={s} counts={counts} />
      <div className="sb-body">
        <Needs s={s} rows={rows} />
        <Main s={s} rows={rows} phone={phone} />
        <Detail s={s} rows={rows} phone={phone} />
      </div>
      {/* the card's outcome line (Stop or Dismiss refused, failed again): one live region */}
      <p className="sb-msg" id="sb-msg" role="status">{s.msg}</p>
      <p className="sb-keys" id="sb-keys">{t("sb.keysHint")}</p>
    </div>
  );
}
