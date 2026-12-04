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
import { HostPart, Place } from "./places.tsx";
import { iconsUrl } from "./icons.ts";
import { t as tr, useLocale } from "./i18n.ts";

type T = (key: string) => string;

/** The frame: t for its texts, `icons` the sprite's URL (an icon is `${icons}#i-name`). */
export function ShellView({ t, icons }: { t: T; icons: string }) {
  const I = ({ n }: { n: string }) => <svg className="i"><use href={`${icons}#i-${n}`} /></svg>;
  return (
    <>
      {/* the login form (--auth token): web/features/frame */}
      <HostPart id="login" className="login" hidden />
      <div id="app" className="app" hidden>
        <aside className="sidebar" id="sidebar" aria-label={t("sidebar.label")}>
          <div className="side-head">
            <div className="brand"><span className="logo">π</span><span>piayn</span></div>
            <Place name="side.beforeClose" />
            <button id="side-close" className="icon-btn" aria-label={t("sidebar.close")} title={t("sidebar.close")}><I n="panel" /></button>
          </div>
          <div className="side-actions">
            {/* "New session" in the target project; the chevron opens the project chooser (#project-menu: web/features/menus) */}
            <div className="new-row">
              <button id="new" className="btn btn-outline new-btn"><I n="plus" /><span>{t("session.new")}</span></button>
              <button id="new-pick" className="btn btn-outline new-pick" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="project-menu" aria-label={t("project.choose")} title={t("project.choose")}><I n="chevron-down" /></button>
            </div>
            <div className="search-row">
              <label className="search"><I n="search" /><input id="search" type="search" placeholder={t("search.placeholder")} aria-label={t("search.placeholder")} autoComplete="off" enterKeyHint="go" /></label>
              {/* session tags' filter button (web/features/session-tags); the launcher's button (#launcher, its keys: web/features/launcher) */}
              <HostPart tag="span" id="tag-filter-slot" className="tag-filter-slot" />
              <button id="launch-btn" className="launch-btn" type="button" aria-haspopup="dialog" aria-controls="launcher"><I n="command" /><kbd id="search-kbd">Ctrl K</kbd></button>
            </div>
            <HostPart id="tag-filter" className="tag-filter" role="group" hidden />
            {/* the list's view radios: web/features/sidebar SideView */}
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
          <header className="topbar">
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
            <button id="new-top" className="icon-btn only-mobile" aria-label={t("session.new")} title={t("session.new")}><I n="plus" /></button>
          </header>
          {/* find in session: web/features/find */}
          <HostPart id="find" className="find-bar view-chat" role="search" hidden />
          <section id="log" className="log view-chat"><HostPart id="forked" className="col forked" hidden /><Place name="log.afterForked" /><div id="earlier" className="col earlier" hidden><button id="earlier-btn" className="earlier-btn" type="button"><I n="arrow-up" /><span></span></button><div id="hist" className="hist"></div></div><HostPart id="col" className="col" /></section>
          <section className="empty view-empty">
            <div className="empty-inner">
              <div className="logo logo-lg">π</div>
              <h2 className="empty-title">{t("empty.title")}</h2>
              <p id="empty-sub" className="empty-sub"></p>
              <button id="setup-cta" className="btn btn-primary setup-cta" type="button" hidden><I n="plug" /><span>{t("empty.setupCta")}</span></button>
              <div className="chips">
                <button type="button" className="chip-btn">{t("chip.summarize")}</button>
                <button type="button" className="chip-btn">{t("chip.fixTests")}</button>
                <button type="button" className="chip-btn">{t("chip.readmeInstall")}</button>
                <button type="button" className="chip-btn">{t("chip.reviewCommits")}</button>
              </div>
            </div>
          </section>
          <div className="composer-wrap">
            <button id="jump-latest" className="jump-latest" type="button" aria-label={t("log.jumpLatest")} title={t("log.jumpLatest")} hidden><I n="arrow-down" /><span>{t("log.jumpLatestShort")}</span></button>
            {/* the open session's Ask cards (web/features/ask), what a Stop held and the queue (web/features/queue), plan mode's bar */}
            <HostPart id="ask-dock" className="ask-dock" hidden />
            <Place name="composer.beforeQueue" />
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
            <form id="form" className="composer">
              {/* the draft's attachment chips and the box (textarea#text, uncontrolled): web/features/composer */}
              <Place name="form.beforeAtts" />
              <HostPart tag="ul" id="attachments" className="attachments" aria-label={t("composer.attachments")} hidden />
              <HostPart tag="span" id="composer-box" className="host-part" />
              <div className="composer-row">
                <button type="button" id="attach" className="icon-btn attach" aria-label={t("att.label")} title={t("att.title")}><I n="paperclip" /></button>
                <input type="file" id="file-input" multiple hidden />
                {/* the model and thinking chips (web/features/model-chip), plan mode's chip, Stop and Send (web/features/composer) */}
                <HostPart tag="span" id="chip-host" className="host-part" />
                <HostPart tag="span" id="plan-chip-host" className="plan-chip-host" />
                <span className="hint hide-mobile">{t("composer.hint")}</span>
                <HostPart tag="span" id="composer-send" className="host-part" />
              </div>
            </form>
            <Place name="composer.afterForm" />
          </div>
          <Place name="main.end" />
        </main>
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
  return <ShellView t={tr} icons={iconsUrl()} />;
}
