// ---- Agent definitions (Stage 3.9l, D174; the wiki's mockup "agent-defs") ----------------------------------------
// Settings > Agent definitions: the subagents and team members the user defines ahead, in the view the scope picker
// chooses (global: $PIAYN_HOME/agents; a project: its .piayn/agents, with the global ones it does not shadow below,
// each with "Copy to the project"). A list of cards (name, description, model, thinking, tools, who may start it,
// what it locks), or one definition's editor (name, description, model from the owner's allowed list or the caller's,
// thinking lowest first and only the model's levels, tools, who may start it, what a call may not replace, the
// instructions, the file as it will be written); a sticky bar with Delete / Cancel / Save. GET / PUT / DELETE
// /api/agents (src/features/agent-defs.ts); `event: agents {scope}` (a save or delete anywhere) reloads the view.
// The composer's @ list (hook "mentionItems"): the definitions the open session may call, above the files, at the
// start of the text only; a pick writes "@<name> ", and sending "@<name> <work>" starts it (the server, src/server.ts).
// The spawn cards (app.d/subagents.js) name the definition a child came from and what the call replaced; a person's
// call shows as their message ("agent-call" item) before its card.
const { agentDefsView, agentDraft, agentDefBody, agentDraftProblem, agentChips, agentMatches } = window.PiaynLib;
let agScope = null, agData = null, agLoadFailed = false, agEdit = null, agBusy = false, agMsg = null, agSeq = 0, agAllowed = null;

/** The view the tab opens on: the last one chosen, else the open session's project, else global. */
function agPickScope() {
  if (agScope && (agScope === "global" || projects.some((p) => p.id === agScope))) return agScope;
  let saved = "";
  try { saved = localStorage.getItem("piayn.agents.scope") || ""; } catch {}
  const cur = current ? currentProjectId() : "";
  agScope = saved && (saved === "global" || projects.some((p) => p.id === saved)) ? saved : cur && projects.some((p) => p.id === cur) ? cur : "global";
  return agScope;
}
function agSetScope(v) {
  agScope = v || "global";
  try { localStorage.setItem("piayn.agents.scope", agScope); } catch {}
  agData = null; agEdit = null; agMsg = null;
  renderAgents();
  void agFetch();
}
async function agFetch() {
  const seq = ++agSeq, scope = agPickScope();
  agLoadFailed = false;
  try {
    const r = await api(`/api/agents?scope=${encodeURIComponent(scope)}`);
    if (seq !== agSeq) return;
    agData = agentDefsView(r);
  } catch (err) {
    if (seq !== agSeq) return;
    agLoadFailed = true;
    agMsg = { fn: () => requestErrorText(err.code, err.message, err.params), kind: "error" };
  }
  if (agAllowed === null) {
    agAllowed = [];
    api("/api/settings/subagent-models").then((r) => { agAllowed = Array.isArray(r.subagentModels) ? r.subagentModels.filter((k) => typeof k === "string") : []; if (agEdit) renderAgents(); }, () => {});
  }
  if (!modelRows) loadModels().then(() => { if ($("st-agent-defs") && !$("st-agent-defs").hidden) renderAgents(); }, () => {});
  renderAgents();
}
App.settingsPane("agent-defs", { load: () => { agPickScope(); renderAgents(); return agFetch(); } });

