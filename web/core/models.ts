// The model list and the composer's model chip (Stage 8.7d, D428; design 8.5 §2.3 `me.models`, §4.4 C2): GET /api/models
// (cached 30 s), the starred models (Stage 2.5s), the open session's next model (GET / POST /api/sessions/:id/model),
// what the chip shows, over the `me` store, with no React. Was app.js's loadModels, chipRef, renderChip,
// refreshSessionModel, chooseModel, toggleFavorite and the menu's "Make default". app.js makes the page's one
// (PiaynLib.pageModels(env), before the React bundle: its old names are one-line adapters that app.js, the vanilla
// fragments, PiP, Settings > Models / Projects and the fork menu still call) and hands in what is still its own: /api/me's
// default and pin, the project's default, the send gate's state. The chip and the menu are web/features/model-chip.
import type { StoreApi } from "zustand/vanilla";
import type { ChipRef, MeState, ModelRef, SessionState } from "./stores";
import { mergeFavorites } from "../lib/core-models.ts";
/** (Stage 8.8v) The web/lib names this part reads (env.lib, a test's, stands in for it). */
const LIB: Record<string, any> = { mergeFavorites };

export type ModelsEnv = {
  api: (path: string, init?: RequestInit) => Promise<any>;
  t: (key: string, params?: Record<string, unknown>) => string;
  /** web/lib; default its named imports, LIB (Stage 8.8v). */
  lib?: () => Record<string, any>;
  /** /api/me's default model ({provider, modelId, thinkingLevel}) and whether --model pins it (app.js applyMe's). */
  meDefault: () => (ModelRef & { thinkingLevel?: string }) | null;
  mePinned: () => boolean;
  /** The default the open session (none open: the next new one) follows when its project has one (Stage 2.4d), else null. */
  projectDefault: () => (ModelRef & { thinkingLevel?: string }) | null;
  /** The send gate's state of the next model (app.js blockState): "ok" or why not. */
  blockState: () => string;
  /** What else an answer of GET /api/models carries (Settings > Models' code mode and session titles). */
  taken?: (r: any) => void;
  /** The stars changed (Settings > Models draws its starred group again). */
  favorites?: () => void;
  /** The send gate, the setup bar and the empty state again (app.js syncReady; it draws the chip again too). */
  syncReady: () => void;
  /** The open session, or one made for a first model choice (app.js ensureSession); a project asked for: true. */
  ensureSession: () => Promise<string>;
  askedForProject: (err: unknown) => boolean;
  loggedOut: (err: unknown) => boolean;
  errText: (code?: string, msg?: string, params?: Record<string, unknown>) => string;
  refreshMe: () => Promise<unknown>;
  /** The menu closed after a pick: the composer's box gets the focus (not on a phone). */
  closeMenu: () => void;
};

export type ModelMsg = { fn: () => string; kind: string } | null;

