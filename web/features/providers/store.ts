// Settings > Providers' requests (Stage 2.1–2.5l, 4.7q; React since Stage 8.7h — was app.js's providers and sign-in
// sections), in the tab's lazy chunk with the pane (ProvidersPane.tsx); the store and what the page asks without the
// pane (a sign-in under way, Esc, the dialog's close) are state.ts's, in the first chunk.
//   CLIProxyAPI (GET /api/provider; POST /api/provider, /refresh, /model): the key field is write-only — it is an
// uncontrolled password input whose value is read once for the POST body and then cleared; it never goes into this
// store, texts, storage, the URL, notice() or the console. GET /api/provider never returns it.
//   The built-in providers (GET /api/providers) and a sign-in in one inline card at a time (POST /login -> long-poll
// GET /login/<flow>?after=<seq> -> answers); closing the card, leaving the page or the tab cancels it, which frees its
// callback port on the server. Typed answers stay in their input only until sent: never kept here.
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";

import { bump, cancelFlowId, closeFlow, get, set, setMsg, type Flow, type FlowEv, type PvState } from "./state.ts";
import { errText as libErrText } from "../../lib/core-models.ts";
import { listChangesText, modelLabel, providerErrorText, providerWarningText } from "../../lib/core-pane-providers.ts";

export { closeFlow, flowActive, focusProviderButton, providersBusy, providersEscape, providersHidden, pv, setMsg, txt } from "./state.ts";
export type { Flow, FlowEv, Msg, PvState, Txt } from "./state.ts";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errText = (err: ApiError) => libErrText(err.code, err.message, err.params);
const pvErrText = (err: ApiError) => providerErrorText(err.code || "network", err.code ? err.message : "", err.params);

// -- the CLIProxyAPI card
let loadingProviders: Promise<void> | null = null;
/** The built-in providers list (shared while one is under way). */
export function loadProviders(): Promise<void> {
  loadingProviders ??= (api("/api/providers") as Promise<any>)
    .then((r) => { set({ rows: Array.isArray(r?.providers) ? r.providers : [] }); })
    .catch((err) => { if (!loggedOut(err)) setMsg(() => t("prov.load_failed", { error: libErrText(err.code, err.message) }), "error"); })
    .finally(() => { loadingProviders = null; });
  return loadingProviders;
}
/** The tab shows (or the page catches up): the list, the CLIProxyAPI card, then /api/me. */
export async function loadProvider(): Promise<void> {
  void loadProviders();
  try { const p = await api("/api/provider"); set({ provider: p, ...(get().busy ? {} : { pvError: "", pvMeta: null }) }); } catch (err) {
    if ((err as Error).message !== "unauthorized") set({ pvError: () => providerErrorText("network") });
    return;
  }
  await page.refreshMe();
}
export const rowsLocked = (s: PvState = get()): boolean => !!s.busy || s.modelBusy || !!(s.provider && (s.provider.managedExternally || (s.provider.model && s.provider.model.pinned)));
export const selectedModel = (s: PvState = get()): string | null => (s.provider && s.provider.model ? s.provider.model.current : null);

/** The address typed: the field's own text; a later reload no longer writes it. */
export const typeUrl = (v: string) => set({ url: v, pvLocal: "", ...(get().pvLocal ? { pvError: "" } : {}) });
export const typeKey = (has: boolean) => set({ keyTyped: has, pvLocal: "", ...(get().pvLocal ? { pvError: "" } : {}) });
/** A check made in the page: shown until the fields change. */
export const localError = (m: () => string) => set({ pvLocal: m, pvError: m });
export const focused = () => set({ refocus: null });

/** Save (the form) or refresh: `key` is the field (cleared once the server has it). */
export async function pvRequest(path: string, body: Record<string, unknown>, which: "save" | "refresh", key: HTMLInputElement | null): Promise<void> {
  if (get().busy) return;
  const wasReady = !!page.providerReady;
  set({ pvLocal: "", busy: which, pvError: "", pvMeta: { text: t("pv.loadingMeta"), level: "" } });
  try {
    const res: any = await api(path, { method: "POST", body: JSON.stringify(body) });
    if (key) key.value = ""; // the key is gone from the page once the server has it
    set({ provider: res, busy: "", url: null, keyTyped: false, pvMeta: null });
    await page.refreshMe();
    page.modelsStale(); void loadProviders(); // the CLIProxyAPI card's status line and the model menu
    const warning = providerWarningText(res), changed = listChangesText(res); // (what this fetch added / removed)
    set({ pvMeta: { text: t("pv.loaded", { count: Number(res.modelCount) || 0, model: modelLabel(res.model && res.model.current, res.models) }) + (changed ? ` · ${changed}` : "") + (warning ? ` · ${warning}` : ""), level: "ok" } });
    if (!wasReady && page.providerReady) set({ start: true });
    set({ refocus: "model" });
  } catch (err) {
    // the typed key stays, so a wrong address can be fixed without typing it again
    set({ busy: "", pvMeta: null });
    if (loggedOut(err)) return; // login form shown
    const e = err as ApiError, why = () => pvErrText(e);
    set({ pvError: why });
    await loadProvider(); // lastError / last good list from the server
    set({ pvError: why, refocus: ({ invalid_url: "pv-url", key_required: "pv-key", bad_key: "pv-key", unauthorized: "pv-key" } as Record<string, string>)[e.code || ""] || which });
  }
}

