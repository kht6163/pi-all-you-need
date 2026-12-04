// The composer's model chip, its menu and the thinking chip (Stage 8.7d, D428; was app.js renderChip / renderModelMenu
// and the menu's listeners, Stage 2.4–2.5s, and app.d/think-chip.js, Stage 3.6i, D130). Drawn from the `me` store
// (web/core/models.ts: the rows, the stars, the chip's ref as app.js last synced it) and ./menu.ts's store.
//   Chips (#chip-host): #model-chip (the next message's model; amber while it cannot send, "own" when the session chose
//     it; its level word .mc-think unless the thinking chip says it) and .think-wrap: #think-chip (a model with two or
//     more levels: its word and a bar per level other than "off", lit up to it; disabled while pinned) and #think-menu
//     (role=menu: the levels as menuitemradio).
//   ModelMenu (#model-menu, role=dialog, above the composer): "Follow default" (the project's default when it has one),
//     the models grouped (the starred first, Stage 2.5s) with a star each and a thinking row under the current one, the
//     search box over 8 models, the pinned line (--model), the message line and "Make default".
// Keys: ↑ ↓ (Home End outside the search box) among the options, Enter in the search box picks the first model, Esc
// empties the search box first and then closes with the focus back on the chip; nothing while an IME composes. Tab (or a
// click elsewhere that takes the focus) out of a menu closes it, a pointer down outside too; a null relatedTarget (a
// rebuild removing the focused node, the window losing focus) keeps it open. While open each menu is a back-stack layer.
import { Fragment, useEffect, useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { useLayer } from "../../core/layers.ts";
import { stores, useStore } from "../../core/store.ts";
import type { ChipRef } from "../../core/stores.ts";
import { Icon } from "../../ui/controls.tsx";
import { Tags } from "../../ui/model-rows.tsx";
import { chipMenus, closeModelMenu, closeThinkMenu, focusModelMenu, models, openModelMenu, openThinkMenu } from "./menu.ts";
import { filterModelRows, groupModelRows, modelKey, modelRefLabel, modelRowText, stepIndex, thinkingLabel } from "../../lib/core-models.ts";
import { thinkBars } from "../../lib/think-chip.ts";

const sameRef = (a: { provider: string; modelId: string } | null, b: { provider: string; modelId: string } | null) => !!a && !!b && a.provider === b.provider && a.modelId === b.modelId;
/** The chip's model's row (undefined: not in the list, or no list yet). */
const rowOf = (rows: any[] | null, c: ChipRef): any => (c.ref && rows ? rows.find((m) => m.provider === c.ref!.provider && m.id === c.ref!.modelId) : undefined);
/** The levels the thinking chip offers: a reasoning model's, when it has two or more. */
const levelsOf = (m: any): string[] => (m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : []);

function useChip() {
  const chip = useStore(stores().me, (s) => s.chip);
  const rows = useStore(stores().me, (s) => s.models);
  return { chip, rows, c: chip.c };
}

function Bars({ levels, level }: { levels: string[]; level: string }): ReactNode {
  const b = thinkBars(levels, level) as { total: number; on: number };
  return <>{Array.from({ length: b.total }, (_, i) => <span key={i} className="tc-bar" data-on={i < b.on ? "" : undefined} />)}</>;
}

const thinkKeys = (e: KeyboardEvent<HTMLDivElement>) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeThinkMenu(true); return; }
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
  e.preventDefault();
  const opts = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
  const j = stepIndex(opts.length, opts.indexOf(document.activeElement as HTMLElement), e.key);
  opts[j]?.focus();
};
/** Tab (or a click that takes the focus) out of a menu closes it; a null relatedTarget keeps it open. */
const leaving = (e: FocusEvent, chipId: string, close: () => void) => {
  const to = e.relatedTarget as Node | null;
  if (!to || e.currentTarget.contains(to) || document.getElementById(chipId)?.contains(to)) return;
  close();
};
/** While a menu is open: a pointer down outside it and its chip closes it. */
function useOutside(open: boolean, menuId: string, chipId: string, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!document.getElementById(menuId)?.contains(n) && !document.getElementById(chipId)?.contains(n)) close();
    };
    addEventListener("pointerdown", down, true);
    return () => removeEventListener("pointerdown", down, true);
  }, [open]);
}

