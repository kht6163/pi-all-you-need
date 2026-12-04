// ssh-warm (Stage 6.8m, D366; React side since Stage 8.5i, was app.d/ssh-warm.js): the connection to an SSH host opens
// before a person needs it. When the project chooser opens with SSH projects in it (one of them is likely next: a new
// session there checks its repository on the host first), and when a session of an SSH project opens (its tools, Files,
// Changes and branch go to the host: hook sessionOpen 13), the page asks POST /api/ssh/warm for those hosts: the server
// starts an idle host's master in the background, quietly (no login question; a failure waits for the first request,
// which shows it as before) and answers at once. At most once a minute per host from a tab; nothing is shown either way.
import { hook, provide } from "../../core/bridge.ts";
import { legacy } from "../../core/globals.ts";
import { chooserStore } from "../../core/menus.ts";

/** How long a tab leaves a host it asked about alone (the server's own checks decide the rest). */
export const SSH_WARM_EVERY_MS = 60_000;
/** host id -> when this tab last asked */
export const sshWarmedAt = new Map<string, number>();
type Project = { id: string; available?: boolean; host?: { id?: unknown } };
type Lent = { api?: (p: string, init?: RequestInit) => Promise<unknown>; currentSession?: () => string; currentProjectId?: () => string; projectById?: (id: string) => Project | undefined };
const L = () => legacy() as Lent;

/** A project's SSH host id (rows of remote projects carry host {id, name}), else undefined. */
export const sshHostOf = (p: Project | undefined): string | undefined => (p && p.host && typeof p.host.id === "string" ? p.host.id : undefined);

/** Asks the server to open the connections to `ids` ahead (at most 16; each at most once a minute from this tab). */
export function sshWarm(ids: (string | undefined)[], now = Date.now()): void {
  const want = [...new Set(ids)].filter((id): id is string => typeof id === "string" && !(now - (sshWarmedAt.get(id) || 0) < SSH_WARM_EVERY_MS)).slice(0, 16);
  if (!want.length) return;
  for (const id of want) sshWarmedAt.set(id, now);
  L().api?.("/api/ssh/warm", { method: "POST", body: JSON.stringify({ hosts: want }) }).catch(() => {});
}

/** A session of an SSH project opened: its host. */
export function sshWarmSession(id: string): void {
  if (id !== L().currentSession?.()) return;
  const pid = L().currentProjectId?.();
  const h = sshHostOf(pid ? L().projectById?.(pid) : undefined);
  if (h) sshWarm([h]);
}

// the project chooser opened: its usable SSH projects' hosts
let seen = 0;
chooserStore.subscribe((s) => {
  const c = s.chooser;
  if (!c || c.n === seen) return;
  seen = c.n;
  sshWarm((c.projects as Project[]).filter((p) => p.available !== false).map(sshHostOf).filter(Boolean));
});
// (window.__piayn.sshWarmSession / sshWarmedAt: the e2e)
provide("sshWarm", { session: sshWarmSession, warmedAt: sshWarmedAt });
if (legacy().on) hook("sessionOpen", 13, sshWarmSession);
