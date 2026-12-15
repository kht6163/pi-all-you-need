// The right panel #aside (Stage 9.8d, D459; design 9.8 §3b): a place in the frame (web/core/Shell.tsx, in #app after
// .main) whose tabs the later waves register — the session's overview (9.9a), Changes (9.9b) — as Settings' panes are:
//   asideTab("overview", () => t("overview.tab"), () => import("./OverviewBody.tsx"), 10);   // a feature's index.ts
// A tab's body is its own chunk, fetched when it first shows. openAside(name) shows the panel on that tab (the focus
// goes to its tab; Esc or the close button hides it and gives the focus back), closeAside() hides it. With no tab
// registered or none open the panel draws nothing and #aside stays hidden.
import { lazy, type ComponentType } from "react";
import { chunk } from "../../core/chunk.ts";

export type Tab = { name: string; label: () => string; Body: ComponentType; order: number; shown?: () => boolean };
export const tabs: Tab[] = [];
let open: string | null = null;
let back: HTMLElement | null = null;
let version = 0;
/** The registry's version (a tab added, opened, closed): useSyncExternalStore's snapshot. */
export const asideVersion = (): number => version;
const subs = new Set<() => void>();
// (Stage 12.4n) and #app's data-aside-tab: the open tab's name ("" with none), set as it opens — a tab's own width is its
// CSS's #app[data-aside-tab="<name>"]{ --panel-w: … } (web/features/changes/changes.css), not its body in the DOM (was
// :root:has(#ch-panel)): React keeps the last tab's body until the next one's lazy body has come
const changed = () => { version++; document.getElementById("app")?.setAttribute("data-aside-tab", open ?? ""); for (const f of subs) f(); };
export const subscribeAside = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/**
 * Registers tab `name` (its label, its body's lazy module: default export) at `order`: ascending in the tab row, an
 * equal order keeps registration order (Stage 9.9b: the overview 10, Changes 20, as mockups d4 and d5); (Stage 9.9a,
 * D464) a tab with none comes after the ordered ones, in the order they were registered. A name registered twice throws.
 * (Stage 12.3d, D626) `shown`: whether the tab is in the row now (none: always) — its feature calls asideRefresh() when
 * that changes; the open tab stays in the row while it is open.
 */
export function asideTab(name: string, label: () => string, load: () => Promise<{ default: ComponentType<any> }>, order?: number, shown?: () => boolean): void {
  if (tabs.some((x) => x.name === name)) throw new Error(`aside tab ${name} registered twice`);
  let got: Promise<{ default: ComponentType<any> }> | null = null;
  const o = order ?? Infinity, at = tabs.findIndex((x) => x.order > o);
  tabs.splice(at < 0 ? tabs.length : at, 0, { name, label, Body: lazy(() => (got ??= chunk(load()))), order: o, ...(shown ? { shown } : {}) });
  changed();
}

/** (Stage 12.3d) The tabs in the row now: those shown, and the open one. */
export const asideTabsShown = (): Tab[] => tabs.filter((x) => x.name === open || !x.shown || x.shown());
/** (Stage 12.3d) A tab's `shown` may have changed: the row is drawn again. */
export const asideRefresh = (): void => changed();

/** Shows the panel on tab `name` (an unknown name, a tab not shown: nothing). */
export function openAside(name: string): void {
  const tab = tabs.find((x) => x.name === name);
  if (!tab || open === name || (tab.shown && !tab.shown())) return;
  if (open === null && document.activeElement instanceof HTMLElement) back = document.activeElement;
  open = name;
  changed();
}

/** Hides the panel; the focus goes back to where it was before it opened. */
export function closeAside(): void {
  if (open === null) return;
  open = null;
  changed();
  const host = document.getElementById("aside");
  if (host) showAside(host, false);
  const b = back;
  back = null;
  if (b?.isConnected) b.focus({ preventScroll: true });
}

/**
 * Shows or hides #aside (`host`) and marks it on #app as data-aside (Stage 11.7h: aside.css reads that, not an
 * html:has(#aside) — Chrome re-checks a :has() anchor's style on every change under it, here the whole page).
 */
export function showAside(host: HTMLElement, on: boolean): void {
  if (host.hidden !== !on) host.hidden = !on;
  document.getElementById("app")?.toggleAttribute("data-aside", on);
}

/** The open tab's name, or null. */
export const asideOpen = (): string | null => open;

