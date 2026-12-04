// (Stage 8.8w2, D432) What the first screen takes of mcp.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of mcp.ts (a chunk takes a module whole); mcp.ts
// imports these back and exports them as before.
import type { LibRoot } from "./core";
import { registerErrors, registerSettingsTab } from "./core";

let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
export const I18N = () => root.PiaynI18n;
export const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);
const ID = /^m[a-z0-9]{10}$/;
const PID = /^p[a-z0-9]{10}$/;
export const str = (x: any, d = "") => (typeof x === "string" ? x : d);
const strOrNull = (x: any) => (typeof x === "string" ? x : null);
export const num = (x: any, d = 0) => (typeof x === "number" && Number.isFinite(x) ? x : d);
const numOrNull = (x: any) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const bool = (x: any) => x === true;
export const strs = (x: any) => (Array.isArray(x) ? x.filter((s) => typeof s === "string") : []);
export const isObj = (x: any) => !!x && typeof x === "object" && !Array.isArray(x);
const oneOf = (x: any, list: any, d: any) => (list.includes(x) ? x : d);
export const WARNINGS = ["agent_writable_file", "docker_privileged", "docker_host_mount", "docker_socket", "docker_host_net", "cleartext", "shared_global", "shared_host"];
const CONFIG_STATES = ["switch_off", "disabled", "ssh_off", "no_host", "file_unusable", "config_changed", "needs_value", "needs_approval", "remote_unsupported", "unsafe_arg", "command_moved", "needs_install", "pin_changed", "ok"];
const HID = /^h[a-z0-9]{10}$/;
const INSTANCE_STATES = ["stopped", "starting", "ready", "stopping", "backoff", "broken", "installing", "install_failed", "error"];
export const LIMIT_KEYS = ["startSec", "callSec", "callMaxMin", "idleMin", "outputKiB"];
/** A secret reference ({name, set, short}): never a value. */
const ref = (r: any) => (isObj(r) && typeof r.name === "string" ? { name: r.name, set: bool(r.set), short: bool(r.short) } : null);
const refs = (x: any) => (Array.isArray(x) ? x.map(ref).filter(Boolean) : []);
/**
 * An instance error's params (Stage 3.7k: the code's own, GET only): finite numbers, booleans, strings of at most 100
 * (a docker image reference, `pull`: 400, as the server keeps it — Stage 3.7m).
 */
