// The top bar's own parts (Stage 8.7j; were app.js's syncHeader, syncProjectChip, syncWorktreePill, syncTitleTip,
// setStatus and app.d/branch.js's pill wiring), drawn from the `topbar` store (web/core/topbar.ts). Each is drawn in its
// place in index.html's header, which stays static: the header also holds other parts' nodes (the meter, the
// instructions / work / schedule chips, Changes, the title's input, the menu and + buttons) and others put theirs in it
// (the launcher's home menu, PiP's button before .status-pill).
//   ProjectChip (#proj-chip-host): the open session's project (with none open: where the next one goes); a click shows
//     its group in the Projects view (showProject)
//   TitleButton (#title-host, in h1.title before #title-input): #title-btn with #title, hidden while the title is edited;
//     the focus comes back to it when the edit ends with the focus nowhere (app.js's title edit)
//   Pills (#tb-pills): #archived-pill and #wt-pill, the branch pill: a button that opens the branch picker (Enter or
//     Space too), its hint (#bp-hint) the menu's words
//   Status (.status-pill itself): #status-dot (pulses while the agent works or compacts), #status's word and (Stage 9.9a)
//     while it works #status-time, for how long ("Running 0:42", mock d1)
//   TopMore (#top-more-host, the bar's right end; Stage 9.9a3, D464, F6, mock d1): #top-more, the open session's ⋯ —
//     the session menu (web/core/menus.ts, #session-menu) for the open session's row, marked `top`: its entries plus
//     the bar's own (Overview: there even while the ring is hidden; the PiP window; the design canvas)
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { page } from "../../core/page-ref.ts";
import { Icon } from "../../ui/controls.tsx";
import { useNow } from "../../core/tick.ts";
import { openBranchPicker } from "../branch/store.ts";
import { open as openMenu } from "../../core/menus.ts";
import { showProject } from "./actions.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { ns } from "../new-session/model.ts";

/** (Stage 10.3e) A worktree's step's words (a lazy chunk; until then the pill's own). */
const StepText = lazyPart(() => import("../worktree-setup/Step.tsx").then((m) => m.StepText), { frame: (p: { text: string }) => p.text });

const tb = () => stores().topbar;

export function ProjectChip(): ReactNode {
  const c = useStore(tb(), (s) => s.chip);
  // (Stage 11.6w) the sidebar's wash of the project's color (web/styles/glass.css #app[data-wash]): an attribute, not
  // #app:has(#proj-chip …) — a :has() on #app made every DOM change under it re-check the page's style (a 400-item log
  // at CPU 4x: 140 ms a streaming tick)
  useLayoutEffect(() => { const app = document.getElementById("app"); if (app) app.dataset.wash = c ? c.color : ""; }); // (the same value again: no style work)
  return (
    <button id="proj-chip" className={c && c.warn ? "proj-chip warn" : "proj-chip"} type="button" hidden={!c} title={c ? c.title : undefined} aria-label={c ? c.label : undefined}
      onClick={() => { if (c) showProject(c.pid); }}>
      <span className="proj-sq" aria-hidden="true" data-color={c ? c.color : undefined} /><span id="proj-chip-name" className="proj-chip-name">{c ? c.name : ""}</span>
    </button>
  );
}

export function TitleButton(): ReactNode {
  const t = useT();
  const title = useStore(tb(), (s) => s.title), tip = useStore(tb(), (s) => s.tip);
  const can = useStore(tb(), (s) => s.canRename), editing = useStore(tb(), (s) => s.editing);
  const ref = useRef<HTMLButtonElement>(null), was = useRef(editing);
  useLayoutEffect(() => {
    // an edit ended (Enter, Esc, leaving the field): the focus that was in the field comes back here
    if (was.current && !editing) {
      const a = document.activeElement;
      if (!a || a === document.body || a.id === "title-input") ref.current?.focus();
    }
    was.current = editing;
  }, [editing]);
  return (
    <button ref={ref} id="title-btn" className="title-btn" type="button" title={t("menu.rename")} disabled={!can} hidden={editing} onClick={() => page.editTitle()}>
      <span id="title" title={tip || undefined}>{title === null ? t("session.new") : title}</span>
    </button>
  );
}