function ThinkMenu({ c, levels, model }: { c: ChipRef; levels: string[]; model: string }): ReactNode {
  const t = useT();
  const open = useStore(chipMenus, (s) => s.think);
  const level = c.level || "off";
  useLayer(!!open, "think-menu", () => closeThinkMenu(false));
  useOutside(!!open, "think-menu", "think-chip", () => closeThinkMenu(false));
  const click = async (e: MouseEvent<HTMLDivElement>) => {
    const b = (e.target as Element).closest<HTMLElement>("button[data-level]");
    if (!b || !c.ref) return;
    closeThinkMenu(true);
    if (b.dataset.level === level) return;
    await models().choose({ provider: c.ref.provider, modelId: c.ref.modelId, thinkingLevel: b.dataset.level }, false);
    models().sync();
  };
  return (
    <div id="think-menu" className="menu think-menu" role="menu" aria-label={t("tc.menu")} hidden={!open} onClick={click} onKeyDown={thinkKeys} onBlur={(e) => leaving(e, "think-chip", () => closeThinkMenu(false))}>
      {open ? (
        <>
          {/* (tcm-*: the team card owns tm-*, Stage 5.3a) */}
          <div className="tcm-head"><span className="tcm-title">{t("tc.menu")}</span><span className="tcm-sub">{model}</span></div>
          {levels.map((lv) => (
            <button key={lv} type="button" role="menuitemradio" aria-checked={lv === level} data-level={lv}>
              <span className="tcm-label">{thinkingLabel(lv)}</span>
              <span className="tc-bars" aria-hidden="true"><Bars levels={levels} level={lv} /></span>
              <Icon name="check" cls="tcm-check" />
            </button>
          ))}
        </>
      ) : null}
    </div>
  );
}

/** #chip-host: the model chip and the thinking chip with its menu. */
export function Chips(): ReactNode {
  const t = useT();
  const { chip, rows, c } = useChip();
  const open = useStore(chipMenus, (s) => !!s.model), thinkOpen = useStore(chipMenus, (s) => !!s.think);
  const label = c.ref ? modelRefLabel(c.ref, rows) : t("model.unset");
  const m = rowOf(rows, c), levels = levelsOf(m);
  const tc = !!c.ref && levels.length >= 2, level = c.level || "off";
  useEffect(() => { if (!tc) closeThinkMenu(false); }, [tc]);
  const title = t("model.chip_label", { model: c.ref ? `${c.ref.provider}/${c.ref.modelId}` : label }) + (c.own ? "" : ` · ${t(c.project ? "model.following_project" : "model.following")}`);
  const word = !tc && c.level && c.level !== "off" && (m ? m.reasoning : true) ? thinkingLabel(c.level) : "";
  const tcLabel = t("tc.label", { level: thinkingLabel(level) });
  const cls = ["model-chip", chip.warn ? "warn" : "", c.own ? "own" : ""].filter(Boolean).join(" ");
  return (
    <>
      <button type="button" id="model-chip" className={cls} aria-haspopup="dialog" aria-expanded={open} aria-controls="model-menu" title={title} aria-label={title} onClick={openModelMenu}>
        <Icon name="box" /><span id="model-chip-text" className="mc-text">{label}</span><span id="model-chip-think" className="mc-think" hidden={!word}>{word}</span><Icon name="chevron-down" cls="mc-chev" />
      </button>
      {/* the thinking level the next message runs with (Stage 3.6i): a click lists the model's levels */}
      <span className="think-wrap">
        <button type="button" id="think-chip" className="think-chip" aria-haspopup="menu" aria-expanded={thinkOpen} aria-controls="think-menu" hidden={!tc}
          disabled={tc && c.pinned} data-level={tc ? level : undefined} aria-label={tc ? tcLabel : undefined} title={tc ? (c.pinned ? `${tcLabel} · ${t("cmd.modelPinned")}` : tcLabel) : undefined} onClick={openThinkMenu}>
          <Icon name="lightbulb" /><span id="think-chip-text" className="tc-text">{tc ? thinkingLabel(level) : ""}</span>
          <span id="think-chip-bars" className="tc-bars" aria-hidden="true">{tc ? <Bars levels={levels} level={level} /> : null}</span>
        </button>
        <ThinkMenu c={c} levels={tc ? levels : []} model={label} />
      </span>
    </>
  );
}

