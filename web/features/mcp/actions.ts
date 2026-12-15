// Settings > MCP's changes (Stage 3.7h–3.7u, wave 7.6; React since Stage 8.2c): one request at a time (busy: every
// control disabled), then the list again; the line says what happened (a failure: its code's text). Approve, accept an
// outside change, delete and install ask first in the #confirm dialog (app.js confirmDanger, lent through legacy):
// approve shows the spec the server hashes, field by field (lib mcpApprovalBody), and POSTs the hash that dialog got.
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { bumpSeq, fetchList, get, hostName, isHost, load, projectOf, projects, redraw, scopeNow, set, setMsg, shown } from "./store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { mcpDraftBody, mcpDraftOf, mcpLaunchLine, mcpPastedSecrets, MCP_LIMIT_RANGES, MCP_RUNTIME_PATH_MAX, mcpAckBody, mcpApprovalBody, mcpLimitError, mcpRuntimeLost, mcpRuntimePathError, mcpToolList, mcpToolPlain, mcpView, mcpVisible } from "../../lib/mcp.ts";

const confirm = (o: Record<string, unknown>): Promise<boolean> => page.confirmDanger(o);
const enc = encodeURIComponent;
const q = (key: string) => `#st-mcp [data-ui-key=${JSON.stringify(key)}]`;
const errText = (err: ApiError) => () => (err.code ? requestErrorText(err.code, err.message, err.params) : t("mcp.failed"));

/** Why the last change failed ("" none): its code and params. */
export let failCode = "";
export let failParams: Record<string, any> | null = null;

type ChangeOpts = { keepDraft?: boolean; noReload?: boolean; inline?: boolean };
/**
 * One change, then the list again. `done(answer)`: the line it leaves (null: none). Returns the answer (undefined: it
 * failed; failCode / failParams say why). keepDraft: an open edit's draft stays; noReload: no GET after; inline: a
 * refusal is shown by the caller next to its field (no scroll to the line).
 */
export async function change(path: string, method: string, body: unknown, done: ((r: any) => string) | null, opts: ChangeOpts = {}): Promise<any> {
  // the focused control: a disabled one loses the focus; it gets it back once enabled (keepFocus's wait, app.d/mcp.js)
  const a = typeof document !== "undefined" ? document.activeElement as HTMLElement | null : null;
  const key = a && a.closest?.("#st-mcp") ? a.dataset?.uiKey ?? null : null;
  set({ busy: true, focusWait: key });
  bumpSeq();
  let r: any;
  failCode = "";
  failParams = null;
  let failed = false;
  try {
    r = await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const answer = r;
    if (done) setMsg(() => done(answer), "ok"); // (`done` may read the answer)
  } catch (e) {
    const err = e as ApiError;
    r = undefined;
    failCode = err.code || "";
    failParams = err.params && typeof err.params === "object" ? err.params : null;
    if (!loggedOut(err)) { setMsg(errText(err), "error"); failed = !opts.inline; }
  }
  // a change to the server being edited (from its ⋯ part, another tab's delete) ends that edit; others keep it
  const d = get().draft;
  set({ busy: false, ...(!opts.keepDraft && d && path.includes(`/${enc(d.id)}`) ? { draft: null } : {}) });
  if (r !== undefined && !opts.noReload) await fetchList();
  if (r === undefined && failCode === "no_such_mcp" && !opts.noReload) void fetchList();
  // (Stage 3.7r) the line at the tab's top may be out of view: brought into view
  if (failed) document.getElementById("smc-msg")?.scrollIntoView?.({ block: "nearest" });
  return r;
}
/** Focus after the next draw: the first of `sel` found and enabled. */
const focusNext = (...sel: string[]) => set({ focus: sel });

