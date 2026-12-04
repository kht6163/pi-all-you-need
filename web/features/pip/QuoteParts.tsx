// PiP's parts beside the composer's quotes (Stage 8.6j; were store.ts quoteOffer / stripsOffer DOM handlers of the
// vanilla hooks, Stage 5.0u, 5.6n, D296): web/features/quote-reply's slots "quoteOffer" (4: Ask PiP, a pill beside
// Reply for the selected passage) and "quoteStrips" (13: Send to PiP, moving the open session's quotes over PiP's
// box). Shown while PiP is on and the open session is not PiP; Send to PiP only with quotes, off while a message is
// on its way.
import type { ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { pageStores } from "../../core/stores.ts";
import { actions, pipStore } from "./store.ts";
import { iconHref } from "../../core/icons.ts";

/** Whether PiP is offered for the open session (as store.ts offerable, drawn: the switch, PiP's id, the open session). */
function useOfferable(): string {
  const now = useStore(pipStore, (s) => s.now);
  const sid = useStore(pageStores().session, (s) => s.sid) ?? "";
  return now.enabled && !!sid && sid !== now.id ? sid : "";
}
const keepSelection = (e: { preventDefault(): void }) => e.preventDefault(); // (pressing it must not take the selection away, as Reply)

/** Ask PiP: args [passage]. */
export function AskPip({ args }: { args: unknown[] }): ReactNode {
  const t = useT();
  const cur = useOfferable();
  const passage = String(args[0] || "");
  return (
    <button type="button" className="qr-offer pip-ask" hidden={!passage || !cur} onPointerDown={keepSelection} onMouseDown={keepSelection} onClick={() => { if (passage && cur) void actions().then((a) => a.askQuote(passage)); }}>
      <svg className="i" aria-hidden="true"><use href={iconHref("message")} /></svg><span className="qr-offer-text">{t("pip.askQuote")}</span>
    </button>
  );
}

/** Send to PiP: args [sid, count, going]. */
export function ToPip({ args }: { args: unknown[] }): ReactNode {
  const t = useT();
  const cur = useOfferable();
  const [sid, count, going] = args as [string, number, boolean];
  return (
    <button type="button" className="qr-act pip-to-pip" title={t("quote.toPipTitle")} hidden={!count || !cur || sid !== cur} disabled={!!going} onClick={() => { if (cur) void actions().then((a) => a.quotesFromComposer()); }}>
      {t("quote.toPip")}
    </button>
  );
}
