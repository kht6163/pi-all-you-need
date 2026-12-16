// A team's own parts in the log (Stage 8.6j; was app.d/teams.js fillTeamMessage, Stage 3.3g, D97; 5.0h, D266; 5.8t, D319). A team message (item type "team-message": what one session of
// a team sent another with the team tool) is a card, not a user bubble: who sent it (a link to that session) and to
// whom, the end of a member's run when it says so, its time, Original (the whole text as the target's model got it,
// lib teamRawText) and the message as Markdown (web/features/rich fillMarkdown, a DOM island: it streams in place).
// (Stage 12.6g, D656) The paused team's bar (#tm-bar) and its Continue are gone with the relay count.
// (Stage 10.0d, D471; sheet s6 Team) A message is a Trace row of the session's log (sent or got, from → to, the note as
// a word — a failure red —, its first line; unfolded: the Markdown, Original, the cut note).
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { pageStores } from "../../core/stores.ts";
import { fillMarkdown } from "../rich/markdown.ts";
import { eidOf, MsgTime, useRow, useScope, useSid } from "../transcript/items.tsx";
import type { RowView } from "../transcript/rows.tsx";
import { iconHref } from "../../core/icons.ts";
import { teamRawText } from "../../lib/report-view.ts";
import { teamOf } from "../../lib/teams.ts";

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
