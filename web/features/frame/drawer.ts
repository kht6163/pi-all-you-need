// The sidebar's drawer and what stays out of reach (Stage 8.7i; app.js's until then, no React): below 900 px the sidebar
// is a drawer (the topbar's menu button, the scrim, Esc and Back close it), on a desktop it collapses. A closed drawer
// (off-screen) and everything behind the settings dialog are inert (out of Tab order and screen readers): one writer
// for both, so a resize while settings is open does not wake the sidebar. The drawer is the ui store's `drawer`, and a
// back-stack layer "drawer" while open. app.js's setDrawer / syncInert are one-line adapters (app.d/bridge.js lends
// them to the React parts as before: legacy().setDrawer, syncInert). The resize helpers: web/core/viewport.ts.
import { legacy } from "../../core/globals.ts";
import { close as closeMenu } from "../../core/menus.ts";
import { stores } from "../../core/store.ts";
export { followOpener, onViewportResize } from "../../core/viewport.ts";

const L = () => legacy() as Record<string, any>;
const $ = (id: string) => document.getElementById(id);
let mobile: MediaQueryList | null = null;
const isMobile = () => !!mobile?.matches;

/** The drawer opens or closes (a menu open closes with it; a closed one drops the low screen's search shape). */
export function setDrawer(open: boolean): void {
  closeMenu(false);
  if (!open) $("sidebar")?.classList.remove("side-search"); // (Stage 7.3b, D382: web/features/sidebar puts it on)
  const bs = L().backStack;
  if (open) bs?.open("drawer", () => setDrawer(false)); else bs?.close("drawer");
  stores().ui.setState({ drawer: open });
  document.body.classList.toggle("drawer-open", open);
  $("menu")?.setAttribute("aria-expanded", String(open));
  syncInert();
}

/** The sidebar inert while settings shows or a phone's drawer is closed; the chat inert while settings shows. */
export function syncInert(): void {
  const st = stores().ui.getState().page === "settings", side = $("sidebar"), main = document.querySelector<HTMLElement>(".main");
  if (side) side.inert = st || (isMobile() && !document.body.classList.contains("drawer-open"));
  if (main) main.inert = st;
}

export function openSidebar(): void { if (isMobile()) setDrawer(true); else $("app")?.classList.remove("side-collapsed"); }
export function closeSidebar(): void { if (isMobile()) setDrawer(false); else $("app")?.classList.add("side-collapsed"); }

/** The page's wiring (once, from index.ts): the buttons, the scrim, Esc, the width crossing 900 px; the drawer closed. */
export function installDrawer(): void {
  mobile = matchMedia("(max-width: 899px)");
  const menu = $("menu");
  if (menu) menu.onclick = openSidebar;
  const sc = $("side-close");
  if (sc) sc.onclick = () => { closeSidebar(); $("menu")?.focus(); };
  const scrim = $("scrim");
  if (scrim) scrim.onclick = () => setDrawer(false);
  mobile.addEventListener("change", () => setDrawer(false));
  addEventListener("keydown", (e) => {
    // preventDefault: the Esc that closes the drawer is consumed and never counts as a first Esc-Esc press
    if (e.key === "Escape" && document.body.classList.contains("drawer-open")) { e.preventDefault(); setDrawer(false); $("menu")?.focus(); }
  });
  setDrawer(false);
}
