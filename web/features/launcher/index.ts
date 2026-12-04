// The launcher, the shortcuts list, the home menu and the global shortcuts (Stage 8.5h; were app.d/launcher.js,
// home-menu.js and app.js's keydown handler / openNthSession, Stage 2.5u, 4.7s). The host (./Launcher.tsx) is always in
// the page; the launcher's own entries at launcher.js's orders (sessions 10, new session 20, a new session in each
// project 70, add a project 80, appearance 90, the settings tabs 100, the shortcuts 110, the projects 120); the overlays
// "launcher" (login 40) and "keys" (login 50). Global keys (lib shortcutAction judges e.code: the layout and Option/Alt
// characters do not matter): Ctrl+K / ⌘K the launcher (again: closes it), Alt+1…9 the n-th session row the sidebar shows
// now, Alt+N a new session, "?" while not typing the shortcuts list. Nothing behind the folder picker or a modal (#app
// inert), except Ctrl+K over the shortcuts list.
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { expose } from "../../core/test-window.ts";
import { entry, type LaunchBuilder } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { pageStores } from "../../core/stores.ts";
import { LauncherHost } from "./Launcher.tsx";
import { closeKeys, closeLauncher, isMac, keys, ln, lnView, openKeys, openLauncher } from "./store.ts";
import { SETTINGS_TABS } from "../../lib/core-models.ts";
import { sessionTitle, sessionWords } from "../../lib/core-sessions.ts";
import { isTyping, shortcutAction } from "../../lib/core-ui.ts";
import { collectEntries } from "../../lib/entries.ts";

type Row = { id: string; title?: unknown; [k: string]: unknown };
type Project = { id: string; path?: string; display?: string; available?: boolean };
const list = () => pageStores().list.getState();
const projects = () => list().projects as Project[];

part("layers", LauncherHost, { order: 70 }); // (Stage 8.9g, D438)
expose("openKeys", openKeys); // (bridge period: web/features/general reads it from PiaynBridge.provided until it imports ./store.ts, S1e)
// (window.__piayn: openLauncher, closeLauncher, launcherItems, ln)
expose("launcher", { open: openLauncher, close: (refocus?: boolean) => closeLauncher(!!refocus), items: () => (collectEntries as (e: unknown, n: string) => unknown[])(page.emit, "launcher"), get ln() { return lnView(); } });

/** The sessions of the lists this tab has, each once: the active list (newest first), the projects' own lists (older ones), the archived last. */
function launcherSessions(b: LaunchBuilder): void {
  const ids = new Set<string>(), s0 = list();
  const add = (s: Row | undefined, archived: boolean) => {
    if (!s || ids.has(s.id)) return;
    ids.add(s.id);
    const p = page.projectOfSession(s), label = sessionTitle(s.title);
    // (sessionWords: a feature's words, Stage 3.8h: its tags)
    b.add({ kind: "session", icon: "message", label, detail: [p ? page.projectLabel(p) ?? "" : "", archived ? t("launcher.archived") : "", `#${s.id}`].filter(Boolean).join(" · "), keywords: (p ? p.path ?? "" : "") + sessionWords(s), run: () => { page.leaveSettings(); page.openSession(s.id, label); page.setDrawer(false); } });
  };
  for (const s of s0.sessions as Row[]) add(s, false);
  for (const e of Object.values(s0.projLists)) if (Array.isArray(e.rows)) for (const s of e.rows as Row[]) add(s, false);
  for (const s of s0.archived as Row[]) add(s, true);
}

/** Opens the n-th (1-based) session row the sidebar shows now, as a click on it would (none there: nothing). */
export function openNthSession(n: number): void {
  const a = [...document.querySelectorAll<HTMLElement>("#sessions a.session")][n - 1];
  if (!a) return;
  page.leaveSettings();
  page.openSession(a.dataset.id!, a.dataset.title);
  page.setDrawer(false);
}

/** The page's global keys (see the head). */
export function onGlobalKey(e: KeyboardEvent): void {
  const app = document.getElementById("app");
  if (!app || app.hidden || pageStores().ui.getState().picker || e.defaultPrevented) return;
  const act = shortcutAction(e, { mac: isMac, typing: isTyping(e.target), altGraph: !!(e.getModifierState && e.getModifierState("AltGraph")) });
  if (!act) return;
  if (act === "launcher") {
    e.preventDefault();
    if (ln.getState().open) { closeLauncher(true); return; }
    if (keys.getState().open) closeKeys();
    if (!app.inert) openLauncher();
    return;
  }
  if (app.inert) return;
  e.preventDefault();
  if (act === "new") page.newSession();
  else if (act === "help") openKeys();
  else if (act.session) openNthSession(act.session);
}

if (page.has("on")) {
  addEventListener("keydown", onGlobalKey);
  entry("launcher", 10, launcherSessions);
  entry("launcher", 20, (b: LaunchBuilder) => { const target = page.projectById(page.newTarget()); b.act(t("session.new"), "plus", () => page.newSession(), { detail: target ? page.projectLabel(target) ?? "" : "", keys: "Alt N" }); });
  // (30-60: the open session's find, Changes, export, instructions, next to their features)
  entry("launcher", 70, (b: LaunchBuilder) => { for (const p of projects()) if (p.available !== false) b.act(t("project.newSession", { name: page.projectLabel(p) ?? "" }), "plus", () => page.newSession(p.id), { detail: p.display || p.path || "" }); });
  entry("launcher", 80, (b: LaunchBuilder) => b.act(t("project.add"), "folder-plus", () => { page.leaveSettings(); page.openPicker("new"); }));
  // (after the launcher's own Back entry is gone: openSettings would wait for it, and the card must be shown to scroll to)
  entry("launcher", 90, (b: LaunchBuilder) => b.act(t("settings.appearance"), "monitor", () => page.backStack?.whenIdle?.(() => { page.openSettings("general"); document.getElementById("sg-look-h")?.scrollIntoView({ block: "nearest" }); }), { keywords: "font text size width density theme" }));
  entry("launcher", 100, (b: LaunchBuilder) => { for (const tab of SETTINGS_TABS) b.act(t("launcher.settings", { tab: t(`settings.${tab}`) }), "settings", () => page.openSettings(tab)); });
  entry("launcher", 110, (b: LaunchBuilder) => b.act(t("keys.title"), "keyboard", () => openKeys(), { keys: "?" }));
  entry("launcher", 120, (b: LaunchBuilder) => { for (const p of projects()) b.add({ kind: "project", icon: "folder", label: page.projectLabel(p) ?? "", detail: p.display || p.path || "", run: () => { page.leaveSettings(); page.showProject(p.id); } }); });
  overlay("launcher", () => closeLauncher(false), { login: 40 });
  overlay("keys", () => closeKeys(), { login: 50 });
}
