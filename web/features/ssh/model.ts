// SSH hosts' state and requests (Stage 3.9f, D166; the wiki's SSH remote projects design §9, §4.4, src/features/ssh.ts;
// React since Stage 8.2f — was app.d/ssh.js). In the first chunk: the host list also shows outside the tab (the
// session's host chip, the picker's remote group, Settings > Projects' line) and the login question (`event:
// ssh-auth`) may come at any time. The tab (SshPane.tsx) and the dialog (AskDialog.tsx) draw what this module keeps;
// a change of it bump()s. Every string a server or a host sends stays text.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { legacy, legacyFn, loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";

export type Host = {
  id: string; name: string; dest: string; user?: string | null; port?: number | null; state: string; reason?: string;
  params?: Record<string, unknown>; platform?: { os: string; [k: string]: unknown }; runtime?: string; projects: number;
  summary?: unknown; login?: string; [k: string]: unknown;
};
export type View = { enabled: boolean; auth: string; hosts: Host[]; publicKey?: { type: string; sha256: string } | null; [k: string]: unknown };
export type Prompt = { id: string; hostId: string; prompt: string; echo: boolean; expires: number; done?: boolean };
export type AddDraft = { dest: string; name: string; runtime: string; channels: string; idle: string; shell: string; adv: boolean; err: FieldErr | null };
export type EditDraft = { id: string; name: string; runtime: string; channels: string; idle: string; shell: string; err: FieldErr | null; [k: string]: unknown };
export type FieldErr = { error: string; params?: unknown; field: string };

/** What the tab and the outside parts draw (module state: a change bump()s the store). */
export const S = {
  data: null as View | null, busy: false, msg: null as null | { fn: () => string; kind: string }, loadFailed: false, loading: false, failedAt: 0,
  /** The "ssh" switch as last seen (null: not yet). */
  switchOn: null as boolean | null, switchAsked: false,
  add: null as AddDraft | null, edit: null as EditDraft | null, aliases: null as string[] | null,
  /** The card a link asked for (openSshHost): in view at the next render with the list. */
  want: null as string | null,
  hostBusy: new Set<string>(), autoKey: new Set<string>(),
  prompts: new Map<string, Prompt>(), parked: new Set<string>(),
  /** The open login question and where the focus was (null: closed). */
  ask: null as null | { q: Prompt; opener: Element | null; prevInert: boolean; sending: boolean; err: string },
  /** Selectors the tab tries after its next render. */
  focus: null as string[] | null,
};
export const sshUi = createStore<{ rev: number }>(() => ({ rev: 0 }));
export const bump = () => sshUi.setState((s) => ({ rev: s.rev + 1 }));
export const focus = (...sel: string[]) => { S.focus = sel; bump(); };

let failCode = "", failParams: Record<string, unknown> | null = null;
const L = () => pageLib();
export const shown = () => { const u = stores().ui.getState(); return u.page === "settings" && u.settingsTab === "ssh"; };
export const hostById = (id: string) => (S.data && S.data.hosts.find((h) => h.id === id)) || null;
export const path = (id: string, verb?: string) => `/api/ssh/hosts/${encodeURIComponent(id)}${verb ? `/${verb}` : ""}`;
export function setMsg(fn: (() => string) | null, kind = "") { S.msg = fn ? { fn, kind } : null; bump(); }
// (Stage 6.6u, D359) a ProxyJump piayn cannot rebuild: the error's text, then why (sshJumpFix)
export const errText = (code: string, params?: unknown, message?: string) => [L().requestErrorText(code, message || "", params || undefined), L().sshJumpFix(code, params)].filter(Boolean).join(" ");
export const failed = (err: ApiError) => () => (err.code ? errText(err.code, err.params, err.message) : t("ssh.failed"));
/** A host's buttons are off while any change of the tab or one of that host's is in flight. */
export const dis = (h: Host | null) => S.busy || (!!h && S.hostBusy.has(h.id));
/** The login questions of a host that wait (the newest last). */
export const waiting = (id: string) => [...S.prompts.values()].filter((q) => q.hostId === id);
const confirm = (o: object) => legacyFn<(o: object) => Promise<boolean>>("confirmDanger")(o);

