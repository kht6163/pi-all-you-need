// The composer as React (Stage 8.7a, D427; design 8.5 §4.4 C1): the box (textarea#text, uncontrolled: its words are
// never written back from a render; IME-safe) with the long paste's hint in #form's #composer-box, Stop and Send in
// #composer-send, the notice line (#notice) and Esc twice's hint (#esc-hint) above the form. What they do is
// web/core/composer.ts (the page's one, made by app.js before this bundle: PiaynLib.pageComposer). Drawn at once
// (mountNow): app.js's boot and the vanilla fragments read #text as soon as the page shows. #form itself, the ul of its
// attachments (the chips are AttChips, Stage 8.7b) and #chip-host (the model and thinking chips: 8.7 C2) stay
// index.html's. (Stage 8.7b) The @ popup (#mention-host; ./mentions.ts) and the attachments' paperclip and drag and
// drop (web/core/attachments.ts install). Also the page's viewport rule (was public/app.d/viewport.js).
import { pageAttachmentsOf } from "../../core/attachments.ts";
import { mountNow, provide, registerIsland } from "../../core/bridge.ts";
import { legacy } from "../../core/globals.ts";
import { onOpen } from "../../core/lifecycle.ts";
import { ComposerBox, EscHint, NoticeLine, SendStop } from "./Composer.tsx";
import { close, install, key, opened, update } from "./mentions.ts";
import { AttChips, MentionPopup } from "./Popups.tsx";
import { installViewport } from "./viewport.ts";

registerIsland("composer:box", ComposerBox);
registerIsland("composer:send", SendStop);
registerIsland("composer:notice", NoticeLine);
registerIsland("composer:esc", EscHint);
registerIsland("composer:atts", AttChips);
registerIsland("composer:mention", MentionPopup);

if (legacy().on) {
  for (const [id, name] of [["composer-box", "composer:box"], ["composer-send", "composer:send"], ["notice-host", "composer:notice"], ["esc-hint-host", "composer:esc"]] as const) {
    const el = document.getElementById(id);
    if (el) mountNow(el, name);
  }
  const atts = document.getElementById("attachments"), pop = document.getElementById("mention-host"), form = document.getElementById("form");
  if (atts) mountNow(atts, "composer:atts", { host: atts });
  if (pop) mountNow(pop, "composer:mention");
  if (form) install(form);
  pageAttachmentsOf()?.install();
  provide("mentionClose", close);
  provide("mentionUpdate", update);
  provide("mentionKey", key);
  onOpen(10, opened); // another session's files
  installViewport();
}
