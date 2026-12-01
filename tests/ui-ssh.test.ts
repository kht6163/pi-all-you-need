// Settings > SSH in the UI (Stage 3.9f, D166; the wiki's SSH remote projects design §9, §4.4–§4.6): lib.d/ssh.js (the tab
// between spend and webhooks, every SSH_ERRORS code with its text, the rules of src/ssh/types.ts mirrored and pinned equal
// here, the pure helpers: sshView's whitelist, sshMerge on rev / boot, the destination parser, the add / edit bodies, a
// card's state line and actions, the resolve summary's and the host keys' dialog rows, the login question's shape),
// lib.js projectPlace (a remote row's "host:path"), the texts in every language, index.html (the tab, its panel, the
// i-remote sprite), the hub's seams (the picker's host, the pickerPlaces hook, the remote mark of project rows), the
// registrations of app.d/ssh.js at their orders, and app.d/ssh.js itself run on a fake DOM: a host's strings stay text
// (a name `<img onerror>` is no element), no secret a server should never send is drawn, the add flow posts the parsed
// {dest, user, port} and opens the confirm with the summary (409 ssh_stale: once more), a bad destination sends nothing,
// the login question posts its answer once and leaves no trace of it in the DOM, another tab's {done} closes it, an
// event of the same revision updates a card with no request, a first-time host key opens its check, the session's host
// chip and the picker's remote group. Browser-less; the browser module is 3.9g's (tests/e2e.d/ssh.ts).
// Run: bun test tests/ui-ssh.test.ts
import { describe, expect, test } from "bun:test";
import * as T from "../src/ssh/types.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { appSource, cssSource, extSwitchSource, fnBody, hookFns, htmlSource, loadLib, missingFrom, overlayRegs, publicSource, sseRegs, uiHelperSource, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const DICTS = (globalThis as any).PiaynLocales as Record<string, Record<string, string>>;
const UI = loadLib();
const HID = "habcdefghij", HID2 = "hzzzzzzzzzz";
const SECRET = "SENTINELsecret-39f-" + "q".repeat(20);
const HASH = "0123456789ab" + "c".repeat(52);
const EVIL = `<img src=x onerror=alert(1)>`;

/** A host of GET /api/ssh as the server sends it, with overrides. */
const host = (o: Record<string, any> = {}) => ({
  id: HID, name: "devbox", dest: "devbox", state: "idle", since: 1, projects: 0,
  platform: { os: "linux", arch: "x64", flavor: "posix", home: "/home/u", family: "posix", shell: "bash", runtime: { kind: "bun", path: "/usr/bin/bun", version: "1.2.3" } },
  approved: HASH, createdAt: 1, addedBy: "100.1.2.3", ...o,
});
const list = (hosts: any[], o: Record<string, any> = {}) => ({ enabled: true, auth: "off", rev: 4, boot: "b1", hosts, ...o });
const summary = (o: Record<string, any> = {}) => ({
  hostname: "dev.example", user: "u", port: 2222, proxyJump: [], proxyCommand: false, knownHostsCommand: false, pkcs11: false, matchExec: false,
  identityFiles: ["~/.ssh/id_ed25519"], userKnownHostsFiles: ["~/.ssh/known_hosts"], hash: HASH, ...o,
});
const texts = (rows: string[][]) => rows.map((r) => r[1]);

describe("lib.d/ssh.js: the tab, the error codes, the mirrored rules", () => {
  test("the tab sits between spend and webhooks, before general, and opens by its URL", () => {
    expect(missingFrom(UI.SETTINGS_TABS, ["spend", "ssh", "webhooks", "general"])).toEqual([]);
    expect(UI.settingsRoute("settings/ssh")).toBe("ssh");
  });

  test("every SSH_ERRORS code is registered with its own text in every language, its params filled", () => {
    expect([...UI.SSH_ERROR_CODES].sort()).toEqual(Object.keys(T.SSH_ERRORS).sort());
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const [c, e] of Object.entries(T.SSH_ERRORS)) {
        const params = Object.fromEntries((e as any).params.map((p: string) => [p, `P_${p}`]));
        const text = UI.requestErrorText(c, "server words", params);
        expect([l, c, text === "server words" || text.startsWith("err."), /\{\w+\}/.test(text)]).toEqual([l, c, false, false]);
      }
    });
  });

  test("the rules are src/ssh/types.ts's, character for character", () => {
    const R = UI.SSH_RULES;
    for (const k of ["SSH_HOST_ID", "SSH_DEST", "SSH_USER", "SSH_RUNTIME_POSIX", "SSH_RUNTIME_WIN32"] as const) expect([k, R[k].source, R[k].flags]).toEqual([k, (T as any)[k].source, (T as any)[k].flags]);
    expect([R.SSH_HOST_NAME_MAX, R.SSH_DEST_MAX]).toEqual([T.SSH_HOST_NAME_MAX, T.SSH_DEST_MAX]);
    expect([...R.SSH_HOST_STATES]).toEqual([...T.SSH_HOST_STATES]);
    expect([...R.SSH_FAILED_REASONS]).toEqual([...T.SSH_FAILED_REASONS]);
    expect([...R.SSH_LATCHED_REASONS]).toEqual([...T.SSH_LATCHED_REASONS]);
    expect([...R.SSH_SHELL_CHOICES]).toEqual([...T.SSH_SHELL_CHOICES]);
    expect([...R.SSH_OSES]).toEqual([...T.SSH_OSES]);
    expect(R.SSH_FORM_LIMITS).toEqual({ channels: T.SSH_LIMITS.channels, idleMin: T.SSH_LIMITS.idleMin, promptChars: T.SSH_LIMITS.promptChars, answerBytes: T.SSH_LIMITS.answerBytes });
  });
});

