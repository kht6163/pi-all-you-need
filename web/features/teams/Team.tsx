// A team's own parts in the log and over the composer (Stage 8.6j; was app.d/teams.js fillTeamMessage / tmSyncBar /
// teamResume, Stage 3.3g, D97; 5.0h, D266; 5.8t, D319). A team message (item type "team-message": what one session of
// a team sent another with the team tool) is a card, not a user bubble: who sent it (a link to that session) and to
// whom, the end of a member's run when it says so, its time, Original (the whole text as the target's model got it,
// lib teamRawText) and the message as Markdown (web/features/rich fillMarkdown, a DOM island: it streams in place). While the open
// session's team is paused (state.team.relay.paused: 20 messages without a person) the bar above the composer
// (#tm-bar) says so with Continue (POST /api/sessions/:id/team {action: "resume"}; writing a message resumes it too).
// (Stage 10.0d, D471; sheet s6 Team) A message is a Trace row of the session's log (sent or got, from → to, the note as
// a word — a failure red —, its first line; unfolded: the Markdown, Original, the cut note); the pause is a question card
// (Continue its one main button, "Write to the team" the composer).
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { pageStores } from "../../core/stores.ts";
import { fillMarkdown } from "../rich/markdown.ts";
import { eidOf, MsgTime, useRow, useScope, useSid } from "../transcript/items.tsx";
import type { RowView } from "../transcript/rows.tsx";
import { iconHref } from "../../core/icons.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { teamRawText } from "../../lib/report-view.ts";
import { teamOf, teamPaused } from "../../lib/teams.ts";

type TeamItem = { from?: string; fromId?: string; to?: string; note?: string; clipped?: boolean; at?: number; text?: string };
const NOTES = ["answer", "failed", "stopped", "stalled"];

/** The message as Markdown in this session (fillMarkdown: its images, mentions and code blocks; text only otherwise). */
function Markdown({ text, sid }: { text: string; sid: string | null }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) fillMarkdown(ref.current, text, sid);
  });
  return <div ref={ref} className="md tm-body" />;
}

const who = (state: unknown): string => { const tm = (teamOf as (x: unknown) => { role: string; name?: string } | null)(state); return tm ? (tm.role === "lead" ? "lead" : tm.name || "") : ""; };
/** The log row of item "team-message" (a row view since Stage 8.8a; was a vanilla row with this inside as an island). */
export const TeamMessageRow: RowView = ({ item, rowKey, rowRef }) => {
  const [, cb] = useRow<HTMLDetailsElement>(rowRef, {});
  const sc = useScope(), sid = useSid(); // (Stage 11.3j: a preview's session in a preview)
  // sent or got, as this session sees it: a lead sent what came from the lead, a member what came from its name
  const mine = useStore(pageStores().session, (s) => who(s.state)), me = sc ? who(sc.state) : mine;
  const sent = !!me && item.from === me;
  return (
    <details ref={cb} className="tool tm-msg msg" data-from="team" data-key={rowKey} {...eidOf(item)}>
      <TeamMessage item={item} sid={sid} sent={sent} />
    </details>
  );
};

/** What a team message's row shows: its head (sent / got, from → to, the note, the first line, the time), unfolded the text and Original. */
export function TeamMessage({ item, sid, sent = false }: { item: TeamItem; sid: string | null; sent?: boolean }): ReactNode {
  const t = useT();
  const [raw, setRaw] = useState(false);
  const note = NOTES.includes(item.note ?? "") ? item.note! : "";
  const from = item.from === "lead" ? t("team.lead") : item.from || "?";
  const first = (item.text || "").split("\n").find((l) => l.trim()) || "";
  return (
    <>
      <summary className="tm-head">
        <span className="verb">{t(sent ? "team.sent" : "team.got")}</span>
        <span className="tm-who">
          {item.fromId ? <a className="tm-from" href={`#${item.fromId}`} title={t("team.openTitle")}>{from}</a> : <span className="tm-from">{from}</span>}
          {item.to ? <><span className="tm-arrow" aria-hidden="true"> → </span><span className="tm-to" aria-label={t("team.to", { name: item.to === "lead" ? t("team.lead") : item.to })}>{item.to === "lead" ? t("team.lead") : item.to}</span></> : null}
        </span>
        {/* (Stage 5.0h, D266) the end of a member's run, told to its lead by itself; (5.0i) the stall watch's word */}
        {note ? <em className={`badge tm-note ${note === "failed" ? "st-fail" : "st-q"}`} data-note={note} title={t("team.noteTitle")}>{t(`team.note.${note}`)}</em> : null}
        {first ? <span className="tm-q">{first}</span> : null}
        <MsgTime at={item.at} />
        <svg className="i chev" aria-hidden="true"><use href={iconHref("chevron")} /></svg>
      </summary>
      <div className="tool-body tm-b">
        <button type="button" className="lnk sa-raw" title={t("report.rawTitle")} aria-pressed={raw} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setRaw(!raw); }}>{t("report.raw")}</button>
        {raw ? <pre className="term tm-raw-text">{teamRawText(item)}</pre> : <Markdown text={item.text || ""} sid={sid} />}
        {item.clipped ? <p className="tm-cut">{t("team.cut")}</p> : null}
      </div>
    </>
  );
}

/** Continue: the open session's team's relay count back to 0 (its lead's or a member's). `b`: the button, off meanwhile. */
export async function teamResume(b?: HTMLButtonElement | null): Promise<void> {
  const sid = pageStores().session.getState().sid;
  if (!sid) return;
  if (b) b.disabled = true;
  try {
    await api(`/api/sessions/${sid}/team`, { method: "POST", body: JSON.stringify({ action: "resume" }) });
    if (sid === pageStores().session.getState().sid) page.notice(() => t("team.resumed"), "info");
  } catch (err) {
    const e = err as ApiError;
    if (!loggedOut(err)) page.notice(() => (e.code ? requestErrorText(e.code, e.message, e.params) : t("team.resumeFailed")), "error");
  } finally { if (b) b.disabled = false; }
}

/** The question card above the composer while the open session's team is paused (drawn into #tm-bar, whose `hidden`
 *  it sets; Stage 10.0d: was a bar): what happened, "Write to the team" (the composer: writing resumes it), Continue. */
export function TeamBar({ host }: { host: HTMLElement }): ReactNode {
  const t = useT();
  const sid = useStore(pageStores().session, (s) => s.sid);
  const state = useStore(pageStores().session, (s) => s.state);
  const paused = sid && state ? teamPaused(state) : null;
  useLayoutEffect(() => { host.hidden = !paused; });
  if (!paused) return null;
  return (
    <>
      <div className="tm-card-h tm-asking">
        <svg className="i" aria-hidden="true"><use href={iconHref("users")} /></svg>
        <h3 className="tm-card-t">{t("team.stuck")}</h3>
      </div>
      <p className="tm-bar-text">{t("team.paused", { max: paused.max })}</p>
      <div className="card-f">
        <button type="button" className="btn btn-sm tm-write" onClick={() => document.getElementById("text")?.focus()}>{t("team.write")}</button>
        <button type="button" className="btn btn-primary btn-sm tm-resume tm-resume-bar" title={t("team.resumeTitle")} onClick={(e) => { void teamResume(e.currentTarget); }}>{t("team.resume")}</button>
      </div>
    </>
  );
}