const PARAM_CHARS: Record<string, any> = { pull: 400 };
function paramsOf(p: any) {
  if (!isObj(p)) return {};
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(p)) {
    if (!/^\w{1,40}$/.test(k)) continue;
    if ((typeof v === "number" && Number.isFinite(v)) || typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = v.slice(0, Object.hasOwn(PARAM_CHARS, k) ? PARAM_CHARS[k] : 100);
  }
  return Object.keys(out).length ? { params: out } : {};
}
function instanceOf(i: any) {
  if (!isObj(i)) return null;
  const e = isObj(i.error) && typeof i.error.code === "string" ? { code: i.error.code, text: str(i.error.text), at: num(i.error.at), ...paramsOf(i.error.params) } : null;
  const info = isObj(i.serverInfo) ? { name: str(i.serverInfo.name), version: str(i.serverInfo.version), protocol: str(i.serverInfo.protocol) } : null;
  return {
    project: strOrNull(i.project), state: oneOf(i.state, INSTANCE_STATES, "stopped"), since: num(i.since), lastUsedAt: numOrNull(i.lastUsedAt),
    idleStopAt: numOrNull(i.idleStopAt), error: e, ...(typeof i.retryInSec === "number" ? { retryInSec: num(i.retryInSec) } : {}),
    serverInfo: info, stale: bool(i.stale), ...(typeof i.tools === "number" ? { tools: num(i.tools) } : {}),
    // (Stage 3.7m) an "error" row whose connection closed while it ran: the next use connects again
    ...(i.closed === true && i.state === "error" ? { closed: true } : {}),
  };
}
function toolOf(x: any) {
  if (!isObj(x) || typeof x.name !== "string") return null;
  const prev = isObj(x.previous) ? { description: str(x.previous.description), schemaChanged: bool(x.previous.schemaChanged) } : null;
  return {
    name: x.name, original: str(x.original, x.name), title: str(x.title), description: str(x.description),
    readOnlyHint: bool(x.readOnlyHint), destructiveHint: bool(x.destructiveHint), openWorldHint: bool(x.openWorldHint),
    disabled: bool(x.disabled), readOnly: bool(x.readOnly), state: oneOf(x.state, ["ok", "changed", "new", "schema_rejected", "duplicate"], "ok"),
    reason: str(x.reason), ...(prev ? { previous: prev } : {}),
  };
}
/** One server of the list (McpView), whitelisted field by field; a malformed one is null. */
function serverOf(s: any) {
  if (!isObj(s) || typeof s.id !== "string" || !ID.test(s.id) || typeof s.name !== "string") return null;
  const l = isObj(s.launch) ? s.launch : null;
  const h = isObj(s.http) ? s.http : null;
  const sec = isObj(s.secrets) ? s.secrets : {};
  const ap = isObj(s.approval) ? s.approval : {};
  const st = isObj(s.status) ? s.status : {};
  const ins = isObj(s.install) ? s.install : {};
  const chk = isObj(ins.check) ? { latest: strOrNull(ins.check.latest), at: num(ins.check.at), error: strOrNull(ins.check.error) } : null;
  const tools = isObj(s.tools) ? s.tools : {};
  const lim = isObj(s.limits) ? s.limits : {};
  const opts = isObj(s.opts) ? s.opts : {};
  return {
    id: s.id, name: s.name, scope: oneOf(s.scope, ["global", "host", "project"], "global"), projectId: typeof s.projectId === "string" && PID.test(s.projectId) ? s.projectId : null,
    projectName: strOrNull(s.projectName),
    // (wave 7.6) the SSH host a server runs on (null: this computer)
    host: isObj(s.host) && typeof s.host.id === "string" && HID.test(s.host.id) ? { id: s.host.id, name: strOrNull(s.host.name), dest: str(s.host.dest) } : null,
    transport: s.transport === "http" ? "http" : "stdio", enabled: bool(s.enabled),
    launch: l ? {
      kind: oneOf(l.kind, ["npm", "pypi", "docker", "command"], "command"), display: str(l.display), package: strOrNull(l.package),
      version: strOrNull(l.version), image: strOrNull(l.image), args: strs(l.args), cwd: l.cwd === "project" ? "project" : "neutral", flags: strs(l.flags),
    } : null,
    http: h ? { origin: str(h.origin), net: oneOf(h.net, ["public", "loopback", "tailnet", "private"], "public"), cleartext: bool(h.cleartext), auth: h.auth === "bearer" ? "bearer" : "none" } : null,
    secrets: { env: refs(sec.env), headers: refs(sec.headers), bearer: ref(sec.bearer) },
    env: Array.isArray(s.env) ? s.env.filter((e: any) => isObj(e) && typeof e.name === "string" && typeof e.value === "string").map((e: any) => ({ name: e.name, value: e.value })) : [],
    passEnv: strs(s.passEnv),
    opts: { allowInstallScripts: bool(opts.allowInstallScripts), allowBuild: bool(opts.allowBuild), allowRepoHooks: bool(opts.allowRepoHooks), reachesHome: bool(opts.reachesHome) },
    warnings: strs(s.warnings).filter((w) => WARNINGS.includes(w)),
    approval: { state: oneOf(ap.state, ["approved", "changed", "needed", "not_needed"], "needed"), at: numOrNull(ap.at), hash12: /^[0-9a-f]{12}$/.test(str(ap.hash12)) ? ap.hash12 : "" },
    status: { config: oneOf(st.config, CONFIG_STATES, "ok"), params: isObj(st.params) ? { ...st.params } : null },
    install: {
      state: oneOf(ins.state, ["none", "needed", "installing", "installed", "failed"], "none"), version: strOrNull(ins.version),
      digest12: strOrNull(ins.digest12), at: numOrNull(ins.at), error: strOrNull(ins.error), ...paramsOf(ins.params), check: chk,
    },
    effective: oneOf(s.effective, ["on", "off", "off-here", "shadowed", "switch-off"], null), shadowedBy: strOrNull(s.shadowedBy),
    projectsOff: strs(s.projectsOff),
    instances: Array.isArray(s.instances) ? s.instances.map(instanceOf).filter(Boolean) : [],
    tools: { list: Array.isArray(tools.list) ? tools.list.map(toolOf).filter(Boolean) : [], at: numOrNull(tools.at), disabled: strs(tools.disabled), readOnly: strs(tools.readOnly) },
    unattended: bool(s.unattended), instructions: bool(s.instructions), maskPatterns: s.maskPatterns !== false,
    limits: Object.fromEntries(LIMIT_KEYS.map((k) => [k, num(lim[k])])), rev: num(s.rev),
  };
}
const runtimeOf = (r: any) => (isObj(r) && typeof r.path === "string" ? { path: r.path, version: strOrNull(r.version), source: oneOf(r.source, ["env", "doc", "path"], "path") } : null);
/** GET /api/mcp's answer as the tab keeps it (McpListResponse, whitelisted). */
export function mcpView(body: any) {
  const b = isObj(body) ? body : {};
  const rt = isObj(b.runtimes) ? b.runtimes : {};
  return {
    enabled: b.enabled === true, auth: b.auth === "token" ? "token" : "off",
    fileProblem: b.fileProblem === "unreadable" || b.fileProblem === "newer" ? b.fileProblem : null,
    configChanged: isObj(b.configChanged) && typeof b.configChanged.at === "number" ? { at: b.configChanged.at } : null,
    rev: num(b.rev), boot: str(b.boot),
    runtimes: Object.fromEntries(["node", "npm", "uv", "docker"].map((k) => [k, runtimeOf(rt[k])])),
    servers: Array.isArray(b.servers) ? b.servers.map(serverOf).filter(Boolean) : [],
    effective: Array.isArray(b.effective) ? b.effective.filter((e: any) => isObj(e) && typeof e.id === "string").map((e: any) => ({ id: e.id, source: oneOf(e.source, ["global", "host", "project"], "global"), ...(typeof e.shadows === "string" ? { shadows: e.shadows } : {}) })) : null,
    // (wave 7.6) the ssh switch and the SSH hosts (only while it is on): the scope picker's host group, a card's host state
    ssh: b.ssh === true,
    hosts: Array.isArray(b.hosts) ? b.hosts.filter((h: any) => isObj(h) && typeof h.id === "string" && HID.test(h.id)).map((h: any) => ({
      id: h.id, name: str(h.name, h.id), dest: str(h.dest), os: strOrNull(h.os), state: str(h.state, "off"), reason: strOrNull(h.reason),
    })) : [],
  };
}
/**
 * `event: mcp` {rev, boot, config, instances, install} against the view shown: {view, reload}. Another boot, a config
 * change or a revision past the view's: reload (a GET when the tab shows). An instance event of the same revision:
 * the servers' instances and install states from it (no request); an older one, or a config event already seen: nothing.
 */