describe("lib.d/ssh.js: pure helpers", () => {
  test("sshParseDest: an alias, user@host, host:port, user@host:port; IPv6, a second @, bad users and ports refused", () => {
    const P = UI.sshParseDest;
    expect(P("devbox")).toEqual({ dest: "devbox" });
    expect(P("  u@dev.example  ")).toEqual({ dest: "dev.example", user: "u" });
    expect(P("dev.example:2222")).toEqual({ dest: "dev.example", port: 2222 });
    expect(P("u_1.x@10.0.0.5:22")).toEqual({ dest: "10.0.0.5", user: "u_1.x", port: 22 });
    for (const [x, code] of [
      ["", "bad_dest"], ["   ", "bad_dest"], ["::1", "bad_dest"], ["[::1]:22", "bad_dest"], ["fe80::1", "bad_dest"], ["a@b@c", "bad_dest"],
      ["-oProxyCommand=x", "bad_dest"], ["host name", "bad_dest"], ["h%x", "bad_dest"], ["h/x", "bad_dest"], ["h$x", "bad_dest"], ["h`x`", "bad_dest"],
      ["u@", "bad_dest"], ["@h", "bad_user"], ["-u@h", "bad_user"], ["u!@h", "bad_user"], [`${"u".repeat(65)}@h`, "bad_user"],
      ["h:", "bad_port"], ["h:0", "bad_port"], ["h:65536", "bad_port"], ["h:22x", "bad_port"], ["h:-1", "bad_port"], ["x".repeat(256), "bad_dest"],
    ] as const) expect([x, P(x)]).toEqual([x, { error: code }]);
    // what it accepts, types.ts accepts (the host part a destination, the user part a login name)
    for (const x of ["devbox", "u@dev.example:2222", "a+b@c_d"]) { const r = P(x); expect([x, T.SSH_DEST.test(r.dest), !r.user || T.SSH_USER.test(r.user)]).toEqual([x, true, true]); }
    expect(UI.sshDestText({ dest: "dev.example", user: "u", port: 2222 })).toBe("u@dev.example:2222");
  });

  test("sshDraftBody / sshEditBody: the destination split, optional fields only when given, every range checked; an edit sends what changed", () => {
    const D = UI.sshDraftBody;
    expect(D({ dest: "u@h:2", name: " box ", runtime: "", channels: "", idle: "", shell: "auto" })).toEqual({ body: { dest: "h", user: "u", port: 2, name: "box" }, resolve: { dest: "h", user: "u", port: 2 } });
    expect(D({ dest: "h", name: "", runtime: "/opt/bun/bin/bun", channels: "4", idle: "30", shell: "pwsh" }).body).toEqual({ dest: "h", runtime: "/opt/bun/bin/bun", channels: 4, idleMin: 30, shell: "pwsh" });
    expect(D({ dest: "h", runtime: "C:\\Program Files\\nodejs\\node.exe" }).body.runtime).toBe("C:\\Program Files\\nodejs\\node.exe");
    expect(D({ dest: "a@b@c" })).toEqual({ error: "bad_dest", field: "dest" });
    expect(D({ dest: "h", name: "x".repeat(41) })).toMatchObject({ error: "bad_host_name", params: { max: 40 }, field: "name" });
    expect(D({ dest: "h", runtime: "bun" })).toMatchObject({ error: "bad_runtime", field: "runtime" });
    expect(D({ dest: "h", channels: "65" })).toMatchObject({ error: "bad_channels", params: { min: 1, max: 64 } });
    expect(D({ dest: "h", channels: "0" })).toMatchObject({ error: "bad_channels" });
    expect(D({ dest: "h", idle: "481" })).toMatchObject({ error: "bad_idle", params: { min: 1, max: 480 } });
    const h = UI.sshView(list([host({ runtime: "/usr/bin/bun", channels: 6, platform: { ...host().platform, os: "windows", flavor: "win32" }, shell: "bash" })])).hosts[0];
    const d = UI.sshEditDraft(h);
    expect(d).toEqual({ id: HID, name: "devbox", runtime: "/usr/bin/bun", channels: "6", idle: "", shell: "bash" });
    expect(UI.sshEditBody(h, d)).toEqual({ body: {} });
    expect(UI.sshEditBody(h, { ...d, name: "big", runtime: "", channels: "", idle: "15", shell: "auto" })).toEqual({ body: { name: "big", runtime: null, channels: null, idleMin: 15, shell: "auto" } });
    // the shell is a Windows host's only
    const lin = UI.sshView(list([host()])).hosts[0];
    expect(UI.sshEditBody(lin, { ...UI.sshEditDraft(lin), shell: "pwsh" })).toEqual({ body: {} });
  });

  test("sshView: only known fields, a malformed host dropped, a reason only on failed / latched; nothing a server must never send survives", () => {
    const v = UI.sshView({ ...list([
      host({ password: SECRET, token: SECRET, state: "latched", reason: "ssh_client_too_old", params: { version: "8.2", min: "8.7", x: { deep: SECRET } } }),
      host({ id: HID2, state: "ready", reason: "auth_failed", login: "password", summary: summary() }),
      { id: "nope", dest: "x" }, { id: "hxxxxxxxxxx" }, null,
    ]), secret: SECRET, publicKey: { type: "ssh-ed25519", sha256: "SHA256:abc", private: SECRET } });
    expect(JSON.stringify(v)).not.toContain(SECRET);
    expect(v.hosts.map((h: any) => [h.id, h.state, h.reason, h.login])).toEqual([[HID, "latched", null, null], [HID2, "ready", null, "password"]]);
    expect(v.publicKey).toEqual({ type: "ssh-ed25519", sha256: "SHA256:abc" });
    expect(v.hosts[1].summary.hash).toBe(HASH);
    const r = UI.sshView(list([host({ state: "latched", reason: "client_too_old", params: { version: "8.2", min: "8.7", x: { deep: 1 } } })])).hosts[0];
    expect([r.reason, r.params]).toEqual(["client_too_old", { version: "8.2", min: "8.7" }]);
    expect(UI.sshView(null)).toEqual({ enabled: false, auth: "off", rev: 0, boot: "", publicKey: null, hosts: [] });
  });

  test("sshMerge: another boot or a newer revision reloads, an older one is dropped, the same revision merges states in place", () => {
    const v = UI.sshView(list([host(), host({ id: HID2, state: "latched", reason: "runtime_too_old", params: { runtime: "node", min: "20" } })]));
    const ev = (hosts: any[], o: Record<string, any> = {}) => JSON.stringify({ hosts, rev: 4, boot: "b1", ...o });
    expect(UI.sshMerge(null, ev([])).reload).toBe(true);
    expect(UI.sshMerge(v, ev([], { boot: "b2" })).reload).toBe(true);
    expect(UI.sshMerge(v, ev([], { rev: 5 })).reload).toBe(true);
    expect(UI.sshMerge(v, ev([], { rev: 3 }))).toEqual({ view: v, reload: false, changed: [] });
    expect(UI.sshMerge(v, ev([{ id: HID, state: "idle", since: 1 }])).reload).toBe(true); // (a host the event lacks)
    expect(UI.sshMerge(v, "{not json")).toEqual({ view: v, reload: false, changed: [] });
    const m = UI.sshMerge(v, ev([{ id: HID, state: "failed", reason: "timeout", since: 9, retryAt: 99 }, { id: HID2, state: "latched", reason: "runtime_too_old", since: 1 }]));
    expect([m.reload, m.changed]).toEqual([false, [HID]]);
    expect(m.view.hosts.map((h: any) => [h.state, h.reason, h.since, h.retryAt, h.params])).toEqual([["failed", "timeout", 9, 99, null], ["latched", "runtime_too_old", 1, null, { runtime: "node", min: "20" }]]);
    const same = UI.sshMerge(m.view, ev([{ id: HID, state: "failed", reason: "timeout", since: 9, retryAt: 99 }, { id: HID2, state: "latched", reason: "runtime_too_old", since: 1 }]));
    expect(same.view).toBe(m.view);
    // (Stage 6.6x, D361) the event's params (whitelisted as GET's): a host latched in the background says why at once;
    // an event without them (an older server's) keeps the view's while the reason stays
    const j = UI.sshMerge(m.view, ev([{ id: HID, state: "latched", reason: "config_error", since: 10, params: { jump: "hops", hops: 5, max: 4, x: { deep: 1 } } }, { id: HID2, state: "latched", reason: "runtime_too_old", since: 1 }]));
    expect([j.changed, j.view.hosts.map((h: any) => h.params)]).toEqual([[HID], [{ jump: "hops", hops: 5, max: 4 }, { runtime: "node", min: "20" }]]);
    expect(UI.sshMerge(j.view, ev([{ id: HID, state: "latched", reason: "config_error", since: 10, params: { jump: "hops", hops: 5, max: 4 } }, { id: HID2, state: "latched", reason: "runtime_too_old", since: 1 }])).view).toBe(j.view);
  });

  test("sshStateLine: each state's text and actions; a failed host's next try; a blocked one's reason (its params filled), fix and button", () => withLocale("en", () => {
    const V = (o: Record<string, any>) => UI.sshView(list([host(o)])).hosts[0];
    const L = (o: Record<string, any>, enabled = true, waiting = false) => UI.sshStateLine(V(o), enabled, waiting);
    expect([L({}, false).state, L({}, false).actions]).toEqual(["off", []]);
    expect(L({ state: "off" }).state).toBe("off");
    expect([L({}).tone, L({}).actions]).toEqual(["muted", ["connect"]]);
    expect([L({ state: "connecting" }).tone, L({ state: "connecting" }).actions]).toEqual(["busy", []]);
    expect([L({ state: "auth" }).actions, L({ state: "auth" }, true, true).actions]).toEqual([[], ["answer"]]);
    expect(L({ state: "ready", login: "password" })).toMatchObject({ tone: "ok", text: `${I18N.t("ssh.st.ready")} · ${I18N.t("ssh.login.password")}`, actions: ["disconnect", "installKey"] });
    expect(L({ state: "ready", login: "key" }).actions).toEqual(["disconnect"]);
    const f = L({ state: "failed", reason: "unreachable", retryAt: Date.UTC(2026, 9, 26, 14, 32) });
    expect([f.tone, f.actions, f.text.includes(I18N.t("err.ssh_unreachable")), f.text.includes(I18N.t("ssh.st.retryAt", { time: "" }).trim().replace(/\s.*$/, ""))]).toEqual(["warn", ["retry"], true, true]);
    for (const [reason, act] of [["host_key_unknown", "hostKey"], ["host_key_changed", "hostKey"], ["config_changed", "approve"], ["auth_needed", "connect"], ["runtime_missing", "retry"], ["os_unsupported", "retry"]]) {
      const s = L({ state: "latched", reason, dest: "devbox", user: "u" });
      expect([reason, s.tone, s.actions, s.text.includes(UI.sshReasonText(reason, {}))]).toEqual([reason, "danger", [act], true]);
    }
    expect(L({ state: "latched", reason: "host_key_unknown", dest: "devbox", user: "u", port: 2 }).fix).toBe(I18N.t("ssh.fix.host_key_unknown", { dest: "u@devbox:2" }));
    expect(L({ state: "latched", reason: "client_too_old", params: { version: "8.2", min: "8.7" } }).text).toContain("8.2");
    // a reason whose params never came: no "{name}" shows
    for (const r of T.SSH_REASONS) expect([r, /\{\w+\}/.test(L({ state: "latched", reason: r }).text)]).toEqual([r, false]);
    expect(UI.sshPlatformText(V({}))).toBe("Linux · x64 · bun 1.2.3");
    expect(UI.sshPlatformText(V({ platform: { ...host().platform, os: "windows", shell: "pwsh", runtime: null } }))).toBe("Windows · x64 · pwsh");
  }));

  test("(Stage 6.6u, D359) a ProxyJump piayn cannot rebuild says why: config_error's fix by its params (too many hops, a hop it cannot rebuild), else ssh -G; the add form's error line carries the same words", () => {
    // (until 6.6u every config_error said "check it with ssh -G", which shows nothing wrong with such a ProxyJump)
    const V = (o: Record<string, any>) => UI.sshView(list([host(o)])).hosts[0];
    for (const l of I18N_LOCALES) withLocale(l, () => {
      const fix = (params?: Record<string, unknown>) => UI.sshStateLine(V({ state: "latched", reason: "config_error", dest: "devbox", ...(params ? { params } : {}) }), true, false).fix;
      const hops = I18N.t("ssh.fix.jumpHops", { hops: 5, max: 4 }), form = I18N.t("ssh.fix.jumpForm"), g = I18N.t("ssh.fix.config_error", { dest: "devbox" });
      expect([l, fix({ jump: "hops", hops: 5, max: 4 }), fix({ jump: "form" }), fix(), fix({ jump: "other" })]).toEqual([l, hops, form, g, g]);
      expect([l, new Set([hops, form, g]).size, hops.includes("5") && hops.includes("4"), /\{\w+\}/.test(hops + form)]).toEqual([l, 3, true, false]);
      expect([l, UI.sshJumpFix("ssh_config_error", { jump: "hops", hops: 5, max: 4 }), UI.sshJumpFix("ssh_config_error", { jump: "form" })]).toEqual([l, hops, form]);
      expect([l, UI.sshJumpFix("ssh_config_error", null), UI.sshJumpFix("ssh_config_error", { jump: "x" }), UI.sshJumpFix("ssh_dns", { jump: "form" })]).toEqual([l, "", "", ""]);
    });
    // the add form's message (a resolve refused with those params): the error's text, then that line; nothing more for others
    const errText = new Function("requestErrorText", "sshJumpFix", `${fnBody(publicSource("app.d/ssh.js"), "sshErrText")}\n}\nreturn sshErrText;`)(
      (code: string, message: string, params: unknown) => `E(${code},${message},${JSON.stringify(params ?? null)})`, (code: string, params: any) => (params?.jump ? `J(${code},${params.jump})` : ""));
    expect(errText("ssh_config_error", { jump: "form" })).toBe('E(ssh_config_error,,{"jump":"form"}) J(ssh_config_error,form)');
    expect([errText("ssh_dns"), errText("bad_dest", null, "m")]).toEqual(["E(ssh_dns,,null)", "E(bad_dest,m,null)"]);
  });

  test("sshSummaryBody: the warnings first (no sandbox, auth off, the owner's ProxyCommand), every row, the hash's 12 characters; what moved since the approved summary", () => withLocale("en", () => {
    const rows = UI.sshSummaryBody(summary({ proxyJump: ["bastion", "inner"], proxyCommand: true, hostname: "dev\u202eexample" }), { auth: "off" });
    const tx = texts(rows);
    expect(tx.slice(0, 4)).toEqual([I18N.t("ssh.cf.noSandbox"), I18N.t("ssh.cf.authOff"), I18N.t("ssh.cf.ownerProxy"), tx[3]]);
    expect(rows[0][0]).toBe("cf-warn ssh-cf-w");
    expect(tx).toContain("dev\\u{202e}example"); // a bidi override shown, never applied
    expect(tx).toEqual(expect.arrayContaining([`${I18N.t("ssh.cf.proxyJump")} 1`, "bastion", `${I18N.t("ssh.cf.proxyJump")} 2`, "inner", "~/.ssh/id_ed25519", "2222", HASH.slice(0, 12)]));
    expect(tx.at(-1)).toBe(HASH.slice(0, 12));
    const token = texts(UI.sshSummaryBody(summary(), { auth: "token" }));
    expect([token.includes(I18N.t("ssh.cf.authOff")), token.includes(I18N.t("ssh.cf.ownerProxy")), token.includes(I18N.t("ssh.cf.noSandbox"))]).toEqual([false, false, true]);
    // every row is a label / value pair or a note spanning both columns
    for (const [cls] of rows) expect(/^(ssh-cf-k|ssh-cf-v|cf-warn ssh-cf-w|cf-note ssh-cf-w)\b/.test(cls)).toBe(true);
    const moved = UI.sshSummaryBody(summary({ port: 22, identityFiles: [] }), { auth: "token", before: summary() });
    expect(moved[0]).toEqual(["cf-note ssh-cf-w", I18N.t("ssh.cf.changedLede")]);
    const changed = moved.filter((r: string[]) => r[0].includes("ssh-cf-changed")).map((r: string[]) => r[1]);
    expect(changed).toEqual([I18N.t("ssh.cf.port"), "22", I18N.t("ssh.cf.identityFile"), I18N.t("ssh.cf.none")]);
  }));

  test("sshKeyBody: each key with its hop, a known one noted, a changed piayn key replaced with a red warning, a changed owner key blocks", () => withLocale("en", () => {
    const k = (o: Record<string, any>) => ({ host: "devbox:22", type: "ssh-ed25519", sha256: "SHA256:new", known: "no", ...o });
    const a = UI.sshKeyBody([k({ host: "bastion:22", sha256: "SHA256:b" }), k({})], "devbox");
    expect([a.trust, a.replace, a.blocked, a.nothing]).toEqual([["SHA256:b", "SHA256:new"], false, false, false]);
    expect(texts(a.rows)).toEqual(expect.arrayContaining(["bastion:22", "ssh-ed25519 SHA256:b", "devbox:22", "ssh-ed25519 SHA256:new"]));
    expect(texts(a.rows).indexOf("bastion:22")).toBeLessThan(texts(a.rows).indexOf("devbox:22"));
    const s = UI.sshKeyBody([k({ known: "same" })], "devbox");
    expect([s.trust, s.nothing]).toEqual([[], true]);
    const c = UI.sshKeyBody([k({ known: "changed", previous: "SHA256:old", source: "piayn" })], "devbox");
    expect([c.trust, c.replace, c.blocked]).toEqual([["SHA256:new"], true, false]);
    expect(c.rows).toEqual(expect.arrayContaining([["cf-warn ssh-cf-w", I18N.t("ssh.key.changed", { host: "devbox:22" })], ["ssh-cf-v ssh-mono", "SHA256:old"]]));
    const o = UI.sshKeyBody([k({ host: "bastion:22", sha256: "SHA256:b" }), k({ known: "changed" })], "devbox"); // (no source: the owner's file, the safe side)
    expect([o.trust, o.replace, o.blocked]).toEqual([[], false, true]);
    expect(texts(UI.sshKeyBody([{ host: EVIL, type: "x\ny", sha256: "SHA256:z" }], EVIL).rows)).toEqual(expect.arrayContaining([EVIL, "x\\u{a}y SHA256:z"]));
  }));

  test("sshAuthOf / sshTimeLeft: a question, its end; the prompt clipped at 200 and its control characters shown; anything else null", () => {
    const q = UI.sshAuthOf(JSON.stringify({ id: "p_1", hostId: HID, prompt: "Pass\u001b[2Jword: " + "x".repeat(300), echo: false, expires: 61_000 }));
    expect([q.id, q.hostId, q.echo, q.prompt.startsWith("Pass\\u{1b}[2Jword: "), q.prompt.length <= 220]).toEqual(["p_1", HID, false, true, true]);
    expect(UI.sshAuthOf({ id: "p_1", done: true })).toEqual({ id: "p_1", done: true });
    for (const bad of [null, "x", { id: "../x", hostId: HID }, { id: "p", hostId: "nope" }, { hostId: HID }]) expect(UI.sshAuthOf(bad)).toBe(null);
    expect([UI.sshTimeLeft(q, 1_000), UI.sshTimeLeft(q, 61_000), UI.sshTimeLeft(q, 99_000)]).toEqual([60, 0, 0]);
    expect([UI.sshAnswerFits("a".repeat(1024)), UI.sshAnswerFits("한".repeat(342))]).toEqual([true, false]);
  });

  test("projectPlace (lib.js): a remote row is \"host:path\" (never twice), a local one its display; sshProjectHost / sshPickerHosts", () => {
    expect(UI.projectPlace({ path: "/home/u/proj", display: "~/proj" })).toBe("~/proj");
    expect(UI.projectPlace({ path: "/home/u/proj", display: "/home/u/proj", host: { id: HID, name: "devbox" } })).toBe("devbox:/home/u/proj");
    expect(UI.projectPlace({ path: "/home/u/proj", display: "devbox:~/proj", host: { id: HID, name: "devbox" } })).toBe("devbox:~/proj");
    expect(UI.sshProjectHost({ host: { id: HID, name: "devbox" } })).toEqual({ id: HID, name: "devbox" });
    expect([UI.sshProjectHost({ path: "/x" }), UI.sshProjectHost({ host: { id: "bad" } })]).toEqual([null, null]);
    const v = UI.sshView(list([host({ state: "ready" }), host({ id: HID2, name: "b", state: "latched", reason: "auth_failed" })]));
    expect(UI.sshPickerHosts(v)).toEqual([{ id: HID, name: "devbox", tone: "ok", state: "ready" }, { id: HID2, name: "b", tone: "danger", state: "latched" }]);
    expect(UI.sshPickerHosts({ ...v, enabled: false })).toEqual([]);
  });
});

