// Background tasks (Stage 3.9v, D180; adapted from pi-pocket (MIT) 0.24.0–0.26.0; React since Stage 8.2l): the
// commands the agent runs in the background with its `background` tool (src/background.ts). Registers: the panel (#bg-panel, its inside a lazy chunk) with its layer's occasions, the transcript
// card (item "background": a log row view, Stage 8.6l), a session row's mark (the sessionRow slot 23) and a folded project group's (the list's
// MutationObserver), Settings > Extensions' limit on the background switch's card (hook extCard 13), the launcher's
// entry (73), the streams' events (background 153, open 173, bg-output 163) and the open session's state (state 193,
// sessionOpen 183, sessionClose 173). openBg for window.__piayn (bridge provided).
import { createElement } from "react";
import { hook } from "../../core/hub.ts";
import { sse } from "../../core/sse.ts";
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { expose } from "../../core/test-window.ts";
import { entry } from "../../core/entries.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { contribute } from "../../core/slots.ts";
import { registerTranscriptView } from "../transcript/views.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";
import { chunk } from "../../core/chunk.ts";
import { Sheet, sheetClosed } from "../../core/sheet.tsx";
import { bg, bgClosed, bgFromState, bgLoadCounts, bgLoadOutput, bgOpened, closeBg, onBgEvent, onBgOutput, openBg, panel, withReq } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { icon as libIcon } from "../../lib/core-markdown.ts";

// (Stage 12.1e, W9) the panel's frame, the log row and a session row's mark are a lazy chunk (BgParts.tsx: its rules
// with it); the panel's at the first idle after boot, the others at their first mount. (Stage 12.1j) Until the panel's
// chunk is here, its frame closed (#bg-panel, hidden: the sheet BgParts.tsx draws, closed — the e2e and the CSS find it by
// its id, web/core/sheet.tsx), as PiP's #pip
const shut = sheetClosed();
const Closed = () => createElement(Sheet, { id: "bg-panel", box: "bg-board", panel: "bg-pnl", title: "bg-title", layer: "background", state: shut, onBack: () => {} });
const parts = () => chunk(withCss("background", import("./BgParts.tsx")));
const BgSheet = lazyPart(() => parts().then((m) => m.BgSheet), { frame: Closed, early: true });
const BgRow = lazyPart(() => parts().then((m) => m.BgRow));
const BgRowMark = lazyPart(() => parts().then((m) => m.BgRowMark));
part("layers", BgSheet, { order: 20 }); // (Stage 8.9g, D438)
registerTranscriptView("background", BgRow);
expose("openBg", openBg); // (window.__piayn.openBg)

// (Stage 10.4m, D502) no pill under the composer (#bg-pill): the open session's running tasks are rows of the third
// column #lp and (Stage 12.4a, D631) the cell #bg-line of the line above the composer (web/features/subagents), which
// open this panel

// ---- a session row's mark, a folded project group's
function bgMark(count: number): HTMLElement {
  const m = document.createElement("span");
  m.className = "s-bg";
  m.append(libIcon(document, "terminal"));
  const c = document.createElement("span");
  c.className = "s-bg-n";
  c.textContent = String(count);
  m.append(c);
  m.title = t("bg.rowMark", { count });
  m.setAttribute("role", "img");
  m.setAttribute("aria-label", m.title);
  return m;
}
/** A folded project group's header shows its sessions' running tasks (its rows are not drawn). */
function bgMarkHeads(): void {
  const nav = document.getElementById("sessions");
  if (!nav) return;
  const counts = bg.getState().counts, byProject: Record<string, number> = {};
  if (Object.keys(counts).length) {
    for (const s of page.knownSessions() ?? []) {
      const k = counts[s.id], p = k ? page.projectOfSession(s) : null;
      if (p && !byProject[`${p.id}|${s.id}`]) { byProject[`${p.id}|${s.id}`] = 1; byProject[p.id] = (byProject[p.id] || 0) + k!; }
    }
  }
  for (const h of nav.querySelectorAll<HTMLElement>(".proj-head")) {
    const closed = h.querySelector('.proj-fold[aria-expanded="false"]'), k = closed ? byProject[h.dataset.project!] || 0 : 0;
    const old = h.querySelector(".s-bg");
    if (old && (!k || old.querySelector(".s-bg-n")!.textContent !== String(k))) old.remove();
    if (k && !h.querySelector(".s-bg")) { const lab = h.querySelector(".proj-label"); if (lab) lab.append(bgMark(k)); }
  }
}
const nav = typeof document !== "undefined" ? document.getElementById("sessions") : null;
if (nav && typeof MutationObserver === "function") new MutationObserver(() => bgMarkHeads()).observe(nav, { childList: true });

