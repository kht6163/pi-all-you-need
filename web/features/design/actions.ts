// What design mode's canvas does (Stage 4.0b–4.0f, D189; React since Stage 8.3l — a lazy chunk with Canvas.tsx; was
// app.d/design.js): reading the session's designs and the shown design's comments (the newest read wins; one for a
// closed or another session is dropped), the page's bridge, text edits, comments, Send to Pi, versions, compare and
// restore, the canvas's buttons (one click handler on #design by data-act, as the vanilla page had it) and the grip.
//
// The page's bridge (Stage 4.0c; spec §8): on the frame's first load the app makes a MessageChannel and gives the
// page's inspector (src/design/inspector.ts) its port with a hello; it listens to that port only (never to window
// messages), checks every message (lib checkDesignMessage) and takes a pick only in comment mode. A second load (the
// page went elsewhere by itself) gets no port: "the page moved — reload". No ready within 1.5 s: the page's own CSP
// kept the inspector from running (picking does not work there).
// Text edits (Stage 4.0f; spec §3 F7, §10): each change comes back as an edited message and waits in the bar over the
// page; Apply: POST …/edit {version, edits} — a new version; Discard: the page loaded again as it is. The edits stay on
// their version and go with another design or version.
// Versions (Stage 4.0d; spec §3 F8, §10.3): an older one offers Restore (POST …/restore, a new version); Compare shows
// two side by side and the Changes tab lists what changed: an HTML design's data-pid texts (the pages' sources parsed
// with DOMParser: nothing runs), an Archify diagram's candidate labels (lib designLabelDiff).
import { api } from "../../core/api.ts";
import { chunk } from "../../core/chunk.ts";
import { loggedOut } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { close, compareOff, cv, errorText, isMobile, look, memOf, portClose, render, sending, setSplit, takeSwitch, write } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { openExtension } from "../extensions/shared.ts";
import { checkDesignMessage, DESIGN_SPLIT, designFind, designLabelDiff, designListUrl, designNewest, designPinMsg, designPins, designSendText, designSplitAt, designSplitKey, designTextDiff } from "../../lib/design.ts";
import { DESIGN_SYSTEM_ROW } from "../../lib/design-system.ts";

export const DESIGN_MODES = ["view", "comment", "edit"];
/** The modes a design offers: an Archify explainer has no Text mode in phase 1 (Q9: comments only; its Details say so). */
export const modesOf = (d: any): string[] => (d && d.source === "archify" && d.type === "explainer" ? DESIGN_MODES.filter((k) => k !== "edit") : DESIGN_MODES);
/** The frame's sandbox tokens (src/design/inspector.ts designSandbox: the page's CSP has the same). Never allow-same-origin. */
export const sandboxOf = (d: any): string => (d && d.source === "archify" ? "allow-scripts allow-downloads" : "allow-scripts");
/** A field the next draw focuses (a selector; `scroll`: false keeps the page where it is). */
export const focusNext: { sel: string | null } = { sel: null };
const listUrl = (sid: string): string => designListUrl(sid);
const commentUrl = (sid: string, did: string, cid?: string) => `${listUrl(sid)}/${encodeURIComponent(did)}/comments${cid ? `/${encodeURIComponent(cid)}` : ""}`;

/** A list answer of the right shape (Stage 8.6c: a reply cut while the page reloads came back from api() as {}; since 8.8s it throws code "bad_json", read the same way below). */
const isList = (r: any): boolean => !!r && typeof r === "object" && Array.isArray(r.designs);
/** A canvas's answers that were not a list, one after another (read again a few times, then said). */
const BAD_TRIES = 3;
const bad = new WeakMap<object, number>();

/** Reads the session's designs (and the folder's design system with them: design-system's dssLoad). An answer that is
 *  not a list keeps the list before it, or (none yet) is read again a little later. */
