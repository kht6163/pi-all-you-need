// Settings > Extensions (Stage 3.1a; pi-pocket's Extensions sheet): the on/off switches of optional features, from
// GET /api/extensions (src/features/extensions.ts). The tab (before general) and the helpers
// public/app.d/extensions.js renders with. A switch's texts are `ext.<id>.title` / `ext.<id>.desc` in the dictionaries.
import type { LibRoot } from "./core";
import { registerSettingsTab } from "./core-models";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const I18N = () => root.PiaynI18n;
const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);
const has = (key: any) => !!(I18N() && I18N().has(key));

/**
 * The switches GET /api/extensions listed, as the tab shows them: {id, on, default, set, title, desc}, in the server's
 * order. A malformed row is left out. A switch with no text in the dictionaries shows its id and no description.
 */
export function extensionRows(body: any) {
  return extensionList(body).map((e: any) => ({
    ...e,
    title: has(`ext.${e.id}.title`) ? t(`ext.${e.id}.title`) : e.id,
    desc: has(`ext.${e.id}.desc`) ? t(`ext.${e.id}.desc`) : "",
  }));
}
/**
 * extensionRows without the texts (title: the id, desc: ""): what the first chunk's store keeps (Stage 10.3z) — only the
 * lazy pane draws a switch's texts, so they stay in the dictionaries' rest (a first-screen caller of extensionRows put
 * every ext.<id>.* key into the first part).
 */
export function extensionList(body: any) {
  const list = body && Array.isArray(body.extensions) ? body.extensions : [];
  return list.filter((e: any) => e && typeof e.id === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(e.id) && typeof e.on === "boolean" && typeof e.default === "boolean")
    .map((e: any) => ({ id: e.id, on: e.on, default: e.default, set: e.set === true, title: e.id, desc: "" }));
}
/** POST /api/extensions' body for turning `row` on or off: back at its default it follows the default again (null). */
export const extensionChoice = (row: any, on: any) => ({ id: row.id, on: on === row.default ? null : on });
/** The line under a switch: its default, and whether the owner changed it. */
export const extensionNote = (row: any) => t(row.on === row.default ? "ext.note.default" : "ext.note.changed", { state: t(row.default ? "ext.stateOn" : "ext.stateOff") });
/**
 * The revision of a list the server sent (GET, POST, `event: extensions`; Stage 3.2e): {rev, boot} (`rev` counts within
 * the server process `boot`), or null when there is none. A string is an event's data, parsed here.
 */
export function extensionRev(body: any) {
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { return null; } }
  return body && typeof body.rev === "number" && Number.isFinite(body.rev) && typeof body.boot === "string" && body.boot
    ? { rev: body.rev, boot: body.boot } : null;
}
/**
 * Whether a list with revision `got` ({rev, boot} or null) replaces the one shown at `shown` (null: none yet). Within one
 * `boot` an event must be newer (its own save's event after the save's answer changes nothing) and an answer may equal
 * it. Another `boot` (the server restarted: its revisions start over, maybe below the one shown) always does, as does a
 * list without a revision.
 */
export const extensionNewer = (got: any, shown: any, event: any) => !got || !shown || got.boot !== shown.boot || (event ? got.rev > shown.rev : got.rev >= shown.rev);
/**
 * Switches shown together on one card of the tab (Stage 5.6k, D294): registerExtensionGroup(group, id), one line in the
 * member's own fragment ("github": lib.d/pr-watch.js, push.js, pr-comment.js). Only the screen: each member keeps its own
 * switch, default, texts (`ext.<id>.*`, warnings included) and save; the group's texts are `ext.group.<group>.title` /
 * `.desc`. A switch belongs to one group (the first registration).
 */
const EXT_GROUPS = new Map();
export function registerExtensionGroup(group: any, id: any) {
  const name = /^[a-z][a-z0-9-]{0,39}$/;
  if (typeof group === "string" && name.test(group) && typeof id === "string" && name.test(id) && !EXT_GROUPS.has(id)) EXT_GROUPS.set(id, group);
}
/**
 * The tab's layout of `rows` (extensionRows, the server's order): [{row} | {group, rows}], a group where its first member
 * is, its members in the server's order (also members that are apart, or one alone); no order number of its own.
 */
export function extensionGroups(rows: any) {
  const out = [], groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const group = row && EXT_GROUPS.get(row.id);
    if (!group) { out.push({ row }); continue; }
    if (!groups.has(group)) { groups.set(group, { group, rows: [] }); out.push(groups.get(group)); }
    groups.get(group).rows.push(row);
  }
  return out;
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("extensions");
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  register();
  Object.assign(api, { extensionRows, extensionList, extensionChoice, extensionNote, extensionRev, extensionNewer, registerExtensionGroup, extensionGroups });
}
