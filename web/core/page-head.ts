// The page's head (Stage 8.8e, D429; design 8.8 §2.3 P1): what app.js made first, before any of its own code — the
// back stack, the hub (hooks, overlays, slash commands, aux streams), the SSE hub, and the helpers every part calls
// (api, el, icon, uuid, sheetOpener, focusBack). No React: web/core/early.ts puts pageHead on window.PiaynLib (lib.js,
// the classic lib that loads before app.js), and app.js takes the names it used to declare from one call,
//   const { $, I18N, t, root, backStack, App, hub, api, ... } = window.PiaynLib.pageHead({ ...its page functions });
// so app.js and app.d read them by their bare names as before (P2a, P2b, P3 move the rest). The page has one head (a
// globalThis key, as pageStores): the module bundle's web/core/hub.ts hook, sse.ts sse and layers.ts overlay register on its App and
// hub directly (headMade()). env: app.js's functions declared after the call, read only when called.
import { pageStores } from "./stores.ts";
import { pageCommands } from "./commands.ts";
import { okBody } from "./api.ts";
import { icon as libIcon } from "../lib/core-markdown.ts";
import { hookRegistry, layerStack, overlayRegistry } from "../lib/core-ui.ts";
import { sseHub } from "../lib/sse-hub.ts";
import { newWeb } from "./chunk.ts";

/** What app.js gives the head: its own functions, called only once the page runs (all declared after the call). */
export type PageHeadEnv = {
  /** The open session's id (store-backed `current`). */
  current(): string | null;
  /** What this tab kept of a session for its stream (the device cache's DC.stream). */
  resume(id: string): unknown;
  /** A session stream's state (app.js render). */
  render(state: unknown): void;
  /** The top bar's status word (app.js setStatus). */
  setStatus(key: string, working: boolean): void;
  /** Every 401 lands here (the login form). */
  showLogin(): void;
  /** A lost session stream: is the session still there (lib probeSession over fetchState). */
  probe(id: string): Promise<string>;
  /** The drawer (web/features/frame, through the bridge). */
  setDrawer(open: boolean): void;
  /** (Stage 13.3g) An /api/me answer a page stream's end or return, or the tab's show, asked for. */
  me?(me: unknown): void;
};

export type PageHead = ReturnType<typeof makeHead>;

const KEY = "__piaynPageHead";
const g = () => globalThis as unknown as Record<string, any>;

/** The page's one head (made by app.js's first line; a second call returns the same one). */
export function pageHead(env: PageHeadEnv): PageHead {
  return (g()[KEY] ??= makeHead(env));
}
/** The head if the page made it (none in a component test: hook / sse / overlay use the test's stand-in). */
export function headMade(): PageHead | undefined {
  return g()[KEY];
}
/** Test only: forget the page's head. */
export function resetPageHead(): void { delete g()[KEY]; }

/** The element with id `id`. */
export const $ = (id: string): HTMLElement | null => document.getElementById(id);

/** (Stage 5.5v, review F4) A request that met a sign-out: api's 401, with no code (the login form shows; nothing else is said). */
export function loggedOut(err: { message?: string; code?: string }): boolean { return err.message === "unauthorized" && !err.code; }

