// The settings dialog (Stage 8.7g, D426; was index.html's #settings markup and app.js's tablist since Stage 2.4): drawn
// into index.html's empty <div id="settings" class="settings" hidden> (frame.ts shows and hides that host), with the
// ids, classes, ARIA and texts it had: the backdrop, the panel's head (title, close) and body — the tablist (a tab per
// lib SETTINGS_TABS name: arrows of either orientation, Home and End move and select; on a phone the bar scrolls
// sideways and keeps the chosen tab in view) and one <section id="st-<tab>" role="tabpanel"> per tab. A React tab's
// pane (web/core/settings.tsx settingsPane) is drawn in its section the first time the tab shows (lazy); the vanilla
// tabs' sections (providers and models until 8.7h) stand in index.html's #st-vanilla and are moved in here as they are.
import { Suspense, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { pageLib } from "../../core/globals.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { paneEager, paneOf } from "../../core/settings.tsx";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { closeSettings, phone, selectTab, tabs, VANILLA_TABS } from "./frame.ts";

/** Each tab's icon (a tab a feature registered without one here: the gear). */
const ICONS: Record<string, string> = {
  providers: "plug", models: "box", "agent-models": "users", "agent-defs": "sparkle", projects: "folder", extensions: "puzzle",
  lsp: "code", mcp: "server", memory: "lightbulb", spend: "gauge", ssh: "remote", webhooks: "link", general: "settings",
};

function usePhone(): boolean {
  const [on, setOn] = useState(phone);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia("(max-width: 899px)"), f = () => setOn(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return on;
}

/**
 * (Stage 3.7k; was app.d/extensions.js) Below 600px the tab bar scrolls sideways (css.d/extensions.css): the chosen tab
 * is kept in the bar's view — a tab just chosen (it grows to show its name), not the same tab announced again (a bar a
 * person scrolled stays), and the bar or a tab laid out or resized (opened from the URL, another language, a turned
 * phone). Only when the bar overflows (never on a desktop's column).
 */
function useTabInView(bar: React.RefObject<HTMLDivElement | null>, tab: string, shown: number): void {
  const seen = useRef("");
  const show = (b: Element | null | undefined) => {
    const box = bar.current;
    if (b && box && box.clientWidth && box.scrollWidth > box.clientWidth && typeof (b as HTMLElement).scrollIntoView === "function") (b as HTMLElement).scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  useLayoutEffect(() => {
    const box = bar.current;
    if (!box || !box.clientWidth || tab === seen.current) return; // (not laid out yet: the resize below brings it)
    seen.current = tab;
    show(box.querySelector(`#st-tab-${CSS.escape(tab)}`));
  }, [tab, shown]);
  useEffect(() => {
    const box = bar.current;
    if (!box || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => show(box.querySelector('[aria-selected="true"]')));
    for (const n of [box, ...box.querySelectorAll('[role="tab"]')]) ro.observe(n); // (a tab grows when its name comes: the language)
    return () => ro.disconnect();
  }, []);
}

/** A vanilla tab's section (index.html's #st-vanilla), moved into the dialog's body as it is and shown with its tab. */
function VanillaPane({ tab, on }: { tab: string; on: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const s = document.getElementById(`st-${tab}`);
    if (s && ref.current && s.parentNode !== ref.current) ref.current.append(s);
  }, [tab]);
  useLayoutEffect(() => {
    const s = document.getElementById(`st-${tab}`);
    if (s) s.hidden = !on;
  }, [tab, on]);
  return <div className="host-part" ref={ref} />;
}

/** A React tab's section: its pane from the first time the tab shows (an eager one: from the start). */
function ReactPane({ tab, on, open }: { tab: string; on: boolean; open: boolean }) {
  const [seen, setSeen] = useState(() => paneEager(tab));
  if (on && open && !seen) setSeen(true);
  const Pane = paneOf(tab);
  return (
    <section id={`st-${tab}`} className="st-pane" role="tabpanel" aria-labelledby={`st-tab-${tab}`} tabIndex={-1} hidden={!on}>
      {seen && Pane ? <Suspense fallback={null}><Pane /></Suspense> : null}
    </section>
  );
}

export function SettingsFrame() {
  const t = useT();
  useLocale();
  const tab = useStore(stores().ui, (s) => s.settingsTab);
  const shown = useStore(stores().ui, (s) => s.tabShown);
  const open = useStore(stores().ui, (s) => s.page === "settings");
  const onPhone = usePhone();
  const bar = useRef<HTMLDivElement>(null);
  useTabInView(bar, tab, shown);
  const list = tabs();
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const bs = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')], i = bs.indexOf(document.activeElement as HTMLElement);
    const k = ({ ArrowDown: "ArrowDown", ArrowRight: "ArrowDown", ArrowUp: "ArrowUp", ArrowLeft: "ArrowUp", Home: "Home", End: "End" } as Record<string, string>)[e.key];
    if (i < 0 || !k || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    selectTab(bs[pageLib().stepIndex(bs.length, i, k)]!.dataset.tab!, true);
  };
  return (
    <>
      <div className="st-backdrop" id="st-backdrop" onClick={closeSettings} />
      <div className="st-panel" role="dialog" aria-modal="true" aria-labelledby="st-title">
        <header className="st-head">
          <h2 id="st-title" className="st-title">{t("settings.title")}</h2>
          <button id="st-close" className="icon-btn" type="button" aria-label={t("settings.close")} title={t("settings.close")} onClick={closeSettings}><Icon name="x" /></button>
        </header>
        <div className="st-body">
          <div id="st-tabs" ref={bar} className="st-tabs" role="tablist" aria-label={t("settings.tabs")} aria-orientation={onPhone ? "horizontal" : "vertical"} onKeyDown={keys}>
            {list.map((x) => {
              const on = x === tab;
              return (
                <button key={x} id={`st-tab-${x}`} className="st-tab" type="button" role="tab" data-tab={x} aria-controls={`st-${x}`} aria-selected={on ? "true" : "false"}
                  tabIndex={on ? 0 : -1} aria-describedby={x === "agent-models" ? "sml-badge-sr" : undefined} onClick={() => selectTab(x, false)}>
                  <Icon name={ICONS[x] ?? "settings"} /><span>{t(`settings.${x}`)}</span>
                  {/* (Stage 3.8k, D153) the number of allowed models (a dot on a phone's icon tab): web/features/subagent-models writes it */}
                  {x === "agent-models" ? <b id="sml-badge" className="st-badge" aria-hidden="true" hidden /> : null}
                </button>
              );
            })}
          </div>
          {/* (the badge's words, the tab's aria-describedby: web/features/subagent-models writes them) */}
          <p id="sml-badge-sr" hidden />
          {list.map((x) => (VANILLA_TABS.includes(x) ? <VanillaPane key={x} tab={x} on={x === tab} /> : <ReactPane key={x} tab={x} on={x === tab} open={open} />))}
        </div>
      </div>
    </>
  );
}