export function load(): Promise<void> { return (loading = read()); }
/** (Stage 9.4c) The last load()'s end, its reads again included (a test waits for it, not for their timers). */
export let loading: Promise<void> = Promise.resolve();
async function read(): Promise<void> {
  const c = cv;
  if (!c) return;
  const sid = c.sid, seq = ++c.seq;
  const { dssLoad } = await chunk(import("../design-system/actions.ts"));
  void dssLoad(sid);
  let r: any, error = "";
  try { r = await api(listUrl(sid)); } catch (err) { if (loggedOut(err)) return; if ((err as { code?: unknown }).code !== "bad_json") error = errorText(err); }
  if (!cv || cv !== c || c.seq !== seq) return;
  if (!error && !isList(r)) {
    if (c.list) return; // (the list before it stays)
    const n = (bad.get(c) ?? 0) + 1;
    bad.set(c, n);
    if (n < BAD_TRIES) return new Promise((r) => setTimeout(r, 200 * n)).then(() => { if (cv === c && c.seq === seq) return read(); });
    error = errorText(Object.assign(new Error("bad answer"), { code: "bad_json" }));
  }
  bad.delete(c);
  c.loading = false;
  if (error) c.error = error;
  else {
    c.list = r;
    c.error = "";
    if (typeof r.on === "boolean") takeSwitch(r.on);
    const m = memOf(sid);
    if (m.want) { const d = designFind(r.designs, m.want); if (d) { m.did = d.id; m.want = null; } }
  }
  render();
  if (!error) void loadComments();
}

/**
 * (Stage 9.1g, D442: out of ./store.ts openDesign) POST …/design/open `body` for session `id`: its answer; null when the
 * opening stops (logged out, or a failure said under the composer). Only marking while the switch is off goes on with {}:
 * the canvas still shows what was made before, and says the switch is off.
 */
export async function openAsk(id: string, body: Record<string, unknown>): Promise<any | null> {
  try { return await api(`${listUrl(id)}/open`, { method: "POST", body: JSON.stringify(body) }); }
  catch (err) {
    if (loggedOut(err)) return null;
    if (!((err as { code?: unknown }).code === "design_off" && !("archify" in body) && !("path" in body) && !("design" in body))) { page.notice(() => t("design.openFailed", { error: errorText(err) })); return null; }
    return {};
  }
}

/** The design shown and its version ({} while the list has none). */
export function current(): { d?: any; v?: any } {
  if (!cv || !cv.list) return {};
  const m = memOf(cv.sid);
  const d = (m.did && cv.list.designs.find((x: any) => x.id === m.did)) || designFind(cv.list.designs, m.want || {});
  if (!d) return {};
  const v = d.versions.find((x: any) => x.n === m.n) || d.versions[d.versions.length - 1];
  return { d, v };
}

