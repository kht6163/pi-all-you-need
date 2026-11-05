// ---- the composer's send keys (Stage 4.8j, D245) and sending the other way (Stage 4.1l, D199; after pi-pocket (MIT)
// 0.28.0-beta.1 #207 28d2f0fa web/composer.js). Enter is a new line; ⌘+Enter on a Mac (Ctrl+Enter elsewhere) sends, and
// with Shift added sends the other way: while the agent works, the other of Steer and Queue (the chosen chip stays as it
// is; Interrupt is never swapped; with no run it sends as the plain chord does). On a touch screen (a phone, or a tablet
// even with a hardware keyboard) no key sends: only the Send button. app.js's composer keydown and form submit and the
// PiP panel's composer (app.d/pip.js) use it.
"use strict";
(function (root) {
  const api = root.PiaynLib;
  /** The other of steer and followUp (POST /messages whenBusy); interrupt (or anything else) stays. */
  function otherMode(mode) {
    return mode === "steer" ? "followUp" : mode === "followUp" ? "steer" : mode;
  }
  /**
   * What a composer keydown does: "send" (Enter with the platform's modifier: ⌘ on a Mac, Ctrl elsewhere; not both),
   * "other" (the same with Shift), or null (anything else: a plain Enter is a new line). Never on a touch screen
   * (env.touch), with Alt, or while composing (IME).
   */
  function sendKey(e, env = {}) {
    if (!e || env.touch || e.key !== "Enter" || e.altKey || e.isComposing || e.keyCode === 229) return null;
    const mod = env.mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!mod) return null;
    return e.shiftKey ? "other" : "send";
  }
  /** Whether a keydown is the send-the-other-way chord (sendKey's "other"). */
  function sendOtherKey(e, env) {
    return sendKey(e, env) === "other";
  }
  api.registerShortcut("keys.composer", "Mod Shift Enter", "keys.sendOther");
  Object.assign(api, { otherMode, sendKey, sendOtherKey });
})(typeof window !== "undefined" ? window : globalThis);
