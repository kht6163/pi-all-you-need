/**
 * Design mode's switch, state and routes (Stage 4.0a, D189; the spec: the Notion design doc of D189 §5–§7, §9).
 * The store is src/design/store.ts ($PIAYN_HOME/data/design/<session>/); registered by registerDesignRoutes with
 * src/server.ts sessionRoute.
 *
 * Switch "design" (Settings > Extensions "Design"), order 51, off by default. Off: every write is 409 design_off; reads
 * still show what was made before.
 * State "design" (order 61, hub): {design: {count, rev}} once the session has (had) a design — `rev` grows with every
 * change of its designs or comments, so an open tab knows to read the list again; nothing while it has none.
 * A deleted session's folder goes with it (onSessionDeleted; archiving keeps it). A fork or a resend gets a new empty
 * folder (its own session id; Q2). The server empties every session's work/ at start.
 *
 * Routes (/api/sessions/<id>/design…; the server's Host / auth / Origin checks apply as to every session route: a
 * POST without our Origin is 403, without application/json 415):
 * - GET  /design -> {designs: [{id, source, name, title?, type?, createdAt, pruned?, versions: [{n, at, origin, from?,
 *   sha256, size, check?}]}], comments: {<design>: {open, total}}, on}: newest change first.
 * - POST /design/open {archify: name} | {path} | {} (4 KB) -> {design?, version?, added?}: marks the session's
 *   meta.design (agent.ts markDesignOpened; not PiP's) and
 *   · archify: the session's Archify artifact <name> (src/features/archify.ts folder, read on the host: store.ts
 *     readInside — not through a link, the opened file inside <folder>/<name>/) as a version (origin import) unless a version already has that page (sha256; spec §10.3
 *     keeps every finalize's artifact as a version from Stage 4.0d on, onDelivered); 404 no_such_design when it has no
 *     artifact;
 *   · path: a project's .html / .htm file read through the session's env like the viewer (src/view.ts htmlFileText:
 *     confined to the project by realpath, the project's helper or its SSH host) copied as a version of the HTML design
 *     named after the file (origin import; the project file is not changed); 403 outside_project, 404 no_such_file;
 *   · {}: the newest design (none: {}).
 *   A known secret in the page: 422 secret_in_file. Too big: 413 too_large; past the limits: 413 design_full.
 * - GET  /design/<did>/v/<n>/page -> the version's page with the inspector first (src/design/inspector.ts), served with
 *   DESIGN_PAGE_HEADERS: an opaque origin (CSP sandbox, never allow-same-origin), no network, framed only by the app.
 *   Only as a frame (Sec-Fetch-Dest: iframe, else 400 not_a_frame: not opened from the address bar) of this site
 *   (Sec-Fetch-Site, when sent, same-origin, else 403). A page holding a secret registered after it was saved: 422.
 * - GET  /design/<did>/v/<n>/source -> {text, lang: "html", candidate?: {text, lang: "json" | "md"}} (display-masked).
 * - POST /design/open {design: <did>} (Stage 4.0e: the design tool card's Open in Design) -> {design, version}: marks
 *   meta.design like the others; 404 no_such_design for a design the session does not have.
 * - POST /design/<h-did>/check {version?, viewports?} (1 KB; Stage 4.0e) -> {version, check}: the version (default the
 *   newest) checked again (src/design/check.ts) and stored with it; 409 design_off, 409 session_busy while the session
 *   works (Q4: the model may be saving), 404 for an Archify diagram (its gates are Archify's own).
 * - GET  /design/<did>/v/<n>/check -> its last check result (result.json, display-masked); 404 when not checked. (No
 *   screenshots since Stage 10.5h, D521.)
 * - (Stage 10.5h, D521: the check runs in a piayn tab, src/design/check.ts) the state's design.check offers a check to
 *   the session's open tabs; POST /design/checks/<id>/claim {tab} -> {token, key, did, n, viewports} (the first claim; 409
 *   taken, 404 none, 400 not a tab id); POST /design/checks/<id>/decline {tab} -> {ok} (Stage 10.5s: a tab that will not
 *   run the page now; with no claim soon the check is skipped, tab_declined); GET /design/<did>/v/<n>/check-page?size=<w>x<h>&t=<token> -> the claimed version's page with the
 *   probe first (src/design/check-probe.ts), as a frame of this site only, under the canvas's headers
 *   (DESIGN_PAGE_HEADERS "html": allow-scripts only, no network); 404 for any other token; POST
 *   /design/checks/<id>/result {token, tab, viewports} (256 KB) -> {ok} (403 another token or tab, 400 not a result).
 * - GET  /design/<did>/comments -> {comments} (the design's, every version's); POST {version, target, text} (8 KB; target
 *   checked again: src/design/target.ts, 400 bad_target) -> {comment}; PATCH /comments/<id> {text?, resolved?, sent?:
 *   true} -> {comment}; DELETE /comments/<id> (Stage 4.0c). Writes 409 design_off while the switch is off; a comment of
 *   another design or session: 404 no_such_comment.
 * - POST /design/<did>/restore {version} -> {version, added} (Stage 4.0d): see the route.
 * - POST /design/<did>/edit {version, edits: [{kind, id, before, after}] (1–50)} (64 KB) -> {version, added} (Stage 4.0f):
 *   see the route.
 * Restore and edit of an Archify diagram share refinalize (one at a time per session: a second while one runs is 409
 * session_busy).
 * - GET  /design/system -> {system: null} | {system: DesignSystem, base, raw} (Stage 4.2b, D200; src/design/system.ts: modes,
 *   tokens with their CSS per mode, errors, warnings, the compiled css, guidelines; Stage 4.5d, D211: base {<token file>:
 *   sha256} of the files it came from, raw {<mode>: {<token>: $value}} of each file; display-masked): .pi/design/ of the
 *   session's folder read through its backend (confined to the project root by real path). Also while the switch is off.
 * - PUT  /design/system {base, edits?: [{mode, path, value}], ops?: [{op: "add", path, type, value} | {op: "remove",
 *   path} | {op: "rename", path, to}] (0–50; edits and ops 1–200 together)} (64 KB; Stage 4.5d, D211; ops Stage 4.6c,
 *   D214) -> {system, base, raw, saved: [<file>]}: see the route.
 * - POST /design/system/resync {} (Stage 4.7t, D232) -> {system: null} | {plan, base, read: {files, figs: [{path, line?,
 *   error?}]}}: the design tool's scan (src/design/scan.ts: stylesheets and Figma files, read through the session's
 *   backend confined by real path) laid over the system (src/design/resync.ts planResync); nothing is written: the
 *   System view saves plan.ops / plan.edits with PUT …/design/system {base}. 409 design_off, 409 session_busy while
 *   another resync of the session runs.
 * Nothing here imports src/server.ts.
 */
