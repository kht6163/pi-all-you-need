// A modal drawn into its own place in index.html (Stage 8.3d; the file viewer, the Changes view): <div id class="confirm
// …" hidden> stays in the page where it was, because same-z-index modals stack in page order (#changes under #confirm,
// which opens over it for Revert; #viewer over both). React mounts into that element (the host) and draws its inside;
// this hook is the frame's behaviour the vanilla modals had: the host's `hidden`, a back-stack layer while open (Back
// closes the newest: useLayer), #app inert behind it, Esc (not while an IME composes) closes, Tab and Shift+Tab step
// through the panel's stops in a ring, and closing gives the focus back to the opener (app.js focusBack). #app stays
// inert while another modal is still open under it (the viewer opened from the Changes view). D418's Sheet portals into
// the body's end instead: for a modal whose place in the page order does not matter.
import { useEffect, useLayoutEffect, useRef } from "react";
import { useLayer } from "./layers.ts";
import { page } from "./page-ref.ts";

/**
 * (Stage 8.8t) The page's modals: the frame's hosts (web/core/Shell.tsx: #picker, #changes, #confirm, #ctx-dialog,
 * #viewer, in #root) and the sheets in the body's end (web/core/sheet.tsx, the launcher, peek).
 */
export const MODALS = "body > .confirm, #root > .confirm";
/** The open ones. */
export const OPEN_MODALS = "body > .confirm:not([hidden]), #root > .confirm:not([hidden])";

/** The panel's focus stops in order (shown, enabled, in the Tab order). */
export function tabStops(panel: Element | null): HTMLElement[] {
  if (!panel) return [];
  return [...panel.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [tabindex]")]
    .filter((x) => !(x as HTMLButtonElement).disabled && !x.closest("[hidden]") && x.tabIndex >= 0 && x.getClientRects().length > 0);
}

export type HostModal = {
  open: boolean;
  /** The back-stack layer's name ("viewer", "changes"). */
  layer: string;
  /** Closes it (Back, Esc, the page's occasions call the store's close). */
  close: () => void;
  /** Where it was opened from: the focus goes back there on close. */
  opener: Element | null;
  /** The panel (the Tab ring's stops). */
  panel: () => Element | null;
  /** Other keys in the modal (after Esc and Tab). */
  onKey?: (e: KeyboardEvent) => void;
  /**
   * "drawn": the host shows only once its inside has drawn (revealHost, from the lazy panel's first layout effect), so
   * the page never shows an empty frame (the e2e reads #fv-body as soon as #viewer shows). Default: when open.
   */
  reveal?: "open" | "drawn";
};

/** The lazy inside of a modal with reveal "drawn" has drawn: its host shows (call before focusing in it). */
export function revealHost(inside: Element | null): void {
  const host = inside?.closest(MODALS) as HTMLElement | null;
  if (host) host.hidden = false;
}

export function useHostModal(host: HTMLElement | null, o: HostModal): void {
  const latest = useRef(o);
  latest.current = o;
  const was = useRef(false);
  useLayer(o.open, o.layer, o.close);
  useLayoutEffect(() => {
    if (!host) return;
    if (!o.open || latest.current.reveal !== "drawn") host.hidden = !o.open;
    const app = document.getElementById("app");
    if (o.open) { if (app) app.inert = true; was.current = true; return; }
    if (!was.current) return;
    was.current = false;
    const other = [...document.querySelectorAll(OPEN_MODALS)].some((n) => n !== host);
    if (app) app.inert = other;
    page.syncInert();
    const opener = latest.current.opener;
    if (page.has("focusBack")) page.focusBack(opener);
    else if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  }, [host, o.open]);
  useEffect(() => {
    if (!host) return;
    const key = (e: KeyboardEvent) => {
      const cur = latest.current;
      if (!cur.open) return;
      if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); cur.close(); return; }
      if (e.key === "Tab") {
        const stops = tabStops(cur.panel());
        if (!stops.length) return;
        const i = stops.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]!.focus();
        return;
      }
      cur.onKey?.(e);
    };
    host.addEventListener("keydown", key);
    return () => host.removeEventListener("keydown", key);
  }, [host]);
}
