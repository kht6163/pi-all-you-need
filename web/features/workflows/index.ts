// Workflows in the chat (Stage 5.2k, D276; src/workflows.ts, src/features/workflows.ts; React since Stage 8.2j). A
// run's card (item "workflow": its log row view WorkflowCard, Stage 8.8a; an item view in a vanilla row since 8.6a), the guide
// call's tool card ("Read the workflow guide", hook toolCard 63), the subagents list's run groups (bridgeCall
// wfListGroups, Stage 5.2l). The open session's runs come from its state (hook state 183; sessionOpen 173 and
// sessionClose 183 empty them) until the session store comes (wave 8.6).
import { hook, provide } from "../../core/bridge.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { wfListGroups, wfReset, wfState } from "./store.ts";
import { registerTranscriptView } from "../transcript/views.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";

// (Stage 8.8g, D432: lazy parts — the components' chunks, asked for at their first mount; registered here)
const WorkflowCard = lazyPart(() => withCss("workflows", import("./WorkflowCard.tsx")).then((m) => m.WorkflowCard));

// the log row of item "workflow": div.wf-card (its run and status), the card in it
registerTranscriptView("workflow", WorkflowCard);
provide("wfListGroups", (children: { id: string }[] | null) => wfListGroups(children, t));
/** The guide call's tool card (item.workflow.op "guide"): a line that says what it is, its text folded under it. */
function wfToolCard(n: HTMLElement, item: { name?: string; workflow?: { op?: string } }, body: HTMLElement): void {
  if (item.name !== "subagent" || !item.workflow || item.workflow.op !== "guide") return;
  n.dataset.wfGuide = "1";
  const target = n.querySelector("summary .target");
  if (target && target.textContent !== t("wf.guideCard")) target.textContent = t("wf.guideCard");
  const args = body.querySelector(":scope > .args") as HTMLElement | null;
  if (args) args.hidden = true;
}

type Lent = { on?: unknown; currentSession?: () => string };
const lent = () => legacy() as Lent;
if (lent().on) {
  hook("toolCard", 63, wfToolCard);
  onState(183, (state: unknown) => wfState(state, !!lent().currentSession?.()));
  onOpen(173, wfReset);
  onClose(183, wfReset);
}
