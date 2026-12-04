// The settings dialog's state and moves (Stage 8.7g, D426; was app.js's settings section since Stage 2.4): one dialog
// over the app (#settings/<tab>) with a tab per page part. Opening pushes a history entry (the phone's Back button closes
// it); switching tabs replaces it (Back never steps through tabs). page and settingsTab are the ui store's (app.js reads
// them as store-backed globals). Plain code, no component: app.js's names (openSettings, showSettings, …) call it
// through the bridge, and the dialog (Frame.tsx) draws what the store says. A move is drawn before it returns
// (flushSync): its callers focus a tab or read a pane at once.
//   What the vanilla tabs still do there (providers and models until 8.7h) comes through legacy: settingsLoad(tab) when
//   the tab is selected or the page catches up, settingsHidden() when the dialog closes, settingsBusy() (no catching up
//   under a running save or sign-in) and settingsEscape() (Esc closes a running sign-in first).
import { flushSync } from "react-dom";
import { legacy, pageLib } from "../../core/globals.ts";
import { stores } from "../../core/store.ts";

type Fn = (...a: any[]) => any;
const L = () => legacy() as Record<string, any>;
const call = (name: string, ...a: unknown[]): any => { const f = L()[name]; return typeof f === "function" ? (f as Fn)(...a) : undefined; };
const ui = () => stores().ui;
const $ = (id: string): HTMLElement | null => (typeof document === "undefined" ? null : document.getElementById(id));
/** (the phone layout: app.css's 899px) */
export const phone = (): boolean => typeof matchMedia === "function" && matchMedia("(max-width: 899px)").matches;

/** The tabs in their order (lib SETTINGS_TABS: the built-in ones and those features registered). */
export const tabs = (): string[] => (pageLib().SETTINGS_TABS as string[] | undefined) ?? ["providers", "models", "projects", "general"];
/** The tabs whose pane is still the vanilla page's (index.html's #st-vanilla; moved to React in 8.7h). */
export const VANILLA_TABS = ["providers", "models"];

/** Store writes drawn at once (the dialog's tabs, a pane shown) — not from inside a React render. */
function draw(patch: (u: ReturnType<ReturnType<typeof ui>["getState"]>) => object): void {
  try { flushSync(() => ui().setState(patch as never)); } catch { ui().setState(patch as never); }
}

let opener: Element | null = null;

/** Show settings on a tab (or switch tabs while it is open); independent of data-view, so SSE renders cannot close it. */
export function showSettings(tab: string): void {
  tab = tabs().includes(tab) ? tab : "providers";
  const opening = ui().getState().page !== "settings";
  if (opening) {
    const a = typeof document !== "undefined" ? document.activeElement : null;
    opener = a && a !== document.body ? a : null; // focus returns here on close
    draw(() => ({ page: "settings" }));
    call("closeOverlays", "settings");
    call("hideEscHint");
    const host = $("settings");
    if (host) host.hidden = false;
    $("settings-btn")?.setAttribute("aria-expanded", "true");
    call("setDrawer", false); // also makes the sidebar and the chat inert
  }
  selectTab(tab, opening);
}

/** Selects a tab: its panel shows, its data loads, the URL names it (replaced: no history entry per tab). */
export function selectTab(tab: string, focus: boolean): void {
  // (the tab focused first: a pane drawn now may put the focus inside it, e.g. openExtension's card)
  if (focus) $(`st-tab-${tab}`)?.focus();
  draw((u: any) => ({ page: "settings", settingsTab: tab, tabShown: u.tabShown + 1 }));
  if (VANILLA_TABS.includes(tab)) call("settingsLoad", tab);
  call("emit", "settingsTab", tab); // (Stage 3.4b) what features add to a built-in tab
  syncHash(); // #settings/<tab> (written once the back stack's own go(-n) has landed, if one is under way)
}

