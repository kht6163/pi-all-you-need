// Settings > Providers' state (Stage 8.7h): the store the pane draws and what the page asks of it without the pane's
// chunk — in the first chunk. The settings dialog asks whether a save or sign-in is under way (no catching up then),
// closes a running sign-in on Esc or when the dialog closes, and app.js's `event: providers` handler asks whether a
// sign-in runs (flowActive). The requests are store.ts's (the tab's lazy chunk, with the pane).
import { createStore } from "zustand/vanilla";
import { stores } from "../../core/store.ts";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

/** A text now or, as a function, again in the page's language. */
export type Txt = string | (() => string);
export type Msg = { fn: () => string; kind: string } | null;
export const txt = (m: Txt | undefined | null): string => (typeof m === "function" ? m() : m || "");

export type FlowEv = { kind: string; type?: string; seq: number; promptId?: string; message?: string; [k: string]: unknown };
export type Flow = {
  provider: string; name: string; type: string; id: string; seq: number; events: FlowEv[]; pending: string;
  state: "starting" | "running" | "done" | "failed" | "closed";
  error?: { code: string; detail: string } | null; warnings?: string[]; defaultSet?: boolean; def?: { provider: string; modelId: string } | null;
  /** promptId -> what the card says was answered ("" for a typed answer) */
  answered: Map<string, string>; answerErr: { pid: string; fn: () => string } | null; busy: boolean;
};
export type PvState = {
  /** GET /api/provider's answer (never a key) */
  provider: any;
  /** the built-in providers (GET /api/providers); null until loaded */
  rows: any[] | null;
  /** the providers list's message line */
  msg: Msg;
  /** the CLIProxyAPI form's error line (a function: shown again in a new language) */
  pvError: Txt;
  /** a check made in the page (empty key, bad address): kept over reloads until the fields change */
  pvLocal: Txt;
  /** the status line under the form while it says something else than providerStatus (a save's result) */
  pvMeta: { text: string; level: string } | null;
  /** the model list's message line (a model change) */
  modelMsg: { text: string; kind: string } | null;
  /** a save or refresh (and the button that runs it) */
  busy: "" | "save" | "refresh";
  modelBusy: boolean;
  /** (Stage 10.4r, D506) "Send GPT through Responses" being saved, and its message line */
  respBusy?: boolean;
  respMsg?: { text: string; kind: string } | null;
  /** the field the keyboard should go to after a save or refresh (an id, or "model") */
  refocus: string | null;
  /** the address typed (not yet saved); null: the server's */
  url: string | null;
  /** a key is typed (the value itself stays in the field) */
  keyTyped: boolean;
  /** "Start chatting" after the first setup */
  start: boolean;
  checking: boolean;
  flow: Flow | null;
  rev: number;
};
export const pv = createStore<PvState>(() => ({
  provider: null, rows: null, msg: null, pvError: "", pvLocal: "", pvMeta: null, modelMsg: null, busy: "", modelBusy: false,
  refocus: null, url: null, keyTyped: false, start: false, checking: false, flow: null, rev: 0,
}));
export const set = (p: Partial<PvState>) => pv.setState(p);
export const get = () => pv.getState();
/** The flow changed in place: draw again. */
export const bump = () => set({ rev: get().rev + 1 });
export const setMsg = (fn: (() => string) | null, kind = "") => set({ msg: fn ? { fn, kind } : null });
// -- the sign-in card
export const flowActive = (): boolean => { const f = get().flow; return !!(f && (f.state === "running" || f.state === "starting")); };
/**
 * Cancels sign-in `id` on the server. (Stage 11.6g, RV4 #5) One it did not hear goes to the notice line (it ends at its
 * idle timeout); an ended one (flow_gone) is not news. keepalive: the page is going (pagehide), no one to tell.
 */
export function cancelFlowId(id: string, keepalive?: boolean): void {
  const path = `/api/providers/login/${id}/cancel`;
  if (keepalive) { fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}", keepalive: true }).catch(() => {}); return; }
  api(path, { method: "POST", body: "{}" }).catch((err) => {
    const e = err as ApiError;
    if (!loggedOut(e) && e.code !== "flow_gone") page.notice(() => t("prov.cancelFailed", { error: requestErrorText(e.code, e.message, e.params) }), "info");
  });
}
/** Close the card; a running sign-in is cancelled. */
export function closeFlow(): void {
  const f = get().flow;
  if (!f) return;
  set({ flow: null });
  if ((f.state === "running" || f.state === "starting") && f.id) cancelFlowId(f.id);
  if (f.state === "running" || f.state === "starting") f.state = "closed"; // ends its poll loop
}
if (typeof addEventListener === "function") addEventListener("pagehide", () => { const f = get().flow; if (f && f.id && f.state === "running") cancelFlowId(f.id, true); });

// -- what the settings dialog asks
/** No catching up now: a save or a sign-in under way (its card holds typed input). */
export const providersBusy = (): boolean => !!get().busy || get().modelBusy || flowActive();
/** The dialog closed: "Start chatting" goes (only right after the first setup), a running sign-in is cancelled. */
export function providersHidden(): void {
  if (get().start) set({ start: false });
  closeFlow(); // leaving the page cancels a running sign-in (frees its callback port on the server)
}
/** Esc in settings: a running sign-in closes first (its provider's button gets the focus); true when it did. */
export function providersEscape(): boolean {
  if (stores().ui.getState().settingsTab !== "providers" || !flowActive()) return false;
  const pid = get().flow!.provider;
  closeFlow();
  focusProviderButton(pid);
  return true;
}
export function focusProviderButton(pid: string): void {
  if (typeof document === "undefined") return;
  document.getElementById("prov-list")?.querySelector<HTMLElement>(`.prov-row[data-id="${CSS.escape(pid)}"] .prov-actions button`)?.focus();
}
