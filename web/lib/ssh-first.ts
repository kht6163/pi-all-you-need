// (Stage 8.8w2, D432) What the first screen takes of ssh.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of ssh.ts (a chunk takes a module whole); ssh.ts
// imports these back and exports them as before.
import type { LibRoot } from "./core";
import { requestErrorText } from "./core-errors";
import { registerSettingsTab } from "./core-models";
import { fmtClock } from "./core-sessions";

let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const I18N = () => root.PiaynI18n;
export const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);
// ---- src/ssh/types.ts, mirrored (tests/ui-ssh.test.ts pins every one equal to the server's)
export const SSH_HOST_ID = /^h[a-z0-9]{10}$/;
export const SSH_HOST_NAME_MAX = 40;
export const SSH_DEST_MAX = 255;
export const SSH_HOST_STATES = Object.freeze(["off", "idle", "connecting", "auth", "ready", "failed", "latched"]);
export const SSH_FAILED_REASONS = Object.freeze(["unreachable", "timeout", "dns", "helper_failed"]);
export const SSH_LATCHED_REASONS = Object.freeze([
  "auth_failed", "host_key_unknown", "host_key_changed", "config_error", "config_changed", "client_missing", "client_too_old",
  "runtime_missing", "runtime_too_old", "os_unsupported", "socket_path_long", "remote_is_server", "auth_needed",
  "sftp_unavailable",
]);
const SSH_REASONS = Object.freeze([...SSH_FAILED_REASONS, ...SSH_LATCHED_REASONS]);
export const SSH_SHELL_CHOICES = Object.freeze(["auto", "bash", "pwsh", "powershell"]);
export const SSH_OSES = Object.freeze(["linux", "darwin", "windows"]);
/** SSH_LIMITS' ranges the form checks before sending (channels, idleMin; and the login question's text). */
export const SSH_FORM_LIMITS = Object.freeze({ channels: { default: 8, min: 1, max: 64 }, idleMin: { default: 10, min: 1, max: 480 }, promptChars: 200, answerBytes: 1024 });
const PROMPT_ID = /^[A-Za-z0-9_-]{1,64}$/;

