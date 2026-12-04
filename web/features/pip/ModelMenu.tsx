// PiP's model chip and its own model menu (Stage 3.4o, D110; 3.5r: a search past 8 models; React since Stage 8.3a):
// the chip under PiP's box is the model PiP's next message uses (GET /model's, else the stream's), its thinking level,
// a warning when it cannot be sent; it opens the menu above it, inside the panel, on PiP's GET / POST
// /api/sessions/<id>/model (the composer's model menu stays the open session's). Options from lib.d pipModelOptions:
// follow the default, the starred models, then by provider; the levels of the current reasoning model. The models'
// list and the stars are app.js's (modelRows, favoritesState, loadModels), shared with the main menu.
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactElement } from "react";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { modelChoose, modelClose, modelMenu, modelNow } from "./actions.ts";
import { pipStore } from "./store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { modelKey, stepIndex, thinkingLabel } from "../../lib/core-models.ts";
import { pipModelLabel, pipModelOptions } from "../../lib/pip.ts";

const mobile = () => matchMedia("(max-width: 899px)").matches;

/** Tab (or a click elsewhere that takes the focus) out of the menu and the chip closes it; a null relatedTarget (a
 *  refill removing the focused node, the window losing focus) keeps it. */
function tabOut(e: FocusEvent): void {
  const to = e.relatedTarget as Node | null, menu = document.getElementById("pip-model-menu"), chip = document.getElementById("pip-model");
  if (pipStore.getState().modelOpen && to && !menu?.contains(to) && !chip?.contains(to)) modelClose(false);
}

/** The chip in the foot. */
export function ModelChip() {
  const t = useT();
  useStore(pipStore, (s) => s.modelVer);
  const info = useStore(pipStore, (s) => modelNow(s));
  const last = useStore(pipStore, (s) => s.last);
  const open = useStore(pipStore, (s) => s.modelOpen);
  const rows: any[] = page.modelRows || [];
  const ref = info ? info.model : last && last.model ? last.model : null;
  const name = pipModelLabel(ref, rows) || t("model.unset");
  const full = !ref ? name : typeof ref === "string" ? ref : modelKey(ref.provider, ref.modelId);
  const m = ref ? rows.find((x) => modelKey(x.provider, x.id) === full) : undefined;
  const level = info ? info.thinkingLevel : last ? last.thinking : "";
  const lvHidden = !level || level === "off" || (m ? !m.reasoning : false);
  const warn = !!info && typeof info.state === "string" && info.state !== "ok";
  const own = !!info && info.modelSet === true;
  const title = t("pip.model", { model: full }) + (info && info.modelSet !== true ? ` · ${t("model.following")}` : "") + (warn ? ` · ${requestErrorText(info.state)}` : "");
  return (
    <button
      className={`pip-model${warn ? " warn" : ""}${own ? " own" : ""}`} id="pip-model" type="button" hidden={!info && !last}
      aria-haspopup="dialog" aria-controls="pip-model-menu" aria-expanded={open ? "true" : "false"} title={title} aria-label={title}
      onClick={modelMenu} onBlur={tabOut}
    >
      <Icon name="box" />
      <span className="pip-model-label">{name}</span>
      <span className="pip-model-lv" hidden={lvHidden}>{lvHidden ? "" : thinkingLabel(level)}</span>
      <Icon name="chevron-down" />
    </button>
  );
}

type Opt = { kind: string; key: string; label: string; sub?: string; selected: boolean; locked?: boolean; needsSignIn?: boolean; levels: string[] };

