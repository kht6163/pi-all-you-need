// All designs' inside (Stage 4.5b, D209; after pi-pocket (MIT) 4a8dbaa8 "All artifacts" and e70e46a3, its session
// cards' own styles; React since Stage 8.3j, D418 — this file is its lazy chunk): one list of every design in every
// session (GET /api/design/all, read when it opens; no live updates while it shows). A card per session (its project's
// color, its title linking to it, its project and branch, the time of its newest design), the session with the newest
// design first; in it a row per design: HTML or Archify, its title (else its name), the current version's number, how
// many comments nobody resolved, the time of that version. A row opens its session's canvas on that design and version
// (a view, not a mark: also while the "design" switch is off); the session's title opens the session. A search keeps
// the designs and sessions whose words hold every word typed. Server strings go in as text only.
import { useLayoutEffect, type MouseEvent } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon, UiInput } from "../../ui/controls.tsx";
import { SEARCH } from "./AdSheet.tsx";
import { ad, adPick, closeAllDesigns, type AdSession } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { allDesignsCount, allDesignsGroups, allDesignsLabel, allDesignsMore, allDesignsVersion, allDesignsWhat } from "../../lib/all-designs.ts";
import { fullTime, projectColor, projectLabel, relTime, sessionTitle } from "../../lib/core-sessions.ts";

const project = (id: string | undefined) => (id ? page.projectById(id) : undefined);
const desktop = () => typeof matchMedia === "function" ? !matchMedia("(max-width: 899px)").matches && !matchMedia("(pointer: coarse)").matches : true;

/** One session's card: its head and a row per design; "N more designs" when the server left some out. */
export function AdGroup({ g, now }: { g: AdSession; now: number }) {
  const t = useT();
  const p = project(g.projectId);
  const name: string = sessionTitle(g.title);
  const where = [p ? projectLabel(p) : "", g.branch].filter(Boolean).join(" · ");
  return (
    <section className="ad-group" data-sid={g.id} aria-label={name}>
      <div className="ad-head">
        <span className="proj-sq ad-sq" data-color={projectColor(p)} aria-hidden="true" />
        <a className="ad-session" href={`#${g.id}`} data-go={g.id} data-ad-key={`s:${g.id}`} title={t("ad.openSession", { title: name })}>
          <span className="ad-session-name">{name}</span>
          {where ? <span className="ad-where">{where}</span> : null}
        </a>
        <span className="ad-when" title={fullTime(g.at)}>{relTime(g.at, now)}</span>
      </div>
      {g.designs.map((d) => {
        const label: string = allDesignsLabel(d), v = allDesignsVersion(d) as { text: string; title: string }, at: string = relTime(d.at, now);
        return (
          <button key={d.id} className="ad-row" type="button" data-sid={g.id} data-did={d.id} data-ad-key={`d:${g.id}:${d.id}`} aria-label={t("ad.rowLabel", { name: label, version: v.title, time: at })}>
            <Icon name={d.source === "archify" ? "git-branch" : "code"} cls="ad-icon" />
            <span className="ad-main"><span className="ad-name">{label}</span><span className="ad-what">{allDesignsWhat(d)}</span></span>
            {d.open ? <span className="ad-open" title={t("ad.openComments", { count: d.open })}><Icon name="message" /><span>{String(d.open)}</span></span> : null}
            <span className="ad-side"><span className="ad-version" title={v.title}>{v.text}</span><span className="ad-time" title={fullTime(d.at)}>{at}</span></span>
          </button>
        );
      })}
      {g.more ? <p className="ad-more">{t("ad.moreDesigns", { count: g.more })}</p> : null}
    </section>
  );
}

function click(e: MouseEvent<HTMLDivElement>): void {
  const target = e.target as Element;
  const go = target.closest<HTMLAnchorElement>("a[data-go]");
  if (go) { if (go.dataset.go === page.currentSession()) { e.preventDefault(); closeAllDesigns(false); } return; } // (another: the link's hashchange closes it)
  const b = target.closest<HTMLButtonElement>("button.ad-row");
  if (b) adPick(b.dataset.sid!, b.dataset.did!);
}

export default function AdBody() {
  const t = useT();
  const s = useStore(ad, (x) => x);
  const v = s.view, now = Date.now();
  // (each opening: the search on a desktop, Close on a phone — its keyboard comes up only when asked for)
  useLayoutEffect(() => {
    const n = desktop() ? document.querySelector<HTMLElement>(SEARCH) : document.getElementById("ad-close");
    n?.focus();
  }, [s.run]);
  const out = [];
  let sub = "";
  if (!v) out.push(<p key="empty" className="ad-empty">{s.error ? t("ad.failed", { error: s.error }) : t("ad.loading")}</p>);
  else {
    const groups: AdSession[] = allDesignsGroups(v, s.query, (id: string) => { const p = project(id); return p ? projectLabel(p) : ""; });
    const n = allDesignsCount(groups);
    sub = v.sessions.length ? t("ad.sub", { count: n.designs, sessions: n.sessions }) : "";
    if (s.error) out.push(<p key="stale" className="ad-empty ad-stale">{t("ad.failed", { error: s.error })}</p>);
    if (!v.on && v.sessions.length) out.push(<p key="off" className="ad-note">{t("ad.off")}</p>);
    if (!v.sessions.length) out.push(<p key="none" className="ad-empty">{t(v.on ? "ad.emptyOn" : "ad.empty")}</p>);
    else if (!groups.length) out.push(<p key="nomatch" className="ad-empty">{t("ad.noMatch", { q: s.query.trim() })}</p>);
    for (const g of groups) out.push(<AdGroup key={`g:${g.id}`} g={g} now={now} />);
    const more: string = allDesignsMore(v);
    if (more) out.push(<p key="more" className="ad-more ad-more-sessions">{more}</p>);
  }
  return (
    <>
      <div className="ad-top">
        <div className="ad-titles">
          <h2 className="cf-title ad-title" id="ad-title"><Icon name="panel" /><span className="ad-title-text">{t("ad.title")}</span></h2>
          <p className="ad-sub" id="ad-sub">{sub}</p>
        </div>
        <UiInput uiKey="ad-q" cls="ad-search" value={s.query} lead="search" placeholder={t("ad.search")} label={t("ad.search")} onInput={(q) => ad.setState({ query: q })} />
        <button className="icon-btn bp-close ad-close" id="ad-close" type="button" aria-label={t("ad.close")} title={t("ad.close")} onClick={() => closeAllDesigns(true)}><Icon name="x" /></button>
      </div>
      <div className="ad-body" id="ad-body" onClick={click}>{out}</div>
    </>
  );
}
