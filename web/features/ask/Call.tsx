// The Ask call's own card in the log (Stage 4.1d, D192; React since Stage 8.6g; was public/app.d/ask.js askCallCard):
// drawn by the toolCard hook (47) into a host at the top of the card's body; small, in the first chunk (drawn at once).
import type { ReactNode } from "react";
import { useT } from "../../core/i18n.ts";

/** The call's own card in the log (hook toolCard 47): waiting, then the answers (or declined); the questions' JSON is not shown (css). */
export function AskCall({ item }: { item: { status?: string; ask?: { answers?: { header: string; answer: string }[]; declined?: string } } }): ReactNode {
  const t = useT();
  const a = item.ask;
  if (a && Array.isArray(a.answers)) {
    return (
      <div className="ask-call" data-state="answered">
        <dl className="ask-answers">{a.answers.map((x, i) => [<dt key={`t${i}`} className="ask-chip">{x.header}</dt>, <dd key={`d${i}`}>{x.answer}</dd>])}</dl>
      </div>
    );
  }
  if (a && a.declined) return <div className="ask-call" data-state="declined"><p className="ask-call-line">{t(a.declined === "chat" ? "ask.inChat" : "ask.declined")}</p></div>;
  if (item.status === "running" || item.status === "pending") return <div className="ask-call" data-state="waiting"><p className="ask-call-line">{t("ask.waiting")}</p></div>;
  return <div className="ask-call" data-state="" />;
}
