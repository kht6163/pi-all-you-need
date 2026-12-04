// The project chooser (Stage 8.5i; was app.js openProjectMenu / closeProjectMenu / placeProjectMenu / followProjectMenu,
// Stage 2.4b, 5.5t, 6.8h, 6.8i, 7.1b): #project-menu, a portal into #sidebar (its place in index.html: inert with a closed
// drawer), always in the page and hidden while closed. A row per project (a click starts a session there; an unavailable
// one says why and does nothing; the target has a check; one with a session on its way is aria-busy), "Own git worktree"
// (a checkbox item: a click toggles it and keeps the menu open, remembered in this browser) and "Add project…" (the
// folder picker). Under the New row, at least 260 px wide; ↑ ↓ Home End move, Esc and Tab close it with the focus on the
// chevron (app.js menuKeys); a pointer down outside, a list scroll or a resize close it (on a touch screen the scroll and
// the keyboard move it under the New row again: D378). A back-stack layer "project-menu"; a language switch closes it.
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { legacy, pageLib } from "../../core/globals.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { useLayer } from "../../core/layers.ts";
import { chooserStore, closeChooser, openChooser } from "../../core/menus.ts";
import { pageStores } from "../../core/stores.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";

type Project = { id: string; name?: string; path?: string; display?: string; available?: boolean; [k: string]: unknown };
type Lent = {
  menuKeys?: (e: Event, items: HTMLElement[], close: (refocus: boolean) => void) => void;
  placeUnder?: (m: HTMLElement, r: DOMRect, align: string, w?: number, h?: number) => void;
  followOpener?: (btn: Element | null, place: () => void, close: () => void) => void;
  onViewportResize?: (fn: () => void, keyboard?: () => void) => void;
  coarse?: () => boolean;
  newTarget?: () => string | null; newSession?: (pid: string) => void; newBusy?: (pid: string) => boolean; syncNewTarget?: () => void;
  setDrawer?: (open: boolean) => void; openPicker?: (mode: string) => void; fetchProjects?: () => Promise<void>;
};
const L = () => legacy() as Lent;
const lib = () => pageLib() as { projectLabel: (p: Project) => string; projectColor: (p: Project) => string; projectReasonText: (p: Project) => string };
const ITEMS = '[role="menuitem"], [role="menuitemcheckbox"]';
const items = (box: Element | null) => (box ? [...box.querySelectorAll<HTMLElement>(ITEMS)] : []);

/** Opens the chooser with the projects as they are now (the chevron's click). */
export function openProjectMenu(): void {
  openChooser(pageStores().list.getState().projects as Project[], L().newTarget?.() ?? null);
  if (chooserStore.getState().chooser) L().fetchProjects?.().catch(() => {}); // fresher state for the next opening
}

/** Under the New row, at least 260 px wide (inside the window's margins). */
function place(box: HTMLElement): void {
  const row = document.getElementById("new-pick")?.closest(".new-row");
  if (!row) return;
  const r = row.getBoundingClientRect(), w = Math.min(Math.max(r.width, 260), innerWidth - 16), h = box.offsetHeight;
  box.style.width = `${w}px`;
  L().placeUnder?.(box, r, "left", w, h);
}
/** (D378) On a touch screen, after the keyboard moved or the list scrolled: under the New row again, or closed once out of sight. */
function follow(): void {
  const box = document.getElementById("project-menu");
  if (!chooserStore.getState().chooser || !box) return;
  L().followOpener?.(document.getElementById("new-pick"), () => place(box), () => closeChooser(false));
}

let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  addEventListener("pointerdown", (e) => {
    if (!chooserStore.getState().chooser) return;
    const n = e.target as Node, box = document.getElementById("project-menu"), pick = document.getElementById("new-pick");
    if ((box && box.contains(n)) || (pick && pick.contains(n))) return;
    closeChooser(false);
  }, true);
  document.getElementById("sessions")?.addEventListener("scroll", () => { if (!chooserStore.getState().chooser) return; if (L().coarse?.()) follow(); else closeChooser(false); }, { passive: true });
  L().onViewportResize?.(() => closeChooser(false), follow);
}

