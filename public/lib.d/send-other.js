// ---- send the other way (Stage 4.1l, D199; after pi-pocket (MIT) 0.28.0-beta.1 #207 28d2f0fa web/composer.js): while
// the agent works, Ctrl/⌘+Enter sends with the other of Steer and Queue (the chosen chip stays as it is); Interrupt is
// never swapped. With no run it sends as Enter does. app.js's composer keydown and form submit use it.
"use strict";
(function (root) {
  const api = root.PiaynLib;
  /** The other of steer and followUp (POST /messages whenBusy); interrupt (or anything else) stays. */
  function otherMode(mode) {
    return mode === "steer" ? "followUp" : mode === "followUp" ? "steer" : mode;
  }
  /** Whether a keydown is the chord: Enter with Ctrl or ⌘, no Shift, no Alt, not while composing (IME). */
  function sendOtherKey(e) {
    return !!e && e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !e.isComposing;
  }
  api.registerShortcut("keys.composer", "Mod Enter", "keys.sendOther");
  Object.assign(api, { otherMode, sendOtherKey });
})(typeof window !== "undefined" ? window : globalThis);
