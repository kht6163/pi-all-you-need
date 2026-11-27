"use strict";
// What a person's Stop held (Stage 5.0d, D263; src/queue-hold.ts, src/features/held.ts): the route's error codes, and
// the held list of a session's state made safe to draw (key, mode, text, who it is from, whether it can be edited).
// public/app.d/held.js draws the bar above the composer.
(function (root) {
  const api = root.PiaynLib;
  api.registerErrors({
    held_gone: "held.err.gone", held_not_editable: "held.err.notEditable", held_text_masked: "held.err.masked",
    held_queue_full: "held.err.full", bad_held_action: "held.err.bad",
  });
  /** Who a held message can be from (the server's HeldFrom); anything else reads as unknown (Stage 6.0g, D332: never a person's). */
  const HELD_FROM = ["person", "team", "schedule", "webhook", "subagent", "pip", "background", "prWatch", "agent", "unknown"];
  /** state.held as items to draw: only well-formed ones, in their order. */
  function heldItems(held) {
    if (!Array.isArray(held)) return [];
    return held.filter((h) => h && typeof h.key === "string" && /^\d{1,16}$/.test(h.key)).map((h) => ({
      key: h.key,
      mode: h.mode === "steer" ? "steer" : "followUp",
      text: typeof h.text === "string" ? h.text : "",
      from: HELD_FROM.includes(h.from) ? h.from : "unknown",
      editable: h.editable === true,
    }));
  }
  Object.assign(api, { HELD_FROM, heldItems });
})(typeof window !== "undefined" ? window : globalThis);
