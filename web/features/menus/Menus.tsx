// The session menu and the project header menu (Stage 8.5g; was app.js fillMenu / openMenu / openHeadMenu, Stage 3.0o,
// 3.3e, 4.1f, 7.1b): drawn from web/core/menus.ts's store. Each is a portal into the element that held it in index.html
// (#session-menu in #app: inert behind a modal; #project-head-menu in #sidebar: inert while the phone drawer is closed),
// always in the page (hidden while closed: the e2e and the CSS find it by its id). Arrow keys / Home / End move among the
// shown entries, Esc and Tab close it with the focus back on its opener (web/ui/menu-keys.ts menuKeys); a
// pointer down outside closes it; a list scroll and a resize close it, or on a touch screen move it to its opener again
// (app.js followOpener, onViewportResize: D378). While open it is a back-stack layer ("session-menu", "head-menu").
// (Stage 9.1f, D442) A lazy chunk (with ./ProjectMenu.tsx): ./MenuHost.tsx draws the boxes' empty hidden frames until it
// is here (fetched at the first idle after boot); a menu opened before shows once this drew it, with its entries.
// (Stage 10.1b, D473; sheet s5) The session menu is a glass (no glass among #app's ancestors); the head menu is not: it
// is in #sidebar, the desktop's glass (a backdrop root: glass on glass).
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { MenuEntry, MenuItem } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { useLayer } from "../../core/layers.ts";
import { close, isHidden, menuStore, openMenu, type MenuKind, type OpenMenu } from "../../core/menus.ts";
import { useStore } from "../../core/store.ts";
import { menuKeys, placeUnder } from "../../ui/menu-keys.ts";
import { ProjectMenu } from "./ProjectMenu.tsx";
import { iconHref } from "../../core/icons.ts";


const ID: Record<MenuKind, string> = { session: "session-menu", head: "project-head-menu", env: "new-env-menu" };
const LAYER: Record<MenuKind, string> = { session: "session-menu", head: "head-menu", env: "env-menu" };
/** Where its opener was when it was placed at a point (followMenus moves the point with it). */
let atBtn: { x: number; y: number } | null = null;

/** The menu's shown entries (the arrow keys skip a hidden one). */
const shownItems = (box: HTMLElement): HTMLElement[] => [...box.querySelectorAll<HTMLElement>("button")].filter((b) => !b.hidden);

/**
 * Menu `box` next to its opener: under it (above when there is no room below, inside the viewport), or at the point it
 * was opened at, to the left of it when there is no room right of it and above it when none below. offsetWidth /
 * offsetHeight: the unscaled size (pi-pocket ab336ff: a size read during an opening animation is a little short).
 */
function place(box: HTMLElement, m: OpenMenu): void {
  const w = box.offsetWidth, h = box.offsetHeight, btn = m.button;
  if (!m.at) { if (btn) placeUnder(box, btn.getBoundingClientRect(), "right", w, h); return; }
  if (btn) { const r = btn.getBoundingClientRect(); atBtn = { x: r.left, y: r.top }; }
  box.style.left = `${Math.max(8, Math.min(m.at.x + w + 8 > innerWidth ? m.at.x - w : m.at.x, innerWidth - w - 8))}px`;
  box.style.top = `${Math.max(8, Math.min(m.at.y + h + 8 > innerHeight ? m.at.y - h : m.at.y, innerHeight - h - 8))}px`;
}

/** (Stage 7.1b, D378) On a touch screen, after the keyboard moved or the list scrolled: next to its opener again, or closed once it is out of sight. */
function follow(): void {
  const m = openMenu();
  const box = m && document.getElementById(ID[m.kind]);
  if (!m || !box) return;
  page.followOpener(m.button, () => {
    const cur = openMenu();
    if (cur !== m) return;
    if (m.at && atBtn && m.button) {
      const r = m.button.getBoundingClientRect();
      menuStore.setState({ menu: { ...m, at: { x: m.at.x + r.left - atBtn.x, y: m.at.y + r.top - atBtn.y } } });
    } else place(box, m);
  }, () => close(false));
}

