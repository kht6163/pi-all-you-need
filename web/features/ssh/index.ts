// SSH as React (Stage 8.2f; was app.d/ssh.js). The settings tab is a lazy chunk (D417); in the first chunk: the host
// list's model (model.ts), the login question's dialog, the session's host chip, the picker's remote group and
// Settings > Projects' line, with the hub's registrations at the orders ssh.js had (settingsTab 19, sessionOpen 199,
// pickerPlaces 19 (a slot part since 8.5j), SSE ssh 159 / extensions 169 / open 179 / ssh-auth 189 on both streams, the ssh-auth overlay).
import { hook, mount, provide, registerIsland, sse } from "../../core/bridge.ts";
import { legacy } from "../../core/globals.ts";
import { onOpen } from "../../core/lifecycle.ts";
import { settingsPane } from "../../core/settings.tsx";
import { contribute } from "../../core/slots.ts";
import { AskDialog } from "./AskDialog.tsx";
import { bump, closeAsk, ensure, onAuth, onEvent, onStreamOpen, onSwitch, openSshHost, S } from "./model.ts";
import { Chip, PickerHosts, ProjNote } from "./Outside.tsx";

settingsPane("ssh", () => import("./SshPane.tsx"));
registerIsland("ssh:ask", AskDialog);
registerIsland("ssh:chip", Chip);
registerIsland("ssh:projNote", ProjNote);

/** The dialog's box, made once at the end of the body. */
function askBox(): HTMLElement {
  let box = document.getElementById("ssh-ask");
  if (box) return box;
  box = document.createElement("div");
  box.id = "ssh-ask";
  box.className = "confirm ssh-ask";
  box.hidden = true;
  document.body.append(box);
  mount(box, "ssh:ask", { box });
  return box;
}
/** The chip, made once right before #sched-chip (the pills built after the schedules one keep their places). */
function chip(): HTMLElement | null {
  let b = document.getElementById("ssh-chip");
  if (b) return b;
  const sched = document.getElementById("sched-chip");
  if (!sched) return null;
  b = document.createElement("button");
  b.id = "ssh-chip";
  b.className = "pill ssh-chip";
  (b as HTMLButtonElement).type = "button";
  b.hidden = true;
  sched.before(b);
  mount(b, "ssh:chip", { el: b });
  return b;
}
if (typeof document !== "undefined") { askBox(); chip(); }
const chipShown = () => { const b = document.getElementById("ssh-chip"); return !!b && !b.hidden; };

sse("ssh-auth", (ev) => { askBox(); onAuth(ev); }, 189); // a login question, or its end
sse("ssh", (ev) => onEvent(ev, chipShown), 159); // a host's state changed
sse("extensions", onSwitch, 169); // the "ssh" switch
sse("open", onStreamOpen, 179); // a stream (re)opened
legacy().overlay?.("ssh-auth", { close: () => closeAsk(false), closeOn: { login: 79, hashchange: 39, "open:overlay": 29, settings: 49, "open:settings": 59 } });
onOpen(199, () => { chip(); bump(); });

/** The folder picker's remote group (Outside.tsx PickerHosts): each host, its dot; a click browses its home on that host. */
contribute("pickerPlaces", { order: 19, Component: PickerHosts });

/** Settings > Projects: a line saying where remote projects come from, with a link to this tab. */
hook("settingsTab", 19, (tab: string) => {
  if (tab !== "projects") return;
  if (!S.data) void ensure();
  const list = document.getElementById("sp-list");
  if (!list || !list.parentNode || document.getElementById("ssh-proj-note")) return;
  const n = document.createElement("p");
  n.id = "ssh-proj-note";
  n.className = "field-hint ssh-proj-note";
  n.hidden = true;
  list.before(n);
  mount(n, "ssh:projNote", { el: n });
});

provide("openSshHost", openSshHost);
