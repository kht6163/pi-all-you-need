// The agent map's inside (Stage 11.9y, D607; design-dag-todo §4.7, design-dag-view §4.5–4.7, MKA): the head (the title
// (Stage 12.0c: the pane is beside its session, no session's title), List | Graph — this browser's, localStorage piayn.agmap.view —, Go to running once
// the person scrolled, Close) and the bands (web/lib/agent-graph.ts agentMap): the to-do plan, under it a run a node
// handed work to, the other runs at work, the agents no node names, the ended runs; a band folds by its head (this
// browser's, piayn.agmap.fold; the agents' and the ended runs' start folded while something else shows). A band in the
// graph view: its cards placed top to bottom by layoutGraph for the band's own width (measured; Stage 12.1o, D617: at
// every width, a phone too — before, columns left to right and a list under 420 px) with a transform and a width each,
// set through the CSSOM (no style attribute), over an aria-hidden SVG of its edges; in the list view the same DOM flows
// by level with no SVG, each card saying what it waits for ("← t1, t2"). A card of a linked session is a link that
// previews it (data-peek), a card of mine a focusable box that opens to its whole note; Retry and Fold are buttons
// beside a card, never in a link. Text only.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { fmtElapsed } from "../../lib/core-tools.ts";
import { subagentNowText, subagentGroupCounts, subagentGroupText, subagentStatusKey } from "../../lib/subagents.ts";
import { teamStatusKey } from "../../lib/teams.ts";
import { WF_SYMBOL, wfHead, wfNodeLine } from "../../lib/workflows.ts";
import { AGENT_SYMBOL, TODO_SYMBOL, agState, agentMap, layoutGraph, mapFollow, mapProgress, todoWaits, GRAPH_WIDTH, type MapChild, type MapProgress, type MapRun, type TodoCard } from "../../lib/agent-graph.ts";
import { wf } from "../workflows/store.ts";
import { wfAsk } from "../workflows/ask.ts";
import { agm, closeAgentMap } from "./store.ts";

