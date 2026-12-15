// The page's frame (Stage 8.8t, D430; was public/index.html's body until then): the sidebar's head, actions and foot,
// the top bar, the log, the empty state, the composer and the hosts the features draw into, the modals' hosts
// (#settings, #picker, #changes, #confirm, #ctx-dialog, #viewer). The same ids, classes and ARIA as the markup had; its
// texts are t()'s (the markup's data-i18n*), drawn again on a language switch (useLocale).
// (Stage 8.9e, D438) web/core/app-root.tsx draws it into #root once, at once (flushSync), before the page
// (web/core/page-start.ts) and the features (virtual:features: they register their parts) run; boot's drawParts then
// fills the places. A host is a web/core/places.tsx HostPart: the element as the markup had it (its place: its id), the
// features' parts portaled into it; a Place is where a feature's own element goes (a pill, a panel), in this order.
// Rules that keep the page's and the parts' changes alive across a new render: nothing here is drawn conditionally
// (other code appends to #app, #log, ...: React never inserts among them), a host's content is its place's portals
// only (or, until S1b, an island's root, or what the page puts there), and each attribute the page or a feature changes
// (hidden, aria-expanded, a kbd's text) is a constant here, so React never sets it again.
// Static (tests): ShellView with a t and the sprite's URL (tests/helpers/source.ts htmlSource: keys as texts).
// (Stage 9.8d, D459) The floating frame: #log and the empty view fill .main and the top bar and the composer float over
// them (siblings, never their ancestors), glass with the sidebar (web/styles/glass.css: a glass's ancestors are no
// backdrop root). useDock below gives the log the floating parts' heights (--dock-top, --dock) as its padding.
import { useLayoutEffect } from "react";
import { HostPart, Place } from "./places.tsx";
import { iconsUrl } from "./icons.ts";
import { t as tr, useLocale } from "./i18n.ts";
import { callPort } from "./ports.ts";

type T = (key: string) => string;