function Box({ kind, label, target }: { kind: MenuKind; label: string; target: Element }): ReactNode {
  const t = useT();
  const menu = useStore(menuStore, (s) => s.menu);
  const m = menu && menu.kind === kind ? menu : null;
  const ref = useRef<HTMLDivElement>(null);
  const focused = useRef(0);
  useLayer(!!m, LAYER[kind], () => close(false));
  useLayoutEffect(() => {
    const box = ref.current;
    if (!m || !box) return;
    place(box, m);
    const items = shownItems(box);
    if (focused.current !== m.n) { focused.current = m.n; items[0]?.focus(); return; }
    // (an entry that hid under the focus hands it to the first one: push's, once its switch is known)
    const a = document.activeElement as HTMLElement | null;
    if (a && box.contains(a) && a.hidden) items[0]?.focus();
  }, [m]);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const box = ref.current;
    if (box) menuKeys(e.nativeEvent, shownItems(box), (refocus) => close(refocus));
  };
  const click = (e: MouseEvent<HTMLDivElement>) => {
    const b = (e.target as Element).closest<HTMLElement>("button[data-act]");
    const cur = openMenu();
    if (!b || !cur || cur.kind !== kind) return;
    if (kind === "head" && b.getAttribute("aria-disabled") === "true") return;
    const r = cur.entries.find((x) => !("sep" in x) && x.act === b.dataset.act) as MenuItem | undefined;
    const row = kind === "session" && cur.button ? cur.button.closest(".s-row") ?? undefined : undefined;
    // (rename focuses its own input; the head menu's opener gets the focus back for settings and the confirmation)
    close(kind === "head" ? true : !r || r.refocus);
    if (r) r.run(cur.arg, row);
  };
  const items = m ? m.entries.map((e: MenuEntry, i) => ("sep" in e
    ? <div key={`sep${i}`} className="menu-sep" role="separator" />
    : (
      <button key={e.act} type="button" role="menuitem" data-act={e.act} className={e.cls} hidden={isHidden(m, e)}>
        <svg className="i"><use href={iconHref(e.icon)} /></svg>
        <span className={e.labelClass}>{e.label ? t(e.label) : e.text}</span>
      </button>
    ))) : null;
  // (Stage 12.5g) the session menu's glass does not scroll: its rim (.rim::before, absolute inset:0) would scroll up with
  // the entries and end above the last ones; they scroll in .menu-scroll (role none: the menuitems stay the menu's own)
  return createPortal(
    <div id={ID[kind]} className={kind === "session" ? "menu glass rim" : "menu"} role="menu" aria-label={t(label)} hidden={!m} ref={ref} onKeyDown={key} onClick={click}>
      {kind === "session" && items ? <div className="menu-scroll" role="none">{items}</div> : items}
    </div>,
    target,
  );
}

let listening = false;
/** The page's listeners, once: a pointer down outside, the list's scroll, a resize. */
function listen(): void {
  if (listening) return;
  listening = true;
  addEventListener("pointerdown", (e) => {
    const m = openMenu();
    if (!m) return;
    const box = document.getElementById(ID[m.kind]), n = e.target as Node;
    if (box && box.contains(n)) return;
    if (m.button && (n === m.button || m.button.contains(n))) return;
    close(false);
  }, true);
  document.getElementById("sessions")?.addEventListener("scroll", () => { if (!openMenu()) return; if (page.coarse()) follow(); else close(false); }, { passive: true });
  page.onViewportResize(() => close(false), follow);
}

/**
 * Both menus and the project chooser, in their places (a page without them, a test: at the body's end). (Stage 12.4m,
 * D638) The env menu (a new session in a project that asks: This folder / New worktree / Worktree settings…) at the
 * body's end: over the phone's drawer when the sidebar's + opened it, under New session when no button did.
 */
export function Menus(): ReactNode {
  useEffect(listen, []);
  const app = document.getElementById("app") ?? document.body, side = document.getElementById("sidebar") ?? document.body;
  return (
    <>
      <Box kind="session" label="menu.label" target={app} />
      <Box kind="head" label="project.menuLabel" target={side} />
      <Box kind="env" label="home.env" target={document.body} />
      <ProjectMenu />
    </>
  );
}