// ---- the cards
/** Approve (`thenOn`: turned on after): the spec in #confirm, POST the hash it showed; stale: the dialog again on the new spec. */
export async function approve(s: any, thenOn: boolean): Promise<void> {
  if (get().busy) return;
  const id = enc(s.id);
  for (let tries = 0; tries < 3; tries++) {
    let info: any;
    try { info = await api(`/api/mcp/${id}/approve`); } catch (e) { if (!loggedOut(e)) setMsg(errText(e as ApiError), "error"); return; }
    if (!info || typeof info.hash !== "string") return;
    const needed = !(info.notes && info.notes.needed === false);
    if (needed) {
      const yes = await confirm({
        title: () => t(s.transport === "http" ? "mcp.ap.titleRemote" : "mcp.ap.title", { name: s.name }),
        body: () => mcpApprovalBody(info.spec, info.notes, info.hash),
        ok: () => t(thenOn ? "mcp.ap.okOn" : "mcp.ap.ok"),
        cancel: () => t("mcp.cancel"),
      });
      if (!yes) return;
      const r = await change(`/api/mcp/${id}/approve`, "POST", { hash: info.hash }, () => t("mcp.ap.done", { name: s.name }), { noReload: thenOn });
      if (!r && failCode === "mcp_approval_stale") { setMsg(() => t("mcp.ap.stale"), "warn"); continue; }
      if (!r) return;
    }
    if (thenOn) await change(`/api/mcp/${id}/enable`, "POST", { on: true }, () => t("mcp.ap.doneOn", { name: s.name }));
    focusNext(`#smc-list [data-mcp-id=${JSON.stringify(s.id)}] button:not([disabled])`);
    return;
  }
}
/** Accept an outside change to the config files: the dialog lists every server on disk (GET /api/mcp, no view); every approval goes. */
export async function ack(again = false): Promise<void> {
  const s = get();
  if (s.busy || !s.data || !s.data.configChanged) return;
  let all: any;
  try { all = mcpView(await api("/api/mcp")); } catch (e) { if (!loggedOut(e)) setMsg(errText(e as ApiError), "error"); return; }
  if (!all.configChanged) { await fetchList(); return; }
  const at = all.configChanged.at;
  const yes = await confirm({ title: () => t("mcp.ack.title"), body: () => mcpAckBody(all), ok: () => t("mcp.accept"), cancel: () => t("mcp.cancel") });
  if (!yes) return;
  const r = await change("/api/mcp/ack", "POST", { at }, () => t("mcp.ack.done"));
  if (r) return;
  // changed again meanwhile: the list as it is now, and the dialog once more on it
  if (failCode === "mcp_approval_stale") { await fetchList(); setMsg(() => t("mcp.ack.stale"), "warn"); if (!again) await ack(true); }
}
/** Revoke an approval: the card then says "needs approval". */
export async function revoke(s: any): Promise<void> {
  const r = await change(`/api/mcp/${enc(s.id)}/approve`, "POST", { hash: null }, () => t("mcp.revoked", { name: s.name }), { noReload: true });
  if (r) await fetchList();
}
export async function remove(s: any): Promise<void> {
  const yes = await confirm({ title: () => t("mcp.deleteTitle", { name: s.name }), body: () => [["", t(s.launch && s.launch.kind !== "command" ? "mcp.deleteBodyPkg" : "mcp.deleteBody")]], ok: () => t("mcp.delete"), cancel: () => t("mcp.cancel") });
  if (!yes) return;
  get().open.delete(s.id);
  const r = await change(`/api/mcp/${enc(s.id)}`, "DELETE", null, () => t("mcp.deleted", { name: s.name }));
  if (r) get().logs.delete(s.id);
  focusNext("#smc-list .smc-card button:not([disabled])", "#smc-add-btn");
}
export async function install(s: any): Promise<void> {
  const yes = await confirm({
    title: () => t("mcp.installTitle", { name: s.name }),
    // (Stage 7.7e) a docker server of an SSH host: the pull runs there, with that account's rights
    body: () => [["cf-warn", s.host ? t("mcp.installHostRemote", { host: s.host.name || s.host.dest }) : t("mcp.installHost")], ["", s.launch ? s.launch.display : ""], ["cf-note", t("mcp.installNote")]],
    ok: () => t("mcp.install"), cancel: () => t("mcp.cancel"),
  });
  if (!yes) return;
  await change(`/api/mcp/${enc(s.id)}/install`, "POST", null, () => t("mcp.installStarted", { name: s.name }));
}
export async function checkUpdate(s: any): Promise<void> {
  const r = await change(`/api/mcp/${enc(s.id)}/check`, "POST", null, null);
  // (Stage 10.5v, D522) a docker image written with a tag: pulled again (the card shows the install's state)
  if (r && r.pulling) { setMsg(() => t("mcp.inst.pulling"), "ok"); return; }
  if (r) setMsg(() => (r.latest ? (r.latest === (s.launch && s.launch.version) ? t("mcp.inst.upToDate") : t("mcp.inst.latest", { version: String(r.latest) })) : t("mcp.inst.checkFailed")), r.latest ? "ok" : "warn");
}
export async function update(s: any, version: string): Promise<void> {
  await change(`/api/mcp/${enc(s.id)}/update`, "POST", { version }, () => t("mcp.updated", { name: s.name, version }));
}
export async function seqBump(s: any, verb: "reinstall" | "trust"): Promise<void> {
  await change(`/api/mcp/${enc(s.id)}/${verb}`, "POST", null, () => t(verb === "trust" ? "mcp.trusted" : "mcp.reinstalled", { name: s.name }));
}
const projectQuery = () => { const pid = projectOf(scopeNow()) ? scopeNow() : ""; return pid ? `?project=${enc(pid)}` : ""; };
export async function test(s: any): Promise<void> {
  const r = await change(`/api/mcp/${enc(s.id)}/test${projectQuery()}`, "POST", null, null);
  if (r) setMsg(() => t(r.ok ? "mcp.testOk" : "mcp.testFailed", { count: Array.isArray(r.tools) ? r.tools.length : 0, ms: Number(r.ms) || 0 }), r.ok ? "ok" : "error");
}
export async function run(s: any, verb: "start" | "stop" | "restart"): Promise<void> {
  await change(`/api/mcp/${enc(s.id)}/${verb}${projectQuery()}`, "POST", null, () => t(verb === "stop" ? "mcp.stopped" : verb === "restart" ? "mcp.restarted" : "mcp.started", { name: s.name }));
}
export async function rescan(): Promise<void> {
  const r = await change("/api/mcp/runtimes", "POST", { rescan: true }, null);
  if (r) setMsg(() => (Array.isArray(r.changed) && r.changed.length ? t("mcp.rt.changed", { count: r.changed.length }) : t("mcp.rt.same")), r.changed && r.changed.length ? "warn" : "ok");
}
/** (Stage 10.8f) Why a runtime path is refused, under its field. */
const runtimePathText = (e: "absolute" | "long") => () => (e === "long" ? t("mcp.rt.tooLong", { max: MCP_RUNTIME_PATH_MAX }) : t("mcp.rt.notAbsolute"));
/**
 * (Stage 10.8f; D531: a runtime path set in Settings is in the approval of the servers that run it) Set a runtime's path
 * (`value`, trimmed by the caller) or clear it (null: found on the PATH again). The path is checked first as the route
 * checks it (nothing sent when refused); then the route says what the save would do (dry: true) and, when approved
 * servers would need approving again, #confirm names them before the save (cancel: nothing saved); none: no question.
 * The answer's `changed` is the line. Returns {saved}, or {field}: the text for under the field (a refused path).
 * (Stage 10.8n, SR10) The save carries the dry run's rev: 409 mcp_changed (the config changed since) asks again on it (O1);
 * a dry answer without dry: true is a server that saved it — taken as saved, nothing sent again (O2); PIAYN_MCP_<NAME>
 * set (the runtime's source "env"): a clear says that value is used, not the PATH (S2).
 */
