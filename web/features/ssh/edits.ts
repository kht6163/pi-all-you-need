// Settings > SSH's changes (Stage 3.9f, D166; React since Stage 8.2f; Stage 8.8d, D432: out of model.ts, in the tab's
// lazy chunk with SshPane.tsx): add, connect, the host-key check, approve, install the key, edit, remove. model.ts keeps
// the list, the outside parts and the login question (first chunk); a first-time key after a list change imports this.
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { bump, errText, failed, focus, hostById, openAsk, path, S, setMsg, waiting, type Host, type Prompt } from "./model.ts";
import { fetchList } from "./list.ts";
import { keychainHost, osChangedText } from "./keychain.ts";
import { sshAuthOf, sshDestText, sshDraftBody, sshEditBody, sshEditDraft, sshInstallKeyBody, sshKeyBody, sshSummaryBody, sshSummaryOf, sshVisible } from "../../lib/ssh.ts";

const confirm = (o: Record<string, unknown>): Promise<boolean> => page.confirmDanger(o);

/** The last call()'s failure (its code and params; "" / null: none). */
export const fail = { code: "", params: null as Record<string, unknown> | null };
/** One request of the tab: POST `body` (GET with opts.get) to `p`; `host`: only that card's buttons are off meanwhile. */
export async function call(p: string, body: unknown, done: ((r: any) => string) | null, opts: { host?: Host; get?: boolean; quiet?: boolean } = {}): Promise<any> {
  const h = opts.host || null;
  if (h) S.hostBusy.add(h.id); else S.busy = true;
  fail.code = ""; fail.params = null;
  bump();
  let r: any;
  try {
    r = await api(p, opts.get ? {} : { method: "POST", body: JSON.stringify(body || {}) });
    const answer = r;
    if (done) setMsg(() => done(answer), "ok");
  } catch (err) {
    r = undefined;
    const e = err as ApiError;
    fail.code = e.code || "";
    fail.params = e.params && typeof e.params === "object" ? e.params : null;
    if (!loggedOut(err) && !opts.quiet) setMsg(failed(e), "error");
  }
  if (h) S.hostBusy.delete(h.id); else S.busy = false;
  bump();
  return r;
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
  const r = sshDraftBody(d);
  if (r.error) { d.err = r; focus(`#st-ssh [data-ui-key="add-${r.field}"]`); return; }
  for (let tries = 0; tries < 3; tries++) {
    const answer = await call("/api/ssh/resolve", r.resolve, null);
    if (!answer) { if (fieldOf(fail.code) && S.add === d) { d.err = { error: fail.code, params: fail.params, field: fieldOf(fail.code) }; bump(); } return; }
    const summary = sshSummaryOf(answer);
    if (!summary) { setMsg(() => t("ssh.failed"), "error"); return; }
    const shownDest = sshDestText({ ...r.body, user: r.body.user || null, port: r.body.port || null });
    const yes = await confirm({
      title: () => t("ssh.cf.titleAdd", { dest: sshVisible(shownDest) }),
      body: () => sshSummaryBody(summary, { auth: S.data ? S.data.auth : "off" }),
      ok: () => t("ssh.cf.add"), cancel: () => t("ssh.cancel"),
    });
    if (!yes || S.add !== d) return;
    const made = await call("/api/ssh/hosts", { ...r.body, expect: summary.hash }, null);
    if (!made && fail.code === "ssh_stale") { setMsg(() => t("ssh.stale"), "warn"); continue; }
    if (!made) { if (fieldOf(fail.code)) { d.err = { error: fail.code, params: fail.params, field: fieldOf(fail.code) }; bump(); } return; }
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
/**
 * Connect / retry (POST .../test); a first-time key opens its check. `noKey` (after Trust, or a scan with nothing to
 * trust): no key check from it, nor from the loads and events meanwhile (Stage 10.5j: out of S.autoKey).
 */
export async function test(h: Host, o: { noKey?: boolean } = {}): Promise<void> {
  if (o.noKey) S.autoKey.delete(h.id);
  else S.autoKey.add(h.id);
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
    const body = sshKeyBody(scan.keys, h.name);
    if (body.blocked) { setMsg(() => t("ssh.key.ownerFix", { name: h.name }), "error"); return; }
    if (body.nothing) { await test(h, { noKey: true }); return; }
    const yes = await confirm({ title: () => t("ssh.key.title", { name: h.name }), body: () => body.rows, ok: () => t(body.replace ? "ssh.key.replace" : "ssh.key.trust"), cancel: () => t("ssh.cancel") });
    if (!yes) return;
    const ok = await call(path(h.id, "trust"), { keys: body.trust, ...(body.replace ? { replace: true } : {}) }, () => t("ssh.key.trusted", { name: h.name }), { host: h });
    if (!ok && fail.code === "ssh_stale") { setMsg(() => t("ssh.stale"), "warn"); continue; }
    if (!ok) return;
    await test(h, { noKey: true });
    return;
  }
}
/** config_changed (§5.3): the new summary with what moved since the approved one, then approve its hash. */
export async function approve(h: Host): Promise<void> {
  for (let tries = 0; tries < 3; tries++) {
    const answer = await call("/api/ssh/resolve", { dest: h.dest, ...(h.user ? { user: h.user } : {}), ...(h.port ? { port: h.port } : {}) }, null, { host: h });
    const summary = sshSummaryOf(answer);
    if (!summary) return;
    const yes = await confirm({ title: () => t("ssh.cf.titleApprove", { name: h.name }), body: () => sshSummaryBody(summary, { auth: S.data ? S.data.auth : "off", before: h.summary }), ok: () => t("ssh.approveOk"), cancel: () => t("ssh.cancel") });
    if (!yes) return;
    const ok = await call(path(h.id, "approve"), { expect: summary.hash }, () => t("ssh.approved", { name: h.name }), { host: h });
    if (!ok && fail.code === "ssh_stale") { setMsg(() => t("ssh.stale"), "warn"); continue; }
    if (ok) await test(h);
    return;
  }
}
/** A host that took a password: the server user's public key into the host's authorized_keys. */
export async function installKey(h: Host): Promise<void> {
  const pub = S.data && S.data.publicKey;
  if (!pub) { setMsg(() => errText("no_public_key"), "error"); return; }
  const yes = await confirm({ title: () => t("ssh.ik.title", { name: h.name }), body: () => sshInstallKeyBody(h, pub), ok: () => t("ssh.installKeyOk"), cancel: () => t("ssh.cancel"), plain: true });
  if (!yes) return;
  await verb(h, "install-key", () => t("ssh.ik.done", { name: h.name }), { expect: pub.sha256 });
}
export function startEdit(h: Host): void {
  S.edit = { ...sshEditDraft(h), err: null, kcAsk: h.keychainAsk !== false, kcTrust: !!h.keychainTrustedAt, acceptOs: false };
  focus(`#st-ssh [data-ui-key=${JSON.stringify(`edit-name:${h.id}`)}]`);
}
export function cancelEdit(): void { S.edit = null; bump(); }
export async function saveEdit(h: Host): Promise<void> {
  const d = S.edit;
  if (!d || d.id !== h.id) return;
  const r = sshEditBody(h, d);
  if (r.error) { d.err = r; bump(); return; }
  // (Stage 10.6s, D527) a macOS host's "ask to unlock the keychain when it connects" (the form shows it for darwin only)
  if (keychainHost(h) && d.kcAsk !== (h.keychainAsk !== false)) r.body.keychainAsk = !!d.kcAsk;
  // (Stage 10.6v, D529) the account's trust turned off (never on: the keychain dialog gives it); the OS change confirmed
  if (keychainHost(h) && h.keychainTrustedAt && d.kcTrust === false) r.body.keychainTrust = false;
  if (osChangedText(h) && d.acceptOs) r.body.acceptOs = true;
  if (!Object.keys(r.body).length) { S.edit = null; bump(); return; }
  const savedText = (a: any) => (Array.isArray(a?.mcpChanged) && a.mcpChanged.length ? t("mcp.rt.hostSaved", { name: r.body.name || h.name, count: a.mcpChanged.length }) : t("ssh.saved", { name: r.body.name || h.name })); // (Stage 10.8f: a runtime that took MCP approvals, D531)
  const refused = () => { if (fieldOf(fail.code) && S.edit === d) { d.err = { error: fail.code, params: fail.params, field: fieldOf(fail.code) }; bump(); } };
  // (Stage 10.8n, SR10 O3) a runtime set, changed or cleared takes the approval of this host's MCP servers (D531): asked
  // first as Settings > MCP's runtime paths are — the same edit with dry: true names them, #confirm before the save
  if ("runtime" in r.body) {
    const dry = await call(path(h.id), { ...r.body, dry: true }, null, { host: h });
    if (!dry) { refused(); return; }
    // (a server that does not know dry saved it: taken as saved)
    if (dry.dry !== true) { setMsg(() => savedText(dry), "ok"); S.edit = null; await fetchList(); return; }
    const names: string[] = Array.isArray(dry.mcpNames) ? dry.mcpNames.filter((x: unknown) => typeof x === "string").map((x: string) => sshVisible(x).slice(0, 60)) : [];
    if (names.length) {
      const rt = r.body.runtime;
      const yes = await confirm({
        title: () => t("mcp.rt.hostTitle", { name: h.name }),
        body: () => [["cf-warn", t("mcp.rt.hostLose", { count: names.length, names: names.join(", ") })], ["cf-note", rt ? sshVisible(rt) : t("mcp.rt.hostProbe")]],
        ok: () => t("ssh.save"), cancel: () => t("ssh.cancel"),
      });
      if (!yes || S.edit !== d) return;
    }
  }
  const ok = await call(path(h.id), r.body, savedText, { host: h });
  if (!ok) { refused(); return; }
  S.edit = null;
  await fetchList();
}
/**
 * (Stage 10.6s, D527) A card's [Unlock keychain]: the host's keychain question put aside opens again; else the server
 * opens one (POST …/keychain: one per host, to every tab as `event: ssh-auth`, the dialog opens from there). Not locked
 * any more: the list again.
 */
export async function unlockKeychain(h: Host): Promise<void> {
  const put = waiting(h.id).filter((q) => q.kind === "keychain").pop();
  if (put) { openAsk(put); return; }
  const r = await call(path(h.id, "keychain"), {}, null, { host: h });
  const id = r && typeof r.id === "string" ? r.id : "";
  let q = id ? S.prompts.get(id) : undefined;
  // a question opened before this page loaded (its event long gone, e.g. by the connect that asked it): GET's questions
  if (id && !q) {
    try {
      const v: any = await api("/api/ssh");
      const p = sshAuthOf(Array.isArray(v?.questions) ? v.questions.find((x: any) => x && x.id === id) : null) as Prompt | null;
      if (p && !p.done) { S.prompts.set(p.id, p); q = p; }
    } catch {}
  }
  if (q && !S.ask) openAsk(q);
  if (r === undefined && fail.code === "keychain_not_locked") await fetchList();
}
/** (Stage 10.6s) A card's [Check again] (the keychain's state not known): the server reads it again (…/keychain-check), then the list. */
export async function checkKeychain(h: Host): Promise<void> {
  const r = await call(path(h.id, "keychain-check"), {}, null, { host: h });
  if (r !== undefined) await fetchList();
}
/** (Stage 10.6v, F2) A card's [Lock again] (unlocked): the connection's login keychain locked (…/keychain-lock), then the list. */
export async function lockKeychain(h: Host): Promise<void> {
  await verb(h, "keychain-lock", () => t("ssh.kc.lockDone", { name: h.name }), {});
}
/**
 * A card's [Remove]. (Stage 13.1f) The MCP servers added to the host go with it, their settings and secret values too
 * (src/mcp/store.ts removeHost): named in the confirmation; not read: said, not asked.
 */
export async function remove(h: Host): Promise<void> {
  const r0 = await call(`/api/mcp?host=${encodeURIComponent(h.id)}`, null, null, { host: h, get: true });
  if (r0 === undefined) return;
  const mcp: string[] = (Array.isArray(r0.servers) ? r0.servers : []).filter((s: any) => s.scope === "host" && s.host?.id === h.id).map((s: any) => String(s.name));
  const yes = await confirm({
    title: () => t("ssh.removeTitle", { name: h.name }),
    body: () => (h.projects ? [["", t("ssh.removeInUse", { count: h.projects })]] : [["", t("ssh.removeBody")], ...(mcp.length ? [["cf-warn", t("ssh.removeMcp", { count: mcp.length, names: mcp.join(", ") })]] : [])]),
    ok: () => t("ssh.remove"), cancel: () => t("ssh.cancel"),
  });
  if (!yes) { focus(`#st-ssh [data-ui-key=${JSON.stringify(`remove:${h.id}`)}]`); return; } // (its button was off during the read)
  const r = await call(path(h.id, "remove"), null, () => t("ssh.removed", { name: h.name }), { host: h });
  if (r !== undefined) { S.autoKey.delete(h.id); await fetchList(); }
  focus("#ssh-add-btn");
}
