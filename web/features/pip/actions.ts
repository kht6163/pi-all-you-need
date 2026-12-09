// The PiP panel's actions (Stage 3.3i, D99; 3.4o–3.4q, 3.5f, 3.6b, 4.9d, 5.0r–5.0u, 5.6n, 7.9a; React since Stage
// 8.3a, D419): a lazy chunk with the panel (store.ts `actions()` loads it on the first open). Opening and closing,
// PiP's auxiliary stream (App.auxStream "pip", opened by the vanilla page's aux registry — its states reach only
// streamState here, never the page's render; the SSE hub comes in 8.5/8.6), the box and its send, the images on their
// way, PiP's model and its menu, PiP's compactions, PiP's quotes. They write the store (store.ts); the panel draws it.
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { CX_MAX } from "../ctx/late.ts"; // (Stage 8.9i: imported, was the page's lent cxMax; 10.9c: from the first-chunk side)
import { qrGet, qrGoing, qrLetGo, qrSet } from "../quote-reply/store.ts";
import * as geo from "./geo.ts";
import { pipGet, pipPut, pipStorage } from "./storage.ts";
import { OPEN, offerable, pipStore, remember, seeNow, setErr, type PipState, type Quote } from "./store.ts";
import { pasteName, requestErrorText } from "../../lib/core-errors.ts";
import { aboutSessions, PIP_MAX_IMAGES, pipCompactCmd, pipCompactNews, pipImageFiles, pipQuoteItem, pipQuoteKey, readPipQuotes, writePipQuotes } from "../../lib/pip.ts";
import { addQuote, cleanQuotes, QUOTES_MAX, quotesAfterSend, withQuotes } from "../../lib/quote-reply.ts";
import { sendFingerprint, sendIdDrop, sendIdFor } from "../../lib/send-id.ts";

/** Waits this long after a `gone` before making a new PiP again (no loop if a new one goes at once). */
const PIP_REMAKE_MS = 5000;
const DRAFT = "piayn.pip.draft";
const get = () => pipStore.getState();
const set = (p: Partial<PipState>) => pipStore.setState(p);
const mobile = () => matchMedia("(max-width: 899px)");
const coarse = () => matchMedia("(pointer: coarse)").matches;
const byId = (id: string) => document.getElementById(id);
const errText = (err: ApiError) => requestErrorText(err.code, err.message, err.params);
const failed = (err: ApiError) => () => t("pip.failed", { error: err.code ? errText(err) : err.message });
export { setErr };

// ---- module state that is not drawn (or is mutated in place by the vanilla upload queue)
let source: { id: string; close(): void } | null = null; // PiP's aux stream while the panel shows
let seq = 0, remadeAt = 0, started = false;
/** The images attached to PiP's next message (this tab's memory only), each app.d/attachments.js upload()'s entry:
 *  { key, sid, file, uploadName, display, size, status: reading | uploading | done | error, progress, name, image, code, detail, xhr, removed, li, meta } */
export let atts: any[] = [];
/** (Stage 5.0r) the chips on their way with the message being sent: their ✕ does nothing until the send ended. */
export let going = new Set<any>();
let attsTimer: ReturnType<typeof setInterval> | 0 = 0;

