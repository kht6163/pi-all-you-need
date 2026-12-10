// The sidebar's session list (Stage 8.5d; design 8.5 §4.2 S1): the list in #sessions (List.tsx: rows, project headers,
// groups, the search filter, a row's rename box), its view tabs in #side-view, the session tree (tree.ts, was
// app.d/session-tree.js), a row's right-click / long press and its menu entries (ctx.ts, was app.d/session-ctx.js) and
// the Priority view (priority.tsx, was app.d/priority.js). The data is the list store (web/core/list.ts); the vanilla
// app draws it at once with drawList (app.js renderSessions). Registered at the deleted lines' numbers: sessionRow slot
// 16 (the tree's folded count; 17 the priority mark until Stage 10.0a), sessionMenu 19 / 49 / 59, sessionOpen 66 / 167 / 197, SSE
// sessions 157; relocalize 20 / 277 gone (useT). (Stage 11.3d, D570) A lead's team popover / sheet (team.tsx): layers 175,
// overlay "team-pop" (login 45, hashchange 45, open:overlay 45, open:menu 15, open:launcher 55, open:settings 65, settings 55).
import { flushSync } from "react-dom";
import { part } from "../../core/places.tsx";
import { fill } from "../../core/ports.ts";
import { sse } from "../../core/sse.ts";
import { expose } from "../../core/test-window.ts";
import { entry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { onOpen, onState } from "../../core/lifecycle.ts";
import { pageList } from "../../core/list.ts";
import { contribute } from "../../core/slots.ts";
import { stores } from "../../core/store.ts";
import { ctxLinkEntry, ctxPathEntry, ctxUnreadEntry } from "./ctx.ts";
import { drawList, rowDraws, SessionList, setSideView, SideView, TreeCount } from "./List.tsx";
import { onStorage, seeOpen, syncOwnRow, syncRowStates, syncTab, tabSoon } from "./marks.ts";
import { prioOnActivity, prioOpened } from "./priority.tsx";
import { revealOpened, setMembersShown } from "./tree.ts";
import { closeTeam, TeamLayer } from "./team.tsx";
import { overlay } from "../../core/layers.ts";


// (Stage 8.9f, D438) the page's calls are ports: the list drawn at once, a row's rename box (the session menu's Rename
// on a row: app.js renameInRow); (Stage 8.5f) the seen marks, the tab's title and favicon (marks.ts)
fill({ drawList, renameRow: (id: string) => flushSync(() => stores().list.setState({ renaming: id })), seeOpen, syncRowStates, syncTab });
expose("sidebar", { rowDraws, setMembersShown, setSideView }); // (the e2e's phone-keyboard step; Stage 11.3d: the teams steps' member rows)

contribute("sessionRow", { order: 16, Component: TreeCount });
part("layers", TeamLayer, { order: 175 });

if (page.has("on")) {
  entry("sessionMenu", 19, ctxUnreadEntry);
  entry("sessionMenu", 49, ctxLinkEntry);
  entry("sessionMenu", 59, ctxPathEntry);
  // a member opened: its lead unfolds at the next drawing that lists it (the open session's change draws the list)
  onOpen(66, (id: string) => revealOpened(id, pageList().knownSessions()));
  onOpen(167, prioOpened);
  // opening a session reads it: its hand mark goes (the session opened from another tab: that tab's mark stays until it opens it)
  onOpen(197, (id: string) => { if (pageList().markUnread(id, false)) syncRowStates(); });
  sse("sessions", prioOnActivity, 157); // (Stage 4.1e) after onActivity (10) patched the rows
  overlay("team-pop", () => closeTeam(), { login: 45, hashchange: 45, "open:overlay": 45, "open:menu": 15, "open:launcher": 55, "open:settings": 65, settings: 55 });
  onOpen(70, syncRowStates); // opening a session sees its last answer
  onState(90, syncOwnRow); // the sidebar row, tab title and favicon (Stage 2.5c)
  stores().list.subscribe(tabSoon); // (the rows or the marks changed)
  document.addEventListener("visibilitychange", () => { if (!document.hidden) syncRowStates(); });
  addEventListener("storage", onStorage);

  // (Stage 8.9f, D438) the frame's #sessions and #side-view
  part("sessions", SessionList, { props: () => ({}) });
  part("side-view", SideView, { props: () => ({}) });

  // The session search filters the list as typed. In the search box: Enter opens the first match, Esc clears it and
  // returns to the composer. (Stage 7.3b, D382) Its focus gives the drawer's list room on a low screen (.side-search,
  // web/styles/shell.css): it stays after the focus went elsewhere in the drawer while the screen is low (app.js setDrawer drops it).
  const search = document.getElementById("search") as HTMLInputElement | null, side = document.getElementById("sidebar");
  if (search && side) {
    const low = matchMedia("(max-height: 480px)"), mobile = matchMedia("(max-width: 899px)");
    search.addEventListener("focus", () => side.classList.add("side-search"));
    search.addEventListener("blur", () => { if (!low.matches) side.classList.remove("side-search"); });
    low.addEventListener("change", () => { if (!low.matches && document.activeElement !== search) side.classList.remove("side-search"); });
    search.addEventListener("input", () => page.renderSessions());
    search.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); (document.querySelector("#sessions .session") as HTMLElement | null)?.click(); }
      else if (e.key === "Escape") {
        e.preventDefault(); e.stopPropagation();
        search.value = "";
        page.renderSessions();
        if (mobile.matches) { page.setDrawer(false); document.getElementById("menu")?.focus(); }
        else document.getElementById("text")?.focus();
      }
    });
  }
}
