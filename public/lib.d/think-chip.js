"use strict";
// ---- thinking chip (Stage 3.6i, D130): the composer's chip beside the model chip (public/app.d/think-chip.js) shows the
// chosen thinking level as a word and bars; thinkBars says how many bars and how many of them are on.
(function (root) {
  const api = root.PiaynLib;
  /**
   * levels (the model's thinking levels, "off" among them or not) and the chosen level -> { total, on }: a bar per level
   * other than "off", lit up to the chosen one (0 for "off" or a level the model does not list). Not an array: zeros.
   */
  function thinkBars(levels, level) {
    const steps = (Array.isArray(levels) ? levels : []).filter((lv) => typeof lv === "string" && lv && lv !== "off");
    const i = steps.indexOf(level);
    return { total: steps.length, on: i < 0 ? 0 : i + 1 };
  }
  Object.assign(api, { thinkBars });
})(typeof window !== "undefined" ? window : globalThis);