// ---- the panel
/** Opens the panel (the switch on); already open: the focus goes to its box. `focus: false` for a reload's reopening. */
export async function openPip({ focus = true }: { focus?: boolean } = {}): Promise<void> {
  const s = get();
  if (!s.now.enabled) return;
  if (s.shown) { if (focus) byId("pip-text")?.focus(); return; }
  if (!started) { // (the first open: the geometry drawn and followed, the draft and PiP's quotes read)
    started = true;
    geo.geoStart(() => { const s = get().shown; return !!s && !s.sheet; });
    set({ text: pipGet("local", DRAFT) || "" });
    quotesReread();
  }
  const a = document.activeElement, sheet = mobile().matches;
  page.closeOverlays("open:overlay"); // the session, project and fork menus (Alt+A leaves them open otherwise), as openFiles
  const box = byId("pip");
  set({ shown: { opener: a && a !== document.body && !(box && box.contains(a)) ? a : null, sheet, focus }, err: null });
  document.body.classList.toggle("pip-window", !sheet); // (the main column keeps its composer clear of it: pip.css)
  if (sheet && document.body.classList.contains("drawer-open")) page.setDrawer(false); // (a row's ⋯ in the drawer opened it)
  if (sheet) page.backStack?.open("pip", () => { void closePip(true); });
  geo.riseWatch(!sheet);
  pipPut("session", OPEN, "1");
  seeNow();
  modelFollow();
  await connect();
}
/** Makes sure PiP exists (POST /api/pip/open) and its stream is open, while the panel shows. */
export async function connect(): Promise<void> {
  const my = ++seq;
  let id = get().now.id;
  if (!id) {
    try { id = String(((await api("/api/pip/open", { method: "POST", body: "{}" })) as { id: unknown }).id); }
    catch (e) {
      const err = e as ApiError;
      if (my !== seq || !get().shown) return;
      if (err.code === "pip_off") { set({ now: { ...get().now, enabled: false } }); void closePip(false); return; }
      if (!loggedOut(err)) setErr(() => errText(err));
      return;
    }
    if (my !== seq || !get().shown) return;
    set({ now: { ...get().now, id } });
    remember(id);
    if (atts.some((a) => a.sid !== id)) attsClear(); // (another PiP's)
    page.unknownBusy(id);
  }
  if (source && source.id === id) return;
  if (source) source.close();
  try { source = page.openAux("pip", id); }
  catch (e) { const err = e as ApiError; source = null; setErr(() => t(err.code === "aux_full" ? "pip.full" : "pip.failed", { error: err.message })); }
}
/** Closes the panel; `refocus`: the focus goes back to what opened it. Resolves once the sheet's Back has landed. */
export function closePip(refocus: boolean): Promise<void> {
  const s = get().shown;
  if (!s) return Promise.resolve();
  const box = byId("pip"), had = !!box && box.contains(document.activeElement);
  geo.cancel();
  modelClose(false);
  modelSig = ""; // (opened again: PiP's model is read again)
  seq++; // (an open request in flight opens nothing now)
  if (source) { const h = source; source = null; h.close(); }
  set({ shown: null, conn: "" });
  document.body.classList.remove("pip-window");
  geo.riseWatch(false);
  pipPut("session", OPEN, null);
  const done = page.backStack?.close("pip") ?? Promise.resolve();
  if (refocus === true || had) page.focusBack(s.opener);
  return done;
}

// ---- PiP's stream (App.auxStream "pip")
let modelSig = ""; // the stream's last "model|thinking": a change reads PiP's model again
/** PiP's stream: a full state each time something changed. */
export function streamState(state: any, h: { id: string }): void {
  const s = get();
  if (!s.shown || h.id !== s.now.id) return;
  set({ last: state, now: { ...s.now, busy: !!state.busy } });
  compactWatch(state);
  // PiP's model or level changed (here, in another tab, the first state after an open): GET /model again
  const sig = `${state.model || ""}|${state.thinking || ""}`;
  if (sig !== modelSig) { modelSig = sig; void modelLoad(); }
  seeNow();
  modelFollow();
}
/** The stream ended for good: PiP deleted (`gone`: a new one is made while the panel shows), logged out or closed. */
export function streamClosed(h: { id: string }, why: string): void {
  if (source === h) source = null;
  if (why !== "gone" || h.id !== get().now.id) return;
  set({ now: { ...get().now, id: null, busy: false }, last: null, modelInfo: null });
  remember(null);
  attsClear();
  modelSig = "";
  if (!get().shown) return;
  modelClose(false);
  if (Date.now() - remadeAt < PIP_REMAKE_MS) { setErr(() => t("pip.gone")); return; }
  remadeAt = Date.now();
  void connect();
}
export const streamMark = (conn: string) => set({ conn });

const imagesOnlyText = () => t("pip.imagesOnly");
/** PiP takes images only (it has no folder and nothing to read a file with): the line under its log says so. */
export function imagesOnly(): void {
  if (get().err?.fn !== imagesOnlyText) setErr(imagesOnlyText, "info"); // (once while it shows: a drag enters each child)
}

