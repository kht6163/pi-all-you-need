// OpenAI-compatible endpoints' state and requests (Stage 4.7q, D229; React since Stage 8.2d — was app.d/endpoints.js).
// The list (GET /api/endpoints: never a key), the form's draft (a new endpoint or an edit), Find models (POST
// /api/endpoints/discover) and Save; a local, LAN or tailnet address is asked about first (POST /api/endpoints/check,
// then the #confirm dialog; a 409 ep_confirm_local all the same asks too). The typed key lives in the draft only until
// the save answers. The draft is a mutable object (Sets and Maps for the models): a change mutates it and bump()s.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { endpointBody, endpointDiscoverBody, endpointMetaDraft } from "../../lib/endpoints.ts";

export type Model = { id: string; contextWindow?: number; [k: string]: unknown };
export type Row = { id: string; name: string; baseUrl: string; key: "set" | "missing" | "none"; models: Model[]; [k: string]: unknown };
export type Draft = {
  id: string | null; name: string; baseUrl: string; apiKey: string; noKey: boolean; keyState: string | null;
  found: Model[]; picked: Set<string>; typed: string; allowLocal: boolean; metas: Map<string, any>; metaOpen: Set<string>;
};
export type EpState = {
  rows: Row[] | null;
  draft: Draft | null;
  /** false, "find" (Find models) or "busy" (a save or a remove). */
  busy: false | "find" | "busy";
  msg: { fn: () => string; kind: string } | null;
  /** Selectors the card tries after its next render, focusing the first found. */
  focus: string[] | null;
  rev: number;
};
export const ep = createStore<EpState>(() => ({ rows: null, draft: null, busy: false, msg: null, focus: null, rev: 0 }));
const set = (p: Partial<EpState>) => ep.setState(p);
const get = () => ep.getState();
/** The draft changed in place: draw again. */
export const bump = () => set({ rev: get().rev + 1 });
export const setMsg = (fn: (() => string) | null, kind = "") => set({ msg: fn ? { fn, kind } : null });

// (Stage 5.0f) ep_bad_model_meta names the field in the page's language
const FIELDS = ["contextWindow", "maxTokens", "images", "thinking", "price"];
export const errText = (err: ApiError): string => requestErrorText(err.code, err.message, err.code === "ep_bad_model_meta" && err.params
  ? { ...err.params, field: t(`ep.meta.field.${FIELDS.includes(String(err.params.field)) ? err.params.field : "contextWindow"}`) } : err.params);

let loading: Promise<void> | null = null;
export function load(): Promise<void> {
  loading ??= api("/api/endpoints")
    .then((r: any) => { set({ rows: Array.isArray(r?.endpoints) ? r.endpoints : [] }); })
    .catch((err) => { if (!loggedOut(err)) setMsg(() => t("ep.loadFailed", { error: errText(err) }), "error"); })
    .finally(() => { loading = null; });
  return loading;
}

/** The form: a new endpoint (r null) or an edit of r (its models picked, its key kept unless one is typed). */
export function open(r: Row | null): void {
  const draft: Draft = r
    ? { id: r.id, name: r.name, baseUrl: r.baseUrl, apiKey: "", noKey: r.key === "none", keyState: r.key, found: r.models.map((m) => ({ ...m })), picked: new Set(r.models.map((m) => m.id)), typed: "", allowLocal: false, metas: new Map(r.models.map((m) => [m.id, endpointMetaDraft(m)])), metaOpen: new Set() }
    : { id: null, name: "", baseUrl: "", apiKey: "", noKey: false, keyState: null, found: [], picked: new Set(), typed: "", allowLocal: false, metas: new Map(), metaOpen: new Set() };
  set({ draft, msg: null, focus: ['#ep-card input[data-ui-key="ep-name"]'] });
}
export function close(): void { set({ draft: null, msg: null }); }

const confirm = (o: Record<string, unknown>): Promise<boolean> => {
  const f = (page.has("confirmDanger") ? page.confirmDanger : undefined);
  if (typeof f !== "function") throw new Error("no page confirmDanger");
  return f(o);
};

