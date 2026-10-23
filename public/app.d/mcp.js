"use strict";
// ---- Settings > MCP (Stage 3.7h, D142; docs/mcp-design.md §6, docs/mcp.md, src/features/mcp.ts) -----------------------
// The MCP servers the sessions' agents may use, in two views chosen with #smc-scope (a listbox, not a native select —
// mcpSelect below): global (every server) or one project's (that project's servers as cards, the global ones as rows
// with "on in this project" / off, a global one shadowed by a project server of the same name greyed out). Each card:
// name, scope, transport (stdio · host / HTTP · class), warnings, its status (lib.d mcpStatus, live from `event: mcp`),
// what runs (the command line or the origin), the approval, install and secrets lines, and its buttons; "⋯" opens the
// rest (install and updates, approval revoke, the unattended / masking / instructions switches, the tools with their
// change badges and diffs, the log, restart, delete). Edit turns the card into a form (mcpDraft; a render keeps what is
// typed and the focus); the add card (#smc-add, mcpAddDraft) takes a pasted config or README line, parses it on the
// server (POST /api/mcp/import apply:false: names and flags, never a value), moves pasted secret values out of the text
// into its fields first (mcpPastedSecrets), and creates the picked servers (apply:true), or takes one command line / URL.
// Approval: GET /api/mcp/<id>/approve, the #confirm dialog with the spec field by field (mcpApprovalBody), then POST the
// hash it showed (409 mcp_approval_stale: the dialog opens again on the new spec); both auth modes alike, also on a
// phone. An outside change to the config files: #smc-changed, [Accept] -> the dialog (mcpAckBody) -> POST /api/mcp/ack.
// Every string a server sends (names, descriptions, stderr, errors, server info) is set as text, never as markup; a
// secret's field is a password input that is emptied after a save, and no secret or command goes to the URL or storage
// (localStorage keeps only the chosen view). Colours come from data-* attributes and css.d/mcp.css (CSP: no .style).
// Registrations (design §8.5): settingsPane mcp, relocalize 287, headMenu 27, SSE mcp 77 / extensions 87 / open 97 (both
// streams), the overlay mcp-listbox (the spares: login 77, hashchange 37, open:overlay 27, settings 47, open:settings 57),
// toolCard 57 (Stage 3.7i: a session's MCP tool card — the server icon, the server's own tool name, its badge).
const { mcpView, mcpStatus, mcpInstallLine, mcpApprovalLine, mcpSecretsLine, mcpEffectiveText, mcpMerge, mcpApprovalBody, mcpAckBody, mcpDraftOf, mcpDraftBody, mcpNeedsReapproval, mcpPastedSecrets, mcpClip, mcpStderrLines, mcpErrorText, mcpVisible, mcpToolBadge, mcpApprovalPending, mcpToolPattern, mcpToolList, mcpToolPlain, MCP_LIMIT_RANGES, mcpLimitError, mcpVersionExact } = window.PiaynLib;
let mcpData = null, mcpScope = "", mcpBusy = false, mcpSeq = 0, mcpMsg = null, mcpDraft = null, mcpAddDraft = null, mcpLoadFailed = false, mcpFailCode = "", mcpFailParams = null;
/** Cards whose "⋯" part is open, the <details> open (`<id>:tools`, `<id>:log`), tools whose diff shows (`<id>:<tool>`). */
const mcpOpen = new Set(), mcpDetails = new Set(), mcpDiffs = new Set();
/** Logs fetched for open log <details>: id -> {stderr, install} | "loading" | "failed". */
const mcpLogs = new Map();
/** (Stage 3.7r) The newest log request per server: an older answer that lands later is dropped. */
const mcpLogSeq = new Map();
/** The open listbox: {button, pop, wrap, key} or null. */
let mcpLb = null;
/** The control that had the focus when a render found it disabled (a change in flight): the next render puts it back. */
let mcpFocusWait = null;
try { mcpScope = localStorage.getItem("piayn.mcp.scope") || ""; } catch {}

/** The project the tab shows (a known project's id), or "" for the global view. */
function mcpScopeNow() { return mcpScope && projects.some((p) => p.id === mcpScope) ? mcpScope : ""; }
const mcpShown = () => page === "settings" && settingsTab === "mcp";
function setMcpMsg(fn, kind) {
  mcpMsg = fn ? { fn, kind } : null;
  const m = $("smc-msg");
  m.hidden = !fn;
  mcpSetText(m, fn ? fn() : "");
  m.className = `pv-meta ${kind || ""}`.trim();
}
/** A live region's text (role=status / alert): set only when it changes, so a render does not announce it again. */
function mcpSetText(n, text) { if (n.textContent !== text) n.textContent = text; }
const mcpFailed = (err) => () => (err.code ? requestErrorText(err.code, err.message, err.params) : t("mcp.failed"));

// ---- small controls: a listbox (custom select), a radio segment, a checkbox, an input with an icon or a button
/**
 * A custom single-choice listbox styled like the model chip / .menu (user rule 2026-10-22: no native select): the
 * trigger (icon, value, muted hint, chevron; aria-haspopup=listbox) opens a .menu of role=option rows, the chosen one
 * accent-soft with a check; arrows, Home / End, Enter / Space pick, Esc and Tab close, the focus goes back to the trigger.
 * `options`: [{value, label, hint?, icon?} | {caption} | {sep: true}].
 */
function mcpSelect({ key, label, name, options, value, onPick, disabled, wide }) {
  const wrap = el("div", `smc-pick${wide ? " smc-pick-wide" : ""}`);
  const b = el("button", "smc-select");
  b.type = "button";
  b.dataset.smcKey = key;
  b.setAttribute("aria-haspopup", "listbox");
  b.setAttribute("aria-expanded", "false");
  const opts = options.filter((o) => o.value !== undefined);
  const cur = opts.find((o) => o.value === value) || opts[0] || { label: "" };
  if (label) b.appendChild(el("span", "smc-select-label", label));
  b.appendChild(icon(cur.icon || "globe", "smc-select-icon"));
  b.appendChild(el("span", "smc-select-value", cur.label));
  b.appendChild(icon("chevron-down", "smc-select-chev"));
  b.setAttribute("aria-label", label || name ? `${label || name}: ${cur.label}` : cur.label);
  b.disabled = !!disabled;
  const open = () => mcpListboxOpen({ key, wrap, button: b, options, value: cur.value, onPick });
  b.onclick = open;
  b.onkeydown = (e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (!mcpLb) open(); } };
  wrap.appendChild(b);
  return wrap;
}
function mcpListboxOpen({ key, wrap, button, options, value, onPick }) {
  if (mcpLb && mcpLb.key === key) { mcpListboxClose(true); return; }
  mcpListboxClose(false);
  App.closeOverlays("open:overlay");
  const pop = el("div", "menu smc-listbox");
  pop.id = `smc-lb-${key}`;
  pop.setAttribute("role", "listbox");
  if (button.getAttribute("aria-label")) pop.setAttribute("aria-label", button.getAttribute("aria-label"));
  // (a listbox holds options and groups only: the separator is hidden from assistive tech, a caption names a group)
  let parent = pop, groups = 0;
  for (const o of options) {
    if (o.sep) { const sep = el("div", "menu-sep"); sep.setAttribute("aria-hidden", "true"); pop.appendChild(sep); continue; }
    if (o.caption) {
      const g = el("div", "smc-lb-group");
      g.setAttribute("role", "group");
      const cap = el("span", "smc-lb-caption", o.caption);
      cap.id = `${pop.id}-g${groups++}`;
      cap.setAttribute("role", "presentation");
      g.setAttribute("aria-labelledby", cap.id);
      g.appendChild(cap);
      pop.appendChild(g);
      parent = g;
      continue;
    }
    const r = el("button", "smc-option");
    r.type = "button";
    r.tabIndex = -1;
    r.setAttribute("role", "option");
    r.setAttribute("aria-selected", String(o.value === value));
    r.dataset.value = o.value;
    r.append(icon(o.icon || "globe"), el("span", "smc-option-label", o.label));
    if (o.hint) r.appendChild(el("span", "smc-option-hint", o.hint));
    r.title = o.hint ? `${o.label} · ${o.hint}` : o.label; // (Stage 3.7r: the whole name and path, when a row cuts them)
    r.appendChild(icon("check", "smc-option-check"));
    parent.appendChild(r);
  }
  const pick = (r) => { const v = r.dataset.value; mcpListboxClose(true); if (v !== value) onPick(v); };
  pop.addEventListener("click", (e) => { const r = e.target.closest && e.target.closest('[role="option"]'); if (r) pick(r); });
  pop.addEventListener("keydown", (e) => {
    const rows = [...pop.querySelectorAll('[role="option"]')];
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); mcpListboxClose(true); return; }
    if (e.key === "Tab") { mcpListboxClose(false); return; }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (rows.includes(document.activeElement)) pick(document.activeElement); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const j = stepIndex(rows.length, rows.indexOf(document.activeElement), e.key);
    if (rows[j]) rows[j].focus();
  });
  wrap.appendChild(pop);
  mcpLb = { key, wrap, button, pop };
  button.setAttribute("aria-expanded", "true");
  button.setAttribute("aria-controls", pop.id);
  backStack.open("mcp-listbox", () => mcpListboxClose(false));
  addEventListener("pointerdown", mcpListboxOutside, true);
  const on = pop.querySelector('[aria-selected="true"]') || pop.querySelector('[role="option"]');
  if (on) on.focus();
}
function mcpListboxClose(refocus) {
  if (!mcpLb) return;
  const { button, pop } = mcpLb;
  mcpLb = null;
  pop.remove();
  button.setAttribute("aria-expanded", "false");
  backStack.close("mcp-listbox");
  removeEventListener("pointerdown", mcpListboxOutside, true);
  if (refocus && button.isConnected) button.focus();
}
App.overlay("mcp-listbox", { close: () => mcpListboxClose(false), closeOn: { login: 77, hashchange: 37, "open:overlay": 27, settings: 47, "open:settings": 57 } });
function mcpListboxOutside(e) { if (mcpLb && !mcpLb.wrap.contains(e.target)) mcpListboxClose(false); }
/** A radio segment (as Settings > Extensions): [[value, label]], the chosen one checked; a pick calls onPick(value). */
function mcpSeg(key, labelText, choices, value, onPick, disabled) {
  const seg = el("div", "seg st-seg smc-seg");
  seg.setAttribute("role", "radiogroup");
  seg.setAttribute("aria-label", labelText);
  for (const [v, text] of choices) {
    const b = el("button", "seg-btn", text);
    b.type = "button";
    b.setAttribute("role", "radio");
    b.dataset.smcKey = `${key}:${v}`;
    b.dataset.value = String(v);
    setRadio(b, v === value);
    b.disabled = !!disabled || mcpBusy;
    seg.appendChild(b);
  }
  radioGroup(seg, (b) => { const v = choices.find(([x]) => String(x) === b.dataset.value); if (v && v[0] !== value) onPick(v[0]); });
  return seg;
}
/** A checkbox: an 18px box drawn by CSS over a visually hidden real input (keyboard and screen readers use the input). */
function mcpCheck(key, labelText, hintText, checked, onChange, disabled) {
  const lab = el("label", "smc-check");
  const inp = el("input", "smc-check-input");
  inp.type = "checkbox";
  inp.checked = !!checked;
  inp.disabled = !!disabled || mcpBusy;
  inp.dataset.smcKey = key;
  const box = el("span", "smc-check-box");
  box.setAttribute("aria-hidden", "true");
  box.appendChild(icon("check", "smc-check-mark"));
  const text = el("span", "smc-check-text");
  text.appendChild(el("span", "smc-check-label", labelText));
  if (hintText) text.appendChild(el("span", "field-hint", hintText));
  lab.append(inp, box, text);
  inp.onchange = () => onChange(inp.checked);
  return lab;
}
/** A text input in the app's .input look; `secret`: a password field with a show / hide button; `lead`: an icon inside. */
function mcpInput({ key, value, oninput, placeholder, secret, mono, lead, label, warn, disabled, type, min, max, invalid }) {
  const box = el("div", `smc-input${mono ? " smc-mono" : ""}${warn ? " smc-input-warn" : ""}`);
  if (lead) box.appendChild(icon(lead, "smc-input-icon"));
  const inp = el("input", "smc-input-field");
  inp.type = secret ? "password" : type || "text";
  inp.value = value || "";
  inp.dataset.smcKey = key;
  // a secret field is "new-password": a browser ignores "off" on password fields and could fill piayn's own login token
  // (#token, current-password) into it (as #pv-key)
  inp.autocomplete = secret ? "new-password" : "off";
  inp.spellcheck = false;
  inp.setAttribute("autocapitalize", "off");
  if (placeholder) inp.placeholder = placeholder;
  if (label) inp.setAttribute("aria-label", label);
  // (Stage 3.7r) a number's range (the limits), and a field the last save refused
  if (min !== undefined) inp.min = String(min);
  if (max !== undefined) { inp.max = String(max); inp.step = "1"; }
  if (invalid) inp.setAttribute("aria-invalid", "true");
  inp.disabled = !!disabled || mcpBusy;
  inp.oninput = () => oninput(inp.value);
  box.appendChild(inp);
  if (secret) {
    const eye = el("button", "icon-btn smc-eye");
    eye.type = "button";
    const sync = () => { const shown = inp.type === "text"; eye.replaceChildren(icon(shown ? "eye-off" : "eye")); eye.setAttribute("aria-label", t(shown ? "mcp.hideValue" : "mcp.showValue")); eye.title = eye.getAttribute("aria-label"); eye.setAttribute("aria-pressed", String(shown)); };
    eye.onclick = () => { inp.type = inp.type === "password" ? "text" : "password"; sync(); };
    sync();
    box.appendChild(eye);
  }
  return box;
}
/** A field across both columns of a form grid (a command line, an address). */
const mcpWide = (f) => { f.className += " smc-field-wide"; return f; };
/** A labelled field: <label> (or a span for a group) + the control + an optional hint. */
function mcpField(labelText, control, hint, hintKind, monoLabel) {
  const f = el("div", "field smc-field");
  const l = el("span", `field-label${monoLabel ? " smc-label-mono" : ""}`, labelText);
  f.append(l, control);
  const target = control.querySelector ? control.querySelector("input:not([type=checkbox]), textarea") : null;
  if (target && !target.getAttribute("aria-label")) target.setAttribute("aria-label", labelText);
  if (hint) { const h = el("p", `field-hint${hintKind ? ` smc-hint-${hintKind}` : ""}`, hint); f.appendChild(h); }
  return f;
}
function mcpBtn(key, text, cls, run, opts = {}) {
  const b = el("button", `btn btn-sm ${cls}`);
  b.type = "button";
  b.dataset.smcKey = key;
  if (opts.icon) b.appendChild(icon(opts.icon));
  b.appendChild(el("span", "", text));
  b.disabled = mcpBusy || !!opts.disabled;
  b.onclick = () => { if (!mcpBusy) void run(b); };
  return b;
}
const mcpPill = (text, kind) => { const p = el("span", "pill smc-pill", text); if (kind) p.dataset.kind = kind; return p; };

