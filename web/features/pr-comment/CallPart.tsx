// The part of a pr_comment card under the call (Stage 3.5b, D115; React since Stage 8.3g; a lazy chunk): drawn into the
// card body's first child, <div class="prc-call" data-state> (the toolCard hook puts it back each time fillTool rebuilds
// the body). While the proposal waits: the repository (on its own, apart from the PR's title) with its visibility, a
// "first time" badge when nothing was posted there from this project yet, a hint when a message a person did not send
// came lately, the bots line, the links' hosts, the body exactly as it would be posted (text, every line: no inner
// scroll), its size, and Post… (the confirm dialog: Cancel has the focus; a red button) / Reject; nothing is focused by
// itself. Then what became of it (posted with its link, not posted, rejected, may have been posted with the PR's link)
// here and as a badge on the card's line. A card draws a proposal only when the session has one with the call's id
// AND nonce (a fork or a resend shows calls of proposals that are not its own: one line, no buttons).
import { useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { cur, prcCalls, prcList, prcLoad, prcRender, prcTake, prcUi } from "./calls.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { prCommentConfirmRows, prCommentFind, prCommentList, prCommentReason, prCommentWarnings } from "../../lib/pr-comment.ts";

export type PrcItem = { id: string; name: string; prComment: { id: number; nonce: string } };

/** The focus on tool card `n`'s line when it was lost (app.js lineFocus; a button kept but disabled counts as lost). */
function lineFocus(n: HTMLElement): void {
  const sm = n.isConnected && n.querySelector<HTMLElement>(":scope > summary");
  const a = document.activeElement;
  if (sm && (!a || a === document.body || !a.isConnected || (a as HTMLButtonElement).disabled)) sm.focus();
}

/** Post… (after the confirm dialog) or Reject under the call; the answer's proposals redraw the cards. */
async function prcAct(n: HTMLElement, item: PrcItem, p: any, act: "post" | "reject"): Promise<void> {
  const sid = cur();
  if (!sid || prcCalls.busy) return;
  if (act === "post") {
    // (every argument a function: a language switch while it is open draws it again; no `plain`: a red button for a
    // public write that cannot be taken back)
    const yes = await page.confirmDanger({ title: () => t("prc.confirmTitle"), body: () => prCommentConfirmRows(p), ok: () => t("prc.post"), cancel: () => t("prc.cancel") });
    if (!yes || cur() !== sid || prcCalls.busy) return;
  }
  prcCalls.busy = p.id;
  prcCalls.msg = null;
  const seq0 = prcCalls.seq;
  flushSync(prcRender);
  // (the redraw took the focused button away: the card's line holds it while the post runs)
  lineFocus(n);
  try {
    const r = await api(`/api/sessions/${encodeURIComponent(sid)}/pr-comment`, { method: "POST", body: JSON.stringify(act === "post" ? { action: "post", id: p.id, expect: p.hash } : { action: "reject", id: p.id }) });
    prcCalls.busy = 0;
    // (Stage 9.3m) a read that began while this was under way (the state's rev: this outcome, or another proposal the
    // agent made meanwhile) is newer than this answer's list: the answer shows the outcome now, a read again the rest
    // (taking it alone dropped a newer proposal's card to "missing" until the next change)
    const newer = prcCalls.seq !== seq0;
    flushSync(() => prcTake(sid, prCommentList(r)));
    if (newer && cur() === sid) void prcLoad(sid);
  } catch (err) {
    prcCalls.busy = 0;
    const e = err as ApiError;
    if (!loggedOut(err)) prcCalls.msg = { id: item.id, code: e.code || "", fn: () => (e.code ? requestErrorText(e.code, e.message, e.params) : t("prc.requestFailed")) };
    // (the outcome may have been stored: pending again, failed, unknown) the cards show what is there now
    if (cur() === sid) void prcLoad(sid);
    flushSync(prcRender);
  }
  // the buttons may be gone: the focus goes to the card's line
  lineFocus(n);
}

/** What the card shows now: loading, missing (not this session's), or the proposal's status. */
const shown = (p: any, list: unknown[] | null): string => (!list ? "loading" : !p ? "missing" : p.status);

const Link = ({ href, children }: { href: string; children: string }) => <a className="prc-link" href={href} target="_blank" rel="noopener noreferrer">{children}</a>;

/** `host`: the .prc-call the part draws into; `nonce`: a new one each fillTool (the badge goes back on the new summary). */
export default function CallPart({ n, item, host }: { n: HTMLElement; item: PrcItem; host: HTMLElement; nonce: number }) {
  const tt = useT();
  useStore(prcUi, (s) => s.rev);
  const sid = cur();
  const list = sid ? prcList(sid) : null;
  const p: any = list ? prCommentFind(list, item.prComment) : null;
  const st = shown(p, list);
  const busy = !!p && prcCalls.busy === p.id;
  // the request's error line, unless the stored outcome says it already (failed, unknown, pending again with its code)
  const m0 = prcCalls.msg && prcCalls.msg.id === item.id ? prcCalls.msg : null;
  const msg = m0 && !(p && (st === "failed" || st === "unknown" || (m0.code && p.error === m0.code))) ? m0.fn() : "";
  const waits = st === "pending" || st === "posting";
  // the box's state, the line's badge (fillTool rebuilds the summary: put back each time), the card opened for a decision
  useLayoutEffect(() => {
    host.hidden = st === "loading";
    if (st === "loading") delete host.dataset.state; else host.dataset.state = st;
    const sm = n.querySelector(":scope > summary");
    let badge = sm && sm.querySelector<HTMLElement>(":scope > .prc-call-badge");
    if (st === "loading") { badge?.remove(); return; }
    if (sm) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "badge prc-call-badge";
        const chev = sm.querySelector(":scope > .chev");
        if (chev) chev.before(badge); else sm.append(badge);
      }
      badge.dataset.state = st;
      badge.textContent = tt(`prc.badge.${st}`);
    }
    if (waits) {
      // the decision waits: the card (and its tool group, unless the reader folded it) opens for it
      if (!n.dataset.user) (n as HTMLDetailsElement).open = true;
      const g = n.closest(".tool-group");
      if (g) page.openToolGroup(g);
    }
  });
  if (st === "loading") return null;
  if (st === "missing") return <p className="prc-outcome">{tt("prc.missing")}</p>;
  return (
    <>
      {/* the target: the repository on its own (isolated: what it says is what is posted to), its visibility, the PR */}
      <p className="prc-head">
        <span className="prc-repo">{p.repo}</span>
        <span className="prc-num">{`#${p.number}`}</span>
        <span className="badge prc-vis" data-private={p.private ? "1" : ""}>{tt(p.private ? "prc.private" : "prc.public")}</span>
        {waits && p.firstRepo ? <span className="badge prc-first">{tt("prc.firstRepo")}</span> : null}
      </p>
      {/* (a line of its own under the head: a long hint wraps at phone width, a badge would not) */}
      {waits && p.auto ? <p className="prc-auto">{tt("prc.auto", { source: tt(`prc.auto.${p.auto}`) })}</p> : null}
      {p.title ? <p className="prc-title">{p.title}</p> : null}
      {waits ? (
        <>
          <p className="prc-warn">{tt("prc.botsWarn")}</p>
          {(prCommentWarnings(p) as [string, Record<string, unknown>][]).map(([key, params], i) => <p key={i} className="prc-warn">{tt(key, params)}</p>)}
          <div className="prc-body">{p.body}</div>
          <p className="prc-size">{tt("prc.size", { lines: p.lines, chars: p.chars })}</p>
          {p.masked ? <p className="prc-note">{tt("prc.masked")}</p> : null}
          {st === "pending" && p.error ? <p className="prc-note prc-again" role="alert">{tt("prc.notPostedAgain", { reason: prCommentReason(p.error, p.errorParams) })}</p> : null}
          {st === "posting" ? <p className="prc-outcome">{tt("prc.posting")}</p> : (
            <div className="prc-actions">
              <button type="button" className="btn btn-sm btn-primary prc-post" disabled={busy || p.masked || !p.hash} onClick={() => { if (!prcCalls.busy) void prcAct(n, item, p, "post"); }}>{tt("prc.postAsk")}</button>
              <button type="button" className="btn btn-sm btn-outline prc-reject" disabled={busy} onClick={() => { if (!prcCalls.busy) void prcAct(n, item, p, "reject"); }}>{tt("prc.reject")}</button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="prc-outcome">
            {st === "posted" ? <>{tt("prc.posted")} {p.commentUrl ? <Link href={p.commentUrl}>{tt("prc.openComment")}</Link> : null}</>
              : st === "rejected" ? tt("prc.rejected")
              : st === "failed" ? tt("prc.failed", { reason: prCommentReason(p.error || "prc_gh_failed", p.errorParams) })
              : <>{tt("prc.unknown")} {p.url ? <Link href={p.url}>{tt("prc.openPr", { number: p.number })}</Link> : null}</>}
          </p>
          <div className="prc-body prc-body-done">{p.body}</div>
        </>
      )}
      {msg ? <p className="pv-meta error prc-msg" role="alert">{msg}</p> : null}
    </>
  );
}