export async function setRuntime(name: "node" | "uv" | "docker", value: string | null): Promise<{ saved: boolean; field?: () => string }> {
  if (get().busy) return { saved: false };
  if (value !== null) { const e = mcpRuntimePathError(value); if (e) return { saved: false, field: runtimePathText(e) }; }
  const refused = () => (failCode === "bad_mcp" && failParams && failParams.field === name ? (setMsg(null), { saved: false, field: runtimePathText("absolute") }) : { saved: false });
  const env = runtimeEnv(name);
  const done = (r: any) => {
    const n = Array.isArray(r.changed) ? r.changed.length : 0;
    setMsg(() => (n ? t("mcp.rt.savedLost", { name, count: n }) : value !== null ? t("mcp.rt.saved", { name }) : env ? t("mcp.rt.clearedEnv", { name, env }) : t("mcp.rt.cleared", { name })), n ? "warn" : "ok");
    return { saved: true };
  };
  for (let tries = 0; tries < 3; tries++) {
    const dry = await change("/api/mcp/runtimes", "POST", { [name]: value, dry: true }, null, { noReload: true, inline: true });
    if (!dry) return refused();
    if (dry.dry !== true) { await fetchList(); return done(dry); }
    const lost = mcpRuntimeLost(dry);
    if (lost.length) {
      const yes = await confirm({
        title: () => (value !== null ? t("mcp.rt.setTitle", { name }) : env ? t("mcp.rt.clearTitleEnv", { name, env }) : t("mcp.rt.clearTitle", { name })),
        body: () => [["cf-warn", t("mcp.rt.lose", { count: lost.length, names: lost.join(", ") })], ["cf-note", value !== null ? mcpVisible(value) : env ? t("mcp.rt.toEnv", { name, env }) : t("mcp.rt.toPath", { name })]],
        ok: () => (value !== null ? t("mcp.save") : t(env ? "mcp.rt.clearEnv" : "mcp.rt.clear")), cancel: () => t("mcp.cancel"),
      });
      if (!yes) return { saved: false };
    }
    const r = await change("/api/mcp/runtimes", "POST", { [name]: value, ...(Number.isInteger(dry.rev) ? { rev: dry.rev } : {}) }, null, { inline: true });
    if (!r && failCode === "mcp_changed") { setMsg(() => t("mcp.rt.stale"), "warn"); continue; }
    if (!r) return refused();
    return done(r);
  }
  return { saved: false };
}
/** (Stage 10.8n, SR10 S2) PIAYN_MCP_<NAME> when it is what the server runs for `name` (the runtime's source "env"), else "". */
export function runtimeEnv(name: string): string {
  const r = get().data?.runtimes?.[name];
  return r && r.source === "env" ? `PIAYN_MCP_${name.toUpperCase()}` : "";
}
/**
 * A tool's "use" switch (`off`: turned off): only tools.disabled goes, the stored list with the tool's original name
 * added or removed (its prefix patterns and the names of tools not listed now stay). (Stage 12.1r, D618: the "allowed
 * in plan" switch and its tools.readOnly list are gone; plan mode and read-only sessions do not block MCP tools.)
 */