export function Pills(): ReactNode {
  const t = useT();
  const archived = useStore(tb(), (s) => s.archived), p = useStore(tb(), (s) => s.pill);
  const live = useStore(ns, (s) => s.steps[page.currentSession() ?? ""]), step = p && p.preparing ? live ?? p.step : undefined;
  const key = (e: KeyboardEvent) => {
    if ((e.key === "Enter" || e.key === " ") && !e.nativeEvent.isComposing) { e.preventDefault(); openBranchPicker(); }
  };
  const cls = ["pill", "wt-pill", "bp-pill", p && p.detached ? "detached" : "", p && p.preparing ? "preparing" : "", p && p.gone ? "gone" : ""].filter(Boolean).join(" ");
  return (
    <>
      <span id="archived-pill" className="pill" hidden={!archived}>{t("pill.archived")}</span>
      <span id="wt-pill" className={cls} hidden={!p} role="button" aria-haspopup="dialog" tabIndex={0} aria-describedby="bp-hint"
        title={p ? p.title : undefined} aria-label={p ? p.title : undefined} aria-busy={p && p.preparing ? "true" : undefined}
        onClick={() => openBranchPicker()} onKeyDown={key}>
        <Icon name="git-branch" /><span id="wt-branch" className="wt-branch">{step && step !== "add" ? <StepText step={step} text={p!.text} /> : p ? p.text : ""}</span><span className="bp-hint" id="bp-hint" hidden>{t("branch.menu")}</span>
      </span>
    </>
  );
}

/** (Stage 9.9a, D464; mock d1 "Running 0:42") How long it has worked: m:ss, h:mm:ss past an hour. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000)), p2 = (n: number) => String(n).padStart(2, "0");
  return s < 3600 ? `${Math.floor(s / 60)}:${p2(s % 60)}` : `${Math.floor(s / 3600)}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}`;
}
/** The working clock beside the word: the session store's (liveNow, the server's start in local time), each second. */
function Elapsed({ start }: { start: number }): ReactNode {
  const now = useNow();
  // (Stage 10.2c; mock d1 "● 실행 중 0:42 +74 −25") and the open session's changed lines (its row's, as the sidebar's), read each tick
  const d = (stores().list.getState().sessions.find((r: any) => r?.id === stores().session.getState().sid) as any)?.diff;
  return <><span id="status-time" className="status-time" aria-hidden="true">{clockText(now - start)}</span>{d?.[0] + d?.[1] > 0 ? <Diff id="status-diff" d={`+${d[0]} −${d[1]}`} /> : null}</>;
}

/** Changed lines "+a −r" (+ green, − red): a sidebar row's second line, the top's status at work (`id`). */
export function Diff({ d, id }: { d: string; id?: string }): ReactNode {
  const [a, r] = d.split(" ");
  return <span id={id} className={id ? "s-diff hide-mobile" : "s-diff"}><span className="a">{a}</span> <span className="d">{r}</span></span>;
}

export function Status(): ReactNode {
  const t = useT();
  const s = useStore(tb(), (x) => x.status);
  const start = useStore(stores().session, (x) => (x.liveNow && Number.isFinite(x.liveNow.start) ? (x.liveNow.start as number) : null));
  return (
    <>
      <span id="status-dot" className={s.working ? "dot dot-busy" : "dot"} /><span id="status" className="hide-mobile" data-idle={s.key === "status.idle" ? "" : undefined}>{t(s.key)}</span>
      {s.working && start !== null ? <Elapsed start={start} /> : <span id="status-time" className="status-time" hidden />}
    </>
  );
}

/** (Stage 9.9a3) The open session's ⋯: its menu under it (again: closes it); hidden with no session open. The menu's
 *  arg is the session's row with `rowless` (no sidebar row: rename edits the header's title, no Mark unread) and `top`. */
export function TopMore(): ReactNode {
  const t = useT();
  const on = useStore(tb(), (s) => s.canRename);
  const click = (e: { currentTarget: HTMLButtonElement }) => {
    const sid = page.currentSession(), row = page.currentRow();
    if (!sid) return;
    openMenu("session", { ...(row && row.id === sid ? row : { id: sid }), rowless: true, top: true }, { button: e.currentTarget });
  };
  return (
    <button id="top-more" className="icon-btn top-more" type="button" hidden={!on} aria-haspopup="menu" aria-expanded="false" aria-controls="session-menu"
      aria-label={t("menu.label")} title={t("menu.label")} onClick={click}><Icon name="more" /></button>
  );
}