// ---- the box
/** The box's words (typed): kept as the draft; edited words end a kept request id (Stage 4.9d). */
export function setText(text: string): void {
  set({ text });
  pipPut("local", DRAFT, text || null);
  const id = get().now.id;
  if (id) sendIdDrop(pipStorage("local"), id);
}
/** A suggestion's text in the box (the welcome's buttons), the focus there. */
export function suggest(text: string): void {
  set({ text, focusText: get().focusText + 1 });
  pipPut("local", DRAFT, text);
}
/** Sends the box's text and its uploaded images to PiP (while it works: as the app's busy mode says, steer by default). */
export async function send(textIn?: string): Promise<boolean> {
  const value = (textIn ?? get().text).trim();
  if (get().sending) return false;
  // "/compact [what to keep]" (also "/pip /compact …"): PiP's own context is compacted, nothing is sent to PiP (the chips stay)
  const cmd = value ? pipCompactCmd(value) : null;
  // the images go with the box's own send (Stage 3.5f; not "/pip <text>"), once every one is uploaded
  const mine = textIn === undefined && !cmd ? atts : [];
  if (mine.some((a) => a.status === "reading" || a.status === "uploading")) { setErr(() => t("send.waitUpload"), "info"); return false; }
  if (mine.some((a) => a.status === "error")) { setErr(() => t("send.fixFailed"), "info"); return false; }
  const done = mine.filter((a) => a.status === "done");
  if (!value && !done.length) return false; // (a quote alone is not sent: Stage 5.0u, as the composer's)
  // (Stage 5.0u; 5.6n: all of them, in order) the box's own message takes the quotes waiting over it (not "/pip <text>", not "/compact")
  const qs = textIn === undefined && !cmd ? [...quotes()] : [];
  if (!get().now.id) await connect();
  const sid = get().now.id;
  if (!sid) return false;
  going = new Set(done);
  set({ sending: true, boxGoing: textIn === undefined, err: null, atts: get().atts + 1 });
  try {
    if (cmd) { const err = await compact(cmd.focus); if (err) throw err; }
    else {
      const about = aboutSessions(qs);
      const body: any = { text: qs.length ? withQuotes(qs.map((q) => q.text), value) : value, whenBusy: page.busyMode ?? "steer" };
      if (done.length) body.attachments = done.map((a) => ({ name: a.name, display: a.display }));
      if (qs.length) body.about = { sessions: about }; // (Stage 5.6n: the server tells PiP's model where each comes from)
      // (Stage 4.9d, D248) one request id per message until it is known taken (lib.d/send-id.js), as the composer's
      // (Stage 5.0u: the quotes' sessions too: the same words about another session are another message)
      body.requestId = sendIdFor(pipStorage("local"), sid, sendFingerprint(["pip", body.text, body.attachments || [], body.whenBusy, ...about]), () => page.uuid());
      const res = (await api(`/api/sessions/${sid}/messages`, { method: "POST", body: JSON.stringify(body) })) as any;
      sendIdDrop(pipStorage("local"), sid, body.requestId);
      // (the sent ones leave while they are still the first: one added meanwhile stays, as the composer's)
      if (qs.length) quotesSet(quotesAfterSend(quotes(), qs, pipQuoteKey));
      // exactly the sent ones leave (one added meanwhile stays); PiP's model that sees none: the line says so
      if (done.length) { atts = atts.filter((a) => !done.includes(a)); attsTick(); }
      const info = modelNow();
      if (res && res.images && res.images.skipped > 0 && info && info.vision === false) setErr(() => t("pip.imagesSkipped"), "info");
    }
    // the sent words leave the box (only they: a session's #id that the session menu's "Send to PiP" added meanwhile stays)
    const now = get().text.trim();
    if (now === value) { set({ text: "" }); pipPut("local", DRAFT, null); }
    else if (textIn === undefined && now.startsWith(value)) { const rest = now.slice(value.length).trimStart(); set({ text: rest }); pipPut("local", DRAFT, rest || null); }
    return true;
  } catch (e) {
    const err = e as ApiError;
    // (Stage 5.6n) a quote's session deleted elsewhere meanwhile: which one (its quotes stay, for the person to remove)
    const gone = err.code === "no_such_session" && err.params && /^\d{1,15}$/.test(String(err.params.session)) ? String(err.params.session) : "";
    if (!loggedOut(err)) setErr(() => (gone ? t("pip.quoteGone", { session: gone }) : errText(err)));
    return false;
  } finally {
    going = new Set();
    set({ sending: false, boxGoing: false, atts: get().atts + 1 });
  }
}
/** Stop: PiP's run ends (its queued messages withdrawn, as the main Stop), and a compaction still summarizing with it. */
export async function stop(): Promise<void> {
  const id = get().now.id;
  if (!id) return;
  // pi-durable records no failure for an abort: its end must not read as compacted (cleared before the request: the
  // state that ends it may come before the answer), as app.js stop()
  const waited = typeof compactPending === "number";
  if (waited) compactPending = null;
  try { await api(`/api/sessions/${id}/abort`, { method: "POST" }); }
  catch (e) { if (!loggedOut(e)) setErr(failed(e as ApiError)); return; }
  if (waited && id === get().now.id) compactLine({ key: "ctx.compactAborted", params: {}, kind: "info" });
}
/** Start fresh: PiP's context is cleared (POST /reset) after a confirmation; its transcript stays above the mark. */
export async function fresh(): Promise<void> {
  if (!get().now.id) return;
  const yes = await page.confirmDanger({ title: () => t("pip.freshTitle"), body: () => [["", t("pip.freshBody")]], ok: () => t("pip.fresh"), cancel: () => t("pip.cancel") });
  const id = get().now.id;
  if (!yes || !id) return;
  try { await api(`/api/sessions/${id}/reset`, { method: "POST", body: "{}" }); }
  catch (e) { if (!loggedOut(e)) setErr(failed(e as ApiError)); }
}
/** A session's ⋯ "Send to PiP": the panel opens with the session's #id in its box. */
export async function askAbout(s: { id: string }): Promise<void> {
  await openPip();
  if (!get().shown) return;
  const now = get().text, ref = `#${s.id} `;
  const text = now.includes(ref.trim()) ? now : now.trim() ? `${now.trimEnd()} ${ref}` : ref;
  set({ text, focusText: get().focusText + 1 });
  pipPut("local", DRAFT, text);
}

