// Design mode (Stage 4.0b–4.0f, D189; 4.0e's card; Stage 3.8q's archify card; React since Stage 8.3l, D420 — was
// app.d/design.js, design-tool.js and archify.js). The canvas (Canvas.tsx, its actions: a lazy chunk) is the island
// "design:canvas" in #design (store.ts makes it); the first chunk holds the store, the header pill and two tool cards'
// parts. Opened explicitly: the pill, /design-open [name|system] (a UI command, never sent to the model), the session
// menu's and the launcher's "Open in Design", an Archify card's and a design card's Open in Design, the file viewer's
// (an HTML preview), all designs' rows and a session's panels put back (app.d/panels.js, through bridgeCall). The open
// state is per session in this tab's memory: the canvas closes when another session opens, on login and with Back.
// The hub's hooks at the orders design.js had (the 4.0a allocation table): state 181, sessionOpen 181, sessionClose
// 181, sessionForget 61, sessionMenu 81, launcher 81, deleteConfirm 32, submit 61, fileViewer 11, toolCard 48 (the
// archify card, Open in Design in it: toolCard 49 went with it) and 51 (the design card), SSE extensions 161 / open 171,
// overlays design (login 91) and design-compare (login 92). relocalize 281 went (useT).
import { createElement, lazy, Suspense } from "react";
import { hook, mount, overlay, provide, registerIsland, sse, unmount } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onForget, onOpen, onState } from "../../core/lifecycle.ts";
import { canvas, dssForget } from "../design-system/store.ts";
import { closeViewer, viewerNow } from "../viewer/store.ts";
import type { ArcItem, DsgItem } from "./Cards.tsx";
import { Pill } from "./Pill.tsx";
import { close, compareOff, cv, dz, forget, lib, load, look, lookRead, memOf, openDesign, render, seen, sending, setSplit, takeSwitch } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { lazyPart } from "../../core/lazy-part.tsx";

// (Stage 8.8g2, D432: lazy parts — the components' chunks, asked for at their first mount; registered here)
const ArchifyCard = lazyPart(() => import("./Cards.tsx").then((m) => m.ArchifyCard));
const DesignToolCard = lazyPart(() => import("./Cards.tsx").then((m) => m.DesignToolCard));

// the System view draws the canvas again and closes it (Ask Pi to scan on a phone)
canvas.render = render;
canvas.close = close;

const Canvas = lazy(() => chunk(withCss("design", import("./Canvas.tsx"))));
registerIsland("design:canvas", (p: { box: HTMLElement; grip: HTMLElement }) => createElement(Suspense, { fallback: null }, createElement(Canvas, p)));
registerIsland("design:pill", Pill);
registerIsland("archify:card", ArchifyCard);
registerIsland("design:toolCard", DesignToolCard);

type Lent = {
  on?: unknown; currentSession?: () => string; leaveSettings?: () => void; extEventBody?: (ev: unknown) => any; extSwitches?: () => Promise<unknown>;
  command?: (name: string, run: (arg: unknown, sid: string) => unknown) => void;
};
const lent = () => legacy() as Lent;
const cur = (): string => lent().currentSession?.() || "";

/** What other parts call: the opening function (App.design.open: it marks the session too), the canvas for
 *  app.d/panels.js, and what the e2e reads as window.__piayn.dsn / dsnClose / dsnLoad / dsnOn / openDesign. */
provide("openDesign", openDesign);
provide("designOpen", (want: unknown, sid?: string) => openDesign(sid || cur(), { ...(want && typeof want === "object" ? want : {}), mark: true }));
provide("dsnNow", () => (cv ? { sid: cv.sid, sys: memOf(cv.sid).sys } : null));
provide("dsnSwitch", () => dz.getState().on);
provide("dsnSeenOf", (sid: string) => seen.get(String(sid)));
provide("design", {
  get dsn() { return cv; },
  dsnClose: (refocus: boolean) => close(refocus),
  dsnLoad: () => load(),
  get dsnOn() { return dz.getState().on; },
  set dsnOn(v: boolean | null) { dz.setState({ on: v }); render(); },
  openDesign,
});

/** The pill, made once before #sched-chip (docs/coding-rules.md §3: new header pills before it). */
function pill(): void {
  if (document.getElementById("design-btn")) return;
  const sched = document.getElementById("sched-chip");
  if (!sched) return;
  const b = document.createElement("button");
  b.id = "design-btn";
  b.className = "pill dsn-pill";
  b.type = "button";
  b.hidden = true;
  sched.before(b);
  mount(b, "design:pill", { el: b });
}