// ---- render
/** The focused control (by its data-smc-key) and caret, so a render puts them back. */
function mcpFocusKey() {
  const a = document.activeElement;
  if (!a || !$("st-mcp").contains(a) || !a.dataset || !a.dataset.smcKey) return null;
  let from = null, to = null;
  try { from = a.selectionStart; to = a.selectionEnd; } catch {}
  return { key: a.dataset.smcKey, from, to };
}
function mcpRestoreFocus(k) {
  if (!k) return;
  const n = $("st-mcp").querySelector(`[data-smc-key="${CSS.escape(k.key)}"]`);
  if (!n) { mcpFocusWait = null; return; }
  if (n.disabled) { mcpFocusWait = k; return; }
  mcpFocusWait = null;
  n.focus();
  if (typeof k.from === "number") { try { n.setSelectionRange(k.from, k.to); } catch {} }
}
function renderMcp() {
  // an open listbox survives a render (an event, a catch-up, a language switch): taken out now, put back on its new
  // trigger after, with the option that had the focus focused again
  const lb = mcpLb;
  let lbFocus = null;
  if (lb) {
    const a = document.activeElement;
    if (a && lb.pop.contains(a) && a.dataset) lbFocus = a.dataset.value ?? null;
    mcpLb = null;
    lb.pop.remove();
  }
  const keep = mcpFocusKey() || mcpFocusWait;
  const pid = mcpScopeNow(), proj = pid ? projects.find((p) => p.id === pid) : null;
  const title = $("smc-title");
  title.replaceChildren(el("span", "", t("mcp.title")));
  if (proj) title.appendChild(el("span", "smc-title-proj", projectLabel(proj)));
  $("smc-lede").textContent = t(proj ? "mcp.ledeProject" : "mcp.lede");
  $("smc-scope-wrap").replaceChildren(mcpScopePicker(pid));
  $("smc-add-label").textContent = t(pid ? "mcp.addProject" : "mcp.add");
  $("smc-add-btn").disabled = mcpBusy;
  $("smc-add-btn").setAttribute("aria-expanded", String(!!mcpAddDraft));
  const d = mcpData;
  const off = $("smc-off");
  off.hidden = !(d && !d.enabled);
  if (!off.hidden) {
    const go = el("button", "link-btn", t("mcp.offGo"));
    go.type = "button";
    go.onclick = () => openExtension("mcp"); // (Stage 3.7r: the Extensions tab scrolled to the MCP card, its switch focused)
    off.replaceChildren(el("span", "", t("mcp.off")), go);
  }
  $("smc-unsafe").hidden = !(d && d.unsafe);
  // (a project's id or its name, whichever the server gives: the name shows)
  if (d && d.unsafe) mcpSetText($("smc-unsafe"), t("mcp.unsafe", { project: (projects.find((p) => p.id === d.unsafe.project) || {}).name || d.unsafe.project }));
  const ch = $("smc-changed");
  ch.hidden = !(d && d.configChanged);
  if (!ch.hidden) ch.replaceChildren(el("span", "smc-changed-text", t("mcp.changed")), mcpBtn("ack", t("mcp.accept"), "btn-outline", () => mcpAck()));
  $("smc-file").hidden = !(d && d.fileProblem);
  if (d && d.fileProblem) mcpSetText($("smc-file"), t(d.fileProblem === "newer" ? "mcp.file.newer" : "mcp.file.unreadable"));
  mcpRenderRuntimes();
  mcpRenderAdd();
  mcpRenderList(pid);
  setMcpMsg(mcpMsg && mcpMsg.fn, mcpMsg && mcpMsg.kind);
  mcpRestoreFocus(keep);
  if (lb) mcpListboxKeep(lb, lbFocus);
}
/** After a render: the open listbox on its rebuilt trigger (same key), or closed when that trigger is gone. */
function mcpListboxKeep(lb, focusValue) {
  const b = $("st-mcp").querySelector(`[data-smc-key="${CSS.escape(lb.key)}"]`);
  if (!b || b.disabled || !b.parentNode) {
    backStack.close("mcp-listbox");
    removeEventListener("pointerdown", mcpListboxOutside, true);
    return;
  }
  b.parentNode.appendChild(lb.pop);
  mcpLb = { ...lb, button: b, wrap: b.parentNode };
  b.setAttribute("aria-expanded", "true");
  b.setAttribute("aria-controls", lb.pop.id);
  if (focusValue !== null) {
    const o = [...lb.pop.querySelectorAll('[role="option"]')].find((r) => r.dataset.value === focusValue);
    if (o) o.focus();
  }
}
function mcpScopePicker(pid) {
  const options = [{ value: "", label: t("mcp.scope.global"), hint: t("mcp.scope.allProjects"), icon: "globe" }];
  if (projects.length) options.push({ sep: true }, { caption: t("mcp.scope.projects") });
  for (const p of projects) options.push({ value: p.id, label: projectLabel(p), hint: p.path ? displayPath(p.path) : "", icon: "folder" });
  return mcpSelect({ key: "scope", label: t("mcp.view"), options, value: pid, onPick: mcpSetScope, wide: true });
}
function mcpSetScope(pid) {
  mcpScope = pid;
  try { localStorage.setItem("piayn.mcp.scope", pid); } catch {}
  if (mcpAddDraft && !mcpAddDraft.dirty) mcpAddDraft.scope = pid;
  mcpData = null;
  mcpDraft = null;
  setMcpMsg(null); // (Stage 3.7r) a line about the other view's servers does not stay
  renderMcp();
  void mcpFetch();
}
function mcpRenderRuntimes() {
  const box = $("smc-runtimes");
  const rt = mcpData && mcpData.runtimes;
  if (!rt) { box.replaceChildren(); return; }
  const kids = [el("span", "smc-rt-label", t("mcp.rt.label"))];
  for (const name of ["node", "npm", "uv", "docker"]) {
    const r = rt[name];
    const c = el("span", "chip smc-rt", r ? (r.version ? `${name} ${r.version}` : t("mcp.rt.found", { name })) : t("mcp.rt.missing", { name }));
    c.dataset.found = String(!!r);
    if (r) c.title = r.path;
    kids.push(c);
  }
  kids.push(mcpBtn("rescan", t("mcp.rt.rescan"), "btn-ghost", mcpRescan));
  box.replaceChildren(...kids);
}
function mcpRenderList(pid) {
  const list = $("smc-list");
  if (!mcpData) { list.replaceChildren(el("p", "field-hint", t(mcpLoadFailed ? "mcp.loadFailed" : "mcp.loading"))); return; }
  const servers = mcpData.servers;
  if (!pid) {
    list.replaceChildren(...(servers.length ? servers.map(mcpCard) : [el("p", "field-hint smc-empty", t("mcp.none"))]));
    return;
  }
  const own = servers.filter((s) => s.scope === "project" && s.projectId === pid);
  const globals = servers.filter((s) => s.scope === "global");
  const kids = [el("h4", "smc-group", t("mcp.group.project"))];
  kids.push(...(own.length ? own.map(mcpCard) : [el("p", "field-hint smc-empty", t("mcp.noneProject"))]));
  kids.push(el("h4", "smc-group", t("mcp.group.global")));
  if (!globals.length) kids.push(el("p", "field-hint smc-empty", t("mcp.noneGlobal")));
  else {
    const box = el("div", "card st-card smc-globals");
    for (const s of globals) box.appendChild(mcpGlobalRow(s, pid));
    kids.push(box);
  }
  list.replaceChildren(...kids);
}
/** A global server in a project's view: its name and transport, on / off in this project, or why it does not apply. */
function mcpGlobalRow(s, pid) {
  const row = el("div", "smc-grow");
  row.dataset.mcpId = s.id;
  // shadowed by this project's server of the same name that is on (an off one hides nothing: config.ts effectiveServers,
  // Stage 3.7r), also while the mcp switch is off (the route then says switch-off)
  const by = s.effective === "shadowed" ? null : mcpData.servers.find((x) => x.scope === "project" && x.projectId === pid && x.enabled && x.name === s.name);
  const eff = by ? "shadowed" : s.effective || "on";
  row.dataset.effective = eff;
  row.append(el("span", "smc-grow-name", s.name), mcpPill(mcpTransportText(s)));
  row.appendChild(el("span", "smc-spacer"));
  if (eff === "shadowed") row.appendChild(el("span", "smc-grow-note", mcpEffectiveText(by ? { ...s, effective: "shadowed", shadowedBy: by.id } : s, mcpData.servers)));
  else {
    if (s.effective === "off") row.appendChild(el("span", "smc-grow-note", mcpEffectiveText(s, mcpData.servers)));
    const on = !s.projectsOff.includes(pid);
    row.appendChild(mcpSeg(`here:${s.id}`, t("mcp.here", { name: s.name }), [[true, t("mcp.hereOn")], [false, t("mcp.hereOff")]], on,
      (v) => mcpChange(`/api/mcp/${encodeURIComponent(s.id)}/project`, "POST", { projectId: pid, on: v }, () => t(v ? "mcp.hereDoneOn" : "mcp.hereDoneOff", { name: s.name }))));
  }
  return row;
}
const mcpTransportText = (s) => (s.transport === "http" ? t("mcp.tr.httpNet", { net: t(`mcp.net.${s.http ? s.http.net : "public"}`) }) : t("mcp.tr.stdio"));
/** The instance a card shows: this project's (or the shared one) in a project's view, else the first. */
function mcpInst(s) {
  const pid = mcpScopeNow();
  if (pid) return s.instances.find((i) => i.project === pid) || s.instances.find((i) => i.project === null) || null;
  return s.instances.find((i) => i.project === null) || s.instances[0] || null;
}
function mcpToolCount(s, inst) {
  const n = inst && typeof inst.tools === "number" ? inst.tools : s.tools.list.filter((x) => !x.disabled).length;
  return n || s.tools.list.length ? t("mcp.tools", { count: n }) : "";
}
function mcpCard(s) {
  if (mcpDraft && mcpDraft.id === s.id) return mcpEditForm(s);
  const inst = mcpInst(s);
  const st = mcpStatus(s, inst, !!mcpData.enabled);
  const card = el("section", "card st-card smc-card");
  card.dataset.mcpId = s.id;
  card.dataset.tone = st.tone;
  if (mcpApprovalPending(s) || s.opts.reachesHome) card.dataset.attn = "";
  const h = el("h4", "card-title smc-name", s.name);
  h.id = `smc-h-${s.id}`;
  card.setAttribute("aria-labelledby", h.id);
  const head = el("div", "smc-card-head");
  head.append(h, mcpPill(s.scope === "project" ? t("mcp.scope.project", { name: s.projectName || "" }) : t("mcp.scope.global")), mcpPill(mcpTransportText(s)));
  if (s.opts.reachesHome) head.appendChild(mcpPill(t("mcp.reachesHome"), "danger"));
  for (const k of ["allowInstallScripts", "allowBuild", "allowRepoHooks"]) if (s.opts[k]) head.appendChild(mcpPill(t(`mcp.ap.o.${k}`), "warn"));
  for (const w of s.warnings) head.appendChild(mcpPill(t(`mcp.warnShort.${w}`), w === "shared_global" ? "" : "warn"));
  const changed = s.tools.list.filter((x) => x.state === "changed" || x.state === "new").length;
  if (changed) head.appendChild(mcpPill(t("mcp.toolsChanged", { count: changed }), "accent"));
  head.appendChild(el("span", "smc-spacer"));
  const status = el("span", "smc-status");
  status.dataset.tone = st.tone;
  status.append(el("span", "smc-dot"), el("span", "smc-status-text", [st.text, st.tone === "ok" ? mcpToolCount(s, inst) : "", st.stale ? t("mcp.st.stale") : ""].filter(Boolean).join(" · ")));
  head.appendChild(status);
  card.appendChild(head);
  card.appendChild(el("code", "smc-line", mcpVisible(s.launch ? s.launch.display : s.http ? s.http.origin : "")));
  if (s.transport === "stdio" && s.launch) {
    const run = el("p", "smc-run");
    run.append(el("span", "smc-run-k", t("mcp.cwd")), el("span", "", t(s.launch.cwd === "project" ? "mcp.cwdProject" : "mcp.cwdNeutral")));
    card.appendChild(run);
  }
  card.appendChild(mcpMetaLine(s, inst));
  const hint = mcpCardHint(s, st, inst);
  if (hint) card.appendChild(el("p", "field-hint smc-card-hint", hint));
  card.appendChild(mcpActions(s, inst, st));
  if (mcpOpen.has(s.id)) card.appendChild(mcpDetail(s, inst));
  return card;
}
/** The line under the command: approval (shield + hash), install, tools, secrets. */
function mcpMetaLine(s, inst) {
  const p = el("p", "field-hint smc-meta");
  const ap = mcpApprovalLine(s);
  const a = el("span", "smc-ap");
  a.dataset.state = ap.state;
  a.append(icon(ap.state === "approved" ? "shield-check" : ap.state === "needed" ? "alert" : "check"), el("span", "", ap.text));
  if (ap.hash) a.appendChild(el("code", "smc-hash", ap.hash));
  p.appendChild(a);
  const inl = mcpInstallLine(s);
  if (inl.text) p.appendChild(el("span", "smc-inst", inl.text));
  const tools = mcpToolCount(s, inst);
  if (tools) p.appendChild(el("span", "", tools));
  const sec = mcpSecretsLine(s);
  if (sec.text) {
    const sp = el("span", "smc-secrets");
    for (const [i, it] of sec.items.entries()) {
      if (i) sp.appendChild(document.createTextNode(", "));
      const item = el("span", "smc-secret");
      item.dataset.state = it.state;
      item.append(el("span", "smc-mono", it.kind === "bearer" ? t("mcp.sec.bearer") : it.name), el("span", "smc-secret-dot"), el("span", "", t(`mcp.sec.${it.state}`)));
      sp.appendChild(item);
    }
    p.appendChild(sp);
  }
  if (s.unattended) p.appendChild(el("span", "", t("mcp.unattendedOn")));
  return p;
}
function mcpCardHint(s, st, inst) {
  if (st.id === "needs_approval") return t(s.transport === "http" ? "mcp.hint.approveRemote" : "mcp.hint.approve");
  if (st.id === "needs_value") return t("mcp.hint.needsValue");
  if (st.id === "needs_install") return t("mcp.hint.install");
  if (st.id === "install_failed" && s.install.error) return mcpClip(s.install.error, 300);
  // (Stage 3.7r) never listed: no session has its tools until [Test] (one of this project's shadowing a global server: none of that name)
  if (st.id === "not_listed") {
    const shadows = s.scope === "project" && mcpData && Array.isArray(mcpData.effective) && mcpData.effective.some((e) => e.id === s.id && e.shadows);
    return t(shadows ? "mcp.hint.shadowsEmpty" : "mcp.hint.notListed");
  }
  // the server's own sentence only from a public remote server (design §6.2-9; a host process's text stays in the log)
  if ((st.id === "error" || st.id === "closed") && inst && inst.error && inst.error.text && s.http && s.http.net === "public") return mcpClip(inst.error.text, 300);
  return "";
}
/** A card's buttons: on / off, then what the state allows (approve, install, test, start / stop, check updates, edit, ⋯). */
function mcpActions(s, inst, st) {
  const row = el("div", "smc-actions");
  const id = encodeURIComponent(s.id);
  const needs = mcpApprovalPending(s);
  // on / off whatever the approval (turning a server off needs none; "Approve and turn on" stays for one that is off)
  row.appendChild(mcpSeg(`on:${s.id}`, t("mcp.onOff", { name: s.name }), [[true, t("mcp.on")], [false, t("mcp.offWord")]], s.enabled,
    (v) => mcpChange(`/api/mcp/${id}/enable`, "POST", { on: v }, () => t(v ? "mcp.turnedOn" : "mcp.turnedOff", { name: s.name }))));
  row.appendChild(el("span", "smc-spacer"));
  const running = inst && (inst.state === "ready" || inst.state === "starting");
  const pkg = s.launch && s.launch.kind !== "command";
  if (!needs && s.enabled && mcpData.enabled) {
    if (st.id === "needs_install" && pkg) row.appendChild(mcpBtn(`install:${s.id}`, t("mcp.install"), "btn-primary", () => mcpInstall(s)));
    // (Stage 3.7r) an install that failed is tried again as it is (the same approval: the route takes the same seq); a
    // test or start would only answer "not installed"
    else if (st.id === "install_failed" && pkg && s.status.config === "needs_install") row.appendChild(mcpBtn(`install:${s.id}`, t("mcp.installRetry"), "btn-primary", () => mcpInstall(s)));
    else if (st.id !== "installing") {
      row.appendChild(mcpBtn(`test:${s.id}`, t("mcp.test"), "btn-outline", () => mcpTest(s)));
      // (Stage 3.7r) HTTP too: start connects, stop closes the session (the routes take any transport)
      row.appendChild(running ? mcpBtn(`stop:${s.id}`, t("mcp.stop"), "btn-outline", () => mcpRun(s, "stop")) : mcpBtn(`start:${s.id}`, t("mcp.start"), "btn-outline", () => mcpRun(s, "start")));
    }
  }
  // (npm and PyPI: their registries answer a newest version; docker has no lookup — the same tag again is "Reinstall" in ⋯)
  if (!needs && s.launch && ["npm", "pypi"].includes(s.launch.kind)) row.appendChild(mcpBtn(`check:${s.id}`, t("mcp.check"), "btn-outline", () => mcpCheckUpdate(s)));
  row.appendChild(mcpBtn(`edit:${s.id}`, t("mcp.edit"), "btn-outline", () => mcpStartEdit(s)));
  if (needs) row.appendChild(mcpBtn(`approve:${s.id}`, t(s.enabled ? "mcp.approve" : "mcp.approveOn"), "btn-primary", () => mcpApprove(s, !s.enabled)));
  const more = el("button", "icon-btn smc-more");
  more.type = "button";
  more.dataset.smcKey = `more:${s.id}`;
  more.setAttribute("aria-expanded", String(mcpOpen.has(s.id)));
  more.setAttribute("aria-label", t("mcp.more", { name: s.name }));
  more.title = t("mcp.moreTitle");
  more.appendChild(icon("more"));
  more.onclick = () => { if (mcpOpen.has(s.id)) mcpOpen.delete(s.id); else mcpOpen.add(s.id); renderMcp(); };
  row.appendChild(more);
  return row;
}
/** The card's "⋯" part (Detail board): install and updates, approval, the switches, the tools, the log, restart / delete. */
function mcpDetail(s, inst) {
  const box = el("div", "smc-detail");
  const id = encodeURIComponent(s.id);
  const grid = el("div", "smc-detail-grid");
  // install, updates, approval
  const left = el("div", "smc-dcol");
  if (s.launch) {
    left.appendChild(el("span", "field-label", t("mcp.installLabel")));
    const inl = mcpInstallLine(s);
    left.appendChild(el("span", "smc-detail-text", inl.text || t("mcp.inst.none")));
    if (inl.update && inl.latest && s.launch.kind !== "docker") left.appendChild(mcpBtn(`update:${s.id}`, t("mcp.updateTo", { version: inl.latest }), "btn-outline", () => mcpUpdate(s, inl.latest)));
    if (inl.update) left.appendChild(el("p", "field-hint", t("mcp.updateHint")));
    const again = el("div", "smc-btns");
    if (["npm", "pypi", "docker"].includes(s.launch.kind)) again.appendChild(mcpBtn(`reinstall:${s.id}`, t("mcp.reinstall"), "btn-ghost", () => mcpSeqBump(s, "reinstall")));
    if (s.launch.kind === "command" && s.status.config === "pin_changed") again.appendChild(mcpBtn(`trust:${s.id}`, t("mcp.trust"), "btn-ghost", () => mcpSeqBump(s, "trust")));
    if (again.childNodes.length) left.appendChild(again);
  }
  left.appendChild(el("span", "field-label", t("mcp.approvalLabel")));
  const ap = mcpApprovalLine(s);
  const apRow = el("div", "smc-btns");
  apRow.appendChild(el("span", "smc-detail-text", ap.hash ? `${ap.text} · ${ap.hash}` : ap.text));
  if (ap.state === "approved") apRow.appendChild(mcpBtn(`revoke:${s.id}`, t("mcp.revoke"), "btn-ghost", () => mcpRevoke(s)));
  if (ap.state === "needed") apRow.appendChild(mcpBtn(`approve2:${s.id}`, t("mcp.approve"), "btn-outline", () => mcpApprove(s, false)));
  left.appendChild(apRow);
  grid.appendChild(left);
  // the switches (saved at once: an edit of only that field)
  const right = el("div", "smc-dcol");
  const save = (field, v, key) => mcpChange(`/api/mcp/${id}`, "POST", { rev: s.rev, [field]: v }, () => t(key, { name: s.name }));
  right.appendChild(el("span", "field-label", t("mcp.unattended")));
  right.appendChild(mcpSeg(`unatt:${s.id}`, t("mcp.unattended"), [[false, t("mcp.unattendedNo")], [true, t("mcp.unattendedYes")]], s.unattended, (v) => save("unattended", v, "mcp.saved"), s.opts.reachesHome));
  if (s.opts.reachesHome) right.appendChild(el("p", "field-hint", t("mcp.unattendedHome")));
  right.appendChild(el("span", "field-label", t("mcp.mask")));
  right.appendChild(mcpSeg(`mask:${s.id}`, t("mcp.mask"), [[true, t("mcp.on")], [false, t("mcp.offWord")]], s.maskPatterns, (v) => save("maskPatterns", v, "mcp.saved")));
  right.appendChild(el("span", "field-label", t("mcp.instructions")));
  right.appendChild(mcpSeg(`instr:${s.id}`, t("mcp.instructions"), [[true, t("mcp.on")], [false, t("mcp.offWord")]], s.instructions, (v) => save("instructions", v, "mcp.saved")));
  grid.appendChild(right);
  box.appendChild(grid);
  if (s.scope === "global" && s.transport === "stdio") box.appendChild(el("p", "field-hint", t("mcp.sharedNote")));
  box.appendChild(mcpToolsDetails(s));
  box.appendChild(mcpLogDetails(s));
  const foot = el("div", "smc-actions smc-foot");
  foot.appendChild(el("span", "smc-spacer"));
  if (inst && inst.state === "ready") foot.appendChild(mcpBtn(`restart:${s.id}`, t("mcp.restart"), "btn-outline", () => mcpRun(s, "restart")));
  foot.appendChild(mcpBtn(`delete:${s.id}`, t("mcp.delete"), "btn-ghost smc-danger", () => mcpDelete(s)));
  box.appendChild(foot);
  return box;
}
/** <details> that remembers being open across renders (`<id>:<what>`), calling `onOpen` when it opens. */
function mcpDetailsBox(key, summary, onOpen) {
  const d = el("details", "smc-details");
  d.open = mcpDetails.has(key);
  d.appendChild(el("summary", "smc-summary", summary));
  d.addEventListener("toggle", () => {
    if (d.open === mcpDetails.has(key)) return;
    if (d.open) { mcpDetails.add(key); if (onOpen) onOpen(); } else { mcpDetails.delete(key); if (key.endsWith(":log")) mcpLogs.delete(key.slice(0, -4)); }
  });
  return d;
}
function mcpToolsDetails(s) {
  const list = s.tools.list;
  const d = mcpDetailsBox(`${s.id}:tools`, list.length ? t("mcp.toolsN", { count: list.length }) : t("mcp.toolsNone"));
  const body = el("div", "smc-tools");
  if (!list.length) body.appendChild(el("p", "field-hint", t("mcp.toolsNotYet")));
  for (const x of list) body.appendChild(mcpToolRow(s, x));
  if (s.tools.at) body.appendChild(el("p", "field-hint", t("mcp.toolsAt", { when: I18N.dateTime(new Date(s.tools.at), { dateStyle: "medium", timeStyle: "short" }) })));
  d.appendChild(body);
  return d;
}
/** A tool: its name, badges (hints: read-only / destructive / outside; changed / new), description (300), the switches. */
function mcpToolRow(s, x) {
  const row = el("div", "smc-tool");
  row.dataset.state = x.state;
  const nameEl = el("code", "smc-tool-name", x.name);
  nameEl.id = `smc-tool-${s.id}-${s.tools.list.indexOf(x)}`;
  row.appendChild(nameEl);
  if (x.state === "changed") row.appendChild(mcpPill(t("mcp.tool.changed"), "accent"));
  if (x.state === "new") row.appendChild(mcpPill(t("mcp.tool.new"), "accent"));
  if (x.state === "schema_rejected") row.appendChild(mcpPill(t("mcp.tool.rejected"), "danger"));
  if (x.state === "duplicate") row.appendChild(mcpPill(t("mcp.tool.duplicate"), "warn"));
  if (x.readOnlyHint) row.appendChild(mcpPill(t("mcp.tool.readOnlyHint")));
  if (x.destructiveHint) row.appendChild(mcpPill(t("mcp.tool.destructive")));
  if (x.openWorldHint) row.appendChild(mcpPill(t("mcp.tool.outside")));
  const desc = el("span", "smc-tool-desc", mcpClip(x.description, 300));
  if (x.original !== x.name) desc.title = x.original;
  row.appendChild(desc);
  if (x.state === "schema_rejected" && x.reason) row.appendChild(el("span", "field-hint", mcpClip(x.reason, 200)));
  const key = `${s.id}:${x.name}`;
  if ((x.state === "changed" || x.state === "new") && x.previous) {
    row.appendChild(mcpBtn(`diff:${key}`, t(mcpDiffs.has(key) ? "mcp.tool.hideDiff" : "mcp.tool.diff"), "btn-ghost", () => { if (mcpDiffs.has(key)) mcpDiffs.delete(key); else mcpDiffs.add(key); renderMcp(); }));
  }
  if (x.state === "changed" || x.state === "new") {
    row.appendChild(mcpBtn(`ack:${key}`, t("mcp.tool.ack"), "btn-ghost", () => mcpChange(`/api/mcp/${encodeURIComponent(s.id)}/tools/ack`, "POST", { names: [x.name] }, () => t("mcp.tool.acked"))));
  }
  if (x.state !== "schema_rejected" && x.state !== "duplicate") {
    // (each checkbox is described by its tool's name: twenty tools are not twenty identical "use" boxes). A stored prefix
    // pattern (`x*`) that covers the tool decides it, and a name that is not a plain name (`re*`: stored, it would be a
    // pattern for other tools) cannot be stored: the box is off-limits and one full-width note under the row says why
    const plain = mcpToolPlain(x.original);
    const roBy = plain ? mcpToolPattern(s.tools.readOnly, x.original) : null, offBy = plain ? mcpToolPattern(s.tools.disabled, x.original) : null;
    const notes = plain ? [offBy ? t("mcp.tool.offByPattern", { pattern: mcpVisible(offBy) }) : "", roBy ? t("mcp.tool.planByPattern", { pattern: mcpVisible(roBy) }) : ""].filter(Boolean) : [t("mcp.tool.notPlain")];
    const noteId = `${nameEl.id}-note`;
    for (const c of [
      mcpCheck(`ro:${key}`, t("mcp.tool.planOk"), "", x.readOnly, (v) => mcpToolFilter(s, x, "readOnly", v), !plain || !!roBy),
      mcpCheck(`use:${key}`, t("mcp.tool.use"), "", !x.disabled, (v) => mcpToolFilter(s, x, "disabled", !v), !plain || !!offBy),
    ]) {
      const inp = c.childNodes[0]; // (mcpCheck's label: the input first)
      if (inp) inp.setAttribute("aria-describedby", notes.length ? `${nameEl.id} ${noteId}` : nameEl.id);
      row.appendChild(c);
    }
    if (notes.length) { const n = el("p", "field-hint smc-tool-note", notes.join(" · ")); n.id = noteId; row.appendChild(n); }
  }
  if (mcpDiffs.has(key) && x.previous) {
    const diff = el("div", "smc-diff");
    diff.append(el("span", "field-label", t("mcp.tool.before")), el("p", "smc-diff-old", mcpClip(x.previous.description, 300)),
      el("span", "field-label", t("mcp.tool.now")), el("p", "smc-diff-new", mcpClip(x.description, 300)));
    if (x.previous.schemaChanged) diff.appendChild(el("p", "field-hint", t("mcp.tool.schemaChanged")));
    diff.appendChild(el("p", "field-hint", t("mcp.tool.offered")));
    row.appendChild(diff);
  }
  return row;
}
/**
 * A tool's "use" / "allowed in plan" switch: only the list it changes goes (the server keeps the other one as stored),
 * the stored list (McpView.tools.disabled / readOnly, Stage 3.7k) with the tool's original name (as the server's
 * filters match) added or removed — its prefix patterns and the names of tools not listed now stay.
 */
