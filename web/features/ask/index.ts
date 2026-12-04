// The Ask card as React (Stage 4.1d, D192; Stage 8.6g: was public/app.d/ask.js; src/ask.ts, src/features/ask.ts,
// web/lib/ask.ts). While Pi waits for the person's answer (state.asks) the cards sit in #ask-dock above the composer
// (Dock.tsx); writing a message in the chat instead declines the card on the server (the message comes next). The
// call's tool card shows "Waiting for your answer" and then the answers (item.ask; Call.tsx at the top of its body).
// Which answer wins on several devices, and that an unattended turn or a subagent is refused at once, is the server's
// (src/ask.ts): a refusal comes back as a request error on the notice line. Registered at ask.js's orders: state 187,
// sessionForget 67, toolCard 47 (sessionOpen 187, sessionClose 177 and relocalize 257 gone: the dock reads the session
// store, the texts useT).
import { hook, mountComponentNow, mountNow, registerIsland } from "../../core/bridge.ts";
import { onForget, onState } from "../../core/lifecycle.ts";
import { AskCall } from "./Call.tsx";
import { AskDock } from "./Dock.tsx";
import { askForget, askState } from "./store.ts";
import { page } from "../../core/page-ref.ts";

registerIsland("ask:dock", AskDock);

/** The call's card (fillTool, again each time it fills the card): a host first in its body, the part drawn at once. */
function askCallCard(_n: HTMLElement, item: { name?: string; status?: string; ask?: any }, body: HTMLElement): void {
  if (item.name !== "ask") return;
  let host = body.querySelector<HTMLElement>(":scope > .ask-call-host");
  if (!host) {
    host = document.createElement("div");
    host.className = "ask-call-host";
    body.prepend(host);
  }
  mountComponentNow(host, AskCall, { item });
}

if (page.has("on")) {
  onState(187, askState);
  onForget(67, askForget);
  hook("toolCard", 47, askCallCard);
  const dock = document.getElementById("ask-dock");
  if (dock) mountNow(dock, "ask:dock", { host: dock });
}