// ---- the page's bridge
export function portSend(msg: unknown): void { if (cv && cv.port) { try { cv.port.postMessage(msg); } catch {} } }
/** The frame `frame` (keyed `key`) loaded: the first time it gets a port; again, the page moved by itself. */
export function frameLoad(frame: HTMLIFrameElement & { __loaded?: boolean }, key: string): void {
  const c = cv;
  if (!c || c.frameKey !== key) return;
  if (frame.__loaded) { c.navigated = true; portClose(); render(); return; }
  frame.__loaded = true;
  portClose();
  const ch = new MessageChannel();
  c.port = ch.port1;
  ch.port1.onmessage = (e) => fromPage(ch.port1, e.data);
  frame.contentWindow?.postMessage({ type: "piayn-design-hello", v: 1 }, "*", [ch.port2]);
  c.quietTimer = setTimeout(() => { if (cv === c && c.port === ch.port1 && !c.ready) { c.quiet = true; render(); } }, 1500);
}
export function fromPage(port: MessagePort, data: unknown): void {
  const c = cv;
  if (!c || c.port !== port) return;
  const msg = checkDesignMessage(data);
  if (!msg) return;
  const m = memOf(c.sid);
  if (msg.type === "piayn-design-ready") {
    c.ready = msg.ids;
    c.quiet = false;
    portSend({ type: "piayn-design-mode", mode: m.mode });
    render();
  } else if (msg.type === "piayn-design-picked") {
    if (m.mode !== "comment") return;
    const { d, v } = current();
    if (!d || !v) return;
    c.draft = { design: d.id, version: v.n, target: msg.target };
    m.tab = "comments";
    m.sheet = true;
    focusNext.sel = "#dsn-new-text";
    render();
  } else if (msg.type === "piayn-design-edited") {
    if (m.mode !== "edit" || c.applying) return;
    const { d, v } = current();
    if (!d || !v || !modesOf(d).includes("edit")) return;
    const kind = msg.target.kind;
    if (d.source === "archify" ? kind !== "node" && kind !== "edge" : kind !== "pid") return;
    const key = `${kind}:${msg.target.id}`;
    if (msg.after === msg.before) c.edits.delete(key);
    else if (c.edits.has(key) || c.edits.size < 50) c.edits.set(key, { kind, id: msg.target.id, before: msg.before, after: msg.after });
    // (the edits belong to the version they were made on: a newer version from Pi does not swap the page under them)
    if (c.edits.size && m.n === null) m.n = v.n;
    render();
  }
}
export function setMode(k: string, quiet?: boolean): void {
  if (!cv || !DESIGN_MODES.includes(k)) return;
  const m = memOf(cv.sid);
  m.mode = k;
  if (k !== "comment") cv.draft = null;
  portSend({ type: "piayn-design-mode", mode: k });
  if (!quiet) render();
}
/** The comments of the design shown, as rows (designPins: numbered, `here` on this version). */
export function rowsOf(d: any, v: any): any[] {
  const list = cv && cv.comments && cv.comments.did === d.id ? cv.comments.list : [];
  return designPins(list, d.id, v.n, cv ? cv.ready : null);
}
export function syncPins(): void {
  if (!cv || !cv.port || !cv.ready) return;
  const { d, v } = current();
  portSend(designPinMsg(d && v ? rowsOf(d, v) : []));
}

// ---- text edits
async function applyEdits(): Promise<void> {
  const c = cv;
  const { d, v } = current();
  if (!c || !d || !v || !c.edits.size || c.applying) return;
  const sid = c.sid, key = c.frameKey;
  c.applying = true;
  render();
  let r: any;
  try { r = await api(`${listUrl(sid)}/${encodeURIComponent(d.id)}/edit`, { method: "POST", body: JSON.stringify({ version: v.n, edits: [...c.edits.values()] }) }); }
  catch (err) {
    if (cv === c && c.frameKey === key) { c.applying = false; render(); }
    if (!loggedOut(err)) page.notice(() => t("design.editFailed", { error: errorText(err) }));
    return;
  }
  if (cv !== c) return;
  c.applying = false;
  c.edits.clear();
  const m = memOf(sid);
  m.n = null;
  m.did = d.id;
  page.notice(() => t(r.added === false ? "design.editSame" : "design.editApplied", { v: r.version }), "info");
  await load();
}
function discardEdits(): void {
  if (!cv || cv.applying) return;
  cv.edits.clear();
  const { d } = current(), m = memOf(cv.sid);
  if (d && m.n === designNewest(d)) m.n = null;
  reload(); // (the page as it is: loaded again)
}
/** The page loaded again (a new frame). */
function reload(): void {
  if (!cv) return;
  cv.frameKey = "";
  cv.gen++;
  render();
}