export function toolFilter(s: any, x: any, off: boolean): Promise<unknown> {
  if (!mcpToolPlain(x.original)) return Promise.resolve(); // (its box is off-limits: nothing to store)
  const now = mcpToolList(s.tools.disabled, x.original, off);
  return change(`/api/mcp/${enc(s.id)}`, "POST", { rev: s.rev, tools: { disabled: now } }, () => t("mcp.saved", { name: s.name }));
}

// ---- the edit form
/** (Stage 10.4n) An npm / PyPI server's package: its version is the edit form's field ("" = the newest at every start). */
export const versioned = (s: any): boolean => !!(s.launch && (s.launch.kind === "npm" || s.launch.kind === "pypi") && s.launch.package);
/** (Stage 10.4n) The version typed when it differs from the saved one (trimmed; null: no change, or no field). */
export function versionChange(s: any, d: any): string | null {
  if (!versioned(s) || typeof d.version !== "string") return null;
  const v = d.version.trim();
  return v === (s.launch.version || "") ? null : v;
}
/**
 * (Stage 10.4u, SR4 O1) The edit form's line: while it is the saved one and the version field differs, the line that
 * version makes (mcpLaunchLine) — what runs after the save (the version is sent after the other fields, so it wins).
 * Typing in it makes it the person's line (sent as the line; the version still goes after).
 */
