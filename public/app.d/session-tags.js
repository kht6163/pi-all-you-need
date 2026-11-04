"use strict";
// ---- session tags (Stage 3.8h, D151; after pi-pocket 0.20.0's session-tags extension, MIT) ---------------------------
// Shared labels on sessions (src/session-tags.ts; the rule and the helpers: public/lib.d/session-tags.js), all of it only
// while the "session-tags" switch is on (off by default; the list rows carry `tags` only then):
// - chips under a row's title (hook sessionRow 13); a tap on one adds its tag to the filter (again: takes it out);
// - Edit tags in the session ⋯ menu (sessionMenu 13) and "Edit this session's tags" in the launcher (launcher 63): the
//   shared #ctx-dialog (no overlay of its own) with the tags as a list (each with Remove) and a field to add some
//   (spaces or commas between them); Save sends the whole list (POST /api/sessions/:id/tags), all or nothing;
// - the filter: #tag-filter-btn beside the search shows or hides #tag-filter, every known tag as a toggle (and Clear);
//   the list (every view, also while searching) keeps only the sessions with every chosen tag (hook sessionFilter 13).
//   The tab keeps its filter until it closes (sessionStorage, lib readTagFilter). A new session this tab makes while the
//   filter is on gets the chosen tags (hook sessionCreated 13), so it stays in the list;
// - the list's search and the launcher match tags (lib.d registerSessionWords);
// - live: `event: tags` {id, tags} patches the rows (SSE 143); the switch from `event: extensions` (123) and, when a
//   stream opens, GET /api/extensions (133) — a change reloads the list (rows gain or lose their tags).
// No multi-select (piayn has none): one session at a time, from its row's ⋯ menu or the launcher.
const { tagList, rowTags, hasTags, knownTags, toggleTag, readTagFilter, writeTagFilter, TAG_MAX, TAG_MAX_CHARS } = window.PiaynLib;
const tagStore = () => { try { return sessionStorage; } catch { return null; } };
let tagsOn = null; // the "session-tags" switch as last seen (null: not known yet: nothing shows)
let tagFilter = readTagFilter(tagStore()); // the chosen tags (this tab's)
let tagStripOpen = tagFilter.length > 0; // #tag-filter shows (the button opens and closes it)
let tagSwitchSeq = 0; // (an event or a newer GET leaves out a GET's late answer)
const tagFiltering = () => tagsOn === true && tagFilter.length > 0;
/** The row of session `id` in the lists this tab has, or undefined (a subagent, a session older than the lists). */
const tagRowOf = (id) => knownSessions().find((s) => s.id === String(id));

/** The list's filter (hook sessionFilter): while on, the sessions with every chosen tag; the strip follows the lists. */
function tagKeep() {
  syncTagFilter(); // (renderSessions: the lists may have changed, and with them the tags to choose from)
  return tagFiltering() ? (s) => hasTags(s, tagFilter) : undefined;
}
App.on("sessionFilter", tagKeep, 13);
function setTagFilter(next) {
  tagFilter = next;
  if (next.length) tagStripOpen = true;
  writeTagFilter(tagStore(), next);
  renderSessions(); // (tagKeep syncs the button and the strip)
}

/** A row's chips (hook sessionRow): one per tag, under the title (css.d: the line wraps them to a line of their own). */
function tagChips(s, line) {
  if (tagsOn !== true) return;
  const tags = rowTags(s);
  if (!tags.length) return;
  const box = el("span", "s-tags");
  for (const tg of tags) {
    const on = tagFilter.includes(tg);
    const c = el("span", on ? "s-tag on" : "s-tag", tg);
    c.title = t(on ? "tags.chipOff" : "tags.chipOn", { tag: tg });
    // (inside the row's link: the tap filters instead of opening the session; keyboard users have the filter button)
    c.onclick = (e) => { e.preventDefault(); e.stopPropagation(); setTagFilter(toggleTag(tagFilter, tg)); };
    box.append(c);
  }
  line.append(box);
}
App.on("sessionRow", tagChips, 13);

