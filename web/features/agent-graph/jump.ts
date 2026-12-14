// (Stage 12.3b, D625; design jobs §1) A job head's "Show in chat": the message that opened the job (its `from`, an entry
// id) in the log — on a phone the conversation first (the map screen closes), earlier history loaded page by page until
// it is there (as the context panel's jump does, web/features/ctx/panel.ts cxpJump), scrolled to the middle, a focus
// ring for a while (data-job-hit, agent-graph.css) and the focus on it. Not found: a notice.
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { page } from "../../core/page-ref.ts";
import { oldestEntryId } from "../../lib/core-sessions.ts";
import { closeAgentMap } from "./store.ts";

export const JOB_JUMP_PAGES = 25;
let seq = 0;

/** The log's row of entry `eid` (a message first, then any of its items), or undefined while it is not in the log. */
function rowOf(eid: number): HTMLElement | undefined {
  page.groupReveal(eid);
  const rows = [...(document.getElementById("log")?.querySelectorAll<HTMLElement>(`[data-eid="${eid}"]`) ?? [])];
  return rows.find((n) => n.dataset.itype === "user") || rows[0];
}

/** Shows entry `from` of the open session `sid` in the log (see the header). */
export async function jumpToEntry(sid: string, from: string): Promise<void> {
  const eid = Number(from), mine = ++seq;
  if (!Number.isSafeInteger(eid) || eid < 0) return;
  // a phone: the map screen is in the log's place
  if (typeof matchMedia === "function" && matchMedia("(max-width: 899px)").matches) {
    closeAgentMap(false);
    await new Promise((r) => setTimeout(r, 0));
  }
  const session = () => stores().session.getState();
  const oldest = () => { const s = session(); return oldestEntryId([...s.earlier.items, ...(s.state ? s.state.items : [])]); };
  let node = rowOf(eid);
  for (let k = 0; !node && k < JOB_JUMP_PAGES; k++) {
    const s = session(), was = oldest();
    const more = s.earlier.items.length ? s.earlier.hasMore : !!(s.state && s.state.earlier);
    if (was === undefined || was <= eid || !more) break;
    if (s.earlier.loading) await new Promise((r) => setTimeout(r, 120));
    else await page.loadEarlier();
    if (String(session().sid) !== sid || mine !== seq) return; // (another session or a newer jump meanwhile)
    if (!session().earlier.loading && oldest() === was) break; // (the load failed)
    node = rowOf(eid);
  }
  if (String(session().sid) !== sid || mine !== seq) return;
  if (!node) { page.notice(() => t("ag.jobNotShown"), "info"); return; }
  const el = node;
  page.groupUnfold(el);
  const smooth = !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const land = () => el.scrollIntoView?.({ block: "center", behavior: smooth ? "smooth" : "auto" });
  if (page.has("landLog")) page.landLog(land); else land();
  for (const n of document.getElementById("log")?.querySelectorAll<HTMLElement>("[data-job-hit]") ?? []) delete n.dataset.jobHit;
  el.dataset.jobHit = "1";
  setTimeout(() => { delete el.dataset.jobHit; }, 2400);
  if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}
