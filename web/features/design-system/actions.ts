// The System view's actions (Stage 4.5d, D211; 4.6c, D214; 4.6d, D215; 4.7t, D232; React since Stage 8.3k — part of
// its lazy chunk): the edit's changes (lib designEdit*: the edit's state mutated in place, then bump), Save (PUT
// …/design/system {base, edits, ops}: the files' sha256 as read; 409 system_changed rebases, 422 system_invalid the
// problems, 422 system_token_in_use which tokens refer to a removed one), Resync (POST …/design/system/resync: a plan,
// Add saves its batch through the edit route then resyncs again), Ask Pi to scan (a ready request in the composer, not
// sent). Where the focus goes after the next draw: `focus.next` (a selector in the view; `select` selects its text).
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { bump, canvas, dss, dssReset, memOf, newEdit, setSysState, stateOf, type Edit, type Plan, type Resync } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { designEditAdd, designEditCount, designEditList, designEditName, designEditNameTaken, designEditOp, designEditOps, designEditPlan, designEditPreview, designEditPut, designEditRebase, designEditRevert, designEditUndo, designEditUsers, designEditValueOf, designEditCss, designEditJoin, designEditKey, designEditParts, designEditValue, designSystemModes } from "../../lib/design-system.ts";
import { designListUrl } from "../../lib/design.ts";

/**
 * Reads session `sid`'s design system (with its design list; the newest read wins). A failed read keeps what was shown.
 * A folder without one: the view (when chosen) shows the way to one, an edit there goes. Then the canvas draws again.
 * (Stage 9.1g, D442: out of ./store.ts — the canvas's actions read it with the list.)
 */
export async function dssLoad(sid: string): Promise<void> {
  sid = String(sid);
  if (dss.getState().sid !== sid) dssReset(sid);
  const seq = dss.getState().seq + 1;
  dss.setState({ seq });
  let r: unknown;
  try { r = await api(`${designListUrl(sid)}/system`); } catch (err) { if (loggedOut(err)) return; r = null; }
  const now = dss.getState();
  if (now.sid !== sid || now.seq !== seq) return;
  if (r === null && now.state !== undefined) return; // (a failed read keeps what was shown)
  const state = stateOf(r);
  const m = memOf(sid);
  if (!state) m.edit = null;
  // (an edit with no change yet follows the files; one with changes keeps what it started from: Save checks it)
  if (m.edit && !m.edit.changes.length && !m.edit.saving && state && state.base) m.edit.state = state;
  dss.setState((s) => ({ state, tick: s.tick + 1 }));
  canvas.render();
}

/** A failed request's words (the design area's: too large has its own). */
export function errText(err: unknown): string {
  const e = err as ApiError;
  if (e && e.code === "too_large") return t("design.err.tooLarge");
  return requestErrorText(e && e.code, e && e.message, e && e.params);
}
const url = (sid: string) => `${designListUrl(sid)}/system`;
export const modeName = (mode: string): string => (mode === "default" ? t("design.sys.modeDefault") : mode);
const phone = () => typeof matchMedia === "function" && matchMedia("(max-width: 899px)").matches;

export const focus = { next: null as string | null, select: false };
export function focusSoon(sel: string, select = false): void { focus.next = sel; focus.select = select; }

/** The view's changed marks: "<mode>|<id>" of each value a save would send, "op:<id>" of each token added, removed or renamed. */
export function dirtyOf(ed: Edit): Set<string> {
  const p = designEditPlan(ed), ids = new Map<string, string>(), out = new Set<string>();
  for (const x of p.toks.values()) {
    if (!x.removed) ids.set(x.name, x.id);
    if (x.added || x.removed || x.name !== x.orig) out.add(`op:${x.id}`);
  }
  for (const e of designEditList(ed)) out.add(designEditKey(e.mode, ids.get(e.path)));
  return out;
}

/** Ask Pi to scan: the request into the open session's composer (the person sends it); a phone shows the chat. */
export function scan(sid: string): void {
  if (page.currentSession() !== sid) return;
  page.putInComposer(sid, { text: t("design.sys.scan.prompt") });
  if (phone()) canvas.close(false);
}