/** The filter button and, while open, the strip of tags to choose from (every tag the lists hold, and the chosen ones). */
function syncTagFilter() {
  const btn = $("tag-filter-btn"), strip = $("tag-filter"), count = $("tag-filter-count");
  if (!btn || !strip) return;
  const on = tagsOn === true, n = on ? tagFilter.length : 0, show = on && tagStripOpen;
  btn.hidden = !on;
  count.hidden = !n;
  if (count.textContent !== (n ? String(n) : "")) count.textContent = n ? String(n) : "";
  btn.dataset.state = n ? "on" : "off";
  const label = n ? t("tags.filterOn", { count: n }) : t("tags.filter");
  btn.title = label;
  btn.setAttribute("aria-label", label);
  btn.setAttribute("aria-expanded", String(show));
  strip.hidden = !show;
  if (!show) { if (strip.firstChild) strip.replaceChildren(); return; }
  strip.setAttribute("aria-label", t("tags.filterGroup"));
  const all = [...new Set([...knownTags([sessionList, archivedList, ...Object.values(projLists).map((e) => e.rows)]), ...tagFilter])].sort();
  const sig = `${I18N.locale()}|${all.join("\n")}|${tagFilter.join("\n")}`;
  if (strip.__sig === sig) return; // (unchanged: a focused toggle stays as it is)
  strip.__sig = sig;
  const had = strip.contains(document.activeElement) ? document.activeElement.dataset.tag : undefined;
  const kids = [];
  if (!all.length) kids.push(el("span", "tag-filter-none", t("tags.none")));
  for (const tg of all) {
    const b = el("button", "tag-pick", tg);
    b.type = "button";
    b.dataset.tag = tg;
    b.setAttribute("aria-pressed", String(tagFilter.includes(tg)));
    b.onclick = () => setTagFilter(toggleTag(tagFilter, tg));
    kids.push(b);
  }
  if (tagFilter.length) {
    const x = el("button", "tag-clear", t("tags.clear"));
    x.type = "button";
    x.dataset.tag = "";
    x.onclick = () => { setTagFilter([]); btn.focus(); };
    kids.push(x);
  }
  strip.replaceChildren(...kids);
  if (had !== undefined) (strip.querySelector(`[data-tag="${CSS.escape(had)}"]`) || btn).focus();
}
$("tag-filter-btn").onclick = () => { tagStripOpen = !tagStripOpen; syncTagFilter(); };
App.on("relocalize", syncTagFilter, 293);

/** The rows of session `id` (every list) take `tags`; the list redraws when one did. */
function takeTags(id, tags) {
  let hit = false;
  for (const s of knownSessions()) if (s.id === id) { hit = true; if (tags.length) s.tags = [...tags]; else delete s.tags; }
  if (hit) renderSessions();
}
/** Sets session `id`'s tags to `tags` (the whole list); its rows follow. Throws the request's error. */
async function postTags(id, tags) {
  const r = await api(`/api/sessions/${id}/tags`, { method: "POST", body: JSON.stringify({ tags }) });
  takeTags(String(id), Array.isArray(r.tags) ? r.tags.filter((x) => typeof x === "string") : []);
  return r;
}

/** One tag of the editor's list: the tag and Remove (it goes when the dialog saves). */
function tagEditRow(o, tg) {
  const li = el("li", "tags-row");
  li.append(el("span", "s-tag", tg));
  const x = el("button", "btn btn-outline btn-sm tags-remove", t("tags.remove"));
  x.type = "button";
  x.setAttribute("aria-label", t("tags.removeOne", { tag: tg }));
  x.onclick = () => { o.tags = o.tags.filter((y) => y !== tg); renderCtxDialog(); $("cx-text").focus(); };
  li.append(x);
  return li;
}
/** The tag editor of session `id` (its row's tags): Remove in the list, new ones typed in the field, then Save. */
function editTags(id) {
  const sid = String(id), name = sessionName(sid);
  const o = {
    tags: rowTags(tagRowOf(sid)),
    title: () => t("tags.title", { title: name }),
    lead: () => [["", t("tags.lead", { max: TAG_MAX, chars: TAG_MAX_CHARS })]],
    list: () => (o.tags.length ? o.tags.map((tg) => tagEditRow(o, tg)) : [el("li", "tags-empty", t("tags.empty"))]),
    listSig: () => o.tags,
    label: () => t("tags.label"),
    placeholder: () => t("tags.placeholder"),
    ok: () => t("tags.save"),
    max: 400, text: "",
    submit: async (text) => {
      const r = tagList(o.tags, text);
      if (r.error === "bad") return () => t("tags.bad", { name: r.name, chars: TAG_MAX_CHARS });
      if (r.error === "many") return () => t("tags.many", { max: TAG_MAX });
      try { await postTags(sid, r.tags); } catch (err) { return cxFailed(err); }
    },
  };
  openCtxDialog(o);
}
App.on("sessionMenu", (menu, s) => menu.item({ act: "tags", icon: "tag", label: "tags.menu", hidden: tagsOn !== true || !tagRowOf(s.id), run: (s) => editTags(s.id) }), 13); // a session with a row in this tab's lists
App.on("launcher", (L) => { if (tagsOn === true && current && tagRowOf(current)) L.act(t("tags.launcher"), "tag", () => { leaveSettings(); editTags(current); }, { keywords: "tags label filter" }); }, 63);

