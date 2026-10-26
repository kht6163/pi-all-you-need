"use strict";
// ---- Settings > LSP (Stage 3.9p, D176; the wiki's LSP design page) --------------------------------------------------
// The projects' language servers (GET /api/lsp, src/features/lsp.ts): one card per (project, server) with its state,
// memory (a local server's process tree; an SSH host's when it can be read), uptime, restarts, folders (the project root
// and the worktrees its sessions work in), open files, the last error and the end of its stderr (folded). Restart
// starts it again now; Stop stops it (it starts again on its next use). Reloaded every 3 s while the tab shows. A
// server appears once a session of its project used it. The "lsp" switch (Settings > Extensions) off: a banner says so.
let lspTimer = 0, lspSeq = 0, lspBusy = "";
const lspShown = () => page === "settings" && settingsTab === "lsp";

async function loadLsp() {
  clearTimeout(lspTimer);
  if (!lspShown()) return;
  const seq = ++lspSeq;
  let r = null, failed = null;
  try { r = await api("/api/lsp"); } catch (e) { failed = e; }
  if (seq !== lspSeq || !lspShown()) return;
  renderLsp(r, failed);
  lspTimer = setTimeout(loadLsp, 3000);
}
App.settingsPane("lsp", { load: loadLsp });

const lspAge = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return t("lsp.ageS", { n: s });
  if (s < 3600) return t("lsp.ageM", { n: Math.round(s / 60) });
  return t("lsp.ageH", { n: Math.round(s / 360) / 10 });
};

function renderLsp(r, failed) {
  const list = $("slsp-list");
  $("slsp-off").hidden = !r || r.enabled !== false;
  list.replaceChildren();
  if (failed) { list.append(el("p", "pv-banner", t("lsp.loadFailed"))); return; }
  const servers = Array.isArray(r?.servers) ? r.servers : [];
  if (!servers.length) { list.append(el("p", "slsp-empty", t("lsp.empty"))); return; }
  for (const s of servers) list.append(lspCard(s));
}

function lspCard(s) {
  const card = el("div", "slsp-card");
  card.dataset.key = s.key;
  card.dataset.state = s.state;
  const head = el("div", "slsp-head");
  const p = projects.find((x) => x.id === s.projectId);
  head.append(el("span", "slsp-server", s.version || s.server), el("span", "slsp-state", t(`lsp.state.${s.state}`) || s.state), el("span", "slsp-project", p ? projectLabel(p) : s.projectName || s.projectId));
  card.append(head);
  const facts = el("div", "slsp-facts");
  const fact = (k, v) => { if (v === undefined || v === null || v === "") return; const f = el("span", "slsp-fact"); f.append(el("span", "slsp-k", t(k)), el("span", "slsp-v", String(v))); facts.append(f); };
  fact("lsp.memory", typeof s.memoryMB === "number" ? `${s.memoryMB} MB` : s.state === "running" ? "—" : "");
  fact("lsp.uptime", s.startedAt ? lspAge(Date.now() - s.startedAt) : "");
  fact("lsp.restarts", s.restarts ? s.restarts : "");
  fact("lsp.openDocs", s.state === "running" ? s.openDocs : "");
  fact("lsp.pid", s.pid ?? "");
  fact("lsp.typescript", s.typescript ? t(`lsp.ts.${s.typescript}`) : "");
  card.append(facts);
  const folders = el("ul", "slsp-folders");
  for (const f of s.folders ?? []) folders.append(el("li", "slsp-folder", p ? displayPath(f, p.path === f ? "" : p.path).replace(/^~\//, "./") : f));
  card.append(folders);
  if (s.lastError) card.append(el("p", "slsp-error", s.lastError));
  if (s.stderr) {
    const d = el("details", "slsp-stderr");
    d.append(el("summary", "", t("lsp.stderr")), el("pre", "slsp-pre", s.stderr));
    card.append(d);
  }
  const acts = el("div", "slsp-acts");
  const btn = (action, label) => {
    const b = el("button", "btn", t(label));
    b.type = "button";
    b.disabled = lspBusy === s.key || (action === "stop" && s.state !== "running" && s.state !== "starting");
    b.addEventListener("click", () => lspAct(s.key, action));
    return b;
  };
  acts.append(btn("restart", "lsp.restart"), btn("stop", "lsp.stop"));
  card.append(acts);
  return card;
}

async function lspAct(key, action) {
  if (lspBusy) return;
  lspBusy = key;
  try { await api("/api/lsp", { method: "POST", body: JSON.stringify({ action, key }) }); }
  catch (e) { notice(e.code ? requestErrorText(e.code, e.message, e.params) : t("lsp.actFailed"), "error"); }
  finally { lspBusy = ""; void loadLsp(); }
}
