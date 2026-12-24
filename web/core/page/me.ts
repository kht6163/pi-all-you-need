// The page's /api/me, send gate, providers' sign-in marks and model chip (Stage 8.8i, D429; design 8.8 §2.3 P2a): was
// app.js's applyMe, refreshMe, blockState, syncReady, onSignInChange, afterProviderChange, the model chip's adapters and
// the settings adapters. No React: web/core/early.ts puts pageMe on window.PiaynLib (lib.js), and app.js takes the names
// from one call, so app.js and app.d call them by their bare names as before. The page has one (a globalThis key).
// /api/me's values (lastMe, providerReady, meDefault, ...) are window accessors over one object (`s`): read and written
// by their bare names (window.__piayn's lastMe setter too). env: app.js's functions (lists, sessions: P2b's), read when called.
import { pageList } from "../list.ts";
import { callPort } from "../ports.ts";
import { pageStores } from "../stores.ts";
import { blockReason, errText, projectModelRef, signInChange, signInNext } from "../../lib/core-models.ts";
import { pageModels, type Models } from "../models.ts";

export type PageMeEnv = {
  api: (path: string, init?: RequestInit) => Promise<any>;
  /** The open session's project (app.js currentProjectId), the new-session target, a project by id. */
  currentProjectId(): string | null;
  newTarget(): string | null;
  projectById(id: string | null): any;
  ensureSession(): Promise<string>;
  askedForProject(err: unknown): boolean;
  loadProjects(): Promise<unknown>;
  showLogin(): void;
  loggedOut(err: unknown): boolean;
  /** The empty state's model (app.js readyModelText). */
  readyModelText(): string;
  /** The composer: its send's conditions again (syncComposer), the notice line, what it shows now. */
  syncComposer(): void;
  notice(msg: unknown, kind?: string, action?: unknown): void;
  noticeAction(): unknown;
};

/** /api/me's values as the page keeps them (window accessors: app.js and app.d read them by these names). */
export type MeValues = {
  lastMe: any; anyConfigured: boolean; meConfigured: number; meNeedsSignIn: number; meState: string; meDefault: any; mePinned: boolean;
  meSig: string; meSeq: number; providerReady: boolean; lastModel: string; meVision: boolean; vision: boolean; uploadMax: number;
};
/** The names made window accessors (the rest of MeValues are this module's own). */
export const ME_VARS = ["lastMe", "anyConfigured", "meConfigured", "meNeedsSignIn", "meDefault", "mePinned", "meSeq", "providerReady", "lastModel", "vision", "uploadMax"] as const;

export type PageMe = ReturnType<typeof makeMe>;

const KEY = "__piaynPageMe";
const g = () => globalThis as unknown as Record<string, any>;
/** The page's one (made by app.js; a second call returns the same one). */
export function pageMe(env: PageMeEnv): PageMe {
  return (g()[KEY] ??= makeMe(env));
}
/** The page's one once app.js made it. */
export function meMade(): PageMe | undefined { return g()[KEY]; }
/** Test only: forget the page's one (and the models it made). */
export function resetPageMe(): void { delete g()[KEY]; delete g().__piaynPageModels; }

/** The element with id `id` (the page's static parts), and the UI's text (web/core/i18n.ts's PiaynI18n): web/core/page's. */
export const $ = (id: string) => document.getElementById(id) as any;
export const t = (k: string, p?: Record<string, unknown>): string => g().PiaynI18n.t(k, p);