const str = (x: any, d = "") => (typeof x === "string" ? x : d);
const strOrNull = (x: any) => (typeof x === "string" ? x : null);
const num = (x: any, d = 0) => (typeof x === "number" && Number.isFinite(x) ? x : d);
const numOrNull = (x: any) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const intIn = (x: any, min: any, max: any) => (Number.isInteger(x) && x >= min && x <= max ? x : null);
const bool = (x: any) => x === true;
const strs = (x: any) => (Array.isArray(x) ? x.filter((s) => typeof s === "string") : []);
export const isObj = (x: any) => !!x && typeof x === "object" && !Array.isArray(x);
export const oneOf = (x: any, list: any, d: any) => (list.includes(x) ? x : d);
/** A server or host string with its control and format characters shown as \u{…} (line breaks, bidi overrides, zero-width). */
export const sshVisible = (x: any) => String(x == null ? "" : x).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
export const clip = (x: any, n: any) => { const s = str(x); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

// ---- the view (GET /api/ssh): {enabled, auth, rev, boot, publicKey, hosts: [host + state + its info + projects]}
/** A reason's params (the code's own): finite numbers and strings of at most 100 characters. */
function paramsOf(p: any) {
  if (!isObj(p)) return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(p)) {
    if (!/^\w{1,40}$/.test(k)) continue;
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (typeof v === "string") out[k] = clip(v, 100);
  }
  return Object.keys(out).length ? out : null;
}
/** POST /api/ssh/resolve's answer (SshResolveSummary), whitelisted; null when it is not one. */
export function sshSummaryOf(s: any) {
  if (!isObj(s) || typeof s.hash !== "string" || !s.hash) return null;
  return {
    hostname: str(s.hostname), user: str(s.user), port: num(s.port), proxyJump: strs(s.proxyJump),
    proxyCommand: bool(s.proxyCommand), knownHostsCommand: bool(s.knownHostsCommand), pkcs11: bool(s.pkcs11), matchExec: bool(s.matchExec),
    identityFiles: strs(s.identityFiles), userKnownHostsFiles: strs(s.userKnownHostsFiles), hash: s.hash,
  };
}
function platformOf(p: any) {
  if (!isObj(p)) return null;
  const rt = isObj(p.runtime) && typeof p.runtime.path === "string" ? { kind: p.runtime.kind === "node" ? "node" : "bun", path: p.runtime.path, version: str(p.runtime.version) } : null;
  return {
    os: oneOf(p.os, SSH_OSES, "linux"), arch: clip(p.arch, 20), flavor: p.flavor === "win32" ? "win32" : "posix", home: str(p.home),
    family: oneOf(p.family, ["posix", "cmd", "powershell"], "posix"), shell: clip(p.shell, 20), runtime: rt,
  };
}
/** One host of the list, field by field; a malformed one is null. */
function hostOf(h: any) {
  if (!isObj(h) || typeof h.id !== "string" || !SSH_HOST_ID.test(h.id) || typeof h.dest !== "string") return null;
  const state = oneOf(h.state, SSH_HOST_STATES, "idle");
  const reason = (state === "failed" || state === "latched") && SSH_REASONS.includes(h.reason) ? h.reason : null;
  return {
    id: h.id, name: clip(str(h.name) || h.dest, SSH_HOST_NAME_MAX), dest: clip(h.dest, SSH_DEST_MAX),
    user: strOrNull(h.user), port: intIn(h.port, 1, 65535), runtime: strOrNull(h.runtime),
    channels: intIn(h.channels, SSH_FORM_LIMITS.channels.min, SSH_FORM_LIMITS.channels.max),
    idleMin: intIn(h.idleMin, SSH_FORM_LIMITS.idleMin.min, SSH_FORM_LIMITS.idleMin.max),
    shell: oneOf(h.shell, SSH_SHELL_CHOICES, null), platform: platformOf(h.platform),
    state, reason, params: reason ? paramsOf(h.params) : null, since: num(h.since), retryAt: numOrNull(h.retryAt),
    projects: Math.max(0, Math.floor(num(h.projects))),
    // how the last master logged in (a password host gets the "install your public key" offer)
    login: h.login === "password" || h.login === "key" ? h.login : null,
    summary: sshSummaryOf(h.summary),
  };
}
/** GET /api/ssh's answer as the tab keeps it. */
export function sshView(body: any) {
  const b = isObj(body) ? body : {};
  const pk = isObj(b.publicKey) && typeof b.publicKey.sha256 === "string" ? { type: str(b.publicKey.type), sha256: b.publicKey.sha256 } : null;
  return {
    enabled: b.enabled === true, auth: b.auth === "token" ? "token" : "off", rev: num(b.rev), boot: str(b.boot), publicKey: pk,
    hosts: Array.isArray(b.hosts) ? b.hosts.map(hostOf).filter(Boolean) : [],
  };
}
/**
 * `event: ssh` {hosts: [{id, state, reason?, params?, since, retryAt?}], rev, boot} against the view shown: {view, reload,
 * changed}. Another boot, a revision past the view's (a host added, edited or removed), or a host the event and the view
 * do not share: reload (a GET when the tab shows). An older revision: nothing. The same revision: the states merged in
 * place (no request); `changed` lists the hosts whose state or reason moved.
 */
