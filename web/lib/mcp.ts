// Settings > MCP (Stage 3.7h, D142; docs/mcp-design.md §6, docs/mcp.md): the MCP servers from GET /api/mcp
// (src/features/mcp.ts). The tab (between extensions and memory: lib.d names sort it there, before general), the list
// of src/mcp/types.ts MCP_ERRORS' codes (every one but too_large, the server's request-size code with a text of its own;
// each reads its err.<code>), and the pure helpers public/app.d/mcp.js renders with: the view's shape check (mcpView: only known fields, so a value,
// secret, token or URL the server should never send is dropped), a card's status line (mcpStatus, in §6.2's order), the
// install, approval and secrets lines, the confirm dialog's paragraphs (mcpApprovalBody: every leaf of the approve spec,
// one row each, the hash's first 12 characters last; mcpAckBody), the project view's line (mcpEffectiveText), the live
// event's merge (mcpMerge: rev / boot as Extensions' list), an edit's body (mcpDraftBody: changed fields only, secrets by
// the three rules) and whether it needs a new approval (mcpNeedsReapproval), and the add form's paste handling
// (mcpPastedSecrets: secret values move to the form's fields and out of the text sent), and (Stage 3.7i) a session's MCP
// tool card badge (mcpToolBadge, from item.mcp). Stage 3.7k: the stored tool filters a toggle edits (mcpToolList: a name
// added or removed, the patterns kept; mcpToolPattern: the `x*` that decides a tool), the approval's "changed"
// (mcpApprovalPending), an instance error's params (mcpErrorText prefers them). Every string a server sends is shown as
// text by the caller (textContent), never parsed.
import type { LibRoot } from "./core";
import { requestErrorText } from "./core-errors";
import { fmtClock } from "./core-sessions";
import { str, isObj, mcpClip, mcpToolBadge, t, I18N, mcpVisible } from "./mcp-first";
export { mcpClip, mcpToolBadge, mcpVisible };
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const ID = /^m[a-z0-9]{10}$/;
const PID = /^p[a-z0-9]{10}$/;
const strOrNull = (x: any) => (typeof x === "string" ? x : null);
const num = (x: any, d = 0) => (typeof x === "number" && Number.isFinite(x) ? x : d);
const numOrNull = (x: any) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const bool = (x: any) => x === true;
const strs = (x: any) => (Array.isArray(x) ? x.filter((s) => typeof s === "string") : []);
const oneOf = (x: any, list: any, d: any) => (list.includes(x) ? x : d);
const WARNINGS = ["agent_writable_file", "docker_privileged", "docker_host_mount", "docker_socket", "docker_host_net", "cleartext", "shared_global", "shared_host"];
const CONFIG_STATES = ["switch_off", "disabled", "ssh_off", "no_host", "file_unusable", "config_changed", "needs_value", "needs_approval", "remote_unsupported", "unsafe_arg", "command_moved", "needs_install", "pin_changed", "ok"];
const HID = /^h[a-z0-9]{10}$/;
const INSTANCE_STATES = ["stopped", "starting", "ready", "stopping", "backoff", "broken", "installing", "install_failed", "error"];
const LIMIT_KEYS = ["startSec", "callSec", "callMaxMin", "idleMin", "outputKiB"];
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
    // (Stage 11.0f, D556) a property name providers refuse: codemode scripts only
    ...(isObj(x.scriptOnly) ? { scriptOnly: { property: str(x.scriptOnly.property) } } : {}),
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
      version: strOrNull(l.version), image: strOrNull(l.image), tag: strOrNull(l.tag), digest: strOrNull(l.digest), args: strs(l.args), cwd: l.cwd === "project" ? "project" : "neutral", flags: strs(l.flags),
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
    protocol: s.protocol === "2026-07-28" ? "2026-07-28" : "auto",
    limits: Object.fromEntries(LIMIT_KEYS.map((k) => [k, num(lim[k])])), rev: num(s.rev),
  };
}
const runtimeOf = (r: any) => (isObj(r) && typeof r.path === "string" ? { path: r.path, version: strOrNull(r.version), source: oneOf(r.source, ["env", "doc", "path"], "path") } : null);
/** (Stage 10.8f) The longest runtime path the route takes (= src/mcp/types.ts MCP_LIMITS.commandChars). */
export const MCP_RUNTIME_PATH_MAX = 4096;
/**
 * (Stage 10.8f) A runtime path for Settings > MCP's fields, checked as POST /api/mcp/runtimes checks it (an absolute path:
 * starts with "/", at most MCP_RUNTIME_PATH_MAX characters, no NUL): null, or why not ("absolute" | "long"). The
 * server's answer is final; tests/mcp-runtime-approve.test.ts holds the two equal. The caller trims first.
 */
export function mcpRuntimePathError(v: string): null | "absolute" | "long" {
  if (!v.startsWith("/") || v.includes("\0")) return "absolute";
  return v.length > MCP_RUNTIME_PATH_MAX ? "long" : null;
}
/** (Stage 10.8f) A dry run's answer (POST /api/mcp/runtimes {…, dry: true}): the names of the servers that would need approving again. */
export const mcpRuntimeLost = (b: any): string[] => (isObj(b) && Array.isArray(b.names) ? b.names.filter((x: unknown) => typeof x === "string").map((x: string) => mcpClip(mcpVisible(x), 60)) : []);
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
    // (Stage 10.7a, D531) a runtime path chosen in Settings and how many approved servers have it in their approval
    runtimeSet: ["node", "uv", "docker"].flatMap((k) => {
      const x = isObj(b.runtimeSet) ? b.runtimeSet[k] : null;
      return isObj(x) && typeof x.path === "string" ? [{ name: k, path: x.path, servers: num(x.servers) }] : [];
    }),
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
/** GET /api/mcp/<id>/log's answer as the log shows it: at most 40 stderr lines and the install tail, strings only. */
export function mcpStderrLines(body: any) {
  const b = isObj(body) ? body : {};
  return { stderr: strs(b.stderr).slice(-40).map((l) => mcpClip(l, 2000)), install: mcpClip(str(b.install), 4096) };
}

// The import issues secret_in_args and client_install_line (Stage 3.7r, src/mcp/import.ts) read the texts of
// mcp_secret_in_args and mcp_client_install_line; MCP_ERRORS (src/mcp/types.ts) read their own err.<code> (Stage 5.8l).