const PathTail = ({ cls, text }: { cls: string; text: string }) => <span className={`${cls} path-tail`}><bdi dir="ltr">{text}</bdi></span>;

export function ProjectMenu(): ReactNode {
  const t = useT();
  const loc = useLocale();
  const c = useStore(chooserStore, (s) => s.chooser);
  const own = useStore(pageStores().ui, (s) => !!(s as { ownWorktree?: boolean }).ownWorktree);
  const ref = useRef<HTMLDivElement>(null);
  const focused = useRef(0);
  useEffect(listen, []);
  useEffect(() => {
    const b = document.getElementById("new-pick");
    if (b) b.onclick = () => openProjectMenu();
  }, []);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } closeChooser(false); }, [loc]); // (rebuilt with the new texts when opened again)
  useLayer(!!c, "project-menu", () => closeChooser(false));
  useLayoutEffect(() => {
    const box = ref.current;
    if (!c || !box) return;
    place(box);
    if (focused.current === c.n) return;
    focused.current = c.n;
    const all = items(box);
    (all.find((b) => b.dataset.project === c.target) || all[0])?.focus();
  }, [c]);
  const key = (e: KeyboardEvent<HTMLDivElement>) => L().menuKeys?.(e.nativeEvent, items(ref.current), (refocus) => closeChooser(refocus));
  const click = (e: MouseEvent<HTMLDivElement>) => {
    const b = (e.target as Element).closest<HTMLElement>(ITEMS);
    if (!b || b.getAttribute("aria-disabled") === "true") return;
    if (b.dataset.act === "worktree") {
      const on = !pageStores().ui.getState().ownWorktree;
      pageStores().ui.setState({ ownWorktree: on } as never);
      try { localStorage.setItem("piayn.ownWorktree", on ? "1" : "0"); } catch {}
      L().syncNewTarget?.();
      return;
    }
    if (b.dataset.act === "add") { closeChooser(false); L().setDrawer?.(false); L().openPicker?.("new"); return; }
    if (b.dataset.project) L().newSession?.(b.dataset.project);
  };
  const side = document.getElementById("sidebar") ?? document.body;
  const ps = (c?.projects ?? []) as Project[];
  return createPortal(
    <div id="project-menu" className="menu proj-menu" role="menu" aria-label={t("project.choose")} hidden={!c} ref={ref} onKeyDown={key} onClick={click}>
      {c ? (
        <>
          {ps.map((p) => {
            const name = lib().projectLabel(p), down = p.available === false;
            return (
              <button key={p.id} type="button" className="proj-opt" role="menuitem" data-project={p.id} aria-disabled={down ? "true" : undefined} aria-busy={L().newBusy?.(p.id) ? "true" : undefined}
                title={down ? t("project.unavailable", { reason: lib().projectReasonText(p) }) : t("project.newSession", { name })}>
                <span className="proj-sq" data-color={lib().projectColor(p)} aria-hidden="true" />
                <span className="proj-opt-text"><span className="proj-opt-name">{name}</span><PathTail cls="proj-opt-path" text={String(p.display || p.path || "")} /></span>
                {down ? <Icon name="triangle-alert" cls="proj-warn" /> : p.id === c.target ? <Icon name="check" cls="proj-opt-check" /> : null}
              </button>
            );
          })}
          {ps.length ? <div className="menu-sep" /> : null}
          <button type="button" className="wt-opt" role="menuitemcheckbox" aria-checked={own} data-act="worktree" title={t("worktree.optionHint")}>
            <span className="wt-box"><Icon name="check" /></span><span>{t("worktree.option")}</span>
          </button>
          <button type="button" role="menuitem" data-act="add"><Icon name="folder-plus" /><span>{t("project.add")}</span></button>
        </>
      ) : null}
    </div>,
    side,
  );
}