function Option({ label, sub, selected, locked, dataKey, follow, children }: { label: string; sub: string; selected: boolean; locked: boolean; dataKey: string; follow?: boolean; children?: ReactNode }): ReactNode {
  return (
    <button type="button" className={selected ? "mm-opt selected" : "mm-opt"} role="option" aria-selected={selected} aria-disabled={locked ? "true" : undefined} data-key={dataKey} data-follow={follow ? "1" : undefined}>
      <span className="mm-text"><span className="mm-name">{label}</span>{sub ? <span className="mm-id">{sub}</span> : null}</span>
      {children}
      <Icon name="check" cls="mm-check" />
    </button>
  );
}

function List({ c, q, rows }: { c: ChipRef; q: string; rows: any[] }): ReactNode {
  const t = useT();
  const def = useStore(stores().me, (s) => s.chip.def), pd = useStore(stores().me, (s) => s.chip.follow);
  const favorites = useStore(stores().me, (s) => s.favorites), loading = useStore(stores().me, (s) => !!s.modelsLoading);
  const locked = c.pinned, keep: Set<string> = filterModelRows(rows, q), curKey = c.ref ? modelKey(c.ref.provider, c.ref.modelId) : "";
  const fav = new Set(favorites), kids: ReactNode[] = [];
  if (!q.trim() && (def || pd || rows.length)) {
    const name = pd ? modelRefLabel(pd, rows) : def ? modelRefLabel({ provider: def.provider, modelId: def.modelId }, rows) : t("model.unset");
    kids.push(<Option key="@follow" label={t(pd ? "model.follow_project" : "model.follow_default", { model: name })} sub="" selected={!c.own} locked={locked} dataKey="@follow" follow />);
  }
  for (const g of groupModelRows(rows, favorites) as { label: string; favorites?: boolean; models: any[] }[]) {
    const ms = g.models.filter((m) => keep.has(modelKey(m.provider, m.id)));
    if (!ms.length) continue;
    kids.push(
      <div key={`g:${g.label}:${g.favorites ? 1 : 0}`} className={g.favorites ? "mm-group fav" : "mm-group"} role="group" aria-label={g.label}>
        <div className="mm-group-h">{g.label}</div>
        {ms.map((m) => {
          const k = modelKey(m.provider, m.id), txt = modelRowText(m, g.favorites), on = fav.has(k);
          const levels: string[] = Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
          const starLabel = t(on ? "model.unstar" : "model.star", { model: txt.star });
          return (
            <Fragment key={k}>
              <div className="mm-row">
                <Option label={txt.label} sub={txt.sub} selected={c.own && k === curKey} locked={locked} dataKey={k}><Tags m={m} cls="mm-tags" /></Option>
                {/* the star sits beside the option (a button cannot hold another); starring is allowed while pinned (display only) */}
                <button type="button" className={on ? "mm-star on" : "mm-star"} data-key={k} aria-pressed={on} aria-label={starLabel} title={starLabel}><Icon name="star" /></button>
              </div>
              {k === curKey && m.reasoning && levels.length > 1 ? (
                <div className="mm-think" role="group" aria-label={t("model.thinking")}>
                  <span className="mm-think-h">{t("model.thinking")}</span>
                  {levels.map((lv) => <button key={lv} type="button" className="seg-btn mm-level" data-level={lv} aria-pressed={lv === (c.level || "off")} disabled={locked}>{thinkingLabel(lv)}</button>)}
                </div>
              ) : null}
            </Fragment>
          );
        })}
      </div>,
    );
  }
  if (!rows.length && !loading) kids.push(<p key="@empty" className="mm-empty">{t("model.empty")}</p>);
  else if (q.trim() && !keep.size) kids.push(<p key="@none" className="mm-empty">{t("model.no_match", { query: q.trim() })}</p>);
  return <>{kids}</>;
}

const menuKeys = (e: KeyboardEvent<HTMLDivElement>) => {
  const q = document.getElementById("model-q") as HTMLInputElement | null, inSearch = e.target === q;
  if (e.key === "Escape") {
    e.preventDefault(); e.stopPropagation();
    if (inSearch && chipMenus.getState().q) { chipMenus.setState({ q: "" }); return; }
    closeModelMenu(true);
    return;
  }
  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
  const opts = [...e.currentTarget.querySelectorAll<HTMLElement>("#model-list .mm-opt")];
  if (e.key === "ArrowDown" || e.key === "ArrowUp" || (!inSearch && (e.key === "Home" || e.key === "End"))) {
    e.preventDefault();
    const j = stepIndex(opts.length, opts.indexOf(document.activeElement as HTMLElement), e.key);
    if (j >= 0) { opts[j]!.focus(); opts[j]!.scrollIntoView({ block: "nearest" }); }
  } else if (e.key === "Enter" && inSearch) {
    e.preventDefault();
    opts.find((o) => !o.dataset.follow)?.click();
  }
};

