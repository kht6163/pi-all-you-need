// Background tasks (Stage 3.9v, D180; adapted from pi-pocket (MIT) 0.24.0–0.26.0; React since Stage 8.2l): the
// commands the agent runs in the background with its `background` tool (src/background.ts). Registers: the pill under
// the composer (#bg-pill), the panel (#bg-panel, its inside a lazy chunk) with its layer's occasions, the transcript
// card (item "background"), a session row's mark (the sessionRow slot 23) and a folded project group's (the list's
// MutationObserver), Settings > Extensions' limit on the background switch's card (hook extCard 13), the launcher's
// entry (73), the streams' events (background 153, open 173, bg-output 163) and the open session's state (state 193,
// sessionOpen 183, sessionClose 173). openBg for window.__piayn (bridge provided).
import { createElement } from "react";
import { api } from "../../core/api.ts";
import { hook, mount, mountNow, overlay, provide, registerIsland, sse } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { sheetIsland } from "../../core/sheet.tsx";
import { contribute } from "../../core/slots.ts";
import { stores } from "../../core/store.ts";
import { BgCard, BgGroupHead, BgPill, BgRowMark, BgSheet } from "./BgParts.tsx";
import { bg, bgClosed, bgFromState, bgLoadCounts, bgLoadOutput, bgOpened, closeBg, L, lib, onBgEvent, onBgOutput, openBg, panel } from "./store.ts";

type Lent = {
  on?: unknown;
  itemType?: (type: string, spec: { make?: (item: any) => HTMLElement; fill: (n: HTMLElement, item: any) => void }) => void;
  makeFoldCard?: (item: unknown) => HTMLElement;
  fillItem?: (n: Element, item: unknown) => void;
  leaveSettings?: () => void;
  projectOfSession?: (s: unknown) => { id: string } | null;
};
const lent = () => legacy() as Lent;

sheetIsland("background", () => createElement(BgSheet));
registerIsland("bgPill", BgPill);
registerIsland("bgCard", BgCard);
registerIsland("bgGroupHead", BgGroupHead);
provide("openBg", openBg);

// ---- the pill under the composer
const form = typeof document !== "undefined" ? document.getElementById("form") : null;
if (form) {
  const b = document.createElement("button");
  b.id = "bg-pill";
  b.className = "bg-pill";
  b.type = "button";
  b.hidden = true;
  b.setAttribute("aria-haspopup", "dialog");
  b.addEventListener("click", () => openBg("session"));
  form.after(b);
  mount(b, "bgPill", { host: b });
}

// ---- the transcript card: a fold card; the first card of tasks that ended together comes in a box with the group's line
function makeBgCard(item: { group?: number; gi?: number }): HTMLElement {
  const card = lent().makeFoldCard!(item);
  if (!lib().bgGroupHead(item)) return card;
  const box = document.createElement("div");
  box.className = "bg-group";
  const head = document.createElement("div");
  head.className = "bg-group-head";
  box.append(head, card);
  mountNow(head, "bgGroupHead", { host: head, item });
  return box;
}
function fillBgCard(n: HTMLElement & { open?: boolean; __item?: unknown }, item: { group?: number; gi?: number }): void {
  if (n.classList.contains("bg-group")) { // (the box: its line, then its card; the card names the entry, as the others)
    delete n.dataset.eid;
    delete n.dataset.itype;
    const head = n.firstElementChild as HTMLElement;
    mountNow(head, "bgGroupHead", { host: head, item });
    lent().fillItem?.(n.lastElementChild!, item);
    return;
  }
  n.__item = item;
  const badge = lib().bgBadge(item);
  const g = item.group ?? 0, gi = item.gi ?? 0;
  n.className = g > 1 ? `tool bg-card bg-grouped${gi ? "" : " bg-group-first"}${gi === g - 1 ? " bg-group-last" : ""}` : "tool bg-card";
  n.dataset.status = badge.tone;
  if (!n.dataset.user) n.open = true;
  mountNow(n, "bgCard", { item });
}

