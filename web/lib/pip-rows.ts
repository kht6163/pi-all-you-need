// (Stage 10.9c) PiP's rows: what the PiP panel draws a session's state as (the session preview did too until Stage 11.3j).
// Was pip-first.ts's: no first-screen module draws rows (the panel and the preview are lazy chunks), so it is apart.
import { itemKeys } from "./core-tools";
import { str } from "./pip-first";

/** The most rows the panel shows (the newest). */
export const PIP_ROWS = 80;
/** A report's statuses (src/pip.ts PIP_REPORT_STATUSES); anything else reads as answered. */
const PIP_REPORT_STATUSES = ["answered", "finished", "stopped", "failed", "gone"];
export const PIP_MAX_IMAGES = 4;
/** src/upload.ts STORED_NAME: a stored upload's name. */
const STORED = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const ID = /^\d{1,15}$/;
/**
 * PiP's state (a session's full state from its stream) as the panel's rows, oldest first, each with a stable `key`
 * (lib.js itemKeys, so a refill keeps the nodes): { kind: "user", text, queued, mode, via, scheduled, attachments (how
 * many), images ([{ name, display }]: its images, Stage 3.5f), at? }, { kind: "answer", text, live, at? }, { kind: "steps", count, name (the last call's tool), running,
 * failed } for each run of tool calls (keyed by its first call), { kind: "report", reports: [{ sessionId, title,
 * status }], text }, { kind: "note", text, code, params }, and { kind: "working", compacting } while it works (before
 * the queued messages, as in the main log). Thinking is left out. Only the last `max` rows. `at` (Stage 3.4q): the
 * item's time when it has one (a number; a queued message has none), for the panel's message times.
 * `more(item, key, at)` (Stage 5.8s, D320: the preview of a subagent's session, app.d/peek.js): an item of another type
 * than those above may become a row of its own (returned; undefined: as before, a note when it has text). PiP gives none.
 */
export function pipRows(state: any, max = PIP_ROWS, more?: any) {
  const items = state && Array.isArray(state.items) ? state.items.filter((it: any) => it && typeof it === "object") : [];
  const keys = itemKeys(items), rows: any = [];
  let steps: any = null, row;
  items.forEach((it: any, i: any) => {
    const key = keys[i], at = typeof it.at === "number" && Number.isFinite(it.at) && !it.queued ? { at: it.at } : {};
    if (it.type === "thinking") return; // (a run of steps goes on through it)
    if (it.type === "tool" && !it.queued) {
      if (!steps) rows.push((steps = { kind: "steps", key: `s:${key}`, count: 0, name: "", running: false, failed: 0 }));
      steps.count++;
      steps.name = str(it.name);
      if (it.status === "pending" || it.status === "running") steps.running = true;
      if (it.status === "error") steps.failed++;
      return;
    }
    steps = null;
    if (it.type === "user") {
      const list = Array.isArray(it.attachments) ? it.attachments : [];
      // (Stage 3.5f) its images, for thumbnails: stored names only, at most PIP_MAX_IMAGES
      const images = list.filter((a: any) => a && a.image === true && typeof a.name === "string" && STORED.test(a.name)).slice(0, PIP_MAX_IMAGES)
        .map((a: any) => ({ name: a.name, display: str(a.display) || a.name }));
      rows.push({ kind: "user", key, text: str(it.text), queued: !!it.queued, mode: it.queued ? str(it.mode) : "", via: it.via === "pip", scheduled: !!it.scheduled, attachments: list.length, images, ...at });
    } else if (it.type === "assistant") {
      if (str(it.text)) rows.push({ kind: "answer", key, text: it.text, live: !!it.live, ...at });
    } else if (it.type === "pip-report") {
      const reports = (Array.isArray(it.reports) ? it.reports : []).filter((r: any) => r && ID.test(String(r.sessionId)))
        .map((r: any) => ({ sessionId: String(r.sessionId), title: str(r.title), status: PIP_REPORT_STATUSES.includes(r.status) ? r.status : "answered" }));
      rows.push({ kind: "report", key, reports, text: str(it.text) });
    } else if (more && (row = more(it, key, at))) {
      rows.push(row);
    } else if (str(it.text)) {
      rows.push({ kind: "note", key, text: it.text, code: it.type === "note" ? str(it.code) : "", params: it.params && typeof it.params === "object" ? it.params : {} });
    }
  });
  if (state && (state.busy || state.compacting)) {
    const q = rows.findIndex((r: any) => r.kind === "user" && r.queued);
    rows.splice(q < 0 ? rows.length : q, 0, { kind: "working", key: "working", compacting: !!state.compacting });
  }
  return rows.slice(-Math.max(1, max));
}

/** index.ts's install: nothing (pip.ts's install puts these names on the object). */
export function install(_root: any): void {}
