// The Files tile's frame (Stage 3.1d; React since Stage 8.3f): the `aside#files` inside #app shows while open, stands on
// the back stack as layer "files" (Back closes it as a person's close), is a modal only on phones (aria-modal; the
// panel keeps Tab inside there), and gives the focus back to its opener when closed by a person or with the focus in
// it. Its inside (FilesPanel: the tree, the marks, Go to file) is a lazy chunk, drawn only while open.
import { lazy, Suspense, useLayoutEffect, useRef } from "react";
import { legacy } from "../../core/globals.ts";
import { useLayer } from "../../core/layers.ts";
import { useStore } from "../../core/store.ts";
import { closeFiles, files } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";

const Panel = lazy(() => chunk(withCss("files", import("./FilesPanel.tsx"))));
/** Phones: a full-screen sheet (web/features/files/files.css). */
export const filesPhone = () => typeof matchMedia === "function" && matchMedia("(max-width: 599px)").matches;

export function FilesHost({ host }: { host: HTMLElement }) {
  const open = useStore(files, (s) => s.open);
  const was = useRef(false);
  useLayer(open, "files", () => closeFiles(true));
  useLayoutEffect(() => {
    host.hidden = !open;
    if (open) { host.setAttribute("aria-modal", String(filesPhone())); was.current = true; return; }
    if (!was.current) return;
    was.current = false;
    const { back, opener } = files.getState();
    if (!back) return;
    const focusBack = (legacy() as { focusBack?: (n: Element | null) => boolean }).focusBack;
    if (focusBack) focusBack(opener);
    else if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  }, [host, open]);
  return open ? <Suspense fallback={null}><Panel host={host} /></Suspense> : null;
}