const menuClick = (e: MouseEvent<HTMLDivElement>) => {
  const n = e.target as Element, M = models();
  const star = n.closest<HTMLElement>(".mm-star");
  if (star) { void M.toggleFavorite(star.dataset.key!); return; }
  const lv = n.closest<HTMLButtonElement>(".mm-level");
  if (lv) {
    const c = M.chipRef();
    if (c.ref && !lv.disabled) void M.choose({ provider: c.ref.provider, modelId: c.ref.modelId, thinkingLevel: lv.dataset.level }, false);
    return;
  }
  const o = n.closest<HTMLElement>(".mm-opt");
  if (!o || o.getAttribute("aria-disabled") === "true") return;
  if (o.dataset.follow) { void M.choose({ follow: true }, true); return; }
  const m = (stores().me.getState().models || []).find((x: any) => modelKey(x.provider, x.id) === o.dataset.key);
  if (m) void M.choose({ provider: m.provider, modelId: m.id }, true);
};

/** #model-menu (index.html's #model-menu-host, above the composer). */
export function ModelMenu(): ReactNode {
  const t = useT();
  const { c, rows: r0 } = useChip();
  const def = useStore(stores().me, (s) => s.chip.def), msg = useStore(stores().me, (s) => s.modelMsg);
  const open = useStore(chipMenus, (s) => s.model), q = useStore(chipMenus, (s) => s.q);
  const rows = r0 || [], locked = c.pinned;
  const ref = useRef<HTMLDivElement>(null);
  useLayer(!!open, "model-menu", () => closeModelMenu(false));
  useOutside(!!open, "model-menu", "model-chip", () => closeModelMenu(false));
  // the keyboard stays in the menu across a redraw: a removed focused node (a level row gone) moves it to the selected option
  const had = !!open && !!ref.current && ref.current.contains(document.activeElement) && document.activeElement !== document.body;
  useLayoutEffect(() => {
    const box = ref.current, a = document.activeElement as HTMLElement | null;
    if (had && box && chipMenus.getState().model && (!a || !box.contains(a) || !!a.closest("[hidden]"))) focusModelMenu();
  });
  const isDefault = !!def && sameRef(def, c.ref) && (def.thinkingLevel || "off") === (c.level || "off");
  const makeDefault = async () => {
    await models().makeDefault();
    const box = ref.current, a = document.activeElement;
    // the button is hidden now (the session's model is the default): keep the keyboard in the menu
    if (chipMenus.getState().model && box && (a === document.getElementById("model-default") || !box.contains(a))) focusModelMenu();
  };
  const manage = () => { closeModelMenu(false); page.openSettings("providers"); };
  return (
    <div id="model-menu" className="model-menu" role="dialog" aria-label={t("model.chip_title")} hidden={!open} ref={ref} onKeyDown={menuKeys} onBlur={(e) => leaving(e, "model-chip", () => closeModelMenu(false))}>
      <div className="mm-head"><span className="mm-title">{t("model.chip_title")}</span><button type="button" id="model-manage" className="link-btn" onClick={manage}>{t("model.manage")}</button></div>
      <p id="model-lock" className="mm-note" hidden={!locked}>{locked ? t("model.pinned", { model: c.ref ? `${c.ref.provider}/${c.ref.modelId}` : "" }) : ""}</p>
      <label id="model-search" className="search mm-search" hidden={rows.length <= 8}>
        <Icon name="search" />
        <input id="model-q" type="search" placeholder={t("model.search")} aria-label={t("model.search")} autoComplete="off" enterKeyHint="go" value={q} onChange={(e) => chipMenus.setState({ q: e.target.value })} />
      </label>
      <div id="model-list" className="mm-list" role="listbox" aria-label={t("model.list_label")} onClick={menuClick}>
        {open ? <List c={c} q={q} rows={rows} /> : null}
      </div>
      <p id="model-msg" className={`mm-note ${msg ? msg.kind : ""}`.trim()} role="status" hidden={!msg}>{msg ? msg.fn() : ""}</p>
      <div className="mm-foot">
        <button type="button" id="model-default" className="btn btn-outline mm-default" hidden={locked || !c.ref || !c.own || isDefault} onClick={makeDefault}><Icon name="check" /><span>{t("model.set_default")}</span></button>
      </div>
    </div>
  );
}