// ---- the fields
/** A field's text: kept, parsed as the token's type (its file's form), a change when it is one; the view follows. */
export function input(ed: Edit, key: string, type: string, s: string): void {
  if (ed.saving) return;
  ed.text.set(key, s);
  ed.note = "";
  const v = designEditValue(type, s, designEditValueOf({ state: ed.state, changes: [] }, key).value);
  if (v) { ed.bad.delete(key); designEditPut(ed, key, type, v.value); } else ed.bad.add(key);
  bump();
}
/** The member fields of a composite's value now (the texts typed so far over it; a gradient: as many stops as typed). */
export function partsNow(ed: Edit, key: string, type: string, value: unknown): { part: string; text: string; type?: string; optional?: boolean }[] | null {
  const pre = `${key}#`, typed = [...ed.text.keys()].filter((k) => k.startsWith(pre));
  const stops = type === "gradient" && typed.some((k) => k.startsWith(`${pre}stops.`)) ? 1 + Math.max(...typed.map((k) => Number((/#stops\.(\d{1,2})\./.exec(k) || [0, -1])[1]))) : undefined;
  const parts = designEditParts(type, value, stops) as { part: string; text: string }[] | null;
  return parts && parts.map((p) => (ed.text.has(pre + p.part) ? { ...p, text: ed.text.get(pre + p.part)! } : p));
}
/** The composite made again from its member fields: a change when every member is one, else the members marked. */
function partsApply(ed: Edit, key: string, type: string): void {
  const parts = partsNow(ed, key, type, designEditValueOf(ed, key).value) || [];
  const r = designEditJoin(type, Object.fromEntries(parts.map((p) => [p.part, p.text])), designEditValueOf({ state: ed.state, changes: [] }, key).value);
  for (const k of [...ed.bad]) if (k === key || k.startsWith(`${key}#`)) ed.bad.delete(k);
  if (r.value !== undefined) designEditPut(ed, key, type, r.value);
  else { ed.bad.add(key); for (const b of r.bad) ed.bad.add(`${key}#${b}`); }
}
/** A member field's text: kept, the composite made again; the view follows. */
export function partInput(ed: Edit, key: string, type: string, part: string, s: string): void {
  if (ed.saving) return;
  ed.text.set(`${key}#${part}`, s);
  ed.note = "";
  partsApply(ed, key, type);
  bump();
}
/** A gradient's stop added (a copy of the last, at 1) or the last one removed: every stop's text kept as typed. */
function stops(ed: Edit, key: string, add: boolean): void {
  const parts = partsNow(ed, key, "gradient", designEditValueOf(ed, key).value) || [];
  const n = parts.length / 2;
  if (add ? n >= 12 : n <= 2) return;
  for (const p of parts) ed.text.set(`${key}#${p.part}`, p.text);
  if (add) { ed.text.set(`${key}#stops.${n}.color`, parts[parts.length - 2]!.text); ed.text.set(`${key}#stops.${n}.position`, "1"); }
  else for (const x of ["color", "position"]) { ed.text.delete(`${key}#stops.${n - 1}.${x}`); ed.bad.delete(`${key}#stops.${n - 1}.${x}`); }
  partsApply(ed, key, "gradient");
  ed.open = null;
  bump();
}

// ---- tokens added, removed, renamed (Stage 4.6c, D214)
/** Adds the token the form describes (checked here as the server will: a free name, a value of the type per mode). */
export function addApply(sid: string): void {
  const m = memOf(sid), ed = m.edit, a = ed && ed.adding;
  if (!ed || !a || ed.saving) return;
  const sys = designEditPreview(ed.state.system, ed);
  const group = String(a.group || "").trim().replace(/^\.+|\.+$/g, ""), leaf = String(a.name || "").trim();
  const path = leaf ? designEditName(group ? `${group}.${leaf}` : leaf) : null;
  const fail = (text: string, focusKey: string) => { a.error = text; focusSoon(`#dse-add [data-ui-key="${focusKey}"]`); bump(); };
  if (!path) return fail(t("design.sys.edit.badName"), leaf ? "dse:add:group" : "dse:add:name");
  const taken = designEditNameTaken(sys, path);
  if (taken) return fail(t(`design.sys.edit.why.${taken.why}`, { name: path, token: taken.token || "" }), "dse:add:name");
  const values: Record<string, unknown> = {};
  for (const mode of ["default", ...(designSystemModes(ed.state.system) as string[]).filter((x) => x !== "default" && a.also[x])]) {
    const v = designEditValue(a.type, a.text[mode] || "", undefined);
    if (!v || !designEditCss(sys, a.type, v.value).css) return fail(t("design.sys.edit.badValue", { type: a.type, mode: modeName(mode) }), `dse:add:v:${mode}`);
    values[mode] = v.value;
  }
  const id = designEditAdd(ed, path, a.type, values);
  ed.adding = null;
  ed.note = "";
  focusSoon(`#dss [data-ui-key="dse:${designEditKey(m.mode, id)}"]`);
  bump();
}
/** Renames the token the box is open on (a free name; the same name: nothing). */
export function renameApply(sid: string): void {
  const ed = memOf(sid).edit, r = ed && ed.renaming;
  if (!ed || !r || ed.saving) return;
  const sys = designEditPreview(ed.state.system, ed);
  const tok = sys.tokens.find((x: any) => (x.id || x.name) === r.id);
  const name = designEditName(r.text);
  const again = () => { focusSoon(`#dss [data-ui-key="dse:ren:${CSS.escape(r.id)}"]`); bump(); };
  if (!tok) { ed.renaming = null; bump(); return; }
  if (!name) { r.error = t("design.sys.edit.badName"); again(); return; }
  if (name !== tok.name) {
    const taken = designEditNameTaken(sys, name, r.id);
    if (taken) { r.error = t(`design.sys.edit.why.${taken.why}`, { name, token: taken.token || "" }); again(); return; }
    designEditOp(ed, "rename", r.id, name);
  }
  ed.renaming = null;
  focusTool("dse-rename", r.id);
  bump();
}
/** The focus on a row's tool button after the next draw. */
function focusTool(act: string, id: string | null | undefined): void {
  if (id != null) focusSoon(`#dss [data-act="${act}"][data-id="${CSS.escape(id)}"]`);
}
/** Removes a token unless another refers to it (then the bar says which). */
function remove(sid: string, ed: Edit, id: string): void {
  const sys = designEditPreview(ed.state.system, ed);
  const tok = sys.tokens.find((x: any) => (x.id || x.name) === id);
  if (!tok || tok.removed) return;
  const users: string[] = designEditUsers(sys, tok.name);
  if (users.length) { ed.note = t("design.sys.edit.usedBy", { name: tok.name, list: users.slice(0, 8).join(", ") + (users.length > 8 ? " …" : "") }); focusTool("dse-remove", id); bump(); return; }
  if (ed.renaming && ed.renaming.id === id) ed.renaming = null;
  ed.note = "";
  designEditOp(ed, "remove", id);
  focusSoon(`#dss [data-act="dse-revert"][data-key="${CSS.escape(designEditKey(memOf(sid).mode, id))}"]`);
  bump();
}

/** Enter in the Add form or a rename box applies it, Escape cancels it (not the canvas). */
export function onKey(sid: string, e: KeyboardEvent | React.KeyboardEvent): void {
  const ed = memOf(sid).edit;
  const target = e.target as HTMLInputElement;
  if (!ed || !target || target.tagName !== "INPUT" || target.type === "checkbox" || target.type === "color") return;
  const inAdd = !!target.closest("#dse-add"), inRen = !!target.closest(".dse-renaming");
  if (!inAdd && !inRen) return;
  if (e.key === "Enter") { e.preventDefault(); if (inAdd) addApply(sid); else renameApply(sid); }
  else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    if (inAdd) { ed.adding = null; focusSoon('#dse-bar [data-act="dse-add"]'); bump(); }
    else { const id = ed.renaming && ed.renaming.id; ed.renaming = null; focusTool("dse-rename", id); bump(); }
  }
}

/** The view's buttons (Edit, Add token, Undo, Discard all, Save, Done, a row's revert, rename and remove; Resync; Ask Pi to scan). */
export function onClick(sid: string, canEdit: boolean, e: React.MouseEvent): void {
  const b = (e.target as Element).closest?.<HTMLButtonElement>("button[data-act^='dse-'], button[data-act^='dss-']");
  if (!b || b.disabled) return;
  const m = memOf(sid), ed = m.edit, act = b.dataset.act!;
  if (act === "dss-scan") { scan(sid); return; }
  if (act === "dss-resync") { if (canEdit && !ed) void resyncRun(sid); return; }
  if (act === "dss-resync-add") { void resyncAdd(sid); return; }
  if (act === "dss-resync-close") { m.resync = null; focusSoon('#dss [data-act="dss-resync"]'); bump(); return; }
  if (act === "dse-edit") {
    const st = dss.getState().state;
    if (!canEdit || !st) return;
    m.edit = newEdit(st);
    m.resync = null;
    focusSoon("#dss .dse-field input, #dss .dse-field .smc-select");
    bump();
    return;
  }
  if (!ed || ed.saving) return;
  if (act !== "dse-remove") ed.note = "";
  if (act === "dse-undo") { const k = designEditUndo(ed); if (k) ed.bad.delete(k); }
  else if (act === "dse-discard") { ed.changes = []; ed.text.clear(); ed.bad.clear(); ed.open = null; ed.problems = []; ed.adding = null; ed.renaming = null; }
  else if (act === "dse-revert") { const k = b.dataset.key!; designEditRevert(ed, k); ed.bad.delete(k); if (ed.renaming && ed.renaming.id === k.slice(k.indexOf("|") + 1)) ed.renaming = null; }
  else if (act === "dse-done") { if (!designEditCount(ed)) { m.edit = null; focusSoon('#dss [data-act="dse-edit"]'); } }
  else if (act === "dse-save") { void save(sid); return; }
  else if (act === "dse-add") { ed.adding = { group: "", name: "", type: "color", text: {}, also: {}, error: "" }; focusSoon('#dse-add [data-ui-key="dse:add:group"]'); }
  else if (act === "dse-add-ok") { addApply(sid); return; }
  else if (act === "dse-add-cancel") { ed.adding = null; focusSoon('#dse-bar [data-act="dse-add"]'); }
  else if (act === "dse-rename") {
    const sys = designEditPreview(ed.state.system, ed), tok = sys.tokens.find((x: any) => (x.id || x.name) === b.dataset.id);
    if (!tok) return;
    ed.renaming = { id: b.dataset.id!, text: tok.name, error: "" };
    focusSoon(`#dss [data-ui-key="dse:ren:${CSS.escape(b.dataset.id!)}"]`, true);
  } else if (act === "dse-rename-ok") { renameApply(sid); return; }
  else if (act === "dse-rename-cancel") { const id = ed.renaming && ed.renaming.id; ed.renaming = null; focusTool("dse-rename", id); }
  else if (act === "dse-remove") { remove(sid, ed, b.dataset.id!); return; }
  else if (act === "dse-stop-add" || act === "dse-stop-remove") { stops(ed, b.dataset.key!, act === "dse-stop-add"); return; }
  bump();
}

/**
 * Saves the edit (PUT …/design/system {base, edits, ops}). Saved: the view shows the new state (the edit goes on from
 * it); 409 system_changed: the edit moves onto the files as they are now (its changes that still fit) and says so; 422
 * system_invalid: the problems in the bar; 422 system_token_in_use: which tokens still refer to a removed one;
 * anything else under the composer.
 */
export async function save(sid: string): Promise<void> {
  const m = memOf(sid), ed = m.edit;
  if (!ed || ed.saving || ed.bad.size) return;
  const edits = designEditList(ed), ops = designEditOps(ed);
  if (!edits.length && !ops.length) return;
  ed.saving = true;
  ed.problems = [];
  ed.note = "";
  ed.open = null;
  bump();
  let r: unknown = null;
  try { r = await api(url(sid), { method: "PUT", body: JSON.stringify({ base: ed.state.base, edits, ops }) }); }
  catch (err) {
    const e = err as ApiError;
    ed.saving = false;
    if (loggedOut(err)) { bump(); return; }
    const now = e.code === "system_changed" && e.params ? stateOf(e.params) : undefined;
    if (e.code === "system_changed" && e.params && !now) {
      // (the system is gone from the folder: the view shows the way to one)
      m.edit = null;
      setSysState(sid, null);
      page.notice(() => t("design.sys.none"), "info");
      canvas.render();
    } else if (now) {
      const dropped = designEditRebase(ed, now);
      ed.bad.clear();
      setSysState(sid, now);
      page.notice(() => t("design.sys.edit.rebased") + (dropped ? ` ${t("design.sys.edit.dropped", { count: dropped })}` : ""), "info");
    } else if (e.code === "system_invalid" && e.params && Array.isArray(e.params.problems)) ed.problems = (e.params.problems as unknown[]).filter((x) => x && typeof x === "object");
    else if (e.code === "system_token_in_use" && e.params && typeof e.params.token === "string" && Array.isArray(e.params.by)) ed.note = t("design.sys.edit.usedBy", { name: e.params.token, list: (e.params.by as unknown[]).filter((x) => typeof x === "string").slice(0, 8).join(", ") });
    else page.notice(() => t("design.sys.edit.saveFailed", { error: errText(err) }));
    bump();
    return;
  }
  const now = stateOf(r);
  ed.saving = false;
  if (now) {
    m.edit = newEdit(now);
    setSysState(sid, now);
  }
  page.notice(() => t("design.sys.edit.saved", { count: edits.length + ops.length }) + (ops.some((o: { op: string }) => o.op !== "add") ? ` ${t("design.sys.edit.savedNames")}` : ""), "info");
  bump();
  canvas.render();
}

// ---- Resync (Stage 4.7t, D232)
/** A plan as the panel keeps it (shapes checked: lists of strings and objects), or null. */
export function planOf(j: any): Plan | null {
  const p = j && j.plan;
  if (!p || typeof p !== "object") return null;
  const arr = (x: unknown): any[] => (Array.isArray(x) ? x : []);
  const str = (x: unknown) => (typeof x === "string" ? x : String(x == null ? "" : x));
  return {
    added: arr(p.added).filter((a) => a && typeof a.name === "string").map((a) => ({ name: a.name, type: str(a.type), css: str(a.css) })),
    differ: arr(p.differ).filter((d) => d && typeof d.name === "string").map((d) => ({ name: d.name, mode: str(d.mode), system: str(d.system), code: str(d.code) })),
    missing: arr(p.missing).filter((x) => typeof x === "string"),
    notAdded: arr(p.notAdded).filter((x) => x && typeof x.name === "string").map((x) => ({ name: x.name, why: str(x.why) })),
    modes: arr(p.modes).filter((x) => typeof x === "string"),
    ops: arr(p.ops).filter((o) => o && typeof o === "object"), edits: arr(p.edits).filter((e) => e && typeof e === "object"),
    more: Number.isSafeInteger(p.more) && p.more > 0 ? p.more : 0,
    // (Stage 5.0o) the tokens the scan found (0: nothing to compare with)
    ...(Number.isSafeInteger(p.scanned) && p.scanned >= 0 ? { scanned: p.scanned } : {}),
  };
}
/** Resync: the plan from the server (the panel says it is reading meanwhile); a folder without a system shows the way to one. */
export async function resyncRun(sid: string, note?: string): Promise<void> {
  const m = memOf(sid);
  const r: Resync = m.resync = { busy: true, saving: false, error: note || "", plan: null, read: null, base: null };
  bump();
  let j: any = null;
  try { j = await api(`${url(sid)}/resync`, { method: "POST", body: "{}" }); }
  catch (err) {
    if (m.resync !== r) return;
    r.busy = false;
    if (loggedOut(err)) m.resync = null; else r.error = t("design.sys.resync.failed", { error: errText(err) });
    bump();
    return;
  }
  if (m.resync !== r) return;
  r.busy = false;
  if (j && j.system === null) { m.resync = null; bump(); void dssLoad(sid); return; }
  r.plan = planOf(j);
  r.read = j && j.read && typeof j.read === "object" ? j.read : null;
  r.base = j && j.base && typeof j.base === "object" ? j.base : null;
  if (!r.plan) r.error = t("design.sys.resync.failed", { error: "?" });
  bump();
}
/** Add: the plan's batch saved through the edit route; then the view shows the new state and resyncs again. */
export async function resyncAdd(sid: string): Promise<void> {
  const m = memOf(sid), r = m.resync;
  if (!r || !r.plan || !r.plan.ops.length || r.saving || !r.base) return;
  r.saving = true;
  r.error = "";
  bump();
  let j: unknown = null;
  try { j = await api(url(sid), { method: "PUT", body: JSON.stringify({ base: r.base, ops: r.plan.ops, edits: r.plan.edits }) }); }
  catch (err) {
    const e = err as ApiError;
    r.saving = false;
    if (loggedOut(err)) { bump(); return; }
    // (the files changed since the plan was read: a new plan from them)
    if (e.code === "system_changed") { void resyncRun(sid, t("design.sys.err.changed")); return; }
    r.error = t("design.sys.edit.saveFailed", { error: errText(err) });
    bump();
    return;
  }
  const now = stateOf(j);
  if (now) setSysState(sid, now);
  const n = r.plan.ops.length;
  page.notice(() => t("design.sys.resync.saved", { count: n }), "info");
  void resyncRun(sid);
}
