// A team's own parts in the log and over the composer (Stage 8.6j; was app.d/teams.js fillTeamMessage / tmSyncBar /
// teamResume, Stage 3.3g, D97; 5.0h, D266; 5.8t, D319). A team message (item type "team-message": what one session of
// a team sent another with the team tool) is a card, not a user bubble: who sent it (a link to that session) and to
// whom, the end of a member's run when it says so, its time, Original (the whole text as the target's model got it,
// lib teamRawText) and the message as Markdown (web/features/rich fillMarkdown, a DOM island: it streams in place). While the open
// session's team is paused (state.team.relay.paused: 20 messages without a person) the bar above the composer
// (#tm-bar) says so with Continue (POST /api/sessions/:id/team {action: "resume"}; writing a message resumes it too).
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { pageStores } from "../../core/stores.ts";
import { fillMarkdown } from "../rich/markdown.ts";
import { eidOf, MsgTime, useRow } from "../transcript/items.tsx";
import type { RowView } from "../transcript/rows.tsx";
import { iconHref } from "../../core/icons.ts";

type TeamItem = { from?: string; fromId?: string; to?: string; note?: string; clipped?: boolean; at?: number; text?: string };
const lib = () => pageLib() as { teamRawText: (item: unknown) => string; teamPaused: (state: unknown) => { sent: number; max: number } | null; requestErrorText: (c?: string, m?: string, p?: unknown) => string };
const NOTES = ["answer", "failed", "stopped", "stalled"];

/** The message as Markdown in this session (fillMarkdown: its images, mentions and code blocks; text only otherwise). */
function Markdown({ text, sid }: { text: string; sid: string | null }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) fillMarkdown(ref.current, text, sid);
  });
  return <div ref={ref} className="md tm-body" />;
}

/** The log row of item "team-message" (a row view since Stage 8.8a; was a vanilla row with this inside as an island). */
export const TeamMessageRow: RowView = ({ item, rowKey, rowRef }) => {
  const [, cb] = useRow<HTMLDivElement>(rowRef, {});
  const sid = useStore(pageStores().session, (s) => s.sid);
  return (
    <div ref={cb} className="tm-msg" data-from="team" data-key={rowKey} {...eidOf(item)}>
      <TeamMessage item={item} sid={sid} />
    </div>
  );
};

/** What a team message's row shows: its head (from, to, the note, the time, Original) and the text. */
export function TeamMessage({ item, sid }: { item: TeamItem; sid: string | null }): ReactNode {
  const t = useT();
  const [raw, setRaw] = useState(false);
  const note = NOTES.includes(item.note ?? "") ? item.note! : "";
  const who = item.from === "lead" ? t("team.fromLead") : t("team.from", { name: item.from || "?" });
  return (
    <>
      <div className="tm-head">
        <svg className="i" aria-hidden="true"><use href={iconHref("message")} /></svg>
        {item.fromId ? <a className="tm-from" href={`#${item.fromId}`} title={t("team.openTitle")}>{who}</a> : <span className="tm-from">{who}</span>}
        {item.to ? <span className="tm-to">{t("team.to", { name: item.to === "lead" ? t("team.lead") : item.to })}</span> : null}
        {/* (Stage 5.0h, D266) the end of a member's run, told to its lead by itself; (5.0i) the stall watch's word */}
        {note ? <span className="tm-note" data-note={note} title={t("team.noteTitle")}>{t(`team.note.${note}`)}</span> : null}
        <MsgTime at={item.at} />
        <button type="button" className="chip-btn sa-raw" title={t("report.rawTitle")} aria-pressed={raw} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setRaw(!raw); }}>{t("report.raw")}</button>
      </div>
      {raw ? <pre className="term tm-raw-text">{lib().teamRawText(item)}</pre> : <Markdown text={item.text || ""} sid={sid} />}
      {item.clipped ? <p className="tm-cut">{t("team.cut")}</p> : null}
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
    if (!loggedOut(err)) page.notice(() => (e.code ? lib().requestErrorText(e.code, e.message, e.params) : t("team.resumeFailed")), "error");
  } finally { if (b) b.disabled = false; }
}

/** The bar above the composer while the open session's team is paused (drawn into #tm-bar, whose `hidden` it sets). */
export function TeamBar({ host }: { host: HTMLElement }): ReactNode {
  const t = useT();
  const sid = useStore(pageStores().session, (s) => s.sid);
  const state = useStore(pageStores().session, (s) => s.state);
  const paused = sid && state ? lib().teamPaused(state) : null;
  useLayoutEffect(() => { host.hidden = !paused; });
  if (!paused) return null;
  return (
    <>
      <svg className="i" aria-hidden="true"><use href={iconHref("users")} /></svg>
      <span className="tm-bar-text">{t("team.paused", { max: paused.max })}</span>
      <button type="button" className="btn btn-outline btn-sm tm-resume tm-resume-bar" title={t("team.resumeTitle")} onClick={(e) => { void teamResume(e.currentTarget); }}>{t("team.resume")}</button>
    </>
  );
}
