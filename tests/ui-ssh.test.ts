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
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { loadLib, missingFrom, publicSource, settingsTabIcon, settingsTabs, withLocale } from "./helpers/source.ts";
import { decls, hasRule, pageDoc, spriteIds } from "./helpers/sheet.ts";
import { callsOf, code } from "./helpers/code-ast.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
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
    // (Stage 8.2f) the add form's message (errText): tests/web-ssh.test.tsx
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

describe("texts, index.html and CSS", () => {
  const sshCode = [...readdirSync(join(ROOT, "web/features/ssh")).filter((f) => /\.tsx?$/.test(f)).map((f) => `web/features/ssh/${f}`), "web/lib/ssh.ts", "web/lib/ssh-first.ts"];
  const frag = readdirSync(join(ROOT, "web/features/ssh")).map((f) => readFileSync(join(ROOT, "web/features/ssh", f), "utf8")).join("\n"), lib = publicSource("lib.d/ssh.js"); // (React since Stage 8.2f)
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
    expect(settingsTabIcon("ssh")).toBe("remote"); // (Stage 8.7g, D426: the settings dialog draws the tab)
    expect(settingsTabs().indexOf("spend")).toBeLessThan(settingsTabs().indexOf("ssh"));
    expect(settingsTabs().indexOf("ssh")).toBeLessThan(settingsTabs().indexOf("webhooks"));
    expect(spriteIds().filter((id) => id === "i-remote")).toEqual(["i-remote"]);
    expect(pageDoc().getElementById("st-ssh")).toBe(null); // (Stage 8.7g, D426: the settings dialog draws the tab's section) // (React draws the rest, Stage 8.2f)
    // (Stage 11.7e, D585: the view's and the lib's code by its AST - names, JSX tags and attributes, literal call arguments)
    const c = code(sshCode);
    expect(["select", "innerHTML", "outerHTML", "insertAdjacentHTML", "fillMarkdown", "style", "localStorage", "sessionStorage", "eval", "Function"].filter((n) => c.names.has(n))).toEqual([]);
    expect([...callsOf(c, "el", "select"), ...callsOf(c, "createElement", "select"), ...callsOf(c, "setAttribute", "style")]).toEqual([]);
    expect([c.names.has("form"), callsOf(c, "el", "form").length]).toEqual([false, 0]); // (the login question's box is no <form>: no password-saving prompt)
    expect([decls(".confirm.ssh-ask")?.["z-index"], decls(".cf-body:has(> .ssh-cf-k)")?.display, hasRule(".ssh-nosandbox")]).toEqual(["90", "grid", true]);
    expect(decls(".ssh-grid", { wrap: "@media (max-width: 720px)" })?.["grid-template-columns"]).toBe("minmax(0, 1fr)");
    // the dialog's z-index sits above #confirm's and the picker's
    const cf = decls(".confirm");
    expect([cf?.position, cf?.inset, cf?.["z-index"]]).toEqual(["fixed", "0", "80"]);
  });
  // (Stage 8.2f) the registrations at their orders and the tab's behaviour: tests/web-ssh.test.tsx (React)
});