/** Closes the dialog without touching the history (Back, an edited URL, or a session opened while it is open). */
export function hideSettings(): void {
  if (ui().getState().page !== "settings") return;
  draw(() => ({ page: "chat" }));
  const host = $("settings");
  if (host) host.hidden = true;
  $("settings-btn")?.setAttribute("aria-expanded", "false");
  call("syncInert");
  call("settingsHidden"); // (the vanilla providers tab: a running sign-in cancelled, the first setup's button; the row marks)
  // focus back where settings was opened from (the gear, the footer model, a link); on phones the gear sits in the
  // closed drawer (inert), so the menu button that opens the drawer gets it
  const o = opener;
  opener = null;
  if (call("focusBack", o)) return;
  if (phone()) $("menu")?.focus();
  else $("text")?.focus();
}

/** The URL hash for what is shown: #settings/<tab> while settings is open, else #<open session>. */
export function syncHash(): void {
  const run = () => {
    const u = ui().getState(), sid = stores().session.getState().sid;
    const want = u.page === "settings" ? `#settings/${u.settingsTab}` : sid ? `#${sid}` : "";
    if (location.hash !== want) history.replaceState(history.state, "", want || location.pathname + location.search);
  };
  const stack = L().backStack as { whenIdle?: (f: () => void) => void } | undefined;
  if (stack?.whenIdle) stack.whenIdle(run); else run();
}

/** Opens settings on `tab` with a history entry of its own (the phone's Back button closes it). */
export function openSettings(tab: string): void {
  if (ui().getState().page === "settings") { selectTab(tabs().includes(tab) ? tab : "providers", true); return; }
  const stack = L().backStack as { idle(): boolean; whenIdle(f: () => void): void; size(): number } | undefined;
  // our own go(-n) under way (a layer closed just before): pushed now, the landing would leave the settings entry
  if (stack && !stack.idle()) { stack.whenIdle(() => openSettings(tab)); return; }
  // the layers under settings close first (showSettings closes them too): a layer entry just left (the drawer's, the
  // model menu's) becomes the settings entry instead of staying under it as a Back that shows nothing
  call("closeOverlays", "open:settings");
  const st = history.state, n = stack ? stack.size() : 0, reuse = !!(st && st.piaynLayers > n) && (!stack || stack.idle());
  const entry = { piaynSettings: 1, piaynLayers: n };
  if (reuse) history.replaceState(entry, "", `#settings/${tab}`); else history.pushState(entry, "", `#settings/${tab}`);
  showSettings(tab);
}

/** The close button, the backdrop, Esc: back through the settings entry when it is ours, else closed in place. */
export function closeSettings(): void {
  if (ui().getState().page !== "settings") return;
  if (history.state && history.state.piaynSettings) { history.back(); return; } // hashchange closes it
  hideSettings();
  syncHash();
}

/** Opening a session (list click, new session, search Enter) leaves settings without growing the history. */
export function leaveSettings(): void {
  if (ui().getState().page === "settings") { hideSettings(); syncHash(); }
}

/** Back to this browser tab: catch up with changes made in another tab or device (provider set up, default model changed). */
export function catchUp(): void {
  if (call("settingsBusy")) return; // (never under a running save or sign-in: its card holds typed input)
  const u = ui().getState();
  if (u.page === "settings" && VANILLA_TABS.includes(u.settingsTab)) call("settingsLoad", u.settingsTab);
  else call("refreshMe");
  if (u.page !== "settings") return;
  draw((x: any) => ({ tabShown: x.tabShown + 1 })); // (a React tab loads again: usePaneShown)
  call("emit", "settingsTab", u.settingsTab); // (Stage 3.4b) as selectTab
}

/**
 * Esc while settings shows (not during an IME composition): a filled search box keeps it (it clears itself first);
 * a running sign-in closes first (the vanilla providers tab); otherwise settings closes.
 */
export function onEscape(e: KeyboardEvent): void {
  if (e.key !== "Escape" || ui().getState().page !== "settings" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  const a = document.activeElement as HTMLInputElement | null;
  if (a && a.tagName === "INPUT" && a.type === "search" && a.value) return;
  e.preventDefault();
  if (call("settingsEscape")) return;
  closeSettings();
}