/** One request of the tab: POST `body` (GET with opts.get) to `p`; `host`: only that card's buttons are off meanwhile. */
export async function call(p: string, body: unknown, done: ((r: any) => string) | null, opts: { host?: Host; get?: boolean; quiet?: boolean } = {}): Promise<any> {
  const h = opts.host || null;
  if (h) S.hostBusy.add(h.id); else S.busy = true;
  failCode = ""; failParams = null;
  bump();
  let r: any;
  try {
    r = await api(p, opts.get ? {} : { method: "POST", body: JSON.stringify(body || {}) });
    const answer = r;
    if (done) setMsg(() => done(answer), "ok");
  } catch (err) {
    r = undefined;
    const e = err as ApiError;
    failCode = e.code || "";
    failParams = e.params && typeof e.params === "object" ? e.params : null;
    if (!loggedOut(err) && !opts.quiet) setMsg(failed(e), "error");
  }
  if (h) S.hostBusy.delete(h.id); else S.busy = false;
  bump();
  return r;
}

export async function loadSsh(): Promise<void> {
  if (S.busy || S.edit) return; // (nothing under an open edit or a change in flight; the add card's draft survives a load)
  await fetchList();
}
// (Stage 4.8g, D243) The `ssh` events heard while a GET was on its way are merged into its answer.
const heard: unknown[] = [];
// (Stage 5.1p) A load that a newer one overtook ends when the newest has its answer.
let latest: Promise<void> = Promise.resolve();
let seq = 0;
export function fetchList(): Promise<void> { const p = load(); latest = p; return p; }
async function load(): Promise<void> {
  const my = ++seq;
  S.loading = true;
  heard.length = 0;
  let again = false;
  try {
    const r = await api("/api/ssh");
    if (my !== seq) return latest;
    let v: View = L().sshView(r);
    for (const ev of heard.splice(0)) { const m = L().sshMerge(v, ev); if (m.reload) again = true; else v = m.view; }
    S.data = v;
    S.switchOn = v.enabled;
    S.loadFailed = false;
    S.failedAt = 0;
  } catch (err) {
    if (my !== seq) return latest;
    if (loggedOut(err)) return;
    S.loadFailed = true;
    S.failedAt = Date.now();
  } finally { if (my === seq) S.loading = false; }
  afterChange([]);
  if (again) void fetchList();
}
/**
 * The host list for what shows outside the tab, loaded when it is missing and wanted: a remote project exists, or the
 * switch is on (asked once with GET /api/extensions). A failed load is not tried again for 30 s.
 */
export async function ensure(): Promise<void> {
  if (S.data || S.loading || (S.failedAt && Date.now() - S.failedAt < 30_000)) return;
  const remote = (legacy().projects?.() ?? []).some((p) => L().sshProjectHost(p));
  if (!remote && S.switchOn === null && !S.switchAsked) {
    S.switchAsked = true;
    try {
      const r: any = await (legacy().extSwitches as () => Promise<any>)();
      const row = r && Array.isArray(r.extensions) ? r.extensions.find((x: any) => x && x.id === "ssh") : null;
      S.switchOn = !!(row && row.on === true);
    } catch { S.switchAsked = false; return; }
  }
  if (remote || S.switchOn) await fetchList();
}
/** After the list changed: what shows it draws again, and a host this tab added may need its key check. */
export function afterChange(changed: string[]): void {
  bump();
  (legacy().renderPlaces as (() => void) | undefined)?.();
  // (Stage 3.9g) a remote project's availability follows its host's state: the sidebar's rows load again
  const projects = legacy().projects?.() ?? [];
  if (changed.some((id) => projects.some((p) => { const host = L().sshProjectHost(p); return !!host && host.id === id; }))) (legacy().reloadProjects as (() => void) | undefined)?.();
  for (const id of changed) {
    const h = hostById(id);
    if (!h || !S.autoKey.has(id)) continue;
    if (h.state === "ready") S.autoKey.delete(id);
    else if (h.state === "latched" && h.reason === "host_key_unknown") { S.autoKey.delete(id); void hostKey(h); }
  }
}

export function addOpen(): void {
  if (!S.add) {
    S.add = { dest: "", name: "", runtime: "", channels: "", idle: "", shell: "auto", adv: false, err: null };
    if (S.aliases === null) void loadAliases();
  }
  focus('#st-ssh [data-ui-key="add-dest"]');
}
export function addClose(): void { S.add = null; focus("#ssh-add-btn"); }
async function loadAliases(): Promise<void> {
  S.aliases = [];
  try {
    const r: any = await api("/api/ssh/aliases");
    const list = Array.isArray(r) ? r : r && Array.isArray(r.aliases) ? r.aliases : [];
    S.aliases = list.filter((a: unknown) => typeof a === "string" && a.length <= 255 && !/[\p{Cc}\p{Cf}\s]/u.test(a)).slice(0, 500);
  } catch {}
  bump();
}
/** The field an error code belongs to (the add and edit forms). */
export const fieldOf = (code: string) => ({ bad_dest: "dest", bad_user: "dest", bad_port: "dest", host_exists: "dest", bad_host_name: "name", bad_runtime: "runtime", bad_channels: "channels", bad_idle: "idle", bad_host_shell: "shell" } as Record<string, string>)[code] || "";