export const MCP_ERROR_CODES = Object.freeze([
  "bad_mcp", "mcp_bad_name", "mcp_bad_command", "mcp_bad_args", "mcp_bad_env", "mcp_env_must_be_plain",
  "mcp_env_reserved", "mcp_bad_pass_env", "mcp_plain_looks_secret", "mcp_secret_not_secret", "mcp_secret_in_args",
  "mcp_unpinnable", "mcp_version_needed", "mcp_bad_url", "mcp_url_userinfo", "mcp_url_scheme", "mcp_bad_header",
  "mcp_header_reserved", "mcp_secret_required", "mcp_project_only", "mcp_immutable", "mcp_bad_limits",
  "mcp_bad_tools", "mcp_import_empty", "mcp_shell_syntax", "no_such_mcp", "mcp_no_project", "mcp_name_taken",
  "mcp_too_many", "mcp_changed", "mcp_approval_stale", "mcp_file_unusable", "mcp_config_changed",
  "mcp_needs_approval", "mcp_needs_value", "mcp_off", "mcp_disabled", "mcp_installing", "mcp_not_installed",
  "mcp_pin_changed", "mcp_command_moved", "mcp_unsafe_arg", "mcp_too_many_running",
  "mcp_transport_missing", "mcp_installer_missing", "mcp_sdk_missing", "mcp_runtime_missing", "mcp_spawn_failed",
  "mcp_start_timeout", "mcp_exited", "mcp_message_too_large", "mcp_protocol", "mcp_backoff", "mcp_broken",
  "mcp_install_failed", "mcp_timeout", "mcp_busy", "mcp_address_denied", "mcp_address_mixed",
  "mcp_address_class_changed", "mcp_self_target", "mcp_dns_failed", "mcp_cross_origin", "mcp_redirect", "mcp_tls",
  "mcp_unreachable", "mcp_too_large", "mcp_event_too_large", "mcp_stream_flood", "mcp_request_too_large",
  "mcp_unauthorized", "mcp_http_error", "mcp_bad_content_type", "mcp_bad_session_id", "mcp_session_expired",
  "mcp_reconnect_budget", "mcp_no_host", "mcp_not_here", "mcp_remote_unsupported", "mcp_ssh_unavailable", "mcp_ssh_busy",
  "mcp_ssh_closed", "mcp_relay_failed", "mcp_docker_unavailable",
]);
/** (Stage 3.7r) src/mcp/types.ts MCP_LIMIT_RANGES (inclusive; tests/ui-mcp.test.ts pins them equal): the edit form's min / max. */
export const MCP_LIMIT_RANGES: any = Object.freeze({ startSec: { min: 1, max: 180 }, callSec: { min: 1, max: 1800 }, callMaxMin: { min: 1, max: 30 }, idleMin: { min: 0, max: 1440 }, outputKiB: { min: 8, max: 512 } });
/**
 * A limit field's text against its range: null when it is fine (blank keeps the stored value), else {field, min, max}
 * (the err.mcp_bad_limits params).
 */
export function mcpLimitError(key: any, text: any) {
  const r = MCP_LIMIT_RANGES[key];
  const v = String(text == null ? "" : text).trim();
  if (!r || v === "") return null;
  return /^\d+$/.test(v) && Number(v) >= r.min && Number(v) <= r.max ? null : { field: key, min: r.min, max: r.max };
}
/** (Stage 3.7r) src/mcp/config.ts NPM_EXACT / PEP440_EXACT (pinned equal): whether a typed version is exact. */
const NPM_EXACT = /^\d{1,9}\.\d{1,9}\.\d{1,9}(-[0-9A-Za-z.-]{1,64})?(\+[0-9A-Za-z.-]{1,64})?$/;
const PEP440_EXACT = /^\d{1,9}(\.\d{1,9}){0,5}((a|b|rc)\d{1,9})?(\.post\d{1,9})?(\.dev\d{1,9})?$/;
export const mcpVersionExact = (kind: any, v: any) => (kind === "npm" ? NPM_EXACT : kind === "pypi" ? PEP440_EXACT : null)?.test(String(v == null ? "" : v).trim()) ?? false;
/**
 * (Stage 10.4u, SR4 O1) The line an npm / PyPI server shows with another version (src/mcp/import.ts launchDisplay with
 * the view's launch and `version`, trimmed): the edit form's line follows its version field, so it shows what runs
 * after the save. Another kind (or no package): its display as it is.
 */
