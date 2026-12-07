// The home's composer row (Stage 10.0b, D469; F25, Q10, mock d2): with no session open, beside "+" and before the model
// chip, the project the message starts its session in and its environment — "This folder" or "New worktree" (Stage
// 10.3d, D484: the project's own, from its worktree settings; a pick is this tab's next session in that project only,
// ui.homeEnv — another project shows its own). Each a text button opening a small menu
// above it (menuitemradio; ↑ ↓ Home End, Esc and Tab close it with the focus back, a pointer down outside closes it).
// The project picked is ui.homeProject (this tab): web/features/new-session newTarget takes it while no session is open.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { menuKeys } from "../../ui/menu-keys.ts";
import { projectColor, projectLabel } from "../../lib/core-sessions.ts";
import { envFor, projectEnv } from "../new-session/model.ts";
import { openWorktreeSheet } from "../worktree-setup/store.ts";

/** A choice (menuitemradio) or, `act`, an action after a line (Stage 10.3e: "Worktree settings…"). */
type Item = { key: string; label: ReactNode; on: boolean; pick: () => void; act?: boolean };
const ITEMS = "[role=menuitemradio], [role=menuitem]";

/** A text button and its menu (above it). */
function Pick({ id, cls, label, title, items }: { id: string; cls: string; label: ReactNode; title: string; items: Item[] }): ReactNode {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  const close = (refocus: boolean) => { setOpen(false); if (refocus) btn.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    (box.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? box.current?.querySelector<HTMLElement>(ITEMS))?.focus();
    const out = (e: PointerEvent) => { const n = e.target as Node; if (!box.current?.contains(n) && !btn.current?.contains(n)) setOpen(false); };
    addEventListener("pointerdown", out, true);
    return () => removeEventListener("pointerdown", out, true);
  }, [open]);
  const key = (e: KeyboardEvent<HTMLDivElement>) => menuKeys(e.nativeEvent, [...(box.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])], close);
  return <span className="hm-pick">
    <button ref={btn} type="button" id={id} className={`btn btn-sm ${cls}`} aria-haspopup="menu" aria-expanded={open} aria-controls={`${id}-menu`} title={title} aria-label={title}
      onClick={() => setOpen(!open)}>{label}<Icon name="chevron-down" cls="hm-chev" /></button>
    <div ref={box} id={`${id}-menu`} className="menu hm-menu" role="menu" aria-label={title} hidden={!open} onKeyDown={key}>
      {open ? items.map((it) => it.act
        ? [<div key={`${it.key}-sep`} className="menu-sep" />, <button key={it.key} type="button" role="menuitem" data-key={it.key} onClick={() => { close(false); it.pick(); }}><span className="hm-mark" />{it.label}</button>]
        : <button key={it.key} type="button" role="menuitemradio" aria-checked={it.on} data-key={it.key}
        onClick={() => { it.pick(); close(true); }}><span className="hm-mark">{it.on ? <Icon name="check" /> : null}</span>{it.label}</button>) : null}
    </div>
  </span>;
}

const own = (pid: string | null, on: boolean) => {
  if (!pid) return;
  stores().ui.setState({ homeEnv: { pid, env: on ? "worktree" : "here" } } as never);
  page.syncNewTarget();
};

export function Tools(): ReactNode {
  const t = useT();
  const sid = useStore(stores().session, (s) => s.sid);
  const projects = useStore(stores().list, (s) => s.projects) as any[];
  useStore(stores().ui, (s) => (s as { homeEnv?: unknown }).homeEnv);
  useStore(stores().ui, (s) => (s as { homeProject?: string }).homeProject);
  useStore(stores().list, (s) => s.sessions); // (the target without a pick: the project used last)
  if (sid) return null;
  const usable = projects.filter((p) => p && p.available !== false);
  const target = page.newTarget() ?? null, p = usable.find((x) => x.id === target), wt = envFor(target) === "worktree";
  // (Stage 10.3e) a project that asks each time: the chip starts at this folder and says so; Worktree settings… opens the
  // sheet whose Apply is this tab's next session there
  const ask = !wt && projectEnv(target) === "ask" && (stores().ui.getState() as { homeEnv?: { pid: string } | null }).homeEnv?.pid !== target;
  const envTitle = ask ? `${t("home.env")} · ${t("settings.projects.wt.envAsk")}` : t("home.env");
  const dot = (x: any) => <span className="hm-dot" data-color={projectColor(x)} aria-hidden="true" />;
  return <>
    {usable.length ? <Pick id="hm-proj" cls="hm-proj" title={t("home.project")} label={p ? <>{dot(p)}<span className="hm-pl">{projectLabel(p)}</span></> : t("home.project")}
      items={usable.map((x) => ({ key: x.id, label: <>{dot(x)}{projectLabel(x)}</>, on: x.id === target, pick: () => { stores().ui.setState({ homeProject: x.id } as never); page.syncNewTarget(); } }))} /> : null}
    <Pick id="hm-env" cls="hm-env" title={envTitle} label={<><Icon name={wt ? "git-branch" : "folder"} cls="hm-env-i" /><span className="hm-el">{t(wt ? "home.envWorktree" : "home.envHere")}</span></>}
      items={[{ key: "here", label: t("home.envHere"), on: !wt, pick: () => own(target, false) }, { key: "worktree", label: t("home.envWorktree"), on: wt, pick: () => own(target, true) },
        ...(target ? [{ key: "settings", label: t("home.envSettings"), on: false, act: true, pick: () => openWorktreeSheet(target, "apply") }] : [])]} />
  </>;
}