export function sshMerge(view: any, event: any) {
  let ev = event;
  if (typeof ev === "string") { try { ev = JSON.parse(ev); } catch { return { view, reload: false, changed: [] }; } }
  if (!isObj(ev) || typeof ev.rev !== "number" || typeof ev.boot !== "string" || !Array.isArray(ev.hosts)) return { view, reload: false, changed: [] };
  if (!view) return { view, reload: true, changed: [] };
  if (ev.boot !== view.boot || ev.rev > view.rev) return { view, reload: true, changed: [] };
  if (ev.rev < view.rev) return { view, reload: false, changed: [] };
  const got = new Map(ev.hosts.filter((x: any) => isObj(x) && typeof x.id === "string").map((x: any) => [x.id, x]));
  if (got.size !== view.hosts.length || view.hosts.some((h: any) => !got.has(h.id))) return { view, reload: true, changed: [] };
  const changed: any = [];
  const hosts = view.hosts.map((h: any) => {
    const e: any = got.get(h.id);
    const state = oneOf(e.state, SSH_HOST_STATES, h.state);
    const reason = (state === "failed" || state === "latched") && SSH_REASONS.includes(e.reason) ? e.reason : null;
    // (Stage 6.6x, D361) the event's params when it has them (a host latched in the background says why at once); an
    // older server's event has none: kept while the reason stays
    const params = !reason ? null : isObj(e.params) ? paramsOf(e.params) : reason === h.reason ? h.params : null;
    if (state === h.state && reason === h.reason && num(e.since, h.since) === h.since && numOrNull(e.retryAt) === h.retryAt && JSON.stringify(params) === JSON.stringify(h.params)) return h;
    if (state !== h.state || reason !== h.reason) changed.push(h.id);
    return { ...h, state, reason, params, since: num(e.since, h.since), retryAt: numOrNull(e.retryAt) };
  });
  return { view: changed.length || hosts.some((h: any, i: any) => h !== view.hosts[i]) ? { ...view, hosts } : view, reload: false, changed };
}
/** How a host's destination reads on its card: user@dest:port as stored. */
export const sshDestText = (h: any) => `${h.user ? `${h.user}@` : ""}${h.dest}${h.port ? `:${h.port}` : ""}`;

// ---- a card's state (§9: connected · waiting · connecting · failed (why, next try) · blocked (why and the fix))
/** A host reason as a sentence (err.ssh_<reason>), its params filled; a placeholder the host did not fill is dropped. */
export function sshReasonText(reason: any, params: any) {
  if (!SSH_REASONS.includes(reason)) return "";
  const text = requestErrorText(`ssh_${reason}`, "", params || {});
  return text.replace(/\s*[(（]\{\w+\}[^)）]*[)）]/g, "").replace(/\{\w+\}/g, "…");
}
/** The reasons with a "how to fix it" line of their own (ssh.fix.<reason>; the others: the reason's text says it). */
const FIXES = ["host_key_unknown", "host_key_changed", "auth_failed", "runtime_missing", "remote_is_server", "config_changed", "auth_needed", "config_error", "sftp_unavailable"];
/**
 * (Stage 6.6u, D359) A ProxyJump piayn cannot rebuild (src/ssh/resolve.ts): ssh_config_error's params say why, too
 * many hops ({jump: "hops", hops, max}) or a hop it cannot write again ({jump: "form"}); its own line instead of
 * "check it with ssh -G", which finds nothing wrong there. "" for anything else. The add form's message adds it too.
 */
export function sshJumpFix(code: any, params: any) {
  if (code !== "ssh_config_error" || !isObj(params)) return "";
  if (params.jump === "hops") return t("ssh.fix.jumpHops", { hops: num(params.hops), max: num(params.max) });
  return params.jump === "form" ? t("ssh.fix.jumpForm") : "";
}
/** The dot's tone of a state (ok, busy, warn, danger, muted). */
export const sshTone = (state: any) => ({ ready: "ok", connecting: "busy", auth: "busy", failed: "warn", latched: "danger" } as any)[state] || "muted";
/**
 * A card's state: {state, tone, text, fix, actions}. `actions` are what the card offers for it, in order: connect,
 * retry, answer (a login question waits: `waiting`), hostKey, approve, disconnect, installKey (a host logged in with a
 * password). The edit and remove buttons are always there (the caller adds them). `enabled`: the ssh switch.
 */