import { randomBytes } from "node:crypto";
import { lstatSync } from "node:fs";
import { basename, join } from "node:path";
import { markDesignOpened, onSessionDeleted, SessionGone, sessionOccupied, sessionWorking, withSessionLock } from "../agent.ts";
import { ARCHIFY_TYPES, candidateFile, gateWords, runFinalize, writeCandidate, type ArchifyToolDeps } from "../archify-tool.ts";
import { RESULT_BYTES, type DesignChecker } from "../design/check.ts";
import { withCheckProbe } from "../design/check-probe.ts";
import { DESIGN_PAGE_HEADERS, withInspector } from "../design/inspector.ts";
import { DESIGN_EXTENSION, DESIGN_VERSION_BYTES, designId, designNameOk, isViewport, parseDesignId, type Viewport } from "../design/limits.ts";
import { applyLabelEdits, LABEL_MAX, type LabelEdit } from "../design/archify-edit.ts";
import { applyTextEdits, type TextEdit } from "../design/html-edit.ts";
import { DesignError, readInside, sha256Of, type CandidateFile, type Design, type DesignStore, type VersionRead } from "../design/store.ts";
import { loadSystem, SYSTEM_DIR, type SystemFs } from "../design/system.ts";
import { planResync } from "../design/resync.ts";
import { scanStyles, type ScanFs } from "../design/scan.ts";
import { applySystemEdits, applySystemOps, hasToken, memoryFs, newErrors, readSystemState, sameBase, SystemEditError, systemEditsOf, tokensReferring, type SystemState } from "../design/system-edit.ts";
import { checkTarget } from "../design/target.ts";
import { containsKnownSecret, containsKnownSecretDeep, maskAll, maskClip, maskDeep } from "../mask.ts";
import { pathsOf } from "../path-flavor.ts";
import { b64Bytes } from "../upload.ts";
import { htmlFileText, ViewError, type ViewTarget } from "../view.ts";
import type { ArchifyJail } from "./archify.ts";
import { registerExtension, type ExtensionSettings } from "./extensions.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";
import type { RegisterStateFn } from "./state.ts";
import { isJsonObject, OBJECT_REQUIRED, refuse, refusalReply } from "../refusal.ts";
import { NUM_ID } from "../ids.ts";

registerExtension(DESIGN_EXTENSION, { order: 51, default: false });

/** The trailing segments the design verb takes (Stage 4.0a; 4.0e: check, <did>/check; 10.5h: check-page, checks/<id>/claim | result). */
export const DESIGN_SUB = /^(?:open|system(?:\/resync)?|checks\/[0-9a-f]{32}\/(?:claim|decline|result)|[ha]-[a-z0-9][a-z0-9._-]{0,99}\/v\/[1-9]\d{0,5}\/(?:page|source|check|check-page)|h-[a-z0-9][a-z0-9._-]{0,99}\/check|[ha]-[a-z0-9][a-z0-9._-]{0,99}\/(?:comments(?:\/[1-9]\d{0,8})?|restore|edit))$/;

export type DesignRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; codedError: CodedError;
  store: DesignStore;
  extensions: Pick<ExtensionSettings, "isEnabled">;
  /** (the store's own `changed` calls refreshState(cid, "design"): src/server.ts makes it before openAgent, for the design tool of Stage 4.0e) */
  registerState: RegisterStateFn;
  /** The session's file target, as the viewer's (src/server.ts: its project's backend, root and folder). */
  viewTarget: (conv: any) => Promise<ViewTarget>;
  /** The session's Archify folder on the server (src/features/archify.ts folderOf). */
  archifyFolder: (cid: string) => string;
  /** An HTML design's self-check (Stage 4.0e, src/design/check.ts). Absent (tests): POST <did>/check is 404. */
  checker?: Pick<DesignChecker, "check" | "offered" | "claim" | "decline" | "claimedPage" | "result">;
  /** The session's Archify folder and its finalize (src/features/archify.ts jail): an Archify version's restore finalizes there (Stage 4.0d). */
  archifyJail?: (cid: string) => Promise<ArchifyJail | undefined>;
};

/** The design system's files of a session's folder through its backend (view.ts's target: confined by real path). */
export function targetSystemFs(t: ViewTarget): SystemFs {
  const at = async (name?: string): Promise<string | undefined> => {
    const loc = await t.runner.locate(t.cwd ? { cwd: t.cwd } : undefined);
    const P = t.runner.path ?? { join: (...a: string[]) => a.join("/") };
    try { return await loc.safe(P.join(loc.cwdReal, SYSTEM_DIR, ...(name ? [name] : []))); } catch { return undefined; }
  };
  return {
    async read(name) {
      const p = await at(name).catch(() => undefined);
      if (!p) return undefined;
      const r: any = await t.runner.fs.call("readTextFile", [p]).catch(() => undefined);
      return r?.ok && typeof r.value === "string" ? r.value : undefined;
    },
    async list() {
      const p = await at().catch(() => undefined);
      if (!p) return undefined;
      const r: any = await t.runner.fs.call("listDir", [p]).catch(() => undefined);
      return r?.ok && Array.isArray(r.value) ? r.value.filter((e: any) => e?.kind === "file").map((e: any) => String(e?.name ?? "")) : undefined;
    },
  };
}

/**
 * The session's folder for the scan (Stage 4.7t; src/design/scan.ts ScanFs: paths relative to it, from the names it
 * lists) through its backend, each path confined to the project by real path (locate().safe, as targetSystemFs): text
 * and bytes by the helper's whole-file reads (at most 10 MiB, FIFOs and devices refused on the descriptor).
 */
export function targetScanFs(t: ViewTarget): ScanFs {
  const at = async (rel: string): Promise<string | undefined> => {
    const loc = await t.runner.locate(t.cwd ? { cwd: t.cwd } : undefined);
    const P = t.runner.path ?? { join: (...a: string[]) => a.join("/") };
    try { return await loc.safe(rel ? P.join(loc.cwdReal, ...rel.split("/")) : loc.cwdReal); } catch { return undefined; }
  };
  return {
    async list(dir) {
      const p = await at(dir).catch(() => undefined);
      if (!p) return undefined;
      const r: any = await t.runner.fs.call("listDir", [p]).catch(() => undefined);
      return r?.ok && Array.isArray(r.value) ? r.value.map((e: any) => ({ name: String(e?.name ?? ""), kind: String(e?.kind ?? ""), ...(typeof e?.size === "number" ? { size: e.size } : {}) })) : undefined;
    },
    async read(path) {
      const p = await at(path).catch(() => undefined);
      if (!p) return undefined;
      const r: any = await t.runner.fs.call("readTextFile", [p]).catch(() => undefined);
      return r?.ok && typeof r.value === "string" ? r.value : undefined;
    },
    async readBytes(path) {
      const p = await at(path).catch(() => undefined);
      if (!p) return undefined;
      const r: any = await t.runner.fs.call("readBinaryFile", [p]).catch(() => undefined);
      return r?.ok ? b64Bytes(r.value) : undefined;
    },
  };
}