export function createModels(me: StoreApi<MeState>, session: StoreApi<SessionState>, env: ModelsEnv) {
  const L = () => (env.lib ? env.lib() : LIB) as Record<string, any>;
  const get = () => me.getState();
  const set = (p: Partial<MeState>) => me.setState(p);
  const sid = () => session.getState().sid;
  // the stars' saves (Stage 2.5s): favPending still on their way (a list load meanwhile would undo them on screen);
  // favSeq numbers them in send order; favLast {seq, list} is the newest successful answer and favDone the burst's saved
  // keys (key -> {on, seq}), merged once the burst has all answered (lib mergeFavorites)
  let favPending = 0, favSeq = 0, favLast: { seq: number; list: string[] } | null = null;
  const favDone = new Map<string, { on: boolean; seq: number }>();

  /** GET /api/models (cached 30 s unless `force`; one request at a time). `via`: boot's own api (no login on a 401). */
  function load(force?: boolean, via: (p: string) => Promise<any> = (p) => env.api(p)): Promise<any[]> {
    const s = get();
    if (s.models && !force && Date.now() - s.modelsAt < 30000) return Promise.resolve(s.models);
    if (s.modelsLoading) return s.modelsLoading;
    const p = via("/api/models")
      .then((r: any) => {
        const rows = Array.isArray(r && r.models) ? r.models : [];
        set({ models: rows, modelsAt: Date.now(), ...(Array.isArray(r && r.favorites) && !favPending ? { favorites: r.favorites } : {}) });
        env.taken?.(r);
        return rows;
      })
      .finally(() => { if (get().modelsLoading === p) set({ modelsLoading: null }); });
    set({ modelsLoading: p });
    return p;
  }

  const modelOf = (ref: ModelRef | null | undefined): any => {
    const rows = get().models;
    return ref && rows ? rows.find((m: any) => m.provider === ref.provider && m.id === ref.modelId) : undefined;
  };
  /** The open session's answer when it is the open one's. */
  const own = () => { const i = get().sessionModel, id = sid(); return id && i && i.sid === id ? i : null; };

  /** What the next message uses: the open session's model once known, else the default it follows. */
  function chipRef(): ChipRef {
    const i = own(), pinned = env.mePinned();
    if (i) return { ref: i.model ?? null, level: i.thinkingLevel || "", own: !!i.modelSet, pinned: !!i.pinned || pinned, project: i.follows === "project" };
    const pd = env.projectDefault();
    if (pd) return { ref: { provider: pd.provider, modelId: pd.modelId }, level: pd.thinkingLevel || "", own: false, pinned: false, project: true };
    const d = env.meDefault();
    return { ref: d ? { provider: d.provider, modelId: d.modelId } : null, level: d ? d.thinkingLevel || "" : "", own: false, pinned, project: false };
  }

  /** The chip and the menu drawn again from what app.js knows now (was renderChip). */
  function sync(): void {
    const c = chipRef(), i = own(), d = env.meDefault();
    // "Follow default": the project's default model when the session's project has one, else the global one. An open
    // session that follows a default: the server's answer (follows) decides which, not the cached project rows.
    const follow = i && i.follows ? (i.follows === "project" ? i.model ?? null : null) : env.projectDefault();
    set({ chip: { c, warn: env.blockState() !== "ok", def: d ? { ...d } : null, follow: follow ? { provider: follow.provider, modelId: follow.modelId } : null, rev: get().chip.rev + 1 } });
  }

  /** The open session's next model (its own or the default); a newer request or another session drops an answer. */
  async function refreshSession(): Promise<void> {
    const id = sid(), gen = get().sessionModelGen + 1;
    set({ sessionModelGen: gen });
    if (!id) { set({ sessionModel: null }); env.syncReady(); return; }
    let info: any = null;
    try { info = { sid: id, ...(await env.api(`/api/sessions/${id}/model`)) }; } catch { info = null; }
    if (gen !== get().sessionModelGen || id !== sid()) return;
    set({ sessionModel: info });
    env.syncReady();
  }

  function setMsg(fn: (() => string) | null, kind = ""): void { set({ modelMsg: fn ? { fn, kind } : null }); }

  /** POST the session's model (creating the session first when none is open, like a first attachment). */
  async function choose(body: Record<string, unknown>, close: boolean): Promise<void> {
    if (chipRef().pinned) return;
    let id: string;
    try { id = sid() || await env.ensureSession(); } catch (err) { if (!env.askedForProject(err)) setMsg(() => env.t("model.change_failed", { error: (err as Error).message }), "error"); return; }
    try {
      const r = await env.api(`/api/sessions/${id}/model`, { method: "POST", body: JSON.stringify(body) });
      if (id === sid()) set({ sessionModelGen: get().sessionModelGen + 1, sessionModel: { sid: id, ...r } });
      setMsg(null);
      env.syncReady();
      if (close) env.closeMenu();
    } catch (err: any) {
      if (env.loggedOut(err)) return;
      setMsg(() => env.t("model.change_failed", { error: env.errText(err.code, err.message, err.params) }), "error");
      if (id === sid()) void refreshSession();
    }
  }

  /**
   * Stars / unstars a model (Stage 2.5s): shown at once in every model menu, then POST /api/settings/favorites {model,
   * on} (against the saved list: other tabs' stars stay). A failure puts that one star back and says so in the menu.
   */
  async function toggleFavorite(key: string): Promise<void> {
    const on = !get().favorites.includes(key);
    const flip = (v: boolean) => { const f = get().favorites.filter((k) => k !== key); set({ favorites: v ? [...f, key] : f }); };
    flip(on);
    favPending++;
    const seq = ++favSeq;
    env.favorites?.();
    try {
      const r = await env.api("/api/settings/favorites", { method: "POST", body: JSON.stringify({ model: key, on }) });
      // answers can come back out of order: keep the newest-sent one, applied when the burst is over
      if (Array.isArray(r && r.favorites) && (!favLast || seq > favLast.seq)) favLast = { seq, list: r.favorites };
      if (!favDone.has(key) || seq > favDone.get(key)!.seq) favDone.set(key, { on, seq });
    } catch (err: any) {
      flip(!on);
      if (!env.loggedOut(err)) setMsg(() => env.t("model.favorite_failed", { error: env.errText(err.code, err.message, err.params) }), "error");
    }
    if (--favPending === 0) {
      if (favLast) set({ favorites: L().mergeFavorites(favLast.list, favDone) });
      favLast = null;
      favDone.clear();
    }
    env.favorites?.();
  }

  /** The menu's "Make default": this session's model and level become the default (POST /api/models/default). */
  async function makeDefault(): Promise<void> {
    const c = chipRef();
    if (!c.ref || c.pinned) return;
    try {
      const r = await env.api("/api/models/default", { method: "POST", body: JSON.stringify({ provider: c.ref.provider, modelId: c.ref.modelId, thinkingLevel: c.level || undefined }) });
      const d = (r && r.default) || { provider: c.ref.provider, modelId: c.ref.modelId };
      setMsg(() => env.t("model.default_saved", { model: `${d.provider}/${d.modelId}` }), "ok");
      await env.refreshMe().catch(() => {});
      sync();
    } catch (err: any) {
      if (env.loggedOut(err)) return;
      setMsg(() => env.t("model.change_failed", { error: env.errText(err.code, err.message, err.params) }), "error");
    }
  }

  /** The stars' save state (a test reads it). */
  const favState = () => ({ pending: favPending, seq: favSeq });

  return { load, modelOf, chipRef, sync, refreshSession, setMsg, choose, toggleFavorite, makeDefault, favState };
}
export type Models = ReturnType<typeof createModels>;

const KEY = "__piaynPageModels";
/** The page's one (app.js makes it with its env; the React part reads it with pageModelsOf). */
export function pageModels(env: ModelsEnv, stores?: { me: StoreApi<MeState>; session: StoreApi<SessionState> }): Models {
  const g = globalThis as unknown as Record<string, Models | undefined>;
  if (g[KEY]) return g[KEY]!;
  const s = stores ?? ((globalThis as any).__piaynPageStores as { me: StoreApi<MeState>; session: StoreApi<SessionState> });
  return (g[KEY] = createModels(s.me, s.session, env));
}
/** The page's models once app.js made them (a test sets its own with setPageModels). */
export const pageModelsOf = (): Models | undefined => (globalThis as unknown as Record<string, Models | undefined>)[KEY];
export function setPageModels(m: Models | undefined): void { (globalThis as unknown as Record<string, Models | undefined>)[KEY] = m; }
