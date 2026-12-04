// ---- the preview of a linked session (Stage 5.8s, D320): the pure parts of public/app.d/peek.js. A subagent's, team
// member's or workflow node's Open (and, from Stage 5.8u, the boards' opens) shows that session over the page instead of
// leaving it: peekRows folds the session's state into rows as PiP's panel does (lib.d/pip.js pipRows: bubbles, answers,
// one line per run of tool calls, notes, a working row), with the parent's brief and a team's messages as bubbles that
// say who sent them, and a subagents' report batch as its own row; plainClick tells a link's plain click (the preview)
// from one the browser keeps (a new tab or window: Ctrl, ⌘, Shift, Alt, another button).
import { pipRows } from "./pip-first";
const ID = /^\d{1,15}$/;
const str = (x: any) => (typeof x === "string" ? x : "");
/** A click the page takes (the left button, no modifier); any other is the browser's (its link's href). */
export function plainClick(e: any) {
  return !!e && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}
/**
 * The items pipRows leaves to its caller: the parent's brief in a subagent (item "subagent-message", Stage 4.7n) and a
 * team's message (item "team-message", Stage 3.3g) are bubbles with `from` ({ kind: "parent" | "lead" | "member",
 * name, id }: who sent it, its session when known); a subagents' report batch (item "subagent-report") is a row of its
 * own ({ kind: "reports", names, text }). Anything else: undefined (pipRows' note, when it has text).
 */
export function peekMore(it: any, key: any, at: any) {
  const id = (x: any) => (ID.test(String(x ?? "")) ? String(x) : "");
  const bubble = (from: any) => ({ kind: "user", key, text: str(it.text), queued: false, mode: "", via: false, scheduled: false, attachments: 0, images: [], from, ...at });
  if (it.type === "subagent-message") return bubble({ kind: "parent", name: "", id: id(it.fromId) });
  if (it.type === "team-message") return bubble({ kind: it.from === "lead" ? "lead" : "member", name: str(it.from).slice(0, 80), id: id(it.fromId) });
  if (it.type === "subagent-report") {
    const names = (Array.isArray(it.reports) ? it.reports : []).filter((r: any) => r && typeof r.name === "string").slice(0, 50).map((r: any) => r.name);
    return { kind: "reports", key, names, text: str(it.text), ...at };
  }
  return undefined;
}
/** A session's state as the preview's rows (the newest `max`; lib.d/pip.js pipRows with peekMore). */
export function peekRows(state: any, max?: any) {
  return pipRows(state, max, peekMore);
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { plainClick, peekMore, peekRows });
}