/** The frame: t for its texts, `icons` the sprite's URL (an icon is `${icons}#i-name`). */
export function ShellView({ t, icons }: { t: T; icons: string }) {
  const I = ({ n }: { n: string }) => <svg className="i"><use href={`${icons}#i-${n}`} /></svg>;
  return (
    <>
      {/* the login form (--auth token): web/features/frame */}
      <HostPart id="login" className="login" hidden />
      <div id="app" className="app" hidden>
        <aside className="sidebar glass" id="sidebar" aria-label={t("sidebar.label")}>
          <div className="side-head">
            <div className="brand"><span className="logo">π</span><span>piayn</span></div>
            <Place name="side.beforeClose" />
            <button id="side-close" className="icon-btn" aria-label={t("sidebar.close")} title={t("sidebar.close")}><I n="panel" /></button>
          </div>
          <div className="side-actions">
            {/* "New session" in the target project, a text row (Stage 10.1c, mock d1 .sa); the chevron opens the project chooser (#project-menu: web/features/menus) */}
            <div className="new-row">
              <button id="new" className="new-btn"><I n="pencil" /><span>{t("session.new")}</span></button>
              <button id="new-pick" className="icon-btn new-pick" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="project-menu" aria-label={t("project.choose")} title={t("project.choose")}><I n="chevron-down" /></button>
            </div>
            <div className="search-row">
              <label className="search"><I n="search" /><input id="search" type="search" placeholder={t("search.placeholder")} aria-label={t("search.placeholder")} autoComplete="off" enterKeyHint="go" /></label>
              {/* session tags' filter button (web/features/session-tags); the launcher's button (#launcher, its keys: web/features/launcher) */}
              <HostPart tag="span" id="tag-filter-slot" className="tag-filter-slot" />
              <button id="launch-btn" className="launch-btn" type="button" aria-haspopup="dialog" aria-controls="launcher"><I n="command" /><kbd id="search-kbd" hidden>Ctrl K</kbd></button>{/* (Stage 10.1c) the keys: its tooltip only */}
            </div>
            <HostPart id="tag-filter" className="tag-filter" role="group" hidden />
            {/* (Stage 9.8d) the list / board switch (wave 10.0c); the list's view radios: web/features/sidebar SideView */}
            <Place name="side.toggle" />
            <HostPart id="side-view" className="seg side-seg" role="radiogroup" aria-label={t("sidebar.view")} />
          </div>
          {/* the session list: web/features/sidebar */}
          <HostPart tag="nav" id="sessions" className="sessions" aria-label={t("sessions.label")} />
          <div className="side-foot">
            <button id="settings-btn" className="icon-btn" type="button" aria-haspopup="dialog" aria-label={t("settings.open")} title={t("settings.open")}><I n="settings" /></button>
            <button id="logout" className="icon-btn" aria-label={t("logout")} title={t("logout")}><I n="log-out" /></button>
          </div>
        </aside>
        <div className="scrim" id="scrim"></div>
        <main className="main">
          <header className="topbar glass rim">
            <button id="menu" className="icon-btn only-mobile" aria-label={t("topbar.menu")} title={t("topbar.menu")} aria-controls="sidebar" aria-expanded="false"><I n="menu" /></button>
            {/* the top bar's parts: web/features/topbar (#proj-chip, #title-btn, the pills, the status word); the title's input is the page's */}
            <HostPart tag="span" id="proj-chip-host" className="host-part" />
            <h1 className="title"><HostPart tag="span" id="title-host" className="host-part" /><input id="title-input" className="title-input" maxLength={80} aria-label={t("session.nameLabel")} autoComplete="off" hidden /></h1>
            <HostPart tag="span" id="tb-pills" className="host-part" />
            <button id="instr-chip" className="pill instr-chip" type="button" title={t("ctx.instructionsEdit")} hidden>{t("pill.instructions")}</button>
            {/* the session's work: plan progress and its "done when" goal (web/features/progress) */}
            <HostPart tag="span" id="goal-chip" className="work-wrap" hidden />
            <Place name="topbar.afterGoal" />
            <Place name="topbar.beforeSched" />
            <HostPart tag="button" id="sched-chip" className="pill sched-chip" type="button" aria-haspopup="dialog" hidden />
            <Place name="topbar.afterSched" />
            {/* the usage meter (web/features/ctx) and the Changes button (web/features/changes) */}
            <HostPart tag="button" id="meter" className="meter" type="button" aria-haspopup="dialog" aria-expanded="false" hidden />
            <HostPart tag="button" id="changes-btn" className="icon-btn changes-btn" type="button" aria-haspopup="dialog" hidden />
            <Place name="topbar.beforeStatus" />
            <HostPart tag="span" place="status-pill" className="status-pill" />
            {/* (Stage 10.1c) shown at no width (the drawer's and the home's New session); kept for its click (tests/e2e.test.ts) */}
            <button id="new-top" className="icon-btn" hidden aria-label={t("session.new")} title={t("session.new")}><I n="plus" /></button>
            {/* (Stage 9.9a3, D464, F6) the open session's ⋯ (#top-more): its menu, the overview, design, PiP (web/features/topbar) */}
            <HostPart tag="span" id="top-more-host" className="host-part" />
          </header>
          {/* find in session: web/features/find */}
          <HostPart id="find" className="find-bar view-chat" role="search" hidden />
          <section id="log" className="log view-chat"><HostPart id="forked" className="col forked" hidden /><Place name="log.afterForked" /><div id="earlier" className="col earlier" hidden><button id="earlier-btn" className="earlier-btn" type="button"><I n="arrow-up" /><span></span></button><div id="hist" className="hist"></div></div><HostPart id="col" className="col" /></section>
          {/* (Stage 9.8d) the board view (wave 10.0c) */}
          <Place name="main.board" />
          <section className="empty view-empty">
            {/* (Stage 10.0b, D469) the home's place below draws the greeting (no session yet) or what waits, runs and ended */}
            <p id="empty-sub" className="empty-sub"></p>
            {/* (Stage 9.8d, F2) a text button: the composer's send is the screen's one filled button */}
            <button id="setup-cta" className="btn setup-cta" type="button" hidden><I n="plug" /><span>{t("empty.setupCta")}</span></button>
            {/* (Stage 9.8d) the home view (Stage 10.0b, D469: web/features/home, a lazy chunk) */}
            <Place name="main.home" />
          </section>
          <div className="composer-wrap">
            <button id="jump-latest" className="jump-latest" type="button" aria-label={t("log.jumpLatest")} title={t("log.jumpLatest")} hidden><I n="arrow-down" /><span>{t("log.jumpLatestShort")}</span></button>
            {/* the open session's Ask cards (web/features/ask), what a Stop held and the queue (web/features/queue), plan mode's bar */}
            <HostPart id="ask-dock" className="ask-dock" hidden />
            {/* (Stage 12.4a, D631) the line above the composer (its width and glass): its cells are place composer.runLine's
                — the jobs (web/features/progress), the background tasks and the agents (web/features/subagents); with none
                it shows nothing (shell.css .run-line:empty) */}
            <div id="run-line" className="run-line glass" role="group" aria-label={t("lp.title")}><Place name="composer.runLine" /></div>
            <HostPart id="queue-bar" className="queue-bar" />
            <HostPart id="plan-bar" className="plan-bar" hidden />
            {/* Esc twice's hint and the notice line (web/features/composer) */}
            <HostPart id="esc-hint-host" className="host-part" />
            <p id="setup-bar" className="setup-bar" hidden><I n="triangle-alert" /><span id="setup-text"></span><button type="button" id="setup-link" className="link-btn"></button></p>
            {/* a "!cmd" running (web/features/shell), the notice, the model menu (web/features/model-chip), @ mentions and / commands (web/features/composer) */}
            <HostPart tag="span" id="shell-bar-host" className="host-part" />
            <HostPart id="notice-host" className="host-part" />
            <HostPart id="model-menu-host" className="host-part" />
            <HostPart tag="span" id="mention-host" className="host-part" />
            <HostPart tag="span" id="cmd-host" className="host-part" />
            <form id="form" className="composer glass rim">
              {/* the draft's attachment chips and the box (textarea#text, uncontrolled): web/features/composer */}
              <Place name="form.beforeAtts" />
              <HostPart tag="ul" id="attachments" className="attachments" aria-label={t("composer.attachments")} hidden />
              <HostPart tag="span" id="composer-box" className="host-part" />
              <div className="composer-row">
                <button type="button" id="attach" className="icon-btn attach" aria-label={t("att.label")} title={t("att.title")}><I n="plus" /></button>{/* (Stage 9.9c, D466, F16) "+" */}
                <input type="file" id="file-input" multiple hidden />
                {/* the model and thinking chips (web/features/model-chip; with no session open the home's project and environment
                    before them, web/features/home), plan mode's chip, Stop and Send (web/features/composer) */}
                <HostPart tag="span" id="hm-tools" className="host-part" />
                <HostPart tag="span" id="chip-host" className="host-part" />
                <HostPart tag="span" id="plan-chip-host" className="plan-chip-host" />
                <span className="row-push" aria-hidden="true"></span>
                <Place name="composer.rowEnd" />{/* (Stage 12.4o) the context gauge: web/features/ctx ComposerMeter */}
                <HostPart tag="span" id="composer-send" className="host-part" />
              </div>
            </form>
            <Place name="composer.afterForm" />
          </div>
          <Place name="main.end" />
        </main>
        {/* (Stage 9.8d) the right panel: its tabs (wave 9.9) and their bodies, web/features/aside */}
        <HostPart id="aside" className="aside" hidden />
        {/* settings (#settings/<tab>): web/features/settings */}
        <HostPart id="settings" className="settings" hidden />
        <Place name="app.end" />
      </div>
      {/* the modals over everything, outside #app (#app is inert behind them), in stacking order: the folder picker
          (web/features/picker), Changes (web/features/changes), the confirmation (web/features/frame), the context dialog
          (web/features/ctx), the file viewer (web/features/viewer) */}
      <HostPart id="picker" className="picker" hidden />
      <HostPart id="changes" className="confirm changes" hidden />
      <HostPart id="confirm" className="confirm" hidden />
      <HostPart id="ctx-dialog" className="confirm" hidden />
      <HostPart id="viewer" className="confirm viewer" hidden />
    </>
  );
}