const agRef = (key) => { const i = String(key).indexOf("/"); return i > 0 ? { provider: key.slice(0, i), modelId: key.slice(i + 1) } : null; };
const agModelLabel = (key) => { const r = agRef(key); return r ? modelRefLabel(r, modelRows) : key; };
const agBtn = (cls, iconName, label, onclick, key) => {
  const b = el("button", `btn ${cls}`);
  b.type = "button";
  if (iconName) b.appendChild(icon(iconName));
  b.appendChild(el("span", "", label));
  b.onclick = onclick;
  b.disabled = agBusy;
  if (key) b.dataset.uiKey = key;
  return b;
};
const agIconBtn = (iconName, label, onclick, key) => {
  const b = el("button", "icon-btn");
  b.type = "button";
  b.appendChild(icon(iconName));
  b.setAttribute("aria-label", label);
  b.title = label;
  b.onclick = onclick;
  b.disabled = agBusy;
  if (key) b.dataset.uiKey = key;
  return b;
};
function agChipNodes(d) {
  return agentChips(d).map(([kind, key, params]) => {
    const c = el("span", `ag-chip ag-chip-${kind}`);
    const ic = { model: "box", "model-parent": "box", ro: "lock", "ro-locked": "lock", all: "wrench", use: d.use.length === 2 ? "users" : "sparkle", lock: "lock" }[kind];
    if (ic) c.appendChild(icon(ic));
    c.appendChild(el("span", "", kind === "model" ? agModelLabel(params.model) : kind === "thinking" ? t(key, { level: thinkingLabel(params.level) }) : t(key, params)));
    if (kind === "model") c.title = params.model;
    return c;
  });
}

/** Re-renders the tab, the focus kept on the control it was on (data-ui-key). */
function renderAgents() {
  const col = $("sag-col");
  if (!col) return;
  const a = document.activeElement, key = a && col.contains(a) && a.dataset ? a.dataset.uiKey : "";
  if (agEdit) agRenderEditor(col); else agRenderList(col);
  if (key) { const n = col.querySelector(`[data-ui-key="${CSS.escape(key)}"]`); if (n && !n.disabled) n.focus(); }
}
App.on("relocalize", renderAgents, 249);

function agScopePicker() {
  const options = [{ value: "", label: t("agents.scope.global"), hint: t("agents.scope.globalHint"), icon: "globe" }];
  if (projects.length) options.push({ sep: true }, { caption: t("agents.scope.projects") });
  for (const p of projects) options.push({ value: p.id, label: projectLabel(p), hint: p.path ? displayPath(p.path) : "", icon: "folder" });
  return mcpSelect({ key: "ag-scope", label: t("agents.view"), options, value: agScope === "global" ? "" : agScope, onPick: (v) => agSetScope(v || "global") });
}
function agMsgNode() {
  const m = el("p", `pv-meta ${agMsg ? agMsg.kind || "" : ""}`.trim());
  m.setAttribute("role", "status");
  m.id = "sag-msg";
  m.hidden = !agMsg;
  if (agMsg) m.textContent = agMsg.fn();
  return m;
}
function agRenderList(col) {
  const scope = agPickScope();
  const head = el("div", "ag-head");
  const ht = el("div", "ag-head-text");
  ht.append(el("h3", "card-title", t("agents.title")), el("p", "field-hint", t("agents.lede")));
  head.append(ht, agScopePicker(), agBtn("btn-primary", "plus", t("agents.add"), () => agOpen(null, false), "ag-add"));
  const kids = [head];
  if (agData) {
    const where = el("p", "ag-where");
    where.append(icon("file"), el("code", "", agData.where), el("span", "", t(scope === "global" ? "agents.whereGlobal" : "agents.whereProject", { count: agData.defs.length })));
    kids.push(where);
  }
  kids.push(agMsgNode());
  if (!agData) { kids.push(el("p", "field-hint", t(agLoadFailed ? "agents.loadFailed" : "agents.loading"))); col.replaceChildren(...kids); return; }
  const list = el("div", "ag-list");
  if (!agData.defs.length) list.appendChild(el("p", "field-hint ag-empty", t(scope === "global" ? "agents.noneGlobal" : "agents.noneProject")));
  const shadows = new Set(agData.inherited.map((d) => d.name));
  for (const d of agData.defs) list.appendChild(agCard(d, { own: true, shadows: scope !== "global" && shadows.has(d.name) }));
  for (const b of agData.broken) {
    const c = el("article", "card st-card ag-card ag-broken");
    const h = el("div", "ag-card-head");
    h.append(icon("triangle-alert"), el("b", "ag-name", b.file), el("span", "badge badge-danger", t("agents.broken")));
    c.append(h, el("p", "ag-desc", b.error));
    list.appendChild(c);
  }
  if (agData.truncated) list.appendChild(el("p", "field-hint", t("agents.truncated")));
  kids.push(list);
  if (scope !== "global") {
    const sub = el("h4", "ag-sub", t("agents.inherited"));
    sub.appendChild(el("small", "", t("agents.inheritedHint")));
    kids.push(sub);
    const inh = el("div", "ag-list");
    if (!agData.inherited.length) inh.appendChild(el("p", "field-hint ag-empty", t("agents.noneGlobal")));
    for (const d of agData.inherited) inh.appendChild(agCard(d, { own: false }));
    kids.push(inh);
  }
  col.replaceChildren(...kids);
}
function agCard(d, { own, shadows }) {
  const c = el("article", `card st-card ag-card${own ? "" : " ag-inherited"}`);
  c.dataset.agent = d.name;
  const h = el("div", "ag-card-head");
  h.appendChild(el("b", "ag-name", d.name));
  if (shadows) h.appendChild(el("span", "badge badge-warning", t("agents.shadows", { name: d.name })));
  if (!own && d.shadowed) h.appendChild(el("span", "badge badge-muted", t("agents.shadowed")));
  h.appendChild(el("span", "grow"));
  if (own) {
    h.append(
      agBtn("btn-sm btn-outline", "pencil", t("agents.edit"), () => agOpen(d, false), `ag-edit:${d.name}`),
      agIconBtn("copy", t("agents.duplicate", { name: d.name }), () => agOpen(d, true), `ag-dup:${d.name}`),
      agIconBtn("trash", t("agents.deleteNamed", { name: d.name }), () => void agDelete(d.name), `ag-del:${d.name}`),
    );
  } else h.appendChild(agBtn("btn-sm btn-ghost", "copy", t("agents.copyToProject"), () => agOpen(d, true, true), `ag-copy:${d.name}`));
  const chips = el("div", "ag-chips");
  chips.append(...agChipNodes(d));
  c.append(h, el("p", "ag-desc", d.description), chips);
  return c;
}