export function mcpMerge(view: any, event: any) {
  let ev = event;
  if (typeof ev === "string") { try { ev = JSON.parse(ev); } catch { return { view, reload: false }; } }
  if (!isObj(ev) || typeof ev.rev !== "number" || typeof ev.boot !== "string") return { view, reload: false };
  if (!view) return { view, reload: true };
  const got = { rev: ev.rev, boot: ev.boot }, shown = { rev: view.rev, boot: view.boot };
  if (got.boot !== shown.boot) return { view, reload: true };
  if (got.rev > shown.rev) return { view, reload: true };
  if (ev.config || got.rev < shown.rev) return { view, reload: false };
  const insts = Array.isArray(ev.instances) ? ev.instances.filter((i: any) => isObj(i) && typeof i.id === "string") : [];
  const installs = Array.isArray(ev.install) ? ev.install.filter((i: any) => isObj(i) && typeof i.id === "string") : [];
  // (Stage 3.7i) an install that ended: its pseudo-instance ("installing", then "install_failed") went or came, or the
  // event's install state is an end state the card does not show: the server's status (needs_install -> ok), pin and
  // version are only in GET /api/mcp, so the list loads again
  const pseudo = (list: any, id: any) => list.filter((i: any) => (i.id === undefined || i.id === id) && (i.state === "installing" || i.state === "install_failed")).map((i: any) => `${i.project ?? null}:${i.state}`).sort().join(",");
  // The pseudo-instance is left out while the server has a real row (an old version still running, stale, during an
  // update's install; a backoff / broken record), so a card that shows "installing" with no "installing" in the event
  // (neither a pseudo-instance nor the install list) loads too: one GET per event while such a job runs
  for (const s of view.servers) {
    if (pseudo(s.instances, s.id) !== pseudo(insts, s.id)) return { view, reload: true };
    const inst = installs.find((i: any) => i.id === s.id);
    if (inst && inst.state !== s.install.state && ["installed", "failed", "needed"].includes(inst.state)) return { view, reload: true };
    if (s.install.state === "installing" && !inst && !pseudo(insts, s.id).includes("installing")) return { view, reload: true };
    // (Stage 3.7u) a server whose tools were never listed (the auto-list after it was turned on, approved or installed):
    // a row with tools now, or a running row gone (the idle stop after a list of no tool) — whether it is listed and
    // which tools it has are only in GET /api/mcp, so the list loads; starting, ready and a failure merge as before
    if (!s.tools.at && !s.tools.list.length) {
      const mine = insts.filter((i: any) => i.id === s.id);
      if (mine.some((i: any) => typeof i.tools === "number" && i.tools > 0)) return { view, reload: true };
      if (s.instances.some((i: any) => i.state === "ready") && !mine.length) return { view, reload: true };
    }
  }
  const servers = view.servers.map((s: any) => {
    const mine = insts.filter((i: any) => i.id === s.id).map((i: any) => {
      const was = s.instances.find((x: any) => x.project === (i.project ?? null));
      const n: any = instanceOf({ ...(was || {}), project: i.project ?? null, state: i.state, tools: i.tools, retryInSec: i.retryInSec, closed: i.closed === true });
      const same = !!(was && was.error && was.error.code === i.error);
      n.error = typeof i.error === "string" ? { code: i.error, text: same ? was.error.text : "", at: was && was.error ? was.error.at : 0, ...(same && was.error.params ? { params: was.error.params } : {}) } : null;
      if (i.state !== "backoff") delete n.retryInSec;
      if (!was || was.state !== i.state) n.since = Date.now();
      return n;
    });
    const inst = installs.find((i: any) => i.id === s.id);
    const install = inst ? { ...s.install, state: oneOf(inst.state, ["none", "needed", "installing", "installed", "failed"], s.install.state), version: strOrNull(inst.version) ?? s.install.version } : s.install;
    return { ...s, instances: mine, install };
  });
  return { view: { ...view, servers }, reload: false };
}
/**
 * A server string with its control and format characters shown as \u{…} (line breaks, bidi overrides, zero-width
 * characters): what the approve dialog and a card's command line show is what is hashed and run, character for character.
 */
