// (Stage 5.6l; React since Stage 8.2d) What a link from elsewhere asked of Settings > Webhooks (a session's incoming
// sheet: app.d/incoming.js through bridgeCall): {hook} its card in view and its first button focused, {session} the
// create form set to that session and its name focused. Done once, at the pane's first render with the list. In the
// first chunk (the pane is lazy): the link sets it before the pane exists.
import { createStore } from "zustand/vanilla";
import { legacyFn } from "../../core/globals.ts";

export type Want = { hook: string } | { session: string } | null;
export const want = createStore<{ want: Want }>(() => ({ want: null }));

/** Settings > Webhooks with hook `id`'s card in view and its Edit button focused. */
export function openWebhook(id: string): void {
  want.setState({ want: { hook: String(id) } });
  legacyFn<(tab: string) => void>("openSettings")("webhooks");
}
/** Settings > Webhooks with the create form set to session `sid` (its name field focused). */
export function openWebhookNew(sid: string): void {
  want.setState({ want: { session: String(sid) } });
  legacyFn<(tab: string) => void>("openSettings")("webhooks");
}
