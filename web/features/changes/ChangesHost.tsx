// The Changes view's marks in the frame (Stage 2.5a; React since Stage 8.3e; #aside's tab since Stage 9.9b, D465): the
// view is #aside's tab "changes" (./ChangesPanel.tsx, its body: a lazy chunk), beside the chat — no modal, #app never
// inert, Esc and the focus back are #aside's. index.html's #changes stays as the view's open mark (hidden while closed;
// shown once the tab has drawn) — no longer a modal host: its "confirm" class goes (the modals' selectors, web/core/
// host-modal.ts MODALS, then never count it) — and the back stack's layer "changes" stands while it is open (Back closes
// it). And the header button (#changes-btn): shown with a session open, its badge the count of that session's files.
import { useLayoutEffect } from "react";
import { useLayer } from "../../core/layers.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { changes, closeChanges, openChanges } from "./store.ts";
import { iconHref } from "../../core/icons.ts";

export function ChangesHost({ host }: { host: HTMLElement }) {
  const open = useStore(changes, (s) => s.open);
  useLayer(open, "changes", closeChanges);
  useLayoutEffect(() => { host.classList.remove("confirm"); }, [host]);
  useLayoutEffect(() => { if (!open) host.hidden = true; }, [host, open]);
  return null;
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
