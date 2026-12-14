// The work popover's to-do plan (Stage 12.0a, D608; design-dag-todo §4.8, mock MKA): the todo tool's nodes in the plan's
// order (todoOrder: a node after the ones it waits for), each its mark, id, title and state word — "← t2, t4" while it
// waits —, then whose it is (not mine: the subagent's, the team member's, the workflow's, "To hand to …" before the
// child exists) and its note on one line. The head says the plan's numbers with how many are handed off and back with a
// report. Read from the open session's state by the agent map's lib (web/lib/agent-graph.ts: this file is in the work
// chip's lazy chunk only — never import it from a first-screen file). Titles, notes and names are the model's: text only;
// a node's class takes an allowed state word only (agState, D589).
import type { ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { Icon } from "../../ui/controls.tsx";
import { agState, agentMap, mapOpenTodo, TODO_SYMBOL, todoWaits, type AgentMap, type TodoCard } from "../../lib/agent-graph.ts";
import { todoOrder } from "../../../src/shared/todo.ts";

/** The plan of `state` as the popover draws it, or null with no to-do nodes (an older list: the steps instead). */
export function todoOf(state: unknown): AgentMap | null {
  const m = agentMap(state);
  return m.todo.length ? m : null;
}

/** "2/9 · 2 handed off · 1 to check" (and blocked): the head's count, the overview row's second line without the numbers. */
export function todoCounts(m: AgentMap, t: ReturnType<typeof useT>, blocked = 0): string[] {
  return [
    blocked ? t("progress.blocked", { count: blocked }) : "",
    m.count.handed ? t("todo.handed", { count: m.count.handed }) : "",
    m.count.check ? t("todo.check", { count: m.count.check }) : "",
  ].filter(Boolean);
}

function Owner({ c }: { c: TodoCard }): ReactNode {
  const t = useT();
  const o = c.owner;
  if (o.kind === "me") return null;
  if (o.kind === "workflow") return <span className="pp-nby"><Icon name="activity" cls="pp-nbi" />{t("wf.card", { name: o.name })}</span>;
  if (o.child) return <span className="pp-nby"><Icon name={o.kind === "team" ? "users" : "sparkle"} cls="pp-nbi" />{o.name}</span>;
  return <span className="pp-nby pp-nby--plan">{t("todo.byPlanned", { name: o.name })}</span>;
}

export function TodoNodes({ m }: { m: AgentMap }): ReactNode {
  const t = useT();
  // (Stage 12.3k, D628) the open jobs' nodes, as the head's numbers (an ended job is the Work map's line)
  const open = mapOpenTodo(m), plan = open.map((c) => c.node);
  const cards = todoOrder(plan).map((n) => open.find((c) => c.node === n)!);
  return (
    <ol className="pp-nodes">
      {cards.map((c) => {
        const n = c.node, waits = c.live === "waiting" ? todoWaits(n, plan) : [];
        const word = t(`todo.live.${c.live}`);
        const more = c.owner.kind !== "me" || !!n.note;
        return (
          <li key={n.id} className={`pp-node pp-node--${agState(c.live)}`} data-id={n.id}>
            <span className="pp-nl1">
              <span className="pp-nsym" aria-hidden="true">{TODO_SYMBOL[c.live]}</span>
              <span className="pp-nid">{n.id}</span>
              <span className="pp-text">{n.title}</span>
              <span className="pp-nst">{waits.length ? <><span className="pp-state">{`${word} `}</span>{t("ag.needs", { ids: waits.join(", ") })}</> : word}</span>
            </span>
            {more ? <span className="pp-nl2"><Owner c={c} />{n.note ? <span className="pp-nnote">{n.note}</span> : null}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
