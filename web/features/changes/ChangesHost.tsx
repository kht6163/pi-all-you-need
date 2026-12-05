// The Changes view's frame (Stage 2.5a; React since Stage 8.3e): drawn into index.html's #changes (before #confirm and
// #viewer in the page, so Revert's confirmation and the viewer open over it), the frame's behaviour from useHostModal
// (layer "changes", #app inert, Esc, the Tab ring, the focus back); its inside (ChangesPanel) a lazy chunk, drawn only
// while open. Backspace (not in a field) goes from a file's diff back to the list. And the header button (#changes-btn):
// shown with a session open, its badge the count of that session's changed files.
import { lazy, Suspense, useLayoutEffect } from "react";
import { useHostModal } from "../../core/host-modal.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { backToChangeList, changes, closeChanges, openChanges } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { withHighlight } from "../../core/highlight.ts";
import { iconHref } from "../../core/icons.ts";

const Panel = lazy(() => chunk(import("./ChangesPanel.tsx")).then(withHighlight)); // (Stage 9.1h) drawn once the grammars are here

export function ChangesHost({ host }: { host: HTMLElement }) {
  const open = useStore(changes, (s) => s.open);
  const opener = useStore(changes, (s) => s.opener);
  useHostModal(host, {
    open, opener, layer: "changes", close: closeChanges, reveal: "drawn",
    panel: () => host.querySelector("#ch-panel"),
    onKey: (e) => {
      const n = e.target as HTMLElement;
      if (e.key === "Backspace" && changes.getState().file && !/^(INPUT|TEXTAREA)$/.test(n.tagName)) { e.preventDefault(); backToChangeList(); }
    },
  });
  return open ? <Suspense fallback={null}><Panel /></Suspense> : null;
}

/** The header button's inside (its own element stays index.html's): the icon and the badge; its label and `hidden`. */
export function ChangesButton({ host }: { host: HTMLButtonElement }) {
  const t = useT();
  const current = useStore(changes, (s) => s.current);
  const n = useStore(changes, (s) => (s.current ? s.counts[s.current] || 0 : 0));
  const label = n ? t("changes.openCount", { count: n }) : t("changes.open");
  useLayoutEffect(() => {
    host.hidden = !current;
    if (host.title !== label) { host.title = label; host.setAttribute("aria-label", label); }
  }, [host, current, label]);
  useLayoutEffect(() => {
    const click = () => openChanges();
    host.addEventListener("click", click);
    return () => host.removeEventListener("click", click);
  }, [host]);
  return (
    <>
      <svg className="i" aria-hidden="true"><use href={iconHref("file-diff")} /></svg>{/* (no ui/controls here: this is the first chunk) */}
      <span id="changes-count" className="changes-count" hidden={!n}>{n > 99 ? "99+" : n ? String(n) : ""}</span>
    </>
  );
}
