// Workflows in the chat (Stage 5.2k, D276; src/workflows.ts, src/features/workflows.ts; React since Stage 8.2j). A
// run's card (item "workflow": the log row is the vanilla page's, its inside the island "workflowCard"), the guide
// call's tool card ("Read the workflow guide", hook toolCard 63), the subagents list's run groups (bridgeCall
// wfListGroups, Stage 5.2l). The open session's runs come from its state (hook state 183; sessionOpen 173 and
// sessionClose 183 empty them) until the session store comes (wave 8.6).
import { hook, mountNow, provide, registerIsland } from "../../core/bridge.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { wfListGroups, wfReset, wfState } from "./store.ts";
import { WorkflowCard } from "./WorkflowCard.tsx";

registerIsland("workflowCard", WorkflowCard);
provide("wfListGroups", (children: { id: string }[] | null) => wfListGroups(children, t));

/** The log row of item "workflow": its class and run, the card inside it. */
function wfFillCard(n: HTMLElement, item: { run?: unknown; name?: string }): void {
  n.className = "wf-card";
  n.dataset.run = String(item.run);
  mountNow(n, "workflowCard", { host: n, item });
}
/** The guide call's tool card (item.workflow.op "guide"): a line that says what it is, its text folded under it. */
function wfToolCard(n: HTMLElement, item: { name?: string; workflow?: { op?: string } }, body: HTMLElement): void {
  if (item.name !== "subagent" || !item.workflow || item.workflow.op !== "guide") return;
  n.dataset.wfGuide = "1";
  const target = n.querySelector("summary .target");
  if (target && target.textContent !== t("wf.guideCard")) target.textContent = t("wf.guideCard");
  const args = body.querySelector(":scope > .args") as HTMLElement | null;
  if (args) args.hidden = true;
}

type Lent = { on?: unknown; itemType?: (type: string, spec: { fill: (n: HTMLElement, item: any) => void }) => void; currentSession?: () => string };
const lent = () => legacy() as Lent;
if (lent().on) {
  lent().itemType?.("workflow", { fill: wfFillCard });
  hook("toolCard", 63, wfToolCard);
  hook("state", 183, (state: unknown) => wfState(state, !!lent().currentSession?.()));
  hook("sessionOpen", 173, wfReset);
  hook("sessionClose", 183, wfReset);
}
