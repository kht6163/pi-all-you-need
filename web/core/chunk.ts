// A lazy chunk's import (Stage 8.8d, D435). After the server restarted with new web code, a tab opened before it still
// names its own bundle's chunks: src/static.ts serves the cache's older bundles too, but one pruned meanwhile (or a
// network failure) makes the import fail. That is not an error of the page: the notice line above the composer says
// "a new version" with a Reload button (the page's language, public/i18n/*.js settings.newVersion*), once.
//   const Body = lazy(() => chunk(import("./Body.tsx")));        // a component's chunk
//   void chunk(import("./actions.ts")).then((m) => m.run());     // code's
// A failed chunk() never settles (its Suspense keeps its fallback; a `.then` does not run). Every other dynamic import
// that fails unhandled is seen too (the page's unhandledrejection: the browsers' "dynamically imported module" /
// "module script" messages). (Stage 9.4f) Every import() under web/ goes through chunk() — directly, or as a lazyPart /
// settingsPane loader (tests/lint-web-chunk.test.ts). (Stage 8.8n) It waits for the rest of the page's dictionary as well (web/core/i18n.ts dictRest).
import { dictRest, t } from "./i18n.ts";
import { page } from "./page-ref.ts";

let told = false;

const newVersion = () => t("settings.newVersion");
/** Says once that this tab is older than the server's code (the notice line, a Reload button); `again`: each time it does not show. */
export function staleTab(again = false): void {
  if (again ? page.noticeMsg === newVersion : told) return;
  told = true;
  page.notice(newVersion, "info", { label: () => t("settings.newVersionReload"), run: () => location.reload() });
}

/**
 * `p` (a dynamic import), once the rest of the page's dictionary is here too (Stage 8.8n, D432: a lazy chunk's texts
 * are not in the dictionary's first part; dictRest settles when it could not be fetched too); failed: staleTab() and a
 * promise that never settles.
 */
export function chunk<T>(p: Promise<T>): Promise<T> {
  const w = Promise.all([p, dictRest()]);
  chunksIn = Promise.allSettled([chunksIn, w]);
  return w.then(([m]) => m, () => { staleTab(); return new Promise<T>(() => {}); });
}

/** (Stage 9.4c, D447) Settles once every chunk asked for so far came or failed (a new one: a new promise). A test waits
 *  for it before it gives what they draw a time limit (tests/helpers/web.ts waitFor). */
export let chunksIn: Promise<unknown> = Promise.resolve();

/** Whether `reason` is a browser's failed dynamic import (Chrome, Firefox, Safari). */
export const importFailed = (reason: unknown): boolean =>
  /dynamically imported module|importing a module script failed|error loading dynamically imported module|a stylesheet did not load/i.test(String((reason as Error)?.message ?? reason ?? ""));

let reloading = false, asking: Promise<void> | null = null;
/** (Stage 11.9i, D593) location.reload(), once: the restart button's poll and newWeb may both see the new server. */
export function reloadPage(): void {
  if (reloading) return;
  reloading = true;
  location.reload();
}

/** (Stage 13.1i) What only this page's memory holds and no field on the screen shows (a closed sheet's words, an upload
 *  on its way): each `() => boolean`, added beside its store. */
export const unsaved = new Set<() => boolean>();
/** (Stage 13.2m) Asked right before `unsaved`: each lets go of what is no longer there to lose (a deleted session's words). */
export const unsavedAsk = new Set<() => Promise<unknown>>();
/** The fields whose words a reload keeps (the composer's, PiP's and an Ask card's drafts are stored) or that hold none (a search). */
const KEPT = '#text, #pip-text, [data-ui-key^="ask-other-"], [type="search"], [role="combobox"]';
/** A field the person edited -> its value before the first edit (React writes a controlled field's defaultValue too: no telling by that). */
const edited = new WeakMap<Element, string>();
/** Whether a reload now would lose what the person typed: a shown field they changed, or one of `unsaved`. */
export function unsavedInput(): boolean {
  for (const f of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input")) {
    const was = edited.get(f);
    if (was !== undefined && f.value !== was && f.value.trim() && !f.matches(KEPT) && !f.closest("[hidden]")) return true;
  }
  return [...unsaved].some((f) => f());
}

/**
 * (Stage 11.9i, D593) A page stream came back after an error, or the tab shows again: when /api/me's `web` (the server's
 * bundle entry; absent without a bundle) is not this tab's module script, the tab reloads (the composer's draft is
 * written on pagehide, web/core/page/composer.ts); hidden, it waits for the check when it shows. A second reload for the
 * same bundle in this tab (the server still serves the old one): the notice instead, no loop. An answer that is not a
 * 200 with JSON naming `web` (no bundle; a server still starting, CB2d's 503) compares nothing and marks nothing: the
 * next reconnect asks again. One question at a time (reconnects close together share it). (Stage 13.1i) With input a
 * reload would lose (unsavedInput): the notice instead, nothing marked — a later check without any reloads, one with
 * some says it again when it was cleared meanwhile (Stage 13.1q: a message sent clears the line). (Stage 13.3g) `onMe`
 * gets the answer first.
 */
export function newWeb(onMe?: (me: unknown) => void): Promise<void> {
  return (asking ??= askWeb(onMe).finally(() => { asking = null; }));
}
async function askWeb(onMe?: (me: unknown) => void): Promise<void> {
  const own = document.querySelector('script[type="module"][src*="/assets/web/main-"]')?.getAttribute("src")?.split("/").pop();
  if (!own || reloading || document.hidden) return;
  const me = await fetch("/api/me", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (me) onMe?.(me);
  const web = me?.web;
  if (typeof web !== "string" || web === own || document.hidden) return;
  if (unsavedInput()) await Promise.all([...unsavedAsk].map((f) => f()));
  if (document.hidden) return;
  if (unsavedInput()) { staleTab(true); return; }
  try {
    if (sessionStorage.getItem("piayn.reloadFor") === web) { staleTab(); return; }
    sessionStorage.setItem("piayn.reloadFor", web);
  } catch { staleTab(); return; }
  reloadPage();
}

/** Test only: say it again; a new page (no reload asked yet). */
export function resetStaleTab(): void { told = false; reloading = false; }

if (typeof addEventListener === "function") {
  addEventListener("beforeinput", (e) => { const f = e.target as HTMLInputElement | null; if (f && typeof f.value === "string" && !edited.has(f)) edited.set(f, f.value); }, true);
  addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => { if (importFailed(e.reason)) { e.preventDefault(); staleTab(); } });
}