function mcpToolFilter(s, x, field, on) {
  if (!mcpToolPlain(x.original)) return Promise.resolve(); // (its boxes are off-limits: nothing to store)
  const now = mcpToolList(s.tools[field], x.original, on);
  return mcpChange(`/api/mcp/${encodeURIComponent(s.id)}`, "POST", { rev: s.rev, tools: { [field]: now } }, () => t("mcp.saved", { name: s.name }));
}
function mcpLogDetails(s) {
  const d = mcpDetailsBox(`${s.id}:log`, t("mcp.log"), () => mcpLoadLog(s));
  const got = mcpLogs.get(s.id);
  const body = el("div", "smc-log");
  const inst = mcpInst(s);
  if (inst && inst.error) body.appendChild(el("p", "smc-log-error", [mcpErrorText(inst.error.code, s, inst), s.http && s.http.net === "public" ? mcpClip(inst.error.text, 300) : ""].filter(Boolean).join(" — ")));
  if (got === "loading" || got === undefined) body.appendChild(el("p", "field-hint", t("mcp.loading")));
  else if (got === "failed") body.appendChild(el("p", "field-hint", t("mcp.logFailed")));
  else {
    if (!got.stderr.length && !got.install) body.appendChild(el("p", "field-hint", t("mcp.logEmpty")));
    if (got.stderr.length) body.appendChild(el("pre", "smc-pre", got.stderr.join("\n")));
    if (got.install) { body.appendChild(el("span", "field-label", t("mcp.installOut"))); body.appendChild(el("pre", "smc-pre", got.install)); }
  }
  d.appendChild(body);
  return d;
}
/**
 * GET a server's log. `quiet` (Stage 3.7r: an open log box loaded again after a change, an install's end, a reload):
 * the text shown stays until the answer comes; an answer older than the newest request is dropped.
 */
