// The Work map's inside (Stage 11.9y, D607; design-dag-todo §4.7, design-dag-view §4.5–4.7, MKA): the head (the title
// (Stage 12.0c: the pane is beside its session, no session's title), List | Graph — this browser's, localStorage piayn.agmap.view —, Go to running once
// the person scrolled, Close) and the bands (web/lib/agent-graph.ts agentMap): the to-do plan, under it a run a node
// handed work to, the other runs at work, the other agents (no node names them), the ended runs in one group; a band
// folds by its head (this browser's, piayn.agmap.fold; the other agents and the ended runs start folded while something
// else shows). A band in the graph view: its cards placed top to bottom by layoutGraph for the band's own width
// (measured; Stage 12.1o, D617: at every width, a phone too) and its cards' measured heights, with a transform and a
// width each set through the CSSOM (no style attribute), over an aria-hidden SVG of its edges (arrowheads; the edges
// into a card at work in the live colour); in the list view the same DOM flows by level with no SVG, each card saying
// what it waits for ("← t1, t2"). A card of a linked session is a link that previews it (data-peek), a card of mine a
// focusable box that opens to its whole note; Retry and Fold are buttons beside a card, never in a link. Text only.
// (Stage 12.2a, D621; design 12.2 §3) Seen at a glance: above the bands a summary line (a chip per group of states with
// its count — a click goes to its first card, again to the next — and the plan's done bar) and the "working now" box
// (what works now and what waits its turn, with the tool it runs); a card is a state pill (a mark, the word, the time:
// how long at work, or how long it took), the owner chip at the right, the id and the title (three lines at most), the
// result (two lines), and a badge line when there is something to count (a linked session's files, commits and tests,
// feedback — state the server sends from track C / D on). The cards are one roving tab stop (↑ ↓ between levels, ← →
// within one, Home / End, ] / [ the next / previous card that needs attention); a polite live region says a card's new
// state (one sentence for the changes of five seconds).
// (Stage 12.2f, D621; design 12.2 §3.4) A card is one button: its click (Enter, Space) shows its detail in the graph's
// place (Detail.tsx, a lazy chunk of its own) — a linked session's card no longer previews it (its detail's "View
// session" does: D607's peek moved there), mine no longer unfolds its note (the detail has it); the working-now box's
// rows open their card's detail too. Back (its ← Work map, Esc, a phone's Back) shows the graph where it was: its scroll
// and the focus on the card. A card's badge line says how many times a person's redo reopened it (state `reopened`).
// (Stage 12.4b, D633: back as before 12.2f) a card with a session of its own (a subagent's, a team member's, a workflow
// node's; a step handed to one) opens that session's conversation — the preview (D607), its feedback box at its foot
// (PeekFeedback.tsx) — by click, Enter, Space or the working-now box's row; only the others (mine, one not started)
// show the detail, whose ↑ ↓ step through those only.
// (Stage 12.2g, D623) The live region's sentence is the store's (`said`: the detail's feedback box says there too); the
// summary's "Needs a check" counts the feedback answers this browser has not seen (auto.ts answersNew) and goes to them.
// (Stage 12.3b, D625; design jobs §1) A plan of more than one job (state progress.jobs, lib mapJobs): a band per
// job in place of the one "To-do" band — the jobs needing attention, those at work by last activity, the ended ones under
// "Ended jobs n" folded to a line (unfolded by the person: kept by a key with when it ended, so a reopened job unfolds);
// a job's head: its state pill, name, done of total, owners, last activity, Show in chat (./jump.ts), a bar; inside, its
// cards' graph (its nodes only) and the runs its nodes handed work to. One job or none: as before.
// (Stage 12.4b, D632; mock .wt/notes/12.3/mocks/amap-layout, 2nd) A to-do band (the plan's, a job's) is drawn by what
// links its nodes (lib todoGroups): Tasks (the open nodes linked to none, a row each), a Chain box per linked set (its
// own small graph, no level heads, its links in words on each card; the most urgent first; its done head folded at its
// head's right), then "✓ Done n" (the done tasks, the chains all done) and "Dropped n" folded lines. The folds are this
// pane's state only (never kept). The detail's ↑ ↓, the keys and a summary chip follow that order (a card behind a fold:
// the fold opens). The list view: the same groups. (Stage 12.9t, D667; D632 had the map's structure words English in
// every language, D666 only those on a line with translated words translated) every word in the map follows the
// language — the groups' and bands' names, List | Graph, the detail's and the feedback box's heads and buttons; only the
// name Work map stays English. A job head's "n/m" word is the run head's done (ja, ko, zh-CN), not the waves' word.
// (Stage 12.4d, D635; mock .wt/notes/12.4/mocks/amap-pills ②) The states as icons: a pill (a card's head, a task's row,
// a Tasks or Chain box's head, a job's head), a summary chip, the plan's numbers, the filter's Active, a working-now row
// show a state's icon (one shape a state: Mark) and the time or the number, the translated word off the screen (a
// title, a screen reader's .amap-said, a button's aria-label); the detail's pill keeps its word shown. ? at the
// summary's end opens what the icons mean (Legend); a first-use line under the summary says it once (Got it: this
// browser's, piayn.agmap.legend).
// (Stage 12.9h, D664; mock .wt/notes/12.9/mocks/amap-dedup, 2nd, A) Less said twice: no filter row (a job's band says
// its state and name; the kept pick is no longer read); the ended jobs behind one folded line "Ended jobs n" with when
// the last ended (this pane's state, as a group's fold; a way in to a card or a job behind it opens it); the summary's ✓
// only for two open jobs or more (one: its head says it), no bar at 0; the working-now box leaves out the rows whose card
// the map shows unfolded (none left: no box); the groups flat (no Tasks or Chain box: a small head — only for two groups
// or more, or a fold at it — and a rule between); the graph view says the links by its arrows only (the list view keeps
// a card's line of links); no "Me" on a card, a job's head or a working-now row (the detail keeps it); a card's first
// line only for a pill with a time, else the mark at its title's start and the owner chip at its title line's right.
// (Stage 12.9j, D664 supplement) a job's head names its owners only folded; the summary has no working chip at 0 (?
// stays) and, for a plan of no jobs, no ✓ chip or bar (its To-do band's head says done of total); a phone's card shows a
// not-yet-handed owner's icon and name only.
// (Stage 12.9o, D664 supplement) a Tasks or Chain head says its word only (no state pill, no count); ? is in the head
// beside List | Graph (no chip: no summary line); a phone's not-handed chip reads its sentence to a screen reader.
import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { fmtElapsed } from "../../lib/core-tools.ts";
import { subagentNowText, subagentGroupCounts, subagentGroupText, subagentStatusKey } from "../../lib/subagents.ts";
import { teamStatusKey } from "../../lib/teams.ts";
import { wfCounts, wfHead, wfNodeLine } from "../../lib/workflows.ts";
import { MAP_CATS, agState, agentMap, cardWord, flowText, groupsOrder, groupState, jobOfKey, layoutGraph, mapCat, mapFeedback, mapFollow, mapJobs, mapNow, mapProgress, mapSummary, todoGroups, todoRels, todoWaits, BOX_CHAIN, GRAPH_WIDTH, type AgentMap, type Box as LayBox, type MapChild, type MapFeedback, type MapJob, type MapJobState, type MapProgress, type MapRun, type NowRow, type SumCat, type TodoCard, type TodoChain } from "../../lib/agent-graph.ts";
import { fmtClock } from "../../lib/core-sessions.ts";
import { jumpToEntry } from "./jump.ts";
import { wf } from "../workflows/store.ts";
import { wfAsk } from "../workflows/ask.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { agm, closeAgentMap, closeDetail, openDetail, say } from "./store.ts";
import { peekOpen } from "../peek/store.ts";
import { answersNew } from "./auto.ts";
import type { DetailTarget } from "./Detail.tsx";

/** (Stage 12.2f) The detail: a lazy chunk of its own (the pane's chunk does not hold it). */
const Detail = lazy(() => chunk(withCss("agent-graph", import("./Detail.tsx"))).then((m) => ({ default: m.Detail })));