/** The frame in the page's language: drawn again when it switches. */
export function Shell() {
  useLocale();
  useLayoutEffect(useDock, []);
  return <ShellView t={tr} icons={iconsUrl()} />;
}

/**
 * (Stage 9.8d, D459) The floating parts' room: .main's --dock-top (the top bar's bottom; the find bar floats under it,
 * over the log, so a match it centers does not move when the bar shows) and --dock (the composer's wrap's height), the log's and the empty view's padding (web/styles/shell.css), measured on
 * every size change. A log at its end stays there when the room changes (the composer grew a line).
 */
function useDock(): (() => void) | void {
  const main = document.querySelector<HTMLElement>(".main"), log = document.getElementById("log");
  if (!main || !log || typeof ResizeObserver !== "function") return;
  const top = main.querySelector<HTMLElement>(".topbar"), wrap = main.querySelector<HTMLElement>(".composer-wrap");
  if (!top || !wrap) return;
  let last = "";
  const measure = () => {
    const m = main.getBoundingClientRect();
    if (!m.height) return;
    const px = (n: number) => `${Math.max(0, Math.round(n))}px`;
    const dockTop = px(top.getBoundingClientRect().bottom - m.top), dock = px(m.bottom - wrap.getBoundingClientRect().top);
    if (`${dockTop} ${dock}` === last) return;
    last = `${dockTop} ${dock}`;
    const end = log.scrollHeight - log.scrollTop - log.clientHeight < 2;
    main.style.setProperty("--dock-top", dockTop);
    main.style.setProperty("--dock", dock);
    if (end) callPort("logToEnd"); // (the log's one scroll to its end: web/features/transcript/scroll.ts, Stage 12.3v)
  };
  const ro = new ResizeObserver(measure);
  // (border-box: the wrap's padding changes with the view — :root[data-view=empty] — and its content box does not)
  for (const n of [main, top, wrap]) ro.observe(n, { box: "border-box" });
  measure();
  return () => ro.disconnect();
}
