// The composer as React (Stage 8.7a, D427; design 8.5 §4.4 C1): the box (textarea#text, uncontrolled: its words are
// never written back from a render; IME-safe) with the long paste's hint in #form's #composer-box, Stop and Send in
// #composer-send, the notice line (#notice) and Esc twice's hint (#esc-hint) above the form. What they do is
// web/core/composer.ts (the page's one, made by app.js before this bundle: PiaynLib.pageComposer). Drawn at once
// (mountNow): app.js's boot and the vanilla fragments read #text as soon as the page shows. #form itself, the ul of its
// attachments (the chips are AttChips, Stage 8.7b) and #chip-host (the model and thinking chips: 8.7 C2) stay
// index.html's. (Stage 8.7b) The @ popup (#mention-host; ./mentions.ts) and the attachments' paperclip and drag and
// drop (web/core/attachments.ts install). Also the page's viewport rule (was public/app.d/viewport.js).
import { pageAttachmentsOf } from "../../core/attachments.ts";
import { hook } from "../../core/hub.ts";
import { part } from "../../core/places.tsx";
import { fill } from "../../core/ports.ts";
import { expose } from "../../core/test-window.ts";
import { onOpen } from "../../core/lifecycle.ts";
import { ComposerBox, EscHint, NoticeLine, SendStop } from "./Composer.tsx";
import { pageCommands } from "../../core/commands.ts";
import * as CMD from "./commands.ts";
import { close, install, key, opened, update } from "./mentions.ts";
import { createElement } from "react";
import { AttChips } from "./AttChips.tsx";
import { CommandFrame, MentionFrame } from "./PopupFrames.tsx";
import { installViewport } from "./viewport.ts";
import { chunk } from "../../core/chunk.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { page } from "../../core/page-ref.ts";

// (Stage 8.8g3, D432: lazy parts) the @ and / popups' rows in their chunk, asked for now (they mount at boot); their
// frames (#mention, #cmd) and the chips are in the first chunk. What a key does (./mentions.ts, ./commands.ts) is here:
// the rows only draw the store.
const popups = chunk(import("./Popups.tsx"));
const MentionRows = lazyPart(() => popups.then((m) => m.MentionRows));
const CommandRows = lazyPart(() => popups.then((m) => m.CommandRows));
const MentionPopup = () => createElement(MentionFrame, { Rows: MentionRows });
const CommandPopup = () => createElement(CommandFrame, { Rows: CommandRows });

if (page.has("on")) {
  // (Stage 8.9f, D438) the frame's hosts; the notice line after the teams bar (web/features/teams, order 10)
  const none = () => ({});
  part("composer-box", ComposerBox, { props: none });
  part("composer-send", SendStop, { props: none });
  part("notice-host", NoticeLine, { order: 20, props: none });
  part("esc-hint-host", EscHint, { props: none });
  part("attachments", AttChips);
  part("mention-host", MentionPopup, { props: none });
  part("cmd-host", CommandPopup, { props: none });
  const form = document.getElementById("form");
  if (form) install(form);
  pageAttachmentsOf()?.install();
  // the page's calls are ports; mentionUpdate also exposed (web/features/agent-defs reads it by name until it imports it)
  fill({ commandClearText: CMD.clearText, commandKey: CMD.key, commandsClose: CMD.close, commandsUpdate: CMD.update, mentionClose: close, mentionKey: key, mentionUpdate: update });
  expose("mentionUpdate", update);
  onOpen(10, (id: string) => { opened(id); CMD.close(); }); // another session's files; the commands offered depend on one being open
  // (Stage 8.7c) the / popup: the composer's keys and focus out, the submit hook 100, /help's runner
  hook("submit", 100, CMD.submitCommand);
  CMD.registerHelp();
  expose("commandNames", () => pageCommands().commandNames()); // (the e2e's __piayn.commandNames)
  installViewport();
}