async function mcpLoadLog(s, quiet) {
  const seq = (mcpLogSeq.get(s.id) || 0) + 1;
  mcpLogSeq.set(s.id, seq);
  const had = mcpLogs.get(s.id);
  if (!quiet || !had || typeof had !== "object") mcpLogs.set(s.id, "loading");
  const pid = mcpScopeNow();
  let got;
  try {
    const r = await api(`/api/mcp/${encodeURIComponent(s.id)}/log${pid ? `?project=${encodeURIComponent(pid)}` : ""}`);
    got = mcpStderrLines(r);
  } catch { got = quiet && had && typeof had === "object" ? had : "failed"; }
  if (mcpLogSeq.get(s.id) !== seq) return;
  mcpLogs.set(s.id, got);
  if (mcpShown()) renderMcp();
}
/** (Stage 3.7r) Every open log box loaded again (quietly): its install output and stderr follow the server's. */
function mcpReloadOpenLogs(ids) {
  if (!mcpData) return;
  for (const key of mcpDetails) {
    if (!key.endsWith(":log")) continue;
    const s = mcpData.servers.find((x) => `${x.id}:log` === key);
    if (s && (!ids || ids.includes(s.id))) void mcpLoadLog(s, true);
  }
}

// ---- the edit form (one card at a time; mcpDraft keeps what is typed)
function mcpStartEdit(s) {
  mcpDraft = mcpDraftOf(s);
  mcpOpen.delete(s.id);
  renderMcp();
  const n = $("st-mcp").querySelector('[data-smc-key="e:name"]');
  if (n) n.focus();
}
function mcpCancelEdit() {
  const id = mcpDraft && mcpDraft.id;
  mcpDraft = null;
  renderMcp();
  const b = id && $("st-mcp").querySelector(`[data-smc-key="edit:${CSS.escape(id)}"]`);
  if (b) b.focus();
  void loadMcp();
}
function mcpEditForm(s) {
  const d = mcpDraft;
  // a <div>, not a <form>: a browser takes a form with a name field and a password field for a login (offering to save
  // or fill it); Save and Enter call mcpSaveEdit themselves
  const form = el("div", "card st-card smc-card smc-editing");
  form.dataset.mcpId = s.id;
  form.appendChild(el("h4", "card-title", t("mcp.editTitle", { name: s.name })));
  const grid = el("div", "smc-grid");
  const nameHint = d.name.trim() !== s.name ? t("mcp.renameWarn") : t("mcp.nameHint", { name: (d.name.trim() || s.name).replace(/-/g, "_") });
  grid.appendChild(mcpField(t("mcp.name"), mcpInput({ key: "e:name", value: d.name, oninput: (v) => { d.name = v; mcpEditNotes(s); } }), nameHint, d.name.trim() !== s.name ? "warn" : ""));
  if (s.transport === "stdio") {
    grid.appendChild(mcpWide(mcpField(t("mcp.line"), mcpInput({ key: "e:line", value: d.line, mono: true, lead: "terminal", oninput: (v) => { d.line = v; mcpEditNotes(s); } }), t("mcp.lineHint"))));
  } else {
    grid.appendChild(mcpWide(mcpField(t("mcp.url"), mcpInput({ key: "e:url", value: d.url, mono: true, lead: "globe", placeholder: t("mcp.urlKeep"), oninput: (v) => { d.url = v; mcpEditNotes(s); } }), t("mcp.urlHint", { origin: s.http ? s.http.origin : "" }))));
  }
  form.appendChild(grid);
  if (s.transport === "stdio") form.appendChild(mcpEnvRows(d, s));
  else form.appendChild(mcpHeaderRows(d, s));
  if (s.transport === "stdio") {
    const g2 = el("div", "smc-grid");
    g2.appendChild(mcpField(t("mcp.passEnv"), mcpInput({ key: "e:pass", value: d.passEnv, mono: true, placeholder: "LANG, TZ", oninput: (v) => { d.passEnv = v; mcpEditNotes(s); } }), t("mcp.passEnvHint")));
    if (s.scope === "project") g2.appendChild(mcpField(t("mcp.cwd"), mcpSeg("e:cwd", t("mcp.cwd"), [["neutral", t("mcp.cwdNeutral")], ["project", t("mcp.cwdProject")]], d.cwd, (v) => { d.cwd = v; renderMcp(); })));
    form.appendChild(g2);
    const opts = el("div", "smc-checks");
    const kind = s.launch ? s.launch.kind : "command";
    const optList = [...(kind === "npm" ? ["allowInstallScripts"] : []), ...(kind === "pypi" ? ["allowBuild"] : []), "allowRepoHooks", "reachesHome"];
    for (const k of optList) opts.appendChild(mcpCheck(`e:${k}`, t(`mcp.opt.${k}`), t(`mcp.opt.${k}Hint`), d.opts[k], (v) => { d.opts[k] = v; if (k === "reachesHome" && v) d.unattended = false; renderMcp(); }));
    form.appendChild(opts);
  }
  const g3 = el("div", "smc-grid");
  g3.appendChild(mcpField(t("mcp.unattended"), mcpSeg("e:unatt", t("mcp.unattended"), [[false, t("mcp.unattendedNo")], [true, t("mcp.unattendedYes")]], d.unattended, (v) => { d.unattended = v; renderMcp(); }, d.opts.reachesHome), t(d.opts.reachesHome ? "mcp.unattendedHome" : "mcp.unattendedHint")));
  g3.appendChild(mcpField(t("mcp.mask"), mcpSeg("e:mask", t("mcp.mask"), [[true, t("mcp.on")], [false, t("mcp.offWord")]], d.maskPatterns, (v) => { d.maskPatterns = v; renderMcp(); })));
  g3.appendChild(mcpField(t("mcp.instructions"), mcpSeg("e:instr", t("mcp.instructions"), [[true, t("mcp.on")], [false, t("mcp.offWord")]], d.instructions, (v) => { d.instructions = v; renderMcp(); }), t("mcp.instructionsHint")));
  form.appendChild(g3);
  const lim = mcpDetailsBox(`${s.id}:limits`, t("mcp.limits"));
  const lg = el("div", "smc-grid smc-limits");
  for (const k of ["startSec", "callSec", "callMaxMin", "idleMin", "outputKiB"]) {
    // (Stage 3.7r) the range on the input, and a value the save refused said under its own field (not only at the tab's top)
    const r = MCP_LIMIT_RANGES[k], bad = d.limitErr && d.limitErr.field === k;
    lg.appendChild(mcpField(t(`mcp.lim.${k}`), mcpInput({ key: `e:lim:${k}`, value: String(d.limits[k]), type: "number", min: r.min, max: r.max, invalid: bad, warn: bad, oninput: (v) => { d.limits[k] = v; } }),
      bad ? mcpLimitText(d.limitErr) : "", bad ? "error" : ""));
  }
  lim.appendChild(lg);
  form.appendChild(lim);
  const note = el("p", "pv-banner error smc-reapprove");
  note.id = "smc-reapprove";
  note.textContent = t("mcp.reapprove");
  note.hidden = !mcpNeedsReapproval(s, d);
  form.appendChild(note);
  const act = el("div", "smc-actions");
  act.append(el("span", "smc-spacer"), mcpBtn("e:cancel", t("mcp.cancel"), "btn-ghost", mcpCancelEdit), mcpBtn("e:save", t("mcp.save"), "btn-primary", () => mcpSaveEdit(s)));
  form.appendChild(act);
  form.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing && e.target && e.target.tagName === "INPUT" && e.target.type !== "checkbox") { e.preventDefault(); if (!mcpBusy) void mcpSaveEdit(s); } });
  return form;
}
/** err.mcp_bad_limits with the field's own label (the server's params name the key). */
const mcpLimitText = (e) => t("err.mcp_bad_limits", { field: t(`mcp.lim.${e.field}`), min: e.min, max: e.max });
/** The draft's notes that change while typing (no render: the caret stays): a new approval needed. */
function mcpEditNotes(s) {
  const n = $("smc-reapprove");
  if (n && mcpDraft) n.hidden = !mcpNeedsReapproval(s, mcpDraft);
}
/** The env rows of the edit form: a plain one (name = value) or a secret (a password field: empty keeps it). */
function mcpEnvRows(d, s) {
  const box = el("div", "smc-rows");
  box.appendChild(el("span", "field-label", t("mcp.env")));
  d.env.forEach((e, i) => {
    const row = el("div", "smc-row");
    row.appendChild(mcpInput({ key: `e:env:${i}:name`, value: e.name, mono: true, label: t("mcp.envName"), placeholder: "NAME", oninput: (v) => { e.name = v; mcpEditNotes(s); } }));
    const ph = e.secret ? (e.clear ? t("mcp.secretCleared") : e.set ? t("mcp.secretKeep") : t("mcp.secretNeeded")) : "";
    row.appendChild(mcpInput({ key: `e:env:${i}:value`, value: e.value, secret: e.secret, mono: !e.secret, label: t("mcp.envValue", { name: e.name.trim() || t("mcp.envName") }), placeholder: ph, warn: e.secret && !e.set && !e.value, disabled: e.clear, oninput: (v) => { e.value = v; mcpEditNotes(s); } }));
    row.appendChild(mcpCheck(`e:env:${i}:secret`, t("mcp.secret"), "", e.secret, (v) => { e.secret = v; e.value = v ? "" : e.value; renderMcp(); }, e.was && e.secret && e.set));
    if (e.secret && e.set) row.appendChild(mcpBtn(`e:env:${i}:clear`, t(e.clear ? "mcp.secretKeepBtn" : "mcp.secretClear"), "btn-ghost", () => { e.clear = !e.clear; e.value = ""; renderMcp(); }));
    row.appendChild(mcpBtn(`e:env:${i}:remove`, t("mcp.remove"), "btn-ghost", () => { d.env.splice(i, 1); renderMcp(); }));
    box.appendChild(row);
  });
  box.appendChild(mcpBtn("e:env:add", t("mcp.envAdd"), "btn-ghost", () => { d.env.push({ name: "", secret: true, value: "", clear: false, was: "", set: false }); renderMcp(); }, { icon: "plus" }));
  return box;
}
function mcpHeaderRows(d, s) {
  const box = el("div", "smc-rows");
  if (d.bearer) {
    // (Stage 3.7r) every http server: one without a bearer takes one here (optional; typing one turns bearer auth on),
    // one with it can clear it (auth none)
    const b = d.bearer;
    const field = mcpField(t("mcp.bearer"), mcpInput({ key: "e:bearer", value: b.value, secret: true, disabled: b.clear, placeholder: b.clear ? t("mcp.secretCleared") : !b.had ? t("mcp.optional") : b.set ? t("mcp.secretKeep") : t("mcp.secretNeeded"), warn: b.had && !b.clear && !b.set && !b.value, oninput: (v) => { b.value = v; } }));
    if (b.had) field.appendChild(mcpBtn("e:bearer:clear", t(b.clear ? "mcp.secretKeepBtn" : "mcp.secretClear"), "btn-ghost", () => { b.clear = !b.clear; b.value = ""; renderMcp(); }));
    box.appendChild(field);
  }
  box.appendChild(el("span", "field-label", t("mcp.headers")));
  d.headers.forEach((h, i) => {
    const row = el("div", "smc-row");
    row.appendChild(mcpInput({ key: `e:h:${i}:name`, value: h.name, mono: true, label: t("mcp.headerName"), placeholder: "X-Api-Key", oninput: (v) => { h.name = v; } }));
    row.appendChild(mcpInput({ key: `e:h:${i}:value`, value: h.value, secret: true, label: t("mcp.envValue", { name: h.name.trim() || t("mcp.headerName") }), disabled: h.clear, placeholder: h.clear ? t("mcp.secretCleared") : h.set ? t("mcp.secretKeep") : t("mcp.secretNeeded"), oninput: (v) => { h.value = v; } }));
    row.appendChild(mcpBtn(`e:h:${i}:remove`, t("mcp.remove"), "btn-ghost", () => { d.headers.splice(i, 1); renderMcp(); }));
    box.appendChild(row);
  });
  box.appendChild(mcpBtn("e:h:add", t("mcp.headerAdd"), "btn-ghost", () => { d.headers.push({ name: "", value: "", clear: false, was: "", set: false }); renderMcp(); }, { icon: "plus" }));
  void s;
  return box;
}
/** A refused limit: the limits box open, the field marked and focused, the tab's line in the field's words. */
function mcpLimitShow(s, d) {
  const e = d.limitErr;
  mcpDetails.add(`${s.id}:limits`);
  setMcpMsg(() => mcpLimitText(e), "error");
  renderMcp();
  const n = $("st-mcp").querySelector(`[data-smc-key="e:lim:${d.limitErr.field}"]`);
  if (n) { n.focus(); if (n.scrollIntoView) n.scrollIntoView({ block: "nearest" }); }
}
/** Save: only what changed (nothing: the form closes); the secrets typed leave the draft with it. */
async function mcpSaveEdit(s) {
  if (!mcpDraft || mcpDraft.id !== s.id) return;
  const d = mcpDraft;
  // (Stage 3.7r) a limit out of its range: said under that field (its <details> opened, the field focused), nothing sent
  d.limitErr = null;
  for (const k of Object.keys(MCP_LIMIT_RANGES)) { const e = mcpLimitError(k, d.limits[k]); if (e) { d.limitErr = e; break; } }
  if (d.limitErr) { mcpLimitShow(s, d); return; }
  const body = mcpDraftBody(d, s);
  if (Object.keys(body).length === 1) { mcpCancelEdit(); return; }
  if (body.name !== undefined && !body.name) { setMcpMsg(() => t("err.mcp_bad_name", { max: 20 }), "error"); return; }
  const r = await mcpChange(`/api/mcp/${encodeURIComponent(s.id)}`, "POST", body, () => t("mcp.saved", { name: body.name || s.name }), { keepDraft: true });
  if (!r) {
    if (mcpFailCode === "no_such_mcp") { mcpDraft = null; void mcpFetch(); }
    // (the server refused a limit: under its field too)
    else if (mcpFailCode === "mcp_bad_limits" && mcpDraft === d && mcpFailParams && MCP_LIMIT_RANGES[mcpFailParams.field]) { d.limitErr = { field: mcpFailParams.field, min: mcpFailParams.min, max: mcpFailParams.max }; mcpLimitShow(s, d); }
    return;
  }
  mcpDraft = null;
  await mcpFetch();
  const b = $("st-mcp").querySelector(`[data-smc-key="edit:${CSS.escape(s.id)}"]`);
  if (b) b.focus();
}