// ---- images for PiP (Stage 3.5f, D118): uploaded at once through web/core/attachments.ts's enqueue (the
// composer's queue: one at a time per tab) into PiP's folder, at most PIP_MAX_IMAGES; any other file gets the line
/** Files for PiP's next message (the paperclip, a drop, a paste). PiP is made first when it does not exist yet. */
export async function addFiles(files: File[], pasted: boolean): Promise<void> {
  const { images, others } = pipImageFiles(files);
  if (others.length) imagesOnly();
  if (!images.length) return;
  if (!get().now.id) await connect();
  const sid = get().now.id;
  if (!sid) return;
  for (const file of images as File[]) {
    if (atts.length >= PIP_MAX_IMAGES) { setErr(() => t("pip.maxImages", { max: PIP_MAX_IMAGES }), "info"); break; }
    const name = pasted ? pasteName(file.name, file.type, new Date()) : file.name || "image";
    const a: any = { key: page.nextAttKey(), sid, file, uploadName: name, display: name, size: file.size, status: "reading", progress: 0 };
    atts = [...atts, a];
    if (file.size > (page.uploadMax ?? Infinity)) { Object.assign(a, { status: "error", code: "too_large", file: null }); continue; }
    page.enqueueUpload(sid, a, attsTick);
  }
  attsTick();
}
/** The chips follow the uploads: drawn now, then every 250 ms while one reads or uploads (upload() draws only the composer's). */
export function attsTick(): void {
  set({ atts: get().atts + 1 });
  const busy = atts.some((a) => a.status === "reading" || a.status === "uploading");
  if (busy && !attsTimer) attsTimer = setInterval(attsTick, 250);
  else if (!busy && attsTimer) { clearInterval(attsTimer); attsTimer = 0; }
}
/** PiP changed (a new one, deleted): its attachments go (an upload in flight is called off). */
export function attsClear(): void {
  for (const a of atts) { a.removed = true; if (a.xhr) a.xhr.abort(); }
  atts = [];
  attsTick();
}
/** A chip's ✕: off the list (not while it goes with a message, Stage 5.0r), its upload called off. */
export function attRemove(a: any): void {
  if (going.has(a)) return;
  a.removed = true;
  if (a.xhr) a.xhr.abort();
  atts = atts.filter((b) => b !== a);
  attsTick();
}

