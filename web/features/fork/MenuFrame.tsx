// The fork menu's frame in the first chunk (Stage 9.1f, D442): #fork-menu in #app, empty and hidden, until
// ./ForkMenu.tsx (a lazy chunk, fetched at the first idle after boot) draws it; a menu opened before that shows once
// the chunk drew it, with its entries.
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useT } from "../../core/i18n.ts";
import { lazyPart } from "../../core/lazy-part.tsx";

function Frame(): ReactNode {
  const t = useT();
  return createPortal(<div id="fork-menu" className="menu fork-menu" role="menu" aria-label={t("fork.menu")} hidden />, document.getElementById("app") ?? document.body);
}

export const ForkMenuHost = lazyPart(() => import("./ForkMenu.tsx").then((m) => m.ForkMenuHost), { frame: Frame, early: true });