export const mcpVisible = (x: any) => String(x).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
/** A server string clipped for a line (design: a tool's description at most 300 characters). */
export const mcpClip = (x: any, n = 300) => { const s = str(x); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
/** GET /api/mcp/<id>/log's answer as the log shows it: at most 40 stderr lines and the install tail, strings only. */
export function mcpStderrLines(body: any) {
  const b = isObj(body) ? body : {};
  return { stderr: strs(b.stderr).slice(-40).map((l) => mcpClip(l, 2000)), install: mcpClip(str(b.install), 4096) };
}
/**
 * An MCP tool card's badge in a session (Stage 3.7i, design §6.2 "the session view", the ToolCard board): from item.mcp only
 * (src/mcp/tools.ts mcpCardOf puts {server, transport?, scope?, tool?} on the item; never parsed from the tool's name).
 * {text: "MCP · <server> · host" for a stdio server (it runs on this computer), "MCP · <server>" for HTTP or when the
 * transport is not known (a refusal before the server was found: no place claimed, a neutral title); head / tail: text
 * cut after "MCP · <server>" (the card ellipsizes the head only, so "· host" stays on a phone); title (the longer
 * sentence), tool: the server's own tool name (the card's verb) or "", host}; null for any other item. Server strings:
 * clipped, control and format characters shown (mcpVisible); the caller sets them as text.
 */
export function mcpToolBadge(item: any) {
  const m = isObj(item) && isObj(item.mcp) ? item.mcp : null;
  if (!m || typeof m.server !== "string" || !m.server.trim()) return null;
  const server = mcpVisible(mcpClip(m.server.trim(), 40));
  // (wave 7.6) a server of an SSH host: "MCP · <server> · <host>" (it runs there, whatever its transport)
  const via = typeof m.host === "string" && m.host.trim() ? mcpVisible(mcpClip(m.host.trim(), 40)) : "";
  const host = !via && m.transport === "stdio", remote = !via && m.transport === "http";
  const text = t(via ? "mcp.card.ssh" : host ? "mcp.card.host" : remote ? "mcp.card.remote" : "mcp.card.name", { server, host: via });
  const name = t("mcp.card.name", { server });
  const cut = (host || !!via) && text.startsWith(name) && text.length > name.length;
  return {
    text, head: cut ? name : text, tail: cut ? text.slice(name.length) : "",
    title: t(via ? "mcp.card.sshTitle" : host ? "mcp.card.hostTitle" : remote ? "mcp.card.remoteTitle" : "mcp.card.title", { server, host: via }),
    tool: typeof m.tool === "string" ? mcpVisible(mcpClip(m.tool.trim(), 128)) : "", host,
  };
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("mcp");
  registerErrors({
    secret_in_args: "err.mcp_secret_in_args",
    client_install_line: "err.mcp_client_install_line",
  });
}

/** (Stage 8.8w2) index.ts's install: the registrations (mcp.ts's install puts the names on the object). */
export function install(r: any): void {
  root = r;
  register();
}
