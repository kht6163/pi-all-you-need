// The project chip's click (Stage 8.7j; was app.js showProject): project `pid`'s group in the sidebar's Projects view,
// unfolded, the search cleared, with the focus on its fold button. Also the launcher's project entries (imported since
// Stage 9.0b; a test puts its own with setShowProjectStandIn).
import { page } from "../../core/page-ref.ts";
import { pageList } from "../../core/list.ts";
import { stores } from "../../core/store.ts";
import { openSidebar } from "../frame/drawer.ts";

export let showProject = (pid: string): void => {
  pageList().setClosed(pid, false);
  const search = document.getElementById("search") as HTMLInputElement | null;
  if (search) search.value = "";
  if (stores().list.getState().view !== "projects") {
    pageList().setView("projects");
    try { localStorage.setItem("piayn.sideView", "projects"); } catch {}
  }
  page.renderSessions(); // (drawn at once: the head is looked up below)
  openSidebar();
  const h = document.getElementById("sessions")?.querySelector<HTMLElement>(`.proj-head[data-project="${CSS.escape(pid)}"]`);
  if (h) { h.scrollIntoView({ block: "start" }); h.querySelector<HTMLElement>(".proj-fold")?.focus({ preventScroll: true }); }
};
let real: typeof showProject | undefined;
/** A test's stand-in for showProject (null: back to the real one; the binding reassigned, the setter not in the bundle). */
export function setShowProjectStandIn(f: typeof showProject | null): void { real ??= showProject; showProject = f ?? real; }