export function mcpLaunchLine(l: any, version: any): string {
  if (!l || (l.kind !== "npm" && l.kind !== "pypi") || !l.package) return l ? l.display : "";
  const v = String(version == null ? "" : version).trim();
  const q = (s: string) => (/^[A-Za-z0-9_@%+=:,./${}-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
  const args: string[] = l.args || [];
  if (l.kind === "npm") {
    const spec = v ? `${l.package}@${v}` : l.package;
    return ["npx", ...(l.bin ? ["-p", spec, l.bin] : [spec]), ...args].map(q).join(" ");
  }
  const exact = PEP440_EXACT.test(v);
  const req = !v ? l.package : exact ? `${l.package}==${v}` : /^[<>=!~]/.test(v) ? `${l.package}${v}` : `${l.package}@${v}`;
  const run = l.bin || (v && !exact) ? ["--from", req, l.bin || l.package] : [v ? `${l.package}@${v}` : l.package];
  return ["uvx", ...(l.python ? ["--python", l.python] : []), ...(l.with || []).flatMap((w: string) => ["--with", w]), ...run, ...args].map(q).join(" ");
}
/**
 * (wave 7.6) Where a server runs, for its pills: null for this computer's; else {host} (its SSH host's name, its
 * destination when the host is gone) and the host's state from the list when that is not one a request starts from.
 */
export function mcpWhere(s: any, hosts: any) {
  if (!s || !s.host) return null;
  const h = (hosts || []).find((x: any) => x.id === s.host.id);
  const bad = h && ["failed", "latched"].includes(h.state) ? h.state : null;
  return { host: mcpVisible(mcpClip(s.host.name || (h && h.name) || s.host.dest, 40)), state: bad, reason: bad && h.reason ? h.reason : null };
}

/** A command server's program (the first word of its display, unquoted as src/mcp/import.ts launchDisplay quotes it). */
function programOf(s: any) {
  const d = s && s.launch && s.launch.kind === "command" ? s.launch.display : "";
  const m = /^'((?:[^']|'\\'')*)'/.exec(d);
  return mcpVisible(mcpClip(m ? m[1].split("'\\''").join("'") : d.split(" ")[0] || "", 80));
}
/**
 * An instance's or a live event's error code as a sentence. GET's instance error carries the code's params (Stage
 * 3.7k: mcp_runtime_missing {runtime}, mcp_exited {code} / {signal}, mcp_http_error {status}); an event carries the code
 * alone. The instance's own params win over what the card guesses (retryInSec, the runtime a launch kind needs; a
 * command server's missing "command" is its program), and a placeholder still unfilled is dropped ("({retryInSec} s)"
 * whole, a bare "{status}" as "…"), so no "{name}" ever shows.
 */
export function mcpErrorText(code: any, s: any, inst: any) {
  const kind = s && s.launch ? s.launch.kind : "";
  const own = inst && isObj(inst.error) && inst.error.code === code && isObj(inst.error.params) ? inst.error.params : {};
  const guess = kind === "npm" ? "node" : kind === "pypi" ? "uv" : kind === "docker" ? "docker" : "";
  const params = { ...(inst && typeof inst.retryInSec === "number" ? { retryInSec: inst.retryInSec } : {}), ...(guess ? { runtime: guess } : {}), ...own };
  // (stdio.ts says "command" for any spawn ENOENT: a command server's is its program, an npm / PyPI / docker one's its runtime)
  if (params.runtime === "command") { const p = programOf(s) || guess; if (p) params.runtime = p; else delete params.runtime; }
  if (code === "mcp_exited" && typeof own.signal === "string" && own.signal) return t("mcp.exit.signal", { signal: mcpVisible(own.signal) });
  if (code === "mcp_exited" && typeof own.code === "number") return t("mcp.exit.code", { code: own.code });
  if (code === "mcp_install_failed" && typeof own.pull === "string" && own.pull) return t("mcp.inst.notPullable", { image: mcpVisible(own.pull) });
  const text = requestErrorText(code, code, params);
  return text.replace(/\s*[(（]\{\w+\}[^)）]*[)）]/g, "").replace(/\{\w+\}/g, "…");
}
/** A date for "installed Oct 22". */
function day(ms: any) {
  const d = new Date(ms);
  try { return I18N() && I18N().dateTime ? I18N().dateTime(d, { dateStyle: "medium" }) : d.toISOString().slice(0, 10); } catch { return d.toISOString().slice(0, 10); }
}
/**
 * A card's status (design §6.2, first that holds): switch off › server off › off in this project › shadowed › config
 * status (file, outside change, values, approval, unsafe argument, command moved, install, pin) ›
 * never listed (Stage 3.7r: no tools yet, [Test] gets them) › the instance (broken, error, backoff, starting, running /
 * connected, stopped). {id, tone, text, stale}; tone is the
 * dot's colour (ok, warn, danger, busy, muted). `inst`: the instance shown (null: none yet).
 */
export function mcpStatus(s: any, inst: any, enabled: any) {
  const out = (id: any, tone: any, params?: any) => ({ id, tone, text: t(`mcp.st.${id}`, params || {}), stale: !!(inst && inst.stale) });
  if (!enabled) return out("switch_off", "muted");
  if (!s.enabled) return out("off", "muted");
  if (s.effective === "off-here") return out("off_here", "muted");
  if (s.effective === "shadowed") return out("shadowed", "muted");
  const c = s.status.config, p = s.status.params || {};
  // (wave 7.6) a server of an SSH host: the ssh switch, its host gone, a platform it cannot run on
  if (c === "ssh_off") return out("ssh_off", "muted");
  if (c === "no_host") return out("no_host", "danger");
  if (c === "remote_unsupported") return out("remote_unsupported", "danger", { what: str(p.what) });
  if (c === "file_unusable") return out("file_unusable", "danger");
  if (c === "config_changed") return out("config_changed", "warn");
  if (c === "needs_value") return out("needs_value", "warn", { names: strs(p.names).join(", ") });
  if (c === "needs_approval") return out("needs_approval", "warn");
  if (c === "unsafe_arg") return out("unsafe_arg", "danger", { index: num(p.index) }); // (the server's index, as err.mcp_unsafe_arg)
  if (c === "command_moved") return out("command_moved", "warn");
  if (s.install.state === "installing" || (inst && inst.state === "installing")) return out("installing", "busy");
  if (s.install.state === "failed" || (inst && inst.state === "install_failed")) return out("install_failed", "danger");
  if (c === "needs_install") return out("needs_install", "warn");
  if (c === "pin_changed") return out("pin_changed", "danger");
  // (Stage 3.7r, design §5.10) never listed: sessions get no tool of it, so nothing ever "connects when needed" — [Test]
  if ((!inst || !["ready", "starting", "stopping", "backoff", "broken", "error"].includes(inst.state)) && !s.tools.at && !s.tools.list.length) return out("not_listed", "warn");
  if (!inst) return out(s.transport === "http" ? "idle" : "stopped", "muted");
  if (inst.state === "broken") return out("broken", "danger");
  // (Stage 3.7m) a connection that closed under a running server (its reconnects spent, its session gone) is no fault
  // to fix: the next use connects again
  if (inst.state === "error" && inst.closed) return inst.error ? out("closed", "warn", { error: mcpErrorText(inst.error.code, s, inst) }) : { ...out("closed", "warn"), text: t("mcp.st.closedPlain") };
  if (inst.state === "error") return out("error", "danger", { error: inst.error ? mcpErrorText(inst.error.code, s, inst) : "" });
  if (inst.state === "backoff") return out("backoff", "warn", { sec: num(inst.retryInSec) });
  if (inst.state === "starting") return out("starting", "busy");
  if (inst.state === "stopping") return out("stopping", "busy");
  if (inst.state === "ready") {
    if (s.transport === "http") return out("connected", "ok");
    return inst.idleStopAt ? out("running_idle", "ok", { time: fmtClock(inst.idleStopAt) }) : out("running", "ok");
  }
  return out(s.transport === "http" ? "idle" : "stopped", "muted");
}
/**
 * The install line (design §6.2-5): {text, latest, update}: the pin and when ("Pinned to 1.2.3 · installed Oct 22"), a
 * docker tag and digest, a command's file pin, "Install needed", "Installing…", "Failed: …"; and what Check updates
 * found (`latest`: the newest exact version, `update`: true when it differs from the pin). "" when there is nothing.
 */
