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
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { pageTopbarOf } from "../../core/topbar.ts";
import { page } from "../../core/page-ref.ts";
import { Icon } from "../../ui/controls.tsx";
import { useNow } from "../../core/tick.ts";
import { openBranchPicker } from "../branch/store.ts";
import { showProject } from "./actions.ts";

const tb = () => stores().topbar;

export function ProjectChip(): ReactNode {
  const c = useStore(tb(), (s) => s.chip);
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
  const key = (e: KeyboardEvent) => {
    if ((e.key === "Enter" || e.key === " ") && !e.nativeEvent.isComposing) { e.preventDefault(); openBranchPicker(); }
  };
  const cls = ["pill", "wt-pill", "bp-pill", p && p.detached ? "detached" : "", p && p.preparing ? "preparing" : ""].filter(Boolean).join(" ");
  return (
    <>
      <span id="archived-pill" className="pill" hidden={!archived}>{t("pill.archived")}</span>
      <span id="wt-pill" className={cls} hidden={!p} role="button" aria-haspopup="dialog" tabIndex={0} aria-describedby="bp-hint"
        title={p ? p.title : undefined} aria-label={p ? p.title : undefined} aria-busy={p && p.preparing ? "true" : undefined}
        onClick={() => openBranchPicker()} onKeyDown={key}>
        <Icon name="git-branch" /><span id="wt-branch" className="wt-branch">{p ? p.text : ""}</span><span className="bp-hint" id="bp-hint" hidden>{t("branch.menu")}</span>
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
  return <span id="status-time" className="status-time" aria-hidden="true">{clockText(now - start)}</span>;
}

export function Status(): ReactNode {
  const t = useT();
  const s = useStore(tb(), (x) => x.status);
  const start = useStore(stores().session, (x) => (x.liveNow && Number.isFinite(x.liveNow.start) ? (x.liveNow.start as number) : null));
  return (
    <>
      <span id="status-dot" className={s.working ? "dot dot-busy" : "dot"} /><span id="status" className="hide-mobile">{t(s.key)}</span>
      {s.working && start !== null ? <Elapsed start={start} /> : <span id="status-time" className="status-time" hidden />}
    </>
  );
}

/** The header's title as shown (the tab's title, a stand-in row): the page's top bar's, else what the store holds. */
export const headerTitleText = (): string => pageTopbarOf()?.title() ?? "";
