// The classic scripts' globals the web code reads (Stage 8.1d, D415): PiaynI18n (web/core/i18n.ts, made by lib.js since Stage 8.8n) and the vanilla
// PiaynBridge (web/core/bridge.ts install; a test's stand-in with its legacy) and the page (web/core/page/app.ts). Read through these functions, never copied at import time (a test
// installs them after the module loaded; the e2e wraps window functions).
import { pageOwn } from "./page-ref.ts";

export type I18nApi = {
  t(key: string, params?: Record<string, unknown>): string;
  locale(): string;
  onChange(f: (locale: string) => void): void;
  /** (Stage 8.2e) A date in the page's language (Intl.DateTimeFormat options). */
  dateTime?(d: Date, opts?: Intl.DateTimeFormatOptions): string;
  /** (Stage 8.8n) The rest of the active language's dictionary: true once it is here. */
  rest?(): Promise<boolean>;
};

/** What app.js lends the React parts while both live (design 8.0 §4.3); the list shrinks wave by wave. */
export type Legacy = {
  /** app.js api(): JSON or a thrown Error ("unauthorized" after showing the login on a 401). */
  api?: (path: string, init?: RequestInit) => Promise<unknown>;
  /** app.js's back stack (lib layerStack). */
  backStack?: { open(key: string, close: () => void): void; close(key: string): Promise<void>; has(key: string): boolean };
  /** App.on of the vanilla hub (a hook's handler at an order). */
  on?: (hook: string, fn: (...a: any[]) => unknown, order: number) => void;
  /** (Stage 8.2a) app.js's project list (GET /api/projects), as it is now. */
  projects?: () => { id: string; path: string; name?: string; [k: string]: unknown }[];
  /** (Stage 8.2a) app.js notice(): the line above the composer (kind "error" by default, "info"). */
  notice?: (msg: string | (() => string), kind?: string) => void;
  /** App.onSse of the vanilla hub (an SSE event's handler: {stream, order}). */
  onSse?: (event: string, fn: (ev: { data: unknown }) => unknown, o: { stream: string; order: number }) => void;
  /** (Stage 8.2d) app.js's confirmDanger: the #confirm dialog, true when the person said yes. */
  confirmDanger?: (o: Record<string, unknown>) => Promise<boolean>;
  /** app.js's openSettings(tab). */
  openSettings?: (tab: string) => void;
  /** app.js's copyText: true when it reached the clipboard. */
  copyText?: (s: string) => Promise<boolean>;
  /** The open session's id ("" for none) and its project's id. */
  currentSession?: () => string;
  currentProjectId?: () => string;
  /** app.js's afterProviderChange: the model lists and the setup bar follow a provider change. */
  afterProviderChange?: () => void;
  /** (Stage 8.2b) app.d/extensions.js extSwitches(): GET /api/extensions, shared while one is under way. */
  extSwitches?: () => Promise<unknown>;
  /** (Stage 8.2b) App.emit("extCard", row, card): a vanilla feature adds its own setting to a switch's card. */
  extCard?: (row: unknown, card: Element) => void;
  /** (Stage 8.2b) A GET or save answer of /api/extensions taken: the vanilla features that read their switch from it. */
  extListTaken?: (body: unknown) => void;
  /** (Stage 8.2b) Settings > Extensions' pane is drawn: app.d/no-progress.js fills its card (#np-card). */
  extensionsDrawn?: () => void;
  /** (Stage 8.2e) app.js's project list loaded once (now if it is not yet). */
  loadProjects?: () => Promise<void>;
  /** (Stage 8.2e) app.d/extensions.js: an `event: extensions` body parsed once (null: not JSON); GET /api/extensions shared; Settings > Extensions at one switch. */
  extEventBody?: (ev: unknown) => any;
  /** App.overlay of the vanilla hub: a layer's close and the occasions (with orders) that close it. */
  overlay?: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => void;
  openExtension?: (id: string) => void;
  /** (Stage 8.2c) App.closeOverlays(occasion): a React listbox opening closes the other overlays ("open:overlay"). */
  closeOverlays?: (occasion: string) => void;
  [k: string]: unknown;
};

/** window.PiaynBridge: web/core/bridge.ts install() makes it ({ islands, provided, ... }); a test's stand-in holds `legacy`. */
export type BridgeShell = {
  legacy?: Legacy;
  [k: string]: unknown;
};

const w = () => globalThis as unknown as { PiaynI18n?: I18nApi; PiaynBridge?: BridgeShell; PiaynLib?: Record<string, any> };

export const i18nApi = (): I18nApi | undefined => w().PiaynI18n;
export const bridgeShell = (): BridgeShell | undefined => w().PiaynBridge;
/**
 * (Stage 8.8m, D429) What the page lends by name: a test's stand-in (globalThis.PiaynBridge.legacy) first, else the
 * page's own (web/core/page/lent.ts, made with the page in lib.js), else nothing. (Stage 8.8q) A test's web/core/page-ref.ts
 * setPage stand-in counts as the first (the hub's hook / sse / overlay in web/core/bridge.ts read it here).
 */
export const legacy = (): Legacy => bridgeShell()?.legacy ?? (pageOwn() as Legacy | null) ?? (globalThis as unknown as { __piaynPage?: { lent: Legacy } }).__piaynPage?.lent ?? {};
/**
 * (Stage 8.2a, D417) The page's lib (web/lib; Stage 8.8o, D433: the bundle's one copy, web/core/page-start.ts, with
 * early.ts's names on it, window.PiaynLib): a part reads it when called (a test installs its own). Wave 8.8's L2a·L2b
 * replace these calls with named imports.
 */
export const pageLib = (): Record<string, any> => w().PiaynLib ?? {};
/** A function app.js lends (legacy); missing: an Error naming it. */
export function legacyFn<F extends (...a: any[]) => any>(name: keyof Legacy & string): F {
  const f = legacy()[name];
  if (typeof f !== "function") throw new Error(`no vanilla ${name}`);
  return f as F;
}
/** A request that met a sign-out (app.js loggedOut): api's 401, with no code (the login form shows; nothing else is said). */
export const loggedOut = (err: unknown): boolean => err instanceof Error && err.message === "unauthorized" && !(err as { code?: string }).code;
/** A failed request's code and params (app.js's api puts them on the Error). */
export type ApiError = Error & { code?: string; params?: Record<string, unknown> };
