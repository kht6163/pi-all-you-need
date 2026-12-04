// The part of a remember card under the call (Stage 3.2f; adapted from pi-pocket (MIT) web/sheets/memory.js LessonCall;
// React since Stage 8.2e): drawn into a <div class="mem-call-host"> (display:contents) the toolCard hook puts at the
// top of the card's body (fillTool rebuilds the body: the hook puts it back each time). While what the call proposed
// waits: the proposal (a new note, new text for a note in force with the old text struck through, or forgetting one)
// with Approve / Edit (a new note: Settings > Memory's editor on it) / Reject, and the card opens for it (unless the
// user folded it by hand); after a decision: what became of it. The card's line carries a badge saying the same
// (fillTool rebuilds the summary: put back after each draw). Every string is text.
import { useEffect, useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { currentProjectId, memCallAct, memCallNotes, memCalls, memUi, openMemory } from "./calls.ts";
import { memoryCallState } from "../../lib/memory.ts";

const HEAD: Record<string, string> = { add: "mem.call.add", update: "mem.call.update", remove: "mem.call.remove" };
export type CallItem = { id: string; name: string; memory: { id: number; kind?: string; text?: string } };

/** `nonce`: a new one each fillTool (the badge is put back on the new summary). */
export function CallPart({ n, item }: { n: HTMLElement; item: CallItem; nonce: number }) {
  const t = useT();
  useStore(memUi, (s) => s.rev);
  const pid = currentProjectId();
  const notes = pid && memCalls.pid === pid ? memCalls.notes : null;
  const st = pid ? memoryCallState(item.memory, notes) : null;
  // the notes: loaded once per project (a failed load waits for the next change)
  useEffect(() => { if (pid) memCallNotes(pid); });
  // the line's badge (and the card opened for a waiting decision), after each draw and each fillTool (nonce)
  useLayoutEffect(() => {
    const sm = n.querySelector(":scope > summary");
    let badge = sm && sm.querySelector<HTMLElement>(":scope > .mem-call-badge");
    if (!st || st.state === "loading") { badge?.remove(); return; }
    if (sm) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "badge mem-call-badge";
        const chev = sm.querySelector(":scope > .chev");
        if (chev) chev.before(badge); else sm.append(badge);
      }
      badge.dataset.state = st.state;
      badge.textContent = t(`mem.call.badge.${st.state}`);
    }
    if (st.state === "waiting" && !n.dataset.user) (n as HTMLDetailsElement).open = true;
  });
  if (!st || st.state === "loading") return null;
  const busy = memCalls.busy === item.memory.id;
  const msg = memCalls.msg && memCalls.msg.id === item.id ? memCalls.msg.fn() : "";
  const acts: [string, string, string][] = st.state === "waiting"
    ? [["approve", "mem.approve", "btn-primary"], ...(st.what === "add" ? [["edit", "mem.edit", "btn-outline"] as [string, string, string]] : []), ["reject", "mem.reject", "btn-outline"]]
    : [];
  return (
    <div className="mem-call" data-state={st.state}>
      {st.state === "waiting" ? (
        <>
          <p className="mem-call-head">{t(HEAD[st.what as string] ?? "mem.call.add", { id: item.memory.id })}</p>
          {st.what === "update" ? <del className="mem-call-text mem-call-old">{st.old}</del> : null}
          <p className="mem-call-text">{st.text}</p>
          <div className="sme-actions">
            {acts.map(([act, key, cls]) => (
              <button key={act} type="button" className={`btn btn-sm ${cls}`} data-mem-call-act={act} disabled={busy}
                onClick={() => { if (memCalls.busy) return; if (act === "edit") openMemory(pid, item.memory.id); else void memCallAct(n, item, st.note, act); }}>{t(key)}</button>
            ))}
          </div>
        </>
      ) : (
        <>
          <p className="mem-call-outcome">{t(`mem.call.${st.state}`)}</p>
          {st.text && st.state !== "kept" && st.state !== "replaced" ? <p className="mem-call-text">{st.text}</p> : null}
        </>
      )}
      {msg ? <p className="pv-meta error mem-call-msg" role="alert">{msg}</p> : null}
    </div>
  );
}