// ---- the add card (#smc-add): paste and parse, or one line / URL
function mcpAddOpen() {
  if (mcpAddDraft) { mcpAddClose(); return; }
  mcpAddDraft = { mode: "paste", text: "", parsed: null, scope: mcpScopeNow(), dirty: false,
    direct: { transport: "stdio", name: "", line: "", url: "", bearer: "", env: [], headers: [], unattended: false } };
  renderMcp();
  const n = $("st-mcp").querySelector('[data-smc-key="a:text"]');
  if (n) n.focus();
}
function mcpAddClose() {
  mcpAddDraft = null;
  setMcpMsg(null); // (Stage 3.7r) the parse's "found N servers" (or its error) goes with the card it was about
  renderMcp();
  $("smc-add-btn").focus();
}
function mcpRenderAdd() {
  const box = $("smc-add");
  const a = mcpAddDraft;
  box.hidden = !a;
  if (!a) { box.replaceChildren(); return; }
  const kids = [];
  const head = el("div", "smc-card-head");
  head.append(el("h4", "card-title", t("mcp.addTitle")), el("span", "smc-spacer"),
    mcpSeg("a:mode", t("mcp.addMode"), [["paste", t("mcp.addPaste")], ["direct", t("mcp.addDirect")]], a.mode, (v) => { a.mode = v; renderMcp(); }));
  kids.push(head);
  if (a.mode === "paste") kids.push(...mcpAddPaste(a));
  else kids.push(mcpAddDirect(a));
  const act = el("div", "smc-actions");
  const can = a.mode === "direct" ? !!(a.direct.name.trim() && (a.direct.transport === "stdio" ? a.direct.line.trim() : a.direct.url.trim()))
    : !!(a.parsed && a.parsed.text === a.text && a.parsed.cands.some((c, i) => a.parsed.picks[i].pick && !c.issues.length));
  act.append(el("span", "smc-spacer"), mcpBtn("a:cancel", t("mcp.cancel"), "btn-ghost", mcpAddClose), mcpBtn("a:ok", t("mcp.addOk"), "btn-primary", mcpAddSubmit, { disabled: !can }));
  kids.push(act);
  box.replaceChildren(...kids);
}
function mcpAddScopeField(a) {
  const options = [{ value: "", label: t("mcp.scope.global"), hint: t("mcp.scope.allProjects"), icon: "globe" }];
  if (projects.length) options.push({ sep: true }, { caption: t("mcp.scope.projects") });
  for (const p of projects) options.push({ value: p.id, label: projectLabel(p), hint: p.path ? displayPath(p.path) : "", icon: "folder" });
  const value = a.scope && projects.some((p) => p.id === a.scope) ? a.scope : "";
  return mcpField(t("mcp.scopeLabel"), mcpSelect({ key: "a:scope", name: t("mcp.scopeLabel"), options, value, onPick: (v) => { a.scope = v; a.dirty = true; if (a.parsed) a.parsed = null; renderMcp(); } }));
}
function mcpAddPaste(a) {
  const out = [];
  const f = el("div", "field");
  const lab = el("label", "field-label", t("mcp.pasteLabel"));
  lab.htmlFor = "smc-paste";
  const wrap = el("div", "smc-paste");
  const bar = el("div", "smc-paste-bar");
  const parsedNow = !!(a.parsed && a.parsed.text === a.text);
  bar.append(el("span", "smc-paste-hint", t("mcp.pasteHint")), el("span", "smc-spacer"),
    mcpBtn("a:parse", t(parsedNow ? "mcp.parsed" : "mcp.parse"), "btn-ghost", mcpAddParse, { icon: parsedNow ? "check" : "search", disabled: !a.text.trim() }));
  const ta = el("textarea", "smc-paste-text smc-mono");
  ta.id = "smc-paste";
  ta.rows = 7;
  ta.spellcheck = false;
  ta.autocomplete = "off";
  ta.dataset.smcKey = "a:text";
  ta.value = a.text;
  ta.disabled = mcpBusy;
  ta.placeholder = t("mcp.pastePlaceholder");
  ta.oninput = () => { a.text = ta.value; a.dirty = true; const p = $("st-mcp").querySelector('[data-smc-key="a:parse"]'); if (p) p.disabled = !ta.value.trim(); };
  ta.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); void mcpAddParse(); } };
  wrap.append(bar, ta);
  f.append(lab, wrap, el("p", "field-hint", t("mcp.pasteMoves")));
  out.push(f);
  if (a.parsed) out.push(mcpAddResult(a));
  return out;
}
/** Parse: the secret values move into the form's fields (and out of the box); the server reads the rest. */
async function mcpAddParse() {
  const a = mcpAddDraft;
  if (!a || mcpBusy || !a.text.trim()) return;
  const ps = mcpPastedSecrets(a.text);
  a.dirty = true;
  // (the box keeps what was pasted until the server answers: a refusal or a dropped connection loses no secret)
  const pid = a.scope && projects.some((p) => p.id === a.scope) ? a.scope : "";
  const r = await mcpChange("/api/mcp/import", "POST", { text: ps.text, scope: pid ? "project" : "global", ...(pid ? { projectId: pid } : {}), apply: false }, null, { noReload: true, keepDraft: true });
  if (!r || mcpAddDraft !== a) return;
  a.text = ps.text;
  const cands = Array.isArray(r.candidates) ? r.candidates : [];
  a.parsed = {
    text: ps.text, cands,
    picks: cands.map((c, i) => {
      const m = ps.moved[i] || { env: {}, headers: {} };
      return { pick: !(c.issues || []).length, name: String(c.name || ""), version: c.launch && c.launch.version ? c.launch.version : "", env: { ...m.env }, headers: { ...m.headers }, bearer: m.bearer || "", unattended: false, allowInstallScripts: false, allowBuild: false };
    }),
  };
  // (Stage 3.7r) nothing that can be added: a warning, not a green "found" (the issues are under each candidate)
  const blocked = cands.length && cands.every((c) => (c.issues || []).length);
  setMcpMsg(() => t(blocked ? "mcp.parsedBlocked" : "mcp.parsedN", { count: cands.length }), blocked ? "warn" : "ok");
  renderMcp();
  const n = $("st-mcp").querySelector('[data-smc-key="a:0:name"]');
  if (n) n.focus();
}
function mcpAddResult(a) {
  const box = el("div", "smc-result");
  const head = el("div", "smc-card-head");
  head.append(el("span", "smc-result-title", t("mcp.result")), mcpPill(t("mcp.resultN", { count: a.parsed.cands.length })));
  box.appendChild(head);
  if (a.parsed.cands.length !== 1) box.appendChild(mcpAddScopeField(a));
  a.parsed.cands.forEach((c, i) => box.appendChild(mcpCandidate(a, c, i)));
  return box;
}
const MCP_KIND_KEYS = { npm: "mcp.kind.npm", pypi: "mcp.kind.pypi", docker: "mcp.kind.docker", command: "mcp.kind.command" };
/** One parsed server: its name, kind, package and exact version, the values it needs, issues and warnings, the switches. */
function mcpCandidate(a, c, i) {
  const p = a.parsed.picks[i];
  const block = el("div", "smc-cand");
  const head = el("div", "smc-card-head");
  if (a.parsed.cands.length > 1) head.appendChild(mcpCheck(`a:${i}:pick`, t("mcp.pick", { name: c.name }), "", p.pick, (v) => { p.pick = v; renderMcp(); }, !!(c.issues && c.issues.length)));
  head.appendChild(mcpPill(c.transport === "http" ? t("mcp.tr.http") : t("mcp.tr.stdio")));
  if (c.launch) head.appendChild(mcpPill(t(MCP_KIND_KEYS[c.launch.kind] || "mcp.kind.command")));
  block.appendChild(head);
  const grid = el("div", "smc-grid");
  // (Stage 3.7r) the name's hint follows what is typed (no render: the caret stays): the tools' prefix, or that a server
  // here has that name already (the import then creates it under the name typed — values[<name>].name)
  const nameNote = () => { const n = (p.name.trim() || c.name); return mcpNameTaken(n, a.scope) ? [t("mcp.nameTaken"), "warn"] : [t("mcp.nameHint", { name: n.replace(/-/g, "_") }), ""]; };
  const [nt, nk] = nameNote();
  const nameF = mcpField(t("mcp.name"), mcpInput({ key: `a:${i}:name`, value: p.name, warn: nk === "warn", oninput: (v) => { p.name = v; mcpLiveHint(nameF, nameNote()); } }), nt, nk);
  grid.appendChild(nameF);
  if (a.parsed.cands.length === 1) grid.appendChild(mcpAddScopeField(a));
  if (c.launch) {
    const what = c.launch.kind === "docker" ? c.launch.image : c.launch.kind === "command" ? c.launch.display : c.launch.package;
    const ro = el("div", "smc-input smc-readonly smc-mono");
    ro.append(icon(c.launch.kind === "docker" ? "box" : c.launch.kind === "command" ? "terminal" : "box", "smc-input-icon"), el("code", "smc-ro-text", what || ""));
    grid.appendChild(mcpField(t(c.launch.kind === "command" ? "mcp.line" : "mcp.package"), ro));
    if (c.launch.kind === "npm" || c.launch.kind === "pypi") {
      // (Stage 3.7r) the warning follows the typed version (exact: gone), and [Find latest version] fills it from the
      // registry (one GET, as [Check for updates]); the confirm dialog still shows the version that is approved
      const kind = c.launch.kind;
      const verNote = () => (mcpVersionExact(kind, p.version) ? [t("mcp.versionHint"), ""] : [t("mcp.versionNeeded"), "warn"]);
      const [vt, vk] = verNote();
      const row = el("div", "smc-inline");
      row.append(mcpInput({ key: `a:${i}:version`, value: p.version, mono: true, warn: vk === "warn", placeholder: "1.2.3", label: t("mcp.version"), oninput: (v) => { p.version = v; mcpLiveHint(verF, verNote()); } }),
        mcpBtn(`a:${i}:latest`, t("mcp.findLatest"), "btn-ghost", () => mcpFindLatest(a, c, i), { icon: "search" }));
      const verF = mcpField(t("mcp.version"), row, vt, vk);
      grid.appendChild(verF);
    }
  } else if (c.origin) {
    const ro = el("div", "smc-input smc-readonly smc-mono");
    ro.append(icon("globe", "smc-input-icon"), el("code", "smc-ro-text", c.origin));
    grid.appendChild(mcpField(t("mcp.url"), ro));
  }
  for (const e of c.env || []) {
    if (!e.secret) continue;
    const has = !!p.env[e.name];
    grid.appendChild(mcpField(e.name, mcpInput({ key: `a:${i}:env:${e.name}`, value: p.env[e.name] || "", secret: true, lead: "key", warn: !e.set && !has, placeholder: e.set ? t("mcp.secretFromText") : t("mcp.secretNeeded"), oninput: (v) => { p.env[e.name] = v; } }), t(!e.set && !has ? "mcp.secretNeededHint" : "mcp.secretOnce"), !e.set && !has ? "warn" : "", true));
  }
  if (c.bearer) grid.appendChild(mcpField(t("mcp.bearer"), mcpInput({ key: `a:${i}:bearer`, value: p.bearer, secret: true, lead: "key", warn: !c.bearer.set && !p.bearer, placeholder: c.bearer.set ? t("mcp.secretFromText") : t("mcp.secretNeeded"), oninput: (v) => { p.bearer = v; } }), t("mcp.secretOnce")));
  for (const h of c.headers || []) {
    grid.appendChild(mcpField(h.name, mcpInput({ key: `a:${i}:h:${h.name}`, value: p.headers[h.name] || "", secret: true, lead: "key", warn: !h.set && !p.headers[h.name], placeholder: h.set ? t("mcp.secretFromText") : t("mcp.secretNeeded"), oninput: (v) => { p.headers[h.name] = v; } }), t("mcp.secretOnce"), "", true));
  }
  grid.appendChild(mcpField(t("mcp.unattended"), mcpSeg(`a:${i}:unatt`, t("mcp.unattended"), [[false, t("mcp.unattendedNo")], [true, t("mcp.unattendedYes")]], p.unattended, (v) => { p.unattended = v; renderMcp(); }), t("mcp.unattendedHint")));
  block.appendChild(grid);
  if (c.launch && (c.launch.kind === "npm" || c.launch.kind === "pypi")) {
    const checks = el("div", "smc-checks");
    if (c.launch.kind === "npm") checks.appendChild(mcpCheck(`a:${i}:scripts`, t("mcp.opt.allowInstallScripts"), t("mcp.opt.allowInstallScriptsHint"), p.allowInstallScripts, (v) => { p.allowInstallScripts = v; }));
    if (c.launch.kind === "pypi") checks.appendChild(mcpCheck(`a:${i}:build`, t("mcp.opt.allowBuild"), t("mcp.opt.allowBuildHint"), p.allowBuild, (v) => { p.allowBuild = v; }));
    block.appendChild(checks);
  }
  for (const is of c.issues || []) block.appendChild(el("p", "pv-banner error", requestErrorText(is.code, is.code, is.params)));
  for (const w of c.warnings || []) block.appendChild(el("p", "field-hint smc-cand-warn", t(`mcp.importWarn.${["shell_syntax", "legacy_sse", "relative_script"].includes(w) ? w : "other"}`)));
  if (c.transport === "stdio") block.appendChild(el("p", "field-hint smc-cand-note", t("mcp.hostNote")));
  return block;
}
/** (Stage 3.7r) Whether a server in `pid`'s scope ("": global) has `name` (the list this tab holds; unknown: no). */
function mcpNameTaken(name, pid) {
  const scope = pid && projects.some((p) => p.id === pid) ? pid : "";
  return !!(mcpData && mcpData.servers.some((s) => s.name === name && (scope ? s.scope === "project" && s.projectId === scope : s.scope === "global")));
}
/** A field's hint and warning border set in place while typing ([text, kind]): no render, so the caret stays. */
function mcpLiveHint(field, [text, kind]) {
  const kids = field.childNodes || [];
  const hint = [...kids].find((n) => n.nodeName === "P" && /\bfield-hint\b/.test(n.className || ""));
  if (hint) { hint.textContent = text; hint.className = `field-hint${kind ? ` smc-hint-${kind}` : ""}`; }
  const box = [...kids].map((n) => (/\bsmc-input\b/.test(n.className || "") ? n : [...(n.childNodes || [])].find((x) => /\bsmc-input\b/.test(x.className || "")))).find(Boolean);
  if (box) box.className = `${box.className.replace(/\s*\bsmc-input-warn\b/g, "")}${kind === "warn" ? " smc-input-warn" : ""}`;
}
/** [Find latest version] (Stage 3.7r): POST /api/mcp/latest {kind, package}, the exact version into the field. */
async function mcpFindLatest(a, c, i) {
  const p = a.parsed && a.parsed.picks[i];
  if (!p || !c.launch || !c.launch.package) return;
  const r = await mcpChange("/api/mcp/latest", "POST", { kind: c.launch.kind, package: c.launch.package }, null, { noReload: true, keepDraft: true });
  if (!r || mcpAddDraft !== a || typeof r.latest !== "string") return;
  p.version = r.latest;
  a.dirty = true;
  setMcpMsg(() => t("mcp.latestFilled", { version: r.latest }), "ok");
  renderMcp();
}
function mcpAddDirect(a) {
  const x = a.direct;
  const box = el("div", "smc-result");
  const grid = el("div", "smc-grid");
  grid.appendChild(mcpField(t("mcp.transport"), mcpSeg("a:tr", t("mcp.transport"), [["stdio", t("mcp.tr.stdio")], ["http", t("mcp.tr.http")]], x.transport, (v) => { x.transport = v; a.dirty = true; renderMcp(); })));
  grid.appendChild(mcpAddScopeField(a));
  grid.appendChild(mcpField(t("mcp.name"), mcpInput({ key: "a:d:name", value: x.name, placeholder: "github", oninput: (v) => { x.name = v; a.dirty = true; mcpAddCan(); } }), t("mcp.nameRule")));
  if (x.transport === "stdio") {
    // (Stage 3.7r) a refused line is said under it (and the field marked), where the person looks; typing clears it
    const lineErr = x.err ? requestErrorText(x.err.code, x.err.code, x.err.params) : "";
    const lineF = mcpWide(mcpField(t("mcp.line"), mcpInput({ key: "a:d:line", value: x.line, mono: true, lead: "terminal", placeholder: "npx -y @scope/server@1.2.3", warn: !!x.err, invalid: !!x.err,
      oninput: (v) => { x.line = v; a.dirty = true; mcpAddCan(); if (x.err) { x.err = null; mcpLiveHint(lineF, [t("mcp.lineExact"), ""]); const n = lineF.querySelector && lineF.querySelector("input"); if (n) n.removeAttribute("aria-invalid"); } } }), lineErr || t("mcp.lineExact"), lineErr ? "error" : ""));
    grid.appendChild(lineF);
  } else {
    grid.appendChild(mcpWide(mcpField(t("mcp.url"), mcpInput({ key: "a:d:url", value: x.url, mono: true, lead: "globe", placeholder: "https://example.com/mcp", oninput: (v) => { x.url = v; a.dirty = true; mcpAddCan(); } }), t("mcp.urlSecret"))));
    grid.appendChild(mcpField(t("mcp.bearer"), mcpInput({ key: "a:d:bearer", value: x.bearer, secret: true, lead: "key", placeholder: t("mcp.optional"), oninput: (v) => { x.bearer = v; a.dirty = true; } })));
  }
  grid.appendChild(mcpField(t("mcp.unattended"), mcpSeg("a:d:unatt", t("mcp.unattended"), [[false, t("mcp.unattendedNo")], [true, t("mcp.unattendedYes")]], x.unattended, (v) => { x.unattended = v; renderMcp(); }), t("mcp.unattendedHint")));
  box.appendChild(grid);
  const rows = el("div", "smc-rows");
  rows.appendChild(el("span", "field-label", t(x.transport === "stdio" ? "mcp.env" : "mcp.headers")));
  const list = x.transport === "stdio" ? x.env : x.headers;
  list.forEach((e, i) => {
    const row = el("div", "smc-row");
    row.appendChild(mcpInput({ key: `a:d:${i}:name`, value: e.name, mono: true, label: t(x.transport === "stdio" ? "mcp.envName" : "mcp.headerName"), placeholder: x.transport === "stdio" ? "NAME" : "X-Api-Key", oninput: (v) => { e.name = v; } }));
    row.appendChild(mcpInput({ key: `a:d:${i}:value`, value: e.value, secret: e.secret !== false, mono: e.secret === false, label: t("mcp.envValue", { name: e.name.trim() || t(x.transport === "stdio" ? "mcp.envName" : "mcp.headerName") }), oninput: (v) => { e.value = v; } }));
    if (x.transport === "stdio") row.appendChild(mcpCheck(`a:d:${i}:secret`, t("mcp.secret"), "", e.secret !== false, (v) => { e.secret = v; renderMcp(); }));
    row.appendChild(mcpBtn(`a:d:${i}:remove`, t("mcp.remove"), "btn-ghost", () => { list.splice(i, 1); renderMcp(); }));
    rows.appendChild(row);
  });
  rows.appendChild(mcpBtn("a:d:add", t(x.transport === "stdio" ? "mcp.envAdd" : "mcp.headerAdd"), "btn-ghost", () => { list.push({ name: "", value: "", secret: true }); renderMcp(); }, { icon: "plus" }));
  box.appendChild(rows);
  if (x.transport === "stdio") box.appendChild(el("p", "field-hint smc-cand-note", t("mcp.hostNote")));
  return box;
}
/** Direct entry: the Add button follows what is typed (no render: the caret stays). */
function mcpAddCan() {
  const a = mcpAddDraft, b = $("st-mcp").querySelector('[data-smc-key="a:ok"]');
  if (!a || !b) return;
  const x = a.direct;
  b.disabled = mcpBusy || !(x.name.trim() && (x.transport === "stdio" ? x.line.trim() : x.url.trim()));
}
async function mcpAddSubmit() {
  const a = mcpAddDraft;
  if (!a || mcpBusy) return;
  const pid = a.scope && projects.some((p) => p.id === a.scope) ? a.scope : "";
  const where = { scope: pid ? "project" : "global", ...(pid ? { projectId: pid } : {}) };
  if (a.mode === "direct") {
    const x = a.direct;
    const body = { name: x.name.trim(), ...where, transport: x.transport, unattended: x.unattended };
    if (x.transport === "stdio") {
      body.stdio = { line: x.line.trim() };
      const env = x.env.filter((e) => e.name.trim()).map((e) => (e.secret === false ? { name: e.name.trim(), secret: false, value: e.value } : e.value ? { name: e.name.trim(), secret: true, value: e.value } : { name: e.name.trim(), secret: true }));
      if (env.length) body.stdio.env = env;
    } else {
      body.http = { url: x.url.trim(), auth: x.bearer ? "bearer" : "none", ...(x.bearer ? { bearer: x.bearer } : {}), headers: x.headers.filter((h) => h.name.trim()).map((h) => (h.value ? { name: h.name.trim(), value: h.value } : { name: h.name.trim() })) };
    }
    // (Stage 3.7r) "needs approval" only when the server says so (a public https server needs none)
    const LINE_CODES = ["mcp_version_needed", "mcp_unpinnable", "mcp_shell_syntax", "mcp_bad_command", "mcp_bad_args", "mcp_secret_in_args"];
    const r = await mcpChange("/api/mcp", "POST", body, (res) => t(res && res.server && res.server.approval && res.server.approval.state === "not_needed" ? "mcp.addedOff" : "mcp.added", { name: body.name }),
      { keepDraft: true, noReload: true, inline: x.transport === "stdio" });
    if (!r) {
      if (x.transport === "stdio" && LINE_CODES.includes(mcpFailCode)) {
        x.err = { code: mcpFailCode, params: mcpFailParams || {} };
        renderMcp();
        const n = $("st-mcp").querySelector('[data-smc-key="a:d:line"]');
        if (n) { n.focus(); if (n.scrollIntoView) n.scrollIntoView({ block: "nearest" }); }
      } else { const m = $("smc-msg"); if (m.scrollIntoView) m.scrollIntoView({ block: "nearest" }); }
      return;
    }
    mcpAddDraft = null;
    await mcpReloadFocus(r.server && r.server.id);
    return;
  }
  const parsed = a.parsed;
  if (!parsed) return;
  const pick = [], values = {}, after = [];
  parsed.cands.forEach((c, i) => {
    const p = parsed.picks[i];
    if (!p.pick || (c.issues && c.issues.length)) return;
    pick.push(c.name);
    const v = {};
    // (Stage 3.7r) the name typed goes with the create (values[<text's name>].name): a text name taken here is no refusal
    const name = p.name.trim() || c.name;
    if (name !== c.name) v.name = name;
    const env = Object.fromEntries(Object.entries(p.env).filter(([, x]) => x));
    if (Object.keys(env).length) v.env = env;
    const headers = Object.fromEntries(Object.entries(p.headers).filter(([, x]) => x));
    if (Object.keys(headers).length) v.headers = headers;
    if (p.bearer) v.bearer = p.bearer;
    if (p.version && c.launch && (c.launch.kind === "npm" || c.launch.kind === "pypi")) v.version = p.version.trim();
    values[c.name] = v;
    const fix = {};
    if (p.unattended) fix.unattended = true;
    if (p.allowInstallScripts || p.allowBuild) fix.stdio = { ...(p.allowInstallScripts ? { allowInstallScripts: true } : {}), ...(p.allowBuild ? { allowBuild: true } : {}) };
    after.push([name, fix]);
  });
  const r = await mcpChange("/api/mcp/import", "POST", { text: parsed.text, ...where, apply: true, pick, values }, null, { keepDraft: true, noReload: true });
  if (!r) return;
  const created = Array.isArray(r.created) ? r.created : [];
  const skipped = Array.isArray(r.skipped) ? r.skipped : [];
  // the unattended switch and opt-ins the form changed: an edit of each created server (by its name, the one typed);
  // a failed one leaves its error line, and the list still loads with the new servers
  let firstId = created[0] && created[0].id, editFailed = false;
  for (const [name, fix] of after) {
    const s = created.find((x) => x && x.name === name);
    if (!s || !Object.keys(fix).length) continue;
    const e = await mcpChange(`/api/mcp/${encodeURIComponent(s.id)}`, "POST", { rev: s.rev, ...fix }, null, { keepDraft: true, noReload: true });
    if (!e) editFailed = true;
  }
  mcpAddDraft = skipped.length && !created.length ? a : null;
  // (Stage 3.7r) "needs approval" only when one of them does (a public https server needs none)
  const needAp = created.filter((x) => x && x.approval && x.approval.state !== "not_needed").length;
  if (!editFailed) setMcpMsg(skipped.length ? () => t("mcp.addedSkipped", { count: created.length, skipped: skipped.map((x) => `${x.name}: ${requestErrorText(x.code, x.code, x.params)}`).join("; ") }) : () => t(needAp || !created.length ? "mcp.addedN" : "mcp.addedNOff", { count: created.length }), skipped.length ? "warn" : "ok");
  await mcpReloadFocus(firstId);
}
/** After an add: the list again, the new server's first button focused. */
async function mcpReloadFocus(id) {
  await mcpFetch();
  const card = id && $("smc-list").querySelector(`[data-mcp-id="${CSS.escape(id)}"]`);
  const b = card && card.querySelector("button:not([disabled])");
  (b || $("smc-add-btn")).focus();
}

