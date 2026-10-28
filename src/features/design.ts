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
 * Later Stages add their verbs' subs here (check, edit, restore, comments: spec §7).
 * Nothing here imports src/server.ts.
 */
import { lstatSync } from "node:fs";
import { basename, join } from "node:path";
import { markDesignOpened, onSessionDeleted, SessionGone } from "../agent.ts";
import { ARCHIFY_TYPES } from "../archify-tool.ts";
import { DESIGN_PAGE_HEADERS, withInspector } from "../design/inspector.ts";
import { DESIGN_EXTENSION, DESIGN_VERSION_BYTES, designId, designNameOk, parseDesignId } from "../design/limits.ts";
import { DesignError, readInside, sha256Of, type CandidateFile, type Design, type DesignStore } from "../design/store.ts";
import { containsKnownSecret, maskAll, maskDeep } from "../mask.ts";
import { htmlFileText, ViewError, type ViewTarget } from "../view.ts";
import { registerExtension, type ExtensionSettings } from "./extensions.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";
import type { RegisterStateFn } from "./state.ts";

registerExtension(DESIGN_EXTENSION, { order: 51, default: false });

/** The trailing segments the design verb takes (Stage 4.0a). */
export const DESIGN_SUB = /^(?:open|[ha]-[a-z0-9][a-z0-9._-]{0,99}\/v\/[1-9]\d{0,5}\/(?:page|source))$/;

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
};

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

export function registerDesignRoutes(deps: DesignRouteDeps): void {
  const { sessionRoute, json, log, store } = deps;
  const on = () => deps.extensions.isEnabled(DESIGN_EXTENSION);
  const refused = (e: unknown, gone: () => Response): Response => {
    if (e instanceof DesignError) return json(e.status, { error: e.message, code: e.code, ...(e.params ? { params: e.params } : {}) });
    if (e instanceof ViewError) return json(e.status, { error: e.message, code: e.code });
    if (e instanceof SessionGone) return gone();
    return deps.codedError(e);
  };

  // {design: {count, rev}} once the session has (had) a design (see the head of this file)
  deps.registerState("design", { order: 61, hub: true, load: async (conv) => { const s = await store.summary(String(conv.id)); return s.count || s.rev ? { design: s } : {}; } });
  onSessionDeleted(async (cid) => { try { await store.removeSession(cid); } catch (e: any) { log(`design folder of session ${cid}: ${maskAll(String(e?.message ?? e))}`); } });
  store.sweep();

  sessionRoute("design", { sub: DESIGN_SUB }, async ({ req, smallJson, conv, id, sub, gone }) => {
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
      if (sub === "open") {
        if (req.method !== "POST") return;
        if (!on()) return json(409, { error: "design mode is turned off in Settings > Extensions", code: "design_off" });
        const { body, error } = await smallJson(4096);
        if (error) return error;
        if (body === null || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "a JSON object is required", code: "bad_design" });
        const hasA = body.archify !== undefined, hasP = body.path !== undefined;
        if (hasA && hasP) return json(400, { error: "archify or path, not both", code: "bad_design" });
        if (hasA && !designNameOk(body.archify)) return json(400, { error: "archify is an Archify request's name", code: "bad_design_name" });
        if (hasP && (typeof body.path !== "string" || !body.path)) return json(400, { error: "path is a file path", code: "bad_path" });
        await markDesignOpened(conv);
        if (hasA) {
          const art = archifyArtifact(deps.archifyFolder(cid), body.archify);
          if (!art) return json(404, { error: "no such Archify diagram in this session", code: "no_such_design" });
          const did = designId("archify", body.archify), sha = sha256Of(art.html);
          const have = (await store.get(cid, did))?.versions.findLast((v) => v.sha256 === sha);
          if (have) return json(200, { design: did, version: have.n, added: false });
          const r = await store.addVersion(cid, { source: "archify", name: body.archify, origin: "import", html: art.html, ...(art.candidate ? { candidate: art.candidate } : {}), ...(art.type ? { type: art.type } : {}), ...(art.title ? { title: art.title } : {}) });
          log(`session ${id} design ${did}: Archify artifact ${r.added ? `imported as v${r.version.n}` : "already the newest version"}`);
          return json(200, { design: did, version: r.version.n, added: r.added });
        }
        if (hasP) {
          const text = await htmlFileText(await deps.viewTarget(conv), body.path);
          if (text === undefined) return json(404, { error: "not an HTML file of the project (.html / .htm, at most 10 MiB)", code: "no_such_file" });
          const name = nameFromFile(body.path);
          const r = await store.addVersion(cid, { source: "html", name, origin: "import", html: text, title: basename(body.path) });
          log(`session ${id} design ${r.design.id}: a project file ${r.added ? `imported as v${r.version.n}` : "already the newest version"}`);
          return json(200, { design: r.design.id, version: r.version.n, added: r.added });
        }
        const newest = (await store.list(cid))[0];
        return json(200, newest ? { design: newest.id, version: newest.versions.at(-1)?.n } : {});
      }
      // <did>/v/<n>/page | source
      if (req.method !== "GET") return;
      const [did, , nStr, what] = sub.split("/");
      const parsed = parseDesignId(did);
      if (!parsed) return json(404, { error: "no such design", code: "no_such_design" });
      if (what === "page") {
        if (req.headers.get("sec-fetch-dest") !== "iframe") return json(400, { error: "a design page opens only in the canvas", code: "not_a_frame" });
        const sfs = req.headers.get("sec-fetch-site");
        if (sfs !== null && sfs !== "same-origin") return json(403, { error: "cross-site design request" });
      }
      const v = await store.readVersion(cid, did!, Number(nStr));
      if (!v) return json(404, { error: "no such design version", code: "no_such_design" });
      if (what === "page") {
        // (refused at save; a secret registered since then keeps the page from being served as it is)
        if (containsKnownSecret(v.html)) return json(422, { error: "the page holds a known secret", code: "secret_in_file" });
        return new Response(withInspector(v.html), { status: 200, headers: DESIGN_PAGE_HEADERS(v.design.source) });
      }
      return json(200, {
        text: maskAll(v.html), lang: "html",
        ...(v.candidate ? { candidate: { text: maskAll(v.candidate.text), lang: v.candidate.file === "candidate.json" ? "json" : "md" } } : {}),
      });
    } catch (e) { return refused(e, gone); }
  });
}