export function sshStateLine(h: any, enabled: any, waiting: any) {
  const out = (state: any, tone: any, text: any, actions: any, fix = "") => ({ state, tone, text, fix, actions });
  if (!enabled || h.state === "off") return out("off", "muted", t("ssh.st.off"), []);
  if (h.state === "idle") return out("idle", "muted", t("ssh.st.idle"), ["connect"]);
  if (h.state === "connecting") return out("connecting", "busy", t("ssh.st.connecting"), []);
  if (h.state === "auth") return out("auth", "busy", t("ssh.st.auth"), waiting ? ["answer"] : []);
  if (h.state === "ready") {
    const how = h.login === "password" ? t("ssh.login.password") : h.login === "key" ? t("ssh.login.key") : "";
    return out("ready", "ok", how ? `${t("ssh.st.ready")} · ${how}` : t("ssh.st.ready"), h.login === "password" ? ["disconnect", "installKey"] : ["disconnect"]);
  }
  const why = h.reason ? sshReasonText(h.reason, h.params) : "";
  if (h.state === "failed") {
    const next = h.retryAt ? t("ssh.st.retryAt", { time: fmtClock(h.retryAt) }) : "";
    return out("failed", "warn", [t("ssh.st.failed"), why, next].filter(Boolean).join(" · "), ["retry"]);
  }
  // latched: the owner has to act
  const fix = sshJumpFix(`ssh_${h.reason}`, h.params) || (h.reason && FIXES.includes(h.reason) ? t(`ssh.fix.${h.reason}`, { dest: sshDestText(h) }) : "");
  const act = h.reason === "host_key_unknown" || h.reason === "host_key_changed" ? ["hostKey"] : h.reason === "config_changed" ? ["approve"] : h.reason === "auth_needed" ? ["connect"] : ["retry"];
  return out("latched", "danger", [t("ssh.st.latched"), why].filter(Boolean).join(" · "), act, fix);
}

// ---- the login question (`event: ssh-auth`, §5.8, Q12)
/**
 * `event: ssh-auth`: {id, hostId, prompt, echo, expires} (a question, answered once by any tab) or {id, done: true}
 * (answered, cancelled or expired: every tab closes it). The prompt is the host's text: clipped, control characters
 * shown, set as text. null for anything else.
 */
export function sshAuthOf(data: any) {
  let ev = data;
  if (typeof ev === "string") { try { ev = JSON.parse(ev); } catch { return null; } }
  if (!isObj(ev) || typeof ev.id !== "string" || !PROMPT_ID.test(ev.id)) return null;
  if (ev.done === true) return { id: ev.id, done: true };
  if (typeof ev.hostId !== "string" || !SSH_HOST_ID.test(ev.hostId)) return null;
  return { id: ev.id, hostId: ev.hostId, prompt: sshVisible(clip(str(ev.prompt), SSH_FORM_LIMITS.promptChars)), echo: ev.echo === true, expires: num(ev.expires) };
}
/** Seconds left of a question at `now` (0 when it expired). */
export const sshTimeLeft = (q: any, now: any) => Math.max(0, Math.ceil((num(q && q.expires) - now) / 1000));
/** An answer fits the server's cap (SSH_LIMITS.answerBytes, UTF-8). */
export const sshAnswerFits = (s: any) => new TextEncoder().encode(String(s)).length <= SSH_FORM_LIMITS.answerBytes;

// ---- remote projects (a row's "devbox:~/proj" is lib.js projectPlace: the hub's rows use it too)
/** The host of a remote project row ({id, name}), or null for a folder on this machine. */
export const sshProjectHost = (p: any) => (isObj(p) && isObj(p.host) && typeof p.host.id === "string" && SSH_HOST_ID.test(p.host.id) ? { id: p.host.id, name: str(p.host.name) || p.host.id } : null);
/** The picker's remote group: the hosts (none while the switch is off), each with its dot. */
export const sshPickerHosts = (view: any) => (view && view.enabled ? view.hosts.map((h: any) => ({ id: h.id, name: h.name, tone: sshTone(h.state), state: h.state })) : []);

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("ssh");
}

/** (Stage 8.8w2) index.ts's install: the registrations (ssh.ts's install puts the names on the object). */
export function install(r: any): void {
  root = r;
  register();
}
