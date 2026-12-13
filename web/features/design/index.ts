// Design mode (Stage 4.0b–4.0f, D189; 4.0e's card; Stage 3.8q's archify card; React since Stage 8.3l, D420 — was
// app.d/design.js, design-tool.js and archify.js). The canvas (Canvas.tsx, its actions: a lazy chunk) is drawn into
// #design (CanvasPart.tsx, place main.end); the first chunk holds the store, the header pill and two tool cards'
// parts. Opened explicitly: the pill, /design-open [name|system] (a UI command, never sent to the model), the session
// menu's and the launcher's "Open in Design", an Archify card's and a design card's Open in Design, the file viewer's
// (an HTML preview), all designs' rows and a session's panels put back (app.d/panels.js, through bridgeCall). The open
// state is per session in this tab's memory: the canvas closes when another session opens, on login and with Back.
// The hub's hooks at the orders design.js had (the 4.0a allocation table): state 181, sessionOpen 181, sessionClose
// 181, sessionForget 61, sessionMenu 81, launcher 81, deleteConfirm 32, submit 61, fileViewer 11, toolCard 48 (the
// archify card, Open in Design in it: toolCard 49 went with it) and 51 (the design card), SSE extensions 161 / open 171,
// overlays design (login 91) and design-compare (login 92). relocalize 281 went (useT).
import { chunk } from "../../core/chunk.ts";
import { hook } from "../../core/hub.ts";
import { sse } from "../../core/sse.ts";
import { overlay } from "../../core/layers.ts";
import { hostPart, part } from "../../core/places.tsx";
import { domRender, domUnmount } from "../../core/dom-root.ts";
import { fill } from "../../core/ports.ts";
import { expose } from "../../core/test-window.ts";
import { entry } from "../../core/entries.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onForget, onOpen, onState } from "../../core/lifecycle.ts";
import { canvas, dssForget } from "../design-system/store.ts";
import { closeViewer, viewerNow } from "../viewer/store.ts";
import type { ArcItem, DsgItem } from "./Cards.tsx";
import { CanvasPart } from "./CanvasPart.tsx";
import { close, compareOff, cv, dz, forget, load, look, lookRead, openDesign, render, seen, sending, setSplit, takeSwitch } from "./store.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { page } from "../../core/page-ref.ts";
import { extEventBody, extSwitches } from "../extensions/switches.ts";
import { DESIGN_NAME_RE, designArchifyName } from "../../lib/design-first.ts";

// (Stage 8.8g2, D432: lazy parts — the components' chunks, asked for at their first mount; registered here)
const ArchifyCard = lazyPart(() => import("./Cards.tsx").then((m) => m.ArchifyCard));
const DesignToolCard = lazyPart(() => import("./Cards.tsx").then((m) => m.DesignToolCard));
// (Stage 12.1e, W9) the header pill too (its button stays hidden until it draws)
const Pill = lazyPart(() => import("./Pill.tsx").then((m) => m.Pill));

// the System view draws the canvas again and closes it (Ask Pi to scan on a phone)
canvas.render = render;
canvas.close = close;

// (Stage 8.9g, D438) the canvas at main's end (from its first open: store.ts canvasUi) and the pill before #sched-chip
// (place topbar.beforeSched: pr-watch's 10, ssh's 20, this 30; hidden until the open session shows designs)
part("main.end", CanvasPart);
hostPart("topbar.beforeSched", { tag: "button", id: "design-btn", className: "pill dsn-pill", type: "button", hidden: true }, Pill, { order: 30, props: (el) => ({ el: el as HTMLButtonElement }) });
const cur = (): string => page.currentSession() || "";

/** (Stage 8.9g) The page's opening port (App.design.open: it marks the session too), and what the e2e reads as
 *  window.__piayn.dsn / dsnClose / dsnLoad / dsnOn / openDesign (web/features/panels imports store.ts's dsnNow ...). */
fill({ designOpen: (want: unknown, sid?: string) => openDesign(sid || cur(), { ...(want && typeof want === "object" ? want : {}), mark: true }) });
expose("openDesign", openDesign);
expose("design", {
  get dsn() { return cv; },
  dsnClose: (refocus: boolean) => close(refocus),
  dsnLoad: () => load(),
  get dsnOn() { return dz.getState().on; },
  set dsnOn(v: boolean | null) { dz.setState({ on: v }); render(); },
  openDesign,
});

/** The open session's state: its design {count, rev}; the open canvas reads its list again when rev grew. */
function designState(state: { design?: { count?: unknown; rev?: unknown } } | null): void {
  const sid = cur();
  if (!sid) return;
  const s = state && state.design && typeof state.design === "object" ? { count: Number(state.design.count) || 0, rev: Number(state.design.rev) || 0 } : { count: 0, rev: 0 };
  seen.set(sid, s);
  if (cv && cv.sid === sid) {
    if (cv.rev !== undefined && s.rev !== cv.rev) void load();
    cv.rev = s.rev;
  }
  render();
  // (Stage 10.5h, D521) a check on offer: measured in this tab (a lazy chunk; it claims it first)
  const ck = state && state.design && (state.design as { check?: unknown }).check;
  if (ck) void chunk(import("./check-run.ts")).then((m) => m.runCheck(sid, ck));
}