/** An element `tag` with class `cls` and text `text` (each optional). */
export function el(tag: string, cls?: string, text?: string): HTMLElement {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/**
 * A v4 UUID. crypto.randomUUID needs a secure context (https or localhost); over plain http on the Tailscale IP it is
 * undefined. crypto.getRandomValues works everywhere, so build one from it.
 */
export function uuid(): string {
  if (window.isSecureContext && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The focus goes back to `n` (where a layer was opened from) if it can still take it: in the page, not inert, shown; true if it did. */
export function focusBack(n: HTMLElement | null | undefined): boolean {
  if (!n || !n.isConnected || n.closest("[inert]") || !n.getClientRects().length) return false;
  n.focus();
  return true;
}

/**
 * The page's api: a server call's JSON. A 401 shows the login form (env) and throws Error("unauthorized"); a failure
 * throws an Error with the server's `code` (+ `params`) for the UI's own language and its (English) text as the message.
 * (Stage 8.8s, D434) A 2xx body that is not JSON throws code "bad_json" (no longer a {}); an empty 204 is null (api.ts okBody).
 */
export function pageApi(showLogin: () => void) {
  return async function api(path: string, opts: RequestInit = {}): Promise<any> {
    const res = await fetch(path, { credentials: "same-origin", headers: { "content-type": "application/json" }, ...opts });
    if (res.status === 401) { showLogin(); throw new Error("unauthorized"); }
    if (res.ok) return okBody(res);
    const body: any = (await res.json().catch(() => null)) || {};
    const e: any = new Error(body.error || res.statusText); e.code = body.code; e.params = body.params; throw e;
  };
}

function makeHead(env: PageHeadEnv) {
  // UI texts: web/core/i18n.ts's window.PiaynI18n (t(key, params), the active locale) with the dictionaries in public/i18n/*.js.
  const I18N = g().PiaynI18n;
  const t = I18N.t;
  const root = document.documentElement;
  // Back (a phone's back gesture or button, the browser's) closes the newest layer first - the drawer, a menu, a dialog,
  // the file viewer, the Changes view, the find bar, the folder picker - instead of leaving the session (Stage 2.5t,
  // lib layerStack). Each layer's open registers it, its close takes it off. Made here, before any close function can
  // run (closeMenu and setDrawer run while app.js loads).
  const backStack = layerStack({
    state: () => history.state, href: () => location.href,
    push: (st: unknown, url: string) => history.pushState(st, "", url), replace: (st: unknown, url: string) => history.replaceState(st, "", url), go: (n: number) => history.go(n),
    defer: (f: () => void) => setTimeout(f, 0), later: (f: () => void, ms: number) => setTimeout(f, ms), clear: (id: number) => clearTimeout(id),
  });
  // popstate comes before hashchange: the layers above the entry landed on are closed before the route is read
  addEventListener("popstate", () => backStack.onPop());
  // Hooks (Stage 3.0i; lib hookRegistry): the hub functions emit, the features register next to their own code with
  // App.on(name, fn, order) at the top level, on one line (app.js, app.d; the React parts: web/core/hub.ts hook,
  // entries.ts, lifecycle.ts). Orders run ascending; today's are pinned by tests/hooks.test.ts, and a new handler takes
  // a free number between the ones it must follow and precede. What each hook is: the notes at app.js's head.
  // The list: one name per line (a new hook takes its own line; JSON: no trailing comma, no comment inside).
  const App: any = hookRegistry([
  "state",
  "sessionOpen",
  "relocalize",
  "launcher",
  "sessionMenu",
  "headMenu",
  "submit",
  "sessionForget",
  "sessionClose",
  "toolCard",
  "userCard",
  "settingsTab",
  "sessionRow",
  "deleteConfirm",
  "sessionFilter",
  "sessionCreated",
  "mentionItems",
  "extCard",
  "fileViewer",
  "composeText",
  "notAPage",
  "quoteOffer",
  "quoteStrips"
]);
  // The page's streams (Stage 8.5c, D423; web/lib/sse-hub.ts): the open session's (hub.openSession), the list's own
  // feed (hub.syncList: open while the app shows and no session stream is), the aux streams; each watched (Stage 6.0f:
  // a stream gone quiet made again), the session's resting while the tab is hidden a minute (Stage 5.7f2). Server-sent
  // events' handlers (Stage 3.0r) are registered next to the feature's code with App.onSse("<event>", fn, { stream,
  // order }) at the top level, on one line; a stream takes its handlers when it opens. stream: "session", "list" or
  // "both"; order: ascending. window.events and window.listEvents read the hub's two streams.
  const $app = () => document.getElementById("app") as HTMLElement;
  const hub = sseHub({
    open: (url: string) => new EventSource(url),
    now: () => Date.now(), later: (f: () => void, ms: number) => setTimeout(f, ms), clear: (id: number) => clearTimeout(id), hidden: () => document.hidden,
    appHidden: () => $app().hidden, current: () => env.current(),
    resume: (id: string) => env.resume(id), // (Stage 4.5c: what this tab kept, so the stream starts with only what is new; web/core/device-cache.ts)
    state: (s: unknown) => env.render(s), down: () => env.setStatus("status.reconnecting", false),
    authCheck: async () => { const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null); if (r && r.status === 401) env.showLogin(); else if (r && r.ok) env.me?.(await r.json().catch(() => null)); },
    probe: (id: string) => env.probe(id),
    reconnected: () => void newWeb(env.me), // (Stage 11.9i, D593: new web code on the server reloads the tab)
  });
  Object.defineProperty(window, "events", { get: () => hub.session, configurable: true });
  Object.defineProperty(window, "listEvents", { get: () => hub.list, configurable: true });
  App.onSse = (event: string, fn: Function, opts: unknown) => hub.on(event, fn, opts);
  // Overlays (Stage 3.0s; lib overlayRegistry): a dialog, sheet, menu or the drawer registers once, next to its own
  // code, with App.overlay("<name>", { close, closeOn: { <occasion>: order, ... } }) at the top level, on one line; the
  // places that close several at once call App.closeOverlays("<occasion>"), which runs the closes of that occasion's
  // overlays by ascending order. Occasions today: "login" (showLogin: before the login form), "hashchange" (another
  // route), "settings" (showSettings), "open:<what>" (an opener: "open:menu", "open:overlay", "open:ctx-dialog",
  // "open:launcher", "open:picker", "open:settings"). Back and Esc stay with backStack (the newest layer only).
  Object.assign(App, overlayRegistry());
  // (Stage 8.7j) each occasion is noted in the ui store first (ui.occasion: a React layer's useOccasion, web/core/layers.ts)
  { const closeAll = App.closeOverlays, ui = pageStores().ui; App.closeOverlays = (o: string) => { ui.setState({ occasion: { name: o, n: ui.getState().occasion.n + 1 } }); return closeAll(o); }; }
  // Slash command runners (Stage 3.2b; the page's registry: web/core/commands.ts since Stage 8.7c, the React parts import
  // command()): App.command("<name>", (arg, sid) => ...), App.commandRun(name), App.commandNames(). A name registered
  // twice throws; tests/ui-commands.test.ts pairs the runners with COMMANDS.
  Object.assign(App, pageCommands());
  // Auxiliary session streams (Stage 3.3d, D96; lib aux-streams auxStreamRegistry, the hub's since Stage 8.5c): a panel
  // (PiP, a subagent's preview) streams another session next to the open one's stream and the list's feed. A feature
  // declares its kind once with App.auxStream("<kind>", { state, open, down, closed, on }) and opens / closes with
  // App.openAux(kind, id) -> handle / handle.close(). Its states go only to its own `state`. At most 2 per tab (a third
  // throws "aux_full"); parked while the tab is hidden for a minute, reopened when it shows. docs/aux-streams.md.
  App.auxStream = (kind: string, spec: unknown) => hub.aux.auxStream(kind, spec);
  App.openAux = (kind: string, id: string) => hub.aux.openAux(kind, id);
  App.closeAux = (why: string, which?: unknown) => hub.aux.closeAux(why, which);
  App.auxList = () => hub.aux.auxList();
  // (the session's rest, the watches, the aux streams; a phone's home-screen app back after a long rest: new web code, D593)
  document.addEventListener("visibilitychange", () => { hub.visibility(); void newWeb(env.me); });
  addEventListener("online", () => hub.online());
  const api = pageApi(() => env.showLogin());
  /** A Lucide icon from the sprite file (web/icons.svg, Stage 8.8h: lib icon()). */
  const icon = (name: string, cls?: string) => libIcon(document, name, cls);
  /**
   * (Stage 5.5o, review F1) A sheet opens: what closes for one closes (occasion "open:overlay"), and the drawer; returns
   * where the focus was (its opener), or null. The sheets are React's (web/core/sheet.tsx).
   */
  function sheetOpener(): Element | null {
    App.closeOverlays("open:overlay");
    const a = document.activeElement;
    if (document.body.classList.contains("drawer-open")) env.setDrawer(false);
    return a && a !== document.body ? a : null;
  }
  return { $, I18N, t, root, backStack, App, hub, api, loggedOut, el, icon, uuid, sheetOpener, focusBack };
}
