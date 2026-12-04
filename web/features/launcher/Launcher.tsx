// The launcher, the shortcuts list and the home menu's button (Stage 8.5h; were app.d/launcher.js and home-menu.js, Stage
// 2.5u, 4.7s, D231; the launcher after pi-pocket's (MIT)). The launcher: one box over everything (#launcher, a modal like
// #confirm: #app inert behind it, a back-stack layer, the focus back to its opener on close, else the composer); its rows
// ranked by lib rankLauncher, the matched letters marked; ↑ ↓ (round), PageUp / PageDown (8), Enter runs, Esc / the
// backdrop close it (Esc goes no further: no Esc-Esc stop, settings stay), Tab stays in the field; the pointer picks a row
// as it moves over it and a click runs it. The shortcuts list (#keys): lib SHORTCUTS with the keys of this platform;
// Esc, the backdrop and Done close it. The home menu (#home-menu): the top bar's ⋯ that opens the launcher, shown by CSS
// only while no session is open.
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { legacy, pageLib } from "../../core/globals.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { useLayer } from "../../core/layers.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { closeKeys, closeLauncher, isMac, keys, ln, openLauncher, pick, relabel, runRow, setQuery } from "./store.ts";

type Lent = { focusBack?: (n: Element | null) => boolean; syncInert?: () => void; focusComposer?: () => void };
const L = () => legacy() as Lent;
const lib = () => pageLib() as {
  markHits: (label: string, hits: number[]) => [string, boolean][];
  shortcutKeys: (keys: string, mac: boolean) => [string, boolean][];
  SHORTCUTS: [string, [string, string][]][];
};
const mac = () => isMac;
/** "⌘K" or "Ctrl K": the launcher's keys on this platform. */
export const launchKeys = () => (mac() ? "⌘K" : "Ctrl K");
const KIND: Record<string, string> = { session: "launcher.kindSession", project: "launcher.kindProject", action: "launcher.kindAction" };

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
    L().syncInert?.();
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
    if (L().focusBack?.(opener)) return;
    L().focusComposer?.();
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
  const rowOf = (target: EventTarget) => (target as Element).closest?.<HTMLElement>(".ln-opt");
  const active = s.open && s.rows.length ? `ln-opt-${s.i}` : undefined;
  return createPortal(
    <div id="launcher" className="confirm launcher" hidden={!s.open} onKeyDown={key}>
      <div className="cf-backdrop" id="ln-backdrop" onClick={() => closeLauncher(true)} />
      <div className="cf-panel ln-panel" role="dialog" aria-modal="true" aria-label={t("launcher.title")}>
        <div className="ln-search">
          <Icon name="search" />
          <input id="ln-q" ref={q} className="ln-q" type="search" role="combobox" aria-expanded="true" aria-controls="ln-list" aria-autocomplete="list" autoComplete="off" spellCheck={false} enterKeyHint="go"
            placeholder={t("launcher.placeholder")} aria-label={t("launcher.title")} aria-activedescendant={active} value={s.q}
            onChange={(e) => { setQuery(e.currentTarget.value); if (list.current) list.current.scrollTop = 0; }} />
        </div>
        <ul id="ln-list" ref={list} className="ln-list" role="listbox" aria-label={t("launcher.results")}
          onMouseMove={(e) => { const li = rowOf(e.target); if (li && Number(li.dataset.i) !== s.i) pick(Number(li.dataset.i)); }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => { const li = rowOf(e.target); if (li) runRow(Number(li.dataset.i)); }}>
          {!s.open ? null : s.rows.length ? s.rows.map((r, i) => (
            <li key={i} className="ln-opt" id={`ln-opt-${i}`} role="option" aria-selected={i === s.i} data-i={String(i)}>
              <Icon name={r.item.icon || "chevron"} />
              <span className="ln-text">
                <span className="ln-label">{lib().markHits(r.item.label, r.hits).map(([text, hit], k) => (hit ? <mark key={k}>{text}</mark> : text))}</span>
                {r.item.detail ? <span className="ln-detail">{r.item.detail}</span> : null}
              </span>
              {r.item.keys ? <kbd>{lib().shortcutKeys(r.item.keys, mac()).map(([k]) => k).join(" ")}</kbd> : null}
              <span className="ln-kind">{t(KIND[r.item.kind] ?? "launcher.kindAction")}</span>
            </li>
          )) : <li className="ln-empty" role="option" aria-disabled="true">{t("launcher.empty")}</li>}
        </ul>
        <div className="ln-foot" aria-hidden="true">
          <span className="ln-key"><kbd>↑</kbd><kbd>↓</kbd><span>{t("launcher.move")}</span></span>
          <span className="ln-key"><kbd>Enter</kbd><span>{t("launcher.open")}</span></span>
          <span className="ln-key"><kbd>Esc</kbd><span>{t("launcher.close")}</span></span>
          <span>{t("launcher.prefixes")}</span>
        </div>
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
  useModal(s.open, () => done.current?.focus(), () => { L().focusBack?.(keys.getState().opener); });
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
          {s.open ? lib().SHORTCUTS.map(([title, rows]) => (
            <section key={title} className="keys-group">
              <h3>{t(title)}</h3>
              <dl className="keys-list">
                {rows.map(([ks, what]) => [
                  <dt key={`${ks}t`}>{lib().shortcutKeys(ks, mac()).map(([k, isKey], i) => (isKey ? <kbd key={i}>{k}</kbd> : <span key={i} className="keys-sep">{k}</span>))}</dt>,
                  <dd key={`${ks}d`}>{t(what)}</dd>,
                ])}
              </dl>
            </section>
          )) : null}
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