/** A state's class: amap-n--<an allowed word> (lib agState). */
const amapCls = (w: string): string => `amap-n--${agState(w)}`;
const VIEW_KEY = "piayn.agmap.view", FOLD_KEY = "piayn.agmap.fold";
const read = (k: string): string => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const write = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch {} };
const readFolds = (): Record<string, boolean> => { try { const o = JSON.parse(read(FOLD_KEY) || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; } };

type Graph = { key: string; nodes: { id: string; deps: string[] }[]; card: (id: string) => ReactNode; colHead: (n: number) => string; hot?: Set<string> };

/** One band's cards: placed top to bottom for the band's width (graph) or flowing by level (list). */
function Cards({ g, graph }: { g: Graph; graph: boolean }) {
  const outer = useRef<HTMLDivElement | null>(null), box = useRef<HTMLDivElement | null>(null);
  // the band's own width (a band under a node is narrower than the pane); not measured (no layout yet): GRAPH_WIDTH
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = outer.current;
    if (!el || !graph) return;
    const take = () => { const w = Math.floor(el.clientWidth); if (w > 0) setWidth((x) => (x === w ? x : w)); };
    take();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(take);
    ro.observe(el);
    return () => ro.disconnect();
  }, [graph]);
  const lay = useMemo(() => layoutGraph(g.nodes, width || GRAPH_WIDTH), [JSON.stringify(g.nodes), width]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.width = graph ? `${lay.width}px` : "";
    el.style.height = graph ? `${lay.height}px` : "";
    for (const n of el.querySelectorAll<HTMLElement>("[data-k]")) {
      const p = graph ? lay.pos[n.dataset.k!] : undefined;
      n.style.transform = p ? `translate(${p.x}px, ${p.y}px)` : "";
      n.style.width = p ? `${lay.card}px` : "";
    }
    for (const n of el.querySelectorAll<HTMLElement>(".amap-col-h")) {
      const y = graph ? lay.heads[Number(n.dataset.col) - 1] : undefined;
      n.style.transform = y !== undefined ? `translate(0, ${y}px)` : "";
      n.style.width = y !== undefined ? `${lay.width}px` : "";
    }
  });
  return (
    <div className={`amap-graph ${graph ? "amap-graph--on" : "amap-graph--list"}`} ref={outer}>
      <div className="amap-cards" ref={box}>
        {graph ? (
          <svg className="amap-edges" aria-hidden="true" width={lay.width} height={lay.height}>
            {lay.edges.map((e) => <path key={`${e.from}>${e.to}`} className={g.hot?.has(e.to) ? "amap-e amap-e--hot" : "amap-e"} d={e.d} />)}
          </svg>
        ) : null}
        <ol className="amap-cols">
          {lay.levels.map((c, i) => (
            <li className="amap-col" key={i}>
              <p className="amap-col-h" data-col={i + 1}>{g.colHead(i + 1)}</p>
              <ul className="amap-col-cards">{c.map((id) => <li className="amap-slot" data-k={id} key={id}>{g.card(id)}</li>)}</ul>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** A card's box: a link that previews a session, else a focusable box. */
function Box({ cls, sid, name, kind, label, k, children, onOpen, open }: { cls: string; sid?: string; name?: string; kind?: string; label: string; k: string; children: ReactNode; onOpen?: () => void; open?: boolean }) {
  if (sid) return <a className={`amap-n ${cls}`} href={`#${sid}`} data-peek={sid} data-peek-name={name} data-peek-kind={kind} data-f={k} aria-label={label}>{children}</a>;
  return (
    <div className={`amap-n ${cls}${open ? " amap-n--open" : ""}`} tabIndex={0} data-f={k} aria-label={label} aria-expanded={onOpen ? open : undefined}
      onClick={onOpen} onKeyDown={(e) => { if (onOpen && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onOpen(); } }}>{children}</div>
  );
}

const since = (now: number, at?: number): string => (at && at > 0 ? fmtElapsed(Math.max(0, now - at)) : "");

function TodoCardView({ c, plan, prog, now, graph, folded, onFold, asking }: { c: TodoCard; plan: TodoCard[]; prog: Record<string, MapProgress>; now: number; graph: boolean; folded?: boolean; onFold?: () => void; asking: string[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const n = c.node, o = c.owner;
  const waits = todoWaits(n, plan.map((x) => x.node));
  const word = t(`todo.live.${c.live}`);
  const child = (o.kind === "subagent" || o.kind === "team") ? o.child : undefined;
  // (Stage 12.0f, D614) by {workflow, node}: this card is that run node's too (its session, its line, its Retry)
  const rn = o.kind === "workflow" && o.run ? o.node : undefined, run = o.kind === "workflow" ? o.run : undefined;
  const sid = child?.id ?? rn?.sessionId;
  const p = sid ? prog[sid] : undefined;
  const rnLine = rn && run ? (wfNodeLine(rn, run, now, p || null) as { kind: string; text: string }[]) : [];
  const rnTime = rnLine.find((x) => x.kind === "elapsed" || x.kind === "took")?.text || "";
  const time = rn ? rnTime : c.live === "doing" || c.live === "delegated" ? since(now, n.since) : "";
  const chip = o.kind === "me" ? <span className="amap-by amap-by--me">{t("todo.byMe")}</span>
    : o.kind === "workflow" ? <span className="amap-by"><Icon name="activity" cls="amap-bi" />{t("wf.card", { name: o.name })}{rn ? ` · ${rn.id}` : ""}</span>
    : child ? <span className="amap-by"><Icon name={o.kind === "team" ? "users" : "sparkle"} cls="amap-bi" />{o.name}</span>
    : <span className="amap-by amap-by--plan">{t("todo.byPlanned", { name: o.name })}</span>;
  const third = [
    waits.length && (!graph || c.live === "waiting") ? t("ag.needs", { ids: waits.join(", ") }) : "",
    n.note || "",
    p && child?.status === "working" ? subagentNowText(p.now, child.asked) : "",
    p?.todo ? `☑ ${p.todo.done}/${p.todo.total}` : "",
    rn ? rnLine.filter((x) => x.kind !== "elapsed" && x.kind !== "took" && x.kind !== "turn").map((x) => x.text).join(" · ") : o.kind === "workflow" && o.run ? wfHead(o.run) : "",
  ].filter(Boolean).join(" · ");
  const label = `${n.id} ${n.title}, ${word}${waits.length ? `, ${t("ag.needs", { ids: waits.join(", ") })}` : ""}`;
  return (
    <>
      <Box cls={`amap-t ${amapCls(c.live)}`} sid={sid} name={rn && run ? `${run.name || run.id} · ${rn.id}` : o.kind !== "me" ? o.name : undefined} kind={o.kind} label={label} k={`todo/${n.id}`}
        onOpen={sid ? undefined : n.note ? () => setOpen(!open) : undefined} open={open}>
        <span className="amap-l1"><span className="amap-sym" aria-hidden="true">{TODO_SYMBOL[c.live]}</span><span className="amap-id">{n.id}</span><span className="amap-tt">{n.title}</span></span>
        <span className="amap-l2">{chip}{rn?.branch ? <BranchChip b={rn.branch} /> : null}<span className="amap-st">{time ? `${word} · ${time}` : word}</span></span>
        {third ? <span className="amap-l3">{third}</span> : null}
        {open && n.note ? <span className="amap-note">{n.note}</span> : null}
      </Box>
      {onFold ? <button className="amap-fold" type="button" aria-expanded={!folded} onClick={onFold}>{t(folded ? "ag.unfold" : "ag.fold")}</button> : null}
      {rn && run && rn.retryable && (rn.state === "failed" || rn.state === "stopped") ? (
        <button className="chip-btn amap-retry" type="button" disabled={asking.includes(run.id) || asking.includes(`${run.id}/${rn.id}`)} onClick={() => void wfAsk(run, "retry", [rn.id])}>{t("wf.retry")}</button>
      ) : null}
    </>
  );
}

/** (Stage 12.0g, D615) a worktree node's branch, as the card's owner chip */
const BranchChip = ({ b }: { b: string }) => <span className="amap-by amap-wt" title={b}><Icon name="git-branch" cls="amap-bi" />{b}</span>;

function RunCardView({ run, id, prog, now, asking }: { run: MapRun; id: string; prog: Record<string, MapProgress>; now: number; asking: string[] }) {
  const t = useT();
  const n = run.nodes.find((x) => x.id === id)!;
  const p = n.sessionId ? prog[n.sessionId] : undefined;
  const parts = wfNodeLine(n, run, now, p || null) as { kind: string; text: string }[];
  const time = parts.find((x) => x.kind === "elapsed" || x.kind === "took")?.text || "";
  const line = parts.filter((x) => x.kind !== "elapsed" && x.kind !== "took" && x.kind !== "turn").map((x) => x.text).join(" · ");
  const model = n.model ? n.model.slice(n.model.lastIndexOf("/") + 1) : "";
  const word = t(`wf.state.${n.state}`);
  const label = `${n.id}, ${word}${n.dependsOn.length ? `, ${t("ag.needs", { ids: n.dependsOn.join(", ") })}` : ""}${time ? `, ${time}` : ""}`;
  return (
    <>
      <Box cls={`amap-w ${amapCls(n.state)}`} sid={n.sessionId} name={`${run.name || run.id} · ${n.id}`} kind="workflow" label={label} k={`${run.id}/${n.id}`}>
        <span className="amap-l1"><span className="amap-sym" aria-hidden="true">{WF_SYMBOL[n.state] || "·"}</span><span className="amap-id">{n.id}</span>{time ? <span className="amap-time">{time}</span> : null}</span>
        <span className="amap-l2">{n.branch ? <BranchChip b={n.branch} /> : null}<span className="amap-st">{model ? `${word} · ${model}` : word}</span></span>
        {line ? <span className="amap-l3">{line}</span> : null}
      </Box>
      {n.retryable && (n.state === "failed" || n.state === "stopped") ? (
        <button className="chip-btn amap-retry" type="button" disabled={asking.includes(run.id) || asking.includes(`${run.id}/${n.id}`)} onClick={() => void wfAsk(run, "retry", [n.id])}>{t("wf.retry")}</button>
      ) : null}
    </>
  );
}

function AgentCardView({ c, prog, now }: { c: MapChild; prog: Record<string, MapProgress>; now: number }) {
  const t = useT();
  const p = prog[c.id];
  const word = t(c.kind === "team" ? teamStatusKey(c.status) : subagentStatusKey(c.status));
  const st = p?.stalled ? t("sb.stalled") : p?.since ? `${word} · ${since(now, p.since)}` : word;
  const line = [c.status === "working" ? subagentNowText(p?.now, c.asked) : c.status === "failed" ? c.error || "" : c.asked || "", p?.todo ? `☑ ${p.todo.done}/${p.todo.total}` : ""].filter(Boolean).join(" · ");
  return (
    <Box cls={`amap-a ${amapCls(p?.stalled ? "stalled" : c.status)}`} sid={c.id} name={c.name} kind={c.kind} label={`${c.name}, ${p?.stalled ? t("sb.stalled") : word}`} k={`agent/${c.id}`}>
      <span className="amap-l1"><span className="amap-sym" aria-hidden="true">{AGENT_SYMBOL[c.status] || "·"}</span><Icon name={c.kind === "team" ? "users" : "sparkle"} cls="amap-bi" /><span className="amap-tt">{c.name}</span></span>
      <span className="amap-l2"><span className="amap-st" title={p?.stalled ? t("sb.stalledTitle") : undefined}>{st}</span></span>
      {line ? <span className="amap-l3">{line}</span> : null}
    </Box>
  );
}

/** A band: its head (a fold button with its title and words) and, unfolded, its body. */
function Band({ id, title, words, folded, onFold, sub, children }: { id: string; title: ReactNode; words?: string; folded: boolean; onFold: () => void; sub?: boolean; children?: ReactNode }) {
  return (
    <section className={sub ? "amap-band amap-band--sub" : "amap-band"} data-band={id}>
      <h3 className="amap-band-h">
        <button className="amap-tog" type="button" aria-expanded={!folded} onClick={onFold}><span className="amap-tog-i" aria-hidden="true">{folded ? "▸" : "▾"}</span><span className="amap-bt">{title}</span>{words ? <span className="amap-bs">{words}</span> : null}</button>
      </h3>
      {folded ? null : children}
    </section>
  );
}

export function AgBody() {
  const t = useT();
  const state = useStore(stores().session, (s) => s.state);
  const want = useStore(agm, (s) => s.run), seq = useStore(agm, (s) => s.seq);
  const asking = useStore(wf, (s) => s.asking);
  const now = Math.max(useNow(), Date.now());
  const [view, setView] = useState(() => (read(VIEW_KEY) === "list" ? "list" : "graph"));
  const [folds, setFolds] = useState(readFolds);
  const [away, setAway] = useState(false);
  const body = useRef<HTMLDivElement | null>(null), ours = useRef(0);
  const graph = view === "graph";
  const m = useMemo(() => agentMap(state), [state]);
  const prog = useMemo(() => mapProgress(state), [state]);
  const many = m.todo.length + Object.keys(m.under).length + m.live.length > 0;
  const folded = (key: string, dflt: boolean) => (key in folds ? folds[key]! : dflt);
  const fold = (key: string, dflt: boolean) => { const next = { ...folds, [key]: !folded(key, dflt) }; setFolds(next); write(FOLD_KEY, JSON.stringify(next)); };
  const pick = (v: "list" | "graph") => { setView(v); write(VIEW_KEY, v); };
  const follow = mapFollow(m);
  // following what runs: to it at opening and when it changes, until the person scrolls (then Go to running shows)
  const go = (k: string) => {
    const el = k ? [...(body.current?.querySelectorAll<HTMLElement>("[data-f]") ?? [])].find((x) => x.dataset.f === k) : null;
    if (!el) return;
    ours.current = Date.now();
    const still = typeof matchMedia !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: still ? "auto" : "smooth" });
  };
  useEffect(() => { setAway(false); }, [seq]);
  useEffect(() => {
    if (want) { [...(body.current?.querySelectorAll<HTMLElement>("[data-run]") ?? [])].find((x) => x.dataset.run === want)?.scrollIntoView?.({ block: "start" }); ours.current = Date.now(); return; }
    if (!away) go(follow);
  }, [follow, seq, want, graph]);
  const scrolled = () => { if (Date.now() - ours.current > 800) setAway(true); };

  const runBand = (r: MapRun, key: string, head: ReactNode, dflt: boolean, sub?: boolean) => {
    const f = !(want === r.id) && folded(key, dflt);
    return (
      <div className="amap-run" data-run={r.id} key={key}>
        <Band id={key} title={head} words={`${t(`wf.status.${r.status}`)} · ${wfHead(r)}`} folded={f} onFold={() => fold(key, dflt)} sub={sub}>
          <Cards graph={graph} g={{
            key, nodes: r.nodes.map((n) => ({ id: n.id, deps: n.dependsOn })), colHead: (i) => t("ag.wave", { n: i }),
            hot: new Set(r.nodes.filter((n) => n.state === "running").map((n) => n.id)),
            card: (id) => <RunCardView run={r} id={id} prog={prog} now={now} asking={asking} />,
          }} />
        </Band>
      </div>
    );
  };
  const counts = [t("todo.done", { done: m.count.done, total: m.count.total }), m.count.handed ? t("todo.handed", { count: m.count.handed }) : "", m.count.check ? t("todo.check", { count: m.count.check }) : ""].filter(Boolean).join(" · ");
  const ended = new Set(["completed", "failed", "cancelled"]);
  return (
    <>
      <div className="amap-head">
        <h2 className="amap-h" id="amap-title">{t("ag.title")}</h2>
        <div className="amap-seg" role="group" aria-label={t("ag.title")}>
          <button type="button" className={graph ? "amap-seg-b" : "amap-seg-b amap-seg-b--on"} aria-pressed={!graph} onClick={() => pick("list")}>{t("ag.viewList")}</button>
          <button type="button" className={graph ? "amap-seg-b amap-seg-b--on" : "amap-seg-b"} aria-pressed={graph} onClick={() => pick("graph")}>{t("ag.viewGraph")}</button>
        </div>
        {away && follow ? <button type="button" className="chip-btn amap-follow" onClick={() => { setAway(false); go(follow); }}>{t("ag.follow")}</button> : null}
        <button className="icon-btn amap-x" type="button" aria-label={t("ag.close")} title={t("ag.close")} onClick={() => closeAgentMap(true)}><Icon name="x" /></button>
      </div>
      <div className="amap-body" ref={body} onScroll={scrolled} onWheel={scrolled} onTouchMove={scrolled}>
        {m.todo.length ? (
          <Band id="todo" title={t("todo.title")} words={counts} folded={folded("todo", false)} onFold={() => fold("todo", false)}>
            <Cards graph={graph} g={{
              key: "todo", nodes: m.todo.map((c) => ({ id: c.node.id, deps: c.node.after ?? [] })), colHead: (i) => String(i),
              hot: new Set(m.todo.filter((c) => c.live === "doing" || c.live === "delegated").map((c) => c.node.id)),
              card: (id) => {
                const c = m.todo.find((x) => x.node.id === id)!, r = m.under[id];
                const key = `under:${id}`, dflt = !!r && ended.has(r.status);
                return <TodoCardView c={c} plan={m.todo} prog={prog} now={now} graph={graph} asking={asking} {...(r ? { folded: !(want === r.id) && folded(key, dflt), onFold: () => fold(key, dflt) } : {})} />;
              },
            }} />
            {m.todo.filter((c) => m.under[c.node.id]).map((c) => {
              const r = m.under[c.node.id]!, key = `under:${c.node.id}`, dflt = ended.has(r.status);
              return !(want === r.id) && folded(key, dflt) ? null : runBand(r, `run:${r.id}`, t("ag.under", { id: c.node.id, run: t("wf.card", { name: r.name || r.id }) }), false, true);
            })}
          </Band>
        ) : null}
        {m.live.map((r) => runBand(r, `run:${r.id}`, t("wf.card", { name: r.name || r.id }), false))}
        {m.agents.length ? (
          <Band id="agents" title={t("ag.agents")} words={subagentGroupText(subagentGroupCounts(m.agents))} folded={folded("agents", many)} onFold={() => fold("agents", many)}>
            <ul className="amap-flow">{m.agents.map((c) => <li className="amap-slot" key={`${c.kind}:${c.id}`}><AgentCardView c={c} prog={prog} now={now} /></li>)}</ul>
          </Band>
        ) : null}
        {m.ended.map((r) => runBand(r, `run:${r.id}`, t("wf.card", { name: r.name || r.id }), true))}
        {many || m.agents.length || m.ended.length ? null : <p className="amap-empty">{t("ag.empty")}</p>}
      </div>
    </>
  );
}