// ---- requests
/**
 * One change, then the list again. `done(answer)`: the line it leaves (null: none). Returns the answer (undefined: it
 * failed; mcpFailCode and mcpFailParams say why). opts.keepDraft: an open edit's draft stays (the caller decides);
 * opts.noReload: no GET after; opts.inline: a refusal is shown by the caller next to its field (no scroll to the line).
 */
async function mcpChange(path, method, body, done, opts = {}) {
  mcpBusy = true;
  mcpSeq++;
  renderMcp();
  let r;
  mcpFailCode = "";
  mcpFailParams = null;
  let failed = false;
  try {
    r = await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const answer = r;
    if (done) setMcpMsg(() => done(answer), "ok"); // (Stage 3.7r: `done` may read the answer)
  } catch (err) {
    r = undefined;
    mcpFailCode = err.code || "";
    mcpFailParams = err.params && typeof err.params === "object" ? err.params : null;
    if (!(err.message === "unauthorized" && !err.code)) { setMcpMsg(mcpFailed(err), "error"); failed = !opts.inline; }
  }
  mcpBusy = false;
  // a change to the server being edited (from its ⋯ part, another tab's delete) ends that edit; others keep it
  if (!opts.keepDraft && mcpDraft && path.includes(`/${encodeURIComponent(mcpDraft.id)}`)) mcpDraft = null;
  if (r !== undefined && !opts.noReload) await mcpFetch();
  else renderMcp();
  if (r === undefined && mcpFailCode === "no_such_mcp" && !opts.noReload) void mcpFetch();
  // (Stage 3.7r) the line at the tab's top may be out of view (a long form scrolled to its button): brought into view
  // (opts.inline: the caller says it next to the field instead)
  const m = $("smc-msg");
  if (failed && m.scrollIntoView) m.scrollIntoView({ block: "nearest" });
  return r;
}
async function loadMcp() {
  if (mcpBusy || mcpDraft || mcpAddDraft?.dirty) return;
  await mcpFetch();
}
/** GET the list now (after a change of this tab's own, or a switch of view: a draft and the add card are drawn again from what they hold). */
async function mcpFetch() {
  const seq = ++mcpSeq;
  const pid = mcpScopeNow();
  try {
    const r = await api(`/api/mcp${pid ? `?project=${encodeURIComponent(pid)}` : ""}`);
    if (seq !== mcpSeq) return;
    mcpData = mcpView(r);
    mcpLoadFailed = false;
  } catch (err) {
    if (err.message === "unauthorized" || seq !== mcpSeq) return;
    mcpLoadFailed = true;
    mcpData = null;
  }
  renderMcp();
  mcpReloadOpenLogs(); // (Stage 3.7r) after a change, a test, an install or a reload: the open log boxes too
}
App.settingsPane("mcp", { load: loadMcp }); // (a catch-up on focus too: nothing while something is typed or in flight)
/**
 * Approve (both auth modes, also on a phone): the spec the server hashes, shown field by field in #confirm; [OK] sends
 * the hash the dialog got. Changed meanwhile (409 mcp_approval_stale): the dialog opens again on the new spec.
 * `thenOn`: the server is turned on after (the card's "Approve and turn on").
 */