/** What GET …/design/system (and a save) answers of a state: the system, the base and the raw values; {system: null} without one. */
const systemView = (s: SystemState) => (s.system ? { system: s.system, base: s.base, raw: s.raw } : { system: null });

/**
 * The token files `names` of the session's .pi/design/ as they will be written (Stage 4.5d): confined to the project by
 * real path (locate().safe, as targetSystemFs reads and agent-defs.ts writes a project's files), and plain — the folder's
 * and each file's real path is the path itself (no link on the way, not even one inside the project), the file a regular
 * one. Else SystemEditError 409 system_unwritable {file}.
 */
async function systemTargets(t: ViewTarget, names: readonly string[]): Promise<Map<string, string>> {
  const loc = await t.runner.locate(t.cwd ? { cwd: t.cwd } : undefined);
  const P = t.runner.path ?? pathsOf("posix");
  const same = (a: string, b: string) => (P.same ? P.same(a, b) : a === b);
  const unwritable = (file: string, why: string) => refuse(SystemEditError, "system_unwritable", `${SYSTEM_DIR}/${file}: ${why}: not written`, { status: 409, params: { file: file || SYSTEM_DIR } });
  const dir = P.join(loc.cwdReal, SYSTEM_DIR);
  const real = await loc.safe(dir).catch(() => undefined);
  if (real === undefined) throw unwritable("", "not a folder inside the project");
  if (!same(real, dir)) throw unwritable("", "a link");
  const out = new Map<string, string>();
  for (const n of names) {
    const p = P.join(dir, n);
    const r = await loc.safe(p).catch(() => undefined);
    if (r === undefined) throw unwritable(n, "not inside the project");
    if (!same(r, p)) throw unwritable(n, "a link");
    const info: any = await t.runner.fs.call("fileInfo", [p]).catch(() => undefined);
    if (!info?.ok || info.value?.kind !== "file") throw unwritable(n, "not a plain file");
    out.set(n, p);
  }
  return out;
}
/**
 * Writes `text` over a token file at `path` (a systemTargets path) through the session's backend, atomically: a new file
 * beside it (createNewFile: O_EXCL | O_NOFOLLOW, never through a link) renamed over it, so a reader sees the old file
 * or the new one. The temporary file is removed when the rename fails.
 */
async function writeSystemFile(t: ViewTarget, name: string, path: string, text: string): Promise<void> {
  const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  const failed = (r: any) => refuse(SystemEditError, "system_write_failed", `${name} could not be written: ${maskClip(String(r?.error?.message ?? r?.error?.code ?? "failed"), 200)}`, { status: 500, params: { file: name } });
  const made: any = await t.runner.fs.call("createNewFile", [tmp, new TextEncoder().encode(text)]).catch((e: any) => ({ ok: false, error: { message: String(e?.message ?? e) } }));
  if (!made?.ok) throw failed(made);
  const moved: any = await t.runner.fs.call("renameFile", [tmp, path]).catch((e: any) => ({ ok: false, error: { message: String(e?.message ?? e) } }));
  if (!moved?.ok) { await t.runner.fs.call("remove", [tmp, {}]).catch(() => {}); throw failed(moved); }
}

/** What the list shows of a design (a version's ids stay on the server). */
const designView = (d: Design) => ({
  id: d.id, source: d.source, name: d.name, ...(d.title ? { title: d.title } : {}), ...(d.type ? { type: d.type } : {}), createdAt: d.createdAt,
  ...(d.pruned ? { pruned: d.pruned } : {}),
  versions: d.versions.map((v) => ({ n: v.n, at: v.at, origin: v.origin, ...(v.from !== undefined ? { from: v.from } : {}), sha256: v.sha256, size: v.size, ...(v.check ? { check: v.check } : {}) })),
});

/** A design name from a file's name: lower case, other characters "-", at most 100 ("page" when nothing is left). */
export function nameFromFile(file: string): string {
  const stem = basename(file).replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/\.{2,}/g, ".").replace(/^[^a-z0-9]+/, "").slice(0, 100).replace(/[.-]+$/, "");
  return designNameOk(stem) ? stem : "page";
}

/** The session's Archify artifact <name>: its page, candidate, type and title; undefined without a page. */
export function archifyArtifact(folder: string, name: string): { html: string; candidate?: { file: CandidateFile; text: string }; type?: string; title?: string } | undefined {
  const dir = join(folder, name);
  try { const st = lstatSync(dir); if (!st.isDirectory() || st.isSymbolicLink()) return undefined; } catch { return undefined; }
  const html = readInside(folder, join(dir, `${name}.html`), DESIGN_VERSION_BYTES);
  if (html === undefined) return undefined;
  for (const file of ["candidate.json", "candidate.archify.md"] as const) {
    const text = readInside(folder, join(dir, file), DESIGN_VERSION_BYTES);
    if (text === undefined) continue;
    let type: string | undefined, title: string | undefined;
    if (file === "candidate.archify.md") type = "explainer";
    else {
      try {
        const j = JSON.parse(text);
        if (ARCHIFY_TYPES.includes(j?.diagram_type)) type = j.diagram_type;
        if (typeof j?.meta?.title === "string") title = j.meta.title;
      } catch {}
    }
    type ??= ARCHIFY_TYPES.find((t) => name.startsWith(`${t}-`));
    return { html, candidate: { file, text }, ...(type ? { type } : {}), ...(title ? { title } : {}) };
  }
  const type = ARCHIFY_TYPES.find((t) => name.startsWith(`${t}-`));
  return { html, ...(type ? { type } : {}) };
}

