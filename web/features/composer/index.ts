// The composer as React (Stage 8.7a, D427; design 8.5 §4.4 C1): the box (textarea#text, uncontrolled: its words are
// never written back from a render; IME-safe) with the long paste's hint in #form's #composer-box, Stop and Send in
// #composer-send, the notice line (#notice) and Esc twice's hint (#esc-hint) above the form. What they do is
// web/core/composer.ts (the page's one, made by app.js before this bundle: PiaynLib.pageComposer). Drawn at once
// (mountNow): app.js's boot and the vanilla fragments read #text as soon as the page shows. #form itself, its
// attachments (8.7b) and #chip-host (the model and thinking chips: 8.7 C2) stay index.html's. Also the page's
// viewport rule (was public/app.d/viewport.js).
import { mountNow, registerIsland } from "../../core/bridge.ts";
import { legacy } from "../../core/globals.ts";
import { ComposerBox, EscHint, NoticeLine, SendStop } from "./Composer.tsx";
import { installViewport } from "./viewport.ts";

registerIsland("composer:box", ComposerBox);
registerIsland("composer:send", SendStop);
registerIsland("composer:notice", NoticeLine);
registerIsland("composer:esc", EscHint);

if (legacy().on) {
  for (const [id, name] of [["composer-box", "composer:box"], ["composer-send", "composer:send"], ["notice-host", "composer:notice"], ["esc-hint-host", "composer:esc"]] as const) {
    const el = document.getElementById(id);
    if (el) mountNow(el, name);
  }
  installViewport();
}
