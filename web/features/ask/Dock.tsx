// Where Ask cards show (Stage 4.1d, D192; React since Stage 8.6g): the dock above the composer (#ask-dock, in the
// composer's column, never over it: web/features/ask/ask.css) with the open session's waiting cards (its live state's asks: a
// page drawn from the device's copy shows none until the stream answers), and the cards of any session (the Priority
// view's asking row, web/features/sidebar/priority.tsx). The card is a lazy chunk.
import { lazy, Suspense, useLayoutEffect, type ReactNode } from "react";
import { useStore, stores } from "../../core/store.ts";
import { askCardsOf, type AskCardData, type AskHead } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";

const AskCard = lazy(() => chunk(withCss("ask", import("./AskCard.tsx"))).then((m) => ({ default: m.AskCard })));

/** Session `sid`'s cards, each kept by its id (a push keeps the focus in its words); `head`: the home's card head (AskCard);
 *  `fold` (Stage 12.1s): each card folds to its head line (the dock's; the Priority view's cards do not). */
export function AskCards({ sid, cards, head, fold }: { sid: string; cards: AskCardData[]; head?: AskHead; fold?: boolean }): ReactNode {
  return <Suspense fallback={null}>{cards.map((c) => <AskCard key={c.id} sid={sid} card={c} head={head} fold={fold} />)}</Suspense>;
}

/** The dock (#ask-dock, `host`): hidden without a waiting card. */
export function AskDock({ host }: { host: HTMLElement }): ReactNode {
  const sid = useStore(stores().session, (s) => s.sid);
  const state = useStore(stores().session, (s) => s.state);
  const cards = sid ? askCardsOf(state) : [];
  const on = cards.length > 0;
  useLayoutEffect(() => { host.hidden = !on; }, [host, on]);
  return on && sid ? <AskCards key={sid} sid={sid} cards={cards} fold /> : null;
}