/** Edits per request at most, and a text's characters (an Archify label: LABEL_MAX). */
const EDITS_MAX = 50, EDIT_TEXT_MAX = 2000;
const EDIT_ID = /^[A-Za-z0-9_.:-]{1,100}$/;
/** The edit request's edits checked into new objects (kind pid for an HTML design, node / edge for Archify), or why not. */
export function editsOf(body: any, archify: boolean): (TextEdit | LabelEdit)[] | string {
  if (!isJsonObject(body)) return "a JSON object is required";
  if (!Number.isSafeInteger(body.version) || body.version < 1) return "version is a version number";
  if (!Array.isArray(body.edits) || !body.edits.length || body.edits.length > EDITS_MAX) return `edits are 1–${EDITS_MAX} edits`;
  const max = archify ? LABEL_MAX : EDIT_TEXT_MAX, seen = new Set<string>(), out: (TextEdit | LabelEdit)[] = [];
  const text = (v: unknown) => typeof v === "string" && v.length <= max && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(v);
  for (const e of body.edits) {
    if (!e || typeof e !== "object" || Array.isArray(e)) return "an edit is {kind, id, before, after}";
    if (archify ? e.kind !== "node" && e.kind !== "edge" : e.kind !== "pid") return archify ? "an Archify edit's kind is node or edge" : "an HTML edit's kind is pid";
    if (typeof e.id !== "string" || !EDIT_ID.test(e.id)) return "an edit's id is an element's id";
    if (!text(e.before) || !text(e.after)) return `before and after are texts of at most ${max} characters`;
    if (seen.has(`${e.kind}:${e.id}`)) return "an element is edited once per request";
    seen.add(`${e.kind}:${e.id}`);
    out.push({ kind: e.kind, id: e.id, before: e.before, after: e.after });
  }
  return out;
}

/** A receipt's check mark for a version: pass when every gate it ran passed (skipped ones aside), else fail. */
const receiptCheck = (gates: Record<string, string>, at: number) => {
  const vals = Object.values(gates);
  return { status: (vals.length && vals.every((g) => g === "pass" || g === "skipped") ? "pass" : "fail") as "pass" | "fail", at };
};
/**
 * The archify tool's onDelivered (Stage 4.0d, D189 spec §10.3): while the design switch is on, every finalize that
 * delivered its HTML keeps it as a version of the Archify design <name> (origin pi; its candidate and the receipt's
 * summary with it; the check mark from the gates, a failed gate too: Q11), read on the host from the session's
 * Archify folder (archifyArtifact: readInside). The same page as the newest version is not kept again. Off: nothing.
 */
export function designArchifyDelivered(deps: { store: DesignStore; extensions: Pick<ExtensionSettings, "isEnabled">; archifyFolder: (cid: string) => string; log: Log }): NonNullable<ArchifyToolDeps["onDelivered"]> {
  return async (cid, d) => {
    if (!deps.extensions.isEnabled(DESIGN_EXTENSION) || !designNameOk(d.name) || !NUM_ID.test(cid)) return;
    try {
      const art = archifyArtifact(deps.archifyFolder(cid), d.name);
      if (!art) return;
      const r = await deps.store.addVersion(cid, { source: "archify", name: d.name, origin: "pi", html: art.html, ...(art.candidate ? { candidate: art.candidate } : {}), type: ARCHIFY_TYPES.includes(d.type as any) ? d.type : art.type, ...(art.title ? { title: art.title } : {}), receipt: d.receipt, check: receiptCheck(d.receipt.gates, Date.now()) });
      if (r.added) deps.log(`session ${cid} design ${r.design.id}: finalize kept as v${r.version.n} (${d.receipt.status})`);
    } catch (e: any) { deps.log(`session ${cid} design a-${d.name}: not kept: ${maskAll(String(e?.message ?? e))}`); }
  };
}

