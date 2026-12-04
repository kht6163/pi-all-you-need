// The project chip's click (Stage 8.7j; was app.js showProject): project `pid`'s group in the sidebar's Projects view,
// unfolded, the search cleared, with the focus on its fold button. Also the launcher's project entries (lent as
// showProject).
import { legacy } from "../../core/globals.ts";
import { pageList } from "../../core/list.ts";
import { stores } from "../../core/store.ts";
import { openSidebar } from "../frame/drawer.ts";

export function showProject(pid: string): void {
  pageList().setClosed(pid, false);
  const search = document.getElementById("search") as HTMLInputElement | null;
  if (search) search.value = "";
  if (stores().list.getState().view !== "projects") {
    pageList().setView("projects");
    try { localStorage.setItem("piayn.sideView", "projects"); } catch {}
  }
  (legacy() as { renderSessions?: () => void }).renderSessions?.(); // (drawn at once: the head is looked up below)
  openSidebar();
  const h = document.getElementById("sessions")?.querySelector<HTMLElement>(`.proj-head[data-project="${CSS.escape(pid)}"]`);
  if (h) { h.scrollIntoView({ block: "start" }); h.querySelector<HTMLElement>(".proj-fold")?.focus({ preventScroll: true }); }
}