/** The menu over the chip. */
export function ModelMenu() {
  const t = useT();
  useStore(pipStore, (s) => s.modelVer);
  const open = useStore(pipStore, (s) => s.modelOpen);
  const opened = useStore(pipStore, (s) => s.modelFocus);
  const msg = useStore(pipStore, (s) => s.modelMsg);
  const info = useStore(pipStore, (s) => modelNow(s)) || {};
  const [q, setQ] = useState("");
  const menuRef = useRef<HTMLDivElement>(null), listRef = useRef<HTMLDivElement>(null), qRef = useRef<HTMLInputElement>(null);
  const rows: any[] = page.modelRows || [];
  const locked = info.pinned === true;
  const searchHidden = rows.length <= 8;
  const query = searchHidden ? "" : q;
  // "Follow the default": the default PiP follows now (GET /model's model while it follows), else the global one
  const meDefault = page.meDefault;
  const def = info.model && info.modelSet !== true ? pipModelLabel(info.model, rows) : meDefault ? pipModelLabel({ provider: meDefault.provider, modelId: meDefault.modelId }, rows) : t("model.unset");
  // the keyboard stays in the menu across a refill: a removed option's focus goes to the chosen one (focusIn)
  const a = typeof document !== "undefined" ? document.activeElement : null;
  const had = !!menuRef.current && !!a && menuRef.current.contains(a) && a !== qRef.current;

  /** The focus into the menu: its search field (not on a phone: its keyboard), else the chosen option, else the first. */
  const focusIn = () => {
    if (!searchHidden && !mobile()) { qRef.current?.focus(); return; }
    const list = listRef.current;
    const n = list?.querySelector('.pip-model-opt[aria-selected="true"]') || list?.querySelector(".pip-model-opt");
    (n as HTMLElement | null)?.focus();
  };
  // opened: the search empty, the focus in; a click outside closes it
  useLayoutEffect(() => { if (open) { setQ(""); focusIn(); } }, [opened]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (open && had && !menuRef.current!.contains(document.activeElement)) focusIn(); });
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!menuRef.current?.contains(n) && !document.getElementById("pip-model")?.contains(n)) modelClose(false);
    };
    addEventListener("pointerdown", outside, true);
    return () => removeEventListener("pointerdown", outside, true);
  }, [open]);

  const kids: ReactElement[] = [];
  let group: { label: string; items: ReactElement[] } | null = null;
  let models = 0;
  if (open) {
    for (const o of pipModelOptions(rows, info, page.favoritesState, query) as Opt[]) {
      if (o.kind === "group") {
        group = { label: o.label, items: [] };
        kids.push(
          <div className="pip-model-group" role="group" aria-label={group.label} key={`g:${group.label}`}>
            <div className="pip-model-group-h">{group.label}</div>
            {group.items}
          </div>,
        );
        continue;
      }
      const btn = (body: ReactElement) => (
        <button
          type="button" className={o.selected ? "pip-model-opt selected" : "pip-model-opt"} data-key={o.key} key={`o:${o.key}`}
          role="option" aria-selected={o.selected ? "true" : "false"} aria-disabled={o.locked ? "true" : undefined}
          data-follow={o.kind === "follow" ? "1" : undefined}
        >
          {body}
          <Icon name="check" cls="pip-model-check" />
        </button>
      );
      if (o.kind === "follow") {
        kids.push(btn(<span className="pip-model-text"><span className="pip-model-name">{t("pip.modelFollow", { model: def })}</span></span>));
        continue;
      }
      models++;
      group!.items.push(btn(
        <>
          <span className="pip-model-text">
            <span className="pip-model-name">{o.label}</span>
            {o.sub ? <span className="pip-model-id">{o.sub}</span> : null}
          </span>
          {o.needsSignIn ? <span className="tag warn">{t("prov.needs_sign_in")}</span> : null}
        </>,
      ));
      if (o.levels.length) {
        group!.items.push(
          <div className="pip-model-think" role="group" aria-label={t("model.thinking")} key={`l:${o.key}`}>
            <span className="pip-model-think-h">{t("model.thinking")}</span>
            {o.levels.map((lv) => (
              <button type="button" className="seg-btn pip-model-level" data-level={lv} key={lv} aria-pressed={lv === (info.thinkingLevel || "off") ? "true" : "false"} disabled={!!o.locked}>
                {thinkingLabel(lv)}
              </button>
            ))}
          </div>,
        );
      }
    }
    if (!rows.length) kids.push(<p className="pip-model-empty" key="empty">{t(page.modelsLoading ? "pip.loading" : "model.empty")}</p>);
    else if (query.trim() && !models) kids.push(<p className="pip-model-empty" key="empty">{t("model.no_match", { query: query.trim() })}</p>);
  }

  /** A click: an option picks that model (or the default), a level PiP's current model at that level. */
  const click = (e: MouseEvent) => {
    const target = e.target as Element;
    const lv = target.closest(".pip-model-level") as HTMLButtonElement | null;
    if (lv) {
      const now = modelNow();
      if (now && now.model && !lv.disabled) void modelChoose({ provider: now.model.provider, modelId: now.model.modelId, thinkingLevel: lv.dataset.level }, false);
      return;
    }
    const o = target.closest(".pip-model-opt") as HTMLElement | null;
    if (!o || o.getAttribute("aria-disabled") === "true") return;
    if (o.dataset.follow) { void modelChoose({ follow: true }, true); return; }
    const m = rows.find((x) => modelKey(x.provider, x.id) === o.dataset.key);
    if (m) void modelChoose({ provider: m.provider, modelId: m.id }, true);
  };
  /** Esc closes it (a search text first: cleared), never the panel; arrows / Home / End move; Enter in the search picks the first model. */
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // (the panel's own Esc would close the panel)
      if (e.target === qRef.current && q) { setQ(""); return; }
      modelClose(true);
      return;
    }
    const opts = [...(listRef.current?.querySelectorAll<HTMLElement>(".pip-model-opt") ?? [])], inSearch = e.target === qRef.current;
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || (!inSearch && (e.key === "Home" || e.key === "End"))) {
      e.preventDefault();
      const j = stepIndex(opts.length, opts.indexOf(document.activeElement as HTMLElement), e.key);
      if (j >= 0) { opts[j]!.focus(); opts[j]!.scrollIntoView({ block: "nearest" }); }
    } else if (e.key === "Enter" && inSearch) {
      e.preventDefault();
      const first = opts.find((o) => !o.dataset.follow && o.getAttribute("aria-disabled") !== "true");
      if (first) first.click();
    }
  };

  return (
    <div className="pip-model-menu" id="pip-model-menu" hidden={!open} role="dialog" aria-label={t("pip.modelMenu")} ref={menuRef} onKeyDown={keys} onBlur={tabOut}>
      <p className="pip-model-note" hidden={!locked}>{locked ? t("model.pinned", { model: info.model ? modelKey(info.model.provider, info.model.modelId) : "" }) : ""}</p>
      <label className="search pip-model-search" hidden={searchHidden}>
        <Icon name="search" />
        <input
          id="pip-model-q" type="search" autoComplete="off" enterKeyHint="go" placeholder={t("pip.modelSearch")} aria-label={t("pip.modelSearch")}
          ref={qRef} value={q} onChange={(e) => setQ(e.currentTarget.value)}
        />
      </label>
      <div className="pip-model-list" id="pip-model-list" role="listbox" aria-label={t("pip.modelMenu")} ref={listRef} onClick={click}>{kids}</div>
      <p className={`pip-model-note ${msg?.kind || ""}`.trim()} role="status" hidden={!msg}>{msg ? msg.fn() : ""}</p>
    </div>
  );
}
