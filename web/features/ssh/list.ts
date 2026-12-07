// The SSH host list's GET and the `ssh` event's merge (Stage 9.1g, D442: out of ./model.ts, a lazy chunk; 8.8w3's way, as
// web/features/mcp/store.ts). Only this module sets S.data and S.loading, so an event that comes before it loaded has
// nothing to merge into or to keep: model.ts's door is a no-op until this plugs its handler in (synchronously, in the
// streams' order, from then on).
import { api } from "../../core/api.ts";
import { loggedOut } from "../../core/globals.ts";
import { stores } from "../../core/store.ts";
import { sshMerge, sshView } from "../../lib/ssh.ts";
import { afterChange, bump, keyCheck, live, S, shown, type View } from "./model.ts";

// (Stage 4.8g, D243) The `ssh` events heard while a GET was on its way are merged into its answer.
const heard: unknown[] = [];
// (Stage 5.1p) A load that a newer one overtook ends when the newest has its answer.
let latest: Promise<void> = Promise.resolve();
let seq = 0;
export function fetchList(): Promise<void> { const p = load(); latest = p; return p; }
async function load(): Promise<void> {
  const my = ++seq;
  S.loading = true;
  heard.length = 0;
  let again = false, loaded = false;
  try {
    const r = await api("/api/ssh");
    if (my !== seq) return latest;
    let v = sshView(r) as View;
    for (const ev of heard.splice(0)) { const m = sshMerge(v, ev); if (m.reload) again = true; else v = m.view; }
    S.data = v;
    S.switchOn = v.enabled;
    S.loadFailed = false;
    S.failedAt = 0;
    loaded = true;
  } catch (err) {
    if (my !== seq) return latest;
    if (loggedOut(err)) return;
    S.loadFailed = true;
    S.failedAt = Date.now();
  } finally { if (my === seq) S.loading = false; }
  afterChange([]);
  // (Stage 10.5j) a host this tab waits on may already be latched in the answer: its key check opens now (MP2's e2e race)
  if (loaded) keyCheck(S.autoKey);
  if (again) void fetchList();
}

/** `event: ssh`: the states merged in place; a host added, edited or removed loads the list again when something shows it. */
export function onEvent(ev: { data: unknown }, chipShown: () => boolean): void {
  if (S.loading) heard.push(ev.data);
  if (!S.data) return;
  const m = sshMerge(S.data, ev.data);
  if (m.reload) {
    if (shown() || chipShown() || !!stores().ui.getState().picker) void fetchList();
    else { S.data = null; bump(); }
    return;
  }
  if (m.view === S.data) return;
  S.data = m.view;
  afterChange(m.changed);
}
live.fetchList = fetchList;
live.onEvent = onEvent;