describe("texts, index.html, CSS and the registrations", () => {
  const app = appSource(), html = htmlSource(), css = cssSource();
  const frag = publicSource("app.d/ssh.js"), lib = publicSource("lib.d/ssh.js");
  test("every key the fragments name exists in every language, with the same placeholders; plurals; SHORT marks on the buttons", () => {
    const named = new Set<string>(["settings.ssh"]);
    for (const src of [frag, lib]) for (const m of src.matchAll(/"(ssh\.[A-Za-z0-9_.]+)"/g)) named.add(m[1]!);
    for (const os of T.SSH_OSES) named.add(`ssh.os.${os}`);
    for (const m of lib.matchAll(/const FIXES = \[([^\]]*)\]/g)) for (const r of m[1]!.matchAll(/"(\w+)"/g)) named.add(`ssh.fix.${r[1]}`);
    expect(named.size).toBeGreaterThan(120);
    const ph = (s: string) => [...new Set([...s.matchAll(/\{(\w+)[,}]/g)].map((m) => m[1]))].sort();
    for (const k of named) {
      const ko = DICTS.ko![k];
      expect([k, typeof ko]).toEqual([k, "string"]);
      for (const l of I18N_LOCALES) expect([l, k, typeof DICTS[l]![k], ph(DICTS[l]![k] ?? "")]).toEqual([l, k, "string", ph(ko!)]);
    }
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const k of ["ssh.projects", "ssh.projNote", "ssh.removeInUse"]) expect([l, k, I18N.t(k, { count: 1 }).includes("1"), I18N.t(k, { count: 21 }).includes("21")]).toEqual([l, k, true, true]);
    });
    withLocale("en", () => expect([I18N.t("ssh.projects", { count: 1 }), I18N.t("ssh.projects", { count: 2 })]).toEqual(["1 remote project", "2 remote projects"]));
    // the keys sit in each dictionary's ssh section, after 3.9a's err. / deny. keys
    for (const l of I18N_LOCALES) {
      const src = publicSource(`i18n/${l}.js`), sec = src.slice(src.indexOf("    // ---- ssh\n"), src.indexOf("    // ---- subagents\n"));
      expect([l, sec.includes('"settings.ssh": "SSH", // SHORT'), sec.indexOf('"deny.ssh_no_host"') < sec.indexOf('"ssh.title"'), sec.includes('"ssh.connect": ')]).toEqual([l, true, true, true]);
    }
  });

  test("the tab button between spend and webhooks, its panel, the i-remote sprite; no markup, native select or inline style in the fragments", () => {
    const tab = '<button id="st-tab-ssh" class="st-tab" type="button" role="tab" data-tab="ssh" aria-controls="st-ssh" aria-selected="false" tabindex="-1"><svg class="i"><use href="#i-remote"/></svg><span data-i18n="settings.ssh"></span></button>';
    expect(html).toContain(tab);
    expect(html.indexOf('id="st-tab-spend"')).toBeLessThan(html.indexOf('id="st-tab-ssh"'));
    expect(html.indexOf('id="st-tab-ssh"')).toBeLessThan(html.indexOf('id="st-tab-webhooks"'));
    expect(html.indexOf('<section id="st-spend"')).toBeLessThan(html.indexOf('<section id="st-ssh"'));
    expect(html.indexOf('<section id="st-ssh"')).toBeLessThan(html.indexOf('<section id="st-webhooks"'));
    expect((html.match(/<symbol id="i-remote"/g) ?? []).length).toBe(1);
    for (const id of ["ssh-title", "ssh-lede", "ssh-add-btn", "ssh-add-label", "ssh-off", "ssh-msg", "ssh-add", "ssh-list"]) expect(html).toContain(`id="${id}"`);
    for (const src of [frag, lib]) {
      expect(src).not.toMatch(/el\("select"|createElement\("select"|innerHTML|outerHTML|insertAdjacentHTML|fillMarkdown|\.style\.|setAttribute\("style"|localStorage|sessionStorage|eval\(|new Function/);
    }
    expect(frag).not.toMatch(/el\("form"/); // (the login question's box is no <form>: no password-saving prompt)
    for (const s of [".confirm.ssh-ask{ z-index:90; }", ".cf-body:has(> .ssh-cf-k){ display:grid;", ".ssh-nosandbox{", "@media (max-width: 720px){", ".ssh-grid{ grid-template-columns:minmax(0, 1fr); }"]) expect([s, css.includes(s)]).toEqual([s, true]);
    // the dialog's z-index sits above #confirm's and the picker's
    expect(css).toContain(".confirm{ position:fixed; inset:0; z-index:80;");
  });

  test("registrations at their orders: settingsPane, settingsTab 19, sessionOpen 199, relocalize 299, pickerPlaces 19, SSE 159 / 169 / 179 / 189 on both streams, the ssh-auth overlay", () => {
    expect(app).toContain('App.settingsPane("ssh", { load: loadSsh });');
    expect(app).toContain('App.on("settingsTab", sshProjectsTab, 19);');
    expect(app).toContain('App.on("sessionOpen", sshSessionOpened, 199);');
    expect(app).toContain('App.on("relocalize", sshRelocalized, 299);');
    expect(app).toContain('App.on("pickerPlaces", sshPickerPlaces, 19);');
    for (const [hook, fn] of [["settingsTab", "sshProjectsTab"], ["sessionOpen", "sshSessionOpened"], ["relocalize", "sshRelocalized"], ["pickerPlaces", "sshPickerPlaces"]]) expect([hook, hookFns(app, hook!).includes(fn!)]).toEqual([hook, true]);
    const sse = sseRegs(app).filter((r) => /^onSsh/.test(r.fn)).map((r) => [r.event, r.fn, r.stream, r.order]);
    expect(sse).toEqual([["ssh-auth", "onSshAuth", "both", 189], ["ssh", "onSshEvent", "both", 159], ["extensions", "onSshSwitch", "both", 169], ["open", "onSshStreamOpen", "both", 179]]);
    expect(overlayRegs(app).find((r) => r.name === "ssh-auth")?.closeOn).toEqual({ login: 79, hashchange: 39, "open:overlay": 29, settings: 49, "open:settings": 59 });
    // the hub's seams: the picker sends the host, the hook adds the group, project rows mark a remote folder
    expect(fnBody(app, "pickerGo")).toContain('if (p.host) q.set("host", p.host);');
    expect(fnBody(app, "renderPlaces")).toContain('App.emit("pickerPlaces", group);');
    expect(app).toContain('body: JSON.stringify(p.host ? { host: p.host, path: tg.path } : { path: tg.path, ...(holdsHome ? { holdsHome: true } : {}) })'); // (Stage 6.5i: a local folder's holdsHome)
    expect(fnBody(app, "projectHead")).toContain('if (p.host) lab.append(icon("remote", "proj-remote"));');
    expect(fnBody(app, "spRow")).toContain('p.host ? projectPlace(p) : p.path');
    // every shared control the fragment draws is told whether the tab (or the host) is busy
    const calls = [...frag.matchAll(/\bui(Seg|Input)\(/g)].map((m) => frag.slice(m.index!, frag.indexOf("\n", m.index!)));
    expect(calls.length).toBeGreaterThan(6);
    expect(calls.filter((c) => !/disabled|sshBusy|sshDis/.test(c))).toEqual([]);
  });
});

// ---- app.d/ssh.js on a fake DOM: the fragment's own text with stubs for what app.js gives it, and app.js's own form
// controls (uiSeg / uiCheck / uiInput) as they are
const CONTROLS = ["uiSeg", "uiCheck", "uiInput"].map((n) => `${fnBody(appSource(), n)}\n}\n`).join("");
/** index.html's ids the fragment looks up (others are null until the fragment gives a node that id, as getElementById). */
const STATIC = new Set(["ssh-title", "ssh-lede", "ssh-add-btn", "ssh-add-label", "ssh-off", "ssh-msg", "ssh-add", "ssh-list", "st-ssh", "app", "sched-chip", "sp-list"]);
/** A minimal querySelector over the fake tree: `[data-x="v"]`, `.cls`, `button:not([disabled])`, `input`. */
function matches(n: any, sel: string): boolean {
  if (n.nodeName === "#text") return false;
  let m;
  if ((m = /^\[data-([\w-]+)="(.*)"\]$/.exec(sel))) return n.dataset?.[m[1]!.replace(/-(\w)/g, (_: string, c: string) => c.toUpperCase())] === m[2];
  if ((m = /^\.([\w-]+)$/.exec(sel))) return (n.className || "").split(/\s+/).includes(m[1]);
  if (sel === "button:not([disabled])") return n.nodeName === "BUTTON" && !n.disabled;
  return n.nodeName === sel.toUpperCase();
}
const walk = (n: any, out: any[] = []) => { for (const c of n.childNodes || []) { out.push(c); walk(c, out); } return out; };
type Harness = Record<string, any>;
function harness(answer: (path: string, opts?: { method?: string; body?: string }) => unknown, opts: { page?: string; tab?: string; current?: string | null; project?: any } = {}): Harness {
  const ids = new Map<string, any>();
  const node = (tag: string) => {
    const e: any = new FakeEl(tag.toUpperCase());
    let id = "";
    Object.defineProperty(e, "id", { get: () => id, set: (v: string) => { id = v; ids.set(v, e); } });
    e.querySelector = (sel: string) => walk(e).find((x) => matches(x, sel)) ?? null;
    e.querySelectorAll = (sel: string) => walk(e).filter((x) => matches(x, sel));
    e.contains = (x: any) => x === e || walk(e).includes(x);
    e.focus = () => { env.document.activeElement = e; };
    e.before = (x: any) => { if (e.parentNode) e.parentNode.insertBefore(x, e); };
    e.scrollIntoView = () => {};
    e.closest = () => null;
    e.getClientRects = () => [1];
    e.isConnected = true;
    return e;
  };
  const $ = (id: string) => ids.get(id) ?? (STATIC.has(id) ? Object.assign(node("div"), { id }) && ids.get(id) : null);
  const calls: { path: string; method: string; body: any; at?: any }[] = [];
  const confirms: any[] = [];
  const placed: any[] = [];
  const env: Record<string, any> = {
    window: { PiaynLib: UI }, $, calls, confirms, placed,
    document: { ...fakeDoc, createElement: node, activeElement: null, body: node("body") },
    App: { on() {}, onSse() {}, overlay() {}, settingsPane() {}, closeOverlays() {}, tick: () => () => {} },
    t: I18N.t, requestErrorText: UI.requestErrorText,
    el: (tag: string, cls?: string, text?: string) => { const n = node(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; },
    icon: (name: string) => { const n = node("svg"); n.setAttribute("data-icon", name); return n; },
    radioGroup: () => {}, setRadio: (b: any, on: boolean) => b.setAttribute("aria-checked", String(on)),
    backStack: { open() {}, close() {} }, openSettings: (tab: string) => calls.push({ path: `openSettings:${tab}`, method: "UI", body: undefined }),
    openExtension: (id: string) => calls.push({ path: `openExtension:${id}`, method: "UI", body: undefined }),
    CSS: { escape: (x: string) => x }, syncInert: () => {},
    confirmDanger: async (o: any) => { confirms.push({ title: o.title(), body: o.body(), ok: o.ok() }); return env.confirmAnswer ?? true; },
    api: async (path: string, o: { method?: string; body?: string } = {}) => {
      calls.push({ path, method: o.method || "GET", body: o.body ? JSON.parse(o.body) : undefined, at: env.onCall ? env.onCall(path) : undefined });
      return answer(path, o);
    },
    page: opts.page ?? "settings", settingsTab: opts.tab ?? "ssh", current: opts.current ?? null,
    projects: opts.project ? [opts.project] : [],
    projectById: (id: string) => (opts.project && opts.project.id === id ? opts.project : undefined), currentProjectId: () => (opts.project ? opts.project.id : null),
    placeBtn: (label: string, path: string, iconName: string, p: any, h: any) => { placed.push({ label, path, iconName, host: h }); const b = node("button"); b.textContent = label; return b; },
    renderPlaces: () => {}, setInterval: () => 1, clearInterval: () => {},
  };
  const keys = Object.keys(env).filter((k) => k !== "confirmAnswer" && k !== "onCall");
  const src = publicSource("app.d/ssh.js");
  const h = new Function(...keys, `${CONTROLS}${extSwitchSource()}${uiHelperSource()}${src}
return { renderSsh, loadSsh, sshFetch, sshCard, sshAddOpen, sshAddSubmit, sshTest, sshHostKey, sshApprove, sshInstallKey, sshStartEdit, sshSaveEdit, sshRemove,
  onSshEvent, onSshSwitch, onSshStreamOpen, onSshAuth, closeSshAsk, sshAskSend, sshAskCancel, sshAnswerHost, sshSyncChip, sshPickerPlaces, sshProjectsTab, sshRelocalized,
  sshPrompts, sshAutoKey, get sshAsk() { return sshAsk; }, get sshAskDom() { return sshAskDom; }, get sshData() { return sshData; }, set sshData(v) { sshData = v; },
  get sshAdd() { return sshAdd; }, get sshEdit() { return sshEdit; }, set sshBusy(v) { sshBusy = v; }, get sshMsg() { return sshMsg; } };`)(...keys.map((k) => env[k]));
  return Object.assign(h, { env, calls, confirms, placed, $ });
}
/** Everything a fake tree shows or holds: its markup and every input's value, placeholder and title. */
const dump = (n: any): string => [ser(n), ...walk(n).flatMap((x) => ["value", "placeholder", "title"].filter((k) => typeof x[k] === "string").map((k) => x[k]))].join("\n");
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };
const coded = (code: string, params?: Record<string, unknown>) => Object.assign(new Error(code), { code, params });
const posts = (h: Harness) => h.calls.filter((c: any) => c.method === "POST").map((c: any) => [c.path, c.body]);

describe("app.d/ssh.js on a fake DOM", () => {
  test("the cards: a host's strings stay text, nothing the server must not send is drawn, each state's buttons; the switch-off banner", async () => {
    const hosts = [
      host({ name: EVIL, dest: "dev.example", user: "u", port: 2222, state: "latched", reason: "os_unsupported", params: { os: EVIL }, password: SECRET }),
      host({ id: HID2, name: "b", dest: "b", state: "ready", login: "password", runtime: "/opt/bun", projects: 2 }),
    ];
    const h = harness((path) => (path === "/api/ssh" ? list(hosts, { token: SECRET, publicKey: { type: "ssh-ed25519", sha256: "SHA256:pk", private: SECRET } }) : {}));
    await h.loadSsh();
    const out = dump(h.$("ssh-list"));
    expect(out).not.toContain(SECRET);
    expect(out).toContain("&lt;img src=x onerror=alert(1)>");
    expect(out).not.toMatch(/<img/);
    expect(walk(h.$("ssh-list")).filter((x) => x.nodeName === "IMG")).toEqual([]);
    withLocale("ko", () => {
      h.renderSsh();
      const all = walk(h.$("ssh-list"));
      const keys = all.filter((x) => x.nodeName === "BUTTON").map((x) => x.dataset.uiKey);
      expect(keys).toEqual([`retry:${HID}`, `edit:${HID}`, `remove:${HID}`, `disconnect:${HID2}`, `installKey:${HID2}`, `edit:${HID2}`, `remove:${HID2}`]);
      const text = ser(h.$("ssh-list"));
      expect(text).toContain("u@dev.example:2222");
      expect(text).toContain(I18N.t("ssh.noSandbox"));
      expect(text).toContain(I18N.t("ssh.projects", { count: 2 }));
      expect(text).toContain(I18N.t("ssh.ik.hint"));
      expect(all.filter((x) => x.dataset?.sshId).map((x) => x.dataset.tone)).toEqual(["danger", "ok"]);
    });
    // switch off: the banner with its link to the Extensions card, Add off
    const off = harness(() => list([host()], { enabled: false }));
    await off.loadSsh();
    expect([off.$("ssh-off").hidden, off.$("ssh-add-btn").disabled]).toEqual([false, true]);
    walk(off.$("ssh-off")).find((x) => x.nodeName === "BUTTON").onclick();
    expect(off.calls.at(-1).path).toBe("openExtension:ssh");
  });

  test("add: the destination parsed into {dest, user, port}, resolved, the summary in the confirm, saved with its hash (ssh_stale: once more); a bad one sends nothing", async () => {
    let stale = true;
    const h = harness((path) => {
      if (path === "/api/ssh") return list([]);
      if (path === "/api/ssh/aliases") return { aliases: ["devbox", "dev2", "bad alias"] };
      if (path === "/api/ssh/resolve") return summary();
      if (path === "/api/ssh/hosts") { if (stale) { stale = false; throw coded("ssh_stale"); } return { id: HID }; }
      return {};
    });
    await h.loadSsh();
    h.sshAddOpen();
    await flush();
    // the aliases that start with what is typed, as buttons (a name with a blank is no alias)
    h.sshAdd.dest = "de";
    h.renderSsh();
    expect(walk(h.$("ssh-add")).filter((x) => /\bssh-alias\b/.test(x.className)).map((x) => x.textContent)).toEqual(["devbox", "dev2"]);
    // a bad destination: no request, the field says why
    h.sshAdd.dest = "fe80::1";
    const before = h.calls.length;
    await h.sshAddSubmit();
    expect(h.calls.length).toBe(before);
    withLocale("en", () => { h.renderSsh(); expect(ser(h.$("ssh-add"))).toContain(I18N.t("err.bad_dest")); });
    expect(walk(h.$("ssh-add")).find((x) => x.dataset?.uiKey === "add-dest").getAttribute("aria-invalid")).toBe("true");
    h.sshAdd.dest = " u@dev.example:2222 ";
    h.sshAdd.name = "dev";
    await h.sshAddSubmit();
    expect(posts(h)).toEqual([
      ["/api/ssh/resolve", { dest: "dev.example", user: "u", port: 2222 }],
      ["/api/ssh/hosts", { dest: "dev.example", user: "u", port: 2222, name: "dev", expect: HASH }],
      ["/api/ssh/resolve", { dest: "dev.example", user: "u", port: 2222 }],
      ["/api/ssh/hosts", { dest: "dev.example", user: "u", port: 2222, name: "dev", expect: HASH }],
    ]);
    expect(h.confirms.length).toBe(2);
    withLocale("ko", () => {
      const tx = texts(h.confirms[0].body);
      expect([tx.includes(I18N.t("ssh.cf.noSandbox")), tx.includes(I18N.t("ssh.cf.authOff")), tx.includes("dev.example"), tx.at(-1)]).toEqual([true, true, true, HASH.slice(0, 12)]);
    });
    expect([h.sshAdd, h.sshAutoKey.has(HID), h.calls.at(-1).path]).toEqual([null, true, "/api/ssh"]);
    // a refusal for a field puts it there (and cancelling the confirm sends nothing)
    const r = harness((path) => { if (path === "/api/ssh") return list([]); if (path === "/api/ssh/resolve") throw coded("bad_user"); return {}; });
    await r.loadSsh();
    r.sshAddOpen();
    r.sshAdd.dest = "u@h";
    await r.sshAddSubmit();
    expect(r.sshAdd.err).toMatchObject({ error: "bad_user", field: "dest" });
    const c = harness((path) => (path === "/api/ssh" ? list([]) : path === "/api/ssh/resolve" ? summary() : {}));
    c.env.confirmAnswer = false;
    await c.loadSsh();
    c.sshAddOpen();
    c.sshAdd.dest = "h";
    await c.sshAddSubmit();
    expect(posts(c).map((p: any) => p[0])).toEqual(["/api/ssh/resolve"]);
  });

  test("the login question: the host's text as text, a password box, the answer posted once and gone from the DOM at once; another tab's done closes it", async () => {
    let field: any = null;
    const h = harness((path) => (path === "/api/ssh" ? list([host({ state: "auth" })]) : { ok: true }));
    await h.loadSsh();
    h.env.onCall = (path: string) => (path.startsWith("/api/ssh/auth/") && field ? field.value : undefined);
    h.onSshAuth({ data: JSON.stringify({ id: "q1", hostId: HID, prompt: `${EVIL} Password:`, echo: false, expires: Date.now() + 60_000 }) });
    const d = h.sshAskDom;
    expect(d.box.hidden).toBe(false);
    expect(ser(d.box)).toContain("&lt;img src=x onerror=alert(1)> Password:");
    expect(walk(d.box).filter((x) => x.nodeName === "IMG")).toEqual([]);
    field = walk(d.field).find((x) => x.nodeName === "INPUT");
    expect([field.type, field.autocomplete]).toEqual(["password", "new-password"]);
    expect(h.env.$("app").inert).toBe(true);
    field.value = SECRET;
    await h.sshAskSend();
    await h.sshAskSend(); // (a second press: the question is gone, nothing more is sent)
    expect(posts(h)).toEqual([["/api/ssh/auth/q1", { answer: SECRET }]]);
    expect(h.calls.at(-1).at).toBe(""); // the field was emptied before the request went
    expect([field.value, d.field.childNodes.length, d.box.hidden, h.sshAsk, h.sshPrompts.size, h.env.$("app").inert]).toEqual(["", 0, true, null, 0, false]);
    expect(dump(d.box)).not.toContain(SECRET);
    // an echoing question: a plain text box; another tab answered it: closed here with no request
    h.onSshAuth({ data: JSON.stringify({ id: "q2", hostId: HID, prompt: "Code:", echo: true, expires: Date.now() + 60_000 }) });
    expect(walk(d.field).find((x) => x.nodeName === "INPUT").type).toBe("text");
    walk(d.field).find((x) => x.nodeName === "INPUT").value = "123456";
    h.onSshAuth({ data: JSON.stringify({ id: "q2", done: true }) });
    expect([d.box.hidden, d.field.childNodes.length, posts(h).length]).toEqual([true, 0, 1]);
    // put aside (another dialog, Esc): its card offers [Answer], which opens it again; Cancel posts the cancel
    h.onSshAuth({ data: JSON.stringify({ id: "q3", hostId: HID, prompt: "Password:", echo: false, expires: Date.now() + 60_000 }) });
    h.closeSshAsk(false);
    expect(h.sshPrompts.has("q3")).toBe(true);
    const answer = walk(h.$("ssh-list")).find((x) => x.dataset?.uiKey === `answer:${HID}`);
    expect(answer).toBeTruthy();
    answer.onclick();
    expect(h.sshAsk.q.id).toBe("q3");
    await h.sshAskCancel();
    expect([posts(h).at(-1)![0], h.sshAsk, h.sshPrompts.size]).toEqual(["/api/ssh/auth/q3/cancel", null, 0]);
    // an expired question never opens; a refused answer (already answered elsewhere) closes with the reason
    h.onSshAuth({ data: JSON.stringify({ id: "q4", hostId: HID, prompt: "x", echo: false, expires: Date.now() - 1 }) });
    expect(h.sshAsk).toBe(null);
    const g = harness((path) => { if (path === "/api/ssh") return list([host()]); throw coded("no_such_prompt"); });
    await g.loadSsh();
    g.onSshAuth({ data: JSON.stringify({ id: "q5", hostId: HID, prompt: "x", echo: false, expires: Date.now() + 60_000 }) });
    walk(g.sshAskDom.field).find((x: any) => x.nodeName === "INPUT").value = "pw";
    await g.sshAskSend();
    expect([g.sshAsk, g.sshMsg.kind]).toEqual([null, "warn"]);
  });

  test("(Stage 4.8g, D243) an event heard while GET /api/ssh is on its way is merged into its answer; one heard before it was asked is not", async () => {
    let hold: ((v: unknown) => void)[] | null = null;
    const h = harness((path) => (path === "/api/ssh" ? (hold ? new Promise((go) => hold!.push(() => go(list([host({ state: "connecting" })])))) : list([host({ state: "connecting" })])) : {}));
    await h.loadSsh();
    hold = [];
    const p = h.sshFetch(); // (a stream reopened)
    await flush();
    h.onSshEvent({ data: JSON.stringify({ hosts: [{ id: HID, state: "ready", since: 5 }], rev: 4, boot: "b1" }) });
    hold.shift()!(null); // the answer the server made before the host was ready
    await p;
    expect(h.sshData.hosts[0].state).toBe("ready"); // (the old code: "connecting" until the next event)
    // an event from before the request (heard, then the request asked) is not merged into the newer answer
    h.onSshEvent({ data: JSON.stringify({ hosts: [{ id: HID, state: "failed", reason: "unreachable", since: 6 }], rev: 4, boot: "b1" }) });
    const q = h.sshFetch();
    await flush();
    hold.shift()!(null);
    await q;
    expect(h.sshData.hosts[0].state).toBe("connecting");
  });

  test("(Stage 5.1p) a load that a newer one overtook ends with the newer answer: Connect's line says connected when the host's probe moved the revision meanwhile", async () => {
    let hold: ((v: unknown) => void)[] | null = null;
    const states = ["connecting", "ready"];
    const h = harness((path) => {
      if (path !== "/api/ssh") return { ok: true };
      if (!hold) return list([host({ state: "connecting" })]);
      const [state, rev] = [states.shift()!, 5 - states.length]; // the test's own load (rev 4), then the event's (rev 5)
      return new Promise((go) => hold!.push(() => go(list([host({ state, since: 2 })], { rev }))));
    });
    await h.loadSsh();
    hold = [];
    const tested = h.sshTest(h.sshData.hosts[0]); // POST .../test answered; its GET /api/ssh on its way
    await flush();
    // the probe saved the host's platform: a newer revision, the tab loads again (that load overtakes the test's)
    h.onSshEvent({ data: JSON.stringify({ hosts: [{ id: HID, state: "ready", since: 2 }], rev: 5, boot: "b1" }) });
    await flush();
    expect(hold.length).toBe(2);
    hold.shift()!(null); // the test's load answers first (made before the host was ready): dropped, the newer one kept
    await flush();
    hold.shift()!(null);
    await tested;
    expect(h.sshData.hosts[0].state).toBe("ready");
    withLocale("en", () => expect(h.sshMsg && h.sshMsg.fn()).toBe(I18N.t("ssh.connected", { name: "devbox" }))); // (the old code: nothing)
  });

  test("events: the same revision updates a card with no request, a newer one loads; the switch follows; a host this tab added opens its key check", async () => {
    let keys = [{ host: "devbox:22", type: "ssh-ed25519", sha256: "SHA256:k1", known: "no" }];
    const h = harness((path) => {
      if (path === "/api/ssh") return list([host()]);
      if (path.endsWith("/scan")) return { keys };
      return { ok: true };
    });
    await h.loadSsh();
    const n = h.calls.length;
    h.onSshEvent({ data: JSON.stringify({ hosts: [{ id: HID, state: "connecting", since: 2 }], rev: 4, boot: "b1" }) });
    await flush();
    expect(h.calls.length).toBe(n);
    withLocale("ko", () => expect(ser(h.$("ssh-list"))).toContain(I18N.t("ssh.st.connecting")));
    h.onSshEvent({ data: JSON.stringify({ hosts: [], rev: 5, boot: "b1" }) });
    await flush();
    expect(h.calls.length).toBe(n + 1);
    h.onSshSwitch({ data: JSON.stringify({ extensions: [{ id: "ssh", on: false }] }) });
    await flush();
    expect(h.calls.length).toBe(n + 2);
    // a host added here: its first host_key_unknown opens the check by itself, [Trust] sends the fingerprint shown, then connects
    h.sshAutoKey.add(HID);
    h.onSshEvent({ data: JSON.stringify({ hosts: [{ id: HID, state: "latched", reason: "host_key_unknown", since: 3 }], rev: 4, boot: "b1" }) });
    await flush();
    expect(posts(h).map((p: any) => p[0])).toEqual([`/api/ssh/hosts/${HID}/scan`, `/api/ssh/hosts/${HID}/trust`, `/api/ssh/hosts/${HID}/test`]);
    expect(posts(h)[1]![1]).toEqual({ keys: ["SHA256:k1"] });
    expect(h.confirms[0].title).toBe(I18N.t("ssh.key.title", { name: "devbox" }));
    // an owner's changed key: no dialog, the line says to fix it in the server's terminal
    keys = [{ host: "devbox:22", type: "ssh-ed25519", sha256: "SHA256:k2", known: "changed" } as any];
    const c = h.confirms.length;
    await h.sshHostKey(h.sshData.hosts[0]);
    expect([h.confirms.length, h.sshMsg.kind]).toEqual([c, "error"]);
    // nothing loads while the tab is hidden; the stream-open handler only while it shows
    for (const [page, tab] of [["chat", "ssh"], ["settings", "mcp"]]) {
      const hid = harness(() => list([host()]), { page, tab });
      hid.onSshStreamOpen();
      hid.onSshEvent({ data: JSON.stringify({ hosts: [], rev: 9, boot: "b1" }) });
      await flush();
      expect([page, tab, hid.calls]).toEqual([page, tab, []]);
    }
  });

  test("approve, install the key, edit, remove: what each sends", async () => {
    const h = harness((path) => {
      if (path === "/api/ssh") return list([host({ state: "latched", reason: "config_changed", user: "u", summary: summary() }), host({ id: HID2, name: "pw", dest: "pw", state: "ready", login: "password", projects: 1 })], { publicKey: { type: "ssh-ed25519", sha256: "SHA256:pub" } });
      if (path === "/api/ssh/resolve") return summary({ port: 22, hash: "f".repeat(64) });
      return { ok: true };
    });
    await h.loadSsh();
    const [a, b] = h.sshData.hosts;
    await h.sshApprove(a);
    expect(posts(h).slice(0, 3)).toEqual([["/api/ssh/resolve", { dest: "devbox", user: "u" }], [`/api/ssh/hosts/${HID}/approve`, { expect: "f".repeat(64) }], [`/api/ssh/hosts/${HID}/test`, {}]]);
    expect(h.confirms[0].body.filter((r: string[]) => r[0].includes("ssh-cf-changed")).map((r: string[]) => r[1])).toEqual([I18N.t("ssh.cf.port"), "22"]);
    await h.sshInstallKey(b);
    expect(posts(h).at(-1)).toEqual([`/api/ssh/hosts/${HID2}/install-key`, { expect: "SHA256:pub" }]);
    expect(texts(h.confirms.at(-1).body)).toEqual(expect.arrayContaining(["ssh-ed25519 SHA256:pub", "~/.ssh/authorized_keys"]));
    h.sshStartEdit(b);
    h.sshEdit.name = "renamed";
    h.sshEdit.channels = "99";
    await h.sshSaveEdit(b);
    expect(h.sshEdit.err).toMatchObject({ error: "bad_channels", field: "channels" });
    h.sshEdit.channels = "5";
    await h.sshSaveEdit(b);
    expect(posts(h).at(-1)).toEqual([`/api/ssh/hosts/${HID2}`, { name: "renamed", channels: 5 }]);
    await h.sshRemove(b);
    expect(posts(h).at(-1)).toEqual([`/api/ssh/hosts/${HID2}/remove`, {}]);
    expect(texts(h.confirms.at(-1).body)).toEqual([I18N.t("ssh.removeInUse", { count: 1 })]);
  });

  test("elsewhere: the session's host chip (name, tone, opens the card), the picker's remote group, the projects tab's line", async () => {
    const proj = { id: "pabcdefghij", path: "/home/u/proj", display: "/home/u/proj", host: { id: HID, name: "devbox" } };
    const h = harness((path) => (path === "/api/ssh" ? list([host({ state: "ready", name: EVIL })]) : {}), { page: "chat", current: "s1", project: proj });
    h.sshSyncChip(); // (no list yet: it loads it, then draws the host's state)
    await flush();
    const chip = h.$("ssh-chip");
    expect([chip.hidden, chip.dataset.tone, chip.querySelector(".ssh-chip-text").textContent]).toEqual([false, "ok", EVIL]);
    expect(walk(chip).filter((x) => x.nodeName === "IMG")).toEqual([]);
    chip.onclick();
    expect(h.calls.at(-1).path).toBe("openSettings:ssh");
    const groups: any[] = [];
    h.sshPickerPlaces((title: string, btns: any[]) => groups.push([title, btns.length]));
    expect(groups).toEqual([[I18N.t("ssh.picker.group"), 1]]);
    expect(h.placed).toEqual([{ label: EVIL, path: "~", iconName: "remote", host: { id: HID, name: EVIL } }]);
    // a local session: no chip
    const l = harness(() => list([]), { page: "chat", current: "s1", project: { id: "pzzzzzzzzzz", path: "/w" } });
    l.sshSyncChip();
    expect(l.$("ssh-chip").hidden).toBe(true);
    // Settings > Projects: the line under the list's place, with its link
    const s = harness((path) => (path === "/api/extensions" ? { extensions: [{ id: "ssh", on: true }] } : list([host()])), { tab: "projects" });
    const spList = s.$("sp-list"), parent = s.env.document.createElement("div");
    parent.appendChild(spList);
    s.sshProjectsTab("projects");
    await flush();
    const note = s.$("ssh-proj-note");
    expect([note.hidden, note.parentNode === parent, s.calls.map((c: any) => c.path)]).toEqual([false, true, ["/api/extensions", "/api/ssh"]]);
    // the switch off (or no "ssh" switch at all: an older server): the picker and the projects tab send no SSH request
    for (const ext of [{ extensions: [{ id: "ssh", on: false }] }, { extensions: [{ id: "spend", on: true }] }]) {
      const o = harness((path) => (path === "/api/extensions" ? ext : list([host()])), { tab: "projects" });
      o.sshProjectsTab("projects");
      o.sshPickerPlaces(() => {});
      await flush();
      o.sshPickerPlaces(() => {});
      await flush();
      expect(o.calls.map((c: any) => c.path)).toEqual(["/api/extensions"]);
    }
  });

  test("loadSsh sends nothing under an open edit or a change in flight; a failed list says so", async () => {
    const h = harness(() => list([host()]));
    await h.loadSsh();
    h.sshStartEdit(h.sshData.hosts[0]);
    await h.loadSsh();
    expect(h.calls.length).toBe(1);
    const f = harness(() => { throw coded("not_found"); });
    await f.loadSsh();
    withLocale("en", () => { f.renderSsh(); expect(ser(f.$("ssh-list"))).toContain(I18N.t("ssh.loadFailed")); });
  });
});
