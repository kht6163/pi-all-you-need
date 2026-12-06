// The launcher, the shortcuts list and the home menu's button (Stage 8.5h; were app.d/launcher.js and home-menu.js, Stage
// 2.5u, 4.7s, D231; the launcher after pi-pocket's (MIT)). The launcher: one box over everything (#launcher, a modal like
// #confirm: #app inert behind it, a back-stack layer, the focus back to its opener on close, else the composer); its rows
// ranked by lib rankLauncher, the matched letters marked; ↑ ↓ (round), PageUp / PageDown (8), Enter runs, Esc / the
// backdrop close it (Esc goes no further: no Esc-Esc stop, settings stay), Tab stays in the field; the pointer picks a row
// as it moves over it and a click runs it. The shortcuts list (#keys): lib SHORTCUTS with the keys of this platform;
// Esc, the backdrop and Done close it. The home menu (#home-menu): the top bar's ⋯ that opens the launcher, shown by CSS
// only while no session is open. (Stage 8.8g3, D432) The frames here are in the first chunk; the launcher's field, rows
// and foot and the shortcuts list's groups are LauncherBody.tsx, a lazy part (its chunk asked for when this module loads).
// (Stage 10.1b, D473; sheet s5 .pal, F31) The launcher's panel is a glass (the composer's tint) over no scrim; the
// shortcuts list stays an opaque dialog (a content layer).
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { useLayer } from "../../core/layers.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { closeKeys, closeLauncher, isMac, keys, ln, openLauncher, pick, relabel, runRow } from "./store.ts";

// (Stage 10.1b) with its own rules (the shortcuts list's, the rows only it draws): out of the first stylesheet
const body = chunk(withCss("launcher", import("./LauncherBody.tsx")));
const LnBody = lazyPart(() => body.then((m) => m.LnBody));
const KeysBody = lazyPart(() => body.then((m) => m.KeysBody));
/** "⌘K" or "Ctrl K": the launcher's keys on this platform. */
export const launchKeys = () => (isMac ? "⌘K" : "Ctrl K");

/** #app inert while `open`; closed: given back (syncInert) and the focus to `back()`. */
function useModal(open: boolean, onOpen: () => void, back: () => void): void {
  const was = useRef(false);
  const latest = useRef({ onOpen, back });
  latest.current = { onOpen, back };
  useLayoutEffect(() => {
    const app = document.getElementById("app");
    if (open) { if (!was.current) { was.current = true; if (app) app.inert = true; latest.current.onOpen(); } return; }
    if (!was.current) return;
    was.current = false;
    if (app) app.inert = false;
    page.syncInert();
    latest.current.back();
  }, [open]);
}

function Launcher(): ReactNode {
  const t = useT();
  const loc = useLocale();
  const s = useStore(ln, (x) => x);
  const q = useRef<HTMLInputElement>(null), list = useRef<HTMLUListElement>(null);
  useLayer(s.open, "launcher", () => closeLauncher(true));
  useModal(s.open, () => q.current?.focus(), () => {
    const { refocus, opener } = ln.getState();
    if (!refocus) return;
    if (page.focusBack(opener)) return;
    page.focusComposer();
  });
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } relabel(); }, [loc]); // (the rows: the query stays)
  // the picked row in view, named by the field (aria-activedescendant)
  useLayoutEffect(() => {
    if (!s.open) return;
    const on = s.rows.length ? document.getElementById(`ln-opt-${s.i}`) : null;
    on?.scrollIntoView?.({ block: "nearest" });
  }, [s.open, s.i, s.rows]);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!s.open || e.nativeEvent.isComposing || e.keyCode === 229) return;
    const n = s.rows.length;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLauncher(true); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (n) pick((s.i + (e.key === "ArrowDown" ? 1 : -1) + n) % n); }
    else if ((e.key === "PageDown" || e.key === "PageUp") && n) { e.preventDefault(); pick(Math.min(n - 1, Math.max(0, s.i + (e.key === "PageDown" ? 8 : -8)))); }
    else if (e.key === "Enter") { e.preventDefault(); runRow(s.i); }
    else if (e.key === "Tab") { e.preventDefault(); q.current?.focus(); } // one field: the focus stays in it
  };
  return createPortal(
    <div id="launcher" className="confirm launcher" hidden={!s.open} onKeyDown={key}>
      <div className="cf-backdrop" id="ln-backdrop" onClick={() => closeLauncher(true)} />
      <div className="cf-panel ln-panel glass rim" role="dialog" aria-modal="true" aria-label={t("launcher.title")}>
        <LnBody q={q} list={list} />
      </div>
    </div>,
    document.body,
  );
}

function Keys(): ReactNode {
  const t = useT();
  const s = useStore(keys, (x) => x);
  const done = useRef<HTMLButtonElement>(null);
  useLayer(s.open, "keys", () => closeKeys());
  useModal(s.open, () => done.current?.focus(), () => { page.focusBack(keys.getState().opener); });
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!s.open) return;
    if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); closeKeys(); }
    else if (e.key === "Tab") { e.preventDefault(); done.current?.focus(); } // one button
  };
  return createPortal(
    <div id="keys" className="confirm" hidden={!s.open} onKeyDown={key}>
      <div className="cf-backdrop" id="keys-backdrop" onClick={() => closeKeys()} />
      <div className="cf-panel keys-panel" role="dialog" aria-modal="true" aria-labelledby="keys-title">
        <h2 id="keys-title" className="cf-title">{t("keys.title")}</h2>
        <div id="keys-body" className="cf-body">
          <KeysBody />
        </div>
        <div className="cf-actions"><button id="keys-close" ref={done} type="button" className="btn btn-outline" onClick={() => closeKeys()}>{t("keys.done")}</button></div>
      </div>
    </div>,
    document.body,
  );
}

/** The top bar's ⋯ (with no session open; CSS shows it then): it opens the launcher. Before #new-top, as it was made. */
function HomeMenu(): ReactNode {
  const t = useT();
  const ref = useRef<HTMLButtonElement>(null);
  const bar = document.querySelector(".topbar");
  useLayoutEffect(() => {
    const b = ref.current, top = document.getElementById("new-top");
    if (b && top && top.parentNode === b.parentNode && b.nextSibling !== top) top.before(b);
  }, []);
  if (!bar) return null;
  const label = t("home.menu", { keys: launchKeys() });
  return createPortal(
    <button ref={ref} id="home-menu" className="icon-btn home-menu" type="button" aria-haspopup="dialog" aria-controls="launcher" title={label} aria-label={label} onClick={() => openLauncher()}>
      <Icon name="more" />
    </button>,
    bar,
  );
}

/** The sidebar's launcher button (#launch-btn, its keys in #search-kbd): named in the page's language. */
function useLaunchButton(): void {
  const t = useT();
  const label = t("launcher.button", { keys: launchKeys() });
  useEffect(() => {
    const b = document.getElementById("launch-btn"), kbd = document.getElementById("search-kbd");
    if (kbd) kbd.textContent = launchKeys();
    if (!b) return;
    b.title = label;
    b.setAttribute("aria-label", label);
    b.onclick = () => openLauncher();
  }, [label]);
}

/** Everything of this feature that is always in the page. */
export function LauncherHost(): ReactNode {
  useLaunchButton();
  return (
    <>
      <Launcher />
      <Keys />
      <HomeMenu />
    </>
  );
}