export function mcpInstallLine(s: any) {
  const i = s.install, l = s.launch;
  if (!l) return { text: "", latest: null, update: false };
  let text = "";
  if (i.state === "installing") text = t("mcp.inst.installing");
  // (Stage 3.7m) a docker image no registry served: why, in the reader's language (the server's text otherwise)
  else if (i.state === "failed" && i.params && typeof i.params.pull === "string" && i.params.pull) text = t("mcp.inst.failed", { error: t("mcp.inst.notPullable", { image: mcpVisible(i.params.pull) }) });
  else if (i.state === "failed") text = t("mcp.inst.failed", { error: i.error || "" });
  else if (i.state === "needed") text = t("mcp.inst.needed");
  // (Stage 10.4c, D500) a package without an exact version: no pin, the newest (that fits its tag or range) at every start
  // (nothing to check or update to: its [Find latest version] / an edit pins one)
  else if ((l.kind === "npm" || l.kind === "pypi") && !mcpVersionExact(l.kind, l.version)) return { text: l.version ? t("mcp.inst.unpinnedSpec", { version: l.version }) : t("mcp.unpinned"), latest: null, update: false };
  else if (i.state === "installed") {
    const when = i.at ? day(i.at) : "";
    // (Stage 10.5v, D522) an image written with a tag runs what was pulled here; a new one only at [Check for updates]
    if (l.kind === "docker" && !l.digest) text = t("mcp.inst.dockerTag", { image: l.image || "", tag: l.tag || "" });
    else if (l.kind === "docker") text = t("mcp.inst.docker", { image: l.image || "", digest: i.digest12 || "" });
    else if (l.kind === "command") text = t("mcp.inst.file", { sha: i.digest12 || "" });
    else text = when ? t("mcp.inst.pinnedAt", { version: i.version || l.version || "", when }) : t("mcp.inst.pinned", { version: i.version || l.version || "" });
  } else if (l.kind === "npm" || l.kind === "pypi") text = t("mcp.inst.pinned", { version: l.version || "" });
  const c = i.check;
  let latest = null, update = false;
  if (c && c.latest) { latest = c.latest; update = c.latest !== (l.version || i.version); }
  if (c) text = [text, c.error ? t("mcp.inst.checkFailed") : update ? t("mcp.inst.latest", { version: latest }) : latest ? t("mcp.inst.upToDate") : ""].filter(Boolean).join(" · ");
  return { text, latest, update };
}
/**
 * The approval line (design §6.2-4): approved (with its hash's first 12 characters), needed (or needed again: the
 * server's "changed", an approval recorded for another hash — Stage 3.7k; a reload keeps it, a revoke or an ack does
 * not), or not needed (a public https server). `state` is "needed" for both (the icon, the Approve button).
 */
export function mcpApprovalLine(s: any) {
  const a = s.approval;
  if (a.state === "approved") return { state: "approved", text: t("mcp.ap.approved"), hash: a.hash12 };
  if (a.state === "not_needed") return { state: "not_needed", text: t("mcp.ap.notNeeded"), hash: "" };
  return { state: "needed", text: t(a.state === "changed" ? "mcp.ap.again" : "mcp.ap.needed"), hash: a.hash12 };
}
/** Whether the server waits for an approval (never approved, or changed since). */
export const mcpApprovalPending = (s: any) => s.approval.state === "needed" || s.approval.state === "changed";
/**
 * The prefix pattern (`x*`) of a stored tools.disabled / tools.readOnly list that covers a tool's original name (as
 * src/mcp/tools.ts matchesTool matches), or null: a name entry is not a pattern. The toggle cannot undo a pattern.
 */
export function mcpToolPattern(entries: any, original: any) {
  for (const p of entries || []) if (typeof p === "string" && p.endsWith("*") && String(original).startsWith(p.slice(0, -1))) return p;
  return null;
}
/**
 * Whether a tool's original name can be stored in a filter list as itself: a plain name (MCP_TOOL_PATTERN without its
 * `*`). A server's tool named `re*` stored as it is would be a prefix pattern covering `remove_all` too.
 */
export const mcpToolPlain = (original: any) => typeof original === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(original);
/**
 * A stored filter list with a tool's exact name added (`on`) or removed; its patterns and other entries stay as they
 * are. A name that is not plain (mcpToolPlain) changes nothing.
 */
export function mcpToolList(entries: any, original: any, on: any) {
  const list = strs(entries);
  if (!mcpToolPlain(original)) return list;
  if (on) return list.includes(original) ? list : [...list, original];
  return list.filter((p) => p !== original);
}
/** The secrets line (design §6.2-6): one item per secret env, header and bearer: {kind, name, state: set | short | missing}. */
export function mcpSecretsLine(s: any) {
  const items: any = [];
  const add = (kind: any, r: any) => items.push({ kind, name: r.name, state: !r.set ? "missing" : r.short ? "short" : "set" });
  for (const r of s.secrets.env) add("env", r);
  for (const r of s.secrets.headers) add("header", r);
  if (s.secrets.bearer) add("bearer", s.secrets.bearer);
  const word = (i: any) => `${i.kind === "bearer" ? t("mcp.sec.bearer") : i.name} ${t(`mcp.sec.${i.state}`)}`;
  return { items, missing: items.filter((i: any) => i.state === "missing").map((i: any) => i.name), text: items.length ? t("mcp.sec.line", { list: items.map(word).join(", ") }) : "" };
}
/** A global server's line in a project's view: off here, shadowed by the project's own server of that name, off, switch off ("" when on). */
export function mcpEffectiveText(s: any, servers: any) {
  if (s.effective === "off-here") return t("mcp.eff.offHere");
  if (s.effective === "shadowed") {
    const by = (servers || []).find((x: any) => x.id === s.shadowedBy);
    // (wave 7.6) project > host > global: hidden by the project's server or by its host's
    return t(by && by.scope === "host" ? "mcp.eff.shadowedHost" : "mcp.eff.shadowed", { name: by ? by.name : s.name });
  }
  if (s.effective === "off") return t(s.scope === "host" ? "mcp.eff.offHost" : "mcp.eff.off");
  if (s.effective === "switch-off") return t("mcp.eff.switchOff");
  return "";
}

