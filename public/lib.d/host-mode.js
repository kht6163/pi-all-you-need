"use strict";
// Host-mode projects (Stage 4.7c, D220; src/host-mode.ts, POST /api/projects/:id/sandbox): what a project row's
// sandbox line says and what its button does, and the route's error texts. The row and the dialog:
// public/app.d/host-mode.js.
(function (root) {
  const api = root.PiaynLib;
  /**
   * A row's sandbox ({set, active, reason?, project?}, GET /api/projects): the line's i18n key, its params and its tone
   * ("host": the tools run on this computer now; "warn": set off but sandboxed now, and why; "ok": in the sandbox).
   * null: no line (none sent: an SSH remote project, or a server without the feature).
   */
  function hostModeLine(sb) {
    if (!sb || typeof sb !== "object") return null;
    const params = { project: typeof sb.project === "string" ? sb.project : "?" };
    if (sb.active === true) return { key: "hm.line.host", params: {}, tone: "host" };
    if (sb.set === true) return { key: sb.reason === "unsafe_project" ? "hm.line.unsafe" : sb.reason === "overlap" ? "hm.line.overlap" : "hm.line.switchOff", params, tone: "warn" };
    return { key: "hm.line.sandbox", params: {}, tone: "ok" };
  }
  /**
   * The row's button: turn the sandbox off (asks first) while it is not set off, else back on (at once); none while the
   * switch is off and the project is not set off (the feature is off: nothing to offer).
   */
  function hostModeAction(sb) {
    if (sb && sb.set === true) return { act: "on", label: "hm.turnOn", icon: "shield-check" };
    if (sb && sb.reason === "switch_off") return null;
    return { act: "off", label: "hm.turnOff", icon: "shield-off" };
  }
  /** The confirmation's lines ([class, text] each) with `t`: the folder, what runs where, the --auth off warning, the way back. */
  function hostModeConfirmRows(p, t) {
    return [["hm-path", String((p && p.path) || "")], ["", t("hm.confirmWhat")], ["", t("hm.confirmAuth")], ["", t("hm.confirmBack")]];
  }
  api.registerErrors({
    host_projects_off: "err.host_projects_off", sandbox_confirm: "err.sandbox_confirm", bad_sandbox: "err.bad_sandbox",
    host_unsafe_project: "err.host_unsafe_project", host_overlap: "err.host_overlap", host_remote_project: "err.host_remote_project",
  });
  Object.assign(api, { hostModeLine, hostModeAction, hostModeConfirmRows });
})(typeof window !== "undefined" ? window : globalThis);