/** Opens the editor: a new definition (d null), `d` itself, or a copy of it (`copy`; `fromGlobal`: into this project, its name kept). */
function agOpen(d, copy, fromGlobal) {
  const taken = (n) => agData && agData.defs.some((x) => x.name === n);
  agEdit = { was: d && !copy ? d.name : "", d: d ? (copy ? agentDraft(d, fromGlobal ? () => false : taken) : agentDraft(d)) : agentDraft(null), msg: null, fresh: !d || copy };
  agMsg = null;
  renderAgents();
  const first = $("sag-col").querySelector('[data-ui-key="ag-name"]');
  if (first) first.focus();
}
function agClose() {
  const was = agEdit && agEdit.was;
  agEdit = null;
  renderAgents();
  const back = was ? $("sag-col").querySelector(`[data-ui-key="ag-edit:${CSS.escape(was)}"]`) : $("sag-col").querySelector('[data-ui-key="ag-add"]');
  if (back) back.focus();
}
/** The file as it will be written (the server's formatDef, for the preview). */
function agFileText(d) {
  const b = agentDefBody(d);
  const lines = ["---", `name: ${b.name}`, `description: ${JSON.stringify(b.description)}`];
  if (b.model) lines.push(`model: ${b.model}`);
  if (b.thinking) lines.push(`thinking: ${b.thinking}`);
  if (b.toolset === "read-only") lines.push("toolset: read-only");
  lines.push(`use: [${b.use.join(", ")}]`);
  if (b.lock.length) lines.push(`lock: [${b.lock.join(", ")}]`);
  lines.push("---");
  const body = b.instructions.replace(/^\n+|\s+$/g, "");
  return `${lines.join("\n")}\n${body ? `${body}\n` : ""}`;
}
/** The levels the editor offers: the chosen model's (when it is known and reasons), else every level; lowest first. */
function agLevels(d) {
  const all = agData ? agData.levels : ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
  const r = d.model ? agRef(d.model) : null;
  const row = r && Array.isArray(modelRows) ? modelRows.find((m) => m.provider === r.provider && m.id === r.modelId) : null;
  const own = row && row.reasoning && Array.isArray(row.thinkingLevels) && row.thinkingLevels.length ? row.thinkingLevels : null;
  return own ? all.filter((l) => own.includes(l)) : all.filter((l) => l !== "max");
}
function agRenderEditor(col) {
  const e = agEdit, d = e.d;
  const path = el("code", "", `${agData ? agData.where : ""}/${d.name.trim() || "…"}.md`);
  const top = el("div", "ag-edit-top");
  const back = agBtn("btn-ghost btn-sm", "chevron", t("agents.title"), agClose, "ag-back");
  back.querySelector(".i").classList.add("ag-back");
  const where = el("span", "ag-path");
  where.append(icon("folder"), path);
  top.append(back, el("span", "grow"), where);
  const form = el("section", "card st-card ag-form");
  const field = (label, control, hint, cls = "field") => { const f = el("div", cls); f.append(el("span", "field-label", label), control); if (hint) f.appendChild(el("span", "field-hint", hint)); return f; };
  const grid = (...kids) => { const g = el("div", "ag-grid2"); g.append(...kids); return g; };
  const problem = el("p", "pv-meta error ag-problem");
  const save = agBtn("btn-primary", "", t("agents.save"), () => void agSave(), "ag-save");
  const syncProblem = () => {
    const p = agentDraftProblem(d);
    problem.hidden = !p && !e.msg;
    problem.textContent = p ? t(p) : e.msg ? e.msg() : "";
    save.disabled = agBusy || !!p;
  };
  const name = uiInput({ key: "ag-name", value: d.name, mono: true, label: t("agents.name"), oninput: (v) => { d.name = v; path.textContent = `${agData ? agData.where : ""}/${v.trim() || "…"}.md`; e.msg = null; syncProblem(); syncFile(); }, disabled: agBusy });
  const desc = uiInput({ key: "ag-desc", value: d.description, label: t("agents.description"), oninput: (v) => { d.description = v; e.msg = null; syncProblem(); syncFile(); }, disabled: agBusy });
  form.appendChild(grid(field(t("agents.name"), name, t("agents.nameHint")), field(t("agents.description"), desc, t("agents.descriptionHint"))));
  // model: the caller's, or one of the owner's allowed list (a saved one that is no longer allowed stays, marked)
  const keys = [...(agAllowed || [])];
  if (d.model && !keys.includes(d.model)) keys.push(d.model);
  const mopts = [{ value: "", label: t("agents.parentModel"), hint: t("agents.parentModelHint"), icon: "box" }];
  if (keys.length) mopts.push({ sep: true }, { caption: t("agents.allowedModels") });
  for (const k of keys) mopts.push({ value: k, label: agModelLabel(k), hint: (agAllowed || []).includes(k) ? k : t("agents.notAllowed", { model: k }), icon: "box" });
  const model = mcpSelect({ key: "ag-model", label: "", name: t("agents.model"), options: mopts, value: d.model, onPick: (v) => { d.model = v; if (d.thinking && !agLevels(d).includes(d.thinking)) d.thinking = ""; renderAgents(); }, disabled: agBusy });
  const tools = uiSeg("ag-toolset", t("agents.tools"), [["all", t("agents.allTools")], ["read-only", t("agents.readOnly")]], d.toolset, (v) => { d.toolset = v; renderAgents(); }, agBusy);
  form.appendChild(grid(field(t("agents.model"), model, t(keys.length ? "agents.modelHint" : "agents.modelHintNone")), field(t("agents.tools"), tools, t("agents.toolsHint"))));
  const levels = agLevels(d);
  const think = uiSeg("ag-thinking", t("agents.thinking"), [["", t("agents.sameAsParent")], ...levels.map((l) => [l, thinkingLabel(l)])], levels.includes(d.thinking) ? d.thinking : "", (v) => { d.thinking = v; renderAgents(); }, agBusy);
  think.classList.add("ag-think");
  form.appendChild(field(t("agents.thinking"), think, t("agents.thinkingHint")));
  const uses = el("div", "ag-checks");
  for (const u of ["subagent", "team"]) uses.appendChild(uiCheck(`ag-use:${u}`, t(`agents.use.${u}`), "", d.use.includes(u), (on) => { d.use = ["subagent", "team"].filter((x) => (x === u ? on : d.use.includes(x))); syncProblem(); syncFile(); }, agBusy));
  const locks = el("div", "ag-checks");
  for (const l of ["model", "thinking", "toolset", "instructions"]) locks.appendChild(uiCheck(`ag-lock:${l}`, t(`agents.lock.${l}`), "", d.lock.includes(l), (on) => { d.lock = ["model", "thinking", "toolset", "instructions"].filter((x) => (x === l ? on : d.lock.includes(x))); syncFile(); }, agBusy));
  form.appendChild(grid(field(t("agents.uses"), uses, ""), field(t("agents.locks"), locks, t("agents.locksHint"))));
  const count = el("span", "field-hint");
  const max = agData ? agData.limits.instructions : 32000;
  const ta = el("textarea", "ag-ta");
  ta.value = d.instructions;
  ta.spellcheck = false;
  ta.maxLength = max;
  ta.dataset.uiKey = "ag-instructions";
  ta.setAttribute("aria-label", t("agents.instructions"));
  ta.disabled = agBusy;
  const syncCount = () => { count.textContent = t("agents.chars", { n: d.instructions.length.toLocaleString(I18N.locale()) }); };
  ta.oninput = () => { d.instructions = ta.value; syncCount(); syncFile(); };
  syncCount();
  const lab = el("div", "ag-label-row");
  lab.append(el("span", "field-label", t("agents.instructions")), el("span", "grow"), count);
  const insField = el("div", "field");
  insField.append(lab, ta, el("span", "field-hint", t("agents.instructionsHint")));
  form.appendChild(insField);
  const file = el("details", "ag-file");
  const sum = el("summary");
  sum.append(icon("chevron"), el("span", "", t("agents.asFile")));
  const pre = el("pre", "ag-file-text");
  const syncFile = () => { pre.textContent = agFileText(d); };
  syncFile();
  file.append(sum, pre);
  if (e.fileOpen) file.open = true;
  file.addEventListener("toggle", () => { e.fileOpen = file.open; });
  form.appendChild(file);
  const bar = el("div", "ag-actions");
  if (!e.fresh) bar.appendChild(agBtn("btn-ghost", "trash", t("agents.delete"), () => void agDelete(e.was), "ag-delete"));
  bar.append(el("span", "grow"), agBtn("btn-outline", "", t("agents.cancel"), agClose, "ag-cancel"), save);
  syncProblem();
  col.replaceChildren(top, problem, form, bar);
}
async function agSave() {
  const e = agEdit;
  if (!e || agBusy || agentDraftProblem(e.d)) return;
  agBusy = true;
  renderAgents();
  try {
    const r = await api(`/api/agents?scope=${encodeURIComponent(agPickScope())}`, { method: "PUT", body: JSON.stringify({ def: agentDefBody(e.d), ...(e.was ? { was: e.was } : {}) }) });
    const name = r.def && r.def.name;
    agEdit = null;
    agMsg = { fn: () => t("agents.saved", { name }), kind: "" };
    agMentionCache.clear();
    await agFetch();
    const n = $("sag-col").querySelector(`[data-ui-key="ag-edit:${CSS.escape(name || "")}"]`);
    if (n) n.focus();
  } catch (err) {
    e.msg = () => requestErrorText(err.code, err.message, err.params);
  } finally { agBusy = false; renderAgents(); }
}
async function agDelete(name) {
  if (agBusy || !name) return;
  const where = agData ? agData.where : "";
  const yes = await confirmDanger({ title: () => t("agents.deleteTitle", { name }), body: () => [["", t("agents.deleteBody", { file: `${where}/${name}.md` })]], ok: () => t("agents.delete"), cancel: () => t("agents.cancel") });
  if (!yes) return;
  agBusy = true;
  renderAgents();
  try {
    await api(`/api/agents?scope=${encodeURIComponent(agPickScope())}&name=${encodeURIComponent(name)}`, { method: "DELETE" });
    agEdit = null;
    agMsg = { fn: () => t("agents.deleted", { name }), kind: "" };
    agMentionCache.clear();
    await agFetch();
  } catch (err) {
    agMsg = { fn: () => requestErrorText(err.code, err.message, err.params), kind: "error" };
  } finally { agBusy = false; renderAgents(); }
}
// a save or delete anywhere (another tab, another device): the open view reloads (not under an open editor: it keeps
// what is typed), and the @ lists ask again
function onAgentsEvent() {
  agMentionCache.clear();
  if (!$("st-agent-defs").hidden && !agEdit) void agFetch();
}
App.onSse("agents", onAgentsEvent, { stream: "both", order: 174 }); // a definition saved or deleted (Stage 3.9l)