export function registerDesignRoutes(deps: DesignRouteDeps): void {
  const { sessionRoute, json, log, store } = deps;
  const on = () => deps.extensions.isEnabled(DESIGN_EXTENSION);
  const refused = (e: unknown, gone: () => Response): Response => {
    if (e instanceof DesignError) return json(...refusalReply(e));
    if (e instanceof ViewError) return json(...refusalReply(e, "none"));
    if (e instanceof SystemEditError) return json(...refusalReply(e));
    if (e instanceof SessionGone) return gone();
    return deps.codedError(e);
  };

  // {design: {count, rev}} once the session has (had) a design (see the head of this file)
  // (Stage 10.5h, D521) and the check on offer to the session's tabs, {check: {id, did, n, viewports, round}}
  // (src/design/check.ts: this load, called for an open stream, is how it knows a tab is there — first, before any await)
  deps.registerState("design", { order: 61, hub: true, load: async (conv) => { const check = deps.checker?.offered(String(conv.id)); const s = await store.summary(String(conv.id)); return s.count || s.rev ? { design: { ...s, ...(check ? { check } : {}) } } : {}; } });
  // (Stage 9.5g1) once the deleted session is finished, not while it is in the trash (a restore wants its designs)
  onSessionDeleted(async (cid) => { try { await store.removeSession(cid); } catch (e: any) { log(`design folder of session ${cid}: ${maskAll(String(e?.message ?? e))}`); } }, { final: true });
  store.sweep();

  // A person's edits of the design system's token values (Stage 4.5d, D211; PUT …/design/system, src/design/system-edit.ts):
  // under the session's lock, not while it works (sessionOccupied: an answer, queued messages or a "!" command — the
  // project's folder changes, as Changes' revert), one save per folder at a time; compare-and-swap on the sha256 of every
  // token file the client read (409 system_changed {system, base, raw}: the state now); the ops (Stage 4.6c, D214: tokens
  // added, removed, renamed with their references) and then the edits applied to the files' text; a removed token that a
  // token of the result still refers to refused (422 system_token_in_use {token, by}); the result loaded again in memory
  // and refused when it has an error the files did not have (422 system_invalid {problems}; a renamed token's old errors
  // under its new name are not new); the changed files written atomically through the session's backend (systemTargets,
  // writeSystemFile), each checked once more to hold what was read. Answers the new state, as GET does.
  const systemSaving = new Set<string>();
  // (Stage 4.7t, D232) a resync's plan: the scan of the session's folder laid over its system; one per session at a time
  const resyncing = new Set<string>();
  const resyncSystem = async (conv: any, id: string): Promise<Response> => {
    const cid = String(conv.id);
    if (resyncing.has(cid)) return json(...refusalReply(refuse(DesignError, "session_busy", "a resync of this session is running", { status: 409 })));
    resyncing.add(cid);
    try {
      const t = await deps.viewTarget(conv);
      const state = await readSystemState(targetSystemFs(t));
      if (!state.system) return json(200, { system: null });
      const r = await scanStyles(targetScanFs(t));
      const plan = await planResync(state.system, r.draft);
      log(`session ${id} design system resync: ${r.read.files.length} style files, ${r.figs.length} Figma files, ${plan.added.length + plan.more} to add, ${plan.differ.length} differ`);
      return json(200, maskDeep({ plan, base: state.base, read: { files: r.read.files.length, figs: r.figs.map((f) => ({ path: f.path, ...(f.line ? { line: f.line } : {}), ...(f.error ? { error: f.error } : {}) })) } }));
    } finally { resyncing.delete(cid); }
  };
  const saveSystem = async (conv: any, id: string, body: unknown): Promise<Response> => {
    const { base, edits, ops } = systemEditsOf(body);
    if (containsKnownSecretDeep([edits, ops])) return json(...refusalReply(refuse(DesignError, "secret_in_file", "an edit holds a known secret", { status: 422 })));
    return await withSessionLock(String(conv.id), async () => {
      if (await sessionOccupied(conv)) return json(...refusalReply(refuse(DesignError, "session_busy", "the session is working: save once it has answered", { status: 409 })));
      const t = await deps.viewTarget(conv);
      const key = `${t.root}\0${t.cwd ?? ""}`;
      if (systemSaving.has(key)) return json(...refusalReply(refuse(DesignError, "session_busy", "a save of this folder's design system is running", { status: 409 })));
      systemSaving.add(key);
      try {
        const fs = targetSystemFs(t), now = await readSystemState(fs);
        const changedSince = () => json(...refusalReply(refuse(DesignError, "system_changed", "the design system's files changed since they were read", { status: 409, params: systemView(now) }), "all"));
        if (!now.system || !sameBase(now.base, base)) return changedSince();
        // the ops first (an edit names a token as they leave it), then the edits
        const done = ops.length ? applySystemOps(now.files, now.system, ops) : { files: new Map(now.files), renamed: [], removed: [] };
        const mid = ops.length ? await loadSystem(memoryFs(done.files)) : now.system;
        const final = new Map([...done.files, ...(edits.length ? applySystemEdits(done.files, mid ?? now.system, edits) : [])]);
        for (const name of done.removed) {
          if (hasToken(final, name)) continue; // (added again under that name)
          const by = tokensReferring(final, name);
          if (by.length) return json(...refusalReply(refuse(DesignError, "system_token_in_use", `${name} is still used by ${by.length === 1 ? "a token" : `${by.length} tokens`}: change them first`, { status: 422, params: { token: name, by: by.slice(0, 20) } }), "all"));
        }
        const after = await loadSystem(memoryFs(final));
        const added = newErrors(now.system, after, done.renamed);
        if (added.length) return json(...refusalReply(refuse(DesignError, "system_invalid", `the edits would add ${added.length === 1 ? "a problem" : `${added.length} problems`} to the design system`, { status: 422, params: { problems: added.slice(0, 20) } }), "all"));
        const writes = [...final].filter(([n, text]) => text !== now.files.get(n));
        const paths = await systemTargets(t, writes.map(([n]) => n));
        // (each file once more just before the writes: still what was read)
        for (const [n] of writes) {
          const r: any = await t.runner.fs.call("readTextFile", [paths.get(n)!]).catch(() => undefined);
          if (!r?.ok || r.value !== now.files.get(n)) return changedSince();
        }
        for (const [n, text] of writes) await writeSystemFile(t, n, paths.get(n)!, text);
        const what = [...(edits.length ? [`${edits.length} ${edits.length === 1 ? "value" : "values"}`] : []), ...(ops.length ? [`${ops.length} token ${ops.length === 1 ? "change" : "changes"}`] : [])].join(" and ");
        log(`session ${id} design system: ${what} saved (${writes.map(([n]) => n).join(", ") || "no file changed"})`);
        return json(200, maskDeep({ ...systemView(await readSystemState(fs)), saved: writes.map(([n]) => n) }));
      } finally { systemSaving.delete(key); }
    });
  };

  // An Archify version made again from candidate `text` (restore: an older version's; edit: one with changed labels):
  // written into the session's Archify folder, finalized there (runFinalize: the tool's arguments and launcher, no model);
  // kept as a new version (origin, from) only when this run's deliver gate passed, the receipt's gates as its check
  // mark. Otherwise the folder's candidate is put back (Pi's next repair starts from what the picture shows) and the
  // answer is 422 gate_failed {gate, diagnostic} (the first gate that did not pass, the first diagnostic). One at a
  // time per session (`refinalizing`): a second is 409 session_busy.
  const refinalizing = new Set<string>();
  const refinalize = async (cid: string, v: VersionRead, text: string, origin: "restore" | "edit", from: number): Promise<Response> => {
    const type = v.design.type && (ARCHIFY_TYPES as readonly string[]).includes(v.design.type) ? v.design.type : undefined;
    const jail = type && deps.archifyJail ? await deps.archifyJail(cid).catch(() => undefined) : undefined;
    if (!type || !jail) return json(...refusalReply(refuse(DesignError, "restore_unavailable", "this version has no candidate to finalize again", { status: 409 })));
    if (refinalizing.has(cid)) return json(...refusalReply(refuse(DesignError, "session_busy", "a finalize of this session is running: try again once it is done", { status: 409 })));
    refinalizing.add(cid);
    try {
      const name = v.design.name, file = candidateFile(type);
      const before = readInside(jail.dir, join(jail.dir, name, file), DESIGN_VERSION_BYTES);
      let quality: "showcase" | "standard" = "showcase";
      try { if (JSON.parse(text)?.meta?.quality_profile === "standard") quality = "standard"; } catch {}
      const wrote = await writeCandidate(jail, name, file, text);
      if (wrote !== undefined) return json(500, { error: `the candidate could not be written: ${wrote}` });
      const f = await runFinalize(jail, { type, name, quality }).catch(() => undefined);
      // (only what this run delivered: the deliver gate passed — the folder still holds the last delivered page)
      const art = f?.artifact && f.gates?.deliver === "pass" ? archifyArtifact(jail.dir, name) : undefined;
      if (!f || !art) {
        if (before !== undefined) await writeCandidate(jail, name, file, before);
        const gates = f ? gateWords(f.gates) : {};
        const gate = ["validate", "deliver", "check", "browser-check"].find((g) => gates[g] && gates[g] !== "pass" && gates[g] !== "skipped") ?? "finalize";
        const diag = Array.isArray(f?.receipt?.diagnostics) && f.receipt.diagnostics[0] ? maskClip(JSON.stringify(f.receipt.diagnostics[0]), 500) : "";
        log(`session ${cid} design ${v.design.id}: ${origin} of v${from} did not deliver (${gate})`);
        return json(...refusalReply(refuse(DesignError, "gate_failed", `finalize did not deliver (${gate})`, { status: 422, params: { gate, diagnostic: diag } })));
      }
      const gates = gateWords(f.gates);
      let r: Awaited<ReturnType<DesignStore["addVersion"]>>;
      try { r = await store.addVersion(cid, { source: "archify", name, origin, from, html: art.html, ...(art.candidate ? { candidate: art.candidate } : {}), type, ...(art.title ? { title: art.title } : {}), receipt: { status: f.status, gates }, check: receiptCheck(gates, Date.now()) }); }
      catch (e) { if (before !== undefined) await writeCandidate(jail, name, file, before); throw e; } // (not kept, e.g. design_full: the folder as it was)
      log(`session ${cid} design ${v.design.id}: v${from} ${origin === "edit" ? "edited and finalized" : "finalized again"} ${r.added ? `as v${r.version.n}` : "(already the newest)"} (${f.status})`);
      return json(200, { version: r.version.n, added: r.added });
    } finally { refinalizing.delete(cid); }
  };

  sessionRoute("design", { sub: DESIGN_SUB }, async ({ req, url, smallJson, conv, id, sub, gone }) => {
    const cid = String(Number(conv.id));
    try {
      if (sub === undefined) {
        if (req.method !== "GET") return;
        const designs = await store.list(cid), comments: Record<string, { open: number; total: number }> = {};
        for (const c of await store.comments(cid)) {
          const s = comments[c.design] ??= { open: 0, total: 0 };
          s.total++;
          if (!c.resolved) s.open++;
        }
        return json(200, maskDeep({ designs: designs.map(designView), comments, on: on() }));
      }
      // (Stage 4.2b, D200) the project's design system: .pi/design/ of the session's folder through its backend; (Stage
      // 4.5d, D211) with the base and raw values a save starts from, and the save of a person's edits (saveSystem)
      if (sub === "system") {
        if (req.method === "GET") return json(200, maskDeep(systemView(await readSystemState(targetSystemFs(await deps.viewTarget(conv))))));
        if (req.method !== "PUT") return;
        if (!on()) return json(...refusalReply(refuse(DesignError, "design_off", "design mode is turned off in Settings > Extensions", { status: 409 })));
        const { body, error } = await smallJson(65536);
        if (error) return error;
        return await saveSystem(conv, id, body);
      }
      if (sub === "system/resync") {
        if (req.method !== "POST") return;
        if (!on()) return json(...refusalReply(refuse(DesignError, "design_off", "design mode is turned off in Settings > Extensions", { status: 409 })));
        const { error } = await smallJson(1024);
        if (error) return error;
        return await resyncSystem(conv, id);
      }
      if (sub === "open") {
        if (req.method !== "POST") return;
        if (!on()) return json(...refusalReply(refuse(DesignError, "design_off", "design mode is turned off in Settings > Extensions", { status: 409 })));
        const { body, error } = await smallJson(4096);
        if (error) return error;
        if (!isJsonObject(body)) return json(...refusalReply(refuse(DesignError, "bad_design", OBJECT_REQUIRED, { status: 400 })));
        const hasA = body.archify !== undefined, hasP = body.path !== undefined, hasD = body.design !== undefined;
        if (Number(hasA) + Number(hasP) + Number(hasD) > 1) return json(...refusalReply(refuse(DesignError, "bad_design", "one of archify, path or design", { status: 400 })));
        if (hasD && !parseDesignId(body.design)) return json(...refusalReply(refuse(DesignError, "bad_design", "design is a design id", { status: 400 })));
        if (hasA && !designNameOk(body.archify)) return json(...refusalReply(refuse(DesignError, "bad_design_name", "archify is an Archify request's name", { status: 400 })));
        if (hasP && (typeof body.path !== "string" || !body.path)) return json(...refusalReply(refuse(DesignError, "bad_path", "path is a file path", { status: 400 })));
        await markDesignOpened(conv);
        if (hasD) {
          // (Stage 4.0e: a design tool card's Open in Design) a design of this session, its newest version
          const d = await store.get(cid, body.design);
          if (!d) return json(...refusalReply(refuse(DesignError, "no_such_design", "no such design", { status: 404 })));
          return json(200, { design: d.id, version: d.versions.at(-1)?.n });
        }
        if (hasA) {
          const art = archifyArtifact(deps.archifyFolder(cid), body.archify);
          if (!art) return json(...refusalReply(refuse(DesignError, "no_such_design", "no such Archify diagram in this session", { status: 404 })));
          const did = designId("archify", body.archify), sha = sha256Of(art.html);
          const have = (await store.get(cid, did))?.versions.findLast((v) => v.sha256 === sha);
          if (have) return json(200, { design: did, version: have.n, added: false });
          const r = await store.addVersion(cid, { source: "archify", name: body.archify, origin: "import", html: art.html, ...(art.candidate ? { candidate: art.candidate } : {}), ...(art.type ? { type: art.type } : {}), ...(art.title ? { title: art.title } : {}) });
          log(`session ${id} design ${did}: Archify artifact ${r.added ? `imported as v${r.version.n}` : "already the newest version"}`);
          return json(200, { design: did, version: r.version.n, added: r.added });
        }
        if (hasP) {
          const text = await htmlFileText(await deps.viewTarget(conv), body.path);
          if (text === undefined) return json(...refusalReply(refuse(DesignError, "no_such_file", "not an HTML file of the project (.html / .htm, at most 10 MiB)", { status: 404 })));
          const name = nameFromFile(body.path);
          const r = await store.addVersion(cid, { source: "html", name, origin: "import", html: text, title: basename(body.path) });
          log(`session ${id} design ${r.design.id}: a project file ${r.added ? `imported as v${r.version.n}` : "already the newest version"}`);
          return json(200, { design: r.design.id, version: r.version.n, added: r.added });
        }
        const newest = (await store.list(cid))[0];
        return json(200, newest ? { design: newest.id, version: newest.versions.at(-1)?.n } : {});
      }
      // <did>/comments[/<id>] (Stage 4.0c): the design's comments; a new one; a comment's text, resolved mark or sent time; gone
      const cm = /^([ha]-[^/]+)\/comments(?:\/(\d+))?$/.exec(sub);
      if (cm) {
        const did = cm[1]!, cmt = cm[2];
        if (!parseDesignId(did)) return json(...refusalReply(refuse(DesignError, "no_such_design", "no such design", { status: 404 })));
        if (cmt === undefined && req.method === "GET") return json(200, maskDeep({ comments: await store.comments(cid, did) }));
        if (!["POST", "PATCH", "DELETE"].includes(req.method) || (cmt === undefined) !== (req.method === "POST")) return;
        if (!on()) return json(...refusalReply(refuse(DesignError, "design_off", "design mode is turned off in Settings > Extensions", { status: 409 })));
        if (req.method === "DELETE") {
          const mine = (await store.comments(cid, did)).some((c) => c.id === cmt);
          if (!mine || !(await store.deleteComment(cid, cmt!))) return json(...refusalReply(refuse(DesignError, "no_such_comment", "no such comment", { status: 404 })));
          return json(200, { ok: true });
        }
        const { body, error } = await smallJson(8192);
        if (error) return error;
        if (!isJsonObject(body)) return json(...refusalReply(refuse(DesignError, "bad_comment", OBJECT_REQUIRED, { status: 400 })));
        if (req.method === "POST") {
          if (!Number.isSafeInteger(body.version) || body.version < 1) return json(...refusalReply(refuse(DesignError, "bad_comment", "version is a version number", { status: 400 })));
          const target = checkTarget(body.target);
          if (!target) return json(...refusalReply(refuse(DesignError, "bad_target", "not a target the canvas gives", { status: 400 })));
          const c = await store.addComment(cid, { design: did, version: body.version, target, text: body.text });
          log(`session ${id} design ${did} v${body.version}: comment ${c.id} added`);
          return json(200, maskDeep({ comment: c }));
        }
        const p: { text?: string; resolved?: boolean; sent?: boolean } = {};
        if (body.text !== undefined) p.text = body.text;
        if (body.resolved !== undefined) { if (typeof body.resolved !== "boolean") return json(...refusalReply(refuse(DesignError, "bad_comment", "resolved is true or false", { status: 400 }))); p.resolved = body.resolved; }
        if (body.sent !== undefined) { if (body.sent !== true) return json(...refusalReply(refuse(DesignError, "bad_comment", "sent is true", { status: 400 }))); p.sent = true; }
        if (!Object.keys(p).length) return json(...refusalReply(refuse(DesignError, "bad_comment", "text, resolved or sent", { status: 400 })));
        if (!(await store.comments(cid, did)).some((c) => c.id === cmt)) return json(...refusalReply(refuse(DesignError, "no_such_comment", "no such comment", { status: 404 })));
        const c = await store.patchComment(cid, cmt!, p);
        if (!c) return json(...refusalReply(refuse(DesignError, "no_such_comment", "no such comment", { status: 404 })));
        return json(200, maskDeep({ comment: c }));
      }
      // <did>/restore {version} (Stage 4.0d; spec §10.3): a new version made from an older one (origin restore, from N). An
      // HTML design: a copy of that page. An Archify diagram: that version's candidate written into the session's Archify
      // folder and finalized again (runFinalize, no model), so the folder's candidate is what the picture shows; a
      // finalize that delivers no HTML: 422 gate_failed {gate, diagnostic}, the folder's candidate put back.
      // 409 session_busy while the session works (Q4), design_off while the switch is off.
      if (/^[ha]-[^/]+\/restore$/.test(sub)) {
        if (req.method !== "POST") return;
        if (!on()) return json(...refusalReply(refuse(DesignError, "design_off", "design mode is turned off in Settings > Extensions", { status: 409 })));
        const { body, error } = await smallJson(1024);
        if (error) return error;
        if (body === null || typeof body !== "object" || !Number.isSafeInteger(body.version) || body.version < 1) return json(...refusalReply(refuse(DesignError, "bad_design", "version is a version number", { status: 400 })));
        const did = sub.slice(0, -"/restore".length);
        const v = await store.readVersion(cid, did, body.version);
        if (!v) return json(...refusalReply(refuse(DesignError, "no_such_design", "no such design version", { status: 404 })));
        if (await sessionWorking(conv)) return json(...refusalReply(refuse(DesignError, "session_busy", "the session is working: restore once it has answered", { status: 409 })));
        if (v.design.source === "html") {
          const r = await store.addVersion(cid, { source: "html", name: v.design.name, origin: "restore", from: body.version, html: v.html });
          log(`session ${id} design ${did}: v${body.version} restored ${r.added ? `as v${r.version.n}` : "(already the newest)"}`);
          return json(200, { version: r.version.n, added: r.added });
        }
        if (!v.candidate) return json(...refusalReply(refuse(DesignError, "restore_unavailable", "this version has no candidate to finalize again", { status: 409 })));
        return await refinalize(cid, v, v.candidate.text, "restore", body.version);
      }
      // <did>/edit {version, edits: [{kind, id, before, after}]} (Stage 4.0f; spec §10.1, §10.2): a person's text edits of
      // a version, kept as a new version (origin edit, from that version); no model. An HTML design: kind pid, the
      // elements' texts changed in a copy of the page (src/design/html-edit.ts applyTextEdits). An Archify diagram: kind
      // node / edge, the labels changed in the version's candidate (src/design/archify-edit.ts applyLabelEdits) and
      // finalized again (refinalize: no version unless it delivers, 422 gate_failed). An edit that no longer matches the
      // page or the candidate (its id gone, the text not `before`, the element not text only): 409 edit_conflict {ids},
      // nothing applied. An explainer: 409 edit_unavailable (Q9: comments only). 409 session_busy while the session
      // works (Q4), design_off while the switch is off.
      if (/^[ha]-[^/]+\/edit$/.test(sub)) {
        if (req.method !== "POST") return;
        if (!on()) return json(...refusalReply(refuse(DesignError, "design_off", "design mode is turned off in Settings > Extensions", { status: 409 })));
        const { body, error } = await smallJson(65536);
        if (error) return error;
        const did = sub.slice(0, -"/edit".length);
        const archify = did.startsWith("a-");
        const edits = editsOf(body, archify);
        if (typeof edits === "string") return json(...refusalReply(refuse(DesignError, "bad_edit", edits, { status: 400 })));
        // (a known secret is never kept: refused before anything is written, the Archify folder's candidate too)
        if (edits.some((e) => containsKnownSecret(e.after))) return json(...refusalReply(refuse(DesignError, "secret_in_file", "an edit holds a known secret", { status: 422 })));
        const v = await store.readVersion(cid, did, body.version);
        if (!v) return json(...refusalReply(refuse(DesignError, "no_such_design", "no such design version", { status: 404 })));
        if (await sessionWorking(conv)) return json(...refusalReply(refuse(DesignError, "session_busy", "the session is working: apply the edits once it has answered", { status: 409 })));
        if (!archify) {
          const r = applyTextEdits(v.html, edits as TextEdit[]);
          if ("conflict" in r) return json(...refusalReply(refuse(DesignError, "edit_conflict", "the page changed under these edits", { status: 409, params: { ids: r.conflict } })));
          const a = await store.addVersion(cid, { source: "html", name: v.design.name, origin: "edit", from: body.version, html: r.html });
          log(`session ${id} design ${did}: v${body.version} edited (${edits.length} ${edits.length === 1 ? "text" : "texts"}) ${a.added ? `as v${a.version.n}` : "(the same page as the newest)"}`);
          return json(200, { version: a.version.n, added: a.added });
        }
        if (v.design.type === "explainer" || !v.candidate || v.candidate.file !== "candidate.json") return json(...refusalReply(refuse(DesignError, "edit_unavailable", "this diagram's text is not edited here (an explainer: comments only)", { status: 409 })));
        const r = applyLabelEdits(v.candidate.text, v.design.type ?? "", edits as LabelEdit[]);
        if ("unavailable" in r) return json(...refusalReply(refuse(DesignError, "edit_unavailable", "this diagram's labels are not edited here", { status: 409 })));
        if ("conflict" in r) return json(...refusalReply(refuse(DesignError, "edit_conflict", "the diagram changed under these edits", { status: 409, params: { ids: r.conflict } })));
        return await refinalize(cid, v, r.text, "edit", body.version);
      }
      // checks/<id>/claim | result (Stage 10.5h, D521): a tab takes the check on offer and gives its measurements
      const ck = /^checks\/([0-9a-f]{32})\/(claim|decline|result)$/.exec(sub);
      if (ck) {
        if (req.method !== "POST") return;
        if (!deps.checker) return json(...refusalReply(refuse(DesignError, "no_such_check", "no such check", { status: 404 })));
        const { body, error } = await smallJson(ck[2] === "result" ? RESULT_BYTES : 1024);
        if (error) return error;
        if (!isJsonObject(body)) return json(...refusalReply(refuse(DesignError, "bad_check", OBJECT_REQUIRED, { status: 400 })));
        if (ck[2] === "claim") {
          const r = deps.checker.claim(cid, ck[1], body.tab);
          if (r.status === 404) return json(...refusalReply(refuse(DesignError, "no_such_check", "no such check", { status: 404 })));
          if (r.status === 400) return json(...refusalReply(refuse(DesignError, "bad_check", "tab is a tab's id", { status: 400 })));
          if (r.status === 409) return json(...refusalReply(refuse(DesignError, "check_taken", "another tab took this check", { status: 409 })));
          return json(200, { token: r.token, key: r.key, did: r.did, n: r.n, viewports: r.viewports });
        }
        if (ck[2] === "decline") {
          const r = deps.checker.decline(cid, ck[1], body.tab);
          if (r.status === 404) return json(...refusalReply(refuse(DesignError, "no_such_check", "no such check", { status: 404 })));
          if (r.status === 400) return json(...refusalReply(refuse(DesignError, "bad_check", "tab is a tab's id", { status: 400 })));
          return json(200, { ok: true });
        }
        const r = deps.checker.result(cid, ck[1], body);
        if (r.status === 404) return json(...refusalReply(refuse(DesignError, "no_such_check", "no such check", { status: 404 })));
        if (r.status === 403) return json(...refusalReply(refuse(DesignError, "bad_check_token", "not this check's token", { status: 403 })));
        if (r.status === 400) return json(...refusalReply(refuse(DesignError, "bad_check", r.error, { status: 400 })));
        return json(200, { ok: true });
      }
      // <did>/check {version?, viewports?} (Stage 4.0e): an HTML design's version checked again (a person's Check again)
      if (/^h-[^/]+\/check$/.test(sub)) {
        if (req.method !== "POST") return;
        if (!on()) return json(...refusalReply(refuse(DesignError, "design_off", "design mode is turned off in Settings > Extensions", { status: 409 })));
        const { body, error } = await smallJson(1024);
        if (error) return error;
        if (!isJsonObject(body)) return json(...refusalReply(refuse(DesignError, "bad_design", OBJECT_REQUIRED, { status: 400 })));
        if (body.version !== undefined && (!Number.isSafeInteger(body.version) || body.version < 1)) return json(...refusalReply(refuse(DesignError, "bad_design", "version is a version number", { status: 400 })));
        if (body.viewports !== undefined && (!Array.isArray(body.viewports) || !body.viewports.length || !body.viewports.every(isViewport))) return json(...refusalReply(refuse(DesignError, "bad_design", "viewports are phone, tablet or desktop", { status: 400 })));
        const did = sub.slice(0, -"/check".length);
        const d = await store.get(cid, did);
        const n = body.version ?? d?.versions.at(-1)?.n;
        if (!d || !d.versions.some((v) => v.n === n) || !deps.checker) return json(...refusalReply(refuse(DesignError, "no_such_design", "no such design version", { status: 404 })));
        // (Q4) not while the session works: the model may be saving the next version
        if (await sessionWorking(conv)) return json(...refusalReply(refuse(DesignError, "session_busy", "the session is working: check once it has answered", { status: 409 })));
        const r = await deps.checker.check(cid, did, n, body.viewports as Viewport[] | undefined);
        if (!r) return json(...refusalReply(refuse(DesignError, "no_such_design", "no such design version", { status: 404 })));
        log(`session ${id} design ${did} v${n}: checked by hand (${r.result.status})`);
        return json(200, { version: n, check: await store.readCheck(cid, did, n) ?? r.result });
      }
      // <did>/v/<n>/page | source | check | check/<w>x<h>
      if (req.method !== "GET") return;
      const [did, , nStr, what] = sub.split("/");
      const parsed = parseDesignId(did);
      if (!parsed) return json(...refusalReply(refuse(DesignError, "no_such_design", "no such design", { status: 404 })));
      if (what === "page" || what === "check-page") {
        if (req.headers.get("sec-fetch-dest") !== "iframe") return json(...refusalReply(refuse(DesignError, "not_a_frame", "a design page opens only in the canvas", { status: 400 })));
        const sfs = req.headers.get("sec-fetch-site");
        if (sfs !== null && sfs !== "same-origin") return json(403, { error: "cross-site design request" });
      }
      if (what === "check") {
        // a version's last check (Stage 4.0e): result.json
        const r = await store.readCheck(cid, did!, Number(nStr));
        return r ? json(200, maskDeep(r)) : json(...refusalReply(refuse(DesignError, "no_such_design", "this version has not been checked", { status: 404 })));
      }
      // (Stage 10.5h) only the page of the check a tab claimed, for its token
      // (and one of its sizes: the width its probe waits for, Stage 10.5o)
      const token = what === "check-page" ? url.searchParams.get("t") : null;
      const claimed = what === "check-page" && !did!.startsWith("a-") ? deps.checker?.claimedPage(cid, did!, Number(nStr), token, url.searchParams.get("size")) : undefined;
      if (what === "check-page" && !claimed) return json(...refusalReply(refuse(DesignError, "no_such_check", "no such check", { status: 404 })));
      const v = await store.readVersion(cid, did!, Number(nStr));
      if (!v) return json(...refusalReply(refuse(DesignError, "no_such_design", "no such design version", { status: 404 })));
      if (what === "page" || what === "check-page") {
        // (refused at save; a secret registered since then keeps the page from being served as it is)
        if (containsKnownSecret(v.html)) return json(...refusalReply(refuse(DesignError, "secret_in_file", "the page holds a known secret", { status: 422 })));
        return new Response(what === "page" ? withInspector(v.html) : withCheckProbe(v.html, claimed!.key, claimed!.width), { status: 200, headers: DESIGN_PAGE_HEADERS(v.design.source) });
      }
      return json(200, {
        text: maskAll(v.html), lang: "html",
        ...(v.candidate ? { candidate: { text: maskAll(v.candidate.text), lang: v.candidate.file === "candidate.json" ? "json" : "md" } } : {}),
      });
    } catch (e) { return refused(e, gone); }
  });
}