/** Add: checked here first; resolved (no connection) and shown in #confirm; saved with the hash shown (409 ssh_stale: again). */
export async function addSubmit(): Promise<void> {
  const d = S.add;
  if (!d || S.busy) return;
  const r = L().sshDraftBody(d);
  if (r.error) { d.err = r; focus(`#st-ssh [data-ui-key="add-${r.field}"]`); return; }
  for (let tries = 0; tries < 3; tries++) {
    const answer = await call("/api/ssh/resolve", r.resolve, null);
    if (!answer) { if (fieldOf(failCode) && S.add === d) { d.err = { error: failCode, params: failParams, field: fieldOf(failCode) }; bump(); } return; }
    const summary = L().sshSummaryOf(answer);
    if (!summary) { setMsg(() => t("ssh.failed"), "error"); return; }
    const shownDest = L().sshDestText({ ...r.body, user: r.body.user || null, port: r.body.port || null });
    const yes = await confirm({
      title: () => t("ssh.cf.titleAdd", { dest: L().sshVisible(shownDest) }),
      body: () => L().sshSummaryBody(summary, { auth: S.data ? S.data.auth : "off" }),
      ok: () => t("ssh.cf.add"), cancel: () => t("ssh.cancel"),
    });
    if (!yes || S.add !== d) return;
    const made = await call("/api/ssh/hosts", { ...r.body, expect: summary.hash }, null);
    if (!made && failCode === "ssh_stale") { setMsg(() => t("ssh.stale"), "warn"); continue; }
    if (!made) { if (fieldOf(failCode)) { d.err = { error: failCode, params: failParams, field: fieldOf(failCode) }; bump(); } return; }
    const id = typeof made.id === "string" ? made.id : made.host && typeof made.host.id === "string" ? made.host.id : "";
    if (id) S.autoKey.add(id);
    S.add = null;
    const label = r.body.name || shownDest;
    setMsg(() => t("ssh.added", { name: label }), "ok");
    await fetchList();
    focus("#ssh-add-btn");
    return;
  }
}
/** Connect / retry (POST .../test); a first-time key opens its check. */
export async function test(h: Host, o: { noKey?: boolean } = {}): Promise<void> {
  S.autoKey.add(h.id);
  const r = await call(path(h.id, "test"), null, null, { host: h });
  await fetchList();
  const now = hostById(h.id);
  if (!now) return;
  if (now.state === "latched" && now.reason === "host_key_unknown" && !o.noKey && S.autoKey.has(h.id)) { S.autoKey.delete(h.id); await hostKey(now); return; }
  if (r && now.state === "ready") { S.autoKey.delete(h.id); setMsg(() => t("ssh.connected", { name: now.name }), "ok"); }
}
export async function verb(h: Host, v: string, done: (r: any) => string, body?: unknown): Promise<void> {
  const r = await call(path(h.id, v), body || null, done, { host: h });
  if (r !== undefined) await fetchList();
}
/** The host-key check (design §9, Q8): scan, #confirm with every fingerprint, [Trust] sends the ones shown, then connect. */
export async function hostKey(h: Host): Promise<void> {
  for (let tries = 0; tries < 2; tries++) {
    const scan = await call(path(h.id, "scan"), null, null, { host: h });
    if (!scan) return;
    const body = L().sshKeyBody(scan.keys, h.name);
    if (body.blocked) { setMsg(() => t("ssh.key.ownerFix", { name: h.name }), "error"); return; }
    if (body.nothing) { await test(h, { noKey: true }); return; }
    const yes = await confirm({ title: () => t("ssh.key.title", { name: h.name }), body: () => body.rows, ok: () => t(body.replace ? "ssh.key.replace" : "ssh.key.trust"), cancel: () => t("ssh.cancel") });
    if (!yes) return;
    const ok = await call(path(h.id, "trust"), { keys: body.trust, ...(body.replace ? { replace: true } : {}) }, () => t("ssh.key.trusted", { name: h.name }), { host: h });
    if (!ok && failCode === "ssh_stale") { setMsg(() => t("ssh.stale"), "warn"); continue; }
    if (!ok) return;
    await test(h, { noKey: true });
    return;
  }
}
/** config_changed (§5.3): the new summary with what moved since the approved one, then approve its hash. */
export async function approve(h: Host): Promise<void> {
  for (let tries = 0; tries < 3; tries++) {
    const answer = await call("/api/ssh/resolve", { dest: h.dest, ...(h.user ? { user: h.user } : {}), ...(h.port ? { port: h.port } : {}) }, null, { host: h });
    const summary = L().sshSummaryOf(answer);
    if (!summary) return;
    const yes = await confirm({ title: () => t("ssh.cf.titleApprove", { name: h.name }), body: () => L().sshSummaryBody(summary, { auth: S.data ? S.data.auth : "off", before: h.summary }), ok: () => t("ssh.approveOk"), cancel: () => t("ssh.cancel") });
    if (!yes) return;
    const ok = await call(path(h.id, "approve"), { expect: summary.hash }, () => t("ssh.approved", { name: h.name }), { host: h });
    if (!ok && failCode === "ssh_stale") { setMsg(() => t("ssh.stale"), "warn"); continue; }
    if (ok) await test(h);
    return;
  }
}
/** A host that took a password: the server user's public key into the host's authorized_keys. */
export async function installKey(h: Host): Promise<void> {
  const pub = S.data && S.data.publicKey;
  if (!pub) { setMsg(() => errText("no_public_key"), "error"); return; }
  const yes = await confirm({ title: () => t("ssh.ik.title", { name: h.name }), body: () => L().sshInstallKeyBody(h, pub), ok: () => t("ssh.installKeyOk"), cancel: () => t("ssh.cancel"), plain: true });
  if (!yes) return;
  await verb(h, "install-key", () => t("ssh.ik.done", { name: h.name }), { expect: pub.sha256 });
}
export function startEdit(h: Host): void {
  S.edit = { ...L().sshEditDraft(h), err: null };
  focus(`#st-ssh [data-ui-key=${JSON.stringify(`edit-name:${h.id}`)}]`);
}
export function cancelEdit(): void { S.edit = null; bump(); }
export async function saveEdit(h: Host): Promise<void> {
  const d = S.edit;
  if (!d || d.id !== h.id) return;
  const r = L().sshEditBody(h, d);
  if (r.error) { d.err = r; bump(); return; }
  if (!Object.keys(r.body).length) { S.edit = null; bump(); return; }
  const ok = await call(path(h.id), r.body, () => t("ssh.saved", { name: r.body.name || h.name }), { host: h });
  if (!ok) { if (fieldOf(failCode) && S.edit === d) { d.err = { error: failCode, params: failParams, field: fieldOf(failCode) }; bump(); } return; }
  S.edit = null;
  await fetchList();
}
export async function remove(h: Host): Promise<void> {
  const yes = await confirm({ title: () => t("ssh.removeTitle", { name: h.name }), body: () => [["", t(h.projects ? "ssh.removeInUse" : "ssh.removeBody", { count: h.projects })]], ok: () => t("ssh.remove"), cancel: () => t("ssh.cancel") });
  if (!yes) return;
  const r = await call(path(h.id, "remove"), null, () => t("ssh.removed", { name: h.name }), { host: h });
  if (r !== undefined) { S.autoKey.delete(h.id); await fetchList(); }
  focus("#ssh-add-btn");
}
/** Settings > SSH at one host's card (the session chip, the projects tab's line). */
export function openSshHost(id: string | null): void {
  S.want = id || null;
  legacyFn<(tab: string) => void>("openSettings")("ssh");
}

