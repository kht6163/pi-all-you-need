// A queued row's own part in the log (Stage 3.8c, D146; React since Stage 8.6g: was app.js fillUser's queued block):
// "Waiting" under its bubble. (Stage 9.9q) Only a queued write (a compaction summary or reset: no chip, it cannot move nor
// be withdrawn) is drawn in the log now; a queued message is its chip in the composer (./Chips.tsx), whose menu has what
// this row's "…" had (Move, Edit, Interrupt asking once more, x). The log's user row draws it (web/features/transcript
// items.tsx UserView) after the bubble.
import { type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { Icon } from "../../ui/controls.tsx";

export function QueuedPart(): ReactNode {
  const t = useT();
  return <div className="q-meta"><Icon name="clock" /><span>{t("queue.metaOther")}</span></div>;
}