/** The open session's state: its design {count, rev}; the open canvas reads its list again when rev grew. */
function designState(state: { design?: { count?: unknown; rev?: unknown } } | null): void {
  const sid = cur();
  if (!sid) return;
  pill();
  const s = state && state.design && typeof state.design === "object" ? { count: Number(state.design.count) || 0, rev: Number(state.design.rev) || 0 } : { count: 0, rev: 0 };
  seen.set(sid, s);
  if (cv && cv.sid === sid) {
    if (cv.rev !== undefined && s.rev !== cv.rev) void load();
    cv.rev = s.rev;
  }
  render();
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
    if (n[slot]) unmount(n[slot]!); // (the body was rebuilt: its old box is gone)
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
      const name: string = lib().designArchifyName(view.path);
      const want = name && view.path.includes(`/archify/${st.sid}/`) ? { archify: name } : { path: view.path };
      closeViewer();
      void openDesign(st.sid, want);
    };
    document.getElementById("fv-copy")?.before(b);
  }
  b.hidden = !show;
  b.textContent = t("design.openIn");
}

if (lent().on) {
  lookRead();
  setSplit(look.split, false);
  onState(181, designState);
  onOpen(181, (id: string) => { pill(); if (cv && cv.sid !== id) close(false); render(); });
  onClose(181, () => { close(false); render(); });
  onForget(61, (id: string) => { forget(String(id)); dssForget(String(id)); });
  entry("sessionMenu", 81, (menu: { item(o: object): void }, s: { id: string }) => menu.item({ act: "design", icon: "panel", label: "design.menuOpen", hidden: dz.getState().on !== true && !seen.get(String(s.id))?.count, run: (x: { id: string }) => openDesign(x.id, { mark: true }) }));
  entry("launcher", 81, (L: { act(label: string, icon: string, run: () => void, more: object): void }) => {
    const sid = cur();
    if (sid && (dz.getState().on === true || seen.get(sid)?.count)) L.act(t("design.menuOpen"), "panel", () => { lent().leaveSettings?.(); void openDesign(sid, { mark: true }); }, { keywords: "design canvas html archify" });
  });
  hook("deleteConfirm", 32, (s: { id: string }, add: (f: () => [string, string]) => void) => { const n = seen.get(String(s.id))?.count; if (n) add(() => ["", t("design.deleteNote", { count: n })]); });
  // Send to Pi's text sent: its comments get their sent mark
  hook("submit", 61, ({ value }: { value?: unknown }) => {
    const p = sending.now;
    if (!p || cur() !== p.sid || typeof value !== "string" || !value.includes(p.body)) return false;
    sending.now = null;
    void import("./actions.ts").then((a) => a.markSent(p));
    return false;
  });
  hook("fileViewer", 11, viewerBtn);
  hook("toolCard", 48, (n: CardEl, item: ArcItem, body: HTMLElement) => {
    if (item.name !== "archify" || !item.archify) return;
    const host = cardHost(n, body, "arc-call", "__arcHost");
    mount(host, "archify:card", { host, item });
  });
  hook("toolCard", 51, (n: CardEl, item: DsgItem, body: HTMLElement) => {
    if (item.name !== "design" || !item.design) return;
    const host = cardHost(n, body, "dsg-call", "__dsgHost");
    mount(host, "design:toolCard", { host, item });
  });
  overlay("design", () => close(false), { login: 91 });
  overlay("design-compare", () => compareOff(true), { login: 92 });
  // the "design" switch (Stage 4.0b)
  sse("extensions", (ev) => {
    const body = lent().extEventBody?.(ev);
    if (!body) return;
    switchSeq++;
    takeSwitch(switchOf(body));
  }, 161);
  // a stream (re)opened: the switch as it is now (the GET the other switches share), and the open canvas's list
  sse("open", async () => {
    if (cv) void load();
    const seq = ++switchSeq;
    let r: unknown;
    try { r = await lent().extSwitches?.(); } catch { return; }
    if (seq === switchSeq) takeSwitch(switchOf(r));
  }, 171);
  lent().command?.("design-open", async (arg: unknown, sid: string) => {
    const name = String(arg || "").trim();
    if (name && !lib().DESIGN_NAME_RE.test(name)) return () => t("design.badName");
    // (Stage 4.2d) /design-open system: the System view (a design named "system" stays in the picker)
    await openDesign(sid, name === "system" ? { system: true, mark: true } : name ? { name, mark: true } : { mark: true });
  });
}