/** A model row chosen: saved as the CLIProxyAPI default (a hidden one asked about first). */
export async function chooseModel(id: string): Promise<void> {
  if (rowsLocked()) return;
  const s0 = get(), prev = selectedModel(s0);
  const info = ((s0.provider && s0.provider.models) || []).find((m: any) => m.id === id);
  if (info && info.hidden) {
    const ok = await page.confirmDanger({
      title: () => t("pv.hiddenTitle"),
      body: () => [["", t("pv.hiddenConfirm", { model: modelLabel(id, get().provider.models) })]],
      ok: () => t("pv.hiddenYes"),
      cancel: () => t("ctx.cancel"),
      plain: true, // not destructive: the primary button, not the red one
    });
    if (!ok) { set({ refocus: `model:${selectedModel() || id}` }); return; }
    // the dialog is not blocking like window.confirm: re-check what a background refresh may have changed meanwhile
    if (rowsLocked() || !((get().provider && get().provider.models) || []).some((m: any) => m.id === id)) return;
  }
  set({ modelBusy: true, provider: { ...s0.provider, model: { ...s0.provider.model, current: id } } });
  try {
    const res: any = await api("/api/provider/model", { method: "POST", body: JSON.stringify({ model: id }) });
    const p = get().provider;
    if (p && p.model) set({ provider: { ...p, model: { ...p.model, current: res.model, saved: res.model, savedMissing: false, source: "saved" } } });
    const warning = providerWarningText(res), models = get().provider && get().provider.models;
    set({ modelBusy: false, modelMsg: { text: t("pv.modelChanged", { model: modelLabel(res.model, models) }) + (warning ? ` (${warning})` : "") + (info && info.hidden ? ` · ${t("pv.hiddenWarn")}` : ""), kind: info && info.hidden ? "warn" : "ok" } });
    await page.refreshMe();
  } catch (err) {
    const p = get().provider;
    set({ modelBusy: false, provider: p && p.model ? { ...p, model: { ...p.model, current: prev } } : p, modelMsg: { text: pvErrText(err as ApiError), kind: "error" } });
  }
}

/**
 * (Stage 10.4r, D506) "Send GPT through Responses" switched: the pure Codex models of a generated list go out as
 * openai-responses (on) or openai-completions (off) from the next request; the card shows the server's answer.
 */
export async function setResponses(on: boolean): Promise<void> {
  if (get().respBusy || get().busy) return;
  const p0 = get().provider;
  set({ respBusy: true, respMsg: null, provider: p0 ? { ...p0, responses: on } : p0 });
  try {
    const res: any = await api("/api/provider/responses", { method: "POST", body: JSON.stringify({ on }) });
    set({ provider: res, respBusy: false, respMsg: { text: t(res.responses ? "pv.responsesOn" : "pv.responsesOff", { count: Number(res.codexCount) || 0 }), kind: "ok" } });
    page.modelsStale();
  } catch (err) {
    const p = get().provider;
    set({ respBusy: false, provider: p ? { ...p, responses: !on } : p, respMsg: { text: pvErrText(err as ApiError), kind: "error" } });
  }
}

// -- the built-in providers
export async function checkAll(): Promise<void> {
  if (get().checking) return;
  set({ checking: true });
  try {
    const r: any = await api("/api/providers/check", { method: "POST", body: "{}" });
    if (Array.isArray(r.providers)) set({ rows: r.providers });
    const late = !!(r.sweep && r.sweep.timedOut);
    setMsg(() => t(late ? "prov.check_timeout" : "prov.checked"), late ? "warn" : "ok");
    void page.refreshMe();
  } catch (err) {
    if (!loggedOut(err)) setMsg(() => t("prov.action_failed", { error: errText(err as ApiError) }), "error");
  } finally { set({ checking: false }); }
}
export async function logoutProvider(r: { id: string; name: string }): Promise<void> {
  const ok = await page.confirmDanger({
    title: () => t("prov.logout_title", { name: r.name }),
    body: () => [["cf-warn", t("prov.logout_confirm", { name: r.name })]],
    ok: () => t("prov.logout"),
    cancel: () => t("ctx.cancel"),
  });
  if (!ok) return;
  try {
    const res: any = await api(`/api/providers/${encodeURIComponent(r.id)}/logout`, { method: "POST", body: "{}" });
    const fallback = Array.isArray(res.warnings) && res.warnings.includes("env_fallback");
    setMsg(() => t("prov.logged_out", { name: r.name }) + (fallback ? ` · ${t("warn.env_fallback")}` : ""), fallback ? "warn" : "ok");
  } catch (err) {
    if (loggedOut(err)) return;
    setMsg(() => t("prov.action_failed", { error: errText(err as ApiError) }), "error");
  }
  page.afterProviderChange();
}