// ---- the confirm dialogs (design §6.3): [class, text] paragraphs for confirmDanger; web/styles/shell.css's .cf-body draws them.
// Rows are pairs: ["smc-ap-k", label] then ["smc-ap-v", value] (web/features/mcp/mcp.css lays them out as a two-column grid);
// ["cf-warn smc-ap-w", text] / ["cf-note smc-ap-w", text] span both columns.
const SPEC_ORDER = ["transport", "scope", "projectId", "remote", "install", "runtimeSet", "stdio", "http"];
const LAUNCH_ORDER = ["kind", "package", "version", "bin", "python", "with", "image", "tag", "digest", "flags", "command", "args"];
const STDIO_ORDER = ["launch", "resolved", "env", "passEnv", "cwd", "allowInstallScripts", "allowBuild", "allowRepoHooks", "reachesHome"];
const ordered = (o: any, order: any) => [...order.filter((k: any) => Object.prototype.hasOwnProperty.call(o, k)), ...Object.keys(o).filter((k) => !order.includes(k)).sort()];
const leafText = (v: any) => (v === null || v === undefined ? t("mcp.ap.none") : typeof v === "string" ? v : typeof v === "boolean" ? t(v ? "mcp.ap.yes" : "mcp.ap.no") : JSON.stringify(v));
/**
 * The approve dialog's paragraphs: GET /api/mcp/<id>/approve's spec, every leaf on a row of its own (arrays one row
 * per element; a field this page does not know still shows, under its path), nothing summarised or folded: what runs
 * where first (a stdio server: on this machine with the user's rights), then the spec, the notes' warnings, and the
 * hash's first 12 characters last.
 */
export function mcpApprovalBody(spec: any, notes: any, hash: any) {
  const rows = [];
  const sp = isObj(spec) ? spec : {};
  const n = isObj(notes) ? notes : {};
  const kv = (label: any, value: any, mono?: any) => rows.push(["smc-ap-k", mcpVisible(label)], [mono ? "smc-ap-v smc-mono" : "smc-ap-v", mcpVisible(value)]);
  const warn = (text: any) => rows.push(["cf-warn smc-ap-w", text]);
  const note = (text: any) => rows.push(["cf-note smc-ap-w", text]);
  // (wave 7.6) a server of an SSH host: which machine, in its owner's words (notes.host: its name, else the spec's dest)
  const rm = isObj(sp.remote) ? sp.remote : null;
  const hn = rm ? { name: mcpVisible(mcpClip(isObj(n.host) && typeof n.host.name === "string" && n.host.name ? n.host.name : str(rm.dest), 60)), dest: mcpVisible(str(rm.dest)) } : null;
  if (hn) {
    warn(t(sp.transport === "http" ? "mcp.approve.remoteHttp" : "mcp.approve.remoteStdio", hn));
    const kind = isObj(sp.stdio) && isObj(sp.stdio.launch) ? sp.stdio.launch.kind : "";
    if (kind === "npm" || kind === "pypi") warn(t("mcp.approve.remoteNoLock", hn));
    // (Stage 7.7e, D407) a docker image: the host's docker (its realpath there, pinned now), the image pinned at the install
    const rd = isObj(sp.stdio) && isObj(sp.stdio.resolved) ? str(sp.stdio.resolved.docker) : "";
    if (kind === "docker") warn(t("mcp.approve.remoteDocker", { ...hn, docker: rd ? mcpVisible(rd) : "?" }));
  } else warn(t(sp.transport === "http" ? "mcp.ap.remote" : "mcp.ap.host"));
  // (Stage 10.4c, D500) no exact version: the newest runs at every start, a new release without a new approval
  const sl = isObj(sp.stdio) && isObj(sp.stdio.launch) ? sp.stdio.launch : null;
  if (sl && (sl.kind === "npm" || sl.kind === "pypi") && !mcpVersionExact(sl.kind, sl.version)) warn(t("mcp.approve.unpinned"));
  // (Stage 3.7u) what the approval sets off: a server that is on starts (connects) once now to list its tools
  note(t(sp.transport === "http" ? "mcp.ap.listsNowRemote" : "mcp.ap.listsNow"));
  const unknown = (path: any, v: any) => {
    if (Array.isArray(v)) { if (!v.length) kv(path, t("mcp.ap.none"), true); v.forEach((x, i) => (isObj(x) || Array.isArray(x) ? unknown(`${path}[${i}]`, x) : kv(`${path}[${i}]`, leafText(x), true))); return; }
    if (isObj(v)) { const ks = Object.keys(v).sort(); if (!ks.length) kv(path, t("mcp.ap.none"), true); for (const k of ks) unknown(`${path}.${k}`, v[k]); return; }
    kv(path, leafText(v), true);
  };
  const list = (label: any, arr: any, mono: any) => { if (!arr.length) kv(label, t("mcp.ap.none")); else arr.forEach((x: any, i: any) => (typeof x === "string" ? kv(arr.length > 1 ? `${label} ${i + 1}` : label, x, mono) : unknown(`${label} ${i + 1}`, x))); };
  for (const k of ordered(sp, SPEC_ORDER)) {
    const v = sp[k];
    if (k === "transport") kv(t("mcp.ap.transport"), v === "http" ? t("mcp.tr.http") : v === "stdio" ? t("mcp.tr.stdio") : leafText(v));
    else if (k === "scope") kv(t("mcp.ap.scope"), v === "project" ? t("mcp.ap.scopeProject", { name: str(n.projectName) || str(sp.projectId) }) : v === "global" ? t("mcp.ap.scopeGlobal") : v === "host" && hn ? t("mcp.ap.scopeHost", hn) : leafText(v));
    else if (k === "projectId") { if (v !== null) kv(t("mcp.ap.projectId"), leafText(v), true); }
    else if (k === "remote" && hn && Object.keys(rm).every((x) => x === "hostId" || x === "dest")) { kv(t("mcp.ap.remoteHost"), `${hn.name} (${hn.dest})`); kv(t("mcp.ap.remoteHostId"), leafText(rm.hostId), true); }
    else if (k === "install" && isObj(v) && Object.keys(v).every((x) => x === "seq")) kv(t("mcp.ap.seq"), String(v.seq));
    // (Stage 10.7a, D531) a runtime path chosen in Settings (or an SSH host's runtime): in the hash
    else if (k === "runtimeSet" && isObj(v) && Object.values(v).every((x) => typeof x === "string")) for (const rk of Object.keys(v).sort()) kv(t("mcp.ap.runtimeSet", { name: rk }), v[rk], true);
    else if (k === "stdio" && isObj(v)) {
      for (const sk of ordered(v, STDIO_ORDER)) {
        const x = v[sk];
        if (sk === "launch" && isObj(x)) {
          for (const lk of ordered(x, LAUNCH_ORDER)) {
            const y = x[lk];
            if (Array.isArray(y)) list(t(`mcp.ap.l.${lk}`), y, true);
            else if (lk === "version" && y === "") kv(t("mcp.ap.l.version"), t("mcp.unpinned"));
            else if (["kind", "package", "version", "bin", "python", "image", "tag", "digest", "command"].includes(lk)) kv(t(`mcp.ap.l.${lk}`), leafText(y), lk !== "kind");
            else unknown(`stdio.launch.${lk}`, y);
          }
        } else if (sk === "resolved" && isObj(x)) {
          const ks = Object.keys(x).sort();
          // (Stage 10.5v, D522) an npm, PyPI or docker server's runtimes are not in the approval: found on the PATH at
          // every start (an update needs no new approval)
          const lk = isObj(v.launch) ? v.launch : {};
          const exact = (lk.kind === "npm" || lk.kind === "pypi") && mcpVersionExact(lk.kind, lk.version);
          const onPath = lk.kind === "docker" ? "docker" : lk.kind === "npm" ? (exact ? "node" : "npx") : lk.kind === "pypi" ? (exact ? "uv" : "uvx") : "";
          // (Stage 10.5x, SR5b S1) where a start of this computer finds it now (notes.runtime: Settings > MCP's runtime,
          // PIAYN_MCP_*, the PATH), never hashed; an SSH host's server: its PATH there at every start
          const rn = isObj(n.runtime) && n.runtime.name === onPath ? n.runtime : null;
          const at = rn && typeof rn.path === "string" ? { path: rn.path } : null; // (kv shows it through mcpVisible)
          if (!ks.length && onPath && rn) kv(t("mcp.ap.resolved", { name: onPath }), !at ? t("mcp.ap.pathNone") : rn.source === "doc" ? t("mcp.ap.fromSettings", at) : rn.source === "env" ? t("mcp.ap.fromEnv", at) : t("mcp.ap.fromPath", at), !!at);
          else if (!ks.length && onPath) kv(t("mcp.ap.resolved", { name: onPath }), t("mcp.ap.onPath"));
          else if (!ks.length) kv(t("mcp.ap.resolvedNone"), t("mcp.ap.notFound"));
          for (const rk of ks) kv(t("mcp.ap.resolved", { name: rk }), leafText(x[rk]), true);
        } else if (sk === "env" && Array.isArray(x)) {
          if (!x.length) kv(t("mcp.ap.env"), t("mcp.ap.none"));
          for (const e of x) {
            if (isObj(e) && e.secret === true && Object.keys(e).every((q) => q === "name" || q === "secret")) kv(t("mcp.ap.envSecret"), t("mcp.ap.secretName", { name: str(e.name) }), true);
            else if (isObj(e) && e.secret === false && typeof e.value === "string" && Object.keys(e).every((q) => q === "name" || q === "secret" || q === "value")) kv(t("mcp.ap.env"), `${str(e.name)}=${e.value}`, true);
            else unknown("stdio.env", e);
          }
        } else if (sk === "passEnv" && Array.isArray(x)) list(t("mcp.ap.passEnv"), x, true);
        else if (sk === "cwd") kv(t("mcp.ap.cwd"), x === "project" ? t("mcp.ap.cwdProject") : x === "neutral" ? t("mcp.ap.cwdNeutral") : leafText(x));
        else if (sk === "reachesHome") { if (x === true) rows.push(["smc-ap-k", t("mcp.ap.o.reachesHome")], ["cf-warn smc-ap-v", t("mcp.ap.reachesHomeYes")]); else kv(t("mcp.ap.o.reachesHome"), x === false ? t("mcp.ap.reachesHomeNo") : leafText(x)); }
        else if (["allowInstallScripts", "allowBuild", "allowRepoHooks"].includes(sk)) kv(t(`mcp.ap.o.${sk}`), x === true ? t("mcp.ap.allowed") : x === false ? t("mcp.ap.blocked") : leafText(x));
        else unknown(`stdio.${sk}`, x);
      }
    } else if (k === "http" && isObj(v)) {
      for (const hk of ordered(v, ["origin", "net"])) {
        if (hk === "origin") kv(t("mcp.ap.origin"), leafText(v.origin), true);
        else if (hk === "net") kv(t("mcp.ap.net"), ["public", "loopback", "tailnet", "private"].includes(v.net) ? t(`mcp.net.${v.net}`) : leafText(v.net));
        else unknown(`http.${hk}`, v[hk]);
      }
    } else unknown(k, v);
  }
  for (const w of strs(n.warnings)) (w === "shared_global" || w === "shared_host" ? note : warn)(t(`mcp.warn.${WARNINGS.includes(w) ? w : "other"}`));
  kv(t("mcp.ap.hash"), typeof hash === "string" ? hash.slice(0, 12) : "", true);
  return rows;
}
/**
 * The dialog that accepts an outside change (design §6.3): the servers now on disk (name, scope, transport, what runs
 * or the address), then that every approval goes and each server is approved again.
 */