function makeMe(env: PageMeEnv) {
  const stores = pageStores();
  const current = (): string | null => stores.session.getState().sid;
  const meStore = () => stores.me.getState() as any;
  const ui = () => stores.ui.getState() as any;
  // /api/me: anyConfigured (any provider), counts for the badge, the default's state (ok | provider_unconfigured |
  // model_unavailable | needs_sign_in), the default itself and whether --model pins it. providerReady: a provider is
  // configured (optimistic until /api/me answers: an old server without the field counts as configured). meSeq (Stage
  // 7.9a): the answers applied so far (PiP's chip reads its model again after each, legacy meSeq). vision, uploadMax:
  // what the next message may carry (the open session's model once known, else the default's).
  const s: MeValues = {
    lastMe: null, anyConfigured: true, meConfigured: 1, meNeedsSignIn: 0, meState: "ok", meDefault: null, mePinned: false,
    meSig: "", meSeq: 0, providerReady: true, lastModel: "", meVision: true, vision: true, uploadMax: 10 * 1024 * 1024,
  };
  for (const name of ME_VARS) Object.defineProperty(window, name, { get: () => s[name], set: (v) => { (s as any)[name] = v; }, configurable: true, enumerable: false });

  // -- the composer's model chip and menu: web/core/models.ts (the list, the stars, the chip's model) and
  // web/features/model-chip (the chips and the menu, Stage 8.7d, D428). The names below are what the page still calls.
  /**
   * The default the open session (or, with none open, the next new session) follows when its project has a default model
   * of its own (Stage 2.4d; projectModelRef), else null: the global default (meDefault).
   */
  const projectDefault = () => (s.mePinned ? null : projectModelRef(env.projectById(current() ? env.currentProjectId() : env.newTarget())));
  const MODELS: Models = pageModels({
    api: env.api, t,
    meDefault: () => s.meDefault, mePinned: () => s.mePinned, projectDefault, blockState,
    taken: (r) => callPort("modelsTaken", r), // Settings > Models' code mode and session titles (web/features/models-tab, Stage 8.7h)
    favorites: () => { if (ui().page === "settings" && ui().settingsTab === "models") callPort("modelsTaken", null); }, // (its starred group)
    syncReady, ensureSession: env.ensureSession, askedForProject: env.askedForProject, loggedOut: env.loggedOut, errText, refreshMe,
    closeMenu: () => callPort("modelMenuPicked"),
  });
  // (the models' functions as they are: none reads `this`; loadModels' via: boot's own api, Stage 8.5a)
  const { chipRef, modelOf: findModel, sync: renderChip, load: loadModels, refreshSession: refreshSessionModel } = MODELS;
  const openModelMenu = () => { callPort("modelMenuOpen"); };
  const closeModelMenu = (refocus?: boolean) => { callPort("modelMenuClose", refocus); };

  /** /api/me: the next message's model, whether a provider is configured, image support, the upload cap. */
  function applyMe(me: any) {
    me = me || {};
    if (me !== s.lastMe) s.meSeq++; // (a new answer, not relocalize's lastMe again)
    s.lastMe = me;
    pageStores().me.setState({ me }); // (Stage 8.1d) the React parts' me store (Stage 8.9i: imported, was PiaynBridge.stores)
    // configured: any provider (CLIProxyAPI or built-in); modelState: whether the default model can be sent with
    // (old servers without the field: configured means ready). The open session may use its own model (sessionInfo).
    s.anyConfigured = me.provider ? me.provider.configured !== false : true;
    s.meConfigured = me.providers ? Number(me.providers.configured) || 0 : s.anyConfigured ? 1 : 0;
    s.meNeedsSignIn = me.providers ? Number(me.providers.needsSignIn) || 0 : 0;
    s.meState = me.provider && typeof me.provider.modelState === "string" ? me.provider.modelState : s.anyConfigured ? "ok" : "provider_unconfigured";
    s.meDefault = me.provider && me.provider.default ? me.provider.default : null;
    s.mePinned = !!(me.provider && me.provider.pinned);
    s.providerReady = blockState() === "ok";
    s.lastModel = me.model || "";
    s.meVision = me.vision !== false;
    if (Number(me.uploadMax) > 0) s.uploadMax = Number(me.uploadMax);
    // (Settings > General's restart card follows the me store: web/features/general, Stage 8.7g)
    syncReady();
    // the default may have changed (another tab, a sign-in): the open session's chip follows it
    const sig = JSON.stringify([s.meDefault, s.mePinned, s.meState]);
    if (sig !== s.meSig) {
      s.meSig = sig;
      if (current()) refreshSessionModel();
      if (s.anyConfigured) loadModels().then(renderChip).catch(() => {}); // model names for the chip (cached 30 s)
    }
  }
  /**
   * (Stage 13.3g, D675) An /api/me answer asked for when a page stream ended or came back, or the tab shows again: taken
   * when it says otherwise about the storage (closed, or open again after a restart). The setup bar says it (syncReady).
   */
  function followMe(me: any) { if (me && me.storage !== s.lastMe?.storage) applyMe(me); }
  async function refreshMe() {
    const r = await fetch("/api/me", { credentials: "same-origin" });
    if (r.status === 401) { env.showLogin(); return; }
    if (r.ok) applyMe(await r.json());
  }

  /**
   * The state of what the next message would use: the open session's model once known, else the default it follows,
   * as chipRef: its project's default model (defaultModelState of the row, Stage 2.4d) when it has one, else the global one.
   */
  function blockState(): string {
    const info = meStore().sessionModel, cur = current();
    if (cur && info && info.sid === cur) return info.state || "ok";
    const p = s.mePinned ? null : env.projectById(cur ? env.currentProjectId() : env.newTarget());
    return projectModelRef(p) ? p.defaultModelState || "ok" : s.meState;
  }
  function blockText(): string { return blockReason(blockState(), s.meConfigured, !!chipRef().ref) || t("send.blockReason"); }
  /** No model at all while some provider is set up: the way out is choosing one in the model menu. */
  const needsChoice = () => blockState() === "provider_unconfigured" && s.meConfigured > 0 && !chipRef().ref;
  /** Composer, setup bar, empty state, badge and chip from the current state. */
  function syncReady() {
    const st = blockState();
    s.providerReady = st === "ok";
    const attention = !s.anyConfigured || s.meNeedsSignIn > 0;
    // (the unread dot: web/styles/parts.css [data-unread]; Stage 10.9o, D548: a newer release too — General's tab has its own)
    $("settings-btn").toggleAttribute("data-unread", attention || !!s.lastMe?.update);
    $("st-tab-providers").toggleAttribute("data-unread", attention);
    // (Stage 13.3g, D675) the storage closed: that first, with the way to Settings > General's restart (none without a supervisor)
    const closed = s.lastMe?.storage, hand = !s.lastMe?.supervised;
    $("setup-bar").hidden = s.providerReady && !closed;
    $("setup-text").textContent = closed ? t(closed === "full" ? (hand ? "storage.fullHand" : "storage.full") : hand ? "storage.failedHand" : "storage.failed") : s.providerReady ? "" : blockText();
    $("setup-link").hidden = !!closed && hand;
    $("setup-link").textContent = t(closed ? "settings.restart.button" : st === "needs_sign_in" ? "model.sign_in_link" : needsChoice() ? "model.choose_link" : "setup.link");
    $("setup-cta").hidden = s.anyConfigured;
    $("empty-sub").textContent = s.providerReady ? env.readyModelText() : s.anyConfigured ? blockText() : t("empty.noModel");
    // images: the open session's model once known (it may differ from the default), else the default's (/api/me)
    const info = meStore().sessionModel, cur = current();
    s.vision = cur && info && info.sid === cur && typeof info.vision === "boolean" ? info.vision : s.meVision;
    const at = t(s.vision ? "att.title" : "att.titleNoVision");
    $("attach").title = at;
    $("attach").setAttribute("aria-label", at);
    env.syncComposer();
    renderChip();
  }

  /**
   * `event: providers` (Stage 2.5l): a run found a provider's sign-in expired (the server asked it again and it refused),
   * or a mark went away. The badge, setup bar, chip and the providers list follow at once; a new mark also says so in
   * the notice line with a way to Settings > Providers. When its mark goes, the notice moves to another provider still
   * marked, and goes only with the last one; a send's clear of the notice line (clearNotice: keepNotice) leaves it standing.
   */
  const signInMarks = new Map<string, unknown>(); // provider id -> name: the marks this page has seen come and not yet go
  let signInNoticeFor: string | null = null; // the provider whose expiry the notice line shows
  const signInAction = { label: () => t("prov.expired_link"), run: () => openSettings("providers") };
  const showSignIn = (p: any) => env.notice(() => t("prov.expired_notice", { name: p.name }), undefined, signInAction);
  /** The composer's clearNotice keeps an expired sign-in's notice while its provider is still marked. */
  const keepNotice = (action: unknown) => action === signInAction && signInMarks.has(signInNoticeFor as string);
  function onSignInChange(data: string) {
    const c = signInChange(data);
    if (!c) return;
    s.meNeedsSignIn = c.count;
    syncReady();
    const next = signInNext(signInMarks, c);
    if (c.needsSignIn) {
      signInNoticeFor = c.id;
      showSignIn(next);
    } else if (signInNoticeFor === c.id) {
      signInNoticeFor = next ? next.id : null;
      if (env.noticeAction() === signInAction) { if (next) showSignIn(next); else env.notice(""); }
    }
    if (!callPort("flowActive")) afterProviderChange(); // (a running sign-in refreshes everything when it ends)
  }
  /**
   * `event: update` (Stage 10.9o, D548; src/shared/update.ts UpdateBadge): /api/me's `update` follows it (the gear's dot),
   * the me store keeps the event (Settings > General > About's block reads it again).
   */
  function onUpdate(data: string) {
    let b: any;
    try { b = JSON.parse(data); } catch { return; }
    const me = { ...s.lastMe };
    if (b?.available && b.version) me.update = { available: true, version: b.version }; else delete me.update;
    s.lastMe = me;
    stores.me.setState({ me, update: b });
    syncReady();
  }
  /** After a sign-in, logout or CLIProxyAPI change: the list, /api/me, the models and the open session's chip. */
  function afterProviderChange() {
    stores.me.setState({ modelsAt: 0 } as any);
    callPort("loadProviders"); // (Settings > Providers' list, web/features/providers)
    refreshMe().catch(() => {});
    if (current()) refreshSessionModel();
    pageList().projectsWritten(); // (Stage 11.6x) a GET on its way from before the change is not taken: asked anew
    env.loadProjects().catch(() => {}); // the projects' defaultModelState (chip, send gate, "Follow ..." row) may have changed
    if (meStore().models) loadModels(true).then(() => { renderChip(); }).catch(() => {});
  }

  // ---- settings (#settings/<tab>): one dialog over the app, a tab per page part — web/features/settings since Stage 8.7g
  // (D426): the dialog, its tabs, the history entry it pushes (Back closes it), the hash, Esc, catching up. These names stay
  // for the page's callers. (Settings > Providers and Models: web/features/providers and models-tab since Stage 8.7h)
  const showSettings = (tab: string) => { callPort("showSettings", tab); };
  const hideSettings = () => { callPort("hideSettings"); };
  const syncHash = () => { callPort("syncHash"); };
  const openSettings = (tab: string) => { callPort("openSettings", tab); };
  const closeSettings = () => { callPort("closeSettings"); };
  /** Opening a session (list click, new session, search Enter) leaves settings without growing the history. */
  const leaveSettings = () => { callPort("leaveSettings"); };
  // the gear: the providers tab while something needs attention there (its dot), else the tab used last
  $("settings-btn").onclick = () => openSettings(!s.anyConfigured || s.meNeedsSignIn > 0 ? "providers" : s.lastMe?.update ? "general" : ui().settingsTab);
  $("setup-cta").onclick = () => openSettings("providers");
  // the setup bar's link: a missing default model is chosen in the model menu, everything else in settings > providers
  $("setup-link").onclick = () => { if (s.lastMe?.storage) openSettings("general"); else if (needsChoice()) openModelMenu(); else openSettings("providers"); };

  return {
    s, applyMe, followMe, refreshMe, blockState, blockText, syncReady, refreshSessionModel,
    chipRef, findModel, renderChip, loadModels, openModelMenu, closeModelMenu, keepNotice, onSignInChange, onUpdate, afterProviderChange,
    showSettings, hideSettings, syncHash, openSettings, closeSettings, leaveSettings,
  };
}
