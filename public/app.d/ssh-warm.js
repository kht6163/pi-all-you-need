// ---- ssh-warm (Stage 6.8m, D366): the connection to an SSH host opens before a person needs it. When the project menu
// opens with SSH projects in it (one of them is likely next: a new session there checks its repository on the host
// first), and when a session of an SSH project opens (its tools, Files, Changes and branch go to the host), the page
// asks POST /api/ssh/warm for those hosts: the server starts an idle host's master in the background, quietly (no login
// question; a failure waits for the first request, which shows it as before) and answers at once. At most once a
// minute per host from a tab; nothing is shown either way.

/** How long a tab leaves a host it asked about alone (the server's own checks decide the rest). */
const SSH_WARM_EVERY_MS = 60_000;
/** host id -> when this tab last asked */
const sshWarmedAt = new Map();
/** A project's SSH host id (rows of remote projects carry host {id, name}), else undefined. */
const sshHostOf = (p) => (p && p.host && typeof p.host.id === "string" ? p.host.id : undefined);
/** Asks the server to open the connections to `ids` ahead (at most 16; each at most once a minute from this tab). */
function sshWarm(ids) {
  const now = Date.now();
  const want = [...new Set(ids)].filter((id) => typeof id === "string" && !(now - (sshWarmedAt.get(id) || 0) < SSH_WARM_EVERY_MS)).slice(0, 16);
  if (!want.length) return;
  for (const id of want) sshWarmedAt.set(id, now);
  api("/api/ssh/warm", { method: "POST", body: JSON.stringify({ hosts: want }) }).catch(() => {});
}
// the project menu opened (app.js openProjectMenu runs first: the button's own handler): its usable SSH projects' hosts
$("new-pick").addEventListener("click", () => { if (!$("project-menu").hidden) sshWarm(projects.filter((p) => p.available !== false).map(sshHostOf).filter(Boolean)); });
/** A session of an SSH project opened: its host. */
function sshWarmSession(id) { if (id === current) { const h = sshHostOf(projectById(currentProjectId())); if (h) sshWarm([h]); } }
App.on("sessionOpen", sshWarmSession, 13);