// ---- the composer's @: the definitions the open session may call (GET /api/sessions/<id>/agents), above the files,
// only at the start of the text (the server starts "@<name> <work>" only there)
const AG_RECHECK_MS = 5000;
const agMentionCache = new Map(); // sid -> { list, at, loading, memo: Map(query -> items) }
function agMentionList(sid) {
  let c = agMentionCache.get(sid);
  if (c && (c.loading || Date.now() - c.at < AG_RECHECK_MS)) return c;
  const keep = c ? c.list : null;
  c = { list: keep, at: Date.now(), loading: true, memo: new Map() };
  agMentionCache.set(sid, c);
  api(`/api/sessions/${sid}/agents`).then((r) => {
    c.list = Array.isArray(r.agents) ? r.agents.filter((a) => a && typeof a.name === "string" && typeof a.description === "string") : [];
  }, () => { if (!c.list) c.list = []; }).finally(() => {
    c.loading = false; c.at = Date.now(); c.memo = new Map();
    if (mention && mention.sid === sid) updateMention();
  });
  return c;
}
function agMentionItems({ sid, m }) {
  if (!sid || m.start !== 0) return null;
  const c = agMentionList(sid);
  if (!c.list || !c.list.length) return null;
  const hit = c.memo.get(m.query);
  if (hit) return hit;
  const items = agentMatches(c.list, m.query).map((a) => ({
    key: `agent:${a.name}`, label: t("mention.agents"), written: `@${a.name}`,
    fill: (o) => {
      o.classList.add("ag-mn");
      o.append(icon("sparkle", "mn-icon ag-mn-icon"));
      const name = el("span", "mn-name");
      name.append(markedText(document, a.name, Array.from({ length: m.query.length }, (_, k) => a.at + k)));
      o.append(name, el("span", "cmd-desc ag-mn-desc", a.description), el("span", "cmd-kind", t(a.scope === "global" ? "agents.scope.global" : "agents.scope.project")));
      o.title = `@${a.name} · ${a.description}`;
    },
  }));
  c.memo.set(m.query, items);
  return items;
}
App.on("mentionItems", agMentionItems, 100);
App.on("sessionForget", (id) => agMentionCache.delete(String(id)), 76);

// ---- a person's "@<agent> <work>" in the transcript: their words (the name as a chip) before the spawn card
function fillAgentCall(n, item) {
  n.className = "msg-user ag-call";
  const b = el("div", "bubble");
  const text = String(item.text || ""), at = `@${item.agent}`;
  if (text.startsWith(at)) { b.append(el("span", "ag-at", at), document.createTextNode(text.slice(at.length))); }
  else b.textContent = text;
  n.replaceChildren(b);
}
App.itemType("agent-call", { fill: fillAgentCall });
