// (Stage 12.4b, D633) A Work map card's feedback box at the foot of its session's preview (web/features/peek Body.tsx:
// opened from a card that has a session of its own — a subagent's, a team member's, a workflow node's — the preview
// shows its conversation and this box takes the message box's place, as the main session's composer is at its log's
// foot). The box is the detail's (Feedback.tsx, Stage 12.2g's rules: who gets it, when, Tell the main agent, Redo or
// Opinion only, Send it to the main agent); the card's facts are read from the open session's state (Body.tsx
// cardTarget), live; its answers shown here are seen (auto.ts markAnswersSeen: the summary's count). A lazy chunk.
import { useEffect, useLayoutEffect, useMemo } from "react";
import { useT } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { stores, useStore } from "../../core/store.ts";
import { cardTarget } from "./Body.tsx";
import { FeedbackBox } from "./Feedback.tsx";
import { markAnswersSeen } from "./auto.ts";

export function PeekFeedback({ card }: { card: string }) {
  const t = useT();
  const state = useStore(stores().session, (s) => s.state), sid = useStore(stores().session, (s) => String(s.sid || ""));
  const target = useMemo(() => cardTarget(t, card, state, Date.now()), [t, card, state]);
  const work = target?.work ?? "", answered = target?.fb?.answered ?? 0;
  useEffect(() => { if (sid && work) markAnswersSeen(sid, work, answered); }, [sid, work, answered]);
  // (loaded after the preview opened: the focus in its box, as the message box's on a desktop)
  const has = !!target;
  useLayoutEffect(() => { if (has && (page.desktop() ?? true)) document.getElementById("amap-f-text")?.focus(); }, [has]);
  if (!target || !sid) return null;
  return <div className="amap-fpk"><FeedbackBox target={target} parent={sid} onSent={() => {}} /></div>;
}