// ---- comments
/** Reads the shown design's comments (the newest read wins). */
export async function loadComments(): Promise<void> {
  const c = cv;
  if (!c) return;
  const { d } = current();
  if (!d) return;
  const sid = c.sid, seq = ++c.cseq;
  let r: any;
  try { r = await api(commentUrl(sid, d.id)); } catch { return; }
  if (cv !== c || c.cseq !== seq) return;
  c.comments = { did: d.id, list: Array.isArray(r.comments) ? r.comments : [] };
  render();
}
function fail(err: unknown): void {
  if (err && loggedOut(err)) return;
  page.notice(() => t("design.commentFailed", { error: errorText(err) }));
}
async function pin(): Promise<void> {
  const x = document.getElementById("dsn-new-text") as HTMLTextAreaElement | null;
  const c = cv;
  if (!c || !c.draft || !x) return;
  const text = x.value.trim();
  if (!text) { x.focus(); return; }
  const sid = c.sid, dr = c.draft;
  try { await api(commentUrl(sid, dr.design), { method: "POST", body: JSON.stringify({ version: dr.version, target: dr.target, text }) }); }
  catch (err) { fail(err); return; }
  if (cv !== c) return;
  c.draft = null;
  await loadComments();
}
async function patch(cid: string | undefined, body: unknown): Promise<boolean> {
  const { d } = current();
  if (!cv || !d || !cid) return false;
  try { await api(commentUrl(cv.sid, d.id, cid), { method: "PATCH", body: JSON.stringify(body) }); }
  catch (err) { fail(err); return false; }
  await loadComments();
  return true;
}
async function del(cid: string | undefined): Promise<void> {
  const { d } = current();
  const c = cv;
  if (!c || !d || !cid) return;
  const yes = await page.confirmDanger({ title: () => t("design.deleteTitle"), body: () => [["", t("design.deleteBody")]], ok: () => t("design.delete"), cancel: () => t("design.cancel") });
  if (!yes || cv !== c) return;
  try { await api(commentUrl(c.sid, d.id, cid), { method: "DELETE" }); } catch (err) { fail(err); return; }
  await loadComments();
}
/** The comments sent to Pi and not resolved, after which Pi made a newer version (the panel asks to resolve them). */
export function sentBefore(d: any, rows: any[]): any[] {
  const newest = d.versions[d.versions.length - 1];
  return newest ? rows.filter((r) => r.c.sentAt && !r.c.resolved && Number(newest.at) > Number(r.c.sentAt) && newest.origin === "pi") : [];
}
async function resolveSent(): Promise<void> {
  const { d, v } = current();
  if (!cv || !d || !v) return;
  for (const r of sentBefore(d, rowsOf(d, v))) {
    try { await api(commentUrl(cv.sid, d.id, r.c.id), { method: "PATCH", body: JSON.stringify({ resolved: true }) }); } catch (err) { fail(err); break; }
  }
  await loadComments();
}
/**
 * Send to Pi: the open comments on this version as one text (designSendText) put into the composer after what it holds;
 * the person sends it (index.ts's submit hook marks them sent). On a phone the chat comes back.
 */
function send(): void {
  const { d, v } = current();
  const text = document.getElementById("text") as HTMLTextAreaElement | null;
  if (!cv || !d || !v || !text || page.currentSession() !== cv.sid) return;
  const rows = rowsOf(d, v).filter((r) => r.here && !r.c.resolved);
  if (!rows.length) return;
  const body: string = designSendText(d, v.n, rows);
  const before = text.value;
  text.value = before ? `${before.replace(/\s+$/, "")}\n\n${body}` : body;
  text.dispatchEvent(new Event("input"));
  sending.now = { sid: cv.sid, did: d.id, ids: rows.map((r) => r.c.id), body };
  if (isMobile()) close(false);
  text.focus({ preventScroll: true });
  text.setSelectionRange(text.value.length, text.value.length);
}
/**
 * The marks of a sent Send to Pi (index.ts's submit hook). (Stage 11.6g, RV4 #4) A mark that did not land says so once:
 * that comment stays open and the next Send to Pi has it again.
 */
export function markSent(p: { sid: string; did: string; ids: string[] }): void {
  void Promise.allSettled(p.ids.map((id) => api(commentUrl(p.sid, p.did, id), { method: "PATCH", body: JSON.stringify({ sent: true }) }))).then((rs) => {
    const bad = rs.find((r) => r.status === "rejected");
    if (bad) fail(bad.reason);
    if (cv && cv.sid === p.sid) void loadComments();
  });
}