/** A session this tab just made, while the filter is on: it gets the chosen tags (so it stays in the filtered list). */
function tagNewSession(id) {
  if (!tagFiltering()) return;
  postTags(id, [...tagFilter]).then(() => refreshSessions().catch(() => {}), (err) => {
    if (err.message === "unauthorized" && !err.code) return;
    notice(() => t("tags.newFailed", { error: requestErrorText(err.code, err.message, err.params) }));
  });
}
App.on("sessionCreated", tagNewSession, 13);

/** `event: tags` {id, tags}: a session's tags changed (this tab or another): its rows follow. */
function onTagsEvent(ev) {
  let d;
  try { d = JSON.parse(ev.data); } catch { return; }
  if (!(tagsOn === true && d && typeof d.id === "string" && Array.isArray(d.tags))) return;
  const id = d.id, tags = d.tags.filter((x) => typeof x === "string");
  // (Stage 4.8g, D243) a list asked before this event and taken after it gets the tags again (app.js replayRows)
  heardRows((rows) => { for (const s of rows) if (s.id === id) { if (tags.length) s.tags = [...tags]; else delete s.tags; } });
  takeTags(id, tags);
}
App.onSse("tags", onTagsEvent, { stream: "both", order: 143 }); // a session's tags changed (Stage 3.8h)

/**
 * The "session-tags" switch from a list of switches ({extensions: [{id, on}]}: the event's or GET /api/extensions'). The
 * first value known draws the list with it (the rows already carry tags while it is on); a change brings the list again.
 */
function takeTagSwitch(body) {
  const x = body && Array.isArray(body.extensions) ? body.extensions.find((e) => e && e.id === "session-tags") : null;
  if (!x || typeof x.on !== "boolean" || x.on === tagsOn) return;
  const was = tagsOn;
  tagsOn = x.on;
  if (!x.on) tagStripOpen = tagFilter.length > 0; // (back as it was at the load when it comes on again)
  renderSessions();
  if (was !== null && !$("app").hidden) refreshSessions().catch(() => {});
}
/** The list Settings > Extensions took (extensions.js takeExtensions): the switch follows it; a GET of ours in flight is left out. */
function tagsFromExtList(body) {
  tagSwitchSeq++;
  takeTagSwitch(body);
}
function onTagSwitch(ev) {
  let body;
  try { body = JSON.parse(ev.data); } catch { return; }
  tagSwitchSeq++;
  takeTagSwitch(body);
}
App.onSse("extensions", onTagSwitch, { stream: "both", order: 123 }); // the "session-tags" switch (Stage 3.8h)
/** A stream opened or reconnected: the switch as it is now (not while Settings > Extensions shows: it hands its list over). */
async function loadTagSwitch() {
  if (page === "settings" && settingsTab === "extensions") return;
  const seq = ++tagSwitchSeq;
  let r;
  try { r = await api("/api/extensions"); } catch { return; }
  if (seq === tagSwitchSeq) takeTagSwitch(r);
}
App.onSse("open", loadTagSwitch, { stream: "both", order: 133 }); // the "session-tags" switch as it is now (Stage 3.8h)
