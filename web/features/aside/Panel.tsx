// #aside's body (Stage 9.8d, D459): a chunk of its own, fetched when a tab first opens (web/features/aside/index.ts).
import { Suspense, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import { useT } from "../../core/i18n.ts";
import { Icon } from "../../ui/controls.tsx";
import { asideOpen, asideTabsShown, asideVersion, closeAside, openAside, showAside, subscribeAside } from "./aside.ts";

/** #aside's part: the tab row (role tablist) and the open tab's body. */
export default function AsidePanel({ host }: { host: HTMLElement }) {
  useSyncExternalStore(subscribeAside, asideVersion);
  const t = useT();
  const tabs = asideTabsShown(); // (Stage 12.3d, D626: a tab may be left out, the agents' with none)
  const cur = tabs.find((x) => x.name === asideOpen());
  const row = useRef<HTMLDivElement>(null);
  // (Stage 10.0x) in the commit that draws the panel, not after it: a first opening's commit (Panel's chunk fetched,
  // React's Suspense retry) often brings the tab's body too, and its passive effects wait for a later task — an
  // animation frame between found the body in a still hidden #aside (store.ts focusDrawn's focus() did nothing).
  useLayoutEffect(() => {
    showAside(host, !!cur);
    if (cur && !host.contains(document.activeElement)) row.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
  }, [host, cur]);
  if (!cur) return null;
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeAside(); return; }
    if ((e.key !== "ArrowRight" && e.key !== "ArrowLeft") || !(e.target as HTMLElement).matches('[role="tab"]')) return;
    const i = tabs.indexOf(cur), n = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]!;
    e.preventDefault();
    openAside(n.name);
    requestAnimationFrame(() => row.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  };
  return (
    <div className="aside-in" onKeyDown={key}>
      <div ref={row} className="ph" role="tablist" aria-label={t("aside.label")}>
        {tabs.map((x) => (
          <button key={x.name} id={`aside-tab-${x.name}`} type="button" role="tab" className="ph-tab" aria-selected={x === cur} aria-controls="aside-body"
            tabIndex={x === cur ? 0 : -1} onClick={() => openAside(x.name)}>{x.label()}</button>
        ))}
        <button type="button" className="icon-btn ph-close" aria-label={t("aside.close")} title={t("aside.close")} onClick={closeAside}><Icon name="x" /></button>
      </div>
      <div id="aside-body" className="aside-body" role="tabpanel" aria-labelledby={`aside-tab-${cur.name}`}>
        <Suspense fallback={null}><cur.Body /></Suspense>
      </div>
    </div>
  );
}
