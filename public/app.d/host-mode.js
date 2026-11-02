"use strict";
// ---- Host-mode projects (Stage 4.7c, D220; src/host-mode.ts, src/features/projects.ts) -------------------------------
// Settings > Projects: each local project's sandbox line (in the sandbox / off: its tools run on this computer / set
// off but sandboxed now, and why) and its button (hook projectRow). "Turn off the sandbox" asks first (confirmDanger:
// the folder, what runs where and as whom, the --auth off warning, the way back) and sends the folder it showed
// (POST .../sandbox {sandbox: false, path}: the server refuses a confirmation of another folder); "Turn the sandbox
// on" does it at once. The switch is "host-projects" in Settings > Extensions (off: the server refuses,
// host_projects_off, and a project set off runs sandboxed; a project not set off then shows no button; a change of
// the switch shows the rows again). Every server string goes in as text.
const { hostModeLine, hostModeAction, hostModeConfirmRows } = window.PiaynLib;
function hmProjectRow(p, txt, acts) {
  const line = p && !p.host ? hostModeLine(p.sandbox) : null;
  if (!line) return;
  const n = el("span", `sp-sandbox ${line.tone}`, t(line.key, line.params));
  if (line.tone !== "ok") n.prepend(icon(line.tone === "host" ? "shield-off" : "triangle-alert"));
  txt.append(n);
  const a = hostModeAction(p.sandbox);
  if (!a) return;
  const b = spButton(`icon-btn sp-sbx${a.act === "on" ? " on" : ""}`, a.icon, t(a.label), "sandbox");
  b.onclick = () => { if (a.act === "off") void hmTurnOff(p); else void hmSet(p, { sandbox: true }, "hm.savedOn"); };
  acts.insertBefore(b, acts.querySelector('[data-act="rename"]'));
}
App.on("projectRow", hmProjectRow, 17);
/** `event: extensions`: the "host-projects" switch changed: Settings > Projects shows the rows again (the buttons follow). */
function hmSwitch(ev) {
  let body;
  try { body = JSON.parse(ev.data); } catch { return; }
  const row = body && Array.isArray(body.extensions) ? body.extensions.find((x) => x && x.id === "host-projects") : null;
  if (row && page === "settings" && settingsTab === "projects") void loadSettingsProjects();
}
App.onSse("extensions", hmSwitch, { stream: "both", order: 147 }); // the "host-projects" switch (Stage 4.7c)
async function hmTurnOff(p) {
  const yes = await confirmDanger({
    title: () => t("hm.confirmTitle", { name: projectLabel(p) }),
    body: () => hostModeConfirmRows(p, t),
    ok: () => t("hm.confirmOk"),
    cancel: () => t("hm.cancel"),
  });
  if (yes) await hmSet(p, { sandbox: false, path: p.path }, "hm.savedOff");
}
async function hmSet(p, body, done) {
  try {
    const row = await api(`/api/projects/${encodeURIComponent(p.id)}/sandbox`, { method: "POST", body: JSON.stringify(body) });
    patchProject(row);
    setSpMsg(() => t(done, { name: projectLabel(row) }), row.sandbox && row.sandbox.set && !row.sandbox.active ? "warn" : "ok");
  } catch (err) {
    if (err.message === "unauthorized" && !err.code) return;
    setSpMsg(() => pkErr(err), "error");
  }
  if (page === "settings" && settingsTab === "projects") renderSettingsProjects({ id: p.id, act: "sandbox" });
}
