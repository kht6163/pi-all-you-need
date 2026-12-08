// (Stage 8.8w2, D432) What the first screen takes of ssh.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of ssh.ts (a chunk takes a module whole); ssh.ts
// imports these back and exports them as before. (Stage 9.1g, D442) The list's shape check and merge (sshView, sshMerge)
// are ssh.ts's: only the list's lazy module (web/features/ssh/list.ts) reads a list.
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
export const SSH_REASONS = Object.freeze([...SSH_FAILED_REASONS, ...SSH_LATCHED_REASONS]);
export const SSH_SHELL_CHOICES = Object.freeze(["auto", "bash", "pwsh", "powershell"]);
export const SSH_OSES = Object.freeze(["linux", "darwin", "windows"]);
/** SSH_LIMITS' ranges the form checks before sending (channels, idleMin; and the login question's text). */
export const SSH_FORM_LIMITS = Object.freeze({ channels: { default: 8, min: 1, max: 64 }, idleMin: { default: 10, min: 1, max: 480 }, promptChars: 200, answerBytes: 1024 });
const PROMPT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const str = (x: any, d = "") => (typeof x === "string" ? x : d);
export const num = (x: any, d = 0) => (typeof x === "number" && Number.isFinite(x) ? x : d);
export const isObj = (x: any) => !!x && typeof x === "object" && !Array.isArray(x);
export const oneOf = (x: any, list: any, d: any) => (list.includes(x) ? x : d);
/** A server or host string with its control and format characters shown as \u{…} (line breaks, bidi overrides, zero-width). */
export const sshVisible = (x: any) => String(x == null ? "" : x).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
export const clip = (x: any, n: any) => { const s = str(x); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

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
  // (Stage 10.6s, D527) kind "keychain": the Mac's login keychain (its dialog's words are its own; the prompt is not shown)
  return { id: ev.id, hostId: ev.hostId, prompt: sshVisible(clip(str(ev.prompt), SSH_FORM_LIMITS.promptChars)), echo: ev.echo === true, expires: num(ev.expires), ...(ev.kind === "keychain" && { kind: "keychain" }) };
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
