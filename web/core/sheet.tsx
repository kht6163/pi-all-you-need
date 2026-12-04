// A modal sheet over the app (Stage 8.2j, D418; app.js sheetFrame / sheetShow / sheetHide, Stage 5.5o): the frame the
// vanilla sheets had, drawn by React — <div class="confirm {box}" id hidden> with a .cf-backdrop and a
// <{tag} class="cf-panel {panel}" role=dialog aria-modal aria-labelledby tabIndex=-1>. The frame is always in the page
// (hidden while closed: the e2e and the CSS find it by its id); what it shows is the feature's lazy chunk, drawn only
// while it is open. While open it is a back-stack layer (Back closes the newest layer: useLayer) and #app is inert
// behind it; Esc (not while an IME composes) and Tab stay with it. Closing gives #app back (app.js syncInert) and, when
// the close said so, the focus back to where the sheet was opened from (app.js focusBack: still in the page, shown).
//   const s = sheetState();                                 // the feature's store: { open, opener, refocus }
//   openSheet(store)  /  closeSheet(store, refocus)          // app.js sheetOpener() before it opens
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { mountNow, registerIsland } from "./bridge.ts";
import type { StoreApi } from "zustand/vanilla";
import { legacy } from "./globals.ts";
import { useLayer } from "./layers.ts";

/** What a sheet's store keeps of its frame: open, where it was opened from, and whether its close gives the focus back. */
export type SheetState = { open: boolean; opener: Element | null; refocus: boolean };
export const sheetClosed = (): SheetState => ({ open: false, opener: null, refocus: false });

type Lent = {
  sheetOpener?: () => Element | null;
  focusBack?: (n: Element | null) => boolean;
  syncInert?: () => void;
};
const lent = () => legacy() as Lent;

/**
 * Opens the sheet of `store` (open already: nothing; false): the page's open:overlay overlays and the drawer close,
 * the focus's place is kept (app.js sheetOpener). True when it opened.
 */
export function openSheet<S extends SheetState>(store: StoreApi<S>, more?: Partial<S>): boolean {
  if (store.getState().open) return false;
  const opener = lent().sheetOpener?.() ?? (document.activeElement !== document.body ? document.activeElement : null);
  store.setState({ ...more, open: true, opener, refocus: false } as Partial<S>);
  return true;
}
/** Closes it (closed: nothing); `refocus`: the focus goes back to where it was opened from. */
export function closeSheet<S extends SheetState>(store: StoreApi<S>, refocus = false, more?: Partial<S>): void {
  if (!store.getState().open) return;
  store.setState({ ...more, open: false, refocus } as Partial<S>);
}

const TAB_STOPS = 'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]';

export type SheetProps = {
  /** The box's id (#cu-sheet) and classes (`confirm {box}`), the panel's classes (`cf-panel {panel}`) and tag. */
  id: string;
  box: string;
  panel: string;
  tag?: "div" | "section";
  /** The id of the element that names the dialog (aria-labelledby). */
  title: string;
  /** (Stage 8.4a) The backdrop's id (none: no id). */
  backdrop?: string;
  /** (Stage 8.4a) Closed: whether #app stays inert (a sheet that opened over another one that still shows). */
  keepInert?: () => boolean;
  /** (Stage 8.4b) data-* attributes on the box (Running now's data-tab, data-fresh); undefined: none. */
  data?: Record<string, string | undefined>;
  /** The back-stack layer's name (app.js's: "cleanup", "schedules", ...). */
  layer: string;
  state: SheetState;
  /** Back (the layer popped): close it, the focus back. */
  onBack: () => void;
  /** The backdrop pressed (none: nothing). */
  onBackdrop?: () => void;
  /** Esc in the sheet (not while an IME composes); none: onBack. */
  onEscape?: () => void;
  /** Tab's stops in the panel (a selector; shown ones only). */
  stops?: string;
  /** Other keys (after Esc and Tab). */
  onKey?: (e: KeyboardEvent<HTMLDivElement>) => void;
  children?: ReactNode;
};

/** The frame; `children` only while it is open. */
export function Sheet(p: SheetProps) {
  const { open } = p.state;
  const panel = useRef<HTMLElement | null>(null);
  const was = useRef(false);
  const latest = useRef(p.state);
  latest.current = p.state;
  const keep = useRef(p.keepInert);
  keep.current = p.keepInert;
  useLayer(open, p.layer, p.onBack);
  useLayoutEffect(() => {
    const app = document.getElementById("app");
    if (open) { if (app) app.inert = true; was.current = true; return; }
    if (!was.current) return;
    was.current = false;
    if (app) app.inert = !!keep.current?.();
    lent().syncInert?.();
    const { refocus, opener } = latest.current;
    if (refocus) {
      const back = lent().focusBack;
      if (back) back(opener);
      else if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    }
  }, [open]);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!open || e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      (p.onEscape ?? p.onBack)();
      return;
    }
    if (e.key === "Tab") {
      const stops = [...(panel.current?.querySelectorAll<HTMLElement>(p.stops ?? TAB_STOPS) ?? [])].filter((n) => n.getClientRects().length);
      if (!stops.length) return;
      const i = stops.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1]!.focus(); }
      else if (!e.shiftKey && i === stops.length - 1) { e.preventDefault(); stops[0]!.focus(); }
      return;
    }
    p.onKey?.(e);
  };
  const Tag = p.tag ?? "section";
  // in the body, as the vanilla sheets (app.d/peek.js finds the open ones under it as `body > .confirm`)
  return createPortal(
    <div className={`confirm ${p.box}`} id={p.id} hidden={!open} onKeyDown={key} {...Object.fromEntries(Object.entries(p.data ?? {}).map(([k, v]) => [`data-${k}`, v]))}>
      <div className="cf-backdrop" id={p.backdrop} onClick={() => { if (open) p.onBackdrop?.(); }} />
      <Tag ref={panel as never} className={`cf-panel ${p.panel}`} role="dialog" aria-modal="true" aria-labelledby={p.title} tabIndex={-1}>
        {open ? p.children : null}
      </Tag>
    </div>,
    document.body,
  );
}

/**
 * Registers island `name` (a sheet's always-drawn part) and mounts it (at once) in an empty <div> at the end of the body: the
 * sheet itself is portalled into the body (a page without a body, a test: registered only).
 */
export function sheetIsland(name: string, C: () => ReactNode): void {
  registerIsland(name, C);
  if (typeof document === "undefined" || !document.body) return;
  const host = document.createElement("div");
  host.dataset.island = name;
  document.body.append(host);
  // (Stage 8.4c) drawn before it returns: the frame (#x hidden) is in the page before app.js's boot shows it, so a
  // step or a part that reads it right after a load finds it
  mountNow(host, name);
}
