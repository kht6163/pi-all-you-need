// The menus' frame in the first chunk (Stage 9.1f, D442; the menus themselves were here since Stage 8.5g): the session
// menu (#session-menu in #app), the project header menu (#project-head-menu) and the project chooser (#project-menu, both
// in #sidebar) as empty hidden boxes with their ids, classes, roles and names — the e2e and the CSS find them by id —
// until ./Menus.tsx (their entries, placing, keys, layers; ./ProjectMenu.tsx) is here: fetched at the first idle after
// boot (web/core/after-boot.ts). An opening before that (web/core/menus.ts's store) shows once the chunk drew it, with
// its entries and its first one focused: never an empty menu. The chevron's click (#new-pick) is wired here.
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useT } from "../../core/i18n.ts";
import { withCss } from "../../core/css.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { chooserStore, openChooser } from "../../core/menus.ts";
import { page } from "../../core/page-ref.ts";
import { pageStores } from "../../core/stores.ts";

/** Opens the chooser with the projects as they are now (the chevron's click). */
export function openProjectMenu(): void {
  openChooser(pageStores().list.getState().projects as { id: string }[], page.newTarget() ?? null);
  if (chooserStore.getState().chooser) page.fetchProjects().catch(() => {}); // fresher state for the next opening
}

/** The boxes as ./Menus.tsx draws them closed. */
function Frames(): ReactNode {
  const t = useT();
  const app = document.getElementById("app") ?? document.body, side = document.getElementById("sidebar") ?? document.body;
  return (
    <>
      {createPortal(<div id="session-menu" className="menu glass rim" role="menu" aria-label={t("menu.label")} hidden />, app)}
      {createPortal(<div id="project-head-menu" className="menu" role="menu" aria-label={t("project.menuLabel")} hidden />, side)}
      {createPortal(<div id="project-menu" className="menu proj-menu" role="menu" aria-label={t("project.choose")} hidden />, side)}
    </>
  );
}

// (Stage 10.1b) with the rules only its entries use (the chooser's rows, the head menu's model line): out of the first stylesheet
const Menus = lazyPart(() => withCss("menus", import("./Menus.tsx")).then((m) => m.Menus), { frame: Frames, early: true });

/** Both menus and the chooser, in their places (a page without them, a test: at the body's end). */
export function MenuHost(): ReactNode {
  useEffect(() => {
    const b = document.getElementById("new-pick");
    if (b) b.onclick = () => openProjectMenu();
  }, []);
  return <Menus />;
}
