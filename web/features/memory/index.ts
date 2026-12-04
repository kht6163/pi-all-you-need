// Memory as React (Stage 8.2e; was app.d/memory.js). The settings tab is a lazy chunk (D417); in the first chunk: the
// header pill (its own <button id="mem-chip"> right after #sched-chip), the part under the agent's remember call (the
// toolCard hook draws it into a host at the top of the card's body), a project's menu entry, and the hub's hooks at
// the orders memory.js had (state 155, sessionOpen 193 / 195, sessionClose 157, headMenu 22, toolCard 53, SSE
// extensions 83).
import { hook, mount, provide, registerIsland, sse, unmount } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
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
registerIsland("memory:chip", Chip);
registerIsland("memory:call", CallPart);

/** The pill, made once right after #sched-chip (a header pill among the others). */
function chip(): HTMLButtonElement | null {
  let b = document.getElementById("mem-chip") as HTMLButtonElement | null;
  if (b) return b;
  const sched = document.getElementById("sched-chip");
  if (!sched) return null;
  b = document.createElement("button");
  b.id = "mem-chip";
  b.className = "pill mem-chip";
  b.type = "button";
  b.hidden = true;
  sched.after(b);
  mount(b, "memory:chip", { el: b });
  return b;
}
onState(155, (state) => { chip(); syncMemChip(state); });
onOpen(195, () => { chip(); hideChip(); });
onClose(157, () => { chip(); hideChip(); });
onOpen(193, resetCalls);
entry("headMenu", 22, (menu: { item(o: object): void }) => menu.item({ act: "memory", icon: "lightbulb", label: "mem.open", run: (p: { id: string }) => openMemory(p.id) }));

let nonce = 0;
type CardEl = HTMLElement & { __memHost?: HTMLElement };
/** The part under a remember call (fillTool, again each time it fills the card: its body was rebuilt). */
hook("toolCard", 53, (n: CardEl, item: CallItem, body: HTMLElement) => {
  if (item.name !== "remember" || !item.memory || !legacy().currentSession?.() || !legacy().currentProjectId?.()) return;
  n.dataset.memCall = String(item.memory.id);
  let host = body.querySelector<HTMLElement>(":scope > .mem-call-host");
  if (!host) {
    if (n.__memHost) unmount(n.__memHost); // (the body was rebuilt: its old host is gone)
    host = document.createElement("div");
    host.className = "mem-call-host";
    body.prepend(host);
    n.__memHost = host;
  }
  mount(host, "memory:call", { n, item, nonce: ++nonce });
});

/** The "memory" switch changed anywhere (`event: extensions`, Stage 3.2e): the tab's "off" banner follows. */
sse("extensions", (ev) => {
  const body = legacy().extEventBody?.(ev);
  const x = body && Array.isArray(body.extensions) ? body.extensions.find((e: { id?: string }) => e && e.id === "memory") : null;
  if (x && typeof x.on === "boolean") tabLink.switched?.(x.on);
}, 83);

provide("openMemory", openMemory);
// what the e2e reads as window.__piayn.memCalls / memCallsLoad / memCallsRender (app.d/x-piayn-window.js)
provide("memory", { memCalls, memCallsLoad, memCallsRender });