// ---- a session row's mark, a folded project group's
function bgMark(count: number): HTMLElement {
  const m = document.createElement("span");
  m.className = "s-bg";
  m.append(lib().icon(document, "terminal"));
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
    for (const s of L().knownSessions?.() ?? []) {
      const k = counts[s.id], p = k ? lent().projectOfSession?.(s) : null;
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

// ---- Settings > Extensions: the running tasks per session on the background switch's card (1–50)
const redrawExtensions = () => {
  const ui = stores().ui.getState();
  if (ui.page !== "settings" || ui.settingsTab !== "extensions") return false;
  const f = (globalThis as any).PiaynBridge?.provided?.extensionsRedraw;
  if (typeof f !== "function") return false;
  f();
  return true;
};
async function bgSaveLimit(n: number, d: number): Promise<void> {
  try {
    const r = (await api("/api/background", { method: "POST", body: JSON.stringify({ limit: n }) })) as { limit?: number };
    bg.setState((x) => ({ info: { ...x.info, limit: r.limit ?? null } }));
  } catch (err) {
    const e = err as Error & { code?: string; params?: Record<string, unknown> };
    if (!(e.message === "unauthorized" && !e.code)) (legacy().notice as ((m: () => string) => void) | undefined)?.(() => t("bg.limitFailed", { error: lib().requestErrorText(e.code, e.message, e.params) }));
  }
  if (redrawExtensions()) {
    // (the card's part was built again: the focus goes back to the button pressed, or the other one at an end)
    const same = document.querySelector<HTMLButtonElement>(`#se-list .bg-limit-step[data-bg-step="${d}"]`);
    const other = document.querySelector<HTMLButtonElement>(`#se-list .bg-limit-step[data-bg-step="${-d}"]`);
    (same && !same.disabled ? same : other)?.focus();
  }
}
function bgLimitCard(row: { id: string }, card: HTMLElement): void {
  if (row.id !== "background") return;
  const box = document.createElement("div");
  box.className = "bg-limit";
  const lab = document.createElement("span");
  lab.className = "bg-limit-label";
  lab.id = "bg-limit-label";
  lab.textContent = t("bg.limit");
  const lim = bg.getState().info.limit;
  const n = Number.isSafeInteger(lim) ? (lim as number) : null;
  const step = (d: number, ic: string, label: string) => {
    const b = document.createElement("button");
    b.className = "icon-btn bg-limit-step";
    b.type = "button";
    b.dataset.bgStep = String(d);
    b.append(lib().icon(document, ic));
    b.setAttribute("aria-label", label);
    b.title = label;
    b.disabled = n === null || n + d < 1 || n + d > 50;
    b.onclick = () => void bgSaveLimit(n! + d, d);
    return b;
  };
  const val = document.createElement("output");
  val.className = "bg-limit-n";
  val.textContent = n === null ? "…" : String(n);
  val.setAttribute("aria-labelledby", lab.id);
  box.append(lab, step(-1, "minus", t("bg.limitLess")), val, step(1, "plus", t("bg.limitMore")));
  card.append(box);
  // (Stage 5.6d) the quiet limit is the "No progress" card's (app.d/no-progress.js)
  if (n === null) void bgLoadCounts().then(() => { if (Number.isSafeInteger(bg.getState().info.limit)) redrawExtensions(); });
}

contribute("sessionRow", { order: 23, Component: BgRowMark }); // (a row's running tasks: the list's row, Stage 8.5d)

if (lent().on) {
  lent().itemType?.("background", { make: makeBgCard, fill: fillBgCard });
  onState(193, bgFromState);
  onOpen(183, bgOpened);
  onClose(173, bgClosed);
  hook("extCard", 13, bgLimitCard);
  entry("launcher", 73, (Lr: { act: (label: string, icon: string, run: () => void, more: object) => void }) => Lr.act(t("bg.menu"), "terminal", () => { lent().leaveSettings?.(); openBg(L().currentSession?.() ? "session" : "all"); }, { keywords: "background tasks running now dev server" }));
  sse("background", onBgEvent, 153, "both"); // a session's running tasks changed (Stage 3.9v)
  sse("open", () => { void bgLoadCounts(); const p = panel.getState(); if (p.open && p.selected && p.sid === L().currentSession?.()) void bgLoadOutput(); }, 173, "both"); // (events may have been missed)
  sse("bg-output", onBgOutput, 163, "session"); // a running task printed (Stage 3.9v)
  overlay("background", () => closeBg(), { login: 83, hashchange: 43, "open:overlay": 43, "open:launcher": 53, "open:settings": 63, settings: 53 });
}