/** The switch from a list of switches ({extensions: [{id, on}]}: an event's or GET /api/extensions'). */
function switchOf(body: any): boolean | undefined {
  const x = body && Array.isArray(body.extensions) ? body.extensions.find((e: { id?: string }) => e && e.id === "design") : null;
  return x && typeof x.on === "boolean" ? x.on : undefined;
}
let switchSeq = 0;

type CardEl = HTMLElement & { __arcHost?: HTMLElement; __dsgHost?: HTMLElement };
/** A tool card's part at the top of its body (fillTool rebuilds the body: again each time). */
function cardHost(n: CardEl, body: HTMLElement, cls: string, slot: "__arcHost" | "__dsgHost"): HTMLElement {
  let host = body.querySelector<HTMLElement>(`:scope > .${cls}`);
  if (!host) {
    if (n[slot]) domUnmount(n[slot]!); // (the body was rebuilt: its old box is gone)
    host = document.createElement("div");
    host.className = cls;
    body.prepend(host);
    n[slot] = host;
  }
  return host;
}

/** The file viewer's "Open in Design" (an HTML preview): the file as a design (an Archify diagram of this session: that diagram). */
function viewerBtn(v: { preview?: unknown } | null, head: HTMLElement | null): void {
  if (!head) return;
  let b = document.getElementById("fv-design") as HTMLButtonElement | null;
  const show = !!(v && v.preview && viewerNow() && dz.getState().on === true);
  if (!b && !show) return;
  if (!b) {
    b = document.createElement("button");
    b.className = "btn btn-outline fv-design";
    b.id = "fv-design";
    b.type = "button";
    b.onclick = () => {
      const st = viewerNow(), view = st && st.view;
      if (!st || !view) return;
      const name: string = designArchifyName(view.path);
      const want = name && view.path.includes(`/archify/${st.sid}/`) ? { archify: name } : { path: view.path };
      closeViewer();
      void openDesign(st.sid, want);
    };
    document.getElementById("fv-copy")?.before(b);
  }
  b.hidden = !show;
  b.textContent = t("design.openIn");
}

if (page.has("on")) {
  lookRead();
  setSplit(look.split, false);
  onState(181, designState);
  onOpen(181, (id: string) => { if (cv && cv.sid !== id) close(false); render(); });
  onClose(181, () => { close(false); render(); });
  onForget(61, (id: string) => { forget(String(id)); dssForget(String(id)); });
  entry("sessionMenu", 81, (menu: { item(o: object): void }, s: { id: string }) => menu.item({ act: "design", icon: "panel", label: "design.menuOpen", hidden: dz.getState().on !== true && !seen.get(String(s.id))?.count, run: (x: { id: string }) => openDesign(x.id, { mark: true }) }));
  entry("launcher", 81, (L: { act(label: string, icon: string, run: () => void, more: object): void }) => {
    const sid = cur();
    if (sid && (dz.getState().on === true || seen.get(sid)?.count)) L.act(t("design.menuOpen"), "panel", () => { page.leaveSettings(); void openDesign(sid, { mark: true }); }, { keywords: "design canvas html archify" });
  });
  hook("deleteConfirm", 32, (s: { id: string }, add: (f: () => [string, string]) => void) => { const n = seen.get(String(s.id))?.count; if (n) add(() => ["", t("design.deleteNote", { count: n })]); });
  // Send to Pi's text sent: its comments get their sent mark
  hook("submit", 61, ({ value }: { value?: unknown }) => {
    const p = sending.now;
    if (!p || cur() !== p.sid || typeof value !== "string" || !value.includes(p.body)) return false;
    sending.now = null;
    void chunk(import("./actions.ts")).then((a) => a.markSent(p));
    return false;
  });
  hook("fileViewer", 11, viewerBtn);
  hook("toolCard", 48, (n: CardEl, item: ArcItem, body: HTMLElement) => {
    if (item.name !== "archify" || !item.archify) return;
    const host = cardHost(n, body, "arc-call", "__arcHost");
    domRender(host, ArchifyCard, { host, item }); // (a root of its own in the card: web/core/dom-root.ts)
  });
  hook("toolCard", 51, (n: CardEl, item: DsgItem, body: HTMLElement) => {
    if (item.name !== "design" || !item.design) return;
    const host = cardHost(n, body, "dsg-call", "__dsgHost");
    domRender(host, DesignToolCard, { host, item });
  });
  overlay("design", () => close(false), { login: 91 });
  overlay("design-compare", () => compareOff(true), { login: 92 });
  // the "design" switch (Stage 4.0b)
  sse("extensions", (ev) => {
    const body = extEventBody(ev);
    if (!body) return;
    switchSeq++;
    takeSwitch(switchOf(body));
  }, 161);
  // a stream (re)opened: the switch as it is now (the GET the other switches share), and the open canvas's list
  sse("open", async () => {
    if (cv) void load();
    const seq = ++switchSeq;
    let r: unknown;
    try { r = await extSwitches(); } catch { return; }
    if (seq === switchSeq) takeSwitch(switchOf(r));
  }, 171);
  page.command("design-open", async (arg: unknown, sid: string) => {
    const name = String(arg || "").trim();
    if (name && !DESIGN_NAME_RE.test(name)) return () => t("design.badName");
    // (Stage 4.2d) /design-open system: the System view (a design named "system" stays in the picker)
    await openDesign(sid, name === "system" ? { system: true, mark: true } : name ? { name, mark: true } : { mark: true });
  });
}
