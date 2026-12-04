// #fork-menu (Stage 8.6i; was index.html's element and app.d/fork.js, Stage 2.3e–f, 3.3o, 3.4a, 7.1b): a portal into
// #app (outside the sidebar: a closed phone drawer or a collapsed sidebar would hide it; inert behind a modal), always
// in the page (hidden while closed: the e2e and the CSS find it by its id). position:fixed under its button, inside the
// viewport (app.js placeUnder). Keys and closing rules as the session menu: arrows / Home / End among the items, Esc
// and Tab close it with the focus back on its button (app.js menuKeys; Esc consumed: no Esc-Esc stop), a pointer down
// outside closes it, the log's scroll and a resize close it, or on a touch screen move it to its button again (app.js
// followOpener, onViewportResize: D378). While open it is a back-stack layer ("fork-menu").
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { legacy, pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { useLayer } from "../../core/layers.ts";
import { useStore } from "../../core/store.ts";
import { closeForkMenu, expandModels, openNow, toggleWorktree } from "./menu.ts";
import { forkMenu, type ForkMenuState } from "./store.ts";

type Model = { provider: string; id: string; name?: string };
type Lent = {
  menuKeys?: (e: Event, items: HTMLElement[], close: (refocus: boolean) => void) => void;
  placeUnder?: (m: HTMLElement, r: DOMRect, align: string, w?: number, h?: number) => void;
  followOpener?: (btn: Element | null, place: () => void, close: () => void) => void;
  onViewportResize?: (fn: () => void, keyboard?: () => void) => void;
  coarse?: () => boolean;
  modelRows?: Model[] | null;
  favoritesState?: string[];
  chipRef?: () => { ref: { provider: string; modelId: string } | null; pinned: boolean };
};
const L = () => legacy() as Lent;
const lib = () => pageLib() as { modelKey: (p: string, id: string) => string; modelRefLabel: (ref: unknown, rows: unknown) => string };
const run = (f: (a: typeof import("./actions.ts")) => unknown) => { void import("./actions.ts").then(f); };

const items = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')];
const place = (box: HTMLElement, btn: Element | null) => { if (btn) L().placeUnder?.(box, btn.getBoundingClientRect(), "left"); };

/** The configured models other than the session's: favorites (Stage 2.5s) first, the server's order otherwise. */
function otherModels(): Model[] {
  const c = L().chipRef?.(), fav = new Set(L().favoritesState ?? []);
  const others = (L().modelRows ?? []).filter((x) => !(c && c.ref && x.provider === c.ref.provider && x.id === c.ref.modelId));
  const starred = (x: Model) => fav.has(lib().modelKey(x.provider, x.id));
  return [...others.filter(starred), ...others.filter((x) => !starred(x))];
}

function Item({ act, icon, label, dataKey }: { act: string; icon: string; label: string; dataKey?: string }): ReactNode {
  return <button type="button" role="menuitem" data-act={act} data-key={dataKey}><svg className="i" aria-hidden="true"><use href={`#i-${icon}`} /></svg><span>{label}</span></button>;
}

function Entries({ m }: { m: ForkMenuState }): ReactNode {
  const t = useT();
  const wt = (
    <button type="button" className="wt-opt" role="menuitemcheckbox" aria-checked={m.worktree} data-act="worktree" title={t("fork.worktreeHint")}>
      <span className="wt-box"><svg className="i" aria-hidden="true"><use href="#i-check" /></svg></span><span>{t("fork.worktree")}</span>
    </button>
  );
  const sep = <div className="menu-sep" />;
  if (m.kind === "fork") return <>{<Item act="fork" icon="git-fork" label={t("fork.here")} />}{sep}{wt}</>;
  const c = L().chipRef?.();
  const same = <Item act="same" icon="rotate-ccw" label={t(m.retry ? "resend.sameRetry" : "resend.same", { model: c && c.ref ? lib().modelRefLabel(c.ref, L().modelRows) : t("model.unset") })} />;
  let more: ReactNode = null;
  if (m.models) {
    const rows = otherModels();
    more = rows.length
      ? rows.map((x) => <button key={lib().modelKey(x.provider, x.id)} type="button" className="rs-model" role="menuitem" data-act="model" data-key={lib().modelKey(x.provider, x.id)}><span className="rs-name">{x.name || x.id}</span><span className="rs-prov">{x.provider}</span></button>)
      : <p className="rs-empty">{t("model.empty")}</p>;
  } else if (!(c && c.pinned)) more = <Item act="models" icon="sparkle" label={t("resend.other")} />;
  return <>{same}{more}{sep}{wt}</>;
}

function follow(): void {
  const m = openNow(), box = document.getElementById("fork-menu");
  if (m && box) L().followOpener?.(m.btn, () => place(box, m.btn), () => closeForkMenu(false));
}

let listening = false;
/** The page's listeners, once: a pointer down outside, the log's scroll, a resize. */
function listen(): void {
  if (listening) return;
  listening = true;
  addEventListener("pointerdown", (e) => {
    const m = openNow(), box = document.getElementById("fork-menu"), n = e.target as Node;
    if (!m || (box && box.contains(n)) || m.btn.contains(n)) return;
    closeForkMenu(false);
  }, true);
  document.getElementById("log")?.addEventListener("scroll", () => { if (!openNow()) return; if (L().coarse?.()) follow(); else closeForkMenu(false); }, { passive: true });
  L().onViewportResize?.(() => closeForkMenu(false), follow);
}

function Box({ target }: { target: Element }): ReactNode {
  const t = useT();
  const m = useStore(forkMenu, (s) => s.menu);
  const ref = useRef<HTMLDivElement>(null);
  const focused = useRef(0);
  useLayer(!!m, "fork-menu", () => closeForkMenu(false));
  useLayoutEffect(() => {
    const box = ref.current;
    if (!m || !box) return;
    place(box, m.btn);
    if (focused.current !== m.n) {
      focused.current = m.n;
      // (an opening: its first item; "Another model…" expanded: the first model)
      const first = m.models ? box.querySelector<HTMLElement>(".rs-model") ?? items(box)[0] : items(box)[0];
      first?.focus();
    }
  }, [m]);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const box = ref.current;
    if (box) L().menuKeys?.(e.nativeEvent, items(box), (refocus) => closeForkMenu(refocus));
  };
  const click = (e: MouseEvent<HTMLDivElement>) => {
    const b = (e.target as Element).closest<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]'), cur = openNow();
    if (!b || !cur) return;
    if (b.dataset.act === "worktree") { toggleWorktree(); return; }
    if (b.dataset.act === "models") { expandModels(); return; }
    const { sid, entryId, worktree } = cur;
    closeForkMenu(false);
    if (b.dataset.act === "fork") { run((a) => a.forkFrom(sid, entryId, worktree)); return; }
    // resend (Stage 2.3f): this session's model (same) or the one picked from the list (model)
    const pick = b.dataset.act === "model" ? (L().modelRows ?? []).find((x) => lib().modelKey(x.provider, x.id) === b.dataset.key) : undefined;
    if (b.dataset.act === "same" || pick) run((a) => a.resendNotice(sid, { entryId, ...(pick ? { model: { provider: pick.provider, modelId: pick.id } } : {}) }, worktree));
  };
  const label = !m ? t("fork.menu") : m.kind === "fork" ? t("fork.menu") : t(m.retry ? "resend.retryMenu" : "resend.menu");
  return createPortal(
    <div id="fork-menu" className="menu fork-menu" role="menu" aria-label={label} hidden={!m} ref={ref} onKeyDown={key} onClick={click}>
      {m ? <Entries m={m} /> : null}
    </div>,
    target,
  );
}

/** The menu in #app (a page without it, a test: at the body's end). */
export function ForkMenuHost(): ReactNode {
  useEffect(listen, []);
  return <Box target={document.getElementById("app") ?? document.body} />;
}