export function mcpAckBody(view: any) {
  const rows = [["cf-note smc-ap-w", t("mcp.ack.lede")]];
  const servers = view && Array.isArray(view.servers) ? view.servers : [];
  if (!servers.length) rows.push(["smc-ap-w", t("mcp.ack.none")]);
  for (const s of servers) {
    rows.push(["smc-ap-k", mcpVisible(s.name)], ["smc-ap-v smc-mono", mcpVisible([s.scope === "project" ? t("mcp.scope.project", { name: s.projectName || s.projectId || "" }) : t("mcp.scope.global"),
      s.transport === "http" ? t("mcp.tr.http") : t("mcp.tr.stdio"), s.launch ? s.launch.display : s.http ? s.http.origin : ""].filter(Boolean).join(" · "))]);
  }
  rows.push(["cf-warn smc-ap-w", t("mcp.ack.clears")]);
  return rows;
}

// ---- the edit form (design §6.2, the edit form): a draft from a view, the body of what changed, whether it needs approval
/**
 * The draft an edit starts from: what the form shows (a secret's field empty: "set, type to change"). `line` is the
 * command line (stdio) or "" (http: the address is a secret; typing one replaces it).
 */
export function mcpDraftOf(s: any) {
  const plain = new Map(s.env.map((e: any) => [e.name, e.value]));
  const env = [
    ...s.env.map((e: any) => ({ name: e.name, secret: false, value: e.value, clear: false, was: e.name })),
    ...s.secrets.env.filter((r: any) => !plain.has(r.name)).map((r: any) => ({ name: r.name, secret: true, value: "", clear: false, was: r.name, set: r.set })),
  ];
  return {
    id: s.id, rev: s.rev, name: s.name, line: s.launch ? s.launch.display : "", url: "",
    env, headers: s.secrets.headers.map((r: any) => ({ name: r.name, value: "", clear: false, was: r.name, set: r.set })),
    // (Stage 3.7r) every http server has the field: `had` = bearer auth now (clear: auth none), else typing one turns it on
    bearer: s.transport === "http" ? { value: "", clear: false, set: !!(s.secrets.bearer && s.secrets.bearer.set), had: !!s.secrets.bearer } : null,
    passEnv: s.passEnv.join(", "), cwd: s.launch ? s.launch.cwd : "neutral", opts: { ...s.opts },
    unattended: s.unattended, instructions: s.instructions, maskPatterns: s.maskPatterns, limits: { ...s.limits },
  };
}
const listOf = (text: any) => String(text == null ? "" : text).split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
const sameList = (a: any, b: any) => a.length === b.length && a.every((x: any, i: any) => x === b[i]);
/** The env entries as the server takes them; whether a secret's value changes (typed or cleared) is beside the point here. */
const envShape = (rows: any) => rows.filter((e: any) => e.name.trim()).map((e: any) => (e.secret ? `s:${e.name.trim()}` : `p:${e.name.trim()}=${e.value}`));
/**
 * POST /api/mcp/<id>'s body for an edit: only what changed, with `rev` (409 mcp_changed when the server changed meanwhile).
 * Secrets by the three rules: a typed value sets it, an empty field keeps it (no `value` key), a cleared one is null
 * (the bearer: cleared is auth "none", typed on a server without one is auth "bearer" — Stage 3.7r).
 * The env list goes whole when anything in it changed (a secret entry without `value` keeps the stored one).
 */