// ---- PiP's model (Stage 3.4o, D110): the chip and PiP's own model menu (lib.d pipModelLabel / pipModelOptions; the
// models' list and the stars are app.js's loadModels / modelRows / favoritesState, shared with the main menu)
let modelGen = 0; // drops an answer a newer request overtook
let modelMeSeq: number | null = null; // app.js's meSeq when PiP's model was last read (null: not yet)
/** PiP's model as GET /model says it, for PiP as it is now (null: not read yet). */
export function modelNow(s: PipState = get()): any {
  return s.modelInfo && s.modelInfo.id === s.now.id ? s.modelInfo : null;
}
/**
 * The default may have changed (applyMe's meSeq: this tab's /api/me after a save, a sign-in, a focus's catch-up): a
 * PiP that follows the default runs on the new one, though its own stream state stays the same until it runs, so GET
 * /model again. After every answer, not only one whose default changed (Stage 7.9a): a read made for another reason
 * (the stream's state, the menu) may have seen a default newer than the last /api/me, and the default can go back
 * before the next /api/me, which then looks unchanged. Called on each state, on an open, and on each /api/me answer
 * (the `me` store, written by applyMe after its meSeq).
 */
export function modelFollow(): void {
  const s = get(), me = page.meSeq;
  if (s.shown && s.now.id && modelMeSeq !== null && me !== modelMeSeq) void modelLoad();
}
/** Reads PiP's next model (GET /model) and the models' names (the shared 30 s cache); the chip and an open menu follow. */
export async function modelLoad(): Promise<void> {
  const id = get().now.id, gen = ++modelGen;
  if (!id) return;
  modelMeSeq = page.meSeq ?? 0; // (an answer applied while this request runs: read again on the next check)
  page.loadModels().then(() => modelRefill(), () => {}); // (the names only: the chip shows ids without them)
  let r: any;
  try { r = await api(`/api/sessions/${id}/model`); }
  catch (e) {
    const err = e as ApiError;
    if (gen === modelGen && get().modelOpen && !loggedOut(err)) modelSetMsg(() => t("model.load_failed", { error: errText(err) }), "error");
    return;
  }
  if (gen !== modelGen || id !== get().now.id) return;
  set({ modelInfo: { id, ...r } });
}
/** The menu and the chip drawn again (the shared model list changed: e2e's pipModelFill). */
export function modelRefill(): void { set({ modelVer: get().modelVer + 1 }); }
export function modelSetMsg(fn: (() => string) | null, kind?: string): void {
  set({ modelMsg: fn ? { fn, kind: kind || "" } : null });
}
/** Opens PiP's model menu above the chip (open: closes it); the app's other menus close first. */
export function modelMenu(): void {
  const s = get();
  if (s.modelOpen) { modelClose(true); return; }
  if (!s.shown || !s.now.id) return;
  page.closeOverlays("open:menu");
  set({ modelOpen: true, modelMsg: null, modelFocus: get().modelFocus + 1 });
  void modelLoad();
}
/** Closes the menu; `refocus` (or the focus was in it while the panel stays): the focus goes back to the chip. */
export function modelClose(refocus: boolean): void {
  if (!get().modelOpen) return;
  const menu = byId("pip-model-menu"), had = !!menu && menu.contains(document.activeElement);
  set({ modelOpen: false });
  if ((refocus === true || had) && get().shown) byId("pip-model")?.focus();
}
/** POST PiP's model (the server keeps PiP out of code mode); the answer is PiP's model now. `close`: the menu closes. */
export async function modelChoose(body: object, close: boolean): Promise<void> {
  const id = get().now.id, info = modelNow();
  if (!id || (info && info.pinned === true)) return;
  const gen = ++modelGen;
  try {
    const r = await api(`/api/sessions/${id}/model`, { method: "POST", body: JSON.stringify(body) });
    if (id !== get().now.id) return;
    set({ modelInfo: { id, ...(r as object) }, modelMsg: null });
    if (close) modelClose(true);
  } catch (e) {
    const err = e as ApiError;
    if (loggedOut(err)) return;
    modelSetMsg(() => t("model.change_failed", { error: errText(err) }), "error");
    if (gen === modelGen) void modelLoad();
  }
}