// ---- the login question (`event: ssh-auth`): its dialog is AskDialog.tsx
/** Opens a login question (another one open: it is put aside first). */
export function openAsk(q: Prompt): void {
  if (S.ask) closeAsk(false);
  S.parked.delete(q.id);
  const a = document.activeElement;
  const app = document.getElementById("app");
  S.ask = { q, opener: a && a !== document.body ? a : null, prevInert: !!(app && (app as HTMLElement & { inert?: boolean }).inert), sending: false, err: "" };
  bump();
}
/**
 * Closes the dialog. `done`: the question is over; otherwise it is only put aside (Esc, Back, the backdrop, another
 * dialog opening): the host's card offers [Answer] while it waits. The field leaves the DOM with it.
 */
export function closeAsk(refocus: boolean, done = false): void {
  const s = S.ask;
  if (!s) return;
  S.ask = null;
  if (!done && S.prompts.has(s.q.id)) S.parked.add(s.q.id);
  closing = { refocus: refocus ? s.opener : null, prevInert: s.prevInert };
  bump();
  // a question that came meanwhile and was not put aside shows next
  if (done) { const next = [...S.prompts.values()].find((q) => !S.parked.has(q.id)); if (next) openAsk(next); }
}
/** What the dialog does as it closes (set by closeAsk, taken by AskDialog). */
export let closing: null | { refocus: Element | null; prevInert: boolean } = null;
export const takeClosing = () => { const c = closing; closing = null; return c; };