// ---- versions, compare, restore
function compareOn(): void {
  const { d, v } = current();
  if (!cv || !d || d.versions.length < 2) return;
  const i = d.versions.findIndex((x: any) => x.n === v.n);
  const b = v.n, a = i > 0 ? d.versions[i - 1].n : d.versions[1].n;
  cv.compare = a < b ? { a, b } : { a: b, b: a };
  cv.diff = null;
  memOf(cv.sid).tab = "changes";
  page.backStack?.open("design-compare", () => compareOff(true));
  render();
  void loadDiff();
}
/** The pages' sources of the compared versions and what changed between them. */
async function loadDiff(): Promise<void> {
  const c = cv;
  if (!c || !c.compare) return;
  const { d } = current();
  if (!d) return;
  const { a, b } = c.compare, sid = c.sid, key = `${d.id}/${a}/${b}`;
  c.diff = { key, rows: null, error: "" };
  let sa: any, sb: any;
  try { [sa, sb] = await Promise.all([a, b].map((n) => api(`${listUrl(sid)}/${encodeURIComponent(d.id)}/v/${n}/source`))); }
  catch (err) { if (cv === c && c.diff && c.diff.key === key) { c.diff.error = errorText(err); render(); } return; }
  if (cv !== c || !c.diff || c.diff.key !== key) return;
  let rows;
  if (d.source === "archify") {
    const j = (x: any) => { try { return x && x.candidate && x.candidate.lang === "json" ? JSON.parse(x.candidate.text) : null; } catch { return null; } };
    rows = designLabelDiff(j(sa), j(sb));
  } else rows = designTextDiff(pidTexts(sa.text), pidTexts(sb.text));
  c.diff.rows = rows;
  render();
}
/** An HTML page's data-pid texts ({id: text}), parsed inertly (DOMParser: no script runs, nothing loads). */
export function pidTexts(html: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  let doc: Document;
  try { doc = new DOMParser().parseFromString(String(html || ""), "text/html"); } catch { return out; }
  for (const n of doc.querySelectorAll("[data-pid]")) {
    const id = n.getAttribute("data-pid")!;
    if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(id) || Object.prototype.hasOwnProperty.call(out, id)) continue;
    out[id] = (n.textContent || "").replace(/\s+/g, " ").trim().slice(0, 500);
  }
  return out;
}
async function restore(n: number): Promise<void> {
  const { d } = current();
  const c = cv;
  if (!c || !d || !n) return;
  const sid = c.sid;
  c.restoring = true;
  let r: any;
  try { r = await api(`${listUrl(sid)}/${encodeURIComponent(d.id)}/restore`, { method: "POST", body: JSON.stringify({ version: n }) }); }
  catch (err) { c.restoring = false; if (!loggedOut(err)) page.notice(() => t("design.restoreFailed", { error: errorText(err) })); return; }
  if (cv !== c) return;
  c.restoring = false;
  compareOff(false);
  const m = memOf(sid);
  m.n = null;
  m.did = d.id;
  page.notice(() => t("design.restored", { n, v: r.version }), "info");
  await load();
}

/** A picked row of the picker (a design, or the System view). */
export function pick(id: string): void {
  if (!cv) return;
  const m = memOf(cv.sid);
  if (id === DESIGN_SYSTEM_ROW) m.sys = true;
  else { m.sys = false; m.did = id; m.n = null; m.want = null; }
  cv.draft = null;
  render();
  if (!m.sys) void loadComments();
}
/** The size picked (kept in this browser, one for under 900 px and one above). */
export const sizeKey = (): string => `piayn.design.size.${isMobile() ? "narrow" : "wide"}`;

