// The agent map (Stage 11.9y, D607; design-dag-todo §4.7, design-dag-view §4.4–4.7): the open session's to-do plan as a
// graph, the workflow runs a node handed work to (under it), the other runs, the agents no node names and the ended
// runs; a card of a linked session previews it (data-peek).
// (Stage 12.0c, D610) A pane beside the conversation, not a sheet over it: #amap-map is a column of #app (place
// "app.end" at 10: its frame here, its inside a lazy chunk fetched at the first idle — Pane.tsx) between the
// conversation and the right panel (#aside), its width dragged at its edge. (Stage 12.0d, D611) On a phone (under
// 900 px) the map screen in the log's and composer's place, reached by the top bar's [Conversation | Map] switch
// (#amap-sw, place "topbar.beforeStatus" at 20, the same chunk). The top bar's button (#amap-btn, place "topbar.beforeStatus" at 10, drawn by the same chunk) opens and closes it. It opens
// by itself on a desktop when a session's to-do plan first shows (auto.ts agmState, state 120 — the hooks import it), a session opened shows
// it as the person left it there (agmSession, sessionOpen 20), no session hides it (sessionClose 40). Its ways in: a
// workflow card's Graph (web/features/workflows), the Agents group's link (web/features/subagents Area), the work
// popover's and the overview's Map (web/features/progress, overview) — each calls ./store.ts openAgentMap.
import { hostPart } from "../../core/places.tsx";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";
import { chunk } from "../../core/chunk.ts";
import { page } from "../../core/page-ref.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { registerTranscriptView } from "../transcript/views.ts";

// (Stage 12.2g, D623) a person's Work map feedback in the log (item "feedback"): its card, a lazy chunk
registerTranscriptView("feedback", lazyPart(() => withCss("agent-graph", import("./FeedbackRow.tsx")).then((m) => m.FeedbackRow)));

hostPart("app.end", { tag: "section", id: "amap-map", className: "amap-pane", hidden: true, "aria-labelledby": "amap-title" },
  lazyPart(() => withCss("agent-graph", import("./Pane.tsx")).then((m) => m.AgPane), { early: true }), { order: 10, props: (el) => ({ host: el as HTMLElement }) });
hostPart("topbar.beforeStatus", { tag: "button", id: "amap-btn", className: "icon-btn amap-btn", type: "button", hidden: true, "aria-controls": "amap-map", "aria-pressed": "false" },
  lazyPart(() => withCss("agent-graph", import("./Pane.tsx")).then((m) => m.MapToggle), { early: true }), { order: 10, props: (el) => ({ el: el as HTMLButtonElement }) });
hostPart("topbar.beforeStatus", { tag: "span", id: "amap-sw", className: "amap-sw", role: "group", hidden: true },
  lazyPart(() => withCss("agent-graph", import("./Pane.tsx")).then((m) => m.MapSwitch), { early: true }), { order: 20, props: (el) => ({ el: el as HTMLElement }) });

if (page.has("on")) {
  const auto = () => chunk(import("./auto.ts"));
  onState(120, (s: unknown) => void auto().then((m) => m.agmState(s)));
  onOpen(20, (id: string) => void auto().then((m) => m.agmSession(id)));
  onClose(40, () => void auto().then((m) => m.hideAgentMap()));
}
