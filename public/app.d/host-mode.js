"use strict";
// ---- Host-mode projects (Stage 4.7c, D220; src/host-mode.ts, src/features/projects.ts) -------------------------------
// Settings > Projects: each local project's sandbox line (in the sandbox / off: its tools run on this computer / set
// off but sandboxed now, and why) and its button (hook projectRow). "Turn off the sandbox" asks first (confirmDanger:
// the folder, what runs where and as whom, the --auth off warning, the way back) and sends the folder it showed
// (POST .../sandbox {sandbox: false, path}: the server refuses a confirmation of another folder); "Turn the sandbox
// on" does it at once. The switch is "host-projects" in Settings > Extensions (off: the server refuses,
// host_projects_off, and a project set off runs sandboxed; a project not set off then shows no button; a change of
// the switch shows the rows again). Every server string goes in as text.
// Stage 4.7g: where a session runs is visible outside the settings too — the topbar's project chip of a project that
// runs on this computer now carries the shield with a slash and says so in its label (hook projectChip; the row's
// `sandbox` of GET /api/projects), and while the switch is on the folder picker says a folder it would add starts
// without a sandbox (hook pickerFoot; the switch from GET /api/extensions when a stream opens and from its event).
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
/** The switch as the page knows it (Stage 4.7g): null until a stream opened (no note in the picker meanwhile). */
let hmOn = null, hmSwitchSeq = 0;
/** `event: extensions`: the "host-projects" switch changed: Settings > Projects shows the rows again (the buttons follow). */
function hmSwitch(ev) {
  let body;
  try { body = JSON.parse(ev.data); } catch { return; }
  const row = hmSwitchRow(body);
  if (!row) return;
  hmSwitchSeq++;
  const was = hmOn;
  hmTake(row);
  if (page === "settings" && settingsTab === "projects") void loadSettingsProjects();
  // (Stage 4.7g) the projects' rows again (their sandbox: the chip), once the switch really changed
  if (was !== hmOn) void loadProjects().then(() => renderSessions()).catch(() => {});
}
App.onSse("extensions", hmSwitch, { stream: "both", order: 147 }); // the "host-projects" switch (Stage 4.7c)
function hmSwitchRow(body) {
  return body && Array.isArray(body.extensions) ? body.extensions.find((x) => x && x.id === "host-projects") || null : null;
}
function hmTake(row) {
  if (!row || typeof row.on !== "boolean" || row.on === hmOn) return;
  hmOn = row.on;
  if (pk) syncPickerFoot(); // an open picker's note follows
}
/** A stream (re)opened: the switch as it is now (its event may have been missed). */
async function hmStreamOpen() {
  if (page === "settings" && settingsTab === "extensions") return; // (that tab loads the list itself: one GET, as design.js)
  const seq = ++hmSwitchSeq;
  let r;
  try { r = await api("/api/extensions"); } catch { return; }
  if (seq === hmSwitchSeq) hmTake(hmSwitchRow(r));
}
App.onSse("open", hmStreamOpen, { stream: "both", order: 177 }); // (Stage 4.7g)
/** The topbar's project chip: a project that runs on this computer now gets the shield with a slash, its label says so. */
function hmProjectChip(p, chip) {
  const on = !!(p && !p.host && hostModeLine(p.sandbox)?.tone === "host");
  let m = chip.querySelector(".hm-chip");
  if (on && !m) chip.append((m = icon("shield-off", "hm-chip")));
  else if (!on && m) m.remove();
  chip.classList.toggle("host", on);
  if (!on) return;
  // (the chip's label and title are set again at every sync, before this hook: added to once)
  const note = t("hm.line.host");
  chip.setAttribute("aria-label", `${chip.getAttribute("aria-label")} · ${note}`);
  chip.title = `${note} · ${chip.title}`;
}
App.on("projectChip", hmProjectChip, 17);
/** The folder picker: a local folder that is not a project yet starts without a sandbox while the switch is on. */
function hmPickerFoot(tg, pk, why) {
  if (hmOn !== true || !tg || tg.projectId || (pk && pk.host)) return;
  const n = el("span", "hm-pk-note", t("hm.pickerNote"));
  n.prepend(icon("shield-off"));
  why.append(n);
}
App.on("pickerFoot", hmPickerFoot, 17);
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