/** The canvas's buttons (one handler on #design, by data-act). */
export function click(e: Event): void {
  const b = (e.target as Element).closest?.("button[data-act]") as HTMLButtonElement | null;
  if (!b || !cv) return;
  const m = memOf(cv.sid);
  const act = b.dataset.act!, cid = b.dataset.cid;
  if (act === "close") close(true);
  else if (act === "bg") { look.light = !look.light; write("piayn.design.bg", look.light ? "light" : "dark"); render(); }
  else if (act === "panel") { look.panelOff = !look.panelOff; write("piayn.design.panel", look.panelOff ? "off" : "on"); render(); }
  else if (act === "sheet") { m.sheet = !m.sheet; render(); }
  else if (act.startsWith("tab-")) { m.tab = act.slice(4); m.sheet = true; render(); }
  else if (act === "switch") { close(false); openExtension("design"); }
  else if (act === "reload") reload();
  else if (act === "pin") void pin();
  else if (act === "draft-cancel") { cv.draft = null; render(); }
  else if (act === "focus") portSend({ type: "piayn-design-focus", n: Number(b.dataset.n) });
  else if (act === "resolve" || act === "reopen") void patch(cid, { resolved: act === "resolve" });
  else if (act === "edit") { cv.editing = cid ?? null; focusNext.sel = "#dsn-edit-text"; render(); }
  else if (act === "edit-save") { const x = document.getElementById("dsn-edit-text") as HTMLTextAreaElement | null; const c = cv; if (x) void patch(cid, { text: x.value }).then((ok) => { if (ok && cv === c) { c.editing = null; render(); } }); }
  else if (act === "edit-cancel") { cv.editing = null; render(); }
  else if (act === "delete") void del(cid);
  else if (act === "send") send();
  else if (act === "ver") {
    const n = Number(b.dataset.n);
    if (cv.compare) { if (n !== cv.compare.b) cv.compare = { a: n, b: cv.compare.b }; }
    else { const { d } = current(); m.n = d && n === designNewest(d) ? null : n; cv.draft = null; }
    render();
  }
  else if (act === "compare") { if (cv.compare) compareOff(true); else compareOn(); }
  else if (act === "restore") void restore(Number(b.dataset.n));
  else if (act === "resolve-sent") void resolveSent();
  else if (act === "ask-later") { const { d } = current(); m.asked = d ? designNewest(d) : 0; render(); }
  else if (act === "txt-apply") void applyEdits();
  else if (act === "txt-discard") discardEdits();
}

/** The grip's keys: arrows move the split, Home puts it back. */
export function gripKey(e: KeyboardEvent): void {
  const v = designSplitKey(e, look.split);
  if (v === null) return;
  e.preventDefault();
  setSplit(v === "reset" ? DESIGN_SPLIT.def : v, true);
}
/**
 * The grip's drag. (Stage 4.9g; after pi-pocket (MIT) 71f52db6, as PiP's drags) the drag also ends when the grip loses
 * the capture, a move comes with no button held, or the window loses the focus. Another pointer is not this drag.
 */
export function gripDown(e: PointerEvent): void {
  if (e.button !== 0 || isMobile()) return;
  e.preventDefault();
  const grip = e.currentTarget as HTMLElement, main = document.querySelector<HTMLElement>(".main")!;
  const id = e.pointerId;
  grip.setPointerCapture(id);
  main.classList.add("dsn-dragging");
  let done = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    if (ev.buttons === 0) { up(); return; }
    const r = main.getBoundingClientRect();
    setSplit(designSplitAt(ev.clientX, r.left, r.width), false);
  };
  const end = (ev: PointerEvent) => { if (ev.pointerId === id) up(); };
  const up = () => {
    if (done) return;
    done = true;
    grip.removeEventListener("pointermove", move);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) grip.removeEventListener(type, end);
    removeEventListener("blur", up);
    if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
    main.classList.remove("dsn-dragging");
    setSplit(look.split, true);
  };
  grip.addEventListener("pointermove", move);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) grip.addEventListener(type, end);
  addEventListener("blur", up);
}