async function mcpApprove(s, thenOn) {
  if (mcpBusy) return;
  const id = encodeURIComponent(s.id);
  for (let tries = 0; tries < 3; tries++) {
    let info;
    try { info = await api(`/api/mcp/${id}/approve`); } catch (err) { if (!(err.message === "unauthorized" && !err.code)) setMcpMsg(mcpFailed(err), "error"); return; }
    if (!info || typeof info.hash !== "string") return;
    const needed = !(info.notes && info.notes.needed === false);
    if (needed) {
      const yes = await confirmDanger({
        title: () => t(s.transport === "http" ? "mcp.ap.titleRemote" : "mcp.ap.title", { name: s.name }),
        body: () => mcpApprovalBody(info.spec, info.notes, info.hash),
        ok: () => t(thenOn ? "mcp.ap.okOn" : "mcp.ap.ok"),
        cancel: () => t("mcp.cancel"),
      });
      if (!yes) return;
      const r = await mcpChange(`/api/mcp/${id}/approve`, "POST", { hash: info.hash }, () => t("mcp.ap.done", { name: s.name }), { noReload: thenOn });
      if (!r && mcpFailCode === "mcp_approval_stale") { setMcpMsg(() => t("mcp.ap.stale"), "warn"); continue; }
      if (!r) return;
    }
    if (thenOn) await mcpChange(`/api/mcp/${id}/enable`, "POST", { on: true }, () => t("mcp.ap.doneOn", { name: s.name }));
    const b = $("st-mcp").querySelector(`[data-mcp-id="${CSS.escape(s.id)}"] button:not([disabled])`);
    if (b) b.focus();
    return;
  }
}
/**
 * Accept an outside change to the config files: the dialog lists every server on disk (the whole list, GET /api/mcp
 * with no project: a project's view shows only some, while the ack clears every approval); every approval goes.
 */