// ---- Settings > Extensions: the running tasks per session on the background switch's card (1–50) and (Stage 10.9g,
// D542) the heavy tasks at once on this server (1–16) (the save and the tab's redraw: ./requests.ts bgSaveLimit,
// redrawExtensions)
function bgLimitCard(row: { id: string }, card: HTMLElement): void {
  if (row.id !== "background") return;
  const info = bg.getState().info;
  const stepper = (key: "limit" | "heavy", max: number) => {
    const box = document.createElement("div");
    box.className = `bg-${key}`;
    const lab = document.createElement("span");
    lab.className = `bg-${key}-label`;
    lab.id = `bg-${key}-label`;
    lab.textContent = t(`bg.${key}`);
    const v = info[key];
    const n = Number.isSafeInteger(v) ? (v as number) : null;
    const step = (d: number, ic: string, label: string) => {
      const b = document.createElement("button");
      b.className = `icon-btn bg-${key}-step`;
      b.type = "button";
      b.dataset.bgStep = String(d);
      b.append(libIcon(document, ic));
      b.setAttribute("aria-label", label);
      b.title = label;
      b.disabled = n === null || n + d < 1 || n + d > max;
      b.onclick = () => withReq((m) => void m.bgSaveLimit(n! + d, d, key));
      return b;
    };
    const val = document.createElement("output");
    val.className = `bg-${key}-n`;
    val.textContent = n === null ? "…" : String(n);
    val.setAttribute("aria-labelledby", lab.id);
    box.append(lab, step(-1, "minus", t("bg.limitLess")), val, step(1, "plus", t("bg.limitMore")));
    card.append(box);
  };
  stepper("limit", 50);
  stepper("heavy", 16);
  // (Stage 5.6d) the quiet limit is the "No progress" card's (app.d/no-progress.js)
  if (!Number.isSafeInteger(info.limit)) withReq((m) => void m.bgLoadCounts().then(() => { if (Number.isSafeInteger(bg.getState().info.limit)) m.redrawExtensions(); }));
}

contribute("sessionRow", { order: 23, Component: BgRowMark }); // (a row's running tasks: the list's row, Stage 8.5d)

if (page.has("on")) {
  onState(193, bgFromState);
  onOpen(183, bgOpened);
  onClose(173, bgClosed);
  hook("extCard", 13, bgLimitCard);
  entry("launcher", 73, (Lr: { act: (label: string, icon: string, run: () => void, more: object) => void }) => Lr.act(t("bg.menu"), "terminal", () => { page.leaveSettings(); openBg(page.currentSession() ? "session" : "all"); }, { keywords: "background tasks running now dev server" }));
  sse("background", onBgEvent, 153, "both"); // a session's running tasks changed (Stage 3.9v)
  sse("open", () => { void bgLoadCounts(); const p = panel.getState(); if (p.open && p.selected && p.sid === page.currentSession()) bgLoadOutput(); }, 173, "both"); // (events may have been missed)
  sse("bg-output", onBgOutput, 163, "session"); // a running task printed (Stage 3.9v)
  overlay("background", () => closeBg(), { login: 83, hashchange: 43, "open:overlay": 43, "open:launcher": 53, "open:settings": 63, settings: 53 });
}
