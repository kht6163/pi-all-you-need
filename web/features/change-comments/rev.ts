// (Stage 9.9g) The comments' revision the state last said per session (state.changeComments.rev; 0: none), for the lazy
// part to read the list again when it moved (another device). First screen: a map and a listener set only.
const revs = new Map<string, number>();
const subs = new Set<(sid: string, rev: number) => void>();

/** (the state hook) Session `sid`'s state says `rev`. */
export function noteRev(sid: string, rev: number): void {
  if (!sid || revs.get(sid) === rev) return;
  revs.set(sid, rev);
  for (const f of [...subs]) f(sid, rev);
}
/** (the sessionForget hook) Session `sid` deleted. */
export const forgetRev = (sid: string): void => { revs.delete(sid); };
/** The last revision the state said for `sid`. */
export const stateRev = (sid: string): number | undefined => revs.get(sid);
/** Calls `fn` when a session's state says a new revision; returns its removal. */
export function onRev(fn: (sid: string, rev: number) => void): () => void {
  subs.add(fn);
  return () => { subs.delete(fn); };
}