/** A local / LAN / tailnet address: asked once per draft and address (the request then carries allowLocal). */
async function confirmLocal(net: unknown): Promise<boolean> {
  const n = typeof net === "string" ? net : "private";
  const d = get().draft;
  const ok = await confirm({
    title: () => t("ep.localTitle"),
    body: () => [["cf-warn", t("ep.localBody", { net: t(`ep.net.${n}`), url: d ? d.baseUrl.trim() : "" })]],
    ok: () => t("ep.localYes"),
    cancel: () => t("ctx.cancel"),
    plain: true,
  });
  if (ok && get().draft) get().draft!.allowLocal = true;
  return ok;
}

/** One request of the form, a local address asked about first (POST /check, then the confirmation). */
async function call(path: string, makeBody: () => unknown): Promise<any> {
  const d = get().draft;
  if (d && !d.allowLocal) {
    const c: any = await api("/api/endpoints/check", { method: "POST", body: JSON.stringify({ baseUrl: d.baseUrl.trim(), ...(d.id ? { id: d.id } : {}) }) });
    if (c && c.confirm) {
      const was = get().busy;
      set({ busy: false });
      if (!(await confirmLocal(c.net))) return null;
      set({ busy: was });
    }
  }
  for (let i = 0; i < 2; i++) {
    try { return await api(path, { method: "POST", body: JSON.stringify(makeBody()) }); }
    catch (err) {
      const e = err as ApiError, dd = get().draft;
      if (e.code === "ep_confirm_local" && i === 0 && dd && !dd.allowLocal) {
        const was = get().busy;
        set({ busy: false });
        if (!(await confirmLocal(e.params?.net))) return null;
        set({ busy: was });
        continue;
      }
      throw err;
    }
  }
  return null;
}

export async function find(): Promise<void> {
  const d = get().draft;
  if (!d || get().busy) return;
  set({ busy: "find", msg: null });
  try {
    const r = await call("/api/endpoints/discover", () => endpointDiscoverBody(get().draft));
    if (r && get().draft === d) {
      const had = new Set(d.found.map((m) => m.id));
      d.found = Array.isArray(r.models) ? r.models : [];
      // (Stage 5.0f) a model found again keeps its meta draft; a new one starts from what the list says (its window)
      for (const m of d.found) if (!d.metas.has(m.id)) d.metas.set(m.id, endpointMetaDraft(m));
      // a first list picks everything; a list found again keeps the choice and picks what is new
      for (const m of d.found) if (!had.size || !had.has(m.id)) d.picked.add(m.id);
      setMsg(() => (d.found.length ? t("ep.found", { count: d.found.length }) : t("ep.foundNone")), d.found.length ? "ok" : "warn");
    }
  } catch (err) {
    if (!loggedOut(err)) setMsg(() => errText(err as ApiError), "error");
  } finally { set({ busy: false }); }
}

export async function save(): Promise<void> {
  const d = get().draft;
  if (!d || get().busy) return;
  set({ busy: "busy", msg: null });
  try {
    const r = await call(d.id ? `/api/endpoints/${encodeURIComponent(d.id)}` : "/api/endpoints", () => endpointBody(get().draft));
    if (r && r.endpoint) {
      const name = r.endpoint.name;
      d.apiKey = ""; // the key is gone from the page once the server has it
      set({ draft: null });
      const wp = r.warningParams || {};
      const warn = r.warningCode === "short_key" ? ` · ${t("ep.shortKey", { min: wp.min })}` : r.warningCode === "low_max_tokens" ? ` · ${t("ep.meta.lowMaxTokens", { max: wp.max, min: wp.min })}` : "";
      setMsg(() => t("ep.saved", { name }) + warn, warn ? "warn" : "ok");
      await load();
      page.afterProviderChange();
    }
  } catch (err) {
    if (!loggedOut(err)) setMsg(() => errText(err as ApiError), "error");
  } finally { set({ busy: false }); }
}

export async function remove(r: Row): Promise<void> {
  if (get().busy) return;
  const ok = await confirm({
    title: () => t("ep.removeTitle", { name: r.name }),
    body: () => [["cf-warn", t("ep.removeConfirm", { name: r.name })]],
    ok: () => t("ep.remove"),
    cancel: () => t("ctx.cancel"),
  });
  if (!ok) return;
  set({ busy: "busy" });
  try {
    await api(`/api/endpoints/${encodeURIComponent(r.id)}/delete`, { method: "POST", body: "{}" });
    setMsg(() => t("ep.removed", { name: r.name }), "ok");
    await load();
    page.afterProviderChange();
  } catch (err) {
    if (!loggedOut(err)) setMsg(() => errText(err as ApiError), "error");
  } finally { set({ busy: false }); }
}
