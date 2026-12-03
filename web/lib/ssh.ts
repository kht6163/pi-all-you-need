// Settings > SSH (Stage 3.9f, D166; the wiki's SSH remote projects design §9, §4.4–§4.6): the SSH hosts from GET /api/ssh
// (src/features/ssh.ts). The tab (between spend and webhooks: lib.d names sort it there, before general), the list of
// src/ssh/types.ts SSH_ERRORS' codes (each reads its err.<code>, in the dictionaries since 3.9a), and the pure helpers
// public/app.d/ssh.js renders with: the view's shape check (sshView: only known fields), the live event's merge (sshMerge:
// rev / boot as mcpMerge), the destination parser of the add form (sshParseDest: an alias, user@host, user@host:port or
// host:port split into {dest, user?, port?}; an IPv6 literal only through a config alias — the rules of types.ts, mirrored
// here and pinned equal by tests/ui-ssh.test.ts), the add / edit bodies (sshDraftBody, sshEditBody), a card's state line
// and actions (sshStateLine), the confirm dialog's rows for a resolve summary (sshSummaryBody, with the "no sandbox" and
// the auth-off warnings and the rows that changed since the approved summary) and for a host-key scan (sshKeyBody), the
// login question's shape (sshAuthOf), and the remote project helpers (sshProjectHost; sshPickerHosts: the picker's remote
// group; a row's "host:path" is lib.js projectPlace, which the hub's rows use). Every string a server or a remote host sends (names, prompts, paths, errors) is shown by the
// caller as text (textContent), never parsed as markup; control and format characters are made visible (sshVisible).
export function install(root: any): void {
  const api = root.PiaynLib;
  const I18N = () => root.PiaynI18n;
  const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);
  api.registerSettingsTab("ssh");
  const SSH_ERROR_CODES = Object.freeze([
    "ssh_unreachable", "ssh_timeout", "ssh_dns", "ssh_helper_failed", "ssh_auth_failed", "ssh_host_key_unknown", "ssh_host_key_changed",
    "ssh_config_error", "ssh_config_changed", "ssh_client_missing", "ssh_client_too_old", "ssh_runtime_missing", "ssh_runtime_too_old",
    "ssh_os_unsupported", "ssh_socket_path_long", "ssh_remote_is_server", "ssh_auth_needed", "ssh_sftp_unavailable",
    "ssh_off", "ssh_no_host", "ssh_unreadable", "no_such_host", "no_such_prompt", "host_exists", "host_in_use", "too_many_hosts", "bad_dest",
    "bad_host_name", "bad_user", "bad_port", "bad_runtime", "bad_channels", "bad_idle", "bad_host_shell", "ssh_stale", "ssh_busy",
    "remote_unsupported", "resolve_rate", "key_install_failed", "admin_authorized_keys", "no_public_key",
  ]);
  // ---- src/ssh/types.ts, mirrored (tests/ui-ssh.test.ts pins every one equal to the server's)
  const SSH_HOST_ID = /^h[a-z0-9]{10}$/;
  const SSH_HOST_NAME_MAX = 40;
  const SSH_DEST = /^[A-Za-z0-9_][A-Za-z0-9._@:+-]*$/;
  const SSH_DEST_MAX = 255;
  const SSH_USER = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;
  const SSH_RUNTIME_POSIX = /^\/[A-Za-z0-9/._+-]{1,255}$/;
  const SSH_RUNTIME_WIN32 = /^[A-Za-z]:\\[A-Za-z0-9\\ ._()+-]{1,255}$/;
  const SSH_HOST_STATES = Object.freeze(["off", "idle", "connecting", "auth", "ready", "failed", "latched"]);
  const SSH_FAILED_REASONS = Object.freeze(["unreachable", "timeout", "dns", "helper_failed"]);
  const SSH_LATCHED_REASONS = Object.freeze([
    "auth_failed", "host_key_unknown", "host_key_changed", "config_error", "config_changed", "client_missing", "client_too_old",
    "runtime_missing", "runtime_too_old", "os_unsupported", "socket_path_long", "remote_is_server", "auth_needed",
    "sftp_unavailable",
  ]);
  const SSH_REASONS = Object.freeze([...SSH_FAILED_REASONS, ...SSH_LATCHED_REASONS]);
  const SSH_SHELL_CHOICES = Object.freeze(["auto", "bash", "pwsh", "powershell"]);
  const SSH_OSES = Object.freeze(["linux", "darwin", "windows"]);
  /** SSH_LIMITS' ranges the form checks before sending (channels, idleMin; and the login question's text). */
  const SSH_FORM_LIMITS = Object.freeze({ channels: { default: 8, min: 1, max: 64 }, idleMin: { default: 10, min: 1, max: 480 }, promptChars: 200, answerBytes: 1024 });
  const PROMPT_ID = /^[A-Za-z0-9_-]{1,64}$/;

  const str = (x: any, d = "") => (typeof x === "string" ? x : d);
  const strOrNull = (x: any) => (typeof x === "string" ? x : null);
  const num = (x: any, d = 0) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  const numOrNull = (x: any) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const intIn = (x: any, min: any, max: any) => (Number.isInteger(x) && x >= min && x <= max ? x : null);
  const bool = (x: any) => x === true;
  const strs = (x: any) => (Array.isArray(x) ? x.filter((s) => typeof s === "string") : []);
  const isObj = (x: any) => !!x && typeof x === "object" && !Array.isArray(x);
  const oneOf = (x: any, list: any, d: any) => (list.includes(x) ? x : d);
  /** A server or host string with its control and format characters shown as \u{…} (line breaks, bidi overrides, zero-width). */
  const sshVisible = (x: any) => String(x == null ? "" : x).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
  const clip = (x: any, n: any) => { const s = str(x); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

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
  function sshSummaryOf(s: any) {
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
  function sshView(body: any) {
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
  function sshMerge(view: any, event: any) {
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

  // ---- the add form
  /**
   * The destination box: an alias of ~/.ssh/config, `host`, `user@host`, `host:port` or `user@host:port` (§4.3: the
   * server takes the three fields split). {dest, user?, port?} or {error: bad_dest | bad_user | bad_port}. An IPv6
   * literal (more than one ":", or brackets) is refused: it goes through a config alias's HostName.
   */
  function sshParseDest(text: any) {
    const s = String(text == null ? "" : text).trim();
    if (!s || s.length > SSH_DEST_MAX || s.includes("[") || s.includes("]")) return { error: "bad_dest" };
    const at = s.split("@");
    if (at.length > 2) return { error: "bad_dest" };
    const user = at.length === 2 ? at[0] : null, rest = at.length === 2 ? at[1] : at[0];
    if (user !== null && !SSH_USER.test(user)) return { error: "bad_user" };
    const colon = rest.split(":");
    if (colon.length > 2) return { error: "bad_dest" };
    const host = colon[0];
    let port = null;
    if (colon.length === 2) {
      if (!/^\d{1,5}$/.test(colon[1])) return { error: host && SSH_DEST.test(host) ? "bad_port" : "bad_dest" };
      port = Number(colon[1]);
      if (port < 1 || port > 65535) return { error: "bad_port" };
    }
    if (!host || !SSH_DEST.test(host) || host.startsWith("-")) return { error: "bad_dest" };
    return { dest: host, ...(user !== null ? { user } : {}), ...(port !== null ? { port } : {}) };
  }
  /** How a host's destination reads on its card: user@dest:port as stored. */
  const sshDestText = (h: any) => `${h.user ? `${h.user}@` : ""}${h.dest}${h.port ? `:${h.port}` : ""}`;
  /** A runtime path the owner typed: absolute posix or Windows (types.ts SSH_RUNTIME_*). */
  const sshRuntimeOk = (x: any) => SSH_RUNTIME_POSIX.test(x) || SSH_RUNTIME_WIN32.test(x);
  /** The form's number fields: blank = the default (null), else an integer in range or an error. */
  function intField(text: any, r: any) {
    const v = String(text == null ? "" : text).trim();
    if (v === "") return { value: null };
    return /^\d{1,4}$/.test(v) && Number(v) >= r.min && Number(v) <= r.max ? { value: Number(v) } : { error: true };
  }
  /** The name, runtime, channels, idle minutes and shell of a form; {fields} or {error, params, field}. */
  function formFields(d: any): any {
    const out: any = {};
    const name = String(d.name == null ? "" : d.name).trim();
    if (name.length > SSH_HOST_NAME_MAX || /[\p{Cc}]/u.test(name)) return { error: "bad_host_name", params: { max: SSH_HOST_NAME_MAX }, field: "name" };
    if (name) out.name = name;
    const runtime = String(d.runtime == null ? "" : d.runtime).trim();
    if (runtime && !sshRuntimeOk(runtime)) return { error: "bad_runtime", field: "runtime" };
    if (runtime) out.runtime = runtime;
    const ch = intField(d.channels, SSH_FORM_LIMITS.channels);
    if (ch.error) return { error: "bad_channels", params: { min: SSH_FORM_LIMITS.channels.min, max: SSH_FORM_LIMITS.channels.max }, field: "channels" };
    if (ch.value !== null) out.channels = ch.value;
    const idle = intField(d.idle, SSH_FORM_LIMITS.idleMin);
    if (idle.error) return { error: "bad_idle", params: { min: SSH_FORM_LIMITS.idleMin.min, max: SSH_FORM_LIMITS.idleMin.max }, field: "idle" };
    if (idle.value !== null) out.idleMin = idle.value;
    if (d.shell && d.shell !== "auto") { if (!SSH_SHELL_CHOICES.includes(d.shell)) return { error: "bad_host_shell", field: "shell" }; out.shell = d.shell; }
    return { fields: out };
  }
  /**
   * POST /api/ssh/hosts's body from the add form (without `expect`, the confirm dialog's hash): the destination split,
   * the optional fields only when given. {body, resolve} (resolve: POST /api/ssh/resolve's body) or {error, params?, field}.
   */
  function sshDraftBody(d: any) {
    const dest = sshParseDest(d && d.dest);
    if (dest.error) return { error: dest.error, field: "dest" };
    const f = formFields(d || {});
    if (f.error) return f;
    return { body: { ...dest, ...f.fields }, resolve: dest };
  }
  /** The edit form's draft from a host (what the form shows). */
  const sshEditDraft = (h: any) => ({ id: h.id, name: h.name, runtime: h.runtime || "", channels: h.channels === null ? "" : String(h.channels), idle: h.idleMin === null ? "" : String(h.idleMin), shell: h.shell || "auto" });
  /**
   * POST /api/ssh/hosts/:id's body: only what changed ({} when nothing did), or {error, params?, field}. A cleared runtime,
   * channels or idle field goes back to the default (null).
   */
  function sshEditBody(h: any, d: any) {
    const f = formFields({ ...d, name: String(d.name || "").trim() || h.name });
    if (f.error) return f;
    const body: any = {};
    if ((f.fields.name || h.name) !== h.name) body.name = f.fields.name;
    const rt = f.fields.runtime || null;
    if (rt !== (h.runtime || null)) body.runtime = rt;
    const ch = f.fields.channels ?? null;
    if (ch !== h.channels) body.channels = ch;
    const idle = f.fields.idleMin ?? null;
    if (idle !== h.idleMin) body.idleMin = idle;
    const sh = f.fields.shell || "auto";
    if (h.platform && h.platform.os === "windows" && sh !== (h.shell || "auto")) body.shell = sh;
    return { body };
  }

  // ---- a card's state (§9: connected · waiting · connecting · failed (why, next try) · blocked (why and the fix))
  /** A host reason as a sentence (err.ssh_<reason>), its params filled; a placeholder the host did not fill is dropped. */
  function sshReasonText(reason: any, params: any) {
    if (!SSH_REASONS.includes(reason)) return "";
    const text = api.requestErrorText(`ssh_${reason}`, "", params || {});
    return text.replace(/\s*[(（]\{\w+\}[^)）]*[)）]/g, "").replace(/\{\w+\}/g, "…");
  }
  /** The reasons with a "how to fix it" line of their own (ssh.fix.<reason>; the others: the reason's text says it). */
  const FIXES = ["host_key_unknown", "host_key_changed", "auth_failed", "runtime_missing", "remote_is_server", "config_changed", "auth_needed", "config_error", "sftp_unavailable"];
  /**
   * (Stage 6.6u, D359) A ProxyJump piayn cannot rebuild (src/ssh/resolve.ts): ssh_config_error's params say why, too
   * many hops ({jump: "hops", hops, max}) or a hop it cannot write again ({jump: "form"}); its own line instead of
   * "check it with ssh -G", which finds nothing wrong there. "" for anything else. The add form's message adds it too.
   */
  function sshJumpFix(code: any, params: any) {
    if (code !== "ssh_config_error" || !isObj(params)) return "";
    if (params.jump === "hops") return t("ssh.fix.jumpHops", { hops: num(params.hops), max: num(params.max) });
    return params.jump === "form" ? t("ssh.fix.jumpForm") : "";
  }
  /** The dot's tone of a state (ok, busy, warn, danger, muted). */
  const sshTone = (state: any) => ({ ready: "ok", connecting: "busy", auth: "busy", failed: "warn", latched: "danger" } as any)[state] || "muted";
  /**
   * A card's state: {state, tone, text, fix, actions}. `actions` are what the card offers for it, in order: connect,
   * retry, answer (a login question waits: `waiting`), hostKey, approve, disconnect, installKey (a host logged in with a
   * password). The edit and remove buttons are always there (the caller adds them). `enabled`: the ssh switch.
   */
  function sshStateLine(h: any, enabled: any, waiting: any) {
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
      const next = h.retryAt ? t("ssh.st.retryAt", { time: api.fmtClock(h.retryAt) }) : "";
      return out("failed", "warn", [t("ssh.st.failed"), why, next].filter(Boolean).join(" · "), ["retry"]);
    }
    // latched: the owner has to act
    const fix = sshJumpFix(`ssh_${h.reason}`, h.params) || (h.reason && FIXES.includes(h.reason) ? t(`ssh.fix.${h.reason}`, { dest: sshDestText(h) }) : "");
    const act = h.reason === "host_key_unknown" || h.reason === "host_key_changed" ? ["hostKey"] : h.reason === "config_changed" ? ["approve"] : h.reason === "auth_needed" ? ["connect"] : ["retry"];
    return out("latched", "danger", [t("ssh.st.latched"), why].filter(Boolean).join(" · "), act, fix);
  }
  /** A host's OS line: "Linux · x64 · bun 1.2.3" / "Windows · x64 · pwsh"; "" before the first probe. */
  function sshPlatformText(h: any) {
    const p = h.platform;
    if (!p) return "";
    const os = t(`ssh.os.${p.os}`);
    const rt = p.runtime ? `${p.runtime.kind} ${p.runtime.version}`.trim() : "";
    return [os, p.arch, p.os === "windows" ? p.shell : "", rt].filter(Boolean).map(sshVisible).join(" · ");
  }

  // ---- the confirm dialogs: [class, text] paragraphs for confirmDanger. Rows are pairs: ["ssh-cf-k", label] then
  // ["ssh-cf-v", value] (css.d/ssh.css lays them out as a two-column grid); ["cf-warn ssh-cf-w", text] /
  // ["cf-note ssh-cf-w", text] span both columns.
  const yesNo = (v: any) => t(v ? "ssh.cf.yes" : "ssh.cf.no");
  /** The summary's rows as [label, value, mono] (one row per hop and per file). */
  function summaryRows(s: any) {
    const rows = [[t("ssh.cf.hostname"), s.hostname, true], [t("ssh.cf.user"), s.user, true], [t("ssh.cf.port"), String(s.port || ""), true]];
    const list = (label: any, arr: any) => { if (!arr.length) rows.push([label, t("ssh.cf.none"), false]); else arr.forEach((x: any, i: any) => rows.push([arr.length > 1 ? `${label} ${i + 1}` : label, x, true])); };
    list(t("ssh.cf.proxyJump"), s.proxyJump);
    rows.push([t("ssh.cf.proxyCommand"), yesNo(s.proxyCommand), false], [t("ssh.cf.knownHostsCommand"), yesNo(s.knownHostsCommand), false],
      [t("ssh.cf.pkcs11"), yesNo(s.pkcs11), false], [t("ssh.cf.matchExec"), yesNo(s.matchExec), false]);
    list(t("ssh.cf.identityFile"), s.identityFiles);
    list(t("ssh.cf.knownHostsFile"), s.userKnownHostsFiles);
    return rows;
  }
  /**
   * The add / approve dialog (§9): the warnings first (no sandbox: the host's whole account; auth off: anyone who reaches
   * this server can run commands there; the owner's ProxyCommand: piayn cannot enforce the options inside it), then what
   * `ssh -G` says, row by row, the hash's first 12 characters last. `o.before` (config_changed): a lede says the settings
   * changed, and when it is the approved summary the rows whose value moved are marked. `o.auth`: "off" or "token".
   */
  function sshSummaryBody(summary: any, o: any = {}) {
    const s: any = sshSummaryOf(summary) || sshSummaryOf({ hash: "-" });
    const rows = [];
    if (o.before !== undefined) rows.push(["cf-note ssh-cf-w", t("ssh.cf.changedLede")]);
    rows.push(["cf-warn ssh-cf-w", t("ssh.cf.noSandbox")]);
    if (o.auth !== "token") rows.push(["cf-warn ssh-cf-w", t("ssh.cf.authOff")]);
    if (s.proxyCommand) rows.push(["cf-warn ssh-cf-w", t("ssh.cf.ownerProxy")]);
    if (s.knownHostsCommand || s.pkcs11 || s.matchExec) rows.push(["cf-warn ssh-cf-w", t("ssh.cf.runsPrograms")]);
    const old = sshSummaryOf(o.before);
    const was = old ? new Map(summaryRows(old).map(([k, v]) => [k, v])) : null;
    for (const [k, v, mono] of summaryRows(s)) {
      const moved = was && was.get(k) !== v;
      rows.push([moved ? "ssh-cf-k ssh-cf-changed" : "ssh-cf-k", k], [`ssh-cf-v${mono ? " ssh-mono" : ""}${moved ? " ssh-cf-changed" : ""}`, sshVisible(v)]);
    }
    if (was) for (const [k, v] of was) if (!summaryRows(s).some(([x]) => x === k)) rows.push(["ssh-cf-k ssh-cf-changed", k], ["ssh-cf-v ssh-mono ssh-cf-gone", sshVisible(v)]);
    rows.push(["cf-note ssh-cf-w", t("ssh.cf.keyNext")]);
    rows.push(["ssh-cf-k", t("ssh.cf.hash")], ["ssh-cf-v ssh-mono", s.hash.slice(0, 12)]);
    return rows;
  }
  /** A scan's key (POST /api/ssh/hosts/:id/scan), whitelisted; `previous` (a changed key's old fingerprint) and `source` when sent. */
  function keyOf(k: any) {
    if (!isObj(k) || typeof k.sha256 !== "string" || !k.sha256) return null;
    return {
      host: clip(k.host, 300), type: clip(k.type, 40), sha256: clip(k.sha256, 120), known: oneOf(k.known, ["no", "same", "changed"], "no"),
      previous: typeof k.previous === "string" ? clip(k.previous, 120) : null,
      // whose known_hosts holds the changed key: piayn's own file (the dialog may replace it) or the owner's (fixed in a terminal)
      source: k.source === "piayn" ? "piayn" : "owner",
    };
  }
  /**
   * The host-key dialog (§9 "the host key window", Q8): for each key, the hop first, "{host}'s {type} key SHA256:…", trust
   * only when it matches the fingerprint the host's admin gave. A changed key: a red warning with the old and new
   * fingerprints. {rows, trust: the fingerprints [Trust] sends, replace: a changed piayn key is among them, blocked: a
   * changed key in the owner's known_hosts (no button: fixed in the server's terminal), nothing: every key already trusted}.
   */
  function sshKeyBody(keysIn: any, hostName: any) {
    const keys: any[] = (Array.isArray(keysIn) ? keysIn : []).map(keyOf).filter(Boolean);
    const rows = [["cf-note ssh-cf-w", t("ssh.key.lede", { name: sshVisible(hostName) })]];
    const trust = [];
    let replace = false, blocked = false;
    for (const k of keys) {
      rows.push(["ssh-cf-k", sshVisible(k.host)], ["ssh-cf-v ssh-mono", sshVisible(`${k.type} ${k.sha256}`)]);
      if (k.known === "same") rows.push(["cf-note ssh-cf-w", t("ssh.key.same", { host: sshVisible(k.host) })]);
      else if (k.known === "changed") {
        rows.push(["cf-warn ssh-cf-w", t("ssh.key.changed", { host: sshVisible(k.host) })]);
        if (k.previous) rows.push(["ssh-cf-k", t("ssh.key.previous")], ["ssh-cf-v ssh-mono", sshVisible(k.previous)]);
        if (k.source === "owner") { blocked = true; rows.push(["cf-warn ssh-cf-w", t("ssh.key.ownerFile")]); }
        else { replace = true; trust.push(k.sha256); }
      } else trust.push(k.sha256);
    }
    if (!keys.length) rows.push(["cf-warn ssh-cf-w", t("ssh.key.none")]);
    else rows.push(["cf-warn ssh-cf-w", t("ssh.key.only")]);
    return { rows, trust: blocked ? [] : trust, replace: !blocked && replace, blocked, nothing: !blocked && !trust.length };
  }
  /** The install-key dialog: the server user's public key (its fingerprint) and the file it goes to on the host. */
  function sshInstallKeyBody(h: any, publicKey: any) {
    const win = !!(h.platform && h.platform.os === "windows");
    return [
      ["cf-note ssh-cf-w", t("ssh.ik.lede", { name: sshVisible(h.name) })],
      ["ssh-cf-k", t("ssh.ik.key")], ["ssh-cf-v ssh-mono", publicKey ? sshVisible(`${publicKey.type} ${publicKey.sha256}`.trim()) : t("ssh.cf.none")],
      ["ssh-cf-k", t("ssh.ik.file")], ["ssh-cf-v ssh-mono", win ? "%USERPROFILE%\\.ssh\\authorized_keys" : "~/.ssh/authorized_keys"],
      ...(win ? [["cf-note ssh-cf-w", t("ssh.ik.windowsAdmin")]] : []),
    ];
  }

  // ---- the login question (`event: ssh-auth`, §5.8, Q12)
  /**
   * `event: ssh-auth`: {id, hostId, prompt, echo, expires} (a question, answered once by any tab) or {id, done: true}
   * (answered, cancelled or expired: every tab closes it). The prompt is the host's text: clipped, control characters
   * shown, set as text. null for anything else.
   */
  function sshAuthOf(data: any) {
    let ev = data;
    if (typeof ev === "string") { try { ev = JSON.parse(ev); } catch { return null; } }
    if (!isObj(ev) || typeof ev.id !== "string" || !PROMPT_ID.test(ev.id)) return null;
    if (ev.done === true) return { id: ev.id, done: true };
    if (typeof ev.hostId !== "string" || !SSH_HOST_ID.test(ev.hostId)) return null;
    return { id: ev.id, hostId: ev.hostId, prompt: sshVisible(clip(str(ev.prompt), SSH_FORM_LIMITS.promptChars)), echo: ev.echo === true, expires: num(ev.expires) };
  }
  /** Seconds left of a question at `now` (0 when it expired). */
  const sshTimeLeft = (q: any, now: any) => Math.max(0, Math.ceil((num(q && q.expires) - now) / 1000));
  /** An answer fits the server's cap (SSH_LIMITS.answerBytes, UTF-8). */
  const sshAnswerFits = (s: any) => new TextEncoder().encode(String(s)).length <= SSH_FORM_LIMITS.answerBytes;

  // ---- remote projects (a row's "devbox:~/proj" is lib.js projectPlace: the hub's rows use it too)
  /** The host of a remote project row ({id, name}), or null for a folder on this machine. */
  const sshProjectHost = (p: any) => (isObj(p) && isObj(p.host) && typeof p.host.id === "string" && SSH_HOST_ID.test(p.host.id) ? { id: p.host.id, name: str(p.host.name) || p.host.id } : null);
  /** The picker's remote group: the hosts (none while the switch is off), each with its dot. */
  const sshPickerHosts = (view: any) => (view && view.enabled ? view.hosts.map((h: any) => ({ id: h.id, name: h.name, tone: sshTone(h.state), state: h.state })) : []);

  /** The mirrored rules, for tests/ui-ssh.test.ts to pin against src/ssh/types.ts. */
  const SSH_RULES = Object.freeze({ SSH_HOST_ID, SSH_HOST_NAME_MAX, SSH_DEST, SSH_DEST_MAX, SSH_USER, SSH_RUNTIME_POSIX, SSH_RUNTIME_WIN32, SSH_HOST_STATES, SSH_FAILED_REASONS, SSH_LATCHED_REASONS, SSH_SHELL_CHOICES, SSH_OSES, SSH_FORM_LIMITS });
  Object.assign(api, {
    sshView, sshMerge, sshSummaryOf, sshParseDest, sshDestText, sshDraftBody, sshEditDraft, sshEditBody, sshStateLine, sshReasonText, sshJumpFix, sshTone,
    sshPlatformText, sshSummaryBody, sshKeyBody, sshInstallKeyBody, sshAuthOf, sshTimeLeft, sshAnswerFits, sshProjectHost, sshPickerHosts,
    sshVisible, sshRuntimeOk, SSH_ERROR_CODES, SSH_RULES,
  });
}