// ---- PiP's context (Stage 3.4p, D110): the meter, its compact dialog, "/compact" in PiP's box, the outcome lines
// (lib.d pipCompactCmd / pipCompactNews; the dialog is app.d/ctx-dialog.js openCtxDialog, the request PiP's own POST
// /compact: never the open session's)
let compactFor: string | null = null; // the PiP id the two below belong to (another PiP: they start again)
let compactSeen: number | undefined; // the newest failed compaction task this panel knows (undefined: none learned yet)
let compactPending: any = null; // the panel's manual compaction: null, "post", "told" or a task id still summarizing
function compactTrack(): void {
  const id = get().now.id;
  if (compactFor === id) return;
  compactFor = id;
  compactSeen = undefined;
  compactPending = null;
}
function compactLine(line: { key: string; params: any; kind: string }): void {
  setErr(() => t(line.key, line.params), line.kind);
}
/** A state of PiP's: a manual compaction's end, or a newer failed one (an automatic one: the threshold, an overflow), is told once. */
function compactWatch(state: any): void {
  compactTrack();
  const r = pipCompactNews(state, compactSeen, compactPending);
  compactSeen = r.seen;
  compactPending = r.pending;
  if (r.line) compactLine(r.line);
}
/** The meter pressed: the context dialog for PiP (what the summary should keep, optional); the panel stays under it. */
export function compactDialog(): void {
  if (!get().now.id) return;
  modelClose(false);
  page.openCtxDialog({
    title: () => t("pip.compactTitle"),
    lead: () => [["", t("pip.compactLead")], ["cf-note", t("ctx.compactNote")]],
    label: () => t("ctx.compactLabel"),
    placeholder: () => t("ctx.compactPlaceholder"),
    ok: () => t("ctx.compactOk"),
    max: CX_MAX.compact, text: "",
    submit: async (text: string) => { const err = await compact(text); return err ? () => errText(err) : undefined; },
  });
}
/**
 * POST PiP's /compact (`focus`: what the summary should keep) and tell the outcome in the line under its log: done,
 * nothing to compact, cancelled, failed (PiP's own summary declined: no other summary is made), or still summarizing
 * (then its state tells the end: compactWatch). The request's error is returned (the dialog or the box shows it).
 */
export async function compact(focus: string): Promise<ApiError | null> {
  const id = get().now.id;
  if (!id) return null;
  compactTrack();
  const prior = compactPending; // (a request refused - 409 compacting - changes nothing: prior comes back)
  compactPending = "post"; // (a failure its state shows meanwhile is this answer's to tell)
  setErr(null);
  let r: any;
  try { r = await api(`/api/sessions/${id}/compact`, { method: "POST", body: JSON.stringify(focus.trim() ? { instructions: focus } : {}) }); }
  catch (e) { if (id === get().now.id && compactPending === "post") compactPending = prior; return e as ApiError; }
  if (id !== get().now.id) return null;
  const info = (key: string, params = {}) => compactLine({ key, params, kind: "info" });
  const last = get().last;
  if (r.outcome === "started") {
    compactPending = typeof r.task === "number" ? r.task : null;
    info("ctx.compacting");
    if (last) compactWatch(last); // (its state may have ended it already, in the time this answer took)
    return null;
  }
  if (r.outcome === "done") info("ctx.compacted");
  else if (r.outcome === "nothing") info("ctx.nothing");
  else if (r.outcome === "aborted") info("ctx.compactAborted");
  else {
    compactLine({ key: "ctx.compactFailed", params: { error: String(r.error || "") }, kind: "error" });
    if (typeof r.task === "number") { // (Stage 3.5p: the answer names its task - learned now, so its state's failure is not news)
      if (compactSeen == null || r.task > compactSeen) compactSeen = r.task;
      compactPending = null;
    } else compactPending = "told"; // (an answer without one: the failure it made is learned when its state shows it)
    if (last) compactWatch(last);
    return null;
  }
  compactPending = null;
  return null;
}

