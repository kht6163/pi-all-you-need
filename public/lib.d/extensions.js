"use strict";
// Settings > Extensions (Stage 3.1a; pi-pocket's Extensions sheet): the on/off switches of optional features, from
// GET /api/extensions (src/features/extensions.ts). The tab (before general), its error codes, and the helpers
// public/app.d/extensions.js renders with. A switch's texts are `ext.<id>.title` / `ext.<id>.desc` in the dictionaries.
(function (root) {
  const api = root.PiaynLib;
  const I18N = () => root.PiaynI18n;
  const t = (key, params) => (I18N() ? I18N().t(key, params) : key);
  const has = (key) => !!(I18N() && I18N().has(key));
  api.registerSettingsTab("extensions");
  api.registerErrors({ unknown_extension: "err.unknown_extension", bad_extension: "err.bad_extension" });

  /**
   * The switches GET /api/extensions listed, as the tab shows them: {id, on, default, set, title, desc}, in the server's
   * order. A malformed row is left out. A switch with no text in the dictionaries shows its id and no description.
   */
  function extensionRows(body) {
    const list = body && Array.isArray(body.extensions) ? body.extensions : [];
    return list.filter((e) => e && typeof e.id === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(e.id) && typeof e.on === "boolean" && typeof e.default === "boolean")
      .map((e) => ({
        id: e.id, on: e.on, default: e.default, set: e.set === true,
        title: has(`ext.${e.id}.title`) ? t(`ext.${e.id}.title`) : e.id,
        desc: has(`ext.${e.id}.desc`) ? t(`ext.${e.id}.desc`) : "",
      }));
  }
  /** POST /api/extensions' body for turning `row` on or off: back at its default it follows the default again (null). */
  const extensionChoice = (row, on) => ({ id: row.id, on: on === row.default ? null : on });
  /** The line under a switch: its default, and whether the owner changed it. */
  const extensionNote = (row) => t(row.on === row.default ? "ext.note.default" : "ext.note.changed", { state: t(row.default ? "ext.stateOn" : "ext.stateOff") });
  Object.assign(api, { extensionRows, extensionChoice, extensionNote });
})(typeof window !== "undefined" ? window : globalThis);
