"use strict";
// "!cmd" from the composer (Stage 3.1c; adapted from pi-pocket (MIT) web/composer.js): the text's parse and a command
// card's status line. The composer's submit handler, the running bar and the card: public/app.d/shell.js.
(function (root) {
  const api = root.PiaynLib;
  /**
   * The composer's text as a command: "!cmd" runs in the session's folder and the agent sees it (context), "!!cmd"
   * runs there too but the agent does not. null for any other text. `command` is trimmed ("" for "!" alone).
   */
  function parseShell(text) {
    const s = String(text ?? "");
    if (!s.startsWith("!")) return null;
    const context = !s.startsWith("!!");
    return { context, command: s.slice(context ? 1 : 2).trim() };
  }
  /**
   * How a command card says it ended: the i18n key and params of its badge, and its tone (the card's data-status:
   * "done" for exit 0, "error" otherwise; "interrupted" for a stop or a kill).
   */
  function shellBadge(item) {
    const st = item && item.status;
    if (st === "timeout") return { key: "shell.timeout", params: {}, tone: "error" };
    if (st === "stopped") return { key: "shell.stopped", params: {}, tone: "interrupted" };
    if (st === "killed") return { key: "shell.killed", params: {}, tone: "interrupted" };
    if (st === "failed") return { key: "shell.failed", params: {}, tone: "error" };
    const code = item && typeof item.code === "number" ? item.code : null;
    return { key: "shell.exit", params: { code: code === null ? "?" : code }, tone: code === 0 ? "done" : "error" };
  }
  api.registerErrors({ bad_shell: "err.bad_shell", shell_secret: "err.shell_secret", shell_running: "err.shell_running" });
  Object.assign(api, { parseShell, shellBadge });
})(typeof window !== "undefined" ? window : globalThis);
