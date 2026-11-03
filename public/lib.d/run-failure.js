"use strict";
// A run that ended without an answer (Stage 4.7l, D224; public/app.d/run-failure.js): POST /api/sessions/:id/continue's
// own refusal (session_busy is the worktrees').
(function (root) {
  root.PiaynLib.registerErrors({ not_continuable: "err.not_continuable" });
})(typeof window !== "undefined" ? window : globalThis);