export function shownLine(s: any, d: any): string {
  return s.launch && d.line === s.launch.display && versionChange(s, d) !== null ? mcpLaunchLine(s.launch, d.version) : d.line;
}
export function startEdit(s: any): void {
  get().open.delete(s.id);
  set({ draft: { ...mcpDraftOf(s), version: versioned(s) ? s.launch.version || "" : null } });
  focusNext(q("e:name"));
}
export function cancelEdit(): void {
  const id = get().draft?.id;
  set({ draft: null });
  if (id) focusNext(q(`edit:${id}`));
  void load();
}
/** err.mcp_bad_limits with the field's own label. */
export const limitText = (e: { field: string; min: number; max: number }) => t("err.mcp_bad_limits", { field: t(`mcp.lim.${e.field}`), min: e.min, max: e.max });
/** A refused limit: the limits box open, the field marked and focused, the tab's line in the field's words. */
function limitShow(s: any, d: any): void {
  const e = d.limitErr;
  get().details.add(`${s.id}:limits`);
  setMsg(() => limitText(e), "error");
  focusNext(q(`e:lim:${e.field}`));
  redraw();
}
/** Save: only what changed (nothing: the form closes); the secrets typed leave the draft with it. */
export async function saveEdit(s: any): Promise<void> {
  const d = get().draft;
  if (!d || d.id !== s.id) return;
  // (Stage 3.7r) a limit out of its range: said under that field, nothing sent
  d.limitErr = null;
  for (const k of Object.keys(MCP_LIMIT_RANGES)) { const e = mcpLimitError(k, d.limits[k]); if (e) { d.limitErr = e; break; } }
  if (d.limitErr) { limitShow(s, d); return; }
  const body = mcpDraftBody(d, s);
  // (Stage 10.4n) a new version goes by POST /update {version} after the other fields (the server bumps the install's
  // seq: approval again, as for an add; "" runs the newest at every start, an exact one is pinned by an install)
  const version = versionChange(s, d);
  if (Object.keys(body).length === 1 && version === null) { cancelEdit(); return; }
  if (body.name !== undefined && !body.name) { setMsg(() => t("err.mcp_bad_name", { max: 20 }), "error"); return; }
  const saved = () => t("mcp.saved", { name: body.name || s.name });
  let r: any = Object.keys(body).length === 1 ? {} : await change(`/api/mcp/${enc(s.id)}`, "POST", body, version === null ? saved : null, { keepDraft: true, noReload: version !== null });
  if (r && version !== null) {
    r = await change(`/api/mcp/${enc(s.id)}/update`, "POST", { version }, saved, { keepDraft: true, noReload: true });
    if (!r && get().draft === d && Object.keys(body).length > 1) { set({ draft: null }); await fetchList(); return; } // (the rest was saved: the card as it is now)
  }
  if (!r) {
    if (failCode === "no_such_mcp") { set({ draft: null }); void fetchList(); }
    // (the server refused a limit: under its field too)
    else if (failCode === "mcp_bad_limits" && get().draft === d && failParams && MCP_LIMIT_RANGES[failParams.field]) { d.limitErr = { field: failParams.field, min: failParams.min, max: failParams.max }; limitShow(s, d); }
    return;
  }
  set({ draft: null });
  await fetchList();
  focusNext(q(`edit:${s.id}`));
}

// ---- the add card (#smc-add): paste and parse, or one line / URL
export function addOpen(): void {
  if (get().add) { addClose(); return; }
  set({ add: { mode: "paste", text: "", parsed: null, scope: scopeNow(), dirty: false,
    direct: { transport: "stdio", name: "", line: "", url: "", bearer: "", env: [], headers: [] }, exposure: "auto" } });
  focusNext(q("a:text"));
}
export function addClose(): void {
  set({ add: null, msg: null }); // (Stage 3.7r) the parse's "found N servers" goes with the card it was about
  focusNext("#smc-add-btn");
}
/**
 * (wave 7.6) Where the add card's servers go: {value (the picker's), body (the create's scope fields), host (the SSH
 * host's name when they run there)} — a host of the list, a known project (a remote one runs on its host), or global.
 */