export function mcpDraftBody(d: any, s: any) {
  const body: any = { rev: s.rev };
  if (d.name.trim() !== s.name) body.name = d.name.trim();
  if (s.transport === "stdio") {
    const st: any = {};
    const line = d.line.trim();
    if (s.launch && line && line !== s.launch.display) st.line = line;
    const before = mcpDraftOf(s).env;
    const touched = d.env.some((e: any) => e.secret && (e.clear || e.value !== ""));
    if (touched || !sameList(envShape(d.env), envShape(before))) {
      st.env = d.env.filter((e: any) => e.name.trim()).map((e: any) => {
        const name = e.name.trim();
        if (!e.secret) return { name, secret: false, value: e.value };
        if (e.clear) return { name, secret: true, value: null };
        return e.value !== "" ? { name, secret: true, value: e.value } : { name, secret: true };
      });
    }
    const pass = listOf(d.passEnv);
    if (!sameList(pass, s.passEnv)) st.passEnv = pass;
    if (s.launch && d.cwd !== s.launch.cwd) st.cwd = d.cwd;
    for (const k of ["allowInstallScripts", "allowBuild", "allowRepoHooks", "reachesHome"]) if (d.opts[k] !== s.opts[k]) st[k] = d.opts[k];
    if (Object.keys(st).length) body.stdio = st;
  } else {
    const h: any = {};
    if (d.url.trim()) h.url = d.url.trim();
    const touched = d.headers.some((x: any) => x.clear || x.value !== "" || x.name.trim() !== x.was);
    if (touched || d.headers.length !== s.secrets.headers.length) {
      h.headers = d.headers.filter((x: any) => x.name.trim()).map((x: any) => (x.clear ? { name: x.name.trim(), value: null } : x.value !== "" ? { name: x.name.trim(), value: x.value } : { name: x.name.trim() }));
    }
    // (Stage 3.7r) the bearer field switches auth: a value on a server without one turns bearer on, clearing turns it off
    if (d.bearer && d.bearer.had) { if (d.bearer.clear) h.auth = "none"; else if (d.bearer.value !== "") h.bearer = d.bearer.value; }
    else if (d.bearer && d.bearer.value !== "") { h.auth = "bearer"; h.bearer = d.bearer.value; }
    if (Object.keys(h).length) body.http = h;
  }
  for (const k of ["unattended", "instructions", "maskPatterns"]) if (d[k] !== s[k]) body[k] = d[k];
  // a field left blank (or not a number) keeps its value: Number("") would send 0 (idleMin 0 = never stop)
  const lim = (k: any) => { const v = String(d.limits[k] ?? "").trim(); return v !== "" && Number.isFinite(Number(v)) ? Number(v) : s.limits[k]; };
  if (LIMIT_KEYS.some((k) => lim(k) !== s.limits[k])) body.limits = Object.fromEntries(LIMIT_KEYS.map((k) => [k, lim(k)]));
  return body;
}
/**
 * Whether saving the draft changes a field of the launch hash (design §2.6.1), so the server needs a new approval: the
 * command line, env names, plain values and which are secret, passEnv, cwd, the four opt-ins, or (http) an address on
 * another origin. A name, a secret's value, headers, limits and the switches do not.
 */
export function mcpNeedsReapproval(s: any, d: any) {
  const b: any = mcpDraftBody(d, s);
  if (b.stdio) {
    const st = b.stdio;
    if (st.line !== undefined || st.passEnv !== undefined || st.cwd !== undefined) return true;
    if (["allowInstallScripts", "allowBuild", "allowRepoHooks", "reachesHome"].some((k) => st[k] !== undefined)) return true;
    if (st.env !== undefined && !sameList(envShape(d.env), envShape(mcpDraftOf(s).env))) return true;
  }
  if (b.http && b.http.url !== undefined) {
    try { return new URL(b.http.url).origin !== (s.http ? s.http.origin : ""); } catch { return true; }
  }
  return false;
}