async function mcpAck(again) {
  if (mcpBusy || !mcpData || !mcpData.configChanged) return;
  let all;
  try { all = mcpView(await api("/api/mcp")); } catch (err) { if (!(err.message === "unauthorized" && !err.code)) setMcpMsg(mcpFailed(err), "error"); return; }
  if (!all.configChanged) { await mcpFetch(); return; }
  const at = all.configChanged.at;
  const yes = await confirmDanger({ title: () => t("mcp.ack.title"), body: () => mcpAckBody(all), ok: () => t("mcp.accept"), cancel: () => t("mcp.cancel") });
  if (!yes) return;
  const r = await mcpChange("/api/mcp/ack", "POST", { at }, () => t("mcp.ack.done"));
  if (r) { if (mcpShown()) renderMcp(); return; }
  // changed again meanwhile: the list as it is now, and the dialog once more on it
  if (mcpFailCode === "mcp_approval_stale") { await mcpFetch(); setMcpMsg(() => t("mcp.ack.stale"), "warn"); if (!again) await mcpAck(true); }
}
/** Revoke an approval: the card then says "needs approval" (the server's "needed": the record is gone, nothing changed). */
async function mcpRevoke(s) {
  const r = await mcpChange(`/api/mcp/${encodeURIComponent(s.id)}/approve`, "POST", { hash: null }, () => t("mcp.revoked", { name: s.name }), { noReload: true });
  if (!r) return;
  await mcpFetch();
}
async function mcpDelete(s) {
  const yes = await confirmDanger({ title: () => t("mcp.deleteTitle", { name: s.name }), body: () => [["", t(s.launch && s.launch.kind !== "command" ? "mcp.deleteBodyPkg" : "mcp.deleteBody")]], ok: () => t("mcp.delete"), cancel: () => t("mcp.cancel") });
  if (!yes) return;
  mcpOpen.delete(s.id);
  const r = await mcpChange(`/api/mcp/${encodeURIComponent(s.id)}`, "DELETE", null, () => t("mcp.deleted", { name: s.name }));
  if (r) mcpLogs.delete(s.id);
  const b = $("smc-list").querySelector(".smc-card button:not([disabled])");
  (b || $("smc-add-btn")).focus();
}
async function mcpInstall(s) {
  const yes = await confirmDanger({
    title: () => t("mcp.installTitle", { name: s.name }),
    body: () => [["cf-warn", t("mcp.installHost")], ["", s.launch ? s.launch.display : ""], ["cf-note", t("mcp.installNote")]],
    ok: () => t("mcp.install"), cancel: () => t("mcp.cancel"),
  });
  if (!yes) return;
  await mcpChange(`/api/mcp/${encodeURIComponent(s.id)}/install`, "POST", null, () => t("mcp.installStarted", { name: s.name }));
}
async function mcpCheckUpdate(s) {
  const r = await mcpChange(`/api/mcp/${encodeURIComponent(s.id)}/check`, "POST", null, null);
  if (r) setMcpMsg(() => (r.latest ? (r.latest === (s.launch && s.launch.version) ? t("mcp.inst.upToDate") : t("mcp.inst.latest", { version: String(r.latest) })) : t("mcp.inst.checkFailed")), r.latest ? "ok" : "warn");
}
async function mcpUpdate(s, version) {
  await mcpChange(`/api/mcp/${encodeURIComponent(s.id)}/update`, "POST", { version }, () => t("mcp.updated", { name: s.name, version }));
}
async function mcpSeqBump(s, verb) {
  await mcpChange(`/api/mcp/${encodeURIComponent(s.id)}/${verb}`, "POST", null, () => t(verb === "trust" ? "mcp.trusted" : "mcp.reinstalled", { name: s.name }));
}
async function mcpTest(s) {
  const pid = mcpScopeNow();
  const r = await mcpChange(`/api/mcp/${encodeURIComponent(s.id)}/test${pid ? `?project=${encodeURIComponent(pid)}` : ""}`, "POST", null, null);
  if (r) setMcpMsg(() => t(r.ok ? "mcp.testOk" : "mcp.testFailed", { count: Array.isArray(r.tools) ? r.tools.length : 0, ms: Number(r.ms) || 0 }), r.ok ? "ok" : "error");
}
async function mcpRun(s, verb) {
  const pid = mcpScopeNow();
  await mcpChange(`/api/mcp/${encodeURIComponent(s.id)}/${verb}${pid ? `?project=${encodeURIComponent(pid)}` : ""}`, "POST", null, () => t(verb === "stop" ? "mcp.stopped" : verb === "restart" ? "mcp.restarted" : "mcp.started", { name: s.name }));
}
async function mcpRescan() {
  const r = await mcpChange("/api/mcp/runtimes", "POST", { rescan: true }, null);
  if (r) setMcpMsg(() => (Array.isArray(r.changed) && r.changed.length ? t("mcp.rt.changed", { count: r.changed.length }) : t("mcp.rt.same")), r.changed && r.changed.length ? "warn" : "ok");
}
/** The project header's "MCP" (headMenu 27): that project's view. */
function openMcp(pid) {
  if (pid && pid !== mcpScope) { mcpScope = pid; try { localStorage.setItem("piayn.mcp.scope", pid); } catch {} mcpData = null; mcpDraft = null; }
  setMcpMsg(null);
  openSettings("mcp");
}
$("smc-add-btn").onclick = mcpAddOpen;
App.on("headMenu", (menu, p) => menu.item({ act: "mcp", icon: "server", label: "mcp.open", run: (p) => openMcp(p.id) }), 27);
function mcpRelocalized() { if (mcpShown()) renderMcp(); }
App.on("relocalize", mcpRelocalized, 287);
/**
 * `event: mcp` {rev, boot, config, instances, install}: a config change (or one missed) loads the list again when the
 * tab shows (else its next showing does); an instance event updates the cards' states in place, with no request.
 */
function onMcpEvent(ev) {
  if (!mcpData) return;
  const m = mcpMerge(mcpData, ev.data);
  if (m.reload) { if (mcpShown()) void loadMcp(); return; }
  if (m.view === mcpData) return;
  // (Stage 3.7r) a server whose install or instance state changed: its open log box loads again (not on every event)
  const sig = (s) => `${s.install.state}|${s.instances.map((i) => `${i.project}:${i.state}`).join(",")}`;
  const moved = m.view.servers.filter((s) => { const was = mcpData.servers.find((x) => x.id === s.id); return !was || sig(was) !== sig(s); }).map((s) => s.id);
  mcpData = m.view;
  if (mcpShown()) { renderMcp(); if (moved.length) mcpReloadOpenLogs(moved); }
}
App.onSse("mcp", onMcpEvent, { stream: "both", order: 77 }); // a server's config or state changed (Stage 3.7h)
/** `event: extensions`: the "mcp" switch turned on or off: the banner and every status follow (a GET when the tab shows). */
function onMcpSwitch(ev) {
  if (!mcpData) return;
  let body;
  try { body = JSON.parse(ev.data); } catch { return; }
  const row = body && Array.isArray(body.extensions) ? body.extensions.find((x) => x && x.id === "mcp") : null;
  if (!row || typeof row.on !== "boolean" || row.on === mcpData.enabled) return;
  mcpData = { ...mcpData, enabled: row.on };
  if (mcpShown()) void loadMcp();
}
App.onSse("extensions", onMcpSwitch, { stream: "both", order: 87 }); // the "mcp" switch (Stage 3.7h)
/** A stream (re)opened: an event sent while it was down is not replayed, so the tab, when it shows, loads again (only then). */
function onMcpStreamOpen() { if (mcpShown()) void loadMcp(); }
App.onSse("open", onMcpStreamOpen, { stream: "both", order: 97 }); // a stream (re)opened (Stage 3.7h)

// ---- a session's MCP tool cards (Stage 3.7i, D142; design §6.2 "the session view", the ToolCard board) -------------------------
/**
 * The "toolCard" hook (fillTool, after it rebuilt the card's summary): an MCP call — item.mcp, which the server takes from
 * the project's tool index from the call's start (Stage 3.7m: McpTools.cardOf, so a running, guard-blocked, stopped or
 * interrupted call has it too) and then from the result's details when they carry one (src/mcp/tools.ts mcpCardOf),
 * never parsed from the tool's name — shows the server icon, the server's own tool name as the verb, and
 * after it the badge "MCP · <server> · host" (a stdio server, on this computer) or "MCP · <server>" (HTTP), its sentence
 * as the title. A call with no item.mcp (no index entry and no details) keeps fillTool's icon and name, and only the
 * verb's layout class is added for a name starting mcp__ (layout only, nothing claimed from the name: a long namespaced
 * name gives way with an ellipsis instead of pushing the status off a phone's card). Text only (the names are the server's).
 */
function mcpToolCard(n, item) {
  const s = n.querySelector("summary");
  if (!s) return;
  const verb = s.querySelector(".verb");
  if (verb && typeof item?.name === "string" && item.name.startsWith("mcp__")) verb.classList.add("smc-tc-verb");
  const b = mcpToolBadge(item);
  if (!b || s.querySelector(".smc-tc")) return;
  const ti = s.querySelector(".ti");
  if (ti) ti.replaceWith(icon("server", "ti"));
  if (verb && b.tool) { verb.textContent = b.tool; verb.classList.add("smc-tc-verb"); verb.title = b.tool; }
  // the head ("MCP · <server>") gives way with an ellipsis, the tail ("· host") never (css.d/mcp.css)
  const pill = el("span", "pill smc-tc");
  pill.append(el("span", "smc-tc-a", b.head));
  if (b.tail) pill.append(el("span", "smc-tc-b", b.tail));
  pill.title = b.title;
  pill.dataset.host = b.host ? "1" : "0";
  const at = verb || s.querySelector(".ti");
  if (at) at.after(pill); else s.prepend(pill);
}
App.on("toolCard", mcpToolCard, 57);
