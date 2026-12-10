// A workflow run's card in the parent's chat (Stage 5.2k, D276; React since Stage 8.2j): the log row of item "workflow"
// (made at the run's start; a row view since Stage 8.8a: div.wf-card with its run and status, was a vanilla island). The head "Workflow <name> ·
// status · wave 2/4 · 3/8 done, 2 running, 1 failed", then its nodes in order (at work first; at most WF_ROWS, every one
// at work beyond; "+N more" shows the rest; an ended run folds to its failed rows), each with its state's symbol and
// word, its line (a working node's is the subagents' progress line), its retry mark, Open and, failed, Retry. Under it
// Retry failed and Cancel run (asked first). Times tick each second (useNow) while a part shows one. Text only.
import { api } from "../../core/api.ts";
import { t as tNow, useT } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { stores, useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { eidOf, useRow, useScope } from "../transcript/items.tsx";
import type { RowView } from "../transcript/rows.tsx";
import { wf, wfAskOff, wfAskOn, wfToggleWhole, type WfNode, type WfRun } from "./store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { fmtElapsed } from "../../lib/core-tools.ts";
import { WF_SYMBOL, wfAttempt, wfEnded, wfHead, wfNodeLine, wfOrder, wfRows } from "../../lib/workflows.ts";

type Part = { kind: string; text: string; since?: number; wrap?: string };
const cur = (): string => stores().session.getState().sid || "";

/** A person's retry (some nodes, or every failed one) or cancel (the whole run). */
async function wfAsk(run: WfRun, verb: "retry" | "cancel", nodes?: string[]): Promise<void> {
  const key = nodes && nodes.length === 1 ? `${run.id}/${nodes[0]}` : run.id;
  const sid = cur();
  wfAskOn(key);
  try { await api(`/api/sessions/${sid}/workflows/${run.id}/${verb}`, { method: "POST", body: JSON.stringify(nodes ? { nodes } : {}) }); }
  catch (err) {
    const e = err as Error & { code?: string; params?: Record<string, unknown> };
    if (cur() === sid) page.notice(() => tNow(verb === "retry" ? "wf.retryFailedMsg" : "wf.cancelFailedMsg", { error: requestErrorText(e.code || "", e.message, e.params) }));
  } finally { wfAskOff(key); }
}
async function wfCancel(run: WfRun): Promise<void> {
  const name = run.name || run.id;
  const working = run.nodes.filter((x) => x.state === "running" || x.state === "held").length;
  const yes = await page.confirmDanger({ title: () => tNow("wf.cancelTitle", { name }), body: () => [["", tNow("wf.cancelBody", { count: working })]], ok: () => tNow("wf.cancelOk"), cancel: () => tNow("wf.keep") });
  if (yes) await wfAsk(run, "cancel");
}

/** A time part: its text from its start, each second. */
function Since({ part }: { part: Part }) {
  const t = useT();
  const now = useNow();
  const v = fmtElapsed(Math.max(0, now - Number(part.since)));
  return <span className={`wf-line-${part.kind}`} data-since={String(part.since)} data-wrap={part.wrap}>{part.wrap ? t(part.wrap, { time: v }) : v}</span>;
}
function LinePart({ part }: { part: Part }) {
  if (part.since) return <Since part={part} />;
  const title = part.kind === "now" || part.kind === "why" ? part.text : undefined;
  return <span className={`wf-line-${part.kind}`} title={title}>{part.text}</span>;
}

function NodeRow({ run, node, prog, asking }: { run: WfRun; node: WfNode; prog: unknown; asking: string[] }) {
  const t = useT();
  const mark = wfAttempt(node);
  const parts: Part[] = wfNodeLine(node, run, Date.now(), prog);
  return (
    <li className="wf-node" data-state={node.state} data-node={node.id}>
      <span className="wf-sym" aria-hidden="true">{WF_SYMBOL[node.state] || "·"}</span>
      <span className="wf-sr">{t(`wf.state.${node.state}`)}</span>
      <span className="wf-id">{node.id}</span>
      <span className="wf-line">{parts.map((p, i) => <LinePart key={i} part={p} />)}</span>
      {mark ? <span className="chip wf-attempt" title={t("wf.attemptTitle", { n: node.attempt })}>{mark}</span> : null}
      {node.toolset === "read-only" ? <span className="chip sa-ro" title={t("sa.readOnlyTitle")}><Icon name="lock" /><span className="sa-ro-text">{t("sa.readOnly")}</span></span> : null}
      {node.sessionId ? (
        // (Stage 5.8u, D320) a plain click previews the node's session over the page (app.d/peek.js); a new tab: its href
        <a className="wf-open" href={`#${node.sessionId}`} data-peek={node.sessionId} data-peek-name={`${run.name || run.id} · ${node.id}`} data-peek-kind="workflow" title={t("wf.openTitle", { node: node.id })}>{t("sa.open")}</a>
      ) : null}
      {node.retryable && (node.state === "failed" || node.state === "stopped") ? (
        <button className="chip-btn wf-retry" type="button" disabled={asking.includes(run.id) || asking.includes(`${run.id}/${node.id}`)} onClick={() => void wfAsk(run, "retry", [node.id])}>{t("wf.retry")}</button>
      ) : null}
    </li>
  );
}

/** The log row of item "workflow" ({ run, name }): the run's card, drawn from the workflow store (not the item alone). */
export const WorkflowCard: RowView = ({ item, rowKey, rowRef }) => {
  const t = useT();
  const [, cb] = useRow<HTMLDivElement>(rowRef, {});
  const id = String(item.run);
  // (Stage 11.3j, D574) the runs are the open session's (its store): a session preview shows the card's name only
  const sc = useScope(), found = useStore(wf, (s) => s.runs.find((r) => r.id === id) ?? null), run = sc ? null : found;
  const whole = useStore(wf, (s) => s.whole.includes(id));
  const allAsking = useStore(wf, (s) => s.asking);
  const prog = useStore(wf, (s) => s.prog);
  const asking = allAsking.filter((k) => k === id || k.startsWith(`${id}/`));
  const status = run ? run.status : "";
  const name = run && run.name ? run.name : item.name || "";
  let body = null;
  if (run) {
    const ended = wfEnded(run);
    let rows: WfNode[], more: number;
    if (ended && !whole) { rows = wfOrder(run.nodes).filter((x: WfNode) => x.state === "failed" || x.state === "stopped"); more = run.nodes.length - rows.length; }
    else ({ rows, more } = wfRows(run, whole));
    const retryAll = run.nodes.some((x) => x.retryable && x.state !== "skipped");
    const foot = more || whole || retryAll || !ended;
    body = (
      <>
        {rows.length ? <ul className="wf-nodes">{rows.map((x) => <NodeRow key={x.id} run={run} node={x} prog={x.sessionId ? (prog as Record<string, unknown>)[x.sessionId] || null : null} asking={allAsking} />)}</ul> : null}
        {foot ? (
          <div className="wf-foot">
            {more || whole ? <button className="chip-btn wf-more" type="button" aria-expanded={whole} onClick={() => wfToggleWhole(id)}>{whole ? t("wf.less") : t(ended ? "wf.showAll" : "wf.more", { count: more })}</button> : null}
            {retryAll ? <button className="chip-btn wf-retry-all" type="button" disabled={asking.length > 0} onClick={() => void wfAsk(run, "retry")}>{t("wf.retryFailed")}</button> : null}
            {!ended ? <button className="chip-btn wf-cancel" type="button" disabled={asking.length > 0} onClick={() => void wfCancel(run)}>{t("wf.cancel")}</button> : null}
          </div>
        ) : null}
      </>
    );
  }
  return (
    <div ref={cb} className="wf-card" data-key={rowKey} data-run={id} data-status={status || undefined} {...eidOf(item)}>
      <div className="wf-head">
        <Icon name="activity" />
        <span className="wf-title">{name ? t("wf.card", { name }) : t("wf.cardRun", { run: id })}</span>
        {run ? <><span className="badge wf-badge" data-status={run.status}>{t(`wf.status.${run.status}`)}</span><span className="wf-sum">{wfHead(run)}</span></> : null}
      </div>
      {body}
    </div>
  );
};