// ---- Send to PiP (Stage 5.0u, #17, D271; Stage 5.6n, D296): PiP's quotes are the composer's model (lib.d
// quote-reply with pipQuoteKey): up to QUOTES_MAX, kept in localStorage piayn.pip.quotes (a reload, other tabs)
/** PiP's quotes now (read once; another tab's change reads them again). */
export function quotes(): Quote[] {
  let q = get().quotes;
  if (!q) { q = readPipQuotes(pipStorage("local")) as Quote[]; set({ quotes: q }); }
  return q;
}
/** They are now `list`: kept (this tab, localStorage) and drawn. */
export function quotesSet(list: Quote[]): void {
  writePipQuotes(pipStorage("local"), list);
  set({ quotes: cleanQuotes(list, pipQuoteKey) });
}
/** Another tab changed them (or cleared the storage): read again. */
export const quotesReread = () => set({ quotes: readPipQuotes(pipStorage("local")) as Quote[] });
/** A quote's ✕ and Remove all: not while sending; the focus back in the box (not on a phone: its keyboard). */
export function quoteRemove(q: Quote | null): void {
  if (get().sending) return;
  quotesSet(q ? quotes().filter((p) => pipQuoteKey(p) !== pipQuoteKey(q)) : []);
  if (!mobile().matches) byId("pip-text")?.focus();
}
/** (Stage 5.6n) A deleted session's quotes leave PiP's list. */
export function quotesForget(id: string): void {
  const sid = String(id), list = quotes();
  if (list.some((q) => q.sid === sid)) quotesSet(list.filter((q) => q.sid !== sid));
}
/** Send to PiP beside Reply: the passage after PiP's quotes (the open session's number and title), the selection let go, PiP open. */
export function askQuote(passage: string): void {
  const cur = offerable();
  if (!passage || !cur) return;
  const r = addQuote(quotes(), pipQuoteItem({ sid: cur, title: byId("title")?.textContent || "", text: passage }), pipQuoteKey);
  if (!r.why) quotesSet(r.list);
  qrLetGo();
  void openPip({ focus: !coarse() });
  if (r.why === "full") setErr(() => t("quote.full", { n: QUOTES_MAX }), "info"); // (PiP's own line, its list in view)
}
/** Send to PiP from the composer's strips: the open session's quotes all after PiP's (none when they would pass QUOTES_MAX). */
export function quotesFromComposer(): void {
  const sid = offerable();
  if (!sid || qrGoing()) return;
  const title = byId("title")?.textContent || "";
  const moving = qrGet(sid).map((text) => pipQuoteItem({ sid, title, text })).filter(Boolean) as Quote[];
  if (!moving.length) return;
  const now = quotes(), have = new Set(now.map(pipQuoteKey)), max = QUOTES_MAX;
  const fits = now.length + moving.filter((q: Quote) => !have.has(pipQuoteKey(q))).length <= max;
  if (fits) { quotesSet([...now, ...moving]); qrSet(sid, []); }
  void openPip({ focus: !coarse() });
  if (!fits) setErr(() => t("quote.full", { n: max }), "info"); // (none moved: PiP's line says why, its list in view)
}
/** Test only: this module's state from the start (store.ts resetPip calls it). */
export function resetActions(): void {
  if (source) source = null;
  seq = 0; remadeAt = 0; atts = []; going = new Set();
  if (attsTimer) clearInterval(attsTimer);
  attsTimer = 0; modelSig = ""; modelGen = 0; modelMeSeq = null; compactFor = null; compactSeen = undefined; compactPending = null;
}