/** A state's class: amap-n--<an allowed word> (lib agState). */
const amapCls = (w: string): string => `amap-n--${agState(w)}`;
const VIEW_KEY = "piayn.agmap.view", FOLD_KEY = "piayn.agmap.fold";
const read = (k: string): string => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const write = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch {} };
const readFolds = (): Record<string, boolean> => { try { const o = JSON.parse(read(FOLD_KEY) || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; } };
/**
 * The states a mark shows with an icon of the sprite (the others: a filled dot at work — it pulses —, a ring waiting).
 * (Stage 12.4d, D635; mock .wt/notes/12.4/mocks/amap-pills) each of the eight states its own shape, the word off the
 * screen: needs a check a triangle (was the circled "!", round as blocked's), waiting its turn a clock (was the ring,
 * as waiting), held blocked's.
 */
const MARK: Record<string, string> = { done: "check", completed: "check", idle: "check", failed: "x", stopped: "x", reported: "triangle-alert", stalled: "triangle-alert", held: "circle-stop", blocked: "circle-stop", dropped: "minus", cancelled: "minus", skipped: "minus", "queued-turn": "clock", queued: "clock" };
const DOT = new Set(["doing", "delegated", "running", "working"]);
/** A state's mark (aria-hidden: the word says it — shown, or a title and a screen reader's). */
const Mark = ({ w }: { w: string }) => (MARK[w] ? <Icon name={MARK[w]} cls={`amap-pi amap-pi--${MARK[w]}`} /> : <span className={DOT.has(w) ? "amap-pd amap-pd--on" : "amap-pd"} aria-hidden="true" />);
/** The cards needing attention (] / [): at work, to check, blocked, failed. */
const ATTN = new Set<string>(["working", "check", "blocked", "failed"]);
/** The card a word's sentence starts with: "Decision:" (a note's decision, design §3.3) in bold. */
const DECIDED = /^((?:결정|Decision|決定|决定)\s*[:：])/;
const Third = ({ text }: { text: string }) => {
  const m = text.match(DECIDED);
  return <span className="amap-l3" title={text}>{m ? <><b>{m[1]}</b>{text.slice(m[1].length)}</> : text}</span>;
};

/** `colHead`: a level's head line (none: no head lines — a chain's small graph, Stage 12.4b); `box`: the layout's sizes. */
type Graph = { key: string; label: string; nodes: { id: string; deps: string[] }[]; card: (id: string) => ReactNode; colHead?: (n: number, ids: string[]) => string; hot?: Set<string>; box?: LayBox };

/** One band's cards: placed top to bottom for the band's width and the cards' measured heights (graph) or flowing by level (list). */
function Cards({ g, graph }: { g: Graph; graph: boolean }) {
  const outer = useRef<HTMLDivElement | null>(null), box = useRef<HTMLDivElement | null>(null);
  const arrow = `amap-arr-${g.key.replace(/[^\w-]/g, "_")}`;
  // the band's own width (a band under a node is narrower than the pane); not measured (no layout yet): GRAPH_WIDTH
  const [width, setWidth] = useState(0);
  // (Stage 12.2a, D621) each card's height (its slot's, measured): a line of a level is as tall as its tallest card
  const [heights, setHeights] = useState<Record<string, number>>({});
  const shape = JSON.stringify(g.nodes);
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
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !graph) return;
    const take = () => {
      const next: Record<string, number> = {};
      for (const s of el.querySelectorAll<HTMLElement>("[data-k]")) { const h = Math.ceil(s.offsetHeight); if (h > 0) next[s.dataset.k!] = h; }
      setHeights((x) => (JSON.stringify(x) === JSON.stringify(next) ? x : next));
    };
    take();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(take);
    for (const s of el.querySelectorAll<HTMLElement>("[data-k]")) ro.observe(s);
    return () => ro.disconnect();
  }, [graph, shape]);
  const lay = useMemo(() => layoutGraph(g.nodes, width || GRAPH_WIDTH, g.box, heights), [shape, width, JSON.stringify(heights), g.box]);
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
      // (a band with arcs: the heads right of their margin)
      n.style.transform = y !== undefined ? `translate(${lay.lane}px, ${y}px)` : "";
      n.style.width = y !== undefined ? `${lay.width - lay.lane}px` : "";
    }
  });
  return (
    <div className={`amap-graph ${graph ? "amap-graph--on" : "amap-graph--list"}`} ref={outer}>
      <div className="amap-cards" ref={box}>
        {graph ? (
          <svg className="amap-edges" aria-hidden="true" width={lay.width} height={lay.height}>
            <defs>
              <marker id={arrow} className="amap-arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L8 4L0 8z" /></marker>
              <marker id={`${arrow}-hot`} className="amap-arr amap-arr--hot" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L8 4L0 8z" /></marker>
            </defs>
            {lay.edges.map((e) => {
              const hot = !!g.hot?.has(e.to);
              return <path key={`${e.from}>${e.to}`} className={hot ? "amap-e amap-e--hot" : "amap-e"} d={e.d} markerEnd={`url(#${hot ? `${arrow}-hot` : arrow})`} />;
            })}
          </svg>
        ) : null}
        <ol className="amap-cols" aria-label={g.label}>
          {lay.levels.map((c, i) => (
            <li className="amap-col" key={i}>
              {g.colHead ? <p className="amap-col-h" data-col={i + 1}>{g.colHead(i + 1, c)}</p> : null}
              <ul className="amap-col-cards">{c.map((id) => <li className="amap-slot" data-k={id} key={id}>{g.card(id)}</li>)}</ul>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** The roving tab stop: the card key that takes Tab (the others -1), set by the body. */
const Roving = createContext<string>("");
/** (Stage 12.2f) What a card's click does: its detail (the body's, which keeps the graph's scroll first). */
const Open = createContext<(k: string) => void>(openDetail);

/** A card's box (Stage 12.2f: one button, every card): its click, Enter or Space shows its detail. */
function Box({ cls, label, k, children }: { cls: string; label: string; k: string; children: ReactNode }) {
  const tab = useContext(Roving) === k ? 0 : -1, open = useContext(Open);
  return (
    <div className={`amap-n ${cls}`} role="button" tabIndex={tab} data-f={k} aria-label={label}
      onClick={() => open(k)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(k); } }}>{children}</div>
  );
}

const since = (now: number, at?: number): string => (at && at > 0 ? fmtElapsed(Math.max(0, now - at)) : "");
/**
 * The pill (every state pill of the map draws here): a mark, the state's word, the time. (Stage 12.4d, D635) The word
 * off the screen — its title (with the time) and a screen reader's (.amap-said) —, the mark and the time shown; no time:
 * a round chip. `words`: the word shown too (the detail's head, where there is room).
 */
export const Pill = ({ w, word, time, words, cls }: { w: string; word: string; time?: string; words?: boolean; cls?: string }) => (words
  ? <span className={cls ? `amap-st ${cls}` : "amap-st"}><Mark w={w} /><span>{time ? `${word} · ${time}` : word}</span></span>
  : <span className={`amap-st amap-st--ico${time ? "" : " amap-st--solo"}${cls ? ` ${cls}` : ""}`} title={time ? `${word} · ${time}` : word}>
    <Mark w={w} /><span className="amap-said">{word}</span>{time ? <span className="amap-tm">{time}</span> : null}
  </span>);

/** (Stage 12.4d, D635) A count with its state's icon (a band's numbers): the sentence its title and a screen reader's, the icon and the number shown. */
const Count = ({ w, cat, n, said }: { w: string; cat: string; n: string; said: string }) => (
  <span className={`amap-bw amap-bw--${cat}`} title={said}><Mark w={w} /><span className="amap-said">{said}</span><span aria-hidden="true">{n}</span></span>
);

/** The badge line (design §3.3): a linked session's files, commits, tests; feedback; (Stage 12.2f) how many times a person's redo reopened it — only what there is. */
function Badges({ p, fb, extra, reopened }: { p?: MapProgress; fb?: MapFeedback; extra?: ReactNode; reopened?: number }) {
  const t = useT();
  const w = p?.work;
  const parts: ReactNode[] = [];
  if (reopened) parts.push(<span key="r">{t("ag.b.reopened", { count: reopened })}</span>);
  if (w?.files) parts.push(<span key="f">{t("ag.b.files", { count: w.files })}</span>);
  if (w?.commits) parts.push(<span key="c">{t("ag.b.commits", { count: w.commits })}</span>);
  if (w && (w.testsPass || w.testsFail)) parts.push(<span key="t">{t("ag.b.tests", { pass: w.testsPass, fail: w.testsFail })}</span>);
  if (fb?.open) parts.push(<span key="o" className="amap-b-fb">{t("ag.b.fbOpen", { count: fb.open })}</span>);
  if (fb?.answered) parts.push(<span key="a" className="amap-b-ok">{t("ag.b.fbAnswered", { count: fb.answered })}</span>);
  if (!parts.length && !extra) return null;
  return <span className="amap-bd">{extra}{parts}</span>;
}

type T = (k: string, p?: Record<string, unknown>) => string;
/** (Stage 12.2f) A to-do card's facts, the card's and its detail's: its word and time, its owner's chip, the session it links. */
function todoFacts(t: T, c: TodoCard, plan: TodoCard[], prog: Record<string, MapProgress>, fbs: Record<string, MapFeedback>, now: number) {
  const n = c.node, o = c.owner, w = cardWord(c);
  const waits = todoWaits(n, plan.map((x) => x.node));
  const word = c.turn ? t("ag.turn") : t(`todo.live.${c.live}`);
  const child = (o.kind === "subagent" || o.kind === "team") ? o.child : undefined;
  // (Stage 12.0f, D614) by {workflow, node}: this card is that run node's too (its session, its line, its Retry)
  const rn = o.kind === "workflow" && o.run ? o.node : undefined, run = o.kind === "workflow" ? o.run : undefined;
  const sid = child?.id ?? rn?.sessionId;
  const p = sid ? prog[sid] : undefined;
  const rnLine = rn && run ? (wfNodeLine(rn, run, now, p || null) as { kind: string; text: string }[]) : [];
  const rnTime = rnLine.find((x) => x.kind === "elapsed" || x.kind === "took")?.text || "";
  // (Stage 12.2a, D621) at work or waiting its turn: how long; done: how long it took (doneAt − startedAt, the first
  // doing — Stage 12.2b's; a node from before has only since)
  const from = n.startedAt ?? n.since;
  const took = c.live === "done" && n.doneAt && from && n.doneAt >= from ? fmtElapsed(n.doneAt - from) : "";
  const time = rn ? rnTime : c.live === "doing" || c.live === "delegated" ? since(now, n.since) : took;
  const chip = o.kind === "me" ? <span className="amap-by amap-by--me">{t("todo.byMe")}</span>
    : o.kind === "workflow" ? <span className="amap-by"><Icon name="activity" cls="amap-bi" /><span className="amap-byn">{t("wf.card", { name: o.name })}{rn ? ` · ${rn.id}` : ""}</span></span>
    : child ? <span className="amap-by"><Icon name={o.kind === "team" ? "users" : "sparkle"} cls="amap-bi" /><span className="amap-byn">{o.name}</span></span>
    // (Stage 12.9j) not handed yet: the sentence ("To hand to x") on a desktop; a phone's card shows the icon and the name
    // only (CSS, max-width 899 px — the sentence cut the name off at the title line's 45%); the sentence its title and name
    // (Stage 12.9o) no aria-label on a span; (Stage 12.9p) the card (a button, its own name) says the sentence: the chip
    // hidden from a screen reader, not read twice
    : <span className="amap-by amap-by--plan" title={t("todo.byPlanned", { name: o.name })} aria-hidden="true">
      <Icon name={o.kind === "team" ? "users" : "sparkle"} cls="amap-bi amap-by-pi" /><span className="amap-byn"><span className="amap-byw">{t("todo.byPlanned", { name: o.name })}</span><span className="amap-byo">{o.name}</span></span>
    </span>;
  const fb = fbs[`todo:${n.id}`];
  // (Stage 12.9p) its owner: handed ("handed to x"), or not yet ("To hand to x", the plan chip's sentence)
  const planned = o.kind !== "me" && o.kind !== "workflow" && !child;
  const label = [`${n.id}, ${n.title}`, time ? `${word} ${time}` : word, o.kind === "me" ? "" : planned ? t("todo.byPlanned", { name: o.name }) : t("ag.aOwner", { name: rn ? `${o.name} · ${rn.id}` : o.name }),
    waits.length ? t("ag.aWaits", { ids: waits.join(", ") }) : "", fb?.open ? t("ag.b.fbOpen", { count: fb.open }) : ""].filter(Boolean).join(", ");
  const peekName = rn && run ? `${run.name || run.id} · ${rn.id}` : o.kind !== "me" ? o.name : undefined;
  return { n, o, w, waits, word, child, rn, run, sid, p, rnLine, time, chip, fb, label, peekName };
}

type Rels = ReturnType<typeof todoRels>;
/**
 * (Stage 12.4b, D632; the mock's line B) A chain card's links: "Waiting a · b ✓ → c" — the open ones first, the done
 * ones with ✓, then what waits for it. Too wide for its card: hidden in turn (the done ones from the end, the → ones
 * after the first, the word as "←", the open ones after the first), "+n" saying how many (green: all done; their ids
 * its title).
 */
function RelLine({ rel }: { rel: Rels }) {
  const t = useT();
  const el = useRef<HTMLSpanElement | null>(null);
  const word = t("todo.live.waiting");
  const fit = () => {
    const box = el.current;
    if (!box) return;
    const more = box.querySelector<HTMLElement>(".amap-rel-more"), k = box.querySelector<HTMLElement>(".amap-rel-k");
    const ws = [...box.querySelectorAll<HTMLElement>(".amap-rel-w")], fs = [...box.querySelectorAll<HTMLElement>(".amap-rel-f")];
    for (const x of [...ws, ...fs]) x.hidden = false;
    if (more) more.hidden = true;
    if (k) { k.textContent = word; k.removeAttribute("title"); }
    const done = ws.filter((x) => x.classList.contains("amap-rel-w--done")), open = ws.filter((x) => !done.includes(x));
    const order: (HTMLElement | "short")[] = [...done.slice(open.length ? 0 : 1).reverse(), ...fs.slice(1).reverse(), "short", ...open.slice(1).reverse()];
    const hid: HTMLElement[] = [];
    for (const x of order) {
      if (box.scrollWidth <= box.clientWidth + 1) break;
      if (x === "short") { if (k) { k.textContent = "←"; k.title = word; } continue; }
      x.hidden = true;
      hid.push(x);
      if (more) {
        more.hidden = false;
        more.textContent = `+${hid.length}`;
        more.classList.toggle("amap-rel-more--done", hid.every((h) => done.includes(h)));
        more.title = hid.map((h) => h.dataset.id).join(", ");
      }
    }
  };
  useLayoutEffect(fit);
  useEffect(() => {
    const box = el.current;
    if (!box || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  if (!rel.waits.length && !rel.next.length) return null;
  return (
    <span className="amap-rel" ref={el}>
      {rel.waits.length ? <span className="amap-rel-k">{word}</span> : null}
      {rel.waits.map((x, i) => <span key={x.id} data-id={x.id} className={x.done ? "amap-rel-w amap-rel-w--done" : "amap-rel-w"}>{`${i ? "· " : ""}${x.id}${x.done ? "✓" : ""}`}</span>)}
      <span className="amap-rel-more" hidden />
      {rel.next.map((id, i) => <span key={id} data-id={id} className="amap-rel-f">{`${i ? "· " : "→ "}${id}`}</span>)}
    </span>
  );
}

/** Beside a to-do card or row: the fold of the run its node handed work to (▸ / ▾), Retry for a failed workflow node. */
function TodoExtras({ c, folded, onFold, asking }: { c: TodoCard; folded?: boolean; onFold?: () => void; asking: string[] }) {
  const t = useT();
  const o = c.owner, rn = o.kind === "workflow" && o.run ? o.node : undefined, run = o.kind === "workflow" ? o.run : undefined;
  return (
    <>
      {onFold ? <button className="amap-fold" type="button" aria-expanded={!folded} aria-label={t(folded ? "ag.unfold" : "ag.fold")} title={t(folded ? "ag.unfold" : "ag.fold")} onClick={onFold}><span aria-hidden="true">{folded ? "▸" : "▾"}</span></button> : null}
      {rn && run && rn.retryable && (rn.state === "failed" || rn.state === "stopped") ? (
        <button className="chip-btn amap-retry" type="button" disabled={asking.includes(run.id) || asking.includes(`${run.id}/${rn.id}`)} onClick={() => void wfAsk(run, "retry", [rn.id])}>{t("wf.retry")}</button>
      ) : null}
    </>
  );
}

/** (Stage 12.4b, D632) A task's row (a node linked to no other, a done or dropped one unfolded): the pill, the id, the title, the owner, the time — one button as a card is. */
function TodoRowView({ c, plan, prog, fbs, now, folded, onFold, asking }: { c: TodoCard; plan: TodoCard[]; prog: Record<string, MapProgress>; fbs: Record<string, MapFeedback>; now: number; folded?: boolean; onFold?: () => void; asking: string[] }) {
  const t = useT();
  const { n, o, w, word, time, chip, label, rn } = todoFacts(t, c, plan, prog, fbs, now);
  // (Stage 12.9h, D664) mine: no owner chip; nothing beside the title (no chip, no time): amap-row--bare (a phone keeps the title beside the mark)
  const owner = o.kind === "me" ? null : chip, bare = !owner && !time && !rn?.branch;
  return (
    <>
      <Box cls={`amap-t amap-row${bare ? " amap-row--bare" : ""} ${amapCls(w)}`} label={label} k={`todo/${n.id}`}>
        <Pill w={w} word={word} />
        <span className="amap-row-t" title={`${n.id} ${n.title}`}><span className="amap-id">{n.id}</span> {n.title}</span>
        {rn?.branch ? <BranchChip b={rn.branch} /> : null}
        {owner}
        {time ? <span className="amap-row-tm">{time}</span> : null}
      </Box>
      <TodoExtras c={c} folded={folded} onFold={onFold} asking={asking} />
    </>
  );
}

function TodoCardView({ c, plan, prog, fbs, now, folded, onFold, asking, reopened, rel }: { c: TodoCard; plan: TodoCard[]; prog: Record<string, MapProgress>; fbs: Record<string, MapFeedback>; now: number; folded?: boolean; onFold?: () => void; asking: string[]; reopened?: number; rel?: Rels }) {
  const t = useT();
  const { n, o, w, word, child, rn, p, rnLine, time, chip, fb, label } = todoFacts(t, c, plan, prog, fbs, now);
  // (Stage 12.9h, D664) what it waits for: the arrows (graph) or its line of links (list) — no "← a" line
  const third = [
    n.note || "",
    // (Stage 12.5d, D645) handed off to one that answered but waits for its own background task
    child?.waking && c.live === "delegated" ? t("ag.bgWaits") : "",
    p && child?.status === "working" && !c.turn ? subagentNowText(p.now, child.asked) : "",
    p?.todo ? `☑ ${p.todo.done}/${p.todo.total}` : "",
    rn ? rnLine.filter((x) => x.kind !== "elapsed" && x.kind !== "took" && x.kind !== "turn").map((x) => x.text).join(" · ") : o.kind === "workflow" && o.run ? wfHead(o.run) : "",
  ].filter(Boolean).join(" · ");
  return (
    <>
      <Box cls={`amap-t ${amapCls(w)}`} label={label} k={`todo/${n.id}`}>
        <CardHead w={w} word={word} time={time} chip={o.kind === "me" ? null : chip} title={`${n.id} ${n.title}`}><span className="amap-id">{n.id}</span> {n.title}</CardHead>
        {third ? <Third text={third} /> : null}
        <Badges p={p} fb={fb} reopened={reopened} extra={rn?.branch ? <BranchChip b={rn.branch} /> : undefined} />
        {rel ? <RelLine rel={rel} /> : null}
      </Box>
      <TodoExtras c={c} folded={folded} onFold={onFold} asking={asking} />
    </>
  );
}

/**
 * (Stage 12.9h, D664) A card's state and title: a first line (the pill, the owner chip) only for a pill with a time (at
 * work, how long it took); else the mark at the title's start and the owner chip at the title line's right.
 */
function CardHead({ w, word, time, chip, title, children }: { w: string; word: string; time?: string; chip?: ReactNode; title?: string; children: ReactNode }) {
  if (time) return <><span className="amap-l1"><Pill w={w} word={word} time={time} />{chip}</span><span className="amap-tt" title={title}>{children}</span></>;
  const tt = <span className="amap-tt" title={title}><Pill w={w} word={word} cls="amap-st--in" />{children}</span>;
  return chip ? <span className="amap-tl">{tt}{chip}</span> : tt;
}

/** (Stage 12.0g, D615) a worktree node's branch, on the card's badge line (Stage 12.2a) */
const BranchChip = ({ b }: { b: string }) => <span className="amap-by amap-wt" title={b}><Icon name="git-branch" cls="amap-bi" /><span className="amap-byn">{b}</span></span>;

/** (Stage 12.2f) A run node card's facts, the card's and its detail's. */
function runFacts(t: T, run: MapRun, id: string, prog: Record<string, MapProgress>, fbs: Record<string, MapFeedback>, now: number) {
  const n = run.nodes.find((x) => x.id === id)!;
  const p = n.sessionId ? prog[n.sessionId] : undefined;
  const parts = wfNodeLine(n, run, now, p || null) as { kind: string; text: string }[];
  const time = parts.find((x) => x.kind === "elapsed" || x.kind === "took")?.text || "";
  const line = parts.filter((x) => x.kind !== "elapsed" && x.kind !== "took" && x.kind !== "turn").map((x) => x.text).join(" · ");
  const model = n.model ? n.model.slice(n.model.lastIndexOf("/") + 1) : "";
  const word = t(`wf.state.${n.state}`);
  const fb = fbs[`wf:${run.id}:${n.id}`];
  const label = [n.id, time ? `${word} ${time}` : word, n.dependsOn.length ? t("ag.aWaits", { ids: n.dependsOn.join(", ") }) : "", fb?.open ? t("ag.b.fbOpen", { count: fb.open }) : ""].filter(Boolean).join(", ");
  return { n, p, time, line, model, word, fb, label };
}

function RunCardView({ run, id, prog, fbs, now, asking }: { run: MapRun; id: string; prog: Record<string, MapProgress>; fbs: Record<string, MapFeedback>; now: number; asking: string[] }) {
  const t = useT();
  const { n, p, time, line, model, word, fb, label } = runFacts(t, run, id, prog, fbs, now);
  return (
    <>
      <Box cls={`amap-w ${amapCls(n.state)}`} label={label} k={`${run.id}/${n.id}`}>
        <CardHead w={n.state} word={word} time={time} chip={model ? <span className="amap-by"><span className="amap-byn">{model}</span></span> : null}><span className="amap-id">{n.id}</span></CardHead>
        {line ? <Third text={line} /> : null}
        <Badges p={p} fb={fb} extra={n.branch ? <BranchChip b={n.branch} /> : undefined} />
      </Box>
      {n.retryable && (n.state === "failed" || n.state === "stopped") ? (
        <button className="chip-btn amap-retry" type="button" disabled={asking.includes(run.id) || asking.includes(`${run.id}/${n.id}`)} onClick={() => void wfAsk(run, "retry", [n.id])}>{t("wf.retry")}</button>
      ) : null}
    </>
  );
}

/** (Stage 12.2f) An agent card's facts, the card's and its detail's. */
function agentFacts(t: T, c: MapChild, prog: Record<string, MapProgress>, fbs: Record<string, MapFeedback>, now: number) {
  const p = prog[c.id];
  const w = p?.stalled ? "stalled" : c.status;
  const word = p?.stalled ? t("sb.stalled") : t(c.kind === "team" ? teamStatusKey(c.status) : subagentStatusKey(c.status));
  const time = p?.stalled ? "" : since(now, p?.since);
  // (Stage 12.5d, D645) idle, but one of its own background tasks will wake it: says so first
  const line = [c.waking ? t("ag.bgWaits") : "", c.status === "working" ? subagentNowText(p?.now, c.asked) : c.status === "failed" ? c.error || "" : c.asked || "", p?.todo ? `☑ ${p.todo.done}/${p.todo.total}` : ""].filter(Boolean).join(" · ");
  const fb = fbs[`agent:${c.kind}:${c.id}`];
  const chip = <span className="amap-by"><Icon name={c.kind === "team" ? "users" : "sparkle"} cls="amap-bi" /><span className="amap-byn">{c.name}</span></span>;
  return { p, w, word, time, line, fb, chip };
}

function AgentCardView({ c, prog, fbs, now }: { c: MapChild; prog: Record<string, MapProgress>; fbs: Record<string, MapFeedback>; now: number }) {
  const t = useT();
  const { p, w, word, time, line, fb } = agentFacts(t, c, prog, fbs, now);
  return (
    <Box cls={`amap-a ${amapCls(w)}`} label={[c.name, time ? `${word} ${time}` : word].join(", ")} k={`agent/${c.id}`}>
      <CardHead w={w} word={word} time={time} title={p?.stalled ? t("sb.stalledTitle") : undefined}><Icon name={c.kind === "team" ? "users" : "sparkle"} cls="amap-bi" /> {c.name}</CardHead>
      {line ? <Third text={line} /> : null}
      <Badges p={p} fb={fb} />
    </Box>
  );
}

/** (Stage 12.2f) The keys of a band's cards in the graph's order (its levels), for the detail's previous / next. */
const bandOrder = (nodes: { id: string; deps: string[] }[], key: (id: string) => string): string[] => layoutGraph(nodes, GRAPH_WIDTH).levels.flat().map(key);
/** (Stage 12.2f) How many times a person's redo reopened each to-do node (state.progress.nodes[].reopened, Stage 12.2b). */
function reopenedOf(state: any): Record<string, number> {
  const out: Record<string, number> = {}, ns = state?.progress?.nodes;
  if (Array.isArray(ns)) for (const n of ns) if (n && typeof n.id === "string" && Number.isSafeInteger(n.reopened) && n.reopened > 0) out[n.id] = n.reopened;
  return out;
}
/** (Stage 12.2f) A raw subagent's model and tools (state.subagents[]: model "<provider>/<id>", toolset). */
function childMeta(state: any, id: string | undefined): { model?: string; toolset?: string } {
  const s = id && Array.isArray(state?.subagents) ? state.subagents.find((x: any) => x && x.id === id) : undefined;
  const model = typeof s?.model === "string" ? s.model.slice(s.model.lastIndexOf("/") + 1).slice(0, 80) : "";
  const toolset = typeof s?.toolset === "string" ? s.toolset.slice(0, 40) : "";
  return { ...(model ? { model } : {}), ...(toolset ? { toolset } : {}) };
}

/** A workflow node's states before it starts (src/workflows.ts send: feedback_node_not_started). */
const PENDING = new Set(["pending", "queued"]);
/** (Stage 12.2f) The detail's facts of card `k` (its data-f key) in the map; undefined: no such card now. */
function detailOf(t: T, k: string, m: AgentMap, prog: Record<string, MapProgress>, fbs: Record<string, MapFeedback>, now: number, state: any, reo: Record<string, number>, jobs: MapJob[] | null): DetailTarget | undefined {
  if (k.startsWith("todo/")) {
    const c = m.todo.find((x) => `todo/${x.node.id}` === k);
    if (!c) return undefined;
    // (Stage 12.3b, D625) its band: its job's cards (a plan of one job: the plan)
    const band = jobs?.find((j) => j.todo.includes(c))?.todo ?? m.todo;
    const f = todoFacts(t, c, band, prog, fbs, now);
    // (Stage 12.4b, D632) its band's cards in the order drawn (its groups, every fold open), its level in its chain
    const drawn = groupsOrder(band);
    const order = drawn.ids.map((id) => `todo/${id}`);
    // (Stage 12.9z) its receiver's short name — the chip's owner, a workflow's node by its id —, and whether it has started:
    // a child not started (none of that name), a workflow not run, its node pending (src/features/feedback.ts find refuses them)
    const unstarted = (f.o.kind === "subagent" || f.o.kind === "team") ? !f.child : f.o.kind === "workflow" ? !f.run || (!!f.rn && PENDING.has(f.rn.state)) : false;
    // (Stage 13.0a) handed to a whole workflow, no node named: the server refuses it whatever the run does (feedback_workflow_run)
    const by = c.node.by as { workflow?: string; node?: string } | undefined;
    const whole = f.o.kind === "workflow" && !!by && typeof by.workflow === "string" && by.node === undefined;
    return {
      k, work: `todo:${c.node.id}`, id: c.node.id, title: c.node.title, w: f.w, word: f.word, time: f.time, chip: f.chip, waits: f.waits, level: drawn.level[c.node.id] ?? 0, order,
      ...(f.o.kind === "me" ? {} : { who: f.rn ? f.rn.id : f.o.name, ...(unstarted ? { unstarted } : {}), ...(whole ? { whole } : {}) }),
      ...(f.sid ? { sid: f.sid, peekName: f.peekName, peekKind: f.o.kind } : {}), p: f.p, fb: f.fb, mine: f.o.kind === "me", ...(reo[c.node.id] ? { reopened: reo[c.node.id] } : {}),
      ...(f.rn?.model ? { model: f.rn.model.slice(f.rn.model.lastIndexOf("/") + 1) } : {}), ...(f.rn?.toolset ? { toolset: f.rn.toolset } : {}), ...childMeta(state, f.child?.id),
      ...(f.rn && f.run && f.rn.retryable && (f.rn.state === "failed" || f.rn.state === "stopped") ? { retry: { run: f.run, node: f.rn.id } } : {}),
    };
  }
  if (k.startsWith("agent/")) {
    const c = m.agents.find((x) => `agent/${x.id}` === k);
    if (!c) return undefined;
    const f = agentFacts(t, c, prog, fbs, now);
    return {
      k, work: `agent:${c.kind}:${c.id}`, id: "", title: c.name, w: f.w, word: f.word, time: f.time, chip: f.chip, waits: [], level: 0, order: m.agents.map((x) => `agent/${x.id}`),
      sid: c.id, peekName: c.name, peekKind: c.kind, who: c.name, p: f.p, fb: f.fb, mine: false, ...childMeta(state, c.id),
    };
  }
  for (const r of [...Object.values(m.under), ...m.live, ...m.ended]) {
    const n = r.nodes.find((x) => `${r.id}/${x.id}` === k);
    if (!n) continue;
    const f = runFacts(t, r, n.id, prog, fbs, now);
    const nodes = r.nodes.map((x) => ({ id: x.id, deps: x.dependsOn }));
    return {
      k, work: `wf:${r.id}:${n.id}`, id: n.id, title: t("wf.card", { name: r.name || r.id }), w: n.state, word: f.word, time: f.time,
      chip: <span className="amap-by"><Icon name="activity" cls="amap-bi" /><span className="amap-byn">{t("wf.card", { name: r.name || r.id })}</span></span>,
      waits: n.dependsOn, level: n.wave || 0, order: bandOrder(nodes, (id) => `${r.id}/${id}`), who: n.id, ...(PENDING.has(n.state) ? { unstarted: true } : {}),
      ...(n.sessionId ? { sid: n.sessionId, peekName: `${r.name || r.id} · ${n.id}`, peekKind: "workflow" } : {}), p: f.p, fb: f.fb, mine: false,
      ...(f.model ? { model: f.model } : {}), ...(n.toolset ? { toolset: n.toolset } : {}),
      ...(n.retryable && (n.state === "failed" || n.state === "stopped") ? { retry: { run: r, node: n.id } } : {}),
    };
  }
  return undefined;
}

/** (Stage 12.4b, D633) Card `k`'s facts from the session's state alone (its preview's feedback box, PeekFeedback.tsx); undefined: no such card now. */
export function cardTarget(t: T, k: string, state: any, now: number): DetailTarget | undefined {
  const m = agentMap(state);
  return detailOf(t, k, m, mapProgress(state), mapFeedback(state), now, state, reopenedOf(state), mapJobs(state, m));
}

/** A band: its head (a fold button with its title and words) and, unfolded, its body. */
function Band({ id, title, words, folded, onFold, sub, children }: { id: string; title: ReactNode; words?: ReactNode; folded: boolean; onFold: () => void; sub?: boolean; children?: ReactNode }) {
  return (
    <section className={sub ? "amap-band amap-band--sub" : "amap-band"} data-band={id}>
      <h3 className="amap-band-h">
        <button className="amap-tog" type="button" aria-expanded={!folded} onClick={onFold}><span className="amap-tog-i" aria-hidden="true">{folded ? "▸" : "▾"}</span><span className="amap-bt">{title}</span>{words ? <span className="amap-bs">{words}</span> : null}</button>
      </h3>
      {folded ? null : children}
    </section>
  );
}

/** (Stage 12.2a, D621) The summary line: a chip per group some card is in (Stage 12.9p: no done chip, no bar). */
/** (Stage 12.2g) A card's key (data-f) from its work key (todo:<id>, wf:<run>:<node>, agent:<kind>:<sid>). */
export function cardKeyOf(work: string): string {
  const [kind, a = "", b = ""] = work.split(":");
  return kind === "todo" ? `todo/${a}` : kind === "wf" ? `${a}/${b}` : kind === "agent" ? `agent/${b}` : "";
}

/** (Stage 12.2a; Stage 12.2g: "Needs a check" counts the feedback answers this browser has not seen — `checks` the cards to check, `answers` those answers.) */
/**
 * (Stage 12.9p, D664 supplement; was Stage 12.9h's ✓ chip for two open jobs or more, D621's bar) no ✓ chip, no bar: the
 * summary does not say again what a head says — each job's head its done of total (and its bar), a plan of no jobs its
 * To-do band's head, each run its band's head (runWords). (Stage 12.9j) working: only when some (D621 had it always).
 * (Stage 12.9q) a plan of runs only: no working or failed chip for its runs' nodes either (lib mapSummary) — each run's
 * head says its state and its failed count.
 */
function Summary({ keys, onGo, checks, answers }: { keys: Record<SumCat, string[]>; onGo: (cat: SumCat) => void; checks: number; answers: number }) {
  const t = useT();
  // (Stage 12.4d, D635) a chip: its state's icon and its number; its sentence (ag.sum.*) its name and its title
  const said = (c: SumCat) => c === "check" ? [checks ? t("ag.sum.check", { count: checks }) : "", answers ? t("ag.sum.fbAnswers", { count: answers }) : ""].filter(Boolean).join(" · ") : t(`ag.sum.${c}`, { count: keys[c].length });
  const shown = (c: SumCat) => c === "check" ? [checks ? String(checks) : "", answers ? `💬 ${answers}` : ""].filter(Boolean).join(" · ") : String(keys[c].length);
  const [first, setFirst] = useState(() => read(LEGEND_KEY) !== "1");
  // (Stage 12.9o) ? is in the pane's head: no chip, no summary line (the first-use line still shows, at its place)
  const cats = MAP_CATS.filter((c) => keys[c].length);
  if (!cats.length && !first) return null;
  return (
    <div className="amap-sum-w">
      {cats.length ? <div className="amap-sum" role="group" aria-label={t("ag.sumLabel")}>
        {cats.map((c) => (
          <button key={c} type="button" className={`amap-sum-b amap-sum-b--${c}`} data-cat={c} aria-label={said(c)} title={said(c)} onClick={() => onGo(c)}>
            <Mark w={CAT_MARK[c]} />{shown(c)}
          </button>
        ))}
      </div> : null}
      {first ? (
        <div className="amap-first" role="note" aria-label={t("ag.lg.title")}>
          {LEGEND.map(([w, k]) => <span key={w} className={`amap-first-i amap-lg--${w}`}><Mark w={w} />{t(k)}</span>)}
          <button type="button" className="amap-first-ok" onClick={() => { write(LEGEND_KEY, "1"); setFirst(false); }}>{t("ag.lg.ok")}</button>
        </div>
      ) : null}
    </div>
  );
}

/** (Stage 12.4d, D635) A summary group's mark. */
const CAT_MARK: Record<SumCat, string> = { working: "doing", queued: "queued", check: "reported", blocked: "blocked", failed: "failed" };
/** (Stage 12.4d, D635) The legend's states: a state of the mark, its word's key, its line's key. */
const LEGEND: [string, string, string][] = [
  ["doing", "ag.lg.working", "ag.lg.d.working"], ["queued-turn", "ag.turn", "ag.lg.d.queued"], ["waiting", "todo.live.waiting", "ag.lg.d.waiting"],
  ["reported", "todo.live.reported", "ag.lg.d.check"], ["blocked", "todo.live.blocked", "ag.lg.d.blocked"], ["failed", "todo.live.failed", "ag.lg.d.failed"],
  ["done", "todo.live.done", "ag.lg.d.done"], ["dropped", "todo.live.dropped", "ag.lg.d.dropped"],
];
/** (Stage 12.4d, D635) The first-use line seen (Got it): this browser's. */
const LEGEND_KEY = "piayn.agmap.legend";

/**
 * (Stage 12.4d, D635) ? (Stage 12.9o: in the pane's head beside List | Graph, was at the summary's end; not in the
 * detail, which draws no head of the map): what the icons mean (a non-modal popover under the head, at its right). Opened: the focus in it; Esc
 * (heard before the pane's, which would close the pane) closes it and gives the focus back to ?; a press outside or
 * the focus leaving closes it.
 */
function Legend() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement | null>(null), pop = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = pop.current;
    if (!open || !el) return;
    el.focus({ preventScroll: true });
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
    const away = (e: Event) => { const x = e.target as Node | null; if (x && !el.contains(x) && !btn.current?.contains(x)) setOpen(false); };
    const left = (e: FocusEvent) => { const x = e.relatedTarget as Node | null; if (x && !el.contains(x) && x !== btn.current) setOpen(false); };
    el.addEventListener("keydown", key);
    el.addEventListener("focusout", left);
    document.addEventListener("pointerdown", away, true);
    return () => { el.removeEventListener("keydown", key); el.removeEventListener("focusout", left); document.removeEventListener("pointerdown", away, true); };
  }, [open]);
  return (
    <>
      <button type="button" className="amap-sum-help" ref={btn} aria-expanded={open} aria-controls="amap-legend" aria-label={t("ag.lg.title")} title={t("ag.lg.title")} onClick={() => setOpen((x) => !x)}><span aria-hidden="true">?</span></button>
      {open ? (
        <div className="amap-legend" id="amap-legend" role="dialog" aria-label={t("ag.lg.title")} tabIndex={-1} ref={pop}>
          <p className="amap-lg-h" aria-hidden="true">{t("ag.lg.title")}</p>
          <ul className="amap-lg-l">
            {LEGEND.map(([w, k, d]) => (
              <li key={w}><span className={`amap-lg-i amap-lg--${w}`}><Mark w={w} /></span><span className="amap-lg-w">{t(k)}</span><span className="amap-lg-d">{t(d)}</span></li>
            ))}
          </ul>
          <p className="amap-lg-n">{t("ag.lg.note")}</p>
        </div>
      ) : null}
    </>
  );
}

/** (Stage 12.2a, D621) The "working now" box: a row per card at work (then those waiting their turn); a click goes to the card. */
// ---- (Stage 12.3b, D625; design jobs §1) the jobs: a filter, a band per job
const JOB_WORD: Record<MapJobState, string> = { failed: "todo.live.failed", reported: "todo.live.reported", blocked: "todo.live.blocked", doing: "todo.live.doing", waiting: "todo.live.waiting", done: "todo.live.done" };
const jobName = (t: T, j: MapJob): string => j.name || t("ag.todo");

/** Who else does a job's work: a subagent, a team member, a workflow (its cards' owners; Stage 12.9h, D664: not me). */
function JobOwners({ j }: { j: MapJob }) {
  const os = j.owners.filter((o) => o.kind !== "me");
  if (!os.length) return null;
  return (
    <span className="amap-job-o">
      {os.slice(0, 4).map((o, i) => (
        <span key={`${o.kind}:${o.name}`} className="amap-job-ow">{i ? " · " : ""}<Icon name={o.kind === "workflow" ? "activity" : o.kind === "team" ? "users" : "sparkle"} cls="amap-bi" />{o.name}</span>
      ))}
      {os.length > 4 ? ` +${os.length - 4}` : ""}
    </span>
  );
}

/**
 * A job's band: its head (fold, state pill, name, done of total; its owners, its last activity or its start and end,
 * Show in chat, a bar) and, unfolded, its cards. An ended job folded, or an archived one (its nodes emptied by the
 * plan's limit): one line (an archived one does not unfold).
 */
function JobBand({ j, folded, onFold, sid, children }: { j: MapJob; folded: boolean; onFold: () => void; sid: string; children: ReactNode }) {
  const t = useT();
  const name = jobName(t, j), word = t(JOB_WORD[j.state]);
  const when = j.ended ? [fmtClock(j.at), j.endedAt ? fmtClock(j.endedAt) : ""].filter(Boolean).join(" – ") : t("ag.jobLast", { time: fmtClock(j.lastAt) });
  const go = j.from ? <button type="button" className="amap-job-go" onClick={() => void jumpToEntry(sid, j.from!)}>{t("ag.jobGo")}</button> : null;
  if (j.archived || (j.ended && folded)) {
    const inner = (
      <>
        <span className="amap-tog-i" aria-hidden="true">{j.archived ? "" : "▸"}</span>
        <span className="amap-jl-k"><Mark w={j.state} /></span>
        <span className="amap-jl-t">{name}</span>
        <span className="amap-jl-r"><b>{`${j.done}/${j.total}`}</b>{` · ${when}`}{j.archived ? ` · ${t("ag.jobArchived")}` : ""}</span>
      </>
    );
    return (
      <section className={`amap-job amap-job--line amap-job--${j.state}`} data-job={j.id}>
        <h3 className="amap-jl">{j.archived ? <span className="amap-jl-b" aria-label={`${name}, ${word}`}>{inner}</span>
          : <button type="button" className="amap-jl-b" aria-expanded="false" aria-label={`${name}, ${word}`} onClick={onFold}>{inner}</button>}</h3>
        {j.archived ? go : null}
      </section>
    );
  }
  return (
    <section className={`amap-job amap-job--${j.state}`} data-job={j.id}>
      <div className="amap-job-h">
        <h3 className="amap-job-t">
          <button type="button" className="amap-job-b" aria-expanded={!folded} onClick={onFold}>
            <span className="amap-tog-i" aria-hidden="true">{folded ? "▸" : "▾"}</span>
            <Pill w={j.state} word={word} cls="amap-job-st" />
            <span className="amap-job-n">{name}</span>
          </button>
        </h3>
        <span className="amap-job-c"><b>{`${j.done}/${j.total}`}</b> <small>{t("ag.jobSteps")}</small></span>
        {/* (Stage 12.9j, D664 supplement; mock N5) its owners only folded — unfolded, its cards' owner chips say them */}
        <p className="amap-job-m">{folded ? <JobOwners j={j} /> : null}<span className="amap-job-w">{when}</span>{go}</p>
        {j.done > 0 ? <progress className="amap-bar amap-job-bar" max={Math.max(1, j.total)} value={j.done} aria-hidden="true" /> : null}
      </div>
      {folded ? null : <div className="amap-job-in">{children}</div>}
    </section>
  );
}

function NowBox({ rows, prog, now, onGo }: { rows: NowRow[]; prog: Record<string, MapProgress>; now: number; onGo: (k: string) => void }) {
  const t = useT();
  const work = rows.filter((r) => !r.turn).length, wait = rows.length - work;
  return (
    <section className="amap-now" aria-labelledby="amap-now-h">
      <h3 className="amap-now-h" id="amap-now-h">{[t("ag.nowTitle", { count: work }), wait ? t("ag.nowQueued", { count: wait }) : ""].filter(Boolean).join(" · ")}</h3>
      <ul className="amap-now-l">
        {rows.map((r) => {
          const p = r.sid ? prog[r.sid] : undefined;
          const at = r.turn ? r.first ? t("ag.turnAfter", { id: r.first }) : t("ag.turn") : p ? subagentNowText(p.now, r.asked) : "";
          const d = [r.kind === "me" ? "" : r.who || "", at].filter(Boolean).join(" · "); // (Stage 12.9h: no "Me")
          return (
            <li key={r.key}>
              <button type="button" className={r.turn ? "amap-now-r amap-now-r--turn" : "amap-now-r"} data-go={r.key} onClick={() => onGo(r.key)}>
                <Mark w={r.turn ? "queued-turn" : "doing"} />
                <span className="amap-now-w"><b>{r.id}</b> {r.title}</span>
                <span className="amap-now-t">{since(now, r.since ?? p?.since)}</span>
                {d ? <span className="amap-now-d">{d}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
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
  const [cur, setCur] = useState("");
  const said = useStore(agm, (s) => s.said), seenN = useStore(agm, (s) => s.seen);
  const body = useRef<HTMLDivElement | null>(null), ours = useRef(0);
  const graph = view === "graph";
  const detail = useStore(agm, (s) => s.detail), sid = useStore(stores().session, (s) => String(s.sid || ""));
  const m = useMemo(() => agentMap(state), [state]);
  const reo = useMemo(() => reopenedOf(state), [state]);
  const prog = useMemo(() => mapProgress(state), [state]);
  const fbs = useMemo(() => mapFeedback(state), [state]);
  const sum = useMemo(() => mapSummary(m, prog), [m, prog]);
  // (Stage 12.2g) the feedback answers not seen here: "Needs a check" counts them, its chip goes to their cards too
  const fresh = useMemo(() => answersNew(sid, fbs), [sid, fbs, seenN]);
  const answers = Object.values(fresh).reduce((a, n) => a + n, 0);
  const catKeys = useMemo(() => {
    const more = Object.keys(fresh).map(cardKeyOf).filter((k) => k && !sum.keys.check.includes(k));
    return more.length ? { ...sum.keys, check: [...sum.keys.check, ...more] } : sum.keys;
  }, [sum, fresh]);
  const allRows = useMemo(() => mapNow(m), [m]);
  const many = m.todo.length + Object.keys(m.under).length + m.live.length > 0;
  const folded = (key: string, dflt: boolean) => (key in folds ? folds[key]! : dflt);
  const setFold = (key: string, v: boolean) => { const next = { ...folds, [key]: v }; setFolds(next); write(FOLD_KEY, JSON.stringify(next)); };
  const fold = (key: string, dflt: boolean) => setFold(key, !folded(key, dflt));
  // (Stage 12.3b, D625) a plan of more than one job: a band per job (null: one "To-do" band as before)
  const jobs = useMemo(() => mapJobs(state, m), [state, m]);
  const wantJob = useStore(agm, (s) => s.job);
  // (Stage 12.4b, D632) the groups' folds a person opened (a chain's done head, the done and dropped lines, a done
  // chain): this pane's only — never kept (opened again, or another session: all folded)
  const [opened, setOpened] = useState<{ sid: string; k: Record<string, true> }>({ sid: "", k: {} });
  const isOpen = (k: string) => opened.sid === sid && !!opened.k[k];
  const toggle = (k: string) => setOpened((o) => { const n = o.sid === sid ? { ...o.k } : {}; if (n[k]) delete n[k]; else n[k] = true; return { sid, k: n }; });
  // (Stage 12.9h) a path's "fold:<key>" is a job's own fold (kept, piayn.agmap.fold): unfolded; the others this pane's
  const openFolds = (ks: string[]) => {
    const kept = ks.filter((k) => k.startsWith("fold:")).map((k) => k.slice(5));
    if (kept.length) { const next = { ...folds, ...Object.fromEntries(kept.map((k) => [k, false])) }; setFolds(next); write(FOLD_KEY, JSON.stringify(next)); }
    const mine = ks.filter((k) => !k.startsWith("fold:"));
    if (mine.length) setOpened((o) => ({ sid, k: { ...(o.sid === sid ? o.k : {}), ...Object.fromEntries(mine.map((k) => [k, true as const])) } }));
  };
  /** A to-do card's band (its job's, else the plan's) and that band's key. */
  const bandOf = (id: string): { cs: TodoCard[]; bk: string } => {
    const j = jobs?.find((x) => x.todo.some((c) => c.node.id === id));
    return j ? { cs: j.todo, bk: `job:${j.id || "-"}` } : { cs: m.todo, bk: "todo" };
  };
  /**
   * The folds a card can be behind (to open before going to it): [] when it always shows with its band. (Stage 12.9h,
   * D664) a card of an ended job: the Ended jobs line ("jobs-ended") and the job's own fold ("fold:<its key>") first.
   */
  const foldPath = (k: string): string[] => {
    if (!k.startsWith("todo/")) return [];
    const id = k.slice(5), { cs, bk } = bandOf(id), g = todoGroups(cs);
    const j = jobs?.find((x) => x.todo.some((c) => c.node.id === id));
    const pre = [...(j?.ended ? ["jobs-ended"] : []), ...(j && !j.archived && folded(j.fold, j.ended) ? [`fold:${j.fold}`] : [])];
    if (g.done.includes(id)) return [...pre, `${bk}:done`];
    if (g.dropped.includes(id)) return [...pre, `${bk}:drop`];
    const dc = g.doneChains.find((c) => c.ids.includes(id));
    if (dc) return [...pre, `${bk}:done`, `${bk}:dc:${dc.ids[0]}`];
    const ch = g.chains.find((c) => c.head.includes(id));
    return ch ? [...pre, `${bk}:ch:${ch.ids[0]}`] : pre;
  };
  /** (Stage 12.9h) Whether a fold of a path is closed now. */
  const shut = (f: string): boolean => (f.startsWith("fold:") ? folded(f.slice(5), true) : !isOpen(f));
  /**
   * (Stage 12.9h, D664; mock notes N7) Whether the map shows card `k` unfolded now (by the folds, not by what was drawn):
   * a to-do card its band (the To-do band or its job's) open and no closed fold on its path; a run's node its band (one
   * under a step: that step's band and its own fold too); an agent's the agents' band.
   */
  const bandShown = (id: string): boolean => (jobs
    ? jobs.some((j) => !j.archived && j.todo.some((c) => c.node.id === id) && !folded(j.fold, j.ended) && (!j.ended || isOpen("jobs-ended")))
    : !folded("todo", false));
  const onMap = (k: string): boolean => {
    if (k.startsWith("todo/")) return bandShown(k.slice(5)) && !foldPath(k).some(shut);
    if (k.startsWith("agent/")) return !folded("agents", many);
    const r = [...Object.values(m.under), ...m.live].find((x) => k.startsWith(`${x.id}/`));
    if (!r) return false;
    if (want === r.id) return true;
    const step = Object.keys(m.under).find((x) => m.under[x] === r);
    const over = step === undefined || (bandShown(step) && !folded(`under:${step}`, ["completed", "failed", "cancelled"].includes(r.status)));
    return over && !folded(`run:${r.id}`, false);
  };
  const rows = allRows.filter((r) => !onMap(r.key));
  const pick = (v: "list" | "graph") => { setView(v); write(VIEW_KEY, v); };
  const follow = mapFollow(m);
  const cards = () => [...(body.current?.querySelectorAll<HTMLElement>("[data-f]") ?? [])];
  const card = (k: string) => (k ? cards().find((x) => x.dataset.f === k) : undefined);
  // following what runs: to it at opening and when it changes, until the person scrolls (then Go to running shows)
  const go = (k: string) => {
    const el = card(k);
    if (!el) return;
    ours.current = Date.now();
    const still = typeof matchMedia !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: still ? "auto" : "smooth" });
  };
  /** To a card by the person's choice (the summary, the box, a key): it takes the tab stop and the focus. */
  const goFocus = (el: HTMLElement | undefined) => {
    if (!el) return;
    setCur(el.dataset.f!);
    el.tabIndex = 0;
    el.focus();
    el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };
  useEffect(() => { setAway(false); }, [seq]);
  // (Stage 12.2f) a card's detail: the graph's scroll kept for the way back; back, the graph as it was and the focus on
  // the card (the last one the detail showed: ↑ ↓ step through its band); another session: the graph
  const kept = useRef({ top: 0, shown: "", sid });
  /** (Stage 12.4b) a card to focus once the folds opened for it show it. */
  const pending = useRef("");
  // (Stage 12.4b, D633) a card with a session of its own (a subagent's, a team member's, a workflow node's): its
  // conversation (the preview, D607 — as before Stage 12.2f), its feedback box at the foot; the others (mine): the detail
  const openD = (k: string) => {
    const f = detailOf(t, k, m, prog, fbs, now, state, reo, jobs);
    setCur(k);
    if (f?.sid) { peekOpen(f.sid, { label: f.peekName, kind: f.peekKind, opener: card(k) ?? null, card: k }); return; }
    if (body.current) kept.current.top = body.current.scrollTop;
    openDetail(k);
  };
  useLayoutEffect(() => {
    if (detail) { kept.current.shown = detail; setCur(detail); return; }
    const k = kept.current.shown;
    if (!k) return;
    kept.current.shown = "";
    // (Stage 12.4b) a card the detail stepped to behind a fold: the fold opens and the focus goes there once it shows
    if (!card(k) && foldPath(k).length) { pending.current = k; openFolds(foldPath(k)); }
    const back = () => {
      const el = body.current;
      if (!el) return;
      ours.current = Date.now();
      el.scrollTop = kept.current.top;
      const c = card(k);
      if (c) { c.tabIndex = 0; c.focus({ preventScroll: true }); c.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }
    };
    back();
    // (the cards' measured heights place them once more after this commit)
    const f = typeof requestAnimationFrame === "function" ? requestAnimationFrame(back) : 0;
    return () => { if (f) cancelAnimationFrame(f); };
  }, [detail]);
  useEffect(() => { if (kept.current.sid !== sid) { kept.current.sid = sid; closeDetail(); } }, [sid]);
  const found = detail ? detailOf(t, detail, m, prog, fbs, now, state, reo, jobs) : undefined;
  // (Stage 12.4b, D633) its ↑ ↓: the cards of its band that show a detail (those with a session open their preview)
  const target = found && { ...found, order: found.order.filter((k) => k === found.k || !detailOf(t, k, m, prog, fbs, now, state, reo, jobs)?.sid) };
  useEffect(() => { if (detail && !target) closeDetail(); }, [detail, !target]);
  // (Stage 12.3b) opened for a job (a job chip) or for a run a node of a job handed work to: that job's band shows
  // (the filter all when it hid it, unfolded) and the pane goes to it
  useEffect(() => {
    if (!jobs || (!want && !wantJob)) return;
    const j = wantJob ? jobs.find((x) => x.id === wantJob) : jobOfKey(jobs, m, { run: want });
    if (!j) return;
    if (j.ended && !isOpen("jobs-ended")) openFolds(["jobs-ended"]);
    if (!j.archived && folded(j.fold, j.ended)) setFold(j.fold, false);
    const to = () => {
      const el = [...(body.current?.querySelectorAll<HTMLElement>(wantJob ? "[data-job]" : "[data-run]") ?? [])].find((x) => (wantJob ? x.dataset.job === j.id : x.dataset.run === want));
      el?.scrollIntoView?.({ block: "start" });
      ours.current = Date.now();
    };
    const f = typeof requestAnimationFrame === "function" ? requestAnimationFrame(to) : 0;
    return () => { if (f) cancelAnimationFrame(f); };
  }, [seq, want, wantJob, !!jobs]);
  // (Stage 12.3b; Stage 12.2a map-look's proposal) with the summary line or the working-now box at the top (they say
  // what works), opening the pane (or opening it again, another session, the other view) does not scroll down to the
  // card at work: it is followed only when what works changes (D607's following otherwise as before)
  const followed = useRef<string | null>(null);
  useEffect(() => {
    const at = `${sid}\u0000${follow}`, changed = followed.current !== null && followed.current.split("\u0000")[0] === sid && followed.current !== at;
    followed.current = at;
    if (want) { [...(body.current?.querySelectorAll<HTMLElement>("[data-run]") ?? [])].find((x) => x.dataset.run === want)?.scrollIntoView?.({ block: "start" }); ours.current = Date.now(); return; }
    if (!away && (changed || !(many || allRows.length))) go(follow);
  }, [follow, seq, want, graph]);
  const scrolled = () => { if (Date.now() - ours.current > 800) setAway(true); };
  // the roving tab stop: the card last focused while it shows, else the first card
  const [first, setFirst] = useState("");
  useLayoutEffect(() => {
    const ks = cards().map((x) => x.dataset.f!);
    const f = cur && ks.includes(cur) ? cur : ks[0] || "";
    if (f !== first) setFirst(f);
  });
  // a summary chip: its group's first card in the drawn order, again the next (Stage 12.4b: then those behind a fold —
  // the fold opens, the focus goes there once it shows)
  const turn = useRef<{ cat: string; i: number }>({ cat: "", i: -1 });
  useLayoutEffect(() => { const k = pending.current, el = k ? card(k) : undefined; if (el) { pending.current = ""; goFocus(el); } });
  const goCat = (cat: SumCat) => {
    const want = catKeys[cat];
    const shownKs = cards().map((x) => x.dataset.f!).filter((k) => want.includes(k));
    const ks = [...shownKs, ...want.filter((k) => !shownKs.includes(k) && foldPath(k).length)];
    if (!ks.length) return;
    const i = turn.current.cat === cat ? (turn.current.i + 1) % ks.length : 0;
    turn.current = { cat, i };
    const el = card(ks[i]!);
    if (el) goFocus(el);
    else { pending.current = ks[i]!; openFolds(foldPath(ks[i]!)); }
  };
  // the keys of the cards (one tab stop): ↑ ↓ between levels (the nearest card above or below in the band), ← → within
  // a level, Home / End, ] / [ the next / previous card needing attention
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = (e.target as HTMLElement).closest?.<HTMLElement>("[data-f]");
    if (!at || e.altKey || e.ctrlKey || e.metaKey) return;
    const all = cards(), i = all.indexOf(at);
    let to: HTMLElement | undefined;
    if (e.key === "Home") to = all[0];
    else if (e.key === "End") to = all[all.length - 1];
    else if (e.key === "]" || e.key === "[") {
      const hot = (x: HTMLElement) => ATTN.has(mapCat(/amap-n--([\w-]+)/.exec(x.className)?.[1] ?? ""));
      to = e.key === "]" ? all.slice(i + 1).find(hot) : all.slice(0, i).reverse().find(hot);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const row = [...(at.closest(".amap-col-cards, .amap-flow, .amap-rows")?.querySelectorAll<HTMLElement>("[data-f]") ?? [])];
      to = row[row.indexOf(at) + (e.key === "ArrowRight" ? 1 : -1)];
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const down = e.key === "ArrowDown", r = at.getBoundingClientRect();
      // (Stage 12.4b) the nearest in its box (a chain's graph, the tasks' rows), else the next in the drawn order
      const mine = [...(at.closest(".amap-cards, .amap-flow, .amap-rows")?.querySelectorAll<HTMLElement>("[data-f]") ?? [])].filter((x) => x !== at);
      const near = mine.map((x) => ({ x, b: x.getBoundingClientRect() })).filter(({ b }) => (down ? b.top >= r.bottom - 1 : b.bottom <= r.top + 1) && b.height > 0)
        .sort((a, b) => Math.abs(down ? a.b.top - r.bottom : r.top - a.b.bottom) - Math.abs(down ? b.b.top - r.bottom : r.top - b.b.bottom) || Math.abs(a.b.left + a.b.width / 2 - r.left - r.width / 2) - Math.abs(b.b.left + b.b.width / 2 - r.left - r.width / 2));
      to = (r.height > 0 ? near[0]?.x : undefined) ?? all[i + (down ? 1 : -1)];
    } else return;
    e.preventDefault();
    goFocus(to);
  };
  // the live region: a card's new state, the changes of five seconds in one sentence
  const words = useMemo(() => {
    const o: Record<string, string> = {};
    for (const c of m.todo) o[c.node.id] = c.turn ? t("ag.turn") : t(`todo.live.${c.live}`);
    for (const r of [...Object.values(m.under), ...m.live]) for (const n of r.nodes) o[`${r.name || r.id} · ${n.id}`] = t(`wf.state.${n.state}`);
    return o;
  }, [m, t]);
  const last = useRef<Record<string, string> | null>(null), queue = useRef<string[]>([]), timer = useRef<ReturnType<typeof setTimeout> | null>(null), lastSaid = useRef(0);
  useEffect(() => {
    const was = last.current;
    last.current = words;
    if (!was) return;
    for (const [k, v] of Object.entries(words)) if (was[k] !== undefined && was[k] !== v) queue.current.push(`${k} ${v}`);
    if (!queue.current.length || timer.current) return;
    const flush = () => { timer.current = null; lastSaid.current = Date.now(); say(queue.current.join(", ")); queue.current = []; };
    const wait = Math.max(0, lastSaid.current + 5000 - Date.now());
    if (!wait) flush(); else timer.current = setTimeout(flush, wait);
  }, [words]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  // (Stage 12.9q, D664 supplement) a run band's head in the map: its state and its done of total, its failed count —
  // (Stage 12.9s) left out only when the state "failed" says it (one failed or stopped node) — not wfHead's "wave a/b"
  // (the level heads say the waves) nor "n running" ("running" says it); wfHead itself (the workflow card's head, the
  // workflows list's) unchanged
  const runWords = (r: MapRun) => {
    const c = wfCounts(r), failed = c.failed + c.stopped;
    const n = t("wf.done", { done: c.completed, total: c.total }) + (failed > (r.status === "failed" ? 1 : 0) ? `, ${t("wf.failed", { count: failed })}` : "");
    return `${t(`wf.status.${r.status}`)} · ${n}`;
  };
  const runBand = (r: MapRun, key: string, head: ReactNode, dflt: boolean, sub?: boolean) => {
    const f = !(want === r.id) && folded(key, dflt);
    const title = t("wf.card", { name: r.name || r.id });
    return (
      <div className="amap-run" data-run={r.id} key={key}>
        <Band id={key} title={head} words={runWords(r)} folded={f} onFold={() => fold(key, dflt)} sub={sub}>
          <Cards graph={graph} g={{
            key, label: title, nodes: r.nodes.map((n) => ({ id: n.id, deps: n.dependsOn })), colHead: (i) => t("ag.wave", { n: i }),
            hot: new Set(r.nodes.filter((n) => n.state === "running").map((n) => n.id)),
            card: (id) => <RunCardView run={r} id={id} prog={prog} fbs={fbs} now={now} asking={asking} />,
          }} />
        </Band>
      </div>
    );
  };
  // (Stage 12.4d, D635) the plan's numbers: an icon and a number each (the sentences their titles, a screen reader's)
  const counts = (
    <span className="amap-bws">
      <Count w="done" cat="done" n={`${m.count.done}/${m.count.total}`} said={t("todo.done", { done: m.count.done, total: m.count.total })} />
      {m.count.handed ? <Count w="delegated" cat="working" n={String(m.count.handed)} said={t("todo.handed", { count: m.count.handed })} /> : null}
      {m.count.check ? <Count w="reported" cat="check" n={String(m.count.check)} said={t("todo.check", { count: m.count.check })} /> : null}
    </span>
  );
  const ended = new Set(["completed", "failed", "cancelled"]);
  const something = many || m.agents.length || m.ended.length;
  // (Stage 12.4b, D632; mock amap-layout 2nd) a to-do band's inside (one job's, or the plan's), by what is linked:
  // Tasks (the open nodes linked to none, a row each), the chains (a box each, its own small graph, the most urgent
  // first; its done head folded at its head's right), then the folded lines — Done n (the done tasks, the chains all
  // done) and Dropped n (out before the grouping, their edges too) — and under them the runs its nodes handed work to.
  // A fold opens for this pane only (`opened`: closed again when the pane opens again).
  const todoBand = (cs: TodoCard[], bk: string) => {
    const g = todoGroups(cs), by = new Map(cs.map((c) => [c.node.id, c]));
    const under = (id: string) => {
      const r = m.under[id], key = `under:${id}`, dflt = !!r && ended.has(r.status);
      return r ? { folded: !(want === r.id) && folded(key, dflt), onFold: () => fold(key, dflt) } : {};
    };
    const row = (id: string) => <li className="amap-slot amap-rowslot" key={id}><TodoRowView c={by.get(id)!} plan={cs} prog={prog} fbs={fbs} now={now} asking={asking} {...under(id)} /></li>;
    const tog = (k: string, body: ReactNode, cls = "") => (
      <button type="button" className={`amap-end${cls}`} aria-expanded={isOpen(k)} onClick={() => toggle(k)}>
        <span className="amap-tog-i" aria-hidden="true">{isOpen(k) ? "▾" : "▸"}</span>{body}
      </button>
    );
    // (Stage 12.9h, D664) a chain's head only when the band has two groups or more, or a fold at it (a chain all done:
    // none — its folded line says it); no flow in words (the graph's arrows, the list's line of links say it)
    const groups = (g.tasks.length ? 1 : 0) + g.chains.length;
    const chainBox = (ch: TodoChain) => {
      const fk = `${bk}:ch:${ch.ids[0]}`, all = ch.state === "done" || isOpen(fk);
      const ids = all ? ch.ids : ch.ids.filter((id) => !ch.head.includes(id)), flow = flowText(ch.flow);
      const fold = ch.head.length > 0 && ch.state !== "done";
      return (
        <section className={`amap-g amap-chain amap-g--${ch.state}`} data-chain={ch.ids[0]} key={ch.ids[0]}>
          {ch.state !== "done" && (groups > 1 || fold) ? (
            <div className="amap-g-h">
              <span className="amap-g-t">{t("ag.chain")}</span>
              {fold ? tog(fk, <><span className="amap-end-ok" aria-hidden="true">✓</span>{t("ag.doneN", { count: ch.head.length })}</>, " amap-g-more") : null}
            </div>
          ) : null}
          <Cards graph={graph} g={{
            key: `${bk}:c:${ch.ids[0]}`, label: `${t("ag.chain")} ${flow}`, box: BOX_CHAIN, nodes: ids.map((id) => ({ id, deps: by.get(id)!.node.after ?? [] })),
            hot: new Set(ids.filter((id) => { const c = by.get(id)!; return c.live === "doing" || (c.live === "delegated" && !c.turn); })),
            card: (id) => <TodoCardView c={by.get(id)!} plan={cs} prog={prog} fbs={fbs} now={now} asking={asking} reopened={reo[id]} rel={graph ? undefined : todoRels(by.get(id)!.node, cs)} {...under(id)} />,
          }} />
        </section>
      );
    };
    const tasksState = groupState(g.tasks.map((id) => by.get(id)!));
    const ends = g.done.length + g.doneChains.length;
    return (
      <>
        {g.tasks.length ? (
          <section className={`amap-g amap-tasks amap-g--${tasksState}`} data-group="tasks">
            {/* (Stage 12.9o, D664 supplement) its word and hint only: no state pill, no count (its rows and the job's head say them) */}
            <div className="amap-g-h">
              <span className="amap-g-t">{t("ag.tasks")}</span>
              <span className="amap-g-hint">{t("ag.tasksHint")}</span>
            </div>
            <ul className="amap-rows" aria-label={t("ag.tasks")}>{g.tasks.map(row)}</ul>
          </section>
        ) : null}
        {g.chains.map(chainBox)}
        {ends || g.dropped.length ? (
          <div className="amap-ends">
            {ends ? tog(`${bk}:done`, <><span className="amap-end-ok" aria-hidden="true">✓</span>{t("ag.doneN", { count: g.done.length + g.doneChains.reduce((a, c) => a + c.ids.length, 0) })}</>) : null}
            {g.dropped.length ? tog(`${bk}:drop`, t("ag.droppedN", { count: g.dropped.length })) : null}
          </div>
        ) : null}
        {ends && isOpen(`${bk}:done`) ? (
          <div className="amap-end-in" data-end="done">
            {g.done.length ? <ul className="amap-rows" aria-label={t("ag.doneN", { count: g.done.length })}>{g.done.map(row)}</ul> : null}
            {g.doneChains.map((ch) => {
              const k = `${bk}:dc:${ch.ids[0]}`;
              return (
                <div className="amap-dchain" key={ch.ids[0]}>
                  {tog(k, <><span className="amap-end-ok" aria-hidden="true">✓</span><b>{t("ag.chain")}</b><span className="amap-g-flow">{flowText(ch.flow)}</span><span className="amap-end-n">{ch.ids.length}</span></>, " amap-end--chain")}
                  {isOpen(k) ? chainBox(ch) : null}
                </div>
              );
            })}
          </div>
        ) : null}
        {g.dropped.length && isOpen(`${bk}:drop`) ? <div className="amap-end-in" data-end="dropped"><ul className="amap-rows" aria-label={t("ag.droppedN", { count: g.dropped.length })}>{g.dropped.map(row)}</ul></div> : null}
      {cs.filter((c) => m.under[c.node.id]).map((c) => {
        const r = m.under[c.node.id]!, key = `under:${c.node.id}`, dflt = ended.has(r.status);
        return !(want === r.id) && folded(key, dflt) ? null : runBand(r, `run:${r.id}`, t("ag.under", { id: c.node.id, run: t("wf.card", { name: r.name || r.id }) }), false, true);
      })}
      </>
    );
  };
  // (Stage 12.3b) a job's band (an ended job folded by itself; its run opened for: unfolded)
  const jobBand = (j: MapJob) => {
    const f = !j.archived && folded(j.fold, j.ended);
    return (
      <JobBand key={j.key} j={j} sid={sid} folded={f} onFold={() => setFold(j.fold, !f)}>
        {j.todo.length ? todoBand(j.todo, `job:${j.id || "-"}`) : null}
      </JobBand>
    );
  };
  // (Stage 12.9h, D664) the ended jobs: one folded line, their count and when the last ended (this pane's; opened: a line a job)
  const endedJobs = jobs?.filter((j) => j.ended) ?? [], endedOpen = isOpen("jobs-ended");
  const lastEnded = Math.max(0, ...endedJobs.map((j) => j.endedAt ?? j.lastAt));
  if (detail && target) {
    return (
      <>
        <p className="amap-said" aria-live="polite">{said}</p>
        <Suspense fallback={null}>
          <Detail target={target} parent={sid} state={state} onBack={closeDetail} onStep={openD} asking={asking} />
        </Suspense>
      </>
    );
  }
  return (
    <>
      <div className="amap-head">
        <h2 className="amap-h" id="amap-title">{t("ag.title")}</h2>
        <div className="amap-seg" role="group" aria-label={t("ag.title")}>
          <button type="button" className={graph ? "amap-seg-b" : "amap-seg-b amap-seg-b--on"} aria-pressed={!graph} onClick={() => pick("list")}>{t("ag.viewList")}</button>
          <button type="button" className={graph ? "amap-seg-b amap-seg-b--on" : "amap-seg-b"} aria-pressed={graph} onClick={() => pick("graph")}>{t("ag.viewGraph")}</button>
        </div>
        <Legend />
        {away && follow ? <button type="button" className="chip-btn amap-follow" onClick={() => { setAway(false); go(follow); }}>{t("ag.follow")}</button> : null}
        <button className="icon-btn amap-x" type="button" aria-label={t("ag.close")} title={t("ag.close")} onClick={() => closeAgentMap(true)}><Icon name="x" /></button>
      </div>
      <div className="amap-body" ref={body} onScroll={scrolled} onWheel={scrolled} onTouchMove={scrolled} onKeyDown={keys}
        onFocus={(e) => { const k = (e.target as HTMLElement).dataset?.f; if (k && k !== cur) setCur(k); }}>
        <p className="amap-said" aria-live="polite">{said}</p>
        {many ? <Summary keys={catKeys} onGo={goCat} checks={sum.keys.check.length} answers={answers} /> : null}
        {rows.length ? <NowBox rows={rows} prog={prog} now={now} onGo={openD} /> : null}
        <Roving.Provider value={first}><Open.Provider value={openD}>
          {!jobs && m.todo.length ? (
            <Band id="todo" title={t("ag.todo")} words={counts} folded={folded("todo", false)} onFold={() => fold("todo", false)}>
              {todoBand(m.todo, "todo")}
            </Band>
          ) : null}
          {jobs ? jobs.filter((j) => !j.ended).map(jobBand) : null}
          {endedJobs.length ? (
            <section className="amap-ended" data-ended="">
              <h3 className="amap-jl">
                <button type="button" className="amap-jl-b amap-ended-b" aria-expanded={endedOpen} onClick={() => toggle("jobs-ended")}>
                  <span className="amap-tog-i" aria-hidden="true">{endedOpen ? "▾" : "▸"}</span><span />
                  <span className="amap-jl-t">{t("ag.jobEnded", { count: endedJobs.length })}</span>
                  {lastEnded ? <span className="amap-jl-r">{fmtClock(lastEnded)}</span> : null}
                </button>
              </h3>
              {endedOpen ? <div className="amap-ended-in">{endedJobs.map(jobBand)}</div> : null}
            </section>
          ) : null}
          {m.live.map((r) => runBand(r, `run:${r.id}`, t("wf.card", { name: r.name || r.id }), false))}
          {m.agents.length ? (
            <Band id="agents" title={`${t("ag.agents")} ${m.agents.length}`} words={subagentGroupText(subagentGroupCounts(m.agents))} folded={folded("agents", many)} onFold={() => fold("agents", many)}>
              <ul className="amap-flow" aria-label={t("ag.agents")}>{m.agents.map((c) => <li className="amap-slot" key={`${c.kind}:${c.id}`}><AgentCardView c={c} prog={prog} fbs={fbs} now={now} /></li>)}</ul>
            </Band>
          ) : null}
          {m.ended.length ? (
            <Band id="ended" title={`${t("ag.ended")} ${m.ended.length}`} folded={!m.ended.some((r) => r.id === want) && folded("ended", !!(many || m.agents.length))} onFold={() => fold("ended", !!(many || m.agents.length))}>
              {m.ended.map((r) => runBand(r, `run:${r.id}`, t("wf.card", { name: r.name || r.id }), true, true))}
            </Band>
          ) : null}
        </Open.Provider></Roving.Provider>
        {something ? null : <p className="amap-empty">{t("ag.empty")}</p>}
      </div>
    </>
  );
}