export function addWhere(a: { scope?: string } | null): { value: string; body: Record<string, string>; host: string } {
  const v = a && a.scope;
  const d = get().data;
  if (isHost(v) && d && d.hosts.some((h: any) => h.id === v)) return { value: v, body: { scope: "host", hostId: v }, host: hostName(v) };
  const p = v && !isHost(v) ? projects().find((x) => x.id === v) : null;
  if (p) return { value: p.id, body: { scope: "project", projectId: p.id }, host: p.host ? p.host.name : "" };
  return { value: "", body: { scope: "global" }, host: "" };
}
/** Whether a server in `scope`'s scope has `name` (the list this tab holds; unknown: no). */
export function nameTaken(name: string, scope: string): boolean {
  const w = addWhere({ scope }).body, d = get().data;
  return !!(d && d.servers.some((s: any) => s.name === name && s.scope === w.scope && (w.scope === "host" ? s.host && s.host.id === w.hostId : w.scope === "project" ? s.projectId === w.projectId : true)));
}
/** Parse: the secret values move into the form's fields (and out of the box); the server reads the rest. */
export async function addParse(): Promise<void> {
  const a = get().add;
  if (!a || get().busy || !a.text.trim()) return;
  const ps = mcpPastedSecrets(a.text);
  a.dirty = true;
  // (the box keeps what was pasted until the server answers: a refusal or a dropped connection loses no secret)
  const r = await change("/api/mcp/import", "POST", { text: ps.text, ...addWhere(a).body, apply: false }, null, { noReload: true, keepDraft: true });
  if (!r || get().add !== a) return;
  a.text = ps.text;
  const cands = Array.isArray(r.candidates) ? r.candidates : [];
  a.parsed = {
    text: ps.text, cands,
    picks: cands.map((c: any, i: number) => {
      const m = ps.moved[i] || { env: {}, headers: {} };
      return { pick: !(c.issues || []).length, name: String(c.name || ""), version: c.launch && c.launch.version ? c.launch.version : "", env: { ...m.env }, headers: { ...m.headers }, bearer: m.bearer || "", allowInstallScripts: false, allowBuild: false };
    }),
  };
  // (Stage 3.7r) nothing that can be added: a warning, not a green "found"
  const blocked = cands.length && cands.every((c: any) => (c.issues || []).length);
  setMsg(() => t(blocked ? "mcp.parsedBlocked" : "mcp.parsedN", { count: cands.length }), blocked ? "warn" : "ok");
  focusNext(q("a:0:name"));
  redraw();
}
/** [Find latest version] (Stage 3.7r): POST /api/mcp/latest {kind, package}, the exact version into the field. */
export async function findLatest(a: any, c: any, i: number): Promise<void> {
  const p = a.parsed && a.parsed.picks[i];
  if (!p || !c.launch || !c.launch.package) return;
  const r = await change("/api/mcp/latest", "POST", { kind: c.launch.kind, package: c.launch.package }, null, { noReload: true, keepDraft: true });
  if (!r || get().add !== a || typeof r.latest !== "string") return;
  p.version = r.latest;
  a.dirty = true;
  setMsg(() => t("mcp.latestFilled", { version: r.latest }), "ok");
  redraw();
}
/** (Stage 10.4n) The edit form's [Find latest version]: the saved package's newest exact version into the field. */
export async function findLatestEdit(s: any): Promise<void> {
  const d = get().draft;
  if (!d || d.id !== s.id || !versioned(s)) return;
  const r = await change("/api/mcp/latest", "POST", { kind: s.launch.kind, package: s.launch.package }, null, { noReload: true, keepDraft: true });
  if (!r || get().draft !== d || typeof r.latest !== "string") return;
  d.version = r.latest;
  setMsg(() => t("mcp.latestFilled", { version: r.latest }), "ok");
  redraw();
}
const LINE_CODES = ["mcp_version_needed", "mcp_unpinnable", "mcp_shell_syntax", "mcp_bad_command", "mcp_bad_args", "mcp_secret_in_args"];
export async function addSubmit(): Promise<void> {
  const a = get().add;
  if (!a || get().busy) return;
  const where = addWhere(a).body;
  if (a.mode === "direct") {
    const x = a.direct;
    const body: any = { name: x.name.trim(), ...where, transport: x.transport };
    if (x.transport === "stdio") {
      body.stdio = { line: x.line.trim() };
      const env = x.env.filter((e: any) => e.name.trim()).map((e: any) => (e.secret === false ? { name: e.name.trim(), secret: false, value: e.value } : e.value ? { name: e.name.trim(), secret: true, value: e.value } : { name: e.name.trim(), secret: true }));
      if (env.length) body.stdio.env = env;
    } else {
      body.http = { url: x.url.trim(), auth: x.bearer ? "bearer" : "none", ...(x.bearer ? { bearer: x.bearer } : {}), headers: x.headers.filter((h: any) => h.name.trim()).map((h: any) => (h.value ? { name: h.name.trim(), value: h.value } : { name: h.name.trim() })) };
    }
    // (Stage 12.5b, D644) the tools' exposure picked in the form (auto: the server's default, not sent)
    if (a.exposure && a.exposure !== "auto") body.tools = { exposure: a.exposure };
    // (Stage 3.7r) "needs approval" only when the server says so (a public https server needs none)
    const r = await change("/api/mcp", "POST", body, (res) => t(res && res.server && res.server.approval && res.server.approval.state === "not_needed" ? "mcp.addedOff" : "mcp.added", { name: body.name }),
      { keepDraft: true, noReload: true, inline: x.transport === "stdio" });
    if (!r) {
      // (Stage 3.7r) a refused line is said under it (and the field marked), where the person looks; typing clears it
      if (x.transport === "stdio" && LINE_CODES.includes(failCode)) { x.err = { code: failCode, params: failParams || {} }; focusNext(q("a:d:line")); redraw(); }
      else document.getElementById("smc-msg")?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    set({ add: null });
    await reloadFocus(r.server && r.server.id);
    return;
  }
  const parsed = a.parsed;
  if (!parsed) return;
  const pick: string[] = [], values: Record<string, any> = {}, after: [string, any][] = [];
  parsed.cands.forEach((c: any, i: number) => {
    const p = parsed.picks[i];
    if (!p.pick || (c.issues && c.issues.length)) return;
    pick.push(c.name);
    const v: any = {};
    // (Stage 3.7r) the name typed goes with the create (values[<text's name>].name)
    const name = p.name.trim() || c.name;
    if (name !== c.name) v.name = name;
    const env = Object.fromEntries(Object.entries(p.env).filter(([, x]) => x));
    if (Object.keys(env).length) v.env = env;
    const headers = Object.fromEntries(Object.entries(p.headers).filter(([, x]) => x));
    if (Object.keys(headers).length) v.headers = headers;
    if (p.bearer) v.bearer = p.bearer;
    if (p.version && c.launch && (c.launch.kind === "npm" || c.launch.kind === "pypi")) v.version = p.version.trim();
    values[c.name] = v;
    const fix: any = {};
    if (p.allowInstallScripts || p.allowBuild) fix.stdio = { ...(p.allowInstallScripts ? { allowInstallScripts: true } : {}), ...(p.allowBuild ? { allowBuild: true } : {}) };
    if (a.exposure && a.exposure !== "auto") fix.tools = { exposure: a.exposure }; // (Stage 12.5b, D644: import takes no tools)
    after.push([name, fix]);
  });
  const r = await change("/api/mcp/import", "POST", { text: parsed.text, ...where, apply: true, pick, values }, null, { keepDraft: true, noReload: true });
  if (!r) return;
  const created = Array.isArray(r.created) ? r.created : [];
  const skipped = Array.isArray(r.skipped) ? r.skipped : [];
  // the opt-ins the form changed: an edit of each created server (by the name typed)
  const firstId = created[0] && created[0].id;
  let editFailed = false;
  for (const [name, fix] of after) {
    const s = created.find((x: any) => x && x.name === name);
    if (!s || !Object.keys(fix).length) continue;
    const e = await change(`/api/mcp/${enc(s.id)}`, "POST", { rev: s.rev, ...fix }, null, { keepDraft: true, noReload: true });
    if (!e) editFailed = true;
  }
  set({ add: skipped.length && !created.length ? a : null });
  // (Stage 3.7r) "needs approval" only when one of them does
  const needAp = created.filter((x: any) => x && x.approval && x.approval.state !== "not_needed").length;
  if (!editFailed) setMsg(skipped.length ? () => t("mcp.addedSkipped", { count: created.length, skipped: skipped.map((x: any) => `${x.name}: ${requestErrorText(x.code, x.code, x.params)}`).join("; ") }) : () => t(needAp || !created.length ? "mcp.addedN" : "mcp.addedNOff", { count: created.length }), skipped.length ? "warn" : "ok");
  await reloadFocus(firstId);
}
/** After an add: the list again, the new server's first button focused. */
async function reloadFocus(id: string | undefined): Promise<void> {
  await fetchList();
  focusNext(...(id ? [`#smc-list [data-mcp-id=${JSON.stringify(id)}] button:not([disabled])`] : []), "#smc-add-btn");
}
export { shown };
