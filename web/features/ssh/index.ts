// SSH as React (Stage 8.2f; was app.d/ssh.js). The settings tab is a lazy chunk (D417); in the first chunk: the host
// list's model (model.ts), the login question's dialog, the session's host chip, the picker's remote group and
// Settings > Projects' line, with the hub's registrations (Stage 8.8d, D432: the dialog's code is its own chunk, mounted
// at the first question; the tab's changes are edits.ts, the tab's chunk) at the orders ssh.js had (settingsTab 19: a slot part since 8.5k, sessionOpen 199,
// pickerPlaces 19 (a slot part since 8.5j), SSE ssh 159 / extensions 169 / open 179 / ssh-auth 189 on both streams, the ssh-auth overlay).
// (Stage 8.9h, D438) Parts of the app's one root: the chip (place topbar.beforeSched at 20) and the dialog's box
// (<div id="ssh-ask"> at the body's end, place layers: drawn hidden from the start; its dialog, a lazy chunk, once the
// first question came: it follows sshUi, not a mount).
import { createElement, useState } from "react";
import { createPortal } from "react-dom";
import { sse } from "../../core/sse.ts";
import { overlay } from "../../core/layers.ts";
import { HostPart, hostPart, part } from "../../core/places.tsx";
import { page } from "../../core/page-ref.ts";
import { onOpen } from "../../core/lifecycle.ts";
import { settingsPane } from "../../core/settings.tsx";
import { contribute } from "../../core/slots.ts";
import { useStore } from "../../core/store.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { bump, closeAsk, onAuth, onEvent, onStreamOpen, onSwitch, S, sshUi } from "./model.ts";
import { withCss } from "../../core/css.ts";
import { chunk } from "../../core/chunk.ts";

settingsPane("ssh", () => withCss("ssh", import("./SshPane.tsx")));
const AskDialog = lazyPart(() => withCss("ssh", import("./AskDialog.tsx")).then((m) => m.AskDialog));

/** The dialog in its box: nothing until the first question, then the dialog (it shows and hides the box itself). */
function Ask({ box }: { box: HTMLElement }) {
  useStore(sshUi, (s) => s.rev);
  const [asked, setAsked] = useState(false);
  if (S.ask && !asked) setAsked(true);
  return asked ? createElement(AskDialog, { box }) : null;
}
/** The dialog's box at the end of the body (hidden). */
const AskBox = () => createPortal(createElement(HostPart, { id: "ssh-ask", className: "confirm ssh-ask", hidden: true }), document.body);
part("layers", AskBox, { order: 145 }); // (between spend 140 and subagents 150: where its box was appended, web/features/all-designs)
part("ssh-ask", Ask, { props: (box) => ({ box }) });
/** The chip, right before #sched-chip (after PR watch's). (Stage 9.9a, D464) Hidden in the top bar — the overview's "where"
 *  row says the host — so its code is a lazy chunk. */
const Chip = lazyPart(() => import("./Chip.tsx").then((m) => m.Chip));
hostPart("topbar.beforeSched", { tag: "button", id: "ssh-chip", className: "pill ssh-chip", type: "button", hidden: true }, Chip, { order: 20, props: (el) => ({ el: el as HTMLButtonElement }) });
const chipShown = () => { const b = document.getElementById("ssh-chip"); return !!b && !b.hidden; };

sse("ssh-auth", onAuth, 189); // a login question, or its end
sse("ssh", (ev) => onEvent(ev, chipShown), 159); // a host's state changed
sse("extensions", onSwitch, 169); // the "ssh" switch
sse("open", onStreamOpen, 179); // a stream (re)opened
if (page.has("on")) overlay("ssh-auth", () => closeAsk(false), { login: 79, hashchange: 39, "open:overlay": 29, settings: 49, "open:settings": 59 });
onOpen(199, bump);

// (Stage 12.1e, W9) the picker's group and Settings > Projects' line: a lazy chunk (Outside.tsx), at their first mount
const outside = () => chunk(import("./Outside.tsx"));
const PickerHosts = lazyPart(() => outside().then((m) => m.PickerHosts));
const ProjNote = lazyPart(() => outside().then((m) => m.ProjNote));
/** The folder picker's remote group (Outside.tsx PickerHosts): each host, its dot; a click browses its home on that host. */
contribute("pickerPlaces", { order: 19, Component: PickerHosts });

/** Settings > Projects: a line before the project list saying where remote projects come from (Outside.tsx ProjNote). */
contribute("settingsProjects", { order: 19, Component: ProjNote });

