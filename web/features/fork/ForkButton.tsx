// An answer's Fork button (Stage 8.6i; was app.js fillAnswer's .ans-fork, Stage 2.3e), for the assistant item's
// "answerActions" place once the answer is React (8.6 T1): a stored answer that called no tools (item.forkable) opens
// #fork-menu at its entry. Until then app.js draws the same button and its click delegation opens the same menu.
import type { ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { openForkMenu } from "./menu.ts";
import { iconHref } from "../../core/icons.ts";

type Answer = { forkable?: boolean; entryId?: number; live?: boolean };

export function ForkButton({ args }: { args: unknown[] }): ReactNode {
  const t = useT();
  const item = args[0] as Answer | undefined;
  if (!item || item.live || !item.forkable || typeof item.entryId !== "number") return null;
  return (
    <button type="button" className="ans-fork" aria-haspopup="menu" aria-expanded="false" title={t("fork.menu")} aria-label={t("fork.menu")} onClick={(e) => openForkMenu(e.currentTarget, item.entryId)}>
      <svg className="i" aria-hidden="true"><use href={iconHref("git-fork")} /></svg><span>{t("fork.action")}</span>
    </button>
  );
}
