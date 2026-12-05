// Memory as React (Stage 8.2e; was app.d/memory.js). The settings tab is a lazy chunk (D417); in the first chunk: the
// header pill (its own <button id="mem-chip"> right after #sched-chip), the part under the agent's remember call (the
// toolCard hook draws it into a host at the top of the card's body), a project's menu entry, and the hub's hooks at
// the orders memory.js had (state 155, sessionOpen 193 / 195, sessionClose 157, headMenu 22, toolCard 53, SSE
// extensions 83).
import { hook } from "../../core/hub.ts";
import { sse } from "../../core/sse.ts";
import { hostPart } from "../../core/places.tsx";
import { domRender, domUnmount } from "../../core/dom-root.ts";
import { expose } from "../../core/test-window.ts";
import { entry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { extEventBody } from "../extensions/switches.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { settingsPane } from "../../core/settings.tsx";
import type { CallItem } from "./CallPart.tsx";
import { Chip } from "./Chip.tsx";
import { hideChip, memCalls, memCallsLoad, memCallsRender, openMemory, resetCalls, syncMemChip, tabLink } from "./calls.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";

// (Stage 8.8g, D432: lazy parts — the components' chunks, asked for at their first mount; registered here)
const CallPart = lazyPart(() => withCss("memory", import("./CallPart.tsx")).then((m) => m.CallPart));

settingsPane("memory", () => withCss("memory", import("./MemoryPane.tsx")));
// (Stage 8.9g, D438) the pill right after #sched-chip (place topbar.afterSched; hidden until a state shows a proposal)
hostPart("topbar.afterSched", { tag: "button", id: "mem-chip", className: "pill mem-chip", type: "button", hidden: true }, Chip, { props: (el) => ({ el: el as HTMLButtonElement }) });
onState(155, (state) => { syncMemChip(state); });
onOpen(195, () => { hideChip(); });
onClose(157, () => { hideChip(); });
onOpen(193, resetCalls);
entry("headMenu", 22, (menu: { item(o: object): void }) => menu.item({ act: "memory", icon: "lightbulb", label: "mem.open", run: (p: { id: string }) => openMemory(p.id) }));

let nonce = 0;
type CardEl = HTMLElement & { __memHost?: HTMLElement };
/** The part under a remember call (fillTool, again each time it fills the card: its body was rebuilt). */
hook("toolCard", 53, (n: CardEl, item: CallItem, body: HTMLElement) => {
  if (item.name !== "remember" || !item.memory || !page.currentSession() || !page.currentProjectId()) return;
  n.dataset.memCall = String(item.memory.id);
  let host = body.querySelector<HTMLElement>(":scope > .mem-call-host");
  if (!host) {
    if (n.__memHost) domUnmount(n.__memHost); // (the body was rebuilt: its old host is gone)
    host = document.createElement("div");
    host.className = "mem-call-host";
    body.prepend(host);
    n.__memHost = host;
  }
  domRender(host, CallPart, { n, item, nonce: ++nonce }); // (a root of its own in the card: web/core/dom-root.ts)
});

/** The "memory" switch changed anywhere (`event: extensions`, Stage 3.2e): the tab's "off" banner follows. */
sse("extensions", (ev) => {
  const body = extEventBody(ev);
  const x = body && Array.isArray(body.extensions) ? body.extensions.find((e: { id?: string }) => e && e.id === "memory") : null;
  if (x && typeof x.on === "boolean") tabLink.switched?.(x.on);
}, 83);

// what the e2e reads as window.__piayn.memCalls / memCallsLoad / memCallsRender (web/core/test-window.ts)
expose("memory", { memCalls, memCallsLoad, memCallsRender });