// -- the sign-in card
export async function startFlow(r: { id: string; name: string }, type: string): Promise<void> {
  closeFlow(); // one card at a time
  const f: Flow = { provider: r.id, name: r.name, type, id: "", seq: 0, events: [], pending: "", state: "starting", answered: new Map(), answerErr: null, busy: false };
  set({ flow: f });
  try {
    const res: any = await api(`/api/providers/${encodeURIComponent(r.id)}/login`, { method: "POST", body: JSON.stringify({ type }) });
    if (get().flow !== f) { if (res.flowId) cancelFlowId(res.flowId); return; }
    f.id = res.flowId;
    f.state = "running";
  } catch (err) {
    if (get().flow !== f) return;
    if (loggedOut(err)) { closeFlow(); return; }
    const e = err as ApiError;
    f.state = "failed";
    f.error = { code: e.code || "login_failed", detail: e.code ? "" : String(e.message || "") };
    bump();
    return;
  }
  bump();
  void pollFlow(f);
}
function mergeFlow(f: Flow, snap: any): void {
  for (const ev of Array.isArray(snap.events) ? snap.events : []) if (ev && ev.seq > f.seq) { f.events.push(ev); f.seq = ev.seq; }
  if (Number(snap.seq) > f.seq) f.seq = Number(snap.seq);
  f.pending = snap.pending || "";
  f.state = snap.state === "done" || snap.state === "failed" ? snap.state : "running";
  f.error = snap.error;
  f.warnings = Array.isArray(snap.warnings) ? snap.warnings : [];
  f.defaultSet = !!snap.defaultSet;
  f.def = snap.default || null;
}
async function pollFlow(f: Flow): Promise<void> {
  while (get().flow === f && f.state === "running") {
    const t0 = Date.now(), before = `${f.seq}|${f.pending}|${f.state}`;
    let snap: any;
    try { snap = await api(`/api/providers/login/${f.id}?after=${f.seq}`); } catch (err) {
      if (get().flow !== f) return;
      if ((err as ApiError).code === "flow_gone") { f.state = "failed"; f.error = { code: "flow_gone", detail: "" }; bump(); return; }
      if (loggedOut(err)) return;
      await pause(2000);
      continue;
    }
    if (get().flow !== f || f.state !== "running") return;
    mergeFlow(f, snap);
    const same = `${f.seq}|${f.pending}|${f.state}` === before;
    if (!same) bump(); // an empty long-poll (about every 25 s) leaves the card, its focus and a "Copied" label alone
    if (same && Date.now() - t0 < 1000) await pause(1000); // never a tight loop
  }
  if (get().flow === f && f.state === "done") page.afterProviderChange();
}
/** An answer to the open prompt (`input`: its field, cleared once the server has it). */
export async function answerFlow(f: Flow, ev: FlowEv, value: string, shown: string, input?: HTMLInputElement | HTMLTextAreaElement | null): Promise<void> {
  if (f.busy || get().flow !== f) return;
  if (ev.type !== "text" && !String(value).trim()) {
    f.answerErr = { pid: String(ev.promptId), fn: () => t("err.empty_answer") };
    bump();
    input?.focus();
    return;
  }
  f.busy = true;
  f.answerErr = null;
  try {
    await api(`/api/providers/login/${f.id}/answer`, { method: "POST", body: JSON.stringify({ promptId: ev.promptId, value: String(value) }) });
    if (input) input.value = ""; // gone from the page once the server has it
    f.answered.set(String(ev.promptId), shown);
  } catch (err) {
    const e = err as ApiError;
    if (e.code === "prompt_gone") f.answered.set(String(ev.promptId), "");
    else if (e.code === "flow_gone") { f.state = "failed"; f.error = { code: "flow_gone", detail: "" }; }
    else if (!loggedOut(err)) f.answerErr = { pid: String(ev.promptId), fn: () => errText(e) };
  } finally { f.busy = false; }
  if (get().flow === f) bump();
}