/** Send: the typed answer is taken out of the field at once (never kept, never in the URL); one POST, once. */
export async function askSend(field: HTMLInputElement | null): Promise<void> {
  const s = S.ask;
  if (!s || s.sending || !field) return;
  const answer = field.value;
  field.value = "";
  if (!L().sshAnswerFits(answer)) { s.err = t("ssh.ask.tooLong"); bump(); return; }
  s.sending = true;
  bump();
  try {
    await api(`/api/ssh/auth/${encodeURIComponent(s.q.id)}`, { method: "POST", body: JSON.stringify({ answer }) });
    S.prompts.delete(s.q.id);
    if (S.ask === s) closeAsk(true, true);
  } catch (err) {
    if (S.ask !== s) return;
    if (loggedOut(err)) return;
    const e = err as ApiError;
    if (e.code === "no_such_prompt") { S.prompts.delete(s.q.id); closeAsk(true, true); setMsg(failed(e), "warn"); return; }
    s.sending = false;
    s.err = failed(e)();
    bump();
    field.focus();
  }
}
export async function askCancel(field: HTMLInputElement | null): Promise<void> {
  const s = S.ask;
  if (!s || s.sending) return;
  s.sending = true;
  if (field) field.value = "";
  S.prompts.delete(s.q.id);
  closeAsk(true, true);
  try { await api(`/api/ssh/auth/${encodeURIComponent(s.q.id)}/cancel`, { method: "POST", body: "{}" }); } catch {}
}
/** The seconds left ran out: the question is gone (the server forgets it too). */
export function askExpired(): void {
  const s = S.ask;
  if (!s) return;
  S.prompts.delete(s.q.id);
  closeAsk(false, true);
  setMsg(() => t("ssh.ask.expired"), "warn");
}
/** A host card's [Answer]: its question put aside opens again. */
export function answerHost(h: Host): void {
  const q = waiting(h.id).pop();
  if (q) openAsk(q);
}

// ---- events
/** `event: ssh-auth` (every tab): a question opens the dialog (unless one is open); {id, done} closes it here too. */
export function onAuth(ev: { data: unknown }): void {
  const q: Prompt | null = L().sshAuthOf(ev.data);
  if (!q) return;
  if (q.done) {
    S.prompts.delete(q.id);
    S.parked.delete(q.id);
    if (S.ask && S.ask.q.id === q.id) closeAsk(false, true);
    else bump();
    return;
  }
  if (L().sshTimeLeft(q, Date.now()) === 0) return;
  S.prompts.set(q.id, q);
  if (!S.ask) openAsk(q);
  else bump();
}
/** `event: ssh`: the states merged in place; a host added, edited or removed loads the list again when something shows it. */
export function onEvent(ev: { data: unknown }, chipShown: () => boolean): void {
  if (S.loading) heard.push(ev.data);
  if (!S.data) return;
  const m = L().sshMerge(S.data, ev.data);
  if (m.reload) {
    if (shown() || chipShown() || (legacy().pickerOpen as (() => boolean) | undefined)?.()) void fetchList();
    else { S.data = null; bump(); }
    return;
  }
  if (m.view === S.data) return;
  S.data = m.view;
  afterChange(m.changed);
}
/** `event: extensions`: the "ssh" switch turned on or off. */
export function onSwitch(ev: unknown): void {
  const body = (legacy().extEventBody as ((e: unknown) => any) | undefined)?.(ev);
  const row = body && Array.isArray(body.extensions) ? body.extensions.find((x: any) => x && x.id === "ssh") : null;
  if (row && typeof row.on === "boolean") S.switchOn = row.on;
  if (!S.data || !row || typeof row.on !== "boolean" || row.on === S.data.enabled) return;
  S.data = { ...S.data, enabled: row.on };
  if (shown()) void loadSsh();
  else afterChange([]);
}
/** A stream (re)opened: the tab, when it shows, loads again (only then). */
export function onStreamOpen(): void { if (shown()) void loadSsh(); }

/** The open session's project's host ({id, name}) or null. */
export function currentHost(): { id: string; name: string } | null {
  const sid = legacy().currentSession?.() ?? "";
  if (!sid) return null;
  const p = (legacy().projectById as ((id: string) => unknown) | undefined)?.(legacy().currentProjectId?.() ?? "");
  return L().sshProjectHost(p) || null;
}