// ---- the add form's paste (design §6.4 mcpPastedSecrets)
/** Names that hold a credential (src/mcp/import.ts SECRET_NAME; those import makes secret entries). */
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|PWD|AUTH|CREDENTIAL|PRIVATE|COOKIE|SESSION|DSN|_URI|_URL)$/i;
/** A README placeholder (<YOUR_TOKEN>, ${input:x}, YOUR_KEY, xxx, ..., changeme): no value. */
const PLACEHOLDER = /^(<[^<>]{1,80}>|\$\{input:[^}]{1,80}\}|your[_-][a-z0-9_-]{1,60}|xxx+|\.\.\.|changeme)$/i;
/** A value that looks like a key whatever its name (common token prefixes). */
const TOKEN_LIKE = /^(sk-|sk_|rk_|pk_live|ghp_|gho_|ghs_|ghu_|github_pat_|glpat-|xox[abpr]-|AKIA|AIza|ya29\.|eyJ)[A-Za-z0-9._-]{8,}/;
/** Names that must stay plain values (src/mcp/config.ts MUST_BE_PLAIN, any case): never moved, the server refuses them as secrets. */
const MUST_BE_PLAIN = [
  /^LD_/, /^DYLD_/, /^NODE_/, /^NPM_CONFIG_/, /^PYTHON/, /^PIP_/, /^UV_/, /^BUN_/, /^DENO_/, /^JAVA_TOOL_OPTIONS$/, /^_JAVA_OPTIONS$/,
  /^JDK_JAVA_OPTIONS$/, /^GLIBC_TUNABLES$/, /^GCONV_PATH$/, /^LOCPATH$/, /^PERL5/, /^PERLLIB$/, /^RUBY/, /^GEM_/, /^BASH_ENV$/,
  /^ENV$/, /^BASHOPTS$/, /^SHELLOPTS$/, /^PS4$/, /^PROMPT_COMMAND$/, /^PATH$/, /^HOME$/, /^XDG_/, /^TMPDIR$/, /^TMP$/, /^TEMP$/,
  /_PROXY$/, /^ALL_PROXY$/, /^NO_PROXY$/, /^SSL_CERT_/, /^REQUESTS_CA_BUNDLE$/, /^CURL_CA_BUNDLE$/, /^NODE_EXTRA_CA_CERTS$/,
  /^NODE_TLS_REJECT_UNAUTHORIZED$/, /^GIT_/, /^DOCKER_/, /^KUBECONFIG$/,
];
const mustBePlain = (name: any) => MUST_BE_PLAIN.some((r) => r.test(String(name).toUpperCase()));
const movable = (name: any, v: any) => typeof v === "string" && v.trim() !== "" && !PLACEHOLDER.test(v.trim()) && !mustBePlain(name) && (SECRET_NAME.test(name) || TOKEN_LIKE.test(v.trim()));
/**
 * A pasted config or command line: the secret values move out of the text into `moved` (one entry per server, in the
 * order the text lists them, which is the order import answers: {env: {NAME: value}, headers: {Name: value}, bearer?}),
 * and `text` is the copy sent to the server and left in the box (each moved value emptied: import then asks for it).
 * JSON comes back re-indented; a command line keeps its words. Nothing moved: the same text.
 */
export function mcpPastedSecrets(text: any) {
  const raw = String(text == null ? "" : text);
  const s = raw.trim();
  // (Stage 3.7r) a README's `"name": {...}` fragment is read as the object it is part of, as import reads it
  let frag;
  if (s.startsWith('"')) { try { const f = JSON.parse(`{${s.replace(/,\s*$/, "")}}`); if (isObj(f)) frag = f; } catch {} }
  if (s.startsWith("{") || frag) {
    let j = frag;
    if (!j) { try { j = JSON.parse(s); } catch { return { text: raw, moved: [] }; } }
    if (!isObj(j)) return { text: raw, moved: [] };
    const map = isObj(j.mcpServers) ? j.mcpServers : isObj(j.servers) ? j.servers : null;
    const one = (o: any) => isObj(o) && (typeof o.command === "string" || typeof o.url === "string" || typeof o.serverUrl === "string" || typeof o.httpUrl === "string");
    // a fragment's servers (`"a": {...}, "b": {...}`): each value a server, as import's fromJson reads them
    const vals = Object.values(j);
    const entries = map ? Object.values(map) : !one(j) && vals.length && vals.every(one) ? vals : [j];
    let any = false;
    const moved = entries.map((o) => {
      const m: any = { env: {}, headers: {} };
      if (!isObj(o)) return m;
      if (isObj(o.env)) for (const [k, v] of Object.entries<any>(o.env)) if (movable(k, v)) { m.env[k] = v.trim(); o.env[k] = ""; any = true; }
      if (isObj(o.headers)) {
        for (const [k, v] of Object.entries(o.headers)) {
          if (typeof v !== "string" || !v.trim() || PLACEHOLDER.test(v.trim())) continue;
          const b = /^authorization$/i.test(k) ? /^Bearer\s+(\S+)$/i.exec(v.trim()) : null;
          if (b) { if (PLACEHOLDER.test(b[1])) continue; m.bearer = b[1]; o.headers[k] = "Bearer "; }
          else { m.headers[k] = v.trim(); o.headers[k] = ""; }
          any = true;
        }
      }
      return m;
    });
    return any ? { text: JSON.stringify(j, null, 2), moved } : { text: raw, moved };
  }
  // a command line: leading NAME=value words, docker's (and another client's add line's) -e / --env NAME=value, and
  // (Stage 3.7r) an `Authorization: Bearer <token>` header's token (claude mcp add -H ...: the box keeps `Bearer '`)
  const words = s.split(/\s+/);
  const m: any = { env: {}, headers: {} };
  let any = false, lead = true;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (i >= 2 && /^Bearer$/i.test(w) && /^['"]?Authorization:$/i.test(words[i - 1]) && i + 1 < words.length) {
      const q = /^(.*?)(['"]?)$/.exec(words[i + 1])!;
      if (q[1] && !PLACEHOLDER.test(q[1])) { m.bearer = q[1]; words[i + 1] = q[2]; any = true; }
      lead = false;
      i++;
      continue;
    }
    const kvm = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(w);
    const isEnvFlag = i > 0 && (words[i - 1] === "-e" || words[i - 1] === "--env");
    if (kvm && (lead || isEnvFlag)) {
      const v = kvm[2].replace(/^(['"])(.*)\1$/, "$2");
      if (movable(kvm[1], v)) { m.env[kvm[1]] = v; words[i] = `${kvm[1]}=`; any = true; }
      continue;
    }
    if (!kvm && !(w === "-e" || w === "--env")) lead = false;
  }
  return any ? { text: words.join(" "), moved: [m] } : { text: raw, moved: s ? [m] : [] };
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, {
    mcpToolBadge,
    mcpView, mcpStatus, mcpInstallLine, mcpApprovalLine, mcpSecretsLine, mcpEffectiveText, mcpMerge, mcpApprovalBody, mcpAckBody,
    mcpDraftOf, mcpDraftBody, mcpNeedsReapproval, mcpPastedSecrets, mcpClip, mcpStderrLines, mcpErrorText, mcpVisible, MCP_ERROR_CODES,
    mcpApprovalPending, mcpToolPattern, mcpToolList, mcpToolPlain, MCP_LIMIT_RANGES, mcpLimitError, mcpVersionExact, mcpLaunchLine, mcpWhere,
    MCP_RUNTIME_PATH_MAX, mcpRuntimePathError, mcpRuntimeLost,
  });
}
