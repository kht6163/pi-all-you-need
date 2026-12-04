// Session tags (Stage 3.8h, D151; after pi-pocket 0.20.0's session-tags extension, MIT; React since Stage 8.5e, was
// app.d/session-tags.js): shared labels on sessions (src/session-tags.ts; the rule and the helpers: web/lib/
// session-tags.ts), all of it only while the "session-tags" switch is on (off by default; the list rows carry `tags` only
// then): a row's chips (the sessionRow slot 13), Edit tags in the session ⋯ menu (sessionMenu 13) and "Edit this
// session's tags" in the launcher (63) - the shared context dialog -, the filter button beside the search and its strip
// (the list keeps only the sessions with every chosen tag: hook sessionFilter 13, in every view and while searching; the
// tab keeps its filter until it closes), a new session this tab makes while the filter is on gets the chosen tags
// (sessionCreated 13), the list's search and the launcher match tags (lib registerSessionWords); live: `event: tags`
// (SSE 143), the switch from `event: extensions` (123) and, when a stream opens, GET /api/extensions (133); Settings >
// Extensions hands its lists over (bridgeCall tagsFromExtList). relocalize 293 gone (useT).
import { hook, mountNow, provide, registerIsland, sse } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { contribute } from "../../core/slots.ts";
import { FilterButton, FilterStrip, TagChips } from "./Parts.tsx";
import { editTags, fromExtList, loadSwitch, onSwitchEvent, onTagsEvent, tagKeep, tagNewSession, tagRowOf, tags } from "./store.ts";


registerIsland("tagFilterButton", FilterButton);
registerIsland("tagFilterStrip", FilterStrip);
contribute("sessionRow", { order: 13, Component: TagChips });
provide("tagsFromExtList", fromExtList);
provide("sessionTags", { store: tags, tagRowOf, editTags });

if (page.has("on")) {
  hook("sessionFilter", 13, tagKeep);
  hook("sessionCreated", 13, tagNewSession);
  // a session with a row in this tab's lists
  entry("sessionMenu", 13, (menu: { item: (o: object) => void }, s: { id: string }) => menu.item({ act: "tags", icon: "tag", label: "tags.menu", hidden: tags.getState().on !== true || !tagRowOf(s.id), run: (x: { id: string }) => editTags(x.id) }));
  entry("launcher", 63, (Lr: { act: (label: string, icon: string, run: () => void, more: object) => void }) => { const cur = stores().session.getState().sid || ""; if (tags.getState().on === true && cur && tagRowOf(cur)) Lr.act(t("tags.launcher"), "tag", () => { page.leaveSettings(); editTags(cur); }, { keywords: "tags label filter" }); });
  sse("tags", onTagsEvent, 143); // a session's tags changed (Stage 3.8h)
  sse("extensions", onSwitchEvent, 123); // the "session-tags" switch (Stage 3.8h)
  sse("open", loadSwitch, 133); // the switch as it is now
  const slot = document.getElementById("tag-filter-slot"), strip = document.getElementById("tag-filter");
  if (slot) mountNow(slot, "tagFilterButton");
  if (strip) mountNow(strip, "tagFilterStrip");
}
